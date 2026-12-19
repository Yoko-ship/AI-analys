import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildGrid, slotKey, company, seriesFromRows, packRows, tableRows, mergeSeries, history, badBal, bankChecked, bankPlOk,
  availYears, autoYear, selYear, nearIdx, perIdx, peerYear, peerAt, scores, dqChecks, money, nf, kpiSize, SM,
} from '../frontend/src/features/catalog/issuer/model.js';

// Real NSBU lines of the ТЗ acceptance issuers (uzstock.uz, 2026-12-19).
const FIXTURE = JSON.parse(readFileSync('tests/fixtures/catalog_issuers.json', 'utf8'));
const GRID = buildGrid(['2020', '2021', '2022', '2023', '2024', '2025', '2026-09-30', 'ttm:2026-09-30']);
const issuer = (t, grid = GRID) => company(t, FIXTURE[t].kind, seriesFromRows(FIXTURE[t].kind, grid, packRows(FIXTURE[t])), grid, { sector: 'x' });
const near = (actual, expected, digits = 2) => assert.ok(actual != null && Math.abs(actual - expected) < 10 ** -digits / 2 * 10, `${actual} ≈ ${expected}`);

test('columns are matched by label: years, the 9-month report last, TTM skipped', () => {
  assert.deepEqual(GRID.keys, ['2020', '2021', '2022', '2023', '2024', '2025', 'asof:2026-09-30']);
  assert.equal(GRID.short[6], '9 мес. 2026');
  assert.equal(GRID.ytd, 6);
  assert.equal(slotKey('ttm:2026-09-30'), null);
  assert.equal(slotKey('2026-09-30'), 'asof:2026-09-30', 'template and full views name the same 9-month column differently');
  // An issuer without 2024–2025 still gets the years in between, empty.
  const agmkp = buildGrid(FIXTURE.AGMKP.columns);
  assert.deepEqual(agmkp.keys, GRID.keys);
  const co = issuer('AGMKP', agmkp);
  assert.equal(co.g('F2010', 4), null, 'a missing year is null, never zero');
  assert.deepEqual(availYears(co), [0, 1, 3, 6]);
  assert.equal(autoYear(co), 6, 'default is the latest period with a P&L');
});

test('a filed annual report after the 9-month one starts a new grid without a stale YTD column', () => {
  const grid = buildGrid(['2025', '2026', '2026-09-30']);
  assert.equal(grid.ytd, -1);
  assert.equal(grid.keys.at(-1), '2026');
});

test('ABKZ 2025 industrial indicators equal the prototype (PEERTXT row)', () => {
  const h = history(issuer('ABKZ'))[5];
  near(h.rg, -3.55); near(h.gm, 19.91); near(h.om, 8.86); near(h.nm, 6.11);
  near(h.roe, 10.24); near(h.roa, 7.63); near(h.de, 0.38); near(h.cr, 2.7); near(h.at, 1.25); near(h.er, 72.31); near(h.ic, 6.72);
  // EBITDA = operating profit + growth of accumulated depreciation (EBTXT: 12 615 + 5 796).
  near(h.ebitda, 12615.413 + 88871.507 - 83075.726, 0);
});

test('nine-month ROE is annualised by 4/3 over the average of 30.09.2026 and 31.12.2025 equity', () => {
  const h = history(issuer('ABKZ'))[6];
  near(h.roe, 6317.281 * 4 / 3 / ((94790.492 + 88552.998) / 2) * 100);
  assert.equal(h.rg, null, 'no revenue growth for nine months');
  assert.equal(h.ebitda, null, 'EBITDA only for annual reports');
});

test('CBSK 2021 balance does not reconcile and never enters ratios or balance charts', () => {
  const co = issuer('CBSK');
  assert.equal(badBal(co, 1), true);
  assert.equal(badBal(co, 0), false);
  assert.equal(badBal(co, 2), false);
  const h = history(co);
  assert.equal(h[1].roe, null);
  assert.equal(h[1].de, null);
  // 2022 ROE falls back to its own equity because the opening balance is broken.
  near(h[2].roe, 26210.01 / 114412.982 * 100);
  assert.equal(perIdx(co, 1, ['F1400', 'F1480']), 2, 'a broken year shows the nearest year, the later on a tie');
  const checks = dqChecks(co).filter(c => c.y === 1);
  assert.ok(checks.some(c => c.row === 'bal' && c.lvl === 'block'));
  assert.ok(checks.some(c => c.row === 'jump' && c.lvl === 'block'), 'a units slip (assets ×92) is flagged');
  assert.ok(!dqChecks(co).some(c => c.y === 0 && c.lvl === 'block'), 'reconciling years stay clean');
});

test('a sound balance never fails the reconciliation rule', () => {
  for (const t of ['ABKZ', 'AGMKP']) {
    const co = issuer(t);
    for (const i of availYears(co)) if (co.g('F1400', i) != null) assert.equal(badBal(co, i), false, `${t} ${GRID.short[i]}`);
  }
});

