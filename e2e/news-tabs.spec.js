// Both news feeds and the calendar share the page's navigation row.
import { readFileSync } from "node:fs";
import { readDownload } from "./helpers/download.js";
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
  const stock = page.locator('.stream-story').filter({hasText:'Объём торгов на РФБ «Тошкент» достиг 10,53 трлн сумов'});
  await expect(stock).toHaveCount(1);
  await expect(stock).not.toContainText('URTS');
  const commodity = page.locator('.stream-story').filter({hasText:'UZEX увеличила объём биржевых сделок на 29% за девять месяцев'});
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
  await expect(tabs.locator("> span")).toHaveText(["Общие новости", "Корпоративные новости", "Календарь"]);
  await expect(page.locator(".newsdesk-tab.active > span")).toHaveText("Общие новости");
  await expect(page.locator(".newsdesk-tab-more")).toHaveCount(0);
  await expect(page.locator(".newsdesk-stream")).toContainText(press.title);
  await expect(page.locator(".newsdesk-side, .newsdesk-mood")).toHaveCount(0);
  await expect(page.locator(".newsdesk-stream")).not.toContainText(filing.title);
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
  await expect(page.locator(".newsdesk-tab.active > span")).toHaveText("Календарь");
  await expect(page.locator(".newsdesk-subtabs")).toHaveCount(0);
  expect(asked).toHaveLength(1);
  await page.reload();
  await expect(page.locator(".newsdesk-tab.active > span")).toHaveText("Календарь");
  await expect(page.locator(".newscal")).toBeVisible();
  await tabs.getByText("Общие новости", { exact: true }).click();
  await expect(page).toHaveURL(/\/news$/);
  await expect(page.locator(".newsdesk-tab.active > span")).toHaveText("Общие новости");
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
  const rows = page.locator(".stream-story");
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
  // The search survived the reload too.
  await expect(page.getByRole("searchbox")).toHaveValue("Обзор");
  await expect(rows).toHaveCount(1);
  await page.getByRole("searchbox").fill("");
  await expect(rows).toHaveCount(2);
  await expect(fitch).toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('[data-tab="corporate"]').click();
  await expect(toggle).toHaveCount(0);
});

test("an old financial-report category link opens corporate news", async ({ page }) => {
  const asked = await openNews(page, "/news?tab=reporting");
  await expect(page.locator(".newsdesk-tab.active > span")).toHaveText("Корпоративные новости");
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
    await expect(tabs.locator('> span')).toHaveText(labels);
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
  await expect(page.locator(".newsdesk-tab.active > span")).toHaveText("Общие новости");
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
  await expect(page.locator(".newsdesk-tab.active > span")).toHaveText("Корпоративные новости");
  await trigger.locator(".topbar-nav-btn").first().hover();
  await panel.getByRole("menuitem", { name: "Календарь событий", exact: true }).click();
  await expect(page).toHaveURL(/\/news\?tab=calendar$/);
  await expect(page.locator(".newscal")).toBeVisible();
  await expect(page.locator('.newsdesk-head h1')).toHaveText('Новости: Календарь'); await expect(page.locator('.newscal')).toBeVisible();
  await expect(page.locator(".newsdesk-tabs .newsdesk-tab")).toHaveCount(3);
  await expect(page.locator(".newsdesk-tab.active > span")).toHaveText("Календарь");
  await page.goBack();
  await expect(page.locator(".newsdesk-tab.active > span")).toHaveText("Корпоративные новости");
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
  await expect(page.locator(".newsdesk-stream")).toContainText(press.title);
  await expect(page.locator(".newsdesk .event-preview, .newsdesk-calendar-callout")).toHaveCount(0);
  await page.locator(".newsdesk-tabs").getByRole("button", { name: "Календарь", exact: true }).click();
  await expect(page.locator(".newscal")).toBeVisible();
  await expect(page).toHaveURL(/tab=calendar$/);
  await page.locator(".newsdesk-tabs").getByRole("button", { name: "Корпоративные новости", exact: true }).click();
  await expect(page.getByTestId("corporate-events")).toBeVisible();
  await expect(page.locator(".ce-feed").getByRole("button", { name: /Календарь/ })).toHaveCount(0);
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
  await expect(page.locator('.newsdesk-head h1')).toHaveText('Новости: Календарь');
  await page.locator('.newsdesk-tabs').getByRole('button', {name:'Общие новости', exact:true}).click();
  await expect(page).toHaveURL(/\/news$/);
  await expect(page.getByRole('heading', {name:'Новости', level:1})).toBeVisible();
});

