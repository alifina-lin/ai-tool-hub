import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parse } from 'yaml';
import { checkUrl, isPrivateAddress, collectLinks } from '../../scripts/quality/link-check.mjs';
import { buildReport } from '../../scripts/quality/weekly-report.mjs';

const pub = async () => [{ address: '93.184.216.34' }];
const res = (status, location) => new Response(null, { status, headers: location ? { location } : {} });
const fake = (table) => async (url, init) => {
  if (url.endsWith('/robots.txt')) return new Response(table.robots || '', { status: table.robots ? 200 : 404 });
  const v = table[init.method + ' ' + url] ?? table[url];
  if (v instanceof Error) throw v;
  return res(...[v].flat());
};
const run = (table, url = 'https://example.com/a') => checkUrl(url, { fetch: fake(table), lookup: pub });

test('連結分類：狀態碼不一律視為死鏈', async () => {
  for (const [status, want] of [[200, 'ok'], [404, 'dead'], [410, 'dead'], [401, 'restricted'], [403, 'restricted'], [429, 'rate-limited'], [503, 'server-error']]) {
    assert.equal((await run({ 'https://example.com/a': status })).category, want, String(status));
  }
});
test('不接受 HEAD 時改用 GET', async () => {
  assert.equal((await run({ 'HEAD https://example.com/a': 405, 'GET https://example.com/a': 200 })).category, 'ok');
});
test('逾時與連線錯誤分開', async () => {
  const timeout = Object.assign(new Error('t'), { name: 'TimeoutError' });
  assert.equal((await run({ 'https://example.com/a': timeout })).category, 'timeout');
  assert.equal((await run({ 'https://example.com/a': new Error('reset') })).category, 'network-error');
});
test('導向登入頁標為需登入', async () => {
  const r = await run({ 'https://example.com/a': [302, 'https://accounts.google.com/signin'] });
  assert.equal(r.category, 'requires-login');
});
test('不跟隨導向私有位址或 localhost', async () => {
  for (const to of ['http://127.0.0.1/x', 'http://localhost/x', 'http://[::1]/x', 'http://10.0.0.8/x', 'http://169.254.169.254/']) {
    assert.equal((await run({ 'https://example.com/a': [301, to] })).category, 'blocked-private', to);
  }
  for (const ip of ['192.168.1.1', '172.16.0.1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '100.64.0.1']) assert.ok(isPrivateAddress(ip), ip);
  assert.ok(!isPrivateAddress('93.184.216.34'));
});
test('遵守 robots.txt', async () => {
  assert.equal((await run({ robots: 'User-agent: *\nDisallow: /a', 'https://example.com/a': 200 })).category, 'robots-disallowed');
});
test('收集首頁資料與文章的公開連結', () => {
  const links = collectLinks();
  assert.ok(links.includes('https://alifina-lin.github.io/tour-site-builder-3d/'));
  assert.ok(links.every((u) => /^https?:\/\//.test(u)));
  assert.equal(new Set(links).size, links.length);
});
test('模擬失敗：連結巡檢回傳非零並仍寫出報告', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'q-'));
  const input = path.join(dir, 'links.json');
  writeFileSync(input, JSON.stringify(['http://127.0.0.1:9/private']));
  const p = spawnSync(process.execPath, ['scripts/quality/link-check.mjs', '--input', input, '--out', path.join(dir, 'r.json')]);
  assert.equal(p.status, 1);
  assert.equal(JSON.parse(readFileSync(path.join(dir, 'r.json'))).results[0].category, 'blocked-private');
});
test('週報：兩站分開統計，未測的站不得顯示通過', () => {
  const pw = { suites: [{ title: 'a11y.spec.js', specs: [
    { title: 'axe：首頁', tests: [{ projectName: 'desktop', status: 'unexpected' }] },
    { title: 'ok', tests: [{ projectName: 'desktop', status: 'expected' }, { projectName: 'mobile', status: 'skipped' }] }
  ] }] };
  const md = buildReport({ playwright: pw, links: { results: [{ url: 'https://x.test/', category: 'dead', status: 404 }] }, date: '2026-12-23' });
  assert.match(md, /## ai-tool-hub/);
  assert.match(md, /通過 1｜失敗 1｜略過 1/);
  assert.match(md, /axe：首頁/);
  assert.match(md, /dead.*https:\/\/x\.test\//);
  assert.match(md, /## alilin\.net\n\n未測試/);
  assert.match(buildReport({ date: '2026-12-23' }), /沒有測試結果/);
});
test('CI workflow：push 與每週排程、最小權限、action 固定 SHA', () => {
  const wf = parse(readFileSync('.github/workflows/quality.yml', 'utf8'));
  assert.ok('push' in wf.on);
  assert.equal(wf.on.schedule[0].cron, '0 1 * * 1'); // 台灣時間週一 09:00
  assert.deepEqual(wf.permissions, { contents: 'read' });
  const steps = wf.jobs.quality.steps;
  for (const s of steps.filter((x) => x.uses)) assert.match(s.uses, /@[0-9a-f]{40}$/);
  const runs = steps.map((s) => s.run || '').join('\n');
  for (const c of ['npm ci', 'npm run test:unit', 'npm run test:e2e', 'npm run test:links', 'npm run report:weekly']) assert.ok(runs.includes(c), c);
  const up = steps.find((s) => s.uses?.startsWith('actions/upload-artifact@'));
  assert.ok(up.with['retention-days'] <= 14);
  assert.ok(steps.every((s) => !s['continue-on-error']));
});
test('連線錯誤保留錯誤碼，且巡檢放寬回應標頭上限', async () => {
  const overflow = Object.assign(new TypeError('fetch failed'), { cause: { code: 'UND_ERR_HEADERS_OVERFLOW' } });
  assert.equal((await run({ 'https://example.com/a': overflow })).detail, 'UND_ERR_HEADERS_OVERFLOW');
  assert.match(JSON.parse(readFileSync('package.json', 'utf8')).scripts['test:links'], /--max-http-header-size=65536/);
});
test('遮罩工具 v2.0 單檔與原始碼一致', () => {
  const p = spawnSync(process.execPath, ['scripts/build-pii-v2.mjs', '--check']);
  assert.equal(p.status, 0, p.stderr.toString());
});
