import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { test, expect } from '@playwright/test';
const doc = (id, code, ticker, category, stage, priority) => ({
  id, source_url: `https://openinfo.uz/ru/facts/${code}/${id}`, code, tickers: [ticker], isins: ['UZ7011340005'],
  security_types: ['stock'],
  organization: ticker === 'HMKB' ? 'Hamkorbank' : 'O‘zbekgeofizika', category, stage, priority,
  title: { ru: stage === 'proposed' ? 'Набсовет рекомендовал дивиденды' : 'Компания утратила лицензию', en: 'Board recommended dividends', uz: 'Kuzatuv kengashi dividendlarni tavsiya qildi' },
  published_at: '2026-07-06T15:01:18', decision_date: '2026-06-22', confidence: 'confirmed',
  amounts: [{ security: 'ordinary', amount: 8.01 }, { security: 'preferred', amount: 71.5 }],
});
const a = doc('577', 41, 'UZGF', 'dividends', 'proposed', 1);
const b = {...doc('1', 23, 'HMKB', 'risks', 'disclosed', 0), amounts: []};
const payload = { ok: true, sources: { facts: { ok: true } },
  categories: { dividends: { ru: 'Дивиденды и доходы' }, risks: { ru: 'Риски' } },
  facts: { 41: { title: { ru: 'Набсовет рекомендовал дивиденды' } }, 23: { title: { ru: 'Компания утратила лицензию' } } },
  items: [a, b].map(d => ({ ...d, story_id: d.id, documents: [d], document_count: 1 })) };