// Wednesday 18 November 2026. Its month is read from 26 October to 6 December; the last known event is on the 26th.
async function openCalendar(page, path = '/news?tab=calendar') {
  await page.clock.install({time:new Date('2026-11-18T07:00:00Z')});
  await openNews(page);
  const meeting = {type:'meeting',date:'2026-11-18',title:'Внеочередное общее собрание акционеров',details:{}};
  const paid = (id,date,ticker,organization,cls,amount,percent) => ({id,type:'dividend',kind:'payment_start',date,ticker,organization,tickers:[ticker],classes:[cls],
    details:{classes:[{class:cls,amount,percent,start:date}]}});
  const items = [
    {...meeting,id:'meeting:0',organization:'Hamkorbank',ticker:'HMKB',time:'10:00',announcement_id:'77'},
    ...Array.from({length:6},(_,i)=>({...meeting,id:`meeting:${i+1}`,organization:`Эмитент ${i+1}`,ticker:null,time:`1${i+1}:00`})),
    paid('dividend:1','2026-11-18','IQMK5B8','IQ MARKAZI','bond',34564.38,3.46),
    {id:'notice:1',type:'notice',date:'2026-11-19',organization:'Hamkorbank',ticker:'HMKB',details:{meeting_date:'2026-12-10'}},
    {id:'fact:1',type:'fact',date:'2026-11-19',organization:'Uzmetkombinat',ticker:'UZMK',title:'Сделка',details:{}},
    {id:'report:1',type:'report',date:'2026-11-19',organization:'Uzmetkombinat',ticker:'UZMK',details:{year:2026,quarter:3}},
    {...meeting,id:'weekend',date:'2026-11-22',organization:'Новый эмитент',ticker:null},
    paid('dividend:2','2026-11-26','UZMK','Uzmetkombinat','ordinary',300,6),
    {id:'fact:2',type:'fact',date:'2026-11-05',organization:'Hamkorbank',ticker:'HMKB',title:'Сделка',details:{}},
    {id:'fact:3',type:'fact',date:'2026-11-05',organization:'Uzmetkombinat',ticker:'UZMK',title:'Сделка',details:{}},
  ];
  await page.route('**/api/news/calendar/events?**',route=>{
    const q = new URL(route.request().url()).searchParams;
    return route.fulfill({json:{ok:true,items:items.filter(e=>e.date>=q.get('start')&&e.date<=q.get('end'))}});
  });
  await page.route('**/api/securities',route=>route.fulfill({json:{ok:true,securities:{HMKB:{name:'Hamkorbank',logo_url:'/logos/HMKB_MARK.png'}}}}));
  await page.route('**/logos/HMKB_MARK.png',route=>route.fulfill({contentType:'image/png',body:readFileSync(new URL('../logos/HMKB_MARK.png',import.meta.url))}));
  await page.goto(path);
  return {cal:page.locator('.newscal'), tile:day=>page.locator(`.newscal-tile[data-date="${day}"]`), count:page.locator('.newscal .filter-count')};
}
const view = (page,name) => page.locator('.newscal').getByRole('button',{name,exact:true});

