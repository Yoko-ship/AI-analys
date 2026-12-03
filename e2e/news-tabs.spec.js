// Both news feeds and the calendar share the page's navigation row.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { test, expect } from "@playwright/test";

const press = JSON.parse(readFileSync(new URL("../tests/fixtures/news-search.json", import.meta.url), "utf8"));
const filing = { ...press, id: 6576, source_id: "openinfo_facts", source: "OpenInfo",
  title: '"Olmaliq KMK" AJ: Решения высшего органа управления', title_ru: null, summary_ru: "Решения эмитента." };

test('stock-exchange news has no commodity-exchange tag while UZEX news retains URTS', async ({page}) => {
  const items = JSON.parse(execFileSync('.venv/bin/python', ['-c', `
import dbx,json,tempfile
from pathlib import Path
import catalogue.storage as storage
import news_store
with tempfile.TemporaryDirectory() as folder:
 storage._catalog_db_path=lambda: folder+'/news.db'
 records=json.loads(Path('tests/fixtures/news-exchange-identities.json').read_text())
 news_store.upsert_news([{**r,'relevant':True,'relevance_score':.9} for r in records])
 print(json.dumps(news_store.get_news_feed(days=3650)))
 dbx.reset_pools()
`], {encoding:'utf8',env:{...process.env,DATABASE_URL:'',DATABASE_PUBLIC_URL:'',DATABASE_BACKEND:'sqlite',PYTHON_DOTENV_DISABLED:'1'}}));
  await openNews(page);
  await page.route('**/api/news/feed?**', route => route.fulfill({json:{ok:true,items}}));
  await page.reload();
  const stock = page.locator('.newsdesk-row').filter({hasText:'Объём торгов на РФБ «Тошкент» достиг 10,53 трлн сумов'});
  await expect(stock).toHaveCount(1);
  await expect(stock).not.toContainText('URTS');
  const commodity = page.locator('.newsdesk-row').filter({hasText:'UZEX увеличила объём биржевых сделок на 29% за девять месяцев'});
  await expect(commodity).toContainText('URTS');
});

async function openNews(page, path = "/news", { admin = false, outlets } = {}) {
  const asked = [];
  page.on("pageerror", error => { throw error; });
  await page.addInitScript(() => {
    sessionStorage.setItem("uz_sponsor_seen", "1");
    localStorage.setItem("uz_track_internal", "1");
  });
  await page.addInitScript(() => localStorage.setItem("uz_stock_analyzer_token", "admin-token"));
  await page.route("**/api/**", route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/news/feed") {
      asked.push({ section: url.searchParams.get("section"), category: url.searchParams.get("category") });
      if (outlets) {
        const chosen = url.searchParams.getAll("publisher");
        const items = outlets.filter(item => !chosen.length || chosen.includes(item.source));
        const publishers = url.searchParams.get("include_publishers") === "true" ? outlets.map(item => item.source) : undefined;
        return route.fulfill({ json: { ok: true, items, publishers } });
      }
      const items = url.searchParams.get("section") === "general" ? [press] : [press, filing];
      return route.fulfill({ json: { ok: true, count: items.length, items } });
    }
    if (url.pathname === "/api/news/corporate-events") {
      return route.fulfill({ json: { ok: true, sources: {}, categories: {}, facts: {}, items: [] } });
    }
    if (url.pathname === "/api/auth/me") {
      return route.fulfill({ json: { user: { id: 1, email: "reader@example.test", full_name: "Reader", is_admin: admin } } });
    }
    return route.fulfill({ json: { ok: true, items: [] } });
  });
  await page.route(press.image_url, route => route.abort());
  await page.goto(path);
  return asked;
}

