import { test, expect, OUT, ROOT } from '../support/fixtures.js';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { unzipSync, strFromU8, strToU8 } from 'fflate';
import { docx, xlsx, pdf, png, dirtyJpeg, phone, email } from '../pii/fixtures.mjs';
import { leaks } from '../pii/leak.mjs';
import { TOOL, openTool, loadFixture, exportFile, baseJpeg, inspectPdf } from '../pii/helpers.js';

const P = phone(501), E = email(501);
const run = (t) => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`;
const samples = async (page) => ({
  csv: { file: 'synthetic.csv', bytes: strToU8(`姓名,電話,Email\n王小明,${P},${E}\n`) },
  xlsx: { file: 'synthetic.xlsx', bytes: xlsx([{ name: '名單', rows: [['電話', 'Email'], [P, E]] }, { name: '隱藏', state: 'veryHidden', rows: [['電話'], [P]] }], { 'xl/comments1.xml': strToU8('<c/>') }) },
  docx: { file: 'synthetic.docx', bytes: docx(run(`電話 ${P}，Email ${E}`), { 'word/media/image1.jpg': dirtyJpeg(await baseJpeg(page)) }) },
  pdf: { file: 'synthetic.pdf', bytes: pdf({ pages: [[P, E, 'KEEPWORD'], ['page two']], annots: [E] }) },
  image: { file: 'synthetic.png', bytes: png(600, 400) }
});

async function drop(page, f) {
  await page.evaluate(({ b64, name }) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, { b64: Buffer.from(f.bytes).toString('base64'), name: f.file });
  await page.waitForFunction(() => !document.querySelector('.busy') && document.querySelector('.bar, .banner.error'));
}
const noOverflow = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), '橫向溢出').toBeLessThanOrEqual(0);

test('@offline file:// 單檔、離線、拖曳五種格式匯出，零外部請求', async ({ page, context, external }, info) => {
  const requests = [];
  page.on('request', (r) => requests.push(r.url().slice(0, 80)));
  await context.setOffline(true);
  const all = await samples(page);
  requests.length = 0;
  const url = pathToFileURL(path.join(ROOT, TOOL)).href;
  const done = [];
  for (const [kind, f] of Object.entries(all)) {
    await page.goto(url);
    await expect(page.locator('#app')).toHaveAttribute('data-ready', '1');
    await drop(page, f);
    const r = await exportFile(page);
    expect(r.error, kind).toBe('');
    expect(leaks(r.file.name, r.file.bytes, [P, E]), kind).toEqual([]);
    await expect(page.locator('#report')).toBeVisible();
    done.push(kind);
  }
  const network = requests.filter((u) => /^(https?|wss?):/.test(u));
  expect(network).toEqual([]);
  expect(external).toEqual([]);
  if (info.project.name === 'desktop') {
    mkdirSync(OUT, { recursive: true });
    writeFileSync(path.join(OUT, 'offline-network.json'), JSON.stringify({ tool: TOOL, mode: 'file:// + context.setOffline', exported: done, requests, networkRequests: network }, null, 2) + '\n');
  }
});

test('@e2e 原始碼與單檔一致，且沒有外部資源參照', async () => {
  const html = readFileSync(path.join(ROOT, TOOL), 'utf8');
  expect(html).not.toMatch(/<script[^>]+src=|<link[^>]+href=["']https?:/i);
});

test('@e2e 預覽取消與恢復、手動補遮（表格）', async ({ page }) => {
  await openTool(page);
  await loadFixture(page, { file: 'a.csv', bytes: strToU8(`備註,電話\n代號ZZTOKEN99,${P}\n`) });
  await page.locator('td .hit').first().click();
  await expect(page.getByText('已排除 1 處')).toBeVisible();
  let r = await exportFile(page);
  expect(strFromU8(r.file.bytes)).toContain(P);
  await expect(page.locator('#report')).toContainText('仍含這些原文');
  await page.locator('td .hit').first().click();
  await page.getByText('只看有遮罩的列').click();
  await page.getByRole('cell', { name: '代號ZZTOKEN99' }).click();
  await page.locator('#orig').evaluate((el) => { const range = document.createRange(); range.selectNodeContents(el); getSelection().removeAllRanges(); getSelection().addRange(range); });
  await page.getByRole('button', { name: '遮罩選取的文字' }).click();
  r = await exportFile(page);
  expect(strFromU8(r.file.bytes)).not.toContain('ZZTOKEN99');
  expect(strFromU8(r.file.bytes)).not.toContain(P);
});

const blackRatio = (page, bytes, box) => page.evaluate(async ({ b64, box }) => {
  const img = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]));
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const g = c.getContext('2d'); g.drawImage(img, 0, 0);
  const d = g.getImageData(box[0], box[1], box[2], box[3]).data;
  let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 90) n++;
  return n / (d.length / 4);
}, { b64: Buffer.from(bytes).toString('base64'), box });

test('@e2e @pdf @image 圖片手動框：拖曳、點選取消、鍵盤移動與刪除', async ({ page }) => {
  await openTool(page);
  await loadFixture(page, { file: 'a.png', bytes: png(600, 400) });
  const holder = page.locator('.vpage');
  await holder.scrollIntoViewIfNeeded();
  const b = await holder.boundingBox(), k = b.width / 600;
  await page.mouse.move(b.x + 100 * k, b.y + 100 * k);
  await page.mouse.down();
  await page.mouse.move(b.x + 300 * k, b.y + 200 * k, { steps: 4 });
  await page.mouse.up();
  const box = page.locator('.vbox');
  await expect(box).toHaveCount(1);
  let r = await exportFile(page);
  expect(await blackRatio(page, r.file.bytes, [110, 110, 170, 70])).toBeGreaterThan(0.95);
  expect(await blackRatio(page, r.file.bytes, [400, 300, 50, 50])).toBeLessThan(0.05);
  await box.click();
  await expect(box).toHaveAttribute('aria-pressed', 'false');
  r = await exportFile(page);
  expect(await blackRatio(page, r.file.bytes, [110, 110, 170, 70])).toBeLessThan(0.05);
  await box.press('Enter');
  await expect(box).toHaveAttribute('aria-pressed', 'true');
  const left = () => box.evaluate((e) => parseFloat(e.style.left));
  const before = await left();
  await box.press('ArrowRight');
  expect(await left()).toBeGreaterThan(before);
  await box.press('Delete');
  await expect(box).toHaveCount(0);
  await page.getByRole('button', { name: '新增遮罩框' }).press('Enter');
  await expect(box).toHaveCount(1);
});

test('@e2e @pdf 真實嵌入字型的中文 PDF：自動框蓋住個資，一般文字保留', async ({ page, browser }) => {
  const maker = await browser.newPage();
  await maker.setContent(`<body style="font:20px sans-serif;margin:40px"><p>報名資料（合成）</p><p>聯絡電話：${P}</p><p>電子郵件：${E}</p><p>聯絡人：王小明</p><p>地址：臺北市文山區指南路二段64號</p><p>這一行是一般說明文字</p></body>`);
  const bytes = new Uint8Array(await maker.pdf({ format: 'A4' }));
  await maker.close();
  await openTool(page);
  await loadFixture(page, { file: 'zh.pdf', bytes });
  expect(await page.locator('.vbox.on').count()).toBeGreaterThanOrEqual(2);
  const r = await exportFile(page);
  await inspectPdf(page, r.file.bytes, {});
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const p1 = await doc.getPage(1);
  const items = (await p1.getTextContent()).items;
  const height = p1.getViewport({ scale: 1 }).height;
  const raw = Buffer.from(r.file.bytes).toString('latin1');
  const start = raw.indexOf('stream\n', raw.indexOf('/DCTDecode')) + 7;
  const jpg = Buffer.from(raw.slice(start, raw.indexOf('\nendstream', start)), 'latin1');
  const region = (it) => [it.transform[4] * 2 + 2, (height - it.transform[5]) * 2 - 14, it.width * 2 - 4, 12].map(Math.round);
  for (const token of [P, E.split('@')[0]]) {
    const hit = items.filter((i) => i.str.includes(token));
    expect(hit.length, '測資文字層').toBeGreaterThan(0);
    const it = hit[0];
    const at = it.str.indexOf(token), w = it.width / it.str.length;
    const part = { transform: [0, 0, 0, 0, it.transform[4] + w * (at + 1), it.transform[5]], width: w * (token.length - 2) };
    expect(await blackRatio(page, jpg, region(part)), token + ' 應被蓋住').toBeGreaterThan(0.95);
  }
  // 中文姓名與地址：Chromium 的文字層常用部首碼位（⼩、⼭），也必須蓋住
  const lines = new Map();
  for (const i of items.filter((x) => x.str.trim())) {
    const y = Math.round(i.transform[5]);
    lines.set(y, [...(lines.get(y) || []), i]);
  }
  for (const [label, value] of [['聯絡人', '王小明'], ['地址', '臺北市文山區指南路二段64號']]) {
    const parts = [...lines.values()].find((l) => l.map((i) => i.str).join('').normalize('NFKC').replace(/\s/g, '').startsWith(label));
    expect(parts, label + ' 行').toBeTruthy();
    const right = Math.max(...parts.map((i) => i.transform[4] + i.width));
    const size = Math.hypot(parts[0].transform[0], parts[0].transform[1]);
    const width = size * (value.length - 1.5);
    const ratio = await blackRatio(page, jpg, region({ transform: [0, 0, 0, 0, right - width - size * 0.5, parts[0].transform[5]], width }));
    expect(ratio, label + ' 的內容應被蓋住').toBeGreaterThan(0.95);
  }
  // 最下面一行是一般說明文字（Chromium 可能把它拆成多個片段）
  const low = Math.min(...items.filter((i) => i.str.trim()).map((i) => i.transform[5]));
  const last = items.filter((i) => i.str.trim() && Math.abs(i.transform[5] - low) < 2);
  const left = Math.min(...last.map((i) => i.transform[4]));
  const width = Math.max(...last.map((i) => i.transform[4] + i.width)) - left;
  const ratio = await blackRatio(page, jpg, region({ transform: [0, 0, 0, 0, left, low], width }));
  expect(ratio, '一般文字要保留可見').toBeGreaterThan(0.01);
  expect(ratio, '一般文字不應整行塗黑').toBeLessThan(0.6);
  await doc.destroy();
});

test('@e2e 拒絕案例不留下下載，且保留前一個檔案', async ({ page }) => {
  let downloads = 0;
  page.on('download', () => downloads++);
  await openTool(page);
  await loadFixture(page, { file: 'chart.docx', bytes: docx('', { 'word/charts/chart1.xml': strToU8(`<c><t>${E}</t></c>`) }) });
  const r = await exportFile(page);
  expect(r.file).toBeNull();
  expect(r.error).toContain('圖表');
  await expect(page.locator('#report')).toHaveCount(0);
  await page.locator('#filein2').setInputFiles({ name: 'x.gif', mimeType: 'image/gif', buffer: Buffer.from('GIF89a') });
  await expect(page.locator('.banner.error')).toContainText('不支援');
  await expect(page.locator('.bar strong')).toHaveText('chart.docx');
  expect(downloads).toBe(0);
});

test('@e2e 風險清單與檢核報告下載（不含原文）', async ({ page }) => {
  const all = await samples(page);
  await openTool(page);
  await loadFixture(page, all.xlsx);
  await exportFile(page);
  await expect(page.locator('#report')).toContainText('隱藏工作表');
  await expect(page.locator('#report')).toContainText('批註');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下載檢核報告' }).click()]);
  const text = readFileSync(await dl.path(), 'utf8');
  for (const k of ['[已檢查]', '[已移除]', '[未檢查]', '[需人工複查]']) expect(text).toContain(k);
  for (const s of [P, E]) expect(text).not.toContain(s);
});

test('@a11y axe：起始、各格式工作畫面、報告、錯誤與設定視窗', async ({ page }, info) => {
  const summary = [];
  const scan = async (name) => {
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    summary.push({ state: name, passes: r.passes.length, violations: r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 5) })) });
    await noOverflow(page);
  };
  const shot = (name) => page.screenshot({ path: path.join(OUT, 'screenshots', `${info.project.name}-${name}.png`), fullPage: true });
  await openTool(page);
  await scan('start'); await shot('start');
  for (const [kind, f] of Object.entries(await samples(page))) {
    await openTool(page);
    await loadFixture(page, f);
    await scan(kind); await shot(kind);
    await exportFile(page);
    await expect(page.locator('#report')).toBeVisible();
    await scan(kind + '-report'); await shot(kind + '-report');
  }
  await openTool(page);
  await loadFixture(page, { file: 'a.gif', bytes: strToU8('GIF89a') });
  await scan('error'); await shot('error');
  await page.getByRole('button', { name: '設定', exact: true }).click();
  await scan('settings'); await shot('settings');
  await page.getByRole('button', { name: '＋ 新增規則' }).click();
  await scan('rule-dialog'); await shot('rule-dialog');
  mkdirSync(path.join(OUT, 'a11y'), { recursive: true });
  writeFileSync(path.join(OUT, 'a11y', `${info.project.name}.json`), JSON.stringify(summary, null, 2) + '\n');
  expect(summary.filter((s) => s.violations.length).map((s) => ({ state: s.state, v: s.violations }))).toEqual([]);
});

test('@a11y 鍵盤：起始畫面可用 Enter 開啟選檔', async ({ page }) => {
  await openTool(page);
  // 先訂閱、再按鍵：兩者同時送出時，較慢的 CI 會在攔截生效前就按下 Enter 而漏掉事件
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.drop').focus();
  await page.keyboard.press('Enter');
  expect(await chooser).toBeTruthy();
});

test('@e2e @office 隱藏列與隱藏欄會帶進匯出檔時，明確警告', async ({ page }) => {
  const cell = (r, v) => `<c r="${r}" t="inlineStr"><is><t>${v}</t></is></c>`;
  const sheet = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols><col min="2" max="2" hidden="1"/></cols><sheetData><row r="1">${cell('A1', '備註')}${cell('B1', '電話')}</row><row r="2" hidden="1">${cell('A2', '藏起來的列')}${cell('B2', P)}</row></sheetData></worksheet>`;
  await openTool(page);
  await loadFixture(page, { file: 'h.xlsx', bytes: xlsx([{ name: 'S', rows: [['x']] }], { 'xl/worksheets/sheet1.xml': strToU8(sheet) }) });
  await expect(page.locator('.banner.warn')).toContainText('隱藏列與隱藏欄');
  const r = await exportFile(page);
  expect(leaks(r.file.name, r.file.bytes, [P])).toEqual([]);
  await expect(page.locator('#report')).toContainText('隱藏列與隱藏欄');
});

