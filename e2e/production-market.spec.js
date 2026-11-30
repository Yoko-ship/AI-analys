import { test, expect } from "@playwright/test";

// Never persist the temporary session in a trace or storage snapshot.
test.use({ trace: 'off' });

test('anonymous market requests require sign-in', async ({page}) => {
  test.skip(!process.env.E2E_PRODUCTION_SMOKE, 'Opt-in production verification');
  await page.goto('/market', {waitUntil: 'domcontentloaded'});
  await expect(page.locator('input[type="password"]').first()).toBeVisible();
  const status = await page.evaluate(async () => (await fetch('/api/market/stocks')).status);
  expect(status).toBe(401);
  await expect(page.locator('.market-table-wrap .market-ticker-btn')).toHaveCount(0);
});

// This spec talks to the real API: keep it out of the admin audience numbers
// (docs/prod-browser-testing.md).
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try { localStorage.setItem("uz_track_internal", "1"); } catch (e) { /* ignore */ }
  });
});

test("member market loads its code and real stock rows", async ({ page }, testInfo) => {
  test.skip(!process.env.E2E_PRODUCTION_SMOKE, "Opt-in public-site verification");
  test.skip(!process.env.E2E_SMOKE_TOKEN && !process.env.E2E_ORIGIN, 'Public route checks guest access');
  expect(Boolean(process.env.E2E_SMOKE_TOKEN)).toBe(true);
  await page.addInitScript(token => localStorage.setItem('uz_stock_analyzer_token', token), process.env.E2E_SMOKE_TOKEN);
  const failedScripts = [];
  const errors = [];
  page.on("requestfailed", request => {
    if (request.resourceType() === "script") failedScripts.push(request.url());
  });
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/market", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".market-table-wrap .market-ticker-btn").first()).toBeVisible({ timeout: 20000 });
  await expect(page.locator(".market-table-wrap .market-empty-cell")).toHaveCount(0);
  expect(failedScripts).toEqual([]);
  expect(errors).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("production-market.png"), fullPage: true });
});
