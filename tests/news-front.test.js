import test from 'node:test';
import assert from 'node:assert/strict';
import { clockTime, groupByDay, pickFront } from '../frontend/src/features/news/newsFront.js';

const item = (id, published_at, image_url = null) => ({ id, published_at, image_url });

test('the lead is the highest-ranked recent story with a picture', () => {
  // The feed arrives ranked by impact, best first.
  const feed = [item(1, '2026-12-15T09:00:00'), item(2, '2026-11-20T09:00:00', 'old.jpg'), item(3, '2026-12-14T09:00:00', 'b.jpg'),
    item(4, '2026-12-15T10:00:00', 'c.jpg'), item(5, '2026-12-13T10:00:00'), item(6, '2026-12-15T08:00:00'), item(7, '2026-12-15T07:00:00'), item(8, '2026-12-15T06:00:00')];
  const front = pickFront(feed);
  assert.equal(front.lead.id, 3);
  assert.deepEqual(front.cards.map(x => x.id), [1, 4, 5, 6, 7]);
});

test('a story without a picture takes a card only when too few have one', () => {
  const pictured = new Set([2, 3, 5, 6, 7, 8]);
  const feed = Array.from({ length: 9 }, (_, i) => item(i, '2026-12-15T09:00:00', pictured.has(i) ? `${i}.jpg` : null));
  const front = pickFront(feed);
  assert.equal(front.lead.id, 2);
  assert.deepEqual(front.cards.map(x => x.id), [3, 5, 6, 7, 8]);
  // An old picture does not come back to fill the place.
  const few = feed.map(x => x.id > 6 ? { ...x, published_at: '2026-11-20T09:00:00' } : x);
  assert.deepEqual(pickFront(few).cards.map(x => x.id), [0, 1, 3, 5, 6]);
});

test('without a picture the highest-ranked story still leads', () => {
  const feed = Array.from({ length: 7 }, (_, i) => item(i, '2026-12-15T09:00:00'));
  assert.equal(pickFront(feed).lead.id, 0);
});

test('a quiet period has no front: a few stories read better as a list', () => {
  assert.equal(pickFront(Array.from({ length: 6 }, (_, i) => item(i, '2026-12-15T09:00:00', 'x.jpg'))), null);
  // Seven stories in the month, but only two from the latest days.
  assert.equal(pickFront([item(1, '2026-12-15T09:00:00'), item(2, '2026-12-15T08:00:00'), ...[3, 4, 5, 6, 7].map(i => item(i, '2026-11-20T09:00:00'))]), null);
});

test('a region has a front from its first story, whatever the story\'s day', () => {
  const feed = Array.from({ length: 7 }, (_, i) => item(i, `2026-${12 - i}-10T09:00:00`.replace(/-(\d)-/, '-0$1-'), i === 2 ? 'x.jpg' : null));
  for (const n of [1, 2, 3, 4, 5, 7]) {
    const { lead, cards } = pickFront(feed.slice(0, n), { region: true });
    assert.equal(lead.id, n > 2 ? 2 : 0, `${n}`);
    assert.equal(cards.length, Math.min(n - 1, 5));
    assert.equal(new Set([lead, ...cards]).size, cards.length + 1);
  }
  assert.equal(pickFront([], { region: true }), null);
  assert.equal(pickFront([item(1, null)], { region: true }).lead.id, 1);
});

test('stories are grouped under the day they were published, undated ones last', () => {
  const groups = groupByDay([item(1, '2026-12-15T09:00:00'), item(2, '2026-12-15 01:00:00'), item(3, '2026-12-14'), item(4, null)], '2026-12-15', 'ru');
  assert.deepEqual(groups.map(g => [g.label, g.items.map(x => x.id)]), [['Сегодня', [1, 2]], ['Вчера', [3]], ['', [4]]]);
  const older = groupByDay([item(1, '2026-12-12T09:00:00')], '2026-12-15', 'ru')[0];
  assert.equal(older.label, '12 декабря');
  assert.equal(groupByDay([item(1, '2026-12-12T09:00:00')], '2026-12-15', 'uz')[0].label, '12-dekabr');
  assert.equal(groupByDay([item(1, '2025-12-12T09:00:00')], '2026-12-15', 'ru')[0].label, '12 декабря 2025 г.');
});

test('a story dated only by day shows no invented clock time', () => {
  assert.equal(clockTime('2026-12-15T09:05:00'), '09:05');
  assert.equal(clockTime('2026-12-15 14:44:10'), '14:44');
  assert.equal(clockTime('2026-12-15'), '');
  assert.equal(clockTime('2026-12-15T00:00:00'), '');
  assert.equal(clockTime(null), '');
});
