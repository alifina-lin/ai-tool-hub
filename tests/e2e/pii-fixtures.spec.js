import { test, expect, OUT } from '../support/fixtures.js';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { buildFixtures, dirtyJpeg } from '../pii/fixtures.mjs';
import { leaks } from '../pii/leak.mjs';
import { TOOL, openTool, loadFixture, exportFile, baseJpeg, inspectPdf, imageSize } from '../pii/helpers.js';

test.skip(({ isMobile }) => isMobile, '格式解析與裝置無關，只在桌機跑');
const PARTS = path.join(OUT, 'leak-parts');
let fixtures;
const GROUPS = { csv: '@fixtures', xlsx: '@fixtures @office', docx: '@fixtures @office', image: '@fixtures @image', pdf: '@fixtures @pdf' };

for (const [group, tags] of Object.entries(GROUPS)) {
  test(`${tags} ${group}：每個合成案例都符合預期`, async ({ page, external }) => {
    test.setTimeout(600_000);
    fixtures ??= buildFixtures({ jpeg: await baseJpeg(page) });
    const failures = [], results = [];
    for (const f of fixtures.filter((x) => x.group === group)) {
      const row = { id: f.id, group, label: f.label, expect: f.expect, sha256: createHash('sha256').update(f.bytes).digest('hex'), removeCount: f.remove.length };
      try {
        await openTool(page, f);
        const state = await loadFixture(page, f);
        if (f.expect === 'reject') {
          let message = state.error;
          if (!message) {
            const r = await exportFile(page);
            expect(r.file, '拒絕案例不得產生任何下載').toBeNull();
            message = r.error;
          }
          expect(message, '應明確說明拒絕原因').toContain(f.reason);
          row.result = 'rejected-as-expected';
        } else {
          expect(state.error, '不應被拒絕').toBe('');
          const r = await exportFile(page);
          expect(r.error, '匯出').toBe('');
          const { name, bytes } = r.file;
          expect(leaks(name, bytes, [...f.remove, ...(f.remove2 || [])]), '殘留').toEqual([]);
          for (const t of f.nameRemove || []) expect(name).not.toContain(t);
          let text = Buffer.from(bytes).toString(bytes[0] === 0xff ? 'utf16le' : 'utf8');
          if (bytes[0] === 0x50) text = Object.entries(unzipSync(bytes)).filter(([p]) => p.endsWith('.xml')).map(([, b]) => strFromU8(b)).join('\n');
          for (const k of f.keep) if (group !== 'pdf') expect(text, '正常內容不可遺失').toContain(k);
          if (f.noFormula) for (const cellText of text.replace(/^\uFEFF/, '').split(/\r\n|,/)) expect(cellText.replace(/^"/, '')).not.toMatch(/^[=@+\-](?![\d\s.\-()*]*$)/);
          if (group === 'pdf') await inspectPdf(page, bytes, f);
          if (group === 'image') {
            const size = await imageSize(page, bytes);
            if (f.orientation) expect(size.w < size.h, '方向').toBe([6, 8].includes(f.orientation));
          }
          if (f.report) {
            await expect(page.locator('#report'), '檢核報告').toHaveCount(1, { timeout: 2000 });
            const shown = await page.locator('#report').innerText();
            for (const k of f.report) expect(shown, '風險清單').toContain(k);
          }
          if (await page.locator('#report').count()) {
            const shown = await page.locator('#report').innerText();
            for (const t of f.remove) expect(shown, '報告不得含明文').not.toContain(t);
          }
          if (['csv', 'xlsx', 'docx'].includes(group)) {
            // 回讀：輸出檔要能被重新開啟
            await openTool(page, f);
            const again = await loadFixture(page, { ...f, file: name, bytes });
            expect(again.error, '回讀輸出檔').toBe('');
          }
          row.result = 'exported-clean';
          row.outputBytes = bytes.length;
        }
      } catch (e) {
        row.result = 'FAIL';
        row.error = String(e.message).replace(/\u001b\[[0-9;]*m/g, '').slice(0, 300);
        failures.push(`${f.id} ${f.label}: ${row.error.split('\n')[0]}`);
      }
      results.push(row);
    }
    mkdirSync(PARTS, { recursive: true });
    writeFileSync(path.join(PARTS, group + '.json'), JSON.stringify(results));
    expect(external, '不得有任何外部請求').toEqual([]);
    expect(failures).toEqual([]);
  });
}

test('@fixtures 總數至少 100，並寫出清冊與防漏結果', async () => {
  fixtures ??= buildFixtures({ jpeg: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) });
  const results = Object.keys(GROUPS).flatMap((g) => JSON.parse(readFileSync(path.join(PARTS, g + '.json'), 'utf8')));
  const distinct = new Set(fixtures.map((f) => createHash('sha256').update(f.bytes).digest('hex') + f.file));
  expect(distinct.size).toBeGreaterThanOrEqual(100);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(path.join(OUT, 'fixture-manifest.json'), JSON.stringify(fixtures.map((f) => ({ id: f.id, group: f.group, label: f.label, expect: f.expect, reason: f.reason, removeCount: f.remove.length, keep: f.keep, bytes: f.bytes.length })), null, 2) + '\n');
  const count = (r) => results.filter((x) => x.result === r).length;
  writeFileSync(path.join(OUT, 'leak-scan.json'), JSON.stringify({ tool: TOOL, total: results.length, exportedClean: count('exported-clean'), rejectedAsExpected: count('rejected-as-expected'), failed: count('FAIL'), results }, null, 2) + '\n');
  expect(results.length).toBe(fixtures.length);
});
