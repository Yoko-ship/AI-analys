"""The issuer page's browser tests read what the server really sends.

tests/fixtures/catalog_issuer_payloads.json holds the /view, /compare,
/quarters, /dividends and issuer-registry answers for the real issuers of
catalog_issuers.json, built by the server code itself; the banks' CBU tables
are the real ones of cbu_bank_tables.json (1 January 2025 and 2026 only, so a
nine-month period has none yet). The insurer UZAS is
drawn on the enterprise page but kept out of the peer pack, so the five
issuers' peer groups stay as the browser tests count them.

No filings of a whole group of one type are recorded with the lines of the
coefficients, so two groups are made up, the enterprises TSTA–TSTD (the share
count of TSTD is not its charter capital's) and the leasing companies LSTA–LSTC,
with an exchange that files an enterprise's forms, EXCH, in a pack of their own, and so is the CBU table of
the banks' assets (`_main_table`). Their answers are a file of their own,
catalog_made_up_payloads.json, with the comparison of the latest period alone:
no browser test opens another one. «Анализ» of them all is in a third,
catalog_analysis_payloads.json. A line of each file is one answer, so a
change of one company is a change of its line. This test fails when the server's
answer changes and the fixture was not rebuilt:

    PYTHONPATH=. python tests/test_catalog_issuer_payloads.py --write
"""
import json
import sys
from datetime import date
from pathlib import Path
from unittest import mock

FIXTURES = Path(__file__).parent / 'fixtures'
OUT = FIXTURES / 'catalog_issuer_payloads.json'
MADE_UP_OUT = FIXTURES / 'catalog_made_up_payloads.json'
ANALYSIS_OUT = FIXTURES / 'catalog_analysis_payloads.json'
TODAY = date(2026, 12, 19)
# Companies of e2e/catalog-issuer.spec.js and its screener answer.
MADE_UP_SECTORS = {**dict.fromkeys(('TSTA', 'TSTB', 'TSTC', 'TSTD'), 'manufacturing'), **dict.fromkeys(('LSTA', 'LSTB', 'LSTC', 'EXCH'), 'finance')}
SECTORS = {'ABKZ': 'manufacturing', 'CBSK': 'construction', 'AGMKP': 'mining', 'HMKB': 'finance', 'SQBN': 'finance', 'UZAS': 'finance'}
REAL = tuple(SECTORS)
PEERS = ('ABKZ', 'CBSK', 'AGMKP', 'HMKB', 'SQBN')
SCREENER = {'rows': [{'ticker': t, 'sector': s, 'pe': 7.5, 'pb': 0.9, 'ep': 13.3, 'dy': 4, 'roe': 12, 'price': 1000, 'market_date': '2026-12-18'}
                     for t, s in SECTORS.items()]}
SECTORS |= MADE_UP_SECTORS
# Registered shares by class (config/share_registry.json, uzse.uz); the other issuers have
# no count here, so their page shows no EPS.
SHARES = {'HMKB': (125_289_246_000, 4_040_550_000), 'SQBN': (243_258_522_516, 370_000_000), 'AGMKP': (708_620_381, 8_998_232)}
DIVIDENDS = [{'decision_date': '2026-06-20', 'ordinary_amount': 120, 'ordinary_start': '2026-07-01', 'ordinary_end': '2026-08-20'},
             {'decision_date': '2024-06-14', 'ordinary_amount': 95},
             {'decision_date': '2023-06-10', 'ordinary_amount': 0}]


YEARS = ('2020', '2021', '2022', '2023', '2024', '2025')
LATEST, YEAR_BEFORE = '2026-09-30', '2025-09-30'
# Billions of sum of 2020; a cost has a minus, as in the site's table.
ENTERPRISE = {'F1:011': 200, 'F1:021': 0, 'F1:110': 0, 'F1:130': 500, 'F1:140': 90, 'F1:210': 120, 'F1:320': 30, 'F1:370': 10, 'F1:390': 300, 'F1:400': 800,
              'F1:410': 100, 'F1:450': 240, 'F1:480': 400, 'F1:570': 150, 'F1:580': 0, 'F1:600': 200, 'F1:730': 40, 'F1:740': 10, 'F1:750': 20, 'F1:770': 400,
              'F2:010': 600, 'F2:020': -400, 'F2:030': 200, 'F2:040': -100, 'F2:090': 10, 'F2:100': 110, 'F2:150': 8, 'F2:180': -30, 'F2:190': 0, 'F2:200': -12,
              'F2:240': 80, 'F2:250': -12, 'F2:270': 68}
