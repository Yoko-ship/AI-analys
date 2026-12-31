// The privacy policy and the account deletion page: Google Play and people
// without an account open them by address, and every page leads to them.
import { test, expect } from "@playwright/test";
import { openGuestSite } from "./helpers/guest-site.js";

for (const [path, heading] of [
  ["/privacy", "Политика конфиденциальности"], ["/account-deletion", "Удаление аккаунта"],
  ["/uz/privacy", "Maxfiylik siyosati"], ["/uz/account-deletion", "Hisobni o‘chirish"],
]) {
  test(`${path} opens without an account at 320px, guest reading on or off`, async ({ page }) => {
    const site = await openGuestSite(page, path, { language: path.startsWith("/uz") ? "uz" : "ru", width: 320 });
    await expect(page.locator(".legal-page h1")).toHaveText(heading);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    site.pass = "closed";
    await page.evaluate(() => localStorage.removeItem("uz_app_guest_pass"));
    await page.reload();
    await expect(page.locator(".legal-page h1")).toHaveText(heading);
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    expect(site.errors).toEqual([]);
  });
}

test("the footer leads to the policy, and the policy to account deletion", async ({ page }) => {
  await openGuestSite(page, "/market", { language: "ru", width: 1440 });
  await page.locator(".app-footer").getByRole("link", { name: "Политика конфиденциальности" }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await page.locator(".legal-page").getByRole("link", { name: "Удаление аккаунта" }).click();
  await expect(page).toHaveURL(/\/account-deletion$/);
  await page.getByRole("button", { name: "Открыть профиль" }).click();
  await expect(page.locator('input[type="password"]').first()).toBeVisible();
});