for (const width of [1440, 390]) test(`Ipoteka governance shows named changes and the disclosed roster at ${width}px`, async ({page}, info) => {
  const filing = JSON.parse(execFileSync('.venv/bin/python', ['-c',
    "import json; from pathlib import Path; from corporate_events import from_fact; print(json.dumps(from_fact(json.loads(Path('tests/fixtures/openinfo/iptb_2026_governance.json').read_text())['raw'])))"
  ], {encoding:'utf8'}));
  await page.setViewportSize({width, height:1000});
  await setup(page);
  await page.route('**/api/news/corporate-events?**', route => route.fulfill({json:{...payload,
    items:[{...filing, story_id:'iptb-governance', documents:[filing], document_count:1}]}}));
  await page.route('**/logos/IPTB_MARK.svg', route => route.fulfill({contentType:'image/svg+xml', body:readFileSync(new URL('../logos/IPTB_MARK.svg', import.meta.url))}));
  await page.goto('/news?tab=corporate&event=iptb-governance&start=2026-11-03&end=2026-11-03');
  const article = page.getByTestId('corporate-event-detail').locator('.ce-article');
  await expect(article.getByRole('heading', {level:1})).toBeVisible();
  await expect(article.locator('.ce-article-lead')).toHaveCount(0);
  await page.evaluate(() => {document.documentElement.dataset.theme = document.body.dataset.theme = 'dark';});
  await page.evaluate(() => document.fonts.ready);
  if (process.env.GOVERNANCE_SCREENSHOT_PREFIX) await article.screenshot({path:`${process.env.GOVERNANCE_SCREENSHOT_PREFIX}-${width}.png`, animations:'disabled'});
  const appointed = article.getByRole('region', {name:'Назначены'});
  const departed = article.getByRole('region', {name:'Полномочия прекращены'});
  await expect(appointed).toContainText('Мартон Миклош Ратки');
  await expect(appointed).toContainText('Данилин Михаил Алексеевич');
  await expect(departed).toContainText('Элашвили Иракли');
  await expect(departed).toContainText('Быков Максим');
  await expect(appointed.locator('li')).toHaveCount(2);
  await expect(appointed.locator('li').first()).toContainText('Заместитель председателя правления');
  await expect(appointed).not.toContainText('Элашвили');
  await expect(article.locator('.ce-extracted-fields')).toHaveCount(0);
  await expect(article.getByRole('link', {name:'PDF ↗',exact:true})).toHaveAttribute('href', /08-fact-28-10-2026.pdf$/);
  await article.locator('summary').filter({hasText:'Состав органа управления по раскрытию'}).click();
  const roster = article.getByRole('region', {name:'Состав органа управления по раскрытию'});
  await expect(roster.locator('li')).toHaveCount(9);
  await expect(roster).toContainText('Сентпетери Адам');
  await expect(roster).toContainText('Вакансия');
  for (const theme of ['light','dark']) {
    await page.evaluate(t => {document.documentElement.dataset.theme = document.body.dataset.theme = t;},theme);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await article.screenshot({path:info.outputPath(`governance-${theme}.png`),animations:'disabled'});
  }
});
async function setup(page) {
  const requested = [];
  await page.addInitScript(() => { sessionStorage.setItem('uz_sponsor_seen', '1'); localStorage.setItem('uz_stock_analyzer_token', 'test'); });
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    requested.push(path);
    return route.fulfill({ json: path === '/api/news/corporate-events' ? payload
      : path === '/api/news' ? { ok: true, items: [{ type: 'report', ticker: 'TRSB', company: '"Trastbank" CHAKB', date: '2026-10-16', report_form: 'NSBU', year: 2026, quarter: 3 }] }
      : path === '/api/auth/me' ? { user: { id: 1, email: 'reader@example.test' } }
      : path === '/api/profile' ? { user: { id: 1, email: 'reader@example.test' }, favorites: [{ ticker: 'HMKB' }] }
      : { ok: true, items: [] } });
  });
  await page.goto('/news?tab=corporate');
  return requested;
}
test('corporate feed keeps search and filters with source evidence in the detail page', async ({ page }) => {
  const requested = await setup(page);
  const feed = page.getByTestId('corporate-events');
  await expect(feed.getByRole('heading', { name: 'Корпоративные события' })).toBeVisible();
  await expect(feed.getByText('OPENINFO · UZSTOCK', { exact: true })).toHaveCount(0);
  await expect(feed.getByText('Решения, предложения и выплаты — с отдельными датами и первоисточниками.', { exact: true })).toHaveCount(0);
  await expect(feed.locator('.ce-story')).toHaveCount(2);
  await expect(page.locator('.newsdesk-disclosures')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Лента событий по бумагам', exact: true })).toHaveCount(0);
  expect(requested).not.toContain('/api/news');
  await expect(feed.locator('.ce-story').getByRole('link', { name: /OpenInfo/ })).toHaveCount(0);
  await expect(feed.locator('.ce-story').first()).toContainText('Предложение');
  await expect(feed.locator('.ce-story').first().locator('.ce-priority')).toHaveText('важное');
  await expect(feed.locator('.ce-story').nth(1).locator('.ce-priority')).toHaveText('критично');
  await feed.getByLabel('Компания, тикер или ISIN').fill('UZ7011340005');
  await expect(feed.locator('.ce-story')).toHaveCount(2);
  await feed.getByLabel('Компания, тикер или ISIN').fill('UZGF');
  await expect(feed.locator('.ce-story')).toHaveCount(1);
  await feed.getByRole('link', {name:a.title.ru}).click();
  const detail = page.getByTestId('corporate-event-detail');
  await expect(detail).toContainText('Предложение');
  await expect(detail).toContainText('8,01');
  await expect(detail).toContainText('71,5');
  await expect(detail.getByRole('link', { name: /OpenInfo/ }).first()).toHaveAttribute('href', a.source_url);
  await detail.locator('.led-back').click();
  await feed.getByLabel('Компания, тикер или ISIN').fill('HMKB');
  await expect(feed.locator('.ce-story')).toHaveCount(1);
  await expect(feed.locator('.ce-story')).toContainText('Hamkorbank');
  await feed.getByLabel('Компания, тикер или ISIN').fill('UNKNOWN');
  await expect(feed.locator('.ce-story')).toHaveCount(0);
  await expect(feed).toContainText('По выбранным фильтрам событий нет.');
  await expect(feed.locator('.filter-count')).toContainText('0 из 2');
  await feed.locator('.ce-empty').getByRole('button', { name: 'Сбросить фильтры' }).click();
  await expect(feed.locator('.ce-story')).toHaveCount(2);
  await expect(feed.getByLabel('Компания, тикер или ISIN')).toHaveValue('');
});
// Twelve filings of a busy week, as openinfo sends them.
const TODAY = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
const daysFrom = n => new Date(Date.parse(TODAY) + n * 864e5).toISOString().slice(0, 10);
function week() {
  const make = (id, over) => { const d = { ...doc(String(id), 21, 'UZNG', 'transactions', 'disclosed', 2), organization: "O'zbekneftgaz", amounts: [],
    title: { ru: 'Сделка со связанной стороной' }, summary: { ru: `Предмет: дизельное топливо, партия ${id}.` }, published_at: `${daysFrom(-1)}T1${id % 10}:05:00`, decision_date: null, event_date: daysFrom(-2), ...over };
    return { ...d, story_id: d.id, documents: [d], document_count: 1 }; };
  const meeting = (id, organization, days, over = {}) => make(id, { organization, tickers: [], category: 'governance', stage: 'announced', event_date: daysFrom(days),
    title: { ru: 'Объявлено собрание акционеров' }, summary: { ru: `Собрание назначено на ${daysFrom(days)}. Решения собрания раскрываются отдельно.` }, ...over });
  const items = [1, 2, 3].map(id => make(id)).concat(
    meeting(4, 'Hududiy elektr tarmoqlari', 9), meeting(5, 'ASIA INSURANCE', 14), meeting(6, 'ASIA INSURANCE', 14, { published_at: `${daysFrom(-3)}T09:00:00` }),
    meeting(7, "O'zbekko'mir", 11, { category: 'dividends', stage: 'agenda', announcement_id: '7', priority: 1, title: { ru: 'Вопрос дивидендов в повестке собрания' } }),
    make(8, { organization: 'IQ MARKAZI', tickers: ['IQMK5B8'], security_types: ['bond'], category: 'dividends', stage: 'accrued', title: { ru: 'Начислен доход по ценным бумагам' }, decision_date: daysFrom(-40), event_date: daysFrom(-40), published_at: `${daysFrom(-3)}T11:00:00` }),
    make(9, { published_at: `${daysFrom(-3)}T12:00:00` }));
  return { ...payload, categories: { governance: { ru: 'Собрания и управление' }, transactions: { ru: 'Сделки и финансы' }, dividends: { ru: 'Дивиденды и доходы' } }, items };
}
// The calendar knows every meeting; the filings above announce only some of them.
function meetings() {
  const at = (id, organization, days, over = {}) => ({ id: `meeting:${id}`, announcement_id: String(id), type: 'meeting', date: daysFrom(days), time: null, organization, ticker: null, details: {}, ...over });
  return [at(50, 'Agrobank', 0, { time: '10:00' }), at(51, 'Ipoteka-bank', 7), at(4, 'Hududiy elektr tarmoqlari', 9), at(7, "O'zbekko'mir", 11, { details: { dividends_on_agenda: true } }), at(5, 'ASIA INSURANCE', 14), at(6, 'ASIA INSURANCE', 14),
    { id: 'fact:1', type: 'fact', date: daysFrom(1), organization: 'Hamkorbank', details: {} }];
}
async function setupWeek(page, width = 1440) {
  await page.setViewportSize({ width, height: 900 });
  await setup(page);
  const asked = [];
  await page.route('**/api/news/calendar/events?**', route => route.fulfill({ json: { ok: true, sources: {}, items: meetings() } }));
  await page.route('**/api/news/corporate-events?**', route => { asked.push(new URL(route.request().url()).searchParams); return route.fulfill({ json: week() }); });
  await page.goto('/news?tab=corporate');
  const feed = page.getByTestId('corporate-events');
  await expect(feed.locator('.ce-story').first()).toBeVisible();
  return { feed, asked };
}

test('categories, importance and repeats narrow the list, and one press brings everything back', async ({ page }) => {
  const { feed, asked } = await setupWeek(page);
  expect([asked[0].get('start'), asked[0].get('end')]).toEqual([daysFrom(-13), TODAY]);
  const categories = feed.getByRole('group', { name: 'Категории' }).getByRole('button');
  await expect(categories).toHaveText([/^Все\s*9$/, /Сделки и финансы\s*4/, /Собрания и управление\s*3/, /Дивиденды и доходы\s*2/]);
  const count = feed.locator('.filter-count'), stories = feed.locator('.ce-story');
  // Three filings with one headline on one day are one card.
  await expect(stories).toHaveCount(7);
  await expect(count).toContainText('9 из 9');
  await categories.filter({ hasText: 'Дивиденды' }).click();
  await expect(stories).toHaveCount(2);
  await expect(count).toContainText('2 из 9');
  await feed.getByRole('switch', { name: 'Только важное' }).check({ force: true });
  await expect(stories).toHaveCount(1);
  await expect(stories).toContainText("O'zbekko'mir");
  // The other categories say how many important filings they hold, and keep their places.
  await expect(categories).toHaveText([/^Все\s*1$/, /Сделки и финансы\s*0/, /Собрания и управление\s*0/, /Дивиденды и доходы\s*1/]);
  await count.getByRole('button', { name: 'Сбросить' }).click();
  await expect(stories).toHaveCount(7);
  await expect(count.getByRole('button')).toHaveCount(0);
  await feed.getByRole('switch', { name: 'Собирать похожие' }).uncheck({ force: true });
  await expect(stories).toHaveCount(9);
});

test('a card of repeats opens the others, each with its own page', async ({ page }) => {
  const { feed } = await setupWeek(page);
  const card = feed.locator('.ce-story').filter({ hasText: '× 3' });
  await expect(card).toHaveCount(1);
  const button = card.getByRole('button', { name: /Ещё 2 похожих раскрытия/ });
  await expect(card.getByRole('link')).toHaveCount(1);
  await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(card.getByRole('link')).toHaveCount(3);
  await card.getByRole('listitem').first().getByRole('link').click();
  await expect(page.getByTestId('corporate-event-detail')).toContainText('партия 2');
});

test('a card says its stage, importance and event date in words', async ({ page }) => {
  const { feed } = await setupWeek(page);
  const meeting = feed.locator('.ce-story').filter({ hasText: 'Hududiy' });
  await expect(meeting).toContainText('Объявлено');
  await expect(meeting.locator('.ce-when')).toContainText('собрание');
  await expect(meeting.locator('.ce-when')).toContainText('через 9 дней');
  await expect(meeting.locator('.ce-when')).toHaveClass(/is-ahead/);
  await expect(meeting.locator('.ce-summary')).toHaveCount(0);
  // No date is left the way a computer writes it.
  await expect(feed.locator('.ce-summary').filter({ hasText: /\d{4}-\d{2}-\d{2}/ })).toHaveCount(0);
  // An accrual knows the day it was decided, not the day it is paid.
  const accrual = feed.locator('.ce-story').filter({ hasText: 'IQ MARKAZI' });
  await expect(accrual.locator('.ce-when')).toContainText('решение');
  await expect(accrual.locator('.ce-when')).not.toHaveClass(/is-ahead/);
});

test('a coming meeting opens its day in the calendar, and Back returns to the filtered list', async ({ page }) => {
  const { feed } = await setupWeek(page);
  const soon = feed.getByRole('region', { name: 'Скоро' }).locator('.ce-soon-card');
  // One card per company and day, soonest first.
  // Two of them were announced long before the filings on the list.
  await expect(soon).toHaveCount(5);
  await expect(soon.first()).toContainText('Agrobank');
  await expect(soon.first()).toContainText('сегодня, 10:00');
  await expect(soon.nth(1)).toContainText('Ipoteka-bank');
  await expect(soon.nth(3)).toContainText('Дивиденды в повестке');
  await expect(feed.locator('.ce-soon-card', { hasText: 'Дивиденды в повестке' })).toHaveCount(1);
  await feed.getByLabel('Компания, тикер или ISIN').fill('ASIA');
  await soon.nth(2).click();
  await expect(page).toHaveURL(new RegExp(`tab=calendar&date=${daysFrom(9)}$`));
  await page.goBack();
  await expect(feed.getByLabel('Компания, тикер или ISIN')).toHaveValue('ASIA');
  await expect(feed.locator('.ce-story')).toHaveCount(2);
});

// Every page change opens at the top, Back too (home page specification of 18.12.2026,
// change 4); the row of meetings keeps its own sideways place.
test('Back from a calendar day opens the page at its top, the row of meetings where it was', async ({ page }) => {
  const { feed } = await setupWeek(page, 390);
  const row = feed.locator('.ce-soon .strip-row');
  await expect(feed.locator('.ce-soon-card').first()).toContainText('Agrobank');
  await page.evaluate(() => window.scrollTo(0, 300));
  await row.evaluate(el => { el.scrollLeft = 380; });
  await page.waitForTimeout(100);
  const before = await page.evaluate(() => window.scrollY);
  await feed.locator('.ce-soon-card').nth(3).evaluate(el => el.click());
  await expect(page.locator('.newscal')).toBeVisible();
  expect(before).toBeGreaterThan(0);
  await page.goBack();
  await expect(feed.locator('.ce-soon-card').first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await expect.poll(() => row.evaluate(el => el.scrollLeft)).toBeGreaterThan(350);
});

test('coming meetings that did not load say so and load on request', async ({ page }) => {
  const { feed } = await setupWeek(page);
  await expect(feed.locator('.ce-soon-card').first()).toBeVisible();
  let down = true;
  await page.route('**/api/news/calendar/events?**', route => down ? route.fulfill({ status: 500, json: { ok: false } }) : route.fallback());
  await page.reload();
  await expect(feed.getByText('Ближайшие собрания не загрузились.')).toBeVisible();
  await expect(feed.locator('.ce-story').first()).toBeVisible();
  down = false;
  await feed.locator('.ce-soon-failed').getByRole('button', { name: 'Повторить' }).click();
  await expect(feed.locator('.ce-soon-card').first()).toContainText('Agrobank');
});

test('earlier disclosures and a reset of the dates are one press away', async ({ page }) => {
  const { feed, asked } = await setupWeek(page);
  await feed.getByRole('button', { name: 'Показать более ранние' }).click();
  await expect.poll(() => asked.at(-1).get('start')).toBe(daysFrom(-27));
  await expect(feed.locator('.ce-story')).toHaveCount(7);
  await expect(feed.getByLabel('Опубликовано с')).toBeHidden();
  // Going further back is not a filter: nothing to reset, and the reader is told when nothing was there.
  await expect(feed.locator('.filter-count').getByRole('button')).toHaveCount(0);
  await expect(feed.locator('.ce-vain')).toContainText('более ранних раскрытий не нашлось');
  await feed.getByRole('button', { name: /^Ещё фильтры$/ }).click();
  await expect(feed.getByLabel('Опубликовано с')).toHaveValue(daysFrom(-27));
  await feed.getByLabel('Опубликовано с').fill(daysFrom(-5));
  await expect.poll(() => asked.at(-1).get('start')).toBe(daysFrom(-5));
  await feed.locator('.filter-count').getByRole('button', { name: 'Сбросить' }).click();
  await expect(feed.getByLabel('Опубликовано с')).toHaveValue(daysFrom(-13));
});

test('when earlier disclosures cannot be loaded, the list stays and can ask again', async ({ page }) => {
  const { feed } = await setupWeek(page);
  let broken = true;
  await page.route('**/api/news/corporate-events?**', route => broken ? route.fulfill({ status: 500, json: { ok: false } }) : route.fulfill({ json: week() }));
  await feed.getByRole('button', { name: 'Показать более ранние' }).click();
  const note = feed.getByRole('alert');
  await expect(note).toContainText('Не удалось загрузить более ранние раскрытия.');
  await expect(feed.locator('.ce-story')).toHaveCount(7);
  await expect(feed.locator('.filter-count')).toContainText('9 из 9');
  broken = false;
  await note.getByRole('button', { name: 'Повторить' }).click();
  await expect(note).toHaveCount(0);
  await expect(feed.locator('.ce-vain')).toBeVisible();
});

test('a headline of the running line finds its company whatever kinds were chosen', async ({ page }) => {
  const { feed } = await setupWeek(page);
  await page.goto('/news?tab=corporate&category=dividends&important=1&instrument=bond');
  const line = page.locator('.tape button').filter({ hasText: 'Hududiy elektr tarmoqlari' }).first();
  await line.evaluate(button => button.click());
  await expect(feed.locator('.ce-story')).toHaveCount(1);
  await expect(feed.locator('.ce-story')).toContainText('Hududiy elektr tarmoqlari');
  await expect(page).toHaveURL(/\/news\?tab=corporate$/);
});

for (const by of ['Back', 'the link']) test(`leaving a disclosure by ${by} opens the feed at its top, as every page change does`, async ({ page }) => {
  const { feed } = await setupWeek(page);
  const many = Array.from({ length: 60 }, (_, i) => ({ ...week().items[0], story_id: `m${i}`, id: `m${i}`, organization: `Эмитент ${i}`, documents: [] }));
  await page.route('**/api/news/corporate-events?**', route => route.fulfill({ json: { ...week(), items: many } }));
  await page.reload();
  const card = feed.locator('.ce-story').filter({ has: page.getByText('Эмитент 45', { exact: true }) });
  for (let i = 0; i < 30 && !await card.count(); i++) { await page.mouse.wheel(0, 1500); await page.waitForTimeout(60); }
  await card.scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  const before = await page.evaluate(() => scrollY);
  expect(before).toBeGreaterThan(2000);
  // Playwright's own click may scroll the page first, and it is that place the reader would return to.
  await card.getByRole('link').evaluate(link => link.click());
  const detail = page.getByTestId('corporate-event-detail');
  await expect(detail).toBeVisible();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  if (by === 'Back') await page.goBack(); else await detail.locator('.led-back').click();
  await expect(card).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
});

test('filters survive a refresh, and the typed search never enters the address', async ({ page }) => {
  const { feed } = await setupWeek(page);
  await feed.getByRole('group', { name: 'Категории' }).getByRole('button', { name: /Собрания/ }).click();
  await feed.getByRole('switch', { name: 'Собирать похожие' }).uncheck({ force: true });
  await feed.getByLabel('Компания, тикер или ISIN').fill('ASIA');
  await expect(feed.locator('.filter-count')).toContainText('2 из 9');
  await expect(page).toHaveURL(/tab=corporate&category=governance&merge=0$/);
  await page.reload();
  await expect(feed.locator('.filter-count')).toContainText('2 из 9');
  await expect(feed.getByLabel('Компания, тикер или ISIN')).toHaveValue('ASIA');
  await expect(feed.getByRole('switch', { name: 'Собирать похожие' })).not.toBeChecked();
  await feed.locator('.filter-count').getByRole('button', { name: 'Сбросить' }).click();
  await expect(page).toHaveURL(/tab=corporate&merge=0$/);
});

test('the figures beside the list follow the filters, and a company there becomes the search', async ({ page }) => {
  const { feed } = await setupWeek(page);
  const side = feed.getByRole('complementary');
  await expect(side.getByRole('listitem')).toHaveText([/Сделки и финансы\s*4/, /Собрания и управление\s*3/, /Дивиденды и доходы\s*2/]);
  await side.getByRole('button', { name: /O'zbekneftgaz/ }).click();
  await expect(feed.getByLabel('Компания, тикер или ISIN')).toHaveValue("O'zbekneftgaz");
  await expect(side.getByRole('listitem')).toHaveCount(1);
});

test('on a phone a company chosen under the list brings its search into view', async ({ page }) => {
  const { feed } = await setupWeek(page, 390);
  await feed.getByRole('complementary').getByRole('button', { name: /O'zbekneftgaz/ }).click();
  await expect(feed.getByLabel('Компания, тикер или ISIN')).toBeInViewport();
  await expect(feed.locator('.filter-count')).toContainText('4 из 9');
});

test('the search stays in place while typing, and links name their company', async ({ page }) => {
  const { feed } = await setupWeek(page);
  const search = feed.getByLabel('Компания, тикер или ISIN'), x = (await search.boundingBox()).x;
  await search.fill('A');
  await expect(feed.locator('.filter-count').getByRole('button')).toBeVisible();
  // The figures beside it change, so a digit's width may go either way.
  expect(Math.abs((await search.boundingBox()).x - x)).toBeLessThan(12);
  await search.fill('');
  await expect(feed.getByRole('link', { name: 'Hududiy elektr tarmoqlari Объявлено собрание акционеров', exact: true })).toHaveCount(1);
});

test('a sum on a card is shown whole or not at all', async ({ page }) => {
  const { feed } = await setupWeek(page, 390);
  const items = week().items.map((s, i) => ({ ...s, summary: { ru: `Вид сделки: Двухсторонняя. Предмет: Дизельное топливо${' для нужд предприятия'.repeat(i)}. Сумма сделки: 465 020 650 000 сум. Решение принято.` } }));
  await page.route('**/api/news/corporate-events?**', route => route.fulfill({ json: { ...week(), items } }));
  await page.reload();
  await expect(feed.locator('.ce-amount').first()).toHaveText('465 020 650 000 сум');
  for (const amount of await feed.locator('.ce-amount').all()) expect((await amount.evaluateAll(els => els.map(el => el.getClientRects().length)))[0]).toBe(1);
});

test('the filter bar stays under the header on a computer and scrolls away on a phone', async ({ page }) => {
  const { feed } = await setupWeek(page);
  const bar = feed.locator('.filterbar'), top = () => bar.evaluate(el => Math.round(el.getBoundingClientRect().top - document.querySelector('.topbar').getBoundingClientRect().bottom));
  await page.evaluate(() => scrollTo(0, 700));
  await expect.poll(top).toBe(10);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => scrollTo(0, 1200));
  await expect.poll(top).toBeLessThan(-100);
});

test('a row wider than the page follows the mouse, and stands still under reduced motion', async ({ page }) => {
  await setupWeek(page, 900);
  const row = page.locator('.ce-soon .strip-row');
  await page.addStyleTag({ content: '.ce-soon-card { width: 500px !important }' });
  await row.scrollIntoViewIfNeeded();
  const box = await row.boundingBox(), y = box.y + box.height / 2, left = () => row.evaluate(el => el.scrollLeft);
  const end = await row.evaluate(el => el.scrollWidth - el.clientWidth);
  await page.mouse.move(box.x + 5, y);
  await page.mouse.move(box.x + box.width - 60, y);
  await expect.poll(left).toBeGreaterThan(end - 2);
  await page.mouse.move(box.x + 60, y);
  await expect.poll(left).toBeLessThan(2);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.mouse.move(box.x + box.width - 60, y);
  await page.waitForTimeout(300);
  expect(await left()).toBeLessThan(2);
  await page.locator('.ce-soon').getByRole('button', { name: 'Дальше' }).click();
  await expect.poll(left).toBeGreaterThan(100);
});

for (const width of [390, 820, 1440]) test(`corporate news fits ${width}px in both themes`, async ({ page }, info) => {
  const { feed } = await setupWeek(page, width);
  for (const theme of ['light', 'dark']) {
    await page.evaluate(t => { document.documentElement.dataset.theme = document.body.dataset.theme = t; }, theme);
    await expect(feed.locator('.ce-story')).toHaveCount(7);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`events-${width}-${theme}.png`), fullPage: true });
  }
});

test('stock filter retains non-payment disclosures for registered shares', async ({page}) => {
 await setup(page);
 await page.locator('.newsdesk-subtabs').getByRole('button', {name:'Акции',exact:true}).click();
 await expect(page.locator('.ce-story')).toHaveCount(2);
 await page.locator('.newsdesk-subtabs').getByRole('button', {name:'Облигации',exact:true}).click();
 await expect(page.locator('.ce-story')).toHaveCount(0);
});
test('payment totals and approved resolutions are explained separately from per-share amounts',async({page})=>{
 await setup(page);
 const paid={...a,stage:'paid',amounts:[],payment:{calculated:6060825,paid:6060825,debt:0,paid_percent:100,unit:'thousand_uzs'},summary:{ru:'Общие суммы в тысячах сум'},evidence:['Dividendlar to‘liq to‘langan'],record_date:null};
 await page.route('**/api/news/corporate-events?**',r=>r.fulfill({json:{...payload,items:[{...paid,story_id:paid.id,documents:[paid],document_count:1}]}}));
 await page.reload();await expect(page.locator('.ce-story')).toHaveCount(1);
 await page.locator('.ce-story').getByRole('link',{name:paid.title.ru}).click();
 const detail = page.getByTestId('corporate-event-detail');
 await expect(detail).toContainText('Выплачено');
 await expect(detail).toContainText('тыс. сум');
 await expect(detail).toContainText('6 060 825');
 await expect(detail).toContainText('Dividendlar to‘liq to‘langan');
});

test('meeting documents distinguish publication from the date supported by source text', async ({ page }) => {
  await setup(page);
  const meeting = { ...b, id: '21404', source_url: 'https://openinfo.uz/ru/announce/21404',
    organization: 'Issiqlik Elektr Stansiyalari', stage: 'announced',
    title: {ru:'Объявлено собрание акционеров'}, published_at:'2026-10-02T17:33:06',
    event_date:'2026-10-23', decision_date:null, meeting_time:'11:00', date_source:'announcement_body',
    date_conflict:true, date_evidence:'2026-yil 23-oktabr kuni soat 11:00da yig‘ilishi bo‘lib o‘tishi ma’lum qilinadi.' };
  await page.route('**/api/news/corporate-events?**', r => r.fulfill({json:{...payload,items:[{...meeting,story_id:'21404',documents:[meeting],document_count:1}]}}));
  await page.reload();
  const card = page.locator('.ce-story');
  await expect(card.locator('time').first()).toHaveAttribute('datetime','2026-10-02T17:33:06');
  await card.getByRole('link',{name:meeting.title.ru}).click();
  const detail = page.getByTestId('corporate-event-detail');
  await expect(detail).toContainText('11:00');
  await expect(detail).toContainText('Дата собрания взята из текста объявления');
  await expect(detail.locator('.ce-date-evidence')).toContainText(meeting.date_evidence);
});

for (const prefix of ['', '/uz']) test(`corporate headlines open reloadable detail pages at ${prefix || '/'}`, async ({ page }, info) => {
  await page.setViewportSize({ width: prefix ? 390 : 1440, height: 900 });
  await setup(page);
  await page.route('**/api/news/corporate-events?**', route => {
    const query = new URL(route.request().url()).searchParams;
    const matching = query.get('start') === '2026-07-01' && query.get('end') === '2026-07-31';
    return route.fulfill({ json: { ...payload, items: matching ? payload.items : [] } });
  });
  await page.goto(`${prefix}/news?tab=corporate&instrument=stock&start=2026-07-01&end=2026-07-31`);
  await expect(page.locator('.newsdesk-subtabs')).toBeVisible();
  const card = page.locator('.ce-story').filter({ hasText: 'O‘zbekgeofizika' });
  const headline = card.getByRole('link', { name: prefix ? 'Kuzatuv kengashi dividendlarni tavsiya qildi' : a.title.ru });
  await expect(headline).toHaveAttribute('href', /event=577/);
  const detailURL = await headline.getAttribute('href');
  await headline.click();
  await expect(page).toHaveURL(detailURL);
  const detail = page.getByTestId('corporate-event-detail');
  await expect(detail.getByRole('heading', { level: 1 })).toHaveText(prefix ? a.title.uz : a.title.ru);
  await expect(page.locator('.newsdesk-subtabs')).toHaveCount(0);
  await expect(detail).toContainText(prefix ? '8.01' : '8,01');
  await expect(detail.getByRole('link', { name: /OpenInfo/ }).first()).toHaveAttribute('href', a.source_url);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.ce-story')).toHaveCount(0);
  await page.reload();
  await expect(detail).toContainText(prefix ? '71.5' : '71,5');
  await expect(page.locator('.newsdesk-subtabs')).toHaveCount(0);
  for (const theme of ['light', 'dark']) {
    await page.evaluate(t => { document.documentElement.dataset.theme = document.body.dataset.theme = t; }, theme);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`detail-${theme}.png`), fullPage: true });
  }
  await page.goBack();
  await expect(page.locator('.ce-story')).toHaveCount(2);
  await expect(page.locator('.newsdesk-subtabs')).toBeVisible();
  await expect(page).toHaveURL(/tab=corporate&instrument=stock&start=2026-07-01&end=2026-07-31$/);
  await page.goForward();
  await expect(detail).toBeVisible();
  await expect(page.locator('.newsdesk-subtabs')).toHaveCount(0);
  await detail.locator('.led-back').click();
  await expect(page.locator('.ce-story')).toHaveCount(2);
  await expect(page.locator('.newsdesk-subtabs')).toBeVisible();
  await expect(page).toHaveURL(/tab=corporate&instrument=stock&start=2026-07-01&end=2026-07-31$/);
});

