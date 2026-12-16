import test from 'node:test';
import assert from 'node:assert/strict';
import { arrangeDay, countTopics, dayFacts, drawnDays, filterStream, headlineFigure, isFresh, newestStamp } from '../frontend/src/features/news/newsStream.js';

test('a headline gives its own figure, with its scale and unit', () => {
  for (const [title, figure] of [
    ['Внешнеторговый оборот достиг $73,2 млрд, увеличившись на 7,3%', '$73,2 млрд'],
    ['Бензин АИ-92 на бирже подорожал до рекордных 16,3 млн сумов', '16,3 млн сумов'],
    ['Увеличил поставки бензина в 1,5 раза — до 6 тыс. тонн в сутки', '1,5 раза'],
    ['Построят ветропарк мощностью 500 МВт', '500 МВт'],
    ['Выплатили 966 млрд сумов разовой помощи', '966 млрд сумов'],
    ['Инфляция замедлилась до 7.8 %', '7.8 %'],
    ['Bank raises $300 million from investors', '$300 million'],
    ['Eksport hajmi 12,5 foizga, ya’ni 12,5% ga oshdi', '12,5%'],
  ]) assert.equal(headlineFigure(title), figure, title);
});

test('a year, a bare count and a number inside a name are not figures', () => {
  for (const title of ['Обнаружили 1488 используемых мошенниками карт', 'Итоги 2026 года', 'В стране 5,6 млн компаний',
    'Выставка UZ-2030 открылась', 'Назначили двух зампредов', '', null]) assert.equal(headlineFigure(title), '', String(title));
});

const at = (time, over = {}) => ({ id: time, published_at: `2026-12-04T${time}:00`, image_url: null, ...over });

test('a story is new for six hours after the newest one, and only with a known time', () => {
  const items = [at('16:50'), at('10:51'), at('10:49'), { id: 1, published_at: '2026-12-04' }], newest = newestStamp(items);
  assert.deepEqual(items.map(item => isFresh(item, newest)), [true, true, false, false]);
});

test('the newest story of the feed is the measure even when only older ones are listed', () => {
  const old = [at('09:49')];
  assert.equal(isFresh(old[0], newestStamp(old, '2026-12-09T10:40:00')), false);
  assert.equal(isFresh(old[0], newestStamp(old)), true);
});

test('the day card counts tone, hours and the most named securities', () => {
  const facts = dayFacts([at('10:05', { tone: 'positive', tickers: ['A', 'A', 'B'] }), at('10:50', { tone: 'negative', tickers: ['A'] }),
    at('16:00', { tone: 'neutral', tickers: ['C', 'D', 'E'] }), { published_at: '2026-12-04', tickers: [] }]);
  assert.equal(facts.count, 4);
  assert.deepEqual([facts.positive, facts.negative, facts.peak, facts.hours[10], facts.hours[16]], [1, 1, 10, 2, 1]);
  assert.deepEqual(facts.tickers[0], { ticker: 'A', count: 2 });
  assert.equal(facts.tickers.length, 4);
  assert.equal(dayFacts([{ published_at: '2026-12-04' }]).peak, null);
});

const hasText = item => !item.mute;
const photo = { image_url: 'x.jpg' };
const forms = blocks => blocks.map(block => `${block.form}${block.items.length}`);

test('the first photo leads, then a row, a row, a pair and a row', () => {
  const day = Array.from({ length: 6 }, (_, i) => at(`1${i}:00`, photo));
  assert.deepEqual(forms(arrangeDay(day, { hasText })), ['feature1', 'row1', 'row1', 'pair2', 'row1']);
});

test('a pair interrupted by a brief comes back later instead of being lost', () => {
  const day = [0, 1, 2, 3].map(i => at(`0${i}:00`, photo)).concat(at('05:00', { mute: true }), [6, 7].map(i => at(`0${i}:00`, photo)));
  assert.deepEqual(forms(arrangeDay(day, { hasText })), ['feature1', 'row1', 'row1', 'row1', 'briefs1', 'pair2']);
});

test('a story with no photo and no region is a brief; a region is picture enough for a row', () => {
  assert.deepEqual(forms(arrangeDay([at('10:00'), at('09:00'), at('08:00', { regions: ['sa'] })], { hasText })), ['briefs2', 'row1']);
});

test('every story is drawn once, in the order of time, whatever the mix', () => {
  const day = Array.from({ length: 40 }, (_, i) => ({ id: i, image_url: i % 3 ? 'x' : null, mute: i % 7 === 0, regions: i % 2 ? ['sa'] : [] }));
  assert.deepEqual(arrangeDay(day, { hasText }).flatMap(block => block.items.map(item => item.id)), day.map(item => item.id));
});

test('showing more never changes the stories already read', () => {
  const days = ['04', '03'].map(day => ({ day, blocks: arrangeDay(Array.from({ length: 15 }, (_, i) => ({ id: `${day}-${i}`, ...photo })), { hasText }) }));
  let before = [];
  for (let limit = 1; limit < 32; limit++) {
    const shown = drawnDays(days, limit).flatMap(day => day.blocks);
    assert.deepEqual(shown.slice(0, before.length), before);
    before = shown;
  }
  assert.equal(before.flatMap(block => block.items).length, 30);
});

test('topic and tone narrow together, and topics are counted from the most frequent', () => {
  const items = [{ type: 'market', tone: 'positive' }, { type: 'market', tone: 'negative' }, { type: 'regulatory', tone: 'positive' }, { tone: 'positive' }];
  assert.equal(filterStream(items, { topic: 'market', tone: 'positive' }).length, 1);
  assert.equal(filterStream(items, { topic: '', tone: '' }).length, 4);
  assert.deepEqual(countTopics(items), [['market', 2], ['regulatory', 1]]);
});

test('an hour with one story is no peak of the day', () => {
  const at = hour => ({ published_at: `2026-12-01T${hour}:10:00` });
  assert.equal(dayFacts([at('06'), at('11')]).peak, null);
  assert.equal(dayFacts([at('06'), at('11'), at('11')]).peak, 11);
});