LEASING = {**ENTERPRISE, 'F1:110': 700, 'F1:130': 750, 'F1:390': 350, 'F1:400': 1100, 'F1:480': 250, 'F1:570': 500, 'F1:600': 250, 'F1:770': 850,
           'F2:010': 130, 'F2:020': 0, 'F2:030': 130, 'F2:040': -30, 'F2:100': 110, 'F2:180': -70, 'F2:240': 36, 'F2:250': -6, 'F2:270': 30}
# {ticker: (template, its size, growth a year, what is its own: {line: factor})}
MADE_UP = {'TSTA': ('industry', 1, 1.18, {}), 'TSTB': ('industry', 1.6, 1.05, {'F2:270': .5, 'F1:140': 2}), 'TSTC': ('industry', .6, 1.3, {'F1:570': 2, 'F2:270': 1.4}),
           'TSTD': ('industry', .8, 1.1, dict.fromkeys(('F1:570', 'F1:730', 'F1:740', 'F1:750'), 0)),  # owes no bank
           'EXCH': ('industry', 3, 1.12, {'F1:320': 9}),
           'LSTA': ('leasing', 1, 1.25, {}), 'LSTB': ('leasing', .5, 1.1, {'F2:180': 1.15}), 'LSTC': ('leasing', 2, 1.4, {'F1:570': .8})}


def _made_up(ticker):
    """(a filing in the shape of catalog_issuers.json with its twelve months and quarter ends, the market's row of it)."""
    template, size, growth, own = MADE_UP[ticker]
    base = {line: v * size * own.get(line, 1) * 1e6 for line, v in (LEASING if template == 'leasing' else ENTERPRISE).items()}
    if ticker == 'TSTA':
        base['F2:270'] = base['F2:240'] + base['F2:250']
    at = lambda line, years: round(base[line] * growth ** years, 1)
    flow = lambda line: line.startswith('F2')
    ttm = f'ttm:{LATEST}'
    lines = {line: [at(line, i) for i in range(6)] + [round(at(line, 6) * .75, 1) if flow(line) else at(line, 5.75), at(line, 5.75) if flow(line) else None] for line in base}
    ends = {YEAR_BEFORE: 4.75, '2025-12-31': 5, LATEST: 5.75}
    quarters = {'columns': list(ends), 'lines': {line: [None if flow(line) else at(line, n) for n in ends.values()] for line in base}}
    names = {'revenue': 'F2:010', 'gross_profit': 'F2:030', 'operating_income': 'F2:100', 'net_income': 'F2:270'}
    months = lambda n, part: {name: round(at(line, n) * part, 1) for name, line in names.items()}
    now, year = months(6, .75), months(5, 1)
    # The twelve months of the row are the year and the nine months less last year's nine: the same sum as the table's column.
    before = {name: round(year[name] + now[name] - at(line, 5.75), 1) for name, line in names.items()}
    row = {'year': 2026, 'quarter': 3, 'is_ytd': True, 'period_months': 9, **now, 'org_type': 'jsc', 'field_periods': {},
           'annual': {'year': 2025, 'quarter': 0, 'period_months': 12, **year}, 'prior': {'year': 2025, 'quarter': 3, 'period_months': 9, **before}}
    return {'kind': template, 'columns': [*YEARS, f'asof:{LATEST}', ttm], 'lines': lines, 'quarters': {'quarter_full': quarters}}, row


def _market_of(ticker, filing):
    """The made-up company on the exchange: a billion shares a hundred billion of charter capital makes at par 100, one dividend decided."""
    charter = filing['lines']['F1:410'][6] * 1000
    return {'ticker': ticker, 'sector': SECTORS[ticker], 'pe': 6 + len(SECTORS) % 5 + MADE_UP[ticker][1], 'pb': .8 + MADE_UP[ticker][1] / 4, 'ps': .7 + MADE_UP[ticker][1] / 5, 'dy': 5, 'price': 1000,
            'market_date': '2026-12-18', 'market_cap': charter * 8, 'issuer_shares': charter / 100, 'issuer_par': charter * (1.5 if ticker == 'TSTD' else 1), 'dividends_12m': {'total': charter * .2, 'decisions': 1}}


