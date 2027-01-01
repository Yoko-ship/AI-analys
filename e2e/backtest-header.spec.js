// The header of the backtest, which has one control more than the other pages: «Экскурсия».
import { expect, test } from "@playwright/test";
import { backtestApi, openBacktest } from "./helpers/backtest-api.js";

const WIDTHS = [1000, 1030, 1100, 1180, 1181, 1240, 1280, 1366, 1440, 1600];

/** What is wrong with the header as it stands: controls that lie on one another, or outside the window. */
const faults = (page) => page.evaluate(() => {
  const shown = (node) => node.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && node.getBoundingClientRect().width > 0;
  const nav = document.querySelector(".topbar-nav"), all = [...document.querySelectorAll(".topbar :is(button, a)")].filter((node) => shown(node) && !node.closest("[inert]") && !node.matches(".topbar-nav-scrim"));
  const name = (node) => node.innerText.trim() || node.getAttribute("aria-label"), found = [];
  if (!nav.inert && nav.scrollWidth > nav.clientWidth + 1) found.push(`the menu is cut: ${nav.scrollWidth} in ${nav.clientWidth}`);
  all.forEach((one, i) => {
    const a = one.getBoundingClientRect();
    if (a.left < 0 || a.right > document.documentElement.clientWidth) found.push(`«${name(one)}» is outside: ${Math.round(a.right)}`);
    for (const other of all.slice(i + 1)) {
      const b = other.getBoundingClientRect();
      if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > .5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > .5) found.push(`«${name(one)}» lies on «${name(other)}»`);
    }
  });
  return found;
});

for (const admin of [false, true]) for (const [language, path] of [["ru", "/backtest"], ["uz", "/uz/backtest"], ["en", "/backtest"]]) {
  test(`no control of the header lies on another or leaves the window (${language}, ${admin ? "administrator" : "member"})`, async ({ page }) => {
    await backtestApi(page, { member: true, admin, language });
    await page.setViewportSize({ width: 1600, height: 800 });
    await openBacktest(page, "?t=HMKB", path);
    const tour = page.getByTestId("bt-tour-start");
    if (admin) await expect(page.locator(".topbar-admin")).toBeVisible();
    const found = {};
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(120);
      const wrong = await faults(page);
      if (wrong.length) found[width] = wrong;
      // An icon alone still has its name.
      await expect(tour).toBeVisible();
      await expect(tour).toHaveAttribute("title", await tour.getAttribute("aria-label"));
    }
    expect(found).toEqual({});
  });
}
