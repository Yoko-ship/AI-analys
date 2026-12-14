import { test, expect } from "@playwright/test";

// The sign-in page: a brand side and a stepped card whose screens change behind
// a liquid wipe. Registration walks contact → password → emailed code →
// interests → done; every step maps to something the server really does.

const USER = { id: 1, email: "reader@example.test", full_name: "Азиз", email_verified: true };

async function mockAuthPageApi(page, { emailCodes = true, overrides = {} } = {}) {
  const calls = [];
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    calls.push({ path, method: request.method(), body: request.postData() ? JSON.parse(request.postData()) : null, authorization: request.headers().authorization });
    const send = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (overrides[path]) return overrides[path](send, calls);
    const signedIn = request.headers().authorization === "Bearer tok-1";
    if (path === "/api/auth/me") return signedIn ? send({ user: USER }) : send({ detail: "Not authenticated" }, 401);
    if (path === "/api/auth/options") return send({ ok: true, email_codes: emailCodes });
    if (path === "/api/auth/register") {
      return send(emailCodes ? { ok: true, verification_required: true, email: USER.email } : { ok: true, token: "tok-1", user: USER });
    }
    if (path === "/api/auth/email/verify") return send({ ok: true, token: "tok-1", user: USER });
    if (path === "/api/profile") return send({ ok: true, user: USER, preferences: {}, favorites: [], notes: [], security: {} });
    return send({ ok: true, items: [], companies: [], stocks: [], securities: {} });
  });
  return calls;
}

const heading = (page, name) => page.getByRole("heading", { name, level: 1 });
const step = (page) => page.locator(".auth-road [aria-current=step]");

async function fillContact(page, { name = "Азиз", email = "Reader@Example.test" } = {}) {
  await page.getByRole("button", { name: "Создать", exact: true }).click();
  await expect(heading(page, "Создайте аккаунт")).toBeVisible();
  await page.getByLabel("Имя и фамилия").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Продолжить", exact: true }).click();
}

async function fillPassword(page, password = "Samarqand-Registon-1") {
  await expect(heading(page, "Придумайте пароль")).toBeVisible();
  await page.getByLabel("Пароль", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Создать аккаунт", exact: true }).click();
}

test("sign-in shows the brand side and working controls", async ({ page }, testInfo) => {
  await mockAuthPageApi(page);
  await page.goto("/login");
  await expect(page.locator("header.topbar")).toBeVisible();
  await expect(heading(page, "С возвращением")).toBeVisible();
  await expect(page.locator(".auth-side")).toContainText("Большая картина.");
  await expect(page.locator(".auth-road")).toHaveCount(0);

  const password = page.getByLabel("Пароль", { exact: true });
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Показать пароль" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await expect(page.getByRole("button", { name: "Продолжить с Google" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("auth-desktop.png"), fullPage: true });
});

test("registration walks every step and saves the chosen interests", async ({ page }) => {
  const calls = await mockAuthPageApi(page);
  await page.goto("/login");
  await fillContact(page);
  await expect(step(page)).toContainText("Пароль");
  expect(calls.some((c) => c.path === "/api/auth/register")).toBe(false);
  await fillPassword(page);

  await expect(heading(page, "Подтвердите email")).toBeVisible();
  await expect(step(page)).toContainText("Код подтверждения");
  // Six digits are enough: the code is sent without another press, once.
  await page.getByLabel("Код из письма").fill("123 456");

  await expect(heading(page, "Что вам интересно?")).toBeVisible();
  await expect(step(page)).toContainText("Ваши интересы");
  expect(await page.evaluate(() => localStorage.getItem("uz_stock_analyzer_token"))).toBe("tok-1");
  const banks = page.getByRole("button", { name: "Банки", exact: true });
  await banks.click();
  await expect(banks).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Готово", exact: true }).click();

  await expect(heading(page, "Аккаунт создан, Азиз")).toBeVisible();
  expect(calls.filter((c) => c.path === "/api/auth/email/verify")).toHaveLength(1);
  expect(calls.find((c) => c.path === "/api/auth/register").body)
    .toMatchObject({ email: "Reader@Example.test", full_name: "Азиз", password: "Samarqand-Registon-1" });
  expect(calls.find((c) => c.path === "/api/profile/preferences"))
    .toMatchObject({ method: "PATCH", body: { investment_interests: ["banks"] }, authorization: "Bearer tok-1" });

  await page.getByRole("button", { name: "Открыть рынок" }).click();
  await expect(page).toHaveURL(/\/market$/);
  await page.goBack();
  await expect(heading(page, "Что вам интересно?")).toHaveCount(0);
});

test("without emailed codes registration has no code step, and interests can be skipped", async ({ page }) => {
  const calls = await mockAuthPageApi(page, { emailCodes: false });
  await page.goto("/login");
  await fillContact(page);
  await expect(page.locator(".auth-road li")).toHaveCount(3);
  await fillPassword(page);
  await expect(heading(page, "Что вам интересно?")).toBeVisible();
  await page.getByRole("button", { name: "Пропустить" }).click();
  await expect(heading(page, "Аккаунт создан, Азиз")).toBeVisible();
  expect(calls.some((c) => c.path === "/api/profile/preferences")).toBe(false);
});

test("registering from a locked page returns to it after the welcome", async ({ page }) => {
  await mockAuthPageApi(page);
  await page.goto("/news");
  await fillContact(page);
  await fillPassword(page);
  await page.getByLabel("Код из письма").fill("123456");
  await page.getByRole("button", { name: "Пропустить" }).click();
  await page.getByRole("button", { name: "Продолжить", exact: true }).click();
  await expect(page.locator(".auth-hub-page")).toHaveCount(0);
  await expect(page).toHaveURL(/\/news$/);
});

test("leaving the interests step by the menu ends the welcome", async ({ page }) => {
  await mockAuthPageApi(page);
  await page.goto("/news");
  await fillContact(page);
  await fillPassword(page);
  await page.getByLabel("Код из письма").fill("123456");
  await expect(heading(page, "Что вам интересно?")).toBeVisible();
  await page.locator(".topbar-nav").getByRole("button", { name: "Обратная связь" }).click();
  await expect(page.locator(".auth-hub-page")).toHaveCount(0);
  await expect(page).toHaveURL(/\/feedback$/);
});

test("a malformed address is refused on the contact step", async ({ page }) => {
  await mockAuthPageApi(page);
  await page.goto("/login");
  await fillContact(page, { email: "reader@example" });
  const email = page.getByLabel("Email");
  await expect(email).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText("Проверьте адрес почты")).toBeVisible();
  await expect(email).toBeFocused();
  await email.fill("reader@example.test");
  await expect(email).not.toHaveAttribute("aria-invalid", "true");
});