test('HMKB bank indicators follow the ТЗ formulas', () => {
  const co = issuer('HMKB'), V = bankChecked(co), h = history(co);
  // Interest-earning assets: lines 2 + 3 + 4а + 5а + 6 + 7 (7а + 7б) + 8а.
  // Money is in millions of sum for every issuer.
  near(V[5].IEA, (1254.74571 + 2341.731656 + 5022.60791 + 249.697741 + 0 + 23274.799997 + 690.321249 + 0) * 1000, 0);
  const iea4 = 351.621198 + 3928.346844 + 2054.179761 + 271.596404 + 693.558371 + 18753.118082 + 424.944775;
  near(h[5].nim, (5174.244859 - 2735.582868) * 1000 / ((V[5].IEA + iea4 * 1000) / 2) * 100);
  near(h[6].roe, 1480.422343 * 4 / 3 / ((8185.132247 + 6704.709904) / 2) * 100);
  near(h[5].ldr, 23564.198034 / 15115.801873 * 100);
  near(h[5].tdsh, 9911.373522 / (5204.428351 + 9911.373522) * 100);
  near(h[5].liq, (1564.608727 + 1254.74571 + 2341.731656) / 35911.649727 * 100);
  assert.equal(h[6].lg, null, 'no loan growth for nine months');
});

test('SQBN 2024 P&L filed as single sums is not a profit statement', () => {
  const co = issuer('SQBN');
  assert.equal(bankPlOk(co, 4), false);
  assert.equal(bankPlOk(co, 3), true);
  assert.equal(bankPlOk(co, 6), true, 'nine months compare annualised');
  assert.ok(!availYears(co).includes(4));
  assert.equal(autoYear(co), 5, 'the 9-month balance is missing, so 2025 is the default');
  assert.equal(nearIdx(co, 4, i => bankPlOk(co, i)), 5);
  assert.equal(history(co)[4].roe, null);
  assert.ok(dqChecks(co).some(c => c.y === 4 && c.row === 'jump' && c.lvl === 'block'));
  // A bank's balance with loans below 10% of assets keeps loans out (2023 gross 7а is a real portfolio).
  assert.equal(bankChecked(co)[3].GL, 57124403.912);
});

test('selected year persists only when the issuer has it', () => {
  const co = issuer('AGMKP', buildGrid(FIXTURE.AGMKP.columns));
  assert.equal(selYear(co, 1), 1);
  assert.equal(selYear(co, 4), 6);
});

test('industrial peers compare a nine-month choice on the last annual year; banks on the same period', () => {
  assert.equal(peerYear(issuer('ABKZ'), 6), 5);
  assert.equal(peerYear(issuer('HMKB'), 6), 6);
});

test('peer percentiles: better than the share of peers, inverted for lower-is-better metrics', () => {
  const group = { ABKZ: issuer('ABKZ'), CBSK: issuer('CBSK'), AGMKP: issuer('AGMKP'), CBS2: issuer('CBSK') };
  const peers = peerAt(group, 'industry', 5, { CBSK: { pe: 8.3, pb: 1.88, dy: 7.36 } });
  assert.deepEqual(Object.keys(peers).sort(), ['ABKZ', 'CBS2', 'CBSK'], 'AGMKP has no 2025 report');
  assert.equal(peers.CBSK.pe, 8.3);
  const s = scores(group.ABKZ, 5, peers, ['CBSK', 'CBS2'], SM);
  const de = s.find(x => x.k === 'de'), roe = s.find(x => x.k === 'roe');
  assert.equal(roe.peer, 0, 'ROE 10% is below both peers (25%)');
  assert.equal(de.peer, 0, 'debt/equity 0.38 is above both (0.09): lower is better');
  assert.equal(scores(group.CBSK, 5, peers, ['ABKZ', 'CBS2'], SM).find(x => x.k === 'roe').peer, 50);
  assert.equal(roe.self, 0, "2025 ROE is below every earlier year of ABKZ (11–20%)");
});

test('amounts: ≥100 whole, ≥10 one decimal, <10 two decimals, NBSP thousands, «−» minus', () => {
  assert.equal(money(142434.17, 'bn'), '142');
  assert.equal(money(12615.4, 'bn'), '12,6');
  assert.equal(money(8704.7, 'bn'), '8,7');
  assert.equal(money(-1878.5, 'bn'), '−1,88');
  assert.equal(money(142434.17, 'th'), '142\u00a0434\u00a0170');
  assert.equal(money(null), '—');
  assert.equal(nf(-3.551, 2), '−3,55');
  assert.equal(kpiSize('142\u00a0434\u00a0170'), 'lng');
  assert.equal(kpiSize('1\u00a0142\u00a0434\u00a0170'), 'xl');
  assert.equal(kpiSize('142\u00a0434'), '');
});

test('template lines win over the full view, which adds depreciation', () => {
  const grid = buildGrid(['2024', '2025']);
  const template = seriesFromRows('industry', grid, tableRows({ rows: [{ id: 'F2:010', cells: { 2025: { value: 2000 } } }] }));
  const full = seriesFromRows('industry', grid, tableRows({ rows: [{ id: 'F2:010', cells: { 2025: { value: 1 } } }, { id: 'F1:011', cells: { 2025: { value: 500 } } }] }));
  const d = mergeSeries(template, full);
  assert.equal(d.F2010[grid.index['2025']], 2);
  assert.equal(d.F1011[grid.index['2025']], 0.5);
});