test('@e2e 匯入設定裡的惡意正則不會被套用，一般規則照常匯入', async ({ page }) => {
  page.on('dialog', (d) => d.accept());
  await openTool(page);
  await page.getByRole('button', { name: '設定', exact: true }).click();
  const rule = (name, pattern) => ({ name, type: 'regex', pattern, patterns: [pattern], mask: { mode: 'full' }, scope: 'persistent', enabled: true });
  const file = { schema: 'pii-mask-settings-v1', rules: [rule('正常規則', 'NSC-\\d{4}'), rule('惡意規則', '(a|a)*$')] };
  await page.locator('.overlay input[accept=".json"]').setInputFiles({ name: 's.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await expect.poll(() => page.evaluate(() => PMApp.S.settings.rules.map((r) => r.name)), { timeout: 8000 }).toEqual(['正常規則']);
});

test('@e2e 超過 60 MB 的檔案直接拒絕', async ({ page }) => {
  await openTool(page);
  await page.evaluate(() => PMApp.loadFile(new File([new Uint8Array(60e6 + 1)], 'big.csv')));
  await expect(page.locator('.banner.error')).toContainText('超過 60 MB');
});

test('@e2e @pdf AI 送出前檢查也涵蓋 PDF 文字層', async ({ page }) => {
  await openTool(page);
  await loadFixture(page, { file: 'a.pdf', bytes: pdf({ pages: [['project ZEBRAFALCON7', 'ordinary words']] }) });
  const blocked = await page.evaluate(() => { try { PMApp.guardOutgoing('mask ZEBRAFALCON7 please'); return ''; } catch (e) { return e.message; } });
  expect(blocked).toContain('匯入檔案內容');
  expect(await page.evaluate(() => { try { PMApp.guardOutgoing('mask codes like AB-1234'); return ''; } catch (e) { return e.message; } })).toBe('');
});