for (const width of [390,705,1440]) test(`the calendar opens on this week's tiles at ${width}px`, async ({page},info) => {
  await page.setViewportSize({width,height:1000});
  const {cal,tile,count} = await openCalendar(page);
  await expect(view(page,'Плитки')).toHaveAttribute('aria-pressed','true');
  await expect(count).toContainText('15 из 15');
  const week = cal.locator('.newscal-week[data-week="2026-11-16"]');
  await expect(week.locator('.newscal-week-head')).toContainText('эта неделя');
  await expect(week.locator('.newscal-week-head')).toContainText('12 событий · 8 собраний · 1 выплата');
  // Five workdays and one tile for the weekend, where a meeting must stay reachable.
  await expect(week.locator('.newscal-tile')).toHaveCount(6);
  await expect(tile('2026-11-21')).toContainText('Новый эмитент');
  const today = tile('2026-11-18');
  await expect(today).toHaveClass(/is-today/);
  await expect(today.locator('.newscal-event')).toHaveCount(5);
  await expect(today.locator('.newscal-event').first()).toContainText('IQ MARKAZI');
  await expect(today.locator('.newscal-event').first()).toContainText(/Купон · 34\s564,38 сум/);
  await expect(today.locator('.newscal-event').nth(1)).toContainText('Hamkorbank');
  await expect(today.locator('.newscal-event').nth(1)).toContainText('10:00');
  await expect(today.locator('.newscal-event').nth(1).locator('img')).toHaveAttribute('src','/logos/HMKB_MARK.png');
  await today.getByRole('button',{name:'Ещё 3 события',exact:true}).click();
  await expect(today.locator('.newscal-event')).toHaveCount(8);
  await today.getByRole('button',{name:'Свернуть',exact:true}).click();
  await expect(today.locator('.newscal-event')).toHaveCount(5);
  // Nothing is known after the last event; before it an empty day is empty. A phone leaves both out.
  if (width > 760) {
    await expect(tile('2026-11-25')).toContainText('Событий нет');
    await expect(tile('2026-11-27')).toContainText('Данных пока нет');
  } else await expect(tile('2026-11-25')).toBeHidden();
  // Past weeks wait behind one line.
  await expect(tile('2026-11-05')).toHaveCount(0);
  const past = cal.getByRole('button',{name:/Прошедшие недели/});
  await expect(past).toContainText('2 события');
  await past.click();
  await expect(tile('2026-11-05').locator('.newscal-event')).toHaveCount(2);
  await cal.getByRole('button',{name:'Скрыть прошедшие',exact:true}).click();
  await expect(tile('2026-11-05')).toHaveCount(0);
  for (const theme of ['light','dark']) {
    await page.evaluate(t=>{document.documentElement.dataset.theme=document.body.dataset.theme=t;},theme);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.screenshot({path:info.outputPath(`calendar-tiles-${width}-${theme}.png`),fullPage:true});
  }
  if (width === 1440) {
    const boxes = await Promise.all((await week.locator('.newscal-tile').all()).map(t=>t.boundingBox()));
    expect(new Set(boxes.map(b=>b.y)).size).toBe(1);
    expect(boxes[5].width).toBeLessThan(boxes[0].width);
  }
});

test('calendar types are switched off one by one, and the last one brings all back', async ({page}) => {
  await page.setViewportSize({width:1440,height:1000});
  const {cal,count} = await openCalendar(page);
  const type = key => cal.locator(`.newscal-type.ev-${key}`);
  await expect(type('meeting')).toContainText('8');
  await expect(type('fact')).toContainText('3');
  // Nothing was listed this month, so there is nothing to switch.
  await expect(type('listing')).toHaveCount(0);
  await type('meeting').click();
  await expect(type('meeting')).toHaveAttribute('aria-pressed','false');
  await expect(count).toContainText('7 из 15');
  for (const key of ['dividend','notice','fact']) await type(key).click();
  await expect(count).toContainText('1 из 15');
  await type('report').click();
  await expect(count).toContainText('15 из 15');
  await expect(type('meeting')).toHaveAttribute('aria-pressed','true');
  const search = cal.getByRole('searchbox');
  await search.fill('uzmk');
  await expect(count).toContainText('4 из 15');
  await search.fill('нет такой');
  await expect(cal).toContainText('Нет событий под выбранные фильтры.');
  await count.getByRole('button',{name:'Сбросить',exact:true}).click();
  await expect(search).toHaveValue('');
  await expect(count).toContainText('15 из 15');
});