def _past_years(ticker, classes, closes, counts, payments):
    """The company at the end of its past years: {year: (the last deal, its day)} of its ordinary share, and the
    count the report of the year discloses. A year with neither says so."""
    from server.catalog import market_years
    row = {'ticker': ticker, 'isin': f'UZ{ticker}', 'share_type': 'ordinary', 'share_classes': [{'ticker': ticker, 'isin': f'UZ{ticker}', 'preferred': False, 'shares': classes, 'par': None, 'traded': True}]}
    return market_years.of_issuer(row, payments, {(f'UZ{ticker}', y): {'close': price, 'date': day} for y, (price, day) in closes.items()}, market_years.ended(TODAY),
                                  {y: {'ordinary_shares': str(n), 'ordinary_only_at_end': True} for y, n in counts.items()})


def _made_up_years(filing):
    """TSTA: two whole years, one with no deal near its end, and earlier ones whose share count nothing confirms."""
    count = {int(y): round(filing['lines']['F1:410'][i] * 10) for i, y in enumerate(YEARS)}  # at par 100, amounts in thousands
    return _past_years('TSTA', count[2025], {2025: (850.0, '2025-12-29'), 2024: (610.0, '2024-12-26'), 2023: (700.0, '2023-08-14'), 2022: (500.0, '2022-12-28')},
                       {y: count[y] for y in (2023, 2024, 2025)}, [{'decision_date': f'{y}-06-20', 'pub_date': f'{y}-06-21', 'ordinary_amount': 20.0, 'preferred_amount': None} for y in (2024, 2025)])


def _main_table(day, issuers):
    """A made-up CBU table «main»: the two banks' own assets, and the rest of a sector of four."""
    i = YEARS.index(str(int(day[:4]) - 1))
    held = {'HMKB': issuers['HMKB']['lines']['BANK_BS:14'][i], 'SQBN': issuers['SQBN']['lines']['BANK_BS:14'][i]}
    rows = [{'ticker': t, 'name': t, 'assets_bn': v / 1e6, 'loans_bn': v / 1e6 * .7, 'deposits_bn': v / 1e6 * .4} for t, v in held.items() if v]
    rows += [{'ticker': None, 'name': name, 'assets_bn': a, 'loans_bn': a * .6, 'deposits_bn': a * .5} for name, a in (('Bank 1', 150_000.0), ('Bank 2', 20_000.0))]
    return {'kind': 'main', 'date': day, 'unit': 'billion UZS', 'source_url': 'https://cbu.uz/', 'rows': rows,
            'sector': {'assets_bn': 800_000.0, 'loans_bn': 560_000.0, 'deposits_bn': 330_000.0}}


def _rate(day):
    """A made-up CBU dollar rate that rises over time (the real one needs the network)."""
    day = date.fromisoformat(str(day))
    return 8000 + (day.year - 2020) * 900 + day.month * 10