test("news tabs open both feeds and the calendar and general news excludes issuer disclosures", async ({ page }) => {
  const asked = await openNews(page);
  const tabs = page.locator(".newsdesk-tabs .newsdesk-tab");
  await expect(tabs).toHaveText(["Общие новости", "Корпоративные новости", "Календарь"]);
  await expect(page.locator(".newsdesk-tab.active")).toHaveText("Общие новости");
  await expect(page.locator(".newsdesk-tab-more")).toHaveCount(0);
  await expect(page.locator(".newsdesk-rows")).toContainText(press.title);
  await expect(page.locator(".newsdesk-side, .newsdesk-mood")).toHaveCount(0);
  await expect(page.locator(".newsdesk-rows")).not.toContainText(filing.title);
  await expect(page.locator(".newsdesk-row-kicker").first()).toContainText(press.source);
  expect(asked).toEqual([{ section: "general", category: null }]);
  await tabs.getByText("Корпоративные новости", { exact: true }).click();
  await expect(page.getByTestId("corporate-events")).toBeVisible();
  await expect(page).toHaveURL(/\/news\?tab=corporate$/);
  expect(asked).toHaveLength(1);
  await page.locator(".newsdesk-subtabs").getByRole("button", { name: "Акции", exact: true }).click();
  await expect(page).toHaveURL(/tab=corporate&instrument=stock$/);
  await tabs.getByText("Календарь", { exact: true }).click();
  await expect(page).toHaveURL(/\/news\?tab=calendar$/);
  await expect(page.locator(".newscal")).toBeVisible();
  await expect(page.locator(".newsdesk-tab.active")).toHaveText("Календарь");
  await expect(page.locator(".newsdesk-subtabs")).toHaveCount(0);
  expect(asked).toHaveLength(1);
  await page.reload();
  await expect(page.locator(".newsdesk-tab.active")).toHaveText("Календарь");
  await expect(page.locator(".newscal")).toBeVisible();
  await tabs.getByText("Общие новости", { exact: true }).click();
  await expect(page).toHaveURL(/\/news$/);
  await expect(page.locator(".newsdesk-tab.active")).toHaveText("Общие новости");
  await expect(page.locator(".newsdesk-search input")).toBeVisible();
  await expect.poll(() => asked.length).toBe(2);
});

test("readers can combine publisher checkboxes with search and keep their selection on reload", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const other = { ...press, id: 8001, title: "Обзор банка", source: "Fitch Ratings", summary_ru: "Рейтинг банка" };
  await openNews(page, "/news", { outlets: [other, press] });
  const toggle = page.getByRole("button", { name: /Источники/ });
  await toggle.click();
  const spot = page.getByRole("checkbox", { name: "Spot.uz" });
  const fitch = page.getByRole("checkbox", { name: "Fitch Ratings" });
  await expect(spot).toBeChecked();
  await expect(fitch).toBeChecked();
  await fitch.uncheck();
  const rows = page.locator(".newsdesk-row");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(press.title);
  await page.getByRole("searchbox").fill("Обзор");
  await expect(rows).toHaveCount(0);
  await page.reload();
  await toggle.click();
  await expect(spot).toBeChecked();
  await expect(fitch).not.toBeChecked();
  await page.getByRole("button", { name: "Снять все" }).click();
  await expect(page.getByText("Выберите хотя бы один источник.")).toBeVisible();
  await expect(spot).not.toBeChecked();
  await page.getByRole("button", { name: "Выбрать все" }).click();
  await expect(rows).toHaveCount(2);
  await expect(fitch).toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('[data-tab="corporate"]').click();
  await expect(toggle).toHaveCount(0);
});

test("an old financial-report category link opens corporate news", async ({ page }) => {
  const asked = await openNews(page, "/news?tab=reporting");
  await expect(page.locator(".newsdesk-tab.active")).toHaveText("Корпоративные новости");
  await expect(page.getByTestId("corporate-events")).toBeVisible();
  expect(asked).toEqual([]);
});

for (const [path, labels] of [
  ["/news", ["Общие новости", "Корпоративные новости", "Календарь"]],
  ["/uz/news", ["Umumiy yangiliklar", "Korporativ yangiliklar", "Taqvim"]],
]) test(`the three navigation labels fit a phone at ${path}`, async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await openNews(page, path);
  for (const theme of ["light", "dark"]) {
    await page.evaluate(value => { document.documentElement.dataset.theme = document.body.dataset.theme = value; }, theme);
    const tabs = page.locator(".newsdesk-tabs .newsdesk-tab");
    await expect(tabs).toHaveText(labels);
    const bounds = await page.locator(".newsdesk-tabs").boundingBox();
    for (const button of await tabs.all()) {
      const box = await button.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(bounds.x - 1);
      expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1);
      expect(await button.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
    expect(await page.locator(".newsdesk-tabs").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`news-sections-${theme}.png`), fullPage: true });
  }
});

test("an administrator's news page carries no agent panel", async ({ page }) => {
  await openNews(page, "/news", { admin: true });
  await expect(page.locator(".newsdesk-tab.active")).toHaveText("Общие новости");
  await expect(page.getByText(/Новостной агент|Grok/)).toHaveCount(0);
});