test('a missing corporate detail has a clear state and a working return link', async ({ page }) => {
  await setup(page);
  await page.goto('/news?tab=corporate&event=missing&start=2026-07-01&end=2026-07-31');
  const detail = page.getByTestId('corporate-event-detail');
  await expect(detail).toContainText('Событие не найдено');
  await expect(page.locator('.newsdesk-subtabs')).toHaveCount(0);
  await detail.getByRole('link', { name: /К корпоративным новостям/ }).click();
  await expect(page.locator('.ce-story')).toHaveCount(2);
});


test('corporate instrument filter works after returning from detail', async ({ page }) => {
  await setup(page);
  await page.locator('.ce-story').filter({hasText:'O‘zbekgeofizika'}).getByRole('link',{name:a.title.ru}).click();
  await expect(page.getByTestId('corporate-event-detail')).toBeVisible();
  await page.getByTestId('corporate-event-detail').locator('.led-back').click();
  await page.locator('.newsdesk-subtabs').getByRole('button',{name:'Акции',exact:true}).click();
  await expect(page.getByTestId('corporate-event-detail')).toHaveCount(0);
  await expect(page.locator('.ce-story')).toHaveCount(2);
});


const photo = '/news-fixtures/disclosure-photo.png';
async function setupEditorial(page, { brokenPhoto = false, brokenLogo = false } = {}) {
  await setup(page);
  await page.route('**/api/securities', r => r.fulfill({json:{ok:true,securities:{
    UZGF:{name:'O‘zbekgeofizika',logo_url:'/logos/UZGFP.svg'},
    HMKB:{name:'Hamkorbank',logo_url:'/logos/HMKB_MARK.png'},
  }}}));
  await page.route('**/logos/UZGFP.svg', r => brokenLogo ? r.abort() : r.fulfill({contentType:'image/svg+xml',body:readFileSync(new URL('../logos/UZGFP.svg',import.meta.url))}));
  await page.route('**/logos/HMKB_MARK.png', r => r.fulfill({contentType:'image/png',body:readFileSync(new URL('../logos/HMKB_MARK.png',import.meta.url))}));
  await page.route(`**${photo}`, r => brokenPhoto ? r.abort() : r.fulfill({contentType:'image/png',body:readFileSync(new URL('../logos/HMKB.png',import.meta.url))}));
  const withPhoto = {...b, image_url:photo, summary:{ru:'Эмитент раскрыл сведения о прекращении действия лицензии.',uz:'Emitent litsenziya bekor qilinganini oshkor qildi.'}};
  const unknown = {...b,id:'unknown',story_id:'unknown',organization:'Новый эмитент',tickers:[],image_url:null,title:{ru:'Изменились контакты компании'},documents:[]};
  await page.route('**/api/news/corporate-events?**',r=>r.fulfill({json:{...payload,items:[
    {...a,story_id:a.id,documents:[a],document_count:1},
    {...withPhoto,story_id:b.id,documents:[withPhoto],document_count:1},
    {...unknown,documents:[unknown],document_count:1},
  ]}}));
  await page.reload();
}