test('the calendar goes by weeks, names the week on screen and reads the next month when this one ends', async ({page}) => {
  await page.setViewportSize({width:1440,height:700});
  const {cal,tile} = await openCalendar(page);
  const title = cal.locator('.newscal-month'), next = view(page,'Вперёд');
  await expect(title).toContainText(/16\s–\s22 нояб\.?/);
  await expect(title).toContainText('эта неделя');
  await next.click();
  await expect(title).toContainText(/23\s–\s29 нояб\.?/);
  await expect(tile('2026-11-26')).toBeInViewport();
  await page.locator('.newscal-week[data-week="2026-11-30"]').evaluate(el=>window.scrollBy(0,el.getBoundingClientRect().top-160));
  await expect(title).toContainText(/30 нояб\.?\s–\s6 дек\.?/);
  const december = page.waitForRequest(r=>r.url().includes('/calendar/events?start=2026-11-30'));
  await next.click();
  await december;
  await expect(title).toContainText(/7\s–\s13 дек\.?/);
  await view(page,'Сегодня').click();
  await expect(title).toContainText('эта неделя');
  await expect(tile('2026-11-18')).toBeInViewport();
  await view(page,'Назад').click();
  await expect(title).toContainText(/9\s–\s15 нояб\.?/);
  await expect(tile('2026-11-11')).toBeInViewport();
});

for (const width of [390,1440]) test(`the month's pulse leads to a day at ${width}px`, async ({page}) => {
  await page.setViewportSize({width,height:900});
  const {cal,tile} = await openCalendar(page);
  const pulse = cal.locator('.newscal-pulse');
  await expect(pulse.locator('button')).toHaveCount(42);
  const day = iso => pulse.locator(`button[data-day="${iso}"]`);
  await expect(day('2026-11-18')).toBeInViewport();
  await expect(day('2026-11-18')).toHaveAccessibleName(/18 ноября.*8 событий/);
  const bar = async iso => (await day(iso).locator('.newscal-pulse-bar').boundingBox()).height;
  expect(await bar('2026-11-18')).toBeGreaterThan(await bar('2026-11-19'));
  await day('2026-11-26').click();
  await expect(tile('2026-11-26')).toBeInViewport();
  await expect(tile('2026-11-26')).toHaveClass(/is-target/);
  // A past day opens the folded weeks.
  await day('2026-11-05').click();
  await expect(tile('2026-11-05')).toBeInViewport();
});

test('the month shows what each day holds, and the arrows walk its days', async ({page}) => {
  await page.setViewportSize({width:1440,height:1000});
  const {cal} = await openCalendar(page);
  await view(page,'Месяц').click();
  await expect(cal.locator('.newscal-month')).toContainText(/ноябрь 2026/i);
  const cell = iso => cal.locator(`.newscal-cell[data-date="${iso}"]`), panel = cal.locator('.newscal-agenda');
  await expect(cell('2026-11-18').locator('.newscal-mark:not(.is-more)')).toHaveCount(4);
  await expect(cell('2026-11-18').locator('.is-more:not(.is-narrow)')).toHaveText('+4');
  await expect(cell('2026-11-18')).toHaveAccessibleName(/18 ноября.*1 выплата, 7 собраний/);
  await expect(cell('2026-11-18')).toHaveAttribute('aria-pressed','true');
  await expect(panel.locator('h4')).toHaveText([/Выплаты/,/Собрания/]);
  await cell('2026-11-18').press('ArrowRight');
  await expect(cell('2026-11-19')).toBeFocused();
  await expect(panel.locator('h4')).toHaveText([/Объявления/,/Факты/,/Отч[её]т/]);
  await cell('2026-11-19').press('ArrowDown');
  await expect(cell('2026-11-26')).toBeFocused();
  await panel.getByRole('button',{name:'Предыдущий день с событиями',exact:true}).click();
  await expect(panel).toContainText(/воскресенье, 22 ноября/i);
  await cell('2026-11-24').click();
  await expect(panel).toContainText('Событий нет');
  await panel.getByRole('button',{name:'Ближайшее — 26 ноября',exact:true}).click();
  await expect(panel).toContainText('Uzmetkombinat');
  await page.setViewportSize({width:390,height:900});
  await expect(cell('2026-11-18').locator('.newscal-dots i')).toHaveCount(2);
  const grid = await cal.locator('.newscal-grid').boundingBox(), below = await panel.boundingBox();
  expect(below.y).toBeGreaterThanOrEqual(grid.y + grid.height);
});

