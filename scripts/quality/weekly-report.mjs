// 由 Playwright JSON 與連結報告產生週報（Markdown）。
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function walk(suite, file, out) {
  const f = file || suite.title;
  for (const spec of suite.specs || []) for (const t of spec.tests) out.push({ file: f, title: spec.title, project: t.projectName, status: t.status });
  for (const s of suite.suites || []) walk(s, f, out);
  return out;
}

export function buildReport({ playwright, links, date }) {
  const tests = (playwright?.suites || []).flatMap((s) => walk(s, null, []));
  const by = (status) => tests.filter((t) => t.status === status);
  const bad = tests.filter((t) => t.status === 'unexpected' || t.status === 'flaky');
  const lines = [`# 網站品管週報 ${date}`, '', '## ai-tool-hub', ''];
  if (!tests.length) lines.push('沒有測試結果（測試未執行或中途中斷）。');
  else lines.push(`通過 ${by('expected').length}｜失敗 ${bad.length}｜略過 ${by('skipped').length}`);
  const section = (title, rows, empty) => lines.push('', `### ${title}`, '', ...(rows.length ? rows.map((r) => '- ' + r) : [empty]));
  if (tests.length) {
    section('無障礙（axe 與鍵盤）', bad.filter((t) => t.file.startsWith('a11y')).map((t) => `失敗：[${t.project}] ${t.title}`),
      tests.some((t) => t.file.startsWith('a11y')) ? '本次檢查未發現違規。' : '本次未執行。');
    section('其他失敗', bad.filter((t) => !t.file.startsWith('a11y')).map((t) => `[${t.project}] ${t.title}`), '無。');
  }
  section('外部連結', (links?.results || []).filter((r) => r.category !== 'ok').map((r) => `${r.category}${r.status ? ' ' + r.status : ''}：${r.url}`),
    links?.results ? `檢查 ${links.results.length} 個，全部正常。` : '沒有連結報告。');
  if (links?.results) lines.push('', `共檢查 ${links.results.length} 個，正常 ${links.results.filter((r) => r.category === 'ok').length} 個。只有 dead 與 blocked-private 視為失敗。`);
  lines.push('', '## alilin.net', '', '未測試：尚未提供 repo，沒有任何結果可報告。', '');
  return lines.join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const dir = process.env.DISPATCH_ACCEPTANCE_DIR || path.join(root, 'reports');
  const read = (f) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : undefined);
  const md = buildReport({
    playwright: read(process.env.PW_JSON || path.join(root, 'reports/playwright.json')),
    links: read(path.join(dir, 'link-report.json')),
    date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date())
  });
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'weekly-report.md'), md);
  console.log(md);
}
