import { test, expect, openHome, DATA } from '../support/fixtures.js';

const ids = (list) => list.map((t) => t.id);
const cardIds = (page) => page.locator('.card').evaluateAll((els) => els.map((e) => e.dataset.id));

test('卡片順序、名稱與按鈕連結符合 tools.json', async ({ page }) => {
  await openHome(page);
  expect(await cardIds(page)).toEqual(ids(DATA.tools));
  for (const t of DATA.tools) {
    const card = page.locator(`.card[data-id="${t.id}"]`);
    await expect(card.locator('h3')).toHaveText(t.name);
    for (const a of t.actions.filter((x) => x.kind !== 'details')) {
      const link = card.getByRole('link', { name: a.label, exact: true });
      await expect(link).toHaveAttribute('href', a.href);
      if (a.kind === 'download') await expect(link).toHaveAttribute('download', '');
      else await expect(link).toHaveAttribute('rel', /noopener/);
    }
  }
});

test('每一顆篩選鈕的數量與結果正確，可清除', async ({ page }) => {
  await openHome(page);
  const groups = [
    ['categories', (t, v) => t.categories.includes(v), [...new Set(DATA.tools.flatMap((t) => t.categories))]],
    ['carrier', (t, v) => t.carrier === v, [...new Set(DATA.tools.map((t) => t.carrier))]]
  ];
  for (const [key, match, values] of groups) {
    for (const v of values) {
      const pill = page.locator(`.pill[data-key="${key}"][data-value="${v}"]`);
      const want = DATA.tools.filter((t) => match(t, v));
      await expect(pill.locator('.n')).toHaveText(String(want.length));
      await pill.click();
      await expect(pill).toHaveAttribute('aria-pressed', 'true');
      expect(await cardIds(page)).toEqual(ids(want));
      await page.locator('#clear').click();
      expect(await cardIds(page)).toEqual(ids(DATA.tools));
    }
  }
});

test('空結果狀態可清除回到全部', async ({ page }) => {
  await openHome(page);
  await page.locator('.pill[data-value="資安與個資"]').click();
  await page.locator('.pill[data-value="AI 助理"]').click();
  await expect(page.locator('.empty')).toBeVisible();
  await page.locator('.empty button').click();
  await expect(page.locator('.card')).toHaveCount(DATA.tools.length);
});

test('每張卡的說明面板可用鍵盤展開與收合', async ({ page }) => {
  await openHome(page);
  for (const t of DATA.tools) {
    const card = page.locator(`.card[data-id="${t.id}"]`);
    const btn = card.locator('[data-toggle]').first();
    const panel = card.locator('.panel');
    await expect(panel).toHaveJSProperty('inert', true);
    await btn.focus();
    await page.keyboard.press('Enter');
    await expect(btn).toHaveAttribute('aria-expanded', 'true');
    await expect(panel).toHaveJSProperty('inert', false);
    await expect(panel.getByText(t.purpose)).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(btn).toHaveAttribute('aria-expanded', 'false');
    await expect(panel).toHaveJSProperty('inert', true);
  }
});

test('版面不橫向溢出', async ({ page }) => {
  await openHome(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