test("the news hover menu offers text links for the feed and calendar", async ({ page }, info) => {
  await openNews(page, "/market");
  const trigger = page.locator(".topbar-nav .nav-dd-wrap").filter({ hasText: "Новости" });
  await trigger.locator(".topbar-nav-btn").first().hover();
  const panel = page.locator(".nav-dd-panel");
  await expect(panel.getByRole("menuitem")).toHaveText(["Новостная лента", "Календарь событий"]);
  await expect(panel.locator('.nav-dd-head')).toHaveCount(0);
  const rows = await panel.getByRole('menuitem').all();
  await expect(panel.locator('svg, .news-nav-icon')).toHaveCount(0);
  const first = await rows[0].boundingBox(), second = await rows[1].boundingBox();
  expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
  await rows[1].hover();
  await expect(panel).toBeVisible();
  for (const theme of ['light', 'dark']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = document.body.dataset.theme = value; }, theme);
    await page.screenshot({ path: info.outputPath(`news-menu-${theme}.png`) });
  }
  await panel.getByRole("menuitem", { name: "Новостная лента", exact: true }).click();
  await expect(page).toHaveURL(/\/news$/);
  await expect(panel).toHaveCount(0);
  await page.locator('.newsdesk-tabs').getByRole('button', {name:'Корпоративные новости',exact:true}).click();
  await expect(page.locator(".newsdesk-tab.active")).toHaveText("Корпоративные новости");
  await trigger.locator(".topbar-nav-btn").first().hover();
  await panel.getByRole("menuitem", { name: "Календарь событий", exact: true }).click();
  await expect(page).toHaveURL(/\/news\?tab=calendar$/);
  await expect(page.locator(".newscal")).toBeVisible();
  await expect(page.getByRole('heading',{name:'Календарь событий',level:1})).toBeVisible();
  await expect(page.locator(".newsdesk-tabs .newsdesk-tab")).toHaveCount(3);
  await expect(page.locator(".newsdesk-tab.active")).toHaveText("Календарь");
  await page.goBack();
  await expect(page.locator(".newsdesk-tab.active")).toHaveText("Корпоративные новости");
});

