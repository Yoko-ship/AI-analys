// «Матрица: к себе × к отрасли»: a name is never printed over another (Asia Alliance Bank and Universal bank, January 2027).
import test from 'node:test';
import assert from 'node:assert/strict';
import { placeNames } from '../frontend/src/features/catalog/issuer/quadLabels.js';

const wide = s => s.length * 7.2, over = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
const boxOf = (p, at) => { const w = wide(at.text), x = at.side > 0 ? p.x + 10 : p.x - 10 - w; return [x, p.y + at.dy - 7.5, x + w, p.y + at.dy + 7]; };
const check = (points, frame) => {
  const laid = placeNames(points, frame, wide), boxes = laid.map((at, i) => at && boxOf(points[i], at));
  boxes.forEach((b, i) => {
    if (!b) return;
    assert.ok(b[0] >= frame[0] && b[2] <= frame[2] && b[1] >= frame[1] && b[3] <= frame[3], `${laid[i].text} is inside`);
    boxes.forEach((q, k) => { if (q && k > i) assert.ok(!over(b, q), `${laid[i].text} over ${laid[k].text}`); });
    points.forEach((p, k) => { if (k !== i) assert.ok(!over(b, [p.x - 6, p.y - 6, p.x + 6, p.y + 6]), `${laid[i].text} over a point`); });
  });
  return laid;
};

test('names of any crowd of points stay clear of each other, of the points and of the edges', () => {
  const names = ['Процентные доходы', 'Непроц. доходы', 'Стоимость риска', 'Кредиты/депозиты', 'NIM', 'ROE', 'Ликвидность', 'Рост кредитов', 'Резервы', 'Спред', 'Расходы/доходы', 'Процентные активы'];
  let n = 7; const next = m => (n = (n * 1103515245 + 12345) % 2147483648) % m;
  for (const [W, H] of [[640, 440], [330, 380], [260, 380]]) for (let round = 0; round < 300; round++)
    check(names.map(name => ({ x: 30 + next(5) / 4 * (W - 60), y: 40 + next(14) / 13 * (H - 110), texts: [name] })), [24, 32, W - 24, H - 64]);
});

test('joined names are shortened only where they have no room, and a name without room at all is left out', () => {
  const frame = [0, 0, 400, 300], joined = ['Процентные доходы, Непроц. доходы', 'Процентные доходы +1'];
  assert.equal(check([{ x: 50, y: 150, texts: joined }], frame)[0].text, joined[0]);
  assert.equal(check([{ x: 200, y: 150, texts: joined }], frame)[0].text, joined[1]);
  assert.equal(check([{ x: 50, y: 50, texts: joined }], [0, 0, 100, 100])[0], null);
});

test('a name that found no room goes first the next time', () => {
  // Three short names would close the only place the long one has.
  const points = [{ x: 30, y: 20, texts: ['ROE'] }, { x: 30, y: 35, texts: ['ROA'] }, { x: 30, y: 50, texts: ['NIM'] }, { x: 140, y: 60, texts: ['Долгое имя'] }];
  assert.ok(check(points, [0, 0, 160, 120]).every(Boolean));
});

test('of names that cannot all stand, the one to keep stays', () => {
  const at = keep => check([{ x: 30, y: 30, texts: ['Непроц. доходы'] }, { x: 30, y: 44, texts: ['Процентные доходы'], keep }], [0, 20, 170, 52]).map(Boolean);
  assert.deepEqual(at(false), [true, false]);
  assert.deepEqual(at(true), [false, true]);
});
