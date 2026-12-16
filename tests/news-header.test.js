import test from 'node:test';
import assert from 'node:assert/strict';
import { busiestRegion, calendarFigures, corporateFigures, corporateTape, eventsAhead, generalFigures, generalTape, searchNews } from '../frontend/src/features/news/newsHeader.js';
import { HEADER_COPY } from '../frontend/src/features/news/headerCopy.js';

const copy = HEADER_COPY.ru, today = '2026-12-16', locale = 'ru-RU';

test('the general figures describe the whole country and period, not the stories received so far', () => {
  const places = { total: 86, placed: 32, counts: { sa: 2, tc: 15, xo: 0 }, tones: { positive: 43, negative: 7 } };
  const [all, placed, often, tone] = generalFigures({ places, listed: 60, days: 30, names: { tc: 'Город Ташкент' }, copy });
  assert.deepEqual([all.value, all.label], [86, 'материалов за месяц']);
  assert.equal(placed.value, 32);
  assert.deepEqual([often.value, often.label], ['Город Ташкент', 'чаще всего · 15 материалов']);
  assert.deepEqual(tone.tone, { positive: 43, negative: 7, neutral: 36 });
});

test('with no places the header says nothing it does not know', () => {
  assert.equal(busiestRegion({ sa: 0, tc: 0 }), null);
  assert.equal(busiestRegion(undefined), null);
  const [all, placed, often, tone] = generalFigures({ places: null, listed: 12, days: 7, names: {}, copy });
  assert.deepEqual([all.value, placed.value, often.value, tone.value], [12, undefined, null, null]);
});

test('related party deals are counted by their own code, inside a joined card too, and not by the category', () => {
  const deal = { code: '21', category: 'transactions' }, loan = { code: '16', category: 'transactions' };
  const stories = [{ ...deal, documents: [deal] }, { ...loan, documents: [loan, deal] }, { ...loan, documents: [loan] }, { ...loan, code: 21 }, { stage: 'announced', category: 'governance' }];
  const values = corporateFigures({ stories, days: 14, copy }).map(figure => figure.value);
  assert.deepEqual(values.slice(0, 3), [5, 1, 3]);
});

test('an event of today counts as ahead until its hour comes', () => {
  const events = [{ id: 'a', date: '2026-12-17' }, { id: 'b', date: today, time: '10:00' }, { id: 'c', date: today, time: '16:00' }, { id: 'd', date: today }, { id: 'e', date: '2026-12-15', time: '23:00' }];
  assert.deepEqual(eventsAhead(events, today, '11:30').map(event => event.id), ['c', 'd', 'a']);
});

test('the calendar names its nearest meeting, or says there is none', () => {
  const ahead = [{ id: 'dividend:1:payment_start', type: 'dividend', kind: 'payment_start', date: today }, { id: 'dividend:2:decision', type: 'dividend', kind: 'decision', date: today }, { type: 'meeting', date: '2026-12-18', organization: 'TOSHEX' }];
  const figures = calendarFigures({ events: [1, 2], month: 'декабрь', ahead, today, locale, copy });
  assert.deepEqual(figures.map(figure => figure.value).slice(0, 3), [2, 1, 1]);
  assert.equal(figures[0].label, 'события за декабрь');
  assert.deepEqual([figures[3].label, figures[3].more], ['ближайшее собрание', 'TOSHEX']);
  assert.equal(calendarFigures({ events: [], month: '', ahead: [], today, locale, copy })[3].value, null);
});

test('a payout counts while its last day is ahead, and once however many of its days are', () => {
  const pay = (filing, kind, date) => ({ id: `dividend:${filing}:${kind}`, type: 'dividend', kind, date });
  const paid = ahead => calendarFigures({ events: [], month: '', ahead, today, locale, copy })[2];
  // Money is already being paid, and tomorrow is the last day for it.
  assert.deepEqual([paid([pay(7, 'payment_end', '2026-12-17')]).value, paid([pay(7, 'payment_end', '2026-12-17')]).label], [1, 'выплата идёт или впереди']);
  assert.equal(paid([pay(7, 'payment_start', '2026-12-20'), pay(7, 'payment_end', '2026-12-30'), pay(8, 'payment_start', '2026-12-20')]).value, 2);
  // A decision pays nothing by itself.
  assert.deepEqual([paid([pay(9, 'decision', '2026-12-20')]).value, paid([]).label], [0, 'выплат идут или впереди']);
});

test('the running line shows the newest first and only the hour for today', () => {
  const items = Array.from({ length: 30 }, (_, i) => ({ id: i, title: `N${i}`, published_at: `2026-12-${String(16 - (i % 15)).padStart(2, '0')}T1${i % 10}:05:00` }));
  const lines = generalTape(items, { locale, today, headline: item => item.title });
  assert.equal(lines.length, 16);
  assert.equal(lines[0].when, lines[0].item.published_at.slice(11, 16));
  assert.ok(lines.every((line, i) => !i || line.item.published_at <= lines[i - 1].item.published_at));
  assert.match(lines.at(-1).when, /\d+ дек/);
  assert.equal(corporateTape([{ story_id: 's', title: { ru: 'Сделка' }, tickers: ['HMKB'], published_at: `${today}T09:00:00` }], { locale, today, pick: title => title.ru })[0].who, 'HMKB');
});

test('a whole ticker finds its own security; other words look in the headline, summary and publisher', () => {
  const items = [{ id: 1, title: 'Завод', tickers: ['UZMK'] }, { id: 2, title: 'Префы', tickers: ['UZMKP'] }, { id: 3, title: 'О UZMK', tickers: [], source: 'Kun.uz' }];
  const ids = typed => searchNews(items, typed).map(item => item.id);
  assert.deepEqual(ids('uzmk'), [1]);
  assert.deepEqual(ids('UZM'), [1, 2, 3]);
  assert.deepEqual(ids('kun.uz'), [3]);
  assert.deepEqual(ids('  '), [1, 2, 3]);
  assert.deepEqual(ids('нет такого'), []);
});

test('every language has the same header words', () => {
  const shape = value => typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, shape(inner)])) : Array.isArray(value) ? 'list' : typeof value;
  for (const language of ['en', 'uz']) assert.deepEqual(shape(HEADER_COPY[language]), shape(HEADER_COPY.ru), language);
});
