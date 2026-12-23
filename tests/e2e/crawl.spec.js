import { test, expect, openHome, DATA } from '../support/fixtures.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { OUT } from '../support/fixtures.js';

test('從首頁爬所有站內頁面：可載入、圖片正常、錨點與下載檔存在', async ({ page, request, baseURL }, info) => {
  await openHome(page);
  const queue = ['/index.html'];
  const seen = new Set();
  const inventory = { site: 'ai-tool-hub', pages: [], files: [], external: [] };
  while (queue.length) {
    const p = queue.shift();
    if (seen.has(p)) continue;
    seen.add(p);
    const res = await page.goto(p);
    expect(res.ok(), p).toBeTruthy();
    if (p === '/index.html') await expect(page.locator('.card')).toHaveCount(DATA.tools.length);
    inventory.pages.push(p);
    await page.evaluate(() => Promise.all([...document.images].map((i) => { i.loading = 'eager'; return i.decode().catch(() => {}); })));
    const broken = await page.evaluate(() => [...document.images].filter((i) => !i.naturalWidth).map((i) => i.src));
    expect(broken, p + ' 破圖').toEqual([]);
    const links = await page.locator('a[href]').evaluateAll((as) => as.map((a) => ({ url: a.href, download: a.hasAttribute('download') })));
    for (const l of links) {
      const u = new URL(l.url);
      if (u.origin !== new URL(baseURL).origin) { inventory.external.push({ from: p, url: l.url }); continue; }
      const r = await request.get(u.pathname);
      expect(r.ok(), `${p} → ${u.pathname}`).toBeTruthy();
      expect((await r.body()).length, u.pathname + ' 空檔').toBeGreaterThan(0);
      if (u.hash && u.pathname === new URL(page.url()).pathname) {
        await expect(page.locator(`[id="${u.hash.slice(1)}"]`), `${p} 錨點 ${u.hash}`).toHaveCount(1);
      }
      // downloads/ 下的檔案是下載物，工具頁本身由 core-flows 測
      if (u.pathname.endsWith('.html') && !u.pathname.startsWith('/downloads/')) queue.push(u.pathname);
      else if (!u.pathname.endsWith('.html') || u.pathname.startsWith('/downloads/')) inventory.files.push(u.pathname);
    }
  }
  expect(inventory.pages.length).toBeGreaterThanOrEqual(3);
  inventory.files = [...new Set(inventory.files)];
  inventory.cards = DATA.tools.map((t) => ({ id: t.id, carrier: t.carrier, actions: t.actions.map((a) => a.href) }));
  if (info.project.name === 'desktop') {
    mkdirSync(OUT, { recursive: true });
    writeFileSync(path.join(OUT, 'site-inventory.json'), JSON.stringify(inventory, null, 2) + '\n');
  }
});
