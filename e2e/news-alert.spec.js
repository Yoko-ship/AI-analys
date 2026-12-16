// An administrator learns in the bell that the news has stopped, in plain words,
// in their language, and gets from there to the page about it.
import { test, expect } from "@playwright/test";

const SHOTS = process.env.NEWS_ALERT_SHOTS;
const EXPECT = {
  ru: ["Новости перестали обновляться", "Нужно войти заново. Последнее обновление: 05.12.2026."],
  uz: ["Yangiliklar yangilanmay qoldi", "Qaytadan kirish kerak. Oxirgi yangilanish: 05.12.2026."],
  en: ["The news has stopped updating", "Someone needs to sign in again. Last update: 05.12.2026."],
};

async function open(page, language) {
  const user = { id: 7, full_name: "E2E Admin", email: "admin@example.test", created_at: "2026-07-01T10:00:00Z",
    avatar_data_url: null, pro_access: false, is_admin: true, admin_role: "administrator" };
  await page.addInitScript(lang => {
    localStorage.setItem("uz_stock_analyzer_token", "e2e-token");
    localStorage.setItem("uz_stock_analyzer_language", lang);
  }, language);
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    const send = body => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/api/auth/me") return send({ user });
    if (path === "/api/profile") return send({ ok: true, user, stats: {}, security: { email_verified: true }, notes: [],
      preferences: { language, theme: "light", text_scale: 100 }, favorites: [], recent_analyses: [] });
    if (path === "/api/notifications") return send({ ok: true, count: 1, total: 1, items: [
      { id: "n1", read: false, ticker: "ADMIN", report_form: "NEWS", year: null, quarter: 0, title: "",
        kind: "news_signed_out", detected_at: "2026-12-05T11:26:02+00:00", href: "/admin/streams" }] });
    if (path === "/api/market/stocks") return send({ stocks: [] });
    return send({ ok: true });
  });
  await page.goto("/market");
  await page.locator(".notif-bell").click();
  return page.locator(".notif-item").first();
}

for (const width of [1440, 390]) for (const language of ["ru", "uz", "en"]) {
  test(`the news alert reads plainly in ${language} at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const item = await open(page, language);
    await expect(item.locator(".notif-item-title")).toHaveText(EXPECT[language][0]);
    await expect(item.locator(".notif-item-sub")).toContainText(EXPECT[language][1]);
    await expect(item).not.toContainText("ADMIN");
    const panel = await page.locator(".notif-panel").boundingBox();
    expect(panel.x).toBeGreaterThanOrEqual(0);
    expect(panel.x + panel.width).toBeLessThanOrEqual(width);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/alert-${language}-${width}.png` });
  });
}

test("the news alert opens the page about data collection", async ({ page }) => {
  await (await open(page, "ru")).locator(".notif-item-main").click();
  await expect(page).toHaveURL(/\/admin\/streams/);
});
