import { test, expect } from "@playwright/test";
import { openBoard, stocks } from "./helpers/market-board.js";

// A page switch used to download every read again, several of them twice: the
// board asked for its change columns and instrument list once with the version
// left from the previous visit and again with the new one, and nothing the
// server had declared fresh was reused.

// What the server declares for these reads (X-Max-Age, from each route's max-age).
const FRESH = { "/api/market/changes": 300, "/api/instruments": 300, "/api/market/stocks": 15, "/api/market/trade-stats": 15, "/api/profile": 30 };

async function countReads(page) {
  const counts = new Map();
  page.on("request", request => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/api/") && pathname !== "/api/track") counts.set(pathname, (counts.get(pathname) || 0) + 1);
  });
  return counts;
}

async function leaveAndReturn(page) {
  await page.locator('[data-track-control="site_navigation"][data-track-value="news"]').click();
  await expect(page).toHaveURL(/\/news/);
  await page.locator('[data-track-control="site_navigation"][data-track-value="market"]').click();
  await page.keyboard.press("Escape");
  await expect(page.locator(".market-table tbody tr")).toHaveCount(stocks.length);
  await page.waitForLoadState("networkidle");
}

test("returning to the board asks for each read at most once", async ({ page }) => {
  await openBoard(page, null);
  await page.waitForLoadState("networkidle");
  const counts = await countReads(page);
  await leaveAndReturn(page);
  const repeated = [...counts].filter(([, n]) => n > 1);
  expect(repeated, JSON.stringify([...counts])).toEqual([]);
});

test("reads the server declared fresh are reused when the reader comes back", async ({ page }) => {
  await openBoard(page, null, null, null, stocks, { fresh: FRESH });
  await page.waitForLoadState("networkidle");
  const counts = await countReads(page);
  await leaveAndReturn(page);
  for (const path of Object.keys(FRESH)) expect(counts.get(path) || 0, path).toBe(0);
});

test("the shell and the board share one read of the member's profile", async ({ page }) => {
  const counts = await countReads(page);
  await openBoard(page, null, null, null, stocks, { fresh: FRESH });
  await page.waitForLoadState("networkidle");
  expect(counts.get("/api/profile") || 0).toBeLessThanOrEqual(1);
});
