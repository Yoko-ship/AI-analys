import { test, expect } from '@playwright/test';

for (const width of [1440, 390]) test(`local guest can open and reload the catalog at ${width}px`, async ({page}) => {
  await page.setViewportSize({width,height:1000});
  await page.addInitScript(() => {
    localStorage.setItem('uz_stock_analyzer_language','ru');
    localStorage.setItem('uz_track_internal','1');
  });
  const privateRequests=[];
  await page.route('**/api/**', route => {
    const path=new URL(route.request().url()).pathname;
    if (path.startsWith('/api/admin/')) privateRequests.push(path);
    if (path.startsWith('/api/auth/')) return route.fulfill({status:401,json:{detail:'Not signed in'}});
    if (path==='/api/catalog/companies') return route.fulfill({json:{ok:true,companies:[{ticker:'HMKB',company_name:'Hamkorbank',sector:'finance'}]}});
    if (path==='/api/catalog/index/HMKB') return route.fulfill({json:{ok:true,company_name:'Hamkorbank',availability:{NSBU:{annual:[],quarter:[]}}}});
    return route.fulfill({json:{ok:true,companies:[],securities:{},items:[],rows:[],points:[]}});
  });
  await page.goto('/catalog?t=HMKB&f=SUM');
  for (let visit=0;visit<2;visit++) {
    await expect(page.locator('.terminal-command')).toBeVisible();
    await expect(page.getByRole('heading',{name:'Hamkorbank',exact:true})).toBeVisible();
    await expect(page.getByRole('heading',{name:'Только для администраторов',exact:true})).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('uz_stock_analyzer_token') || sessionStorage.getItem('uz_stock_analyzer_token'))).toBeNull();
    expect(privateRequests).toEqual([]);
    if (!visit) await page.reload();
  }
  // The preview opens the catalog only: a guest on the admin page is asked to sign in.
  await page.goto('/admin');
  await expect(page.getByRole('region',{name:'Войти в UZ Stock Analyzer'})).toBeVisible();
  expect(privateRequests).toEqual([]);
});