test("an address the server refuses leads back to the contact step", async ({ page }) => {
  await mockAuthPageApi(page, { emailCodes: false, overrides: {
    "/api/auth/register": (send) => send({ detail: "Email already registered" }, 409),
  } });
  await page.goto("/login");
  await fillContact(page);
  await fillPassword(page);
  await expect(heading(page, "Создайте аккаунт")).toBeVisible();
  await expect(page.locator(".auth-message")).toContainText("уже зарегистрирован");
  await expect(page.getByLabel("Email")).toHaveValue("Reader@Example.test");
});

test("a wrong code is explained, cleared, and can be retyped", async ({ page }) => {
  const calls = await mockAuthPageApi(page, { overrides: {
    "/api/auth/email/verify": (send, all) => (all.at(-1).body.code === "654321"
      ? send({ ok: true, token: "tok-1", user: USER }) : send({ detail: "Invalid or expired code" }, 400)),
  } });
  await page.goto("/login");
  await fillContact(page);
  await fillPassword(page);
  const code = page.getByLabel("Код из письма");
  await code.fill("000000");
  await expect(page.locator(".auth-message")).toContainText("Неверный код или срок его действия истёк");
  await expect(code).toHaveValue("");
  await code.fill("654321");
  await expect(heading(page, "Что вам интересно?")).toBeVisible();
  expect(calls.filter((c) => c.path === "/api/auth/email/verify").map((c) => c.body.code)).toEqual(["000000", "654321"]);
});

