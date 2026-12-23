import { test, expect, openHome, DATA, ROOT } from '../support/fixtures.js';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const HTML = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const GRADS = [...HTML.match(/const GRADS = \[([\s\S]*?)\n  \];/)[1]
  .matchAll(/\['(#[0-9a-f]{6})', '(#[0-9a-f]{6})', (\d+)\]/gi)].map((m) => [m[1].toLowerCase(), m[2].toLowerCase(), Number(m[3])]);

function hue(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

test('第 9 款英文電話練習有專屬線條圖示，而非預設圓圈', async ({ page }) => {
  expect(DATA.tools[8].id).toBe('cc-english-phone-practice');
  await openHome(page);
  const svg = page.locator('.card[data-id="cc-english-phone-practice"] .cardart svg');
  await expect(svg).toBeVisible();
  const art = await svg.evaluate((s) => ({
    markup: s.innerHTML, paths: s.querySelectorAll('path').length,
    fill: getComputedStyle(s).fill, hidden: s.closest('.cardart').getAttribute('aria-hidden'),
    box: (({ x, y, width, height }) => ({ x, y, width, height }))(s.getBBox())
  }));
  expect(art.markup).not.toBe('<circle cx="12" cy="12" r="8"></circle>');
  expect(art.paths).toBeGreaterThanOrEqual(2);
  expect(art.fill).toBe('none');
  // 裝飾圖示：名稱由 h3 提供，圖示本身對輔助科技隱藏
  expect(art.hidden).toBe('true');
  expect(art.box.x).toBeGreaterThanOrEqual(0);
  expect(art.box.y).toBeGreaterThanOrEqual(0);
  expect(art.box.x + art.box.width).toBeLessThanOrEqual(24);
  expect(art.box.y + art.box.height).toBeLessThanOrEqual(24);
});

test('每張卡都有專屬圖示（不落到預設圓圈）', async ({ page }) => {
  await openHome(page);
  const fallbacks = await page.locator('.card').evaluateAll((cards) => cards
    .filter((c) => c.querySelector('.cardart svg').innerHTML === '<circle cx="12" cy="12" r="8"></circle>').map((c) => c.dataset.id));
  expect(fallbacks).toEqual([]);
});

test('GRADS 至少 12 組、互不重複、皆為暖色', () => {
  expect(GRADS.length).toBeGreaterThanOrEqual(12);
  expect(new Set(GRADS.map((g) => g[0] + g[1])).size).toBe(GRADS.length);
  for (const [a, b] of GRADS) for (const c of [a, b]) {
    const h = hue(c);
    expect(h >= 315 || h <= 55, `${c} hue ${h.toFixed(0)}`).toBeTruthy();
  }
});

test('前 8 組漸層維持原值', () => {
  expect(GRADS.slice(0, 8)).toEqual([
    ['#ff9a85', '#ffc46e', 160], ['#ffb36e', '#ff8f9c', 200], ['#ff9fb0', '#ffc08a', 150], ['#ffc46e', '#ff9a85', 210],
    ['#f59ab8', '#ffb978', 170], ['#ffa98a', '#f7c873', 190], ['#ff9a9a', '#ffb36e', 140], ['#f7a0c0', '#ffc98a', 220]
  ]);
});

test('畫面上前 9 張卡的漸層互不重複', async ({ page }) => {
  await openHome(page);
  const bg = await page.locator('.card .cardart').evaluateAll((els) => els.slice(0, 9).map((e) => getComputedStyle(e).backgroundImage));
  expect(new Set(bg).size).toBe(9);
});