def build():
    from server import http
    from catalogue import snapshots, switches
    from server.catalog import coefficients, compare_ready, filing_checks, issuer_lines, issuer_service as svc, issuer_twelve, issuer_view, peer_pack, usd_rates
    from server.metrics import base as unified, deductions
    from server.terminal import cbu
    stored = json.loads((FIXTURES / 'cbu_bank_tables.json').read_text(encoding='utf-8'))['tables']
    tables = {(x['kind'], x['period']): x['payload'] for x in stored}
    issuers = json.loads((FIXTURES / 'catalog_issuers.json').read_text(encoding='utf-8'))
    issuers.pop('_source', None)
    tables |= {('main', day): _main_table(day, issuers) for day in ('2025-01-01', '2026-01-01')}
    made = {t: _made_up(t) for t in MADE_UP}
    issuers |= {t: filing for t, (filing, _) in made.items()}

    def columns(ticker, freq='annual', view='full', **kw):
        f = issuers[ticker]
        if freq != 'annual':
            # «Кварталы» are recorded for one issuer; the others filed none in the fixture.
            q = f.get('quarters') or {}
            name = 'interim' if freq == 'interim' else 'quarter_full' if view == 'full' else 'quarter'
            f = {'kind': f['kind'], **q.get(name, {'columns': [], 'lines': {}})}
        return {'template': f['kind'], 'columns': [{'key': k} for k in f['columns']],
                'rows': [{'id': line, 'cells': {k: {'value': x} for k, x in zip(f['columns'], values)}} for line, values in f['lines'].items()]}

    twelve = json.loads((FIXTURES / 'catalog_issuer_twelve.json').read_text(encoding='utf-8'))
    for t in REAL:  # recorded before the coefficients: their lines are read off the recorded table
        twelve[t]['read']['lines'] = coefficients.read(issuers[t]['kind'], columns(t), columns(t, 'quarter'))
    read = issuer_twelve.read
    twelve |= {t: {'read': read(t, filing['kind'], columns(t), columns), 'row': row} for t, (filing, row) in made.items()}

    def packed(tickers, version):
        """A made-up leasing company keeps its template beside the form its lines are drawn by, as in the real pack."""
        return {'version': version, 'issuers': {t: {**f, 'kind': 'bank' if f['kind'] == 'bank' else 'industry', 'template': f['kind'], 'name': t, 'sector': SECTORS[t], 'tickers': [t],
                                                    'twelve': twelve[t]['read']} for t, f in issuers.items() if t in tickers}}

    pack, made_pack = packed(PEERS, 'fixture'), packed(MADE_UP, 'made up')
    # The issuers' own filings as stored, for the errors the page shows (§6);
    # recorded for HMKB, the others' are not in the fixture.
    filings = json.loads((FIXTURES / 'issuer_filing_arithmetic.json').read_text(encoding='utf-8'))

    def docs(ticker):
        return [{'period_end': f['period_end'], 'rows': [
            {'source_form': form, 'source_code': code, 'raw_label': label, 'current': {'value': cv, 'quality': cq},
             'previous': None if pq is None else {'value': pv, 'quality': pq}} for form, code, label, cv, cq, pv, pq in f['rows']]}
            for key, f in filings.items() if key.startswith(f'{ticker}_')]

    def analysis(ticker, ccy='UZS'):
        return compare_ready.written(ticker, ccy, json.loads(http._json_bytes(svc.compare(ticker))))

    bank_years = _past_years('HMKB', SHARES['HMKB'][0], {2025: (41.0, '2025-12-29'), 2024: (24.5, '2024-12-27')}, {2025: SHARES['HMKB'][0], 2024: SHARES['HMKB'][0]}, [])
    market = svc.market_map({**SCREENER, 'market_years': {'HMKB': bank_years}})
    made_market = svc.market_map({'rows': [_market_of(t, filing) for t, (filing, _) in made.items()], 'market_years': {'TSTA': _made_up_years(made['TSTA'][0])}})
    with mock.patch.object(peer_pack, 'load_columns', columns), mock.patch.object(peer_pack, 'build', lambda: pack), \
            mock.patch.object(peer_pack, 'fingerprint', lambda: 'fixture'), mock.patch.object(usd_rates, 'usd_rate', _rate), \
            mock.patch.object(usd_rates, 'today', lambda: TODAY), mock.patch.object(issuer_view, '_today', lambda: TODAY), \
            mock.patch.object(cbu, 'tables', lambda kinds, days: {k: v for k, v in tables.items() if k[0] in kinds and k[1] in days}), \
            mock.patch.object(cbu, 'stamp', lambda kinds: 'fixture'), mock.patch.object(filing_checks, 'issuer_docs', docs), \
            mock.patch.object(issuer_lines, '_company_series', lambda ticker: {}), \
            mock.patch.object(switches, 'unified', lambda: True), mock.patch.object(unified, 'today', lambda: TODAY), \
            mock.patch.object(deductions, 'of', lambda *a: None), \
            mock.patch.object(issuer_twelve, 'read', lambda ticker, *a, **kw: twelve[ticker]['read']), \
            mock.patch.object(svc, '_market_row', lambda ticker: twelve[ticker]['row']), \
            mock.patch.object(snapshots, 'get_all_financials', lambda *a, **kw: {t: twelve[t]['row'] for t in issuers}), \
            mock.patch.object(svc, 'share_classes', lambda ticker: [{'ticker': ticker, 'shares_outstanding': n} for n in SHARES.get(ticker, ())]):
        svc.clear()
        unified.clear()
        out = {'view': {'UZS': {t: svc.statement(t) for t in REAL}, 'USD': {'ABKZ': svc.statement('ABKZ', 'USD')}},
               'compare': {'UZS': {t: svc.compare(t, 'UZS', market, 'fixture') for t in REAL}, 'USD': {'ABKZ': svc.compare('ABKZ', 'USD', market, 'fixture')}},
               'quarters': {'UZS': {t: svc.quarters(t) for t in REAL if issuers[t].get('quarters')},
                            'USD': {'CBSK': svc.quarters('CBSK', 'USD')}},
               'registry': {'ok': True, 'rows': svc.registry()},
               'dividends': {'ABKZ': svc.dividends('ABKZ', DIVIDENDS, market['ABKZ'], {'value': 17.13, 'period': '2026-10'}, today=TODAY)}}
        analyses = {'UZS': {t: analysis(t) for t in REAL}, 'USD': {'ABKZ': analysis('ABKZ', 'USD')}}
        with mock.patch.object(peer_pack, 'build', lambda: made_pack):
            svc.clear()
            unified.clear()
            own = {'view': {'UZS': {t: svc.statement(t) for t in ('TSTA', 'TSTD', 'EXCH', 'LSTA')}, 'USD': {'TSTA': svc.statement('TSTA', 'USD')}},
                   'compare': {'UZS': {t: svc.compare(t, 'UZS', made_market, 'made up') for t in ('TSTA', 'TSTD', 'EXCH', 'LSTA')}, 'USD': {'TSTA': svc.compare('TSTA', 'USD', made_market, 'made up')}}}
            analyses['UZS'] |= {t: analysis(t) for t in own['view']['UZS']}
            analyses['USD'] |= {'TSTA': analysis('TSTA', 'USD')}
        for answers in own['compare'].values():
            for answer in answers.values():
                last = max(answer['sel'])
                answer['sel'] = {last: answer['sel'][last]}
                answer['years'] = {y: answer['years'][y] for y in {answer['live'], answer['sel'][last]['year']}}
        svc.clear()
        unified.clear()
    from tests.test_catalog_issuer_text import written
    analyses['cases'] = {t: written(t) for t in ('METQ', 'ORGS')}  # a year's interest that comes to nothing
    return {OUT: json.loads(json.dumps(http._json_safe(out))), MADE_UP_OUT: json.loads(json.dumps(http._json_safe(own))), ANALYSIS_OUT: json.loads(json.dumps(analyses))}


