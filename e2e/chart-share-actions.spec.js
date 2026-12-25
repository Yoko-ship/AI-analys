// What the company chart and the advanced chart say happened: a split or a free
// additional issue, in the note under the chart and on the card of its label.
import { test, expect } from "@playwright/test";

const TICKER = "ALSM";
const SECURITY = { name: "Alskom", company_name: "Alskom", security_type: "stock", last_price: 900, close_price: 900, industry: "Insurance" };
const sessions = (() => {
  const out = [];
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  for (let back = 300; back >= 0; back -= 1) {
    const day = new Date(end.getTime() - back * 864e5);
    if (day.getUTCDay() % 6 === 0) continue;
    const close = 900 + (back * 37) % 15;
    out.push({ date: day.toISOString().slice(0, 10), open: close, high: close + 5, low: close - 5, close, value: 1e7 });
  }
  return out;
})();
const ADJUSTMENTS = [
  { ex_date: sessions.at(-120).date, ratio: 2, kind: "split", factor: 0.5 },
  { ex_date: sessions.at(-50).date, ratio: 1.5, kind: "bonus", factor: 0.666667 },
];

async function open(page, path, lang) {
  await page.addInitScript((language) => {
    localStorage.setItem("uz_stock_analyzer_language", language);
    localStorage.setItem("uz_stock_analyzer_token", "e2e-token");
    sessionStorage.setItem("uz_sponsor_seen", "1");
  }, lang);
  await page.route("**/api/**", (route) => {
    const { pathname } = new URL(route.request().url());
    const json = (body) => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    if (pathname === "/api/securities") return json({ ok: true, securities: { [TICKER]: SECURITY } });
    if (pathname === `/api/securities/${TICKER}/info`) return json({ ok: true, security: SECURITY });
    if (pathname === `/api/price-history/${TICKER}`) return json({ ok: true, points: sessions, adjustments: ADJUSTMENTS });
    if (pathname === `/api/company/${TICKER}/metrics`) return json({ ok: true, quality: { candles_enabled: true } });
    if (pathname === "/api/auth/me") return json({ user: { id: 1, email: "reader@example.com", full_name: "Reader" } });
    return json({});
  });
  await page.goto(`${lang === "uz" ? "/uz" : ""}${path}`);
}

for (const [lang, name, issue, split] of [
  ["ru", "Сплит", "Доп. эмиссия", "Дробление акций"],
  ["uz", "Split", "Qo'shimcha emissiya", "Aksiyalarni maydalash"],
  ["en", "Split", "Additional issue", "Share split"],
]) {
  for (const [chart, path] of [["company", `/company/${TICKER}`], ["advanced", `/chart/${TICKER}`]]) {
    test(`${chart} chart names an additional issue and a split (${lang})`, async ({ page }) => {
      await open(page, path, lang);
      const note = page.getByTestId("chart-splits-note");
      await expect(note).toContainText(`${name} 1:2 —`);
      await expect(note).toContainText(`${name} 2:3 (${issue.toLowerCase()}) —`);

      const labels = page.locator('.chart-event-badge[data-event-type="split"]');
      const card = page.getByTestId("chart-event-card");
      await expect(labels).toHaveText([`${name} 1:2`, `${name} 2:3`]);
      for (const [index, said] of [split, issue].entries()) {
        await labels.nth(index).click();
        await expect(card).toContainText(said);
        await expect(page.locator("#root")).not.toContainText(/бонус|bonus/i);
      }
    });
  }
}
