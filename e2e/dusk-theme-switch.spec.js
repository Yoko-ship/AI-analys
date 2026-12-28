import {test, expect} from '@playwright/test';

const user = {id:99, full_name:'E2E Investor', email:'e2e@test.uz', created_at:'2026-07-01T10:00:00Z', avatar_data_url:null};

/** Opens «Интерфейс» in the account settings; the stored theme is what the account remembers, not what is shown. */
async function openSettings(page, {theme = 'light', stored = 'dark', language = 'ru'} = {}) {
  const saved = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(([theme, language]) => {
    localStorage.setItem('uz_stock_analyzer_token', 'e2e-token');
    localStorage.setItem('uz_track_internal', '1');
    sessionStorage.setItem('uz_sponsor_seen', '1');
    if (!localStorage.getItem('uz_stock_analyzer_theme')) localStorage.setItem('uz_stock_analyzer_theme', theme);
    localStorage.setItem('uz_stock_analyzer_language', language);
  }, [theme, language]);
  const preferences = {language, theme:stored, timezone:'Asia/Tashkent'};
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/me') return route.fulfill({json:{user}});
    if (path === '/api/profile/preferences') {
      saved.push(route.request().postDataJSON());
      return route.fulfill({json:{ok:true, preferences:{...preferences, ...saved.at(-1)}}});
    }
    if (path === '/api/profile') return route.fulfill({json:{ok:true, user, stats:{total_analyses:0}, preferences, security:{email_verified:true}, notes:[], favorites:[], recent_analyses:[]}});
    return route.fulfill({json:{ok:true, items:[], stocks:[], companies:[], securities:{}}});
  });
  await openAgain(page, language);
  return {saved, errors};
}
async function openAgain(page, language = 'ru') {
  await page.goto('/profile');
  await page.getByRole('button', {name:{ru:/^Интерфейс/, uz:/^Interfeys/, en:/^Interface/}[language]}).first().click();
  await expect(dusk(page)).toBeVisible();
}
const dusk = page => page.locator('.dusk-switch');
const html = page => page.locator('html');
const state = page => page.locator('.dusk-state');
const picture = page => dusk(page).locator('canvas').evaluate(canvas => canvas.toDataURL());
const drag = async (page, from, to, {hold = 0} = {}) => {
  await dusk(page).hover(); // waits until the settings have stopped moving
  const box = await dusk(page).boundingBox(), y = box.y + box.height / 2;
  const x = share => box.x + box.height / 2 + share * (box.width - box.height);
  await page.mouse.move(x(from), y); await page.mouse.down();
  await page.mouse.move(x(to), y, {steps:12});
  if (hold) await page.waitForTimeout(hold);
  return () => page.mouse.up();
};

test('dragging the ball sets the sun and the site goes dark, for good', async ({page}, info) => {
  const {saved, errors} = await openSettings(page);
  await expect(dusk(page)).toHaveAttribute('aria-checked', 'false');
  await expect(state(page)).toContainText('Светлая');
  await expect(state(page)).toContainText('Полдень');
  await page.screenshot({path:info.outputPath('day.png')});
  const letGo = await drag(page, 0, .48, {hold:150});
  await expect(state(page)).toContainText('Закат');
  await expect(html(page)).toHaveAttribute('data-theme', 'light');
  await page.screenshot({path:info.outputPath('sunset.png')});
  await letGo();
  // Not far enough: the sun comes back up.
  await expect(state(page)).toContainText('Полдень');
  await expect(html(page)).toHaveAttribute('data-theme', 'light');
  await (await drag(page, 0, .6, {hold:150}))();
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
  await expect(state(page)).toContainText('Тёмная');
  await expect(state(page)).toContainText('Полночь');
  await expect(dusk(page)).toHaveAttribute('aria-checked', 'true');
  await page.screenshot({path:info.outputPath('night.png')});
  expect(saved).toEqual([]);
  await openAgain(page);
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
  await expect(state(page)).toContainText('Полночь');
  expect(errors).toEqual([]);
});

