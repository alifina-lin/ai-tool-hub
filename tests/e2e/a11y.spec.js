import { test, expect, openHome, OUT, DATA } from '../support/fixtures.js';
import AxeBuilder from '@axe-core/playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

async function scan(page, name, info) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const violations = r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.map((n) => n.target.join(' ')) }));
  mkdirSync(path.join(OUT, 'a11y'), { recursive: true });
  writeFileSync(path.join(OUT, 'a11y', `${info.project.name}-${name}.json`), JSON.stringify({ page: name, passes: r.passes.length, violations }, null, 2) + '\n');
  expect(violations, name).toEqual([]);
}

test('axe：首頁', async ({ page }, info) => { await openHome(page); await scan(page, 'home', info); });
test('axe：首頁展開面板', async ({ page }, info) => {
  // 示意動畫會持續改變版面，關閉動態效果才能穩定點擊
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openHome(page);
  for (const t of DATA.tools) await page.locator(`.card[data-id="${t.id}"] [data-toggle]`).first().click();
  await page.waitForTimeout(400);
  await scan(page, 'home-expanded', info);
});
for (const [name, url] of [
  ['article-queba', '/articles/queba-universe.html'],
  ['article-tour', '/articles/tour-site-3d.html'],
  ['pii-tool', '/downloads/pii-masking-tool-v1.1.html']
]) {
  test(`axe：${name}`, async ({ page }, info) => { await page.goto(url); await scan(page, name, info); });
}

test('鍵盤：Tab 可依序到達所有卡片操作且焦點可見', async ({ page }) => {
  await openHome(page);
  const want = await page.locator('.card a, .card button').count();
  const reached = new Set();
  for (let i = 0; i < 80 && reached.size < want; i++) {
    await page.keyboard.press('Tab');
    const f = await page.evaluate(() => {
      const e = document.activeElement;
      if (!e.closest('.card')) return null;
      return { key: e.closest('.card').dataset.id + '|' + e.textContent, outline: getComputedStyle(e).outlineStyle };
    });
    if (f) { expect(f.outline, f.key).not.toBe('none'); reached.add(f.key); }
  }
  expect(reached.size).toBe(want);
});
