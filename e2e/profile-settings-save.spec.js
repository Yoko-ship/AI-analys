import {test, expect} from '@playwright/test';

// Saving one setting must change that setting only. The form used to send back
// everything the account had said when the page was opened.
const user = {id:99, full_name:'E2E Investor', email:'e2e@test.uz', created_at:'2026-07-01T10:00:00Z', avatar_data_url:null};
const screener = {id:'gainers', name:'Мои лидеры', filters:{sector:'', query:'', direction:'gain', period:'1d', type:'stock', favoriteOnly:false, sortKeys:[]}};

/** A signed-in reader and an account that remembers what is sent to it. */
async function account(page, {stored = {}, language = 'ru'} = {}) {
  const state = {language:'ru', theme:'dark', timezone:'Asia/Tashkent', notify_news:true, saved_screeners:[], terminal_layout:[], ...stored}, saved = [];
  await page.addInitScript(language => {
    localStorage.setItem('uz_stock_analyzer_token', 'e2e-token');
    localStorage.setItem('uz_track_internal', '1');
    sessionStorage.setItem('uz_sponsor_seen', '1');
    if (!localStorage.getItem('uz_stock_analyzer_language')) localStorage.setItem('uz_stock_analyzer_language', language);
  }, language);
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/me') return route.fulfill({json:{user}});
    if (path === '/api/profile/preferences') {
      saved.push(route.request().postDataJSON());
      Object.assign(state, saved.at(-1));
      return route.fulfill({json:{ok:true, preferences:{...state}}});
    }
    if (path === '/api/profile') return route.fulfill({json:{ok:true, user, stats:{total_analyses:0}, preferences:{...state}, security:{email_verified:true}, notes:[], favorites:[], recent_analyses:[]}});
    return route.fulfill({json:{ok:true, items:[], stocks:[], companies:[], securities:{}}});
  });
  return {state, saved};
}
const openTab = async (page, name) => {
  await page.goto('/profile');
  await page.getByRole('button', {name}).first().click();
  await expect(page.locator('.acct')).toBeVisible();
};
const save = async (page, button = 'Сохранить', done = 'Настройки сохранены') => {
  await page.locator('.acct').getByRole('button', {name:button, exact:true}).click();
  await expect(page.getByText(done)).toBeVisible();
};

test('a language chosen in the account menu survives saving another setting', async ({page}) => {
  const {state} = await account(page);
  await page.goto('/profile');
  await page.locator('.topbar .account-button').click();
  await page.locator('#languageSelect').click();
  await page.getByRole('option', {name:'English', exact:true}).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.keyboard.press('Escape');
  await page.getByRole('button', {name:/^Interface/}).first().click();
  await expect(page.getByRole('radio', {name:'English'})).toHaveAttribute('aria-checked', 'true');
  await page.locator('#acct-timezone').fill('Asia/Samarkand');
  await save(page, 'Save', 'Preferences saved');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  expect(state).toMatchObject({language:'en', timezone:'Asia/Samarkand'});
});

test('saving notifications changes neither the language nor anything else', async ({page}) => {
  const {saved} = await account(page, {language:'uz'});
  await openTab(page, /^Bildirishnomalar/);
  await page.locator('.acct').getByText('Kompaniya yangiliklari', {exact:true}).click();
  await save(page, 'Saqlash', 'Sozlamalar saqlandi');
  await expect(page.locator('html')).toHaveAttribute('lang', 'uz');
  expect(saved).toEqual([{notify_news:false}]);
});

test('filters and a terminal layout saved meanwhile are not wiped by the settings', async ({page}) => {
  const {state} = await account(page);
  await openTab(page, /^Интерфейс/);
  // Saved from another tab after this page was opened.
  Object.assign(state, {saved_screeners:[screener], terminal_layout:[{ticker:'HMKB', func:'SUM'}]});
  await page.locator('#acct-timezone').fill('Asia/Samarkand');
  await save(page);
  expect(state).toMatchObject({timezone:'Asia/Samarkand', saved_screeners:[screener], terminal_layout:[{ticker:'HMKB', func:'SUM'}]});
});

test('the language is still chosen and saved in the settings, and cancelling keeps the old one', async ({page}) => {
  const {state, saved} = await account(page);
  await openTab(page, /^Интерфейс/);
  await page.getByRole('radio', {name:'English'}).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await page.locator('.acct').getByRole('button', {name:'Отмена', exact:true}).click();
  await page.getByRole('button', {name:/^Интерфейс/}).first().click();
  await expect(page.getByRole('radio', {name:'Русский'})).toHaveAttribute('aria-checked', 'true');
  expect(saved).toEqual([]);
  await page.getByRole('radio', {name:'English'}).click();
  await page.locator('.acct').getByRole('button', {name:'Сохранить', exact:true}).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('radio', {name:'English'})).toHaveAttribute('aria-checked', 'true');
  expect(state.language).toBe('en');
});