for (const theme of ["dark", "light"]) {
  test(`fields keep the card's own paint in the ${theme} theme`, async ({ page }) => {
    // Site-wide dark rules fill every input with !important; over the drawn
    // code cells that fill hid the digits.
    await page.addInitScript((value) => localStorage.setItem("uz_stock_analyzer_theme", value), theme);
    await page.setViewportSize({ width: 390, height: 844 });
    await mockAuthPageApi(page);
    await page.goto("/login");
    const remember = page.getByRole("checkbox", { name: "Запомнить меня" });
    const middle = (box) => box.y + box.height / 2;
    expect(Math.abs(middle(await remember.boundingBox()) - middle(await page.locator(".auth-remember span").boundingBox()))).toBeLessThan(2);

    await fillContact(page);
    await fillPassword(page);
    const code = page.getByLabel("Код из письма");
    await code.fill("12");
    await expect(page.locator(".auth-code-cells span").nth(1)).toHaveText("2");
    await expect(code).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(code).toHaveCSS("color", "rgba(0, 0, 0, 0)");
    await expect(code).toHaveCSS("outline-style", "none");
    // Only the cell that takes the next digit is marked, not the whole group.
    await expect(code).toBeFocused();
    await expect(code).toHaveCSS("box-shadow", "none");
    await expect(page.locator(".auth-code-cells span").nth(2)).not.toHaveCSS("box-shadow", "none");
    await expect(page.locator(".auth-code-cells span").nth(0)).toHaveCSS("box-shadow", "none");
  });
}

test("changing the email from the code step keeps what was typed", async ({ page }) => {
  await mockAuthPageApi(page);
  await page.goto("/login");
  await fillContact(page);
  await fillPassword(page);
  await page.getByRole("button", { name: "Изменить email" }).click();
  await expect(heading(page, "Создайте аккаунт")).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue("Reader@Example.test");
  await expect(page.getByLabel("Имя и фамилия")).toHaveValue("Азиз");
});

test("the liquid wipe covers the card mid-change and leaves it clear", async ({ page }) => {
  await mockAuthPageApi(page);
  await page.goto("/login");
  const painted = () => page.locator(".auth-liquid").evaluate((canvas) => {
    if (!canvas.width || !canvas.height) return 0;
    const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
    let filled = 0;
    for (let i = 3; i < data.length; i += 400) if (data[i] > 0) filled += 1;
    return filled / Math.ceil(data.length / 400);
  });
  await expect.poll(painted).toBe(0);
  await page.getByRole("button", { name: "Создать", exact: true }).click();
  await expect.poll(painted, { intervals: [30] }).toBeGreaterThan(0.9);
  await expect.poll(painted).toBe(0);
  await expect(heading(page, "Создайте аккаунт")).toBeVisible();
});

test("reduced motion changes screens without the wipe", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockAuthPageApi(page);
  await page.goto("/login");
  await page.getByRole("button", { name: "Создать", exact: true }).click();
  await expect(heading(page, "Создайте аккаунт")).toBeVisible({ timeout: 250 });
  expect(await page.locator(".auth-liquid").evaluate((canvas) => canvas.dataset.running || "")).toBe("");
});

for (const language of ["ru", "en", "uz"]) {
  test(`every screen fits a 360px phone in ${language}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await page.addInitScript((lang) => localStorage.setItem("uz_stock_analyzer_language", lang), language);
    await mockAuthPageApi(page);
    const fits = async (name) => {
      await expect(page.locator(".auth-body h1")).toBeVisible();
      const wide = await page.evaluate(() => {
        const card = document.querySelector(".auth-hub-card").getBoundingClientRect();
        const spilled = [...document.querySelectorAll(".auth-body *")].filter((el) => {
          const box = el.getBoundingClientRect();
          return box.width && (box.right > card.right + 1 || box.left < card.left - 1);
        }).map((el) => el.className || el.tagName);
        return { spilled, page: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      });
      expect(wide, name).toEqual({ spilled: [], page: 0 });
      await page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });
    };
    const body = page.locator(".auth-body");
    const screen = (name) => expect(page.locator(`.auth-body[data-screen="${name}"]`)).toBeVisible();
    await page.goto("/login");
    await screen("login"); await fits("login");
    await body.locator(".auth-switch button").click();
    await screen("contact"); await fits("contact");
    await body.locator("input[type=email]").fill("a-rather-long-mailbox-name.for-a-phone@example-company.test");
    await body.locator("button[type=submit]").click();
    await screen("password"); await body.locator("input[autocomplete=new-password]").fill("12345678"); await fits("password");
    await body.locator("input[autocomplete=new-password]").fill("Violin-Lamp-Tree-77");
    await body.locator("button[type=submit]").click();
    await screen("verify"); await fits("verify");
    await body.locator("input[autocomplete=one-time-code]").fill("123456");
    await screen("interests"); await fits("interests");
    await body.locator(".auth-link-button").click();
    await screen("done"); await fits("done");
  });
}

test("audit: password recovery has a comfortable phone target", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockAuthPageApi(page);
  await page.goto("/login");
  const box = await page.getByRole("button", { name: "Забыли пароль?", exact: true }).boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
});
