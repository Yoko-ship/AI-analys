import { test, expect } from "@playwright/test";

// Sign-out used to live only on the profile page — a small header button on
// desktop and an unlabeled «↪» icon on phones — so users could not find it.
// The top bar now carries the account on every page.

const user = { id: 99, full_name: "E2E Investor", email: "e2e@test.uz", created_at: "2026-07-01T10:00:00Z", avatar_data_url: null };
const profile = { ok: true, user, stats: { total_analyses: 0 }, preferences: { language: "ru", theme: "dark", text_scale: 100 }, security: { email_verified: true }, notes: [], favorites: [], recent_analyses: [] };

async function mockApi(page, { signedIn }) {
  const calls = [];
  if (signedIn) await page.addInitScript(() => localStorage.setItem("uz_stock_analyzer_token", "e2e-token"));
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    calls.push(path);
    const send = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/api/auth/me") return signedIn ? send({ user }) : send({ detail: "Not authenticated" }, 401);
    if (path === "/api/profile") return send(profile);
    if (path === "/api/market/stocks") return send({ stocks: [] });
    if (path === "/api/companies") return send({ companies: [] });
    return send({ ok: true });
  });
  return calls;
}

for (const [device, viewport] of [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]]) {
  for (const signedIn of [false, true]) {
    test(`language and theme live under the avatar on ${device}, signed in: ${signedIn}`, async ({ page }, testInfo) => {
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.setViewportSize(viewport);
      await mockApi(page, { signedIn });
      await page.goto('/');
      await expect(page.locator('#languageSelect')).not.toBeVisible();
      await expect(page.getByRole('group', { name: 'Тема' })).not.toBeVisible();
      const avatar = page.locator('.topbar .account-button');
      await avatar.click();
      const preferences = page.getByRole('dialog', { name: /Аккаунт/ });
      await expect(preferences.getByRole('combobox', { name: 'Язык', exact: true })).toBeVisible();
      // Both themes stand side by side as chips, like the sector filter on the
      // home page; the one shown is pressed, and picking it again changes nothing.
      const themes = preferences.getByRole('group', { name: 'Тема' });
      const chip = { light: themes.getByRole('button', { name: 'Светлая', exact: true }), dark: themes.getByRole('button', { name: 'Тёмная', exact: true }) };
      await expect(themes.getByRole('button')).toHaveCount(2);
      const initialTheme = await page.locator('html').getAttribute('data-theme');
      const changedTheme = initialTheme === 'dark' ? 'light' : 'dark';
      await expect(chip[initialTheme]).toHaveAttribute('aria-pressed', 'true');
      await expect(chip[changedTheme]).toHaveAttribute('aria-pressed', 'false');
      await chip[initialTheme].click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', initialTheme);
      await chip[changedTheme].click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', changedTheme);
      await expect(chip[changedTheme]).toHaveAttribute('aria-pressed', 'true');
      await expect(chip[initialTheme]).toHaveAttribute('aria-pressed', 'false');
      await expect(preferences).toBeVisible();
      for (const name of ['light', 'dark']) await expect(chip[name]).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: testInfo.outputPath(`avatar-${changedTheme}.png`), animations: 'disabled' });
      await chip[initialTheme].click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', initialTheme);
      await page.screenshot({ path: testInfo.outputPath(`avatar-${initialTheme}.png`), animations: 'disabled' });
      const box = await preferences.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      await preferences.getByRole('combobox').click();
      await page.getByRole('option', { name: 'O‘zbekcha', exact: true }).click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'uz');
      await expect(page).toHaveURL(/\/uz$/);
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).not.toBeVisible();
      await expect(avatar).toBeFocused();
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('lang', 'uz');
      await expect(page.locator('html')).toHaveAttribute('data-theme', initialTheme);
      expect(errors).toEqual([]);
    });
  }

  for (const path of ['/', '/market']) {
  test(`signed-in user can sign out from the top bar on ${device} at ${path}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const calls = await mockApi(page, { signedIn: true });
    await page.goto(path);

    const account = page.locator(".topbar").getByRole("button", { name: /Аккаунт/ });
    await expect(account).toBeVisible();
    await expect(account).toHaveText("EI");
    await account.click();

    const menu = page.getByRole("dialog", { name: /Аккаунт/ });
    await expect(menu.getByText("E2E Investor")).toBeVisible();
    await expect(menu.getByText("e2e@test.uz")).toBeVisible();
    await expect(menu.getByRole("button", { name: "Профиль" })).toBeVisible();
    await menu.getByRole("button", { name: "Выйти" }).click();

    expect(calls).toContain("/api/auth/logout");
    await expect(page.locator(".topbar").getByRole("button", { name: "Войти" })).toBeVisible();
    await expect(account).not.toHaveText("EI");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("uz_stock_analyzer_token"))).toBeNull();
  });
  }
}

test("the account menu opens the profile and closes on Escape", async ({ page }) => {
  await mockApi(page, { signedIn: true });
  await page.goto("/market");
  const account = page.locator(".topbar").getByRole("button", { name: /Аккаунт/ });
  await account.click();
  await expect(page.getByRole("dialog", { name: /Аккаунт/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: /Аккаунт/ })).toHaveCount(0);

  await account.click();
  await page.getByRole("dialog", { name: /Аккаунт/ }).getByRole("button", { name: "Профиль" }).click();
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByRole("dialog", { name: /Аккаунт/ })).toHaveCount(0);
});

test("signed-out visitor sees a sign-in button in the top bar", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page, { signedIn: false });
  await page.goto("/market");
  const signIn = page.locator(".topbar").getByRole("button", { name: "Войти" });
  await expect(signIn).toBeVisible();
  await signIn.click();
  await expect(page).toHaveURL(/\/login$/);
});

test('audit: guests have one sign-in action in the desktop header',async({page})=>{
  await page.setViewportSize({width:1440,height:900});await mockApi(page,{signedIn:false});await page.goto('/market');
  await expect(page.locator('.topbar').getByRole('button',{name:/^(Вход|Войти)$/})).toHaveCount(1);
});

test("the top bar still fits a phone without horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await mockApi(page, { signedIn: true });
  await page.goto("/market");
  await expect(page.locator(".topbar").getByRole("button", { name: /Аккаунт/ })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(overflow).toBe(false);
});

test("the open account menu stays fully on screen on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await mockApi(page, { signedIn: true });
  await page.goto("/market");
  await page.locator(".topbar").getByRole("button", { name: /Аккаунт/ }).click();
  const box = await page.getByRole("dialog", { name: /Аккаунт/ }).boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  await expect(page.getByRole("button", { name: "Выйти" })).toBeInViewport();
});

// However quickly the press follows, it closes one thing: the open language list, or
// else the menu. A slow page used to close both at once, or to miss the press.
test("a quick press outside closes the language list first and the menu next", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("uz_sponsor_seen", "1"));
  await mockApi(page, { signedIn: false });
  await page.goto("/");
  const menu = page.locator(".account-preferences"), list = page.getByRole("listbox");
  await page.locator(".topbar .account-button").click();
  await expect(menu).toBeVisible();
  await page.locator("#languageSelect").focus();
  // All in one turn of the page: the list is drawn, nothing slower has run yet.
  await page.evaluate(async () => {
    const at = { bubbles: true, cancelable: true, composed: true, button: 0, pointerType: "mouse" };
    document.querySelector("#languageSelect").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    while (!document.querySelector(".language-menu")) await Promise.resolve();
    document.documentElement.dispatchEvent(new PointerEvent("pointerdown", at));
    document.documentElement.dispatchEvent(new MouseEvent("click", at));
  });
  await expect(list).toHaveCount(0);
  await expect(menu).toBeVisible();
  await expect(page.locator("#languageSelect")).toBeFocused();
  await page.mouse.click(20, 400);
  await expect(menu).toHaveCount(0);
});

test("a press outside right after the menu opens is not lost, and a stopped scroll keeps it open", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("uz_sponsor_seen", "1"));
  await mockApi(page, { signedIn: false });
  await page.goto("/");
  const menu = page.locator(".account-preferences");
  await expect(page.locator(".landing-hero")).toBeVisible();
  // Both presses in one turn of the page: the menu is drawn, nothing slower has run yet.
  await page.evaluate(async () => {
    const at = { bubbles: true, cancelable: true, composed: true, button: 0, pointerType: "mouse" };
    document.querySelector(".topbar .account-button").click();
    while (!document.querySelector(".account-preferences")) await Promise.resolve();
    const outside = document.querySelector(".landing-hero");
    outside.dispatchEvent(new PointerEvent("pointerdown", at));
    outside.dispatchEvent(new MouseEvent("click", at));
  });
  await expect(menu).toHaveCount(0);
  // A finger that lands outside and scrolls makes no click.
  await page.locator(".topbar .account-button").click();
  await expect(menu).toBeVisible();
  await page.waitForTimeout(300);
  await page.locator(".landing-hero").dispatchEvent("pointerdown", { button: 0, pointerType: "touch" });
  await page.waitForTimeout(200);
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(page.locator(".topbar .account-button")).toBeFocused();
});

test("a second Escape closes the menu even while the language list is still fading out", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("uz_sponsor_seen", "1"));
  await mockApi(page, { signedIn: false });
  await page.goto("/");
  const avatar = page.locator(".topbar .account-button"), menu = page.locator(".account-preferences"), list = page.getByRole("listbox");
  // Hold the fading list on the page, as a busy computer does.
  await page.addStyleTag({ content: ".language-menu[data-state=closed] { animation: held-list 3s !important; } @keyframes held-list { from { opacity: .99; } }" });
  await avatar.click();
  await page.locator("#languageSelect").click();
  await expect(list).toBeVisible();
  await page.waitForTimeout(300);
  await page.keyboard.press("Escape");
  await expect(page.locator(".language-menu[data-state=closed]")).toBeAttached();
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0, { timeout: 1500 });
  await expect(avatar).toBeFocused();
});
