// 共用守門：外部請求一律在本機攔截（避免測試污染 GA4），任何 console/page error 都讓測試失敗。
import { test as base, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const DATA = JSON.parse(readFileSync(path.join(ROOT, 'tools.json'), 'utf8'));
export const OUT = process.env.DISPATCH_ACCEPTANCE_DIR || path.join(ROOT, 'reports');

export const test = base.extend({
  external: async ({}, use) => { await use([]); },
  guard: [async ({ context, baseURL, external }, use) => {
    const errors = [];
    await context.route(/^https?:\/\//, (route) => {
      const url = route.request().url();
      if (url.startsWith(baseURL)) return route.continue();
      external.push(url);
      return route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
    });
    const watch = (page) => {
      page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
      page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    };
    context.pages().forEach(watch);
    context.on('page', watch);
    await use();
    expect(errors, 'console / pageerror / unhandled rejection').toEqual([]);
  }, { auto: true }]
});
export { expect };

export async function openHome(page) {
  await page.goto('/index.html');
  await expect(page.locator('.card')).toHaveCount(DATA.tools.length);
}