test('the list starts today, opens past days on request and can be saved', async ({page}) => {
  await page.setViewportSize({width:1440,height:1000});
  const {cal} = await openCalendar(page);
  await view(page,'Список').click();
  await expect(cal.locator('.newscal-day')).toHaveCount(4);
  await expect(cal.locator('.newscal-day').first()).toHaveAttribute('data-date','2026-11-18');
  await cal.getByRole('button',{name:/Прошедшие дни/}).click();
  await expect(cal.locator('.newscal-day').first()).toHaveAttribute('data-date','2026-11-05');
  const saved = page.waitForEvent('download');
  await cal.getByRole('button',{name:'Скачать CSV',exact:true}).click();
  expect((await saved).suggestedFilename()).toMatch(/^calendar_.*\.csv$/);
  await cal.getByRole('button',{name:'Свой период',exact:true}).click();
  const own = page.waitForRequest(r=>r.url().includes('start=2026-11-10'));
  await cal.locator('input[type="date"]').first().fill('2026-11-10');
  await own;
  await expect(cal.locator('.newscal-day')).toHaveCount(4);
  await page.reload();
  await expect(view(page,'Список')).toHaveAttribute('aria-pressed','true');
});

for (const width of [390,1440]) test(`an event opens beside the page and can be put in the reader's own calendar at ${width}px`, async ({page}) => {
  await page.setViewportSize({width,height:900});
  const {cal,tile,count} = await openCalendar(page);
  const opened = tile('2026-11-18').locator('.newscal-event').first();
  await opened.click();
  const card = page.getByRole('dialog');
  await expect(card).toContainText('IQ MARKAZI');
  await expect(card).toContainText(/34\s564,38 сум/);
  await expect(card).toContainText('3,46%');
  await expect(card).toContainText('не указано');
  await expect.poll(async()=>{ const b=await card.locator('.newscal-detail').boundingBox(); return width===390 ? Math.round(b.y+b.height) : b.x>width/2; }).toBe(width===390 ? 900 : true);
  const saved = page.waitForEvent('download');
  await card.getByRole('button',{name:'Добавить в мой календарь',exact:true}).click();
  const file = await saved;
  expect(file.suggestedFilename()).toBe('uzstock-2026-11-18.ics');
  expect(await readDownload(file)).toContain('DTSTART;VALUE=DATE:20261118');
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await expect(opened).toBeFocused();
  await tile('2026-11-18').locator('.newscal-event').nth(1).click();
  await expect(card).toContainText('Ещё у компании в этом месяце');
  await expect(card.locator('.newscal-detail-more button')).toHaveCount(2);
  await card.locator('.newscal-detail-more button').last().click();
  await expect(card).toContainText(/19 ноября/);
  await card.getByRole('button',{name:'Все события компании',exact:true}).click();
  await expect(card).toHaveCount(0);
  await expect(cal.getByRole('searchbox')).toHaveValue('Hamkorbank');
  await expect(count).toContainText('3 из 15');
});

test('the calendar speaks Uzbek, and a company keeps its mark when its logo is gone', async ({page}) => {
  await page.route('**/logos/HMKB_MARK.png',route=>route.abort());
  const {tile} = await openCalendar(page,'/uz/news?tab=calendar');
  await page.route('**/logos/HMKB_MARK.png',route=>route.abort());
  await page.reload();
  await expect(view(page,'Plitkalar')).toHaveAttribute('aria-pressed','true');
  const today = tile('2026-11-18');
  await expect(today.locator('.newscal-event').nth(1).locator('.newscal-mark')).toHaveText('HM');
  await today.getByRole('button',{name:'Yana 3 ta voqea',exact:true}).click();
  await expect(today.locator('.newscal-event')).toHaveCount(8);
});

for (const width of [800,900,1024,1240,1280,1440]) test(`badges and the rest add up to the day's total at ${width}px`, async ({page}) => {
  await page.setViewportSize({width,height:900});
  const {cal} = await openCalendar(page);
  await view(page,'Месяц').click();
  await expect(cal.locator('.newscal-cell .newscal-faces').first()).toBeVisible();
  // A weekend's narrowest cells say it in words alone.
  const wrong = await cal.locator('.newscal-cell:has(.newscal-faces)').evaluateAll(cells => cells.filter(cell => cell.querySelector('.newscal-faces').offsetParent).map(cell => {
    const shown = [...cell.querySelectorAll('.newscal-mark')].filter(mark => mark.offsetParent);
    const rest = shown.filter(mark => mark.matches('.is-more')), total = Number(cell.querySelector('em').textContent);
    return {day:cell.dataset.date, total, counted:shown.length - rest.length + rest.reduce((sum,mark) => sum + Number(mark.textContent), 0)};
  }).filter(day => day.total !== day.counted));
  expect(wrong).toEqual([]);
});