def written(payload) -> str:
    """The file's text: a line for each answer."""
    def text(value, depth):
        if depth and isinstance(value, dict) and value:
            return '{' + ',\n'.join(f'{json.dumps(k)}:{text(v, depth - 1)}' for k, v in value.items()) + '}'
        return json.dumps(value, ensure_ascii=False, separators=(',', ':'))
    return text(payload, 3) + '\n'


def test_browser_fixture_is_what_the_server_sends_now():
    for path, payload in build().items():
        assert path.exists(), 'build it: PYTHONPATH=. python tests/test_catalog_issuer_payloads.py --write'
        assert json.loads(path.read_text(encoding='utf-8')) == payload, 'rebuild: PYTHONPATH=. python tests/test_catalog_issuer_payloads.py --write'


def test_every_recorded_period_lists_the_very_points_of_its_matrix():
    """January 2027: «сверху сколько коэффициентов и снизу в матрице сколько» — one list, of every type, year and group."""
    counted = set()
    for path in (OUT, MADE_UP_OUT):
        for answers in json.loads(path.read_text(encoding='utf-8'))['compare'].values():
            for ticker, answer in answers.items():
                for sel, entry in answer['sel'].items():
                    for name, pool in entry['pools'].items():
                        assert sorted(x['k'] for x in (*pool['good'], *pool['bad'])) == sorted(p['k'] for p in pool['quad']), (ticker, sel, name)
                        if pool['quad']:
                            counted.add(answer['coef']['family'])
    assert {'enterprise', 'leasing'} <= counted


def test_the_recorded_answers_stay_small_enough_to_be_published():
    """Every change of the server's answer rewrites them, and a change that adds
    more text than is scanned for secrets is refused whole (1.6 MB in one line was)."""
    sizes = {path.name: len(written(payload).encode()) for path, payload in build().items()}
    assert max(sizes.values()) < 800_000 and sum(sizes.values()) < 1_000_000, sizes


def test_a_period_of_the_comparison_says_nothing_empty_and_no_noise_of_a_float():
    def floats(value):
        for v in value.values() if isinstance(value, dict) else value if isinstance(value, list) else ():
            yield from floats(v)
        if isinstance(value, float):
            yield value

    seen = 0
    for payload in build().values():
        for ccy, answers in payload.get('compare', {}).items():
            for ticker, answer in answers.items():
                for sel, entry in answer['sel'].items():
                    at = (ccy, ticker, sel)
                    assert [v for v in floats(entry) if float(f'{v:.8g}') != v] == [], at
                    groups = [p for p in ([entry['peers']] if 'med' in (entry['peers'] or {}) else (entry['peers'] or {}).values())]
                    rows = [*entry['self'].values(), *(r for pool in entry['pools'].values() for r in pool['rows'].values()), *(p['med'] for p in groups)]
                    assert not [k for row in rows for k, v in row.items() if v is None or isinstance(v, list) and set(v) == {None}], at
                    seen += len(rows)
    assert seen > 1000


if __name__ == '__main__' and '--write' in sys.argv:
    for path, payload in build().items():
        path.write_text(written(payload), encoding='utf-8')
        print(path, path.stat().st_size)
