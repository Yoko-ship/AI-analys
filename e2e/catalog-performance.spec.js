import {test, expect} from '@playwright/test';
import {setupCatalogPages} from './helpers/catalog-pages.js';

const issuer = page => page.getByTestId('issuer-page');
const tab = (page, name) => issuer(page).getByRole('tablist', {name:'Разделы эмитента'}).getByRole('tab', {name, exact:true});
const ready = page => expect(page.locator('.catalog-layout [role="status"]').filter({hasText:/Загрузка/})).toHaveCount(0);

test('company search leaves the loaded HMKB issuer page alone', async ({page}) => {
  await setupCatalogPages(page);
  await ready(page);
  const body = issuer(page).locator('.tabc-root');
  await expect(body).toHaveAttribute('aria-busy', 'false');
  const before = await body.innerText();
  await page.getByRole('combobox', {name:'Поиск компании', exact:true}).pressSequentially('Hamkorbank');
  await expect(page.locator('.catalog-company-item')).toHaveCount(1);
  expect(await body.innerText()).toBe(before);
});

test('sync invalidates displayed financial data and a failed read remains retryable', async ({page}) => {
  let calls = 0, fail = true;
  await setupCatalogPages(page, {func:'PL', beforeNavigate:() => page.route('**/api/catalog/issuer/*/view?*', async route => {
    calls++;
    if (fail) {fail = false; return route.fulfill({status:503, json:{detail:'Unavailable'}});}
    await route.fallback();
  }), waitFor:'[data-testid="issuer-page"] [role="alert"]'});
  await expect(issuer(page).getByRole('alert')).toContainText('Не удалось загрузить данные');
  await issuer(page).getByRole('button', {name:'Повторить', exact:true}).click();
  await expect(issuer(page).locator('.tabc-root')).toBeVisible();
  expect(calls).toBe(2);
  await issuer(page).getByRole('button', {name:'Обновить данные компании', exact:true}).click();
  await expect(page.getByText('Обновлено', {exact:true})).toBeVisible();
  await expect(issuer(page).locator('.tabc-root')).toHaveAttribute('aria-busy', 'false');
  expect(calls).toBe(3);
});

test('a late index response cannot replace the newly selected issuer', async ({page}) => {
  let release;
  const gate = new Promise(resolve => {release = resolve;});
  try {
    await setupCatalogPages(page, {beforeNavigate:() => page.route('**/api/catalog/index/HMKB', async route => {
      await gate; await route.fallback();
    })});
    await page.locator('.catalog-company-item').filter({hasText:'AGBA'}).click();
    await expect(issuer(page).locator('.chead h2')).toHaveText('Агробанк');
    const oldResponse = page.waitForResponse('**/api/catalog/index/HMKB');
    release(); await oldResponse;
    await ready(page);
    await expect(issuer(page).locator('.chead h2')).toHaveText('Агробанк');
    await expect(page).toHaveURL(/t=AGBA/);
  } finally {release();}
});

test('switching tabs reads the figures once and peers only when a comparing tab opens', async ({page}) => {
  const requests = [];
  page.on('request', r => {
    const url = new URL(r.url());
    if (url.pathname.includes('/api/')) requests.push(url.pathname + (url.searchParams.get('market') ? '?market' : ''));
  });
  await setupCatalogPages(page, {func:'PL'});
  await ready(page);
  for (const name of ['Обзор','Коэффициенты','Обзор','Прибыль и убыток','Аналоги']) {await tab(page, name).click(); await ready(page);}
  expect(requests.filter(p => p === '/api/catalog/issuer/HMKB/view'), 'every period comes in one read reused by every tab').toHaveLength(1);
  expect(requests.filter(p => p.endsWith('/financials/columns')), 'the page computes nothing from raw statements').toHaveLength(0);
  // The bank overview already compares, so peers come with the first tab: statements only, then priced.
  expect(requests.filter(p => p.startsWith('/api/catalog/issuer/HMKB/compare')).sort()).toEqual(['/api/catalog/issuer/HMKB/compare', '/api/catalog/issuer/HMKB/compare?market']);
  expect(requests.filter(p => p.endsWith('/ai-report')).length).toBeLessThanOrEqual(1);
  expect(requests.filter(p => p === '/api/catalog/status')).toHaveLength(1);
});

test('a slow filing index does not block the statements', async ({page}) => {
  let release;
  const gate = new Promise(resolve => {release = resolve;});
  try {
    await setupCatalogPages(page, {func:'PL', beforeNavigate:async () => {
      await page.route('**/api/catalog/index/**', async route => {await gate; await route.fallback();});
    }});
    await expect(issuer(page).locator('.tabc-root')).toHaveAttribute('aria-busy', 'false');
  } finally {release();}
  await ready(page);
});

test('issuer browsing bounds mounted rows while keeping every company searchable and reachable', async ({page}) => {
  const companies = Array.from({length:125}, (_, i) => ({ticker:i ? `ISS${String(i).padStart(3,'0')}` : 'HMKB', company_name:i ? `Issuer ${i}` : 'Hamkorbank', sector:'finance', total_count:125-i}));
  await setupCatalogPages(page, {beforeNavigate:() => page.route('**/api/catalog/companies', route => route.fulfill({json:{ok:true, companies}}))});
  // Fifty rows are mounted; the next fifty join as the end of the list scrolls into view.
  await expect(page.locator('.cs-lhead')).toHaveText(/Эмитенты\s*125/);
  const items = page.locator('.catalog-company-item');
  await expect(items).toHaveCount(50);
  await expect(items.first()).toContainText('HMKB');
  await items.last().scrollIntoViewIfNeeded();
  await expect(items).toHaveCount(100);
  await items.last().scrollIntoViewIfNeeded();
  await expect(items).toHaveCount(125);
  await expect(page.locator('.cs-list-more')).toHaveCount(0);
  // By name: «Issuer 99» is last; every issuer is reachable by scrolling.
  await expect(items.last()).toContainText('ISS099');
  const search = page.getByRole('combobox', {name:'Поиск компании', exact:true});
  await search.fill('HMKB');
  await expect(page.locator('.catalog-company-item')).toHaveCount(1);
  await search.fill('ISS124');
  await expect(page.locator('.catalog-company-item')).toHaveCount(1);
  await page.locator('.catalog-company-item').click();
  await expect(page).toHaveURL(/t=ISS124/);
  await search.fill('');
  await expect(page.locator('.catalog-company-item').first()).toContainText('HMKB');
  await expect(items).toHaveCount(50);
  // An issuer selected past the first fifty is mounted with the rows before it.
  await search.fill('ISS099');
  await page.locator('.catalog-company-item').click();
  await search.fill('');
  await expect(items).toHaveCount(125);
  await expect(items.last()).toHaveAttribute('aria-pressed', 'true');
});
