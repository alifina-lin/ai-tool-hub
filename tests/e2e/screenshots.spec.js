import { test, openHome, OUT } from '../support/fixtures.js';
import path from 'node:path';

test('首頁截圖', async ({ page }, info) => {
  const stage = process.env.SHOT_STAGE || 'current';
  await openHome(page);
  const file = (n) => path.join(OUT, 'screenshots', `${stage}-${info.project.name}-${n}.png`);
  await page.screenshot({ path: file('home'), fullPage: true, animations: 'disabled' });
  await page.locator('.card[data-id="cc-english-phone-practice"]').screenshot({ path: file('card9'), animations: 'disabled' });
  await page.locator('.card[data-id="cc-english-phone-practice"] [data-toggle]').first().click();
  await page.locator('.card[data-id="cc-english-phone-practice"]').screenshot({ path: file('card9-open'), animations: 'disabled' });
});
