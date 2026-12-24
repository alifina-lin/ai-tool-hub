import { expect } from '../support/fixtures.js';
import { readFileSync } from 'node:fs';

export const TOOL = process.env.PII_TOOL || '/downloads/pii-masking-tool-v2.0.html';

let jpegCache;
export async function baseJpeg(page) {
  if (!jpegCache) {
    await page.goto('about:blank');
    jpegCache = Buffer.from(await page.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 120; c.height = 60;
      const g = c.getContext('2d'); g.fillStyle = '#9cc'; g.fillRect(0, 0, 120, 60); g.fillStyle = '#333'; g.fillRect(10, 10, 40, 20);
      return c.toDataURL('image/jpeg', 0.9).split(',')[1];
    }), 'base64');
  }
  return jpegCache;
}

export async function openTool(page, f = {}) {
  await page.goto(TOOL);
  await expect(page.locator('#app')).toHaveAttribute('data-ready', '1');
  if (f.enable) await page.evaluate((k) => { const s = globalThis.PMApp.S.settings; s.enabled = [...new Set([...s.enabled, ...k])]; }, f.enable);
}
const errorText = async (page) => (await page.locator('.banner.error').count()) ? page.locator('.banner.error').first().innerText() : '';

export async function loadFixture(page, f) {
  // 大檔案不經 CDP 傳輸：在頁面內組出 File
  if (f.bytes.length > 20e6) throw new Error('fixture 過大');
  await page.locator('#filein').setInputFiles({ name: f.file, mimeType: 'application/octet-stream', buffer: Buffer.from(f.bytes) });
  await page.waitForFunction(() => !document.querySelector('.busy') && (document.querySelector('.banner.error') || document.querySelector('.bar')), null, { timeout: 60_000 });
  return { error: await errorText(page) };
}

export async function exportFile(page) {
  const button = page.getByRole('button', { name: /匯出遮罩檔/ });
  if (!(await button.count())) return { file: null, error: await errorText(page) };
  const download = page.waitForEvent('download', { timeout: 30_000 }).catch(() => null);
  await button.click();
  const first = await Promise.race([download, page.locator('.banner.error').first().waitFor({ timeout: 30_000 }).then(() => 'error', () => null)]);
  if (first && first !== 'error') {
    const file = { name: first.suggestedFilename(), bytes: new Uint8Array(readFileSync(await first.path())) };
    await page.waitForFunction(() => !document.querySelector('.busy'));
    return { file, error: await errorText(page) };
  }
  return { file: null, error: await errorText(page) };
}

export async function imageSize(page, bytes) {
  return page.evaluate(async (b64) => {
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const img = await createImageBitmap(new Blob([bin]));
    return { w: img.width, h: img.height };
  }, Buffer.from(bytes).toString('base64'));
}

// 輸出 PDF 必須只有影像：沒有文字層、批註、附件、資訊字典；已知個資位置必須是黑的
export async function inspectPdf(page, bytes, f) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  expect(doc.numPages).toBe(f.pages || 1);
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i);
    expect((await p.getTextContent()).items.map((x) => x.str).join(''), '文字層').toBe('');
    expect(await p.getAnnotations(), '批註').toEqual([]);
  }
  expect(await doc.getAttachments(), '附件').toBeNull();
  const meta = await doc.getMetadata();
  expect(meta.info.Author ?? '').toBe('');
  expect(meta.info.Title ?? '').toBe('');
  await doc.destroy();
  const raw = Buffer.from(bytes).toString('latin1');
  expect(raw).not.toMatch(/\/JavaScript|\/EmbeddedFile|\/Annot|\/Encrypt/);
  if (!f.dark) return;
  const start = raw.indexOf('stream\n', raw.indexOf('/DCTDecode')) + 7;
  const jpg = raw.slice(start, raw.indexOf('\nendstream', start));
  const ratios = await page.evaluate(async ({ b64, lines }) => {
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const img = await createImageBitmap(new Blob([bin], { type: 'image/jpeg' }));
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const k = img.width / 595;
    return Array.from({ length: lines }, (_, i) => {
      // 文字起點 x=50、基線 y=750-30i、字級 12
      const d = g.getImageData(51 * k, (842 - (750 - 30 * i) - 8) * k, 70 * k, 7 * k).data;
      let dark = 0; for (let j = 0; j < d.length; j += 4) if (d[j] + d[j + 1] + d[j + 2] < 90) dark++;
      return dark / (d.length / 4);
    });
  }, { b64: Buffer.from(jpg, 'latin1').toString('base64'), lines: f.dark });
  for (const r of ratios) expect(r, '遮罩區域需為黑色').toBeGreaterThan(0.95);
}