for (const width of [390,1440]) test(`corporate news uses clean text rows and keeps imagery in detail at ${width}px`, async ({page},info) => {
  await page.setViewportSize({width,height:950});
  await setupEditorial(page);
  const logoCard=page.locator('.ce-story').filter({hasText:'O‘zbekgeofizika'});
  const photoCard=page.locator('.ce-story').filter({hasText:'Hamkorbank'});
  await expect(page.locator('.ce-story img, .ce-story-media, .ce-story footer, .ce-story .ce-review')).toHaveCount(0);
  for (const row of await page.locator('.ce-story').all()) {
    await expect(row.getByRole('link')).toHaveCount(1);
    await expect(row.locator('.ce-category')).toBeVisible();
    await expect(row.locator('time')).toBeVisible();
    await expect(row.getByRole('button')).toHaveCount(0);
  }
  await expect(photoCard).toContainText('Эмитент раскрыл сведения');
  await expect(page.locator('.ce-story').filter({hasText:'Новый эмитент'})).toBeVisible();
  for(const theme of ['light','dark']) {
    await page.evaluate(t=>{document.documentElement.dataset.theme=document.body.dataset.theme=t;},theme);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.screenshot({path:info.outputPath(`editorial-feed-${theme}.png`),fullPage:true,animations:'disabled'});
  }
  await photoCard.locator('.ce-summary').click();
  const detail=page.getByTestId('corporate-event-detail');
  await expect(page.getByRole('heading',{level:1})).toHaveCount(1);
  await expect(detail.getByRole('complementary')).toHaveCount(0);
  await expect(detail.getByRole('navigation', {name:'Документы раскрытия'})).toHaveCount(0);
  await expect(detail.getByText(/Краткое изложение UZStock/)).toHaveCount(0);
  const detailBox = await detail.boundingBox();
  const articleBox = await detail.locator('.ce-article').boundingBox();
  const pageBox = await page.locator('.news-view').boundingBox();
  const pagePadding = await page.locator('.news-view').evaluate(el => {
    const style = getComputedStyle(el);
    return {left:parseFloat(style.paddingLeft),right:parseFloat(style.paddingRight)};
  });
  expect(Math.abs(detailBox.x - pageBox.x - pagePadding.left)).toBeLessThan(2);
  expect(Math.abs(detailBox.width - (pageBox.width - pagePadding.left - pagePadding.right))).toBeLessThan(2);
  expect(Math.abs(articleBox.width - detailBox.width)).toBeLessThan(2);
  const articleHeader = await detail.locator('.ce-article-header').boundingBox();
  const articleTitle = await detail.getByRole('heading', {level:1}).boundingBox();
  expect(Math.abs(articleTitle.width - articleHeader.width)).toBeLessThan(2);
  await expect(detail.locator('.ce-article-photo img')).toHaveAttribute('src',photo);
  await expect.poll(()=>detail.locator('.ce-article-photo img').evaluate(img=>img.naturalWidth)).toBeGreaterThan(0);
  expect(await detail.locator('.ce-article-photo img').evaluate(img=>img.getBoundingClientRect().width <= img.naturalWidth)).toBe(true);
  await expect(detail.locator('.ce-article-issuer img')).toHaveAttribute('src','/logos/HMKB_MARK.png');
  await expect(detail).toContainText('Эмитент раскрыл сведения');
  await expect(page.locator('.newsdesk-disclosures')).toHaveCount(0);
  await expect(detail.getByRole('link',{name:/Первоисточник OpenInfo/}).first()).toHaveAttribute('href',b.source_url);
  for(const theme of ['light','dark']) {
    await page.evaluate(t=>{document.documentElement.dataset.theme=document.body.dataset.theme=t;},theme);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.screenshot({path:info.outputPath(`editorial-detail-${theme}.png`),fullPage:true,animations:'disabled'});
  }
  await detail.locator('.led-back').click();
  await logoCard.getByRole('link',{name:a.title.ru}).click();
  await expect(detail.locator('.ce-article-issuer img')).toHaveAttribute('src','/logos/UZGFP.svg');
  await expect(detail.locator('.ce-article-photo')).toHaveCount(0);
  await expect(detail).toContainText('Предложение не означает утверждённую выплату');
});

test('failed corporate images fall back to issuer identity without hiding the story', async ({page})=>{
  await setupEditorial(page,{brokenPhoto:true,brokenLogo:true});
  const logoCard=page.locator('.ce-story').filter({hasText:'O‘zbekgeofizika'});
  const photoCard=page.locator('.ce-story').filter({hasText:'Hamkorbank'});
  await expect(logoCard.getByRole('link',{name:a.title.ru})).toBeVisible();
  await expect(photoCard.getByRole('link',{name:b.title.ru})).toBeVisible();
  await logoCard.getByRole('link',{name:a.title.ru}).click();
  const detail=page.getByTestId('corporate-event-detail');
  await expect(detail.locator('.ce-article-issuer .chip-logo-fallback')).toBeVisible();
  await expect(detail).toContainText('8,01');
});