test('Back from a company page finds the calendar as it was: its view, search and kinds', async ({page}) => {
  const {cal} = await openCalendar(page);
  await page.getByRole('button',{name:'Список',exact:true}).click();
  await cal.locator('.newscal-type.ev-fact').click();
  await cal.getByRole('searchbox').fill('hamkor');
  await cal.locator('.newscal-event').first().click();
  await page.getByRole('dialog').getByRole('button',{name:'HMKB',exact:true}).click();
  await expect(page).toHaveURL(/company\/HMKB/);
  await page.goBack();
  await page.keyboard.press('Escape');
  await expect(cal.getByRole('searchbox')).toHaveValue('hamkor');
  await expect(page.getByRole('button',{name:'Список',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(cal.locator('.newscal-type.ev-fact')).toHaveAttribute('aria-pressed','false');
});

test('Back closes the event card, and Back from a company page returns to it', async ({page}) => {
  const {cal,tile} = await openCalendar(page);
  const event = tile('2026-11-18').locator('.newscal-event').nth(1), dialog = page.getByRole('dialog');
  await event.click();
  await expect(dialog).toContainText('Hamkorbank');
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(cal).toBeVisible();
  await event.click();
  await dialog.getByRole('button',{name:'HMKB',exact:true}).click();
  await expect(page).toHaveURL(/company\/HMKB/);
  await page.goBack();
  await expect(dialog).toContainText('Hamkorbank');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(cal).toBeVisible();
});

test('a failed calendar can be asked for again', async ({page}) => {
  let broken = true;
  await openCalendar(page, '/news');
  await page.route('**/api/news/calendar/events?**', route => broken ? route.abort() : route.fallback());
  await page.goto('/news?tab=calendar');
  const retry = page.locator('.newscal').getByRole('button',{name:'Повторить',exact:true});
  await expect(retry).toBeVisible();
  broken = false;
  await retry.click();
  await expect(page.locator('.newscal-tile').first()).toBeVisible();
});

test('an empty day pressed on a phone says it is empty', async ({page}) => {
  await page.setViewportSize({width:390,height:900});
  const {cal,tile} = await openCalendar(page);
  await cal.locator('.newscal-pulse button[data-day="2026-11-25"]').click();
  await expect(tile('2026-11-25')).toBeInViewport();
  await expect(tile('2026-11-25')).toContainText('Событий нет');
});

test("all events of a company are read from the filters down, what is over included", async ({page}) => {
  await page.setViewportSize({width:390,height:900});
  const {cal,tile,count} = await openCalendar(page);
  await tile('2026-11-19').locator('.newscal-event').first().click();
  await page.getByRole('dialog').getByRole('button',{name:'Все события компании'}).click();
  await expect(count).toContainText('3 из 15');
  await expect(count).toBeInViewport();
  await expect(tile('2026-11-05')).toBeVisible();
});

test('a week without matches leads to the nearest one, and the arrows cross into another month', async ({page}) => {
  await page.setViewportSize({width:1440,height:900});
  const {cal} = await openCalendar(page);
  await view(page,'Неделя').click();
  await view(page,'Вперёд').click();
  await cal.getByRole('searchbox').fill('Hamkorbank');
  await cal.getByRole('button',{name:/^Ближайшее — /}).click();
  await expect(cal.locator('.newscal-wday .newscal-event').first()).toContainText('Hamkorbank');
  await view(page,'Месяц').click();
  await cal.locator('.newscal-cell[data-date="2026-12-06"]').click();
  await cal.locator('.newscal-cell[data-date="2026-12-06"]').press('ArrowRight');
  await expect(cal.locator('.newscal-month')).toContainText(/декабрь/i);
  await expect(cal.locator('.newscal-cell[data-date="2026-12-07"]')).toBeFocused();
});