test('the ball stays in the hand past the horizon and back', async ({page}) => {
  await page.emulateMedia({reducedMotion:'no-preference'});
  await openSettings(page);
  const letGo = await drag(page, 0, .8);
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
  await expect(html(page)).not.toHaveClass(/theme-dusk/);
  const box = await dusk(page).boundingBox();
  await page.mouse.move(box.x + box.height / 2, box.y + box.height / 2, {steps:12});
  await expect(state(page)).toContainText('Полдень');
  await letGo();
  await expect(html(page)).toHaveAttribute('data-theme', 'light');
  await expect(dusk(page)).toHaveAttribute('aria-checked', 'false');
});

test('a press and the keyboard work, and nothing is drawn at rest', async ({page}) => {
  await openSettings(page);
  await dusk(page).click();
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
  await expect(state(page)).toContainText('Полночь');
  await dusk(page).focus();
  for (const [key, theme] of [['Space','light'], ['Enter','dark'], ['ArrowLeft','light'], ['ArrowLeft','light'], ['ArrowRight','dark'], ['Home','light'], ['ArrowUp','dark'], ['ArrowDown','light']]) {
    await page.keyboard.press(key);
    await expect(html(page)).toHaveAttribute('data-theme', theme);
  }
  await expect(state(page)).toContainText('Полдень');
  await page.waitForTimeout(1500);
  const frames = await page.evaluate(() => new Promise(resolve => {
    let drawn = 0;
    const draw = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (...args) { drawn += 1; return draw.apply(this, args); };
    setTimeout(() => { CanvasRenderingContext2D.prototype.drawImage = draw; resolve(drawn); }, 700);
  }));
  expect(frames).toBe(0);
});

test('saving other settings keeps the theme shown, not the one the account remembered', async ({page}) => {
  const {saved} = await openSettings(page, {theme:'light', stored:'dark'});
  await expect(dusk(page)).toHaveAttribute('aria-checked', 'false');
  await page.locator('#acct-timezone').fill('Asia/Samarkand');
  await page.getByRole('button', {name:'Сохранить', exact:true}).click();
  await expect(page.getByText('Настройки сохранены')).toBeVisible();
  expect(saved).toEqual([expect.objectContaining({theme:'light', timezone:'Asia/Samarkand'})]);
  await expect(html(page)).toHaveAttribute('data-theme', 'light');
});

test('a press counts even when the settings close before the sun is down', async ({page}) => {
  await openSettings(page);
  await page.evaluate(() => { document.querySelector('.dusk-switch').click(); document.querySelector('.acct-close').click(); });
  await expect(dusk(page)).toHaveCount(0);
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
  await openAgain(page);
  await expect(dusk(page)).toHaveAttribute('aria-checked', 'true');
});

test('with reduced motion the sun sets at once', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await openSettings(page);
  await dusk(page).click();
  await expect(state(page)).toContainText('Полночь', {timeout:500});
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
});

for (const [width, language, name] of [[360,'ru','Тёмная тема'], [390,'uz',"Qorong'i mavzu"], [1440,'en','Dark theme']]) {
  test(`the switch fits ${width}px and is named in ${language}`, async ({page}, info) => {
    await page.setViewportSize({width, height:812});
    const {errors} = await openSettings(page, {language});
    await expect(page.locator('.acct').getByRole('switch', {name, exact:true})).toBeVisible();
    const box = await dusk(page).boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.height).toBeGreaterThanOrEqual(60);
    expect(await page.locator('.acct').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    const day = await picture(page);
    await dusk(page).click();
    await expect(html(page)).toHaveAttribute('data-theme', 'dark');
    expect(await picture(page)).not.toBe(day);
    await page.screenshot({path:info.outputPath('settings.png')});
    expect(errors).toEqual([]);
  });
}
