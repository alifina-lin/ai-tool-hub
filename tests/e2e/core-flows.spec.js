// 核心操作：僅用合成資料。外部工具（確吧、寫翻你等）只做連結被動檢查，不在此操作。
import { test, expect, openHome, ROOT } from '../support/fixtures.js';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { unzipSync, zipSync, strToU8, strFromU8 } from 'fflate';

const TOOLS = ['v1.1', 'v2.0'].map((v) => `/downloads/pii-masking-tool-${v}.html`);
const SECRETS = ['0912-345-678', 'synthetic.user@example.com'];
const CSV = '姓名,電話,Email\n王小明,0912-345-678,synthetic.user@example.com\n';

const xml = (s) => strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + s);
const CT = 'http://schemas.openxmlformats.org/package/2006/content-types';
const REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OD = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const types = (part, type) => xml(`<Types xmlns="${CT}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/${part}" ContentType="${type}"/></Types>`);
const rels = (target, kind) => xml(`<Relationships xmlns="${REL}"><Relationship Id="rId1" Type="${OD}/${kind}" Target="${target}"/></Relationships>`);
const DOCX = zipSync({
  '[Content_Types].xml': types('word/document.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'),
  '_rels/.rels': rels('word/document.xml', 'officeDocument'),
  'word/document.xml': xml(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>聯絡電話 ${SECRETS[0]}，Email ${SECRETS[1]}</w:t></w:r></w:p></w:body></w:document>`)
});
const cell = (ref, v) => `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;
const XLSX = zipSync({
  '[Content_Types].xml': types('xl/workbook.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'),
  '_rels/.rels': rels('xl/workbook.xml', 'officeDocument'),
  'xl/workbook.xml': xml(`<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${OD}"><sheets><sheet name="名單" sheetId="1" r:id="rId1"/></sheets></workbook>`),
  'xl/_rels/workbook.xml.rels': rels('worksheets/sheet1.xml', 'worksheet'),
  'xl/worksheets/sheet1.xml': xml(`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1">${cell('A1', '電話')}${cell('B1', 'Email')}</row><row r="2">${cell('A2', SECRETS[0])}${cell('B2', SECRETS[1])}</row></sheetData></worksheet>`)
});

const officeText = (bytes) => Object.entries(unzipSync(bytes)).filter(([n]) => n.endsWith('.xml')).map(([, b]) => strFromU8(b)).join('\n');

async function exportAndRead(page) {
  await expect(page.getByText(/已遮罩 [1-9]\d* 處/)).toBeVisible();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /匯出遮罩檔/ }).click()]);
  return { name: dl.suggestedFilename(), bytes: new Uint8Array(readFileSync(await dl.path())) };
}

for (const TOOL of TOOLS) {
for (const [ext, bytes, read] of [
  ['csv', strToU8(CSV), strFromU8],
  ['docx', DOCX, officeText],
  ['xlsx', XLSX, officeText]
]) {
  test(`個資遮罩 ${TOOL.slice(-9, -5)}：選檔 ${ext} → 匯出 → 回讀不含原文`, async ({ page, external }) => {
    await page.goto(TOOL);
    await page.locator('#filein').setInputFiles({ name: `synthetic.${ext}`, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
    const out = await exportAndRead(page);
    expect(out.name.endsWith('.' + ext)).toBeTruthy();
    const text = read(out.bytes);
    for (const s of SECRETS) expect(text).not.toContain(s);
    expect(text).toContain('*');
    expect(external).toEqual([]);
  });
}

test(`個資遮罩 ${TOOL.slice(-9, -5)}：file:// 離線拖曳 CSV 樣本可遮罩匯出`, async ({ page, context, external }) => {
  await context.setOffline(true);
  await page.goto(pathToFileURL(path.join(ROOT, TOOL)).href);
  await expect(page.locator('#app')).toHaveAttribute('data-ready', '1');
  await page.evaluate((csv) => {
    const dt = new DataTransfer();
    dt.items.add(new File([csv], 'synthetic.csv', { type: 'text/csv' }));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, CSV);
  const out = await exportAndRead(page);
  for (const s of SECRETS) expect(strFromU8(out.bytes)).not.toContain(s);
  expect(external).toEqual([]);
});
}

test('每個下載按鈕都能下載非空、可解開的檔案', async ({ page }) => {
  await openHome(page);
  const links = page.locator('.card a[download]');
  const n = await links.count();
  expect(n).toBeGreaterThanOrEqual(3);
  for (let i = 0; i < n; i++) {
    const [dl] = await Promise.all([page.waitForEvent('download'), links.nth(i).click()]);
    const bytes = new Uint8Array(readFileSync(await dl.path()));
    expect(bytes.length).toBeGreaterThan(0);
    const name = dl.suggestedFilename();
    if (name.endsWith('.zip')) {
      const files = unzipSync(bytes);
      expect(strFromU8(files['SKILL.md']), name).toMatch(/^---\s*\nname: /);
    } else {
      expect(strFromU8(bytes)).toMatch(/^<!DOCTYPE html>/i);
    }
  }
});