test.describe('news navigation on touch screens', () => {
  test.use({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  test('the drawer shows the same text destinations and closes after navigation', async ({page}, info) => {
    await openNews(page, '/market');
    await page.getByRole('button',{name:'Открыть меню',exact:true}).tap();
    const nav = page.locator('.topbar-nav');
    const feed = nav.getByRole('button',{name:'Новостная лента',exact:true});
    const calendar = nav.getByRole('button',{name:'Календарь событий',exact:true});
    for (const row of [feed,calendar]) {
      await expect(row).toBeVisible();
      await expect(row.locator('svg, .news-nav-icon')).toHaveCount(0);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({path:info.outputPath('news-menu-mobile.png')});
    await calendar.tap();
    await expect(page).toHaveURL(/\/news\?tab=calendar$/);
    await expect(page.locator('.topbar')).not.toHaveClass(/is-nav-open/);
    await page.getByRole('button',{name:'Открыть меню',exact:true}).tap();
    await feed.tap();
    await expect(page).toHaveURL(/\/news$/);
    await expect(page.locator('.topbar')).not.toHaveClass(/is-nav-open/);
  });
});

test("the calendar is in the news tabs without duplicate buttons or sidebar previews", async ({ page }) => {
  await openNews(page);
  await expect(page.locator(".newsdesk-rows")).toContainText(press.title);
  await expect(page.locator(".newsdesk .event-preview, .newsdesk-calendar-callout")).toHaveCount(0);
  await page.locator(".newsdesk-tabs").getByRole("button", { name: "Календарь", exact: true }).click();
  await expect(page.locator(".newscal")).toBeVisible();
  await expect(page).toHaveURL(/tab=calendar$/);
  await page.locator(".newsdesk-tabs").getByRole("button", { name: "Корпоративные новости", exact: true }).click();
  await expect(page.getByTestId("corporate-events")).toBeVisible();
  await expect(page.locator(".ce-heading").getByRole("button", { name: /Календарь/ })).toHaveCount(0);
});

test("the market menu still opens its own sections", async ({ page }) => {
  await openNews(page);
  await page.locator(".topbar-nav .nav-dd-wrap").filter({ hasText: "Рынок" }).locator(".topbar-nav-btn").first().hover();
  await expect(page.locator(".nav-dd-panel .nav-dd-head")).toHaveText(["Биржа", "Валюта"]);
  await page.locator(".nav-dd-panel").getByRole("menuitem", { name: "Карта рынка" }).click();
  await expect(page).toHaveURL(/\/heatmap/);
});

for (const label of ['Рынок', 'Новости']) {
  test(`audit: ${label} menu supports keyboard navigation and dismissal`, async ({page}) => {
    await openNews(page, '/market');
    await page.mouse.move(1400, 900);
    const trigger = page.locator('.topbar-nav').getByRole('button', {name: label, exact: true});
    await trigger.focus();
    await trigger.press('ArrowDown');
    const items = page.locator('.nav-dd-panel').getByRole('menuitem');
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(items.last()).toBeFocused();
    await page.keyboard.press('Home');
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('.nav-dd-panel')).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await trigger.press('Enter');
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('.nav-dd-panel')).toHaveCount(0);
  });
}

test('audit: calendar identifies itself and offers a route back to news', async ({page}) => {
  await openNews(page, '/news?tab=calendar');
  await expect(page.getByRole('heading', {name:'Календарь событий', level:1})).toBeVisible();
  await page.getByRole('button', {name:'← Новости', exact:true}).click();
  await expect(page).toHaveURL(/\/news$/);
  await expect(page.getByRole('heading', {name:'Новости', level:1})).toBeVisible();
});

async function openTileCalendar(page, path = '/news?tab=calendar') {
  await page.clock.install({time:new Date('2026-11-18T07:00:00Z')});
  await openNews(page);
  const event = {type:'meeting',date:'2026-11-18',organization:'Hamkorbank',ticker:'HMKB',
    title:'Внеочередное общее собрание акционеров',details:{},time:'10:00'};
  const items = [
    ...Array.from({length:23},(_,i)=>({...event,id:`meeting:${i}`})),
    {...event,id:'report',type:'report',date:'2026-11-19',ticker:'UZMK',organization:'Uzmetkombinat',details:{year:2026,quarter:3}},
    {...event,id:'weekend',date:'2026-11-22',ticker:null,organization:'Новый эмитент'},
  ];
  await page.route('**/api/news/calendar/events?**',route=>{
    const q = new URL(route.request().url()).searchParams;
    return route.fulfill({json:{ok:true,items:items.filter(e=>e.date>=q.get('start')&&e.date<=q.get('end'))}});
  });
  await page.route('**/api/securities',route=>route.fulfill({json:{ok:true,securities:{HMKB:{name:'Hamkorbank',logo_url:'/logos/HMKB_MARK.png'}}}}));
  await page.route('**/logos/HMKB_MARK.png',route=>route.fulfill({contentType:'image/png',body:readFileSync(new URL('../logos/HMKB_MARK.png',import.meta.url))}));
  await page.goto(path);
}

for (const [width, path, label] of [
  [390, '/news?tab=calendar', 'Все типы'],
  [1440, '/news?tab=calendar', 'Все типы'],
  [390, '/uz/news?tab=calendar', 'Barcha turlar'],
]) test(`calendar reveals all filters on demand at ${width}px in ${path}`, async ({page}, info) => {
  await page.setViewportSize({width, height:1000});
  await openTileCalendar(page, path);
  const trigger = page.locator('.newscal-filters-toggle');
  const types = page.locator('.newscal-types');
  const search = page.locator('.newscal-search');
  const board = page.locator('.newscal-tiles');
  await expect(trigger).toHaveAccessibleName(label);
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(types).toBeHidden();
  await expect(search).toBeHidden();
  await trigger.press('Enter');
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  const panel = page.locator(`[id="${await trigger.getAttribute('aria-controls')}"]`);
  await expect(panel).toBeVisible();
  await expect(types.locator('.newscal-type')).toHaveCount(7);
  await expect(types.locator('.newscal-type-n')).toHaveText(['24', '0', '1', '0', '0', '0']);
  await expect(search).toBeVisible();
  await types.locator('button.ev-meeting').click();
  await expect(board.locator('.newscal-event-tile')).toHaveCount(1);
  await trigger.click();
  await expect(panel).toBeHidden();
  await expect(board.locator('.newscal-event-tile')).toHaveCount(1);
  await trigger.press('Space');
  await expect(types.locator('button.ev-meeting')).toHaveAttribute('aria-pressed', 'false');
  await types.getByRole('button', {name:label, exact:true}).click();
  await search.fill('HMKB');
  await expect(board.locator('.newscal-event-tile')).toHaveCount(20);
  await trigger.click();
  await trigger.click();
  await expect(search).toHaveValue('HMKB');
  await panel.locator('.newscal-filter-row .ghost-btn').click();
  await expect(search).toHaveValue('');
  await expect(board.locator('.newscal-event-tile')).toHaveCount(22);
  // Date controls belong to the same disclosure in the list view.
  await page.locator('.newscal-toggle-btn').last().click();
  await expect(panel.locator('input[type="date"]')).toHaveCount(2);
  for (const theme of ['light', 'dark']) {
    await page.evaluate(t => { document.documentElement.dataset.theme = document.body.dataset.theme = t; }, theme);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({path:info.outputPath(`calendar-filters-${theme}.png`), fullPage:true});
  }
  await trigger.click();
  await expect(panel.locator('input[type="date"]').first()).toBeHidden();
});

for (const width of [390,705,1440]) test(`calendar defaults to weekly issuer tiles at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:1000});
  await openTileCalendar(page);
  const board=page.locator('.newscal-tiles');
  await expect(board).toBeVisible();
  await expect(board.locator('.newscal-tile-week')).toHaveCount(4);
  await expect(page.getByRole('button',{name:'Плитки',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.newscal-month-layout, .newscal-upcoming')).toHaveCount(0);
  await expect(page.locator('.newscal-range')).toHaveCount(0);
  const week=board.locator('.newscal-tile-week[data-week="2026-11-16"]');
  // Five workdays plus the disclosed Sunday: a weekend filing must remain reachable.
  await expect(week.locator('.newscal-tile-day')).toHaveCount(6);
  const busy=week.locator('[data-date="2026-11-18"]');
  await expect(busy.locator('.newscal-event-tile')).toHaveCount(20);
  await expect(busy.locator('.chip-logo').first()).toHaveAttribute('src','/logos/HMKB_MARK.png');
  await busy.getByRole('button',{name:'ещё 3',exact:true}).click();
  await expect(busy.locator('.newscal-event-tile')).toHaveCount(23);
  const weekend=week.locator('[data-date="2026-11-22"]');
  await expect(weekend.locator('.chip-logo-fallback')).toBeVisible();
  await expect(weekend.locator('.newscal-tile-symbol')).toContainText('Новый эмитент');
  await busy.locator('.newscal-event-tile').first().click();
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText('Hamkorbank');
  await page.keyboard.press('Escape');
  await expect(busy.locator('.newscal-event-tile').first()).toBeFocused();
  for(const theme of ['light','dark']) {
    await page.evaluate(t=>{document.documentElement.dataset.theme=document.body.dataset.theme=t;},theme);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    if(width===1440) {
      const days=await week.locator('.newscal-tile-day').all();
      const first=await days[0].boundingBox(),fifth=await days[4].boundingBox();
      expect(fifth.y).toBe(first.y);
      expect(fifth.x).toBeGreaterThan(first.x+first.width);
    }
    await page.screenshot({path:info.outputPath(`calendar-tiles-${width}-${theme}.png`),fullPage:true});
  }
  await page.getByRole('button',{name:'Все типы',exact:true}).click();
  await page.locator('.newscal-search').fill('UZMK');
  await expect(board.locator('.newscal-event-tile')).toHaveCount(1);
  await page.getByRole('button',{name:'Сбросить фильтры',exact:true}).click();
  await page.locator('.newscal-type.ev-meeting').click();
  await expect(board.locator('.newscal-event-tile')).toHaveCount(1);
  await page.getByRole('button',{name:'Сбросить фильтры',exact:true}).click();
  await page.getByRole('button',{name:'Вперёд',exact:true}).click();
  await expect(board.locator('.newscal-event-tile')).toHaveCount(0);
  await expect(board).toContainText('За этот период событий нет.');
  await page.getByRole('button',{name:'Сегодня',exact:true}).click();
  await expect(busy.locator('.newscal-event-tile').first()).toBeVisible();
  await page.getByRole('button',{name:'Список',exact:true}).click();
  await expect(page.locator('.newscal-row')).toHaveCount(25);
  await page.reload();
  await expect(page.getByRole('button',{name:'Список',exact:true})).toHaveAttribute('aria-pressed','true');
});

test('calendar tile controls follow Uzbek labels and broken logos retain issuer identity',async({page})=>{
  await openTileCalendar(page,'/uz/news?tab=calendar');
  await page.route('**/logos/HMKB_MARK.png',route=>route.abort());
  await page.reload();
  await expect(page.getByRole('button',{name:'Plitkalar',exact:true})).toHaveAttribute('aria-pressed','true');
  const day=page.locator('.newscal-tile-day[data-date="2026-11-18"]');
  await expect(day.locator('.chip-logo-fallback').first()).toBeVisible();
  await expect(day.locator('.newscal-tile-symbol').first()).toHaveText('HMKB');
  await day.getByRole('button',{name:'yana 3',exact:true}).click();
  await expect(day.locator('.newscal-event-tile')).toHaveCount(23);
});
