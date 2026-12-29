"""One definition of a bank's total income for every page: 1л + 4е as filed.

The customer's specification of 19.12.2026 («единый модуль расчёта», acceptance
points) sets it with its figures. From 21.12 to 27.12.2026 every page counted
currency dealing net (4б − 5б) instead, and no test held the agreed figures.
"""
import asyncio
from decimal import Decimal

import pytest

from financial_columns import bank_income

# (1л, 4е, total) in bn: the specification's own examples.
AGREED = [('AGBA 9M 2026', 17_483, 11_730, 29_213), ('SQBN 2025', 10_798, 7_030, 17_828), ('HMKB 9M 2026', 4_645, 4_318, 8_963)]


@pytest.mark.parametrize('name, interest, noninterest, total', AGREED)
def test_total_income_is_the_agreed_interest_plus_noninterest_income(name, interest, noninterest, total):
    assert bank_income.total_income(interest=interest, noninterest=noninterest) == total
    assert bank_income.FORMULA == 'BANK_PL:1л + BANK_PL:4е'


def test_total_income_needs_both_lines():
    assert bank_income.total_income(interest=None, noninterest=100) is None
    assert bank_income.total_income(interest=100, noninterest=None) is None


def test_the_currency_result_is_named_beside_the_filed_totals():
    # HMKB 2024 (Openinfo 360) gained, GRBK 2024 lost.
    assert bank_income.fx_result(ni=7_586_895_570, ne=6_826_946_536, gain=6_155_438_451, loss=5_496_941_603) == 658_496_848
    assert bank_income.fx_result(ni=273_326, ne=165_317, gain=118_402, loss=140_727) == -22_325


@pytest.mark.parametrize('args', [dict(ni=100, ne=80, gain=None, loss=5), dict(ni=100, ne=80, gain=120, loss=5),
                                  dict(ni=None, ne=80, gain=10, loss=5), dict(ni=100, ne=80, gain=10, loss=90)])
def test_currency_lines_that_do_not_belong_to_their_totals_give_no_result(args):
    assert bank_income.fx_result(**args) is None


def test_the_statement_columns_carry_the_shared_total_income_for_the_margin_chart(monkeypatch, tmp_path):
    # The income dashboard's net margin reads the total struck here, so no
    # page keeps its own formula.
    import json
    from pathlib import Path
    from catalogue.storage import get_catalog_conn
    from financial_columns import bank_history, service, source_store
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))
    with get_catalog_conn() as conn:
        conn.execute("INSERT INTO catalog_companies(ticker,company_name,org_id) VALUES ('ALKB','Aloqabank','alkb')")
    book = json.loads(Path('tests/fixtures/openinfo/alkb_2025_complete_rows.json').read_text(encoding='utf-8'))
    source_store.record_nsbu(ticker='ALKB', issuer_id='alkb', year=2025, quarter=0, template='bank',
                             data={'ok': True, 'income': book, 'balance': book},
                             urls={'excel_url': book['source_url'], 'published_at': '2026-06-26'})
    payload = service.load('ALKB', view='template', include_sources=False, include_ratios=False, from_year=2025)
    total = next(r for r in payload['income_flow_rows'] if r['metric_id'] == 'total_income')
    assert total['source_form'] == 'DERIVED' and total['kind'] == 'flow' and total['unit'] == 'UZS_thousand'
    assert total['cells']['2025']['value'] == '5170580110'
    assert total['cells']['2025']['value'] == bank_history.cells('ALKB', 'alkb', 'bank', ['2025'])['2025']['total_income']['value']
    # A figure for the chart, not another row of the statement.
    assert not [r for r in payload['rows'] if r['metric_id'] == 'total_income']


def _record_bank(ticker, issuer_id, name, year, quarter):
    import json
    from pathlib import Path
    from financial_columns import source_store
    book = json.loads(Path('tests/fixtures/openinfo', name).read_text(encoding='utf-8'))
    source_store.record_nsbu(ticker=ticker, issuer_id=issuer_id, year=year, quarter=quarter, template='bank',
                             data={'ok': True, 'income': book, 'balance': book},
                             urls={'excel_url': book['source_url'], 'published_at': '2026-10-20'})


def _filed(issuer_id, end, code):
    from financial_columns import source_store
    doc = source_store.read(issuer_id, standard='NSBU', scope='separate', period_end=end)[0]
    row = next(r for r in doc['rows'] if r['source_form'] == 'BANK_PL' and r['source_code'] == code)
    return Decimal(row['current']['value']) / 1000  # the catalogue draws millions


def test_every_page_shows_the_agreed_total_income_of_sqb(monkeypatch, tmp_path):
    # SQB 2025 is 17 828 bn «одинаково» on every page (the specification's
    # acceptance point). «9 мес.» is read from another view than the years,
    # whose hidden line 5б must reach the page too (review of 21.12.2026).
    from catalogue.storage import get_catalog_conn
    from financial_columns import bank_history
    from server.catalog import issuer_service, issuer_view
    from server.company import chart_events
    from tests.test_chart_events import row
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))
    with get_catalog_conn() as conn:
        conn.execute("INSERT INTO catalog_companies(ticker,company_name,org_id) VALUES ('SQBN','Uzsanoatqurilishbank','sqbn')")
    _record_bank('SQBN', 'sqbn', 'sqbn_2025_bank_form.json', 2025, 0)
    _record_bank('SQBN', 'sqbn', 'sqbn_2026q3_bank_form.json', 2026, 3)
    co, kind = issuer_service.own_issuer('SQBN')
    assert kind == 'bank'
    for key, end, agreed in (('2025', '2025-12-31', 17_828), ('asof:2026-09-30', '2026-09-30', 20_007)):
        i = co.grid['keys'].index(key)
        total = _filed('sqbn', end, '1л') + _filed('sqbn', end, '4е')
        assert round(total / 1000) == agreed
        pl = issuer_view.bank_pl(co, i)
        assert pl['bridge']['segs'][0]['v'] == pytest.approx(float(total))
        assert pl['flow']['chain'][0]['v'] == pytest.approx(float(total))
        gain, loss = _filed('sqbn', end, '4б'), _filed('sqbn', end, '5б')
        assert gain > 0 and loss > 0
        assert issuer_view.statement_view(co)['checked'][i]['FX'] == pytest.approx(float(gain - loss))
    company = bank_history.cells('SQBN', 'sqbn', 'bank', ['2025'])['2025']['total_income']
    assert round(Decimal(company['value']) / 1_000_000) == 17_828
    rows = [{**row(metric, str(_filed('sqbn', '2025-12-31', code) * 1000), end='2025-12-31'), 'source_code': code}
            for metric, code in (('interest_income', '1л'), ('noninterest_income', '4е'), ('fx_income', '4б'),
                                 ('noninterest_expense', '5е'), ('fx_expense', '5б'))]
    assert round(chart_events._income(rows, lender='bank')['value'] / 1e9) == 17_828
    # «Рынок»: a stored row without 4е takes the checked line, and the total is the same.
    from server.metrics import checked
    _market(monkeypatch, {'SQBN': _bank(2025, 0, float(_filed('sqbn', '2025-12-31', '1л') * 1000), None)},
            {'SQBN': {'kind': 'bank', 'checked': checked.lines_of(co, None)}})
    assert round(_served()['SQBN']['bank_total_income'] / 1e9) == 17_828


# -------------------------------------------------- «Рынок», column «Выручка»
DAY = '2026-09-30'


def _bank(year, quarter, interest, noninterest, **more):
    """A stored row, thousands of sum."""
    return {'year': year, 'quarter': quarter, 'revenue': interest, 'noninterest_income': noninterest, 'org_type': 'bank', 'field_periods': {}, **more}


def _market(monkeypatch, rows, records=None):
    from server.market import routes
    monkeypatch.setattr(routes.catalogue_snapshots, 'get_all_financials', lambda: rows)
    monkeypatch.setattr(routes.catalogue_refresh, 'refresh_financials_cache', lambda: None)
    monkeypatch.setattr(routes.switches, 'unified', lambda: records is not None)
    monkeypatch.setattr(routes.unified_base, 'read', lambda: records)


def _served():
    from server.market import routes
    return asyncio.run(routes.api_market_financials())['financials']


@pytest.mark.parametrize('name, interest, noninterest, total', AGREED)
def test_the_market_has_a_banks_total_income_beside_its_interest_income(monkeypatch, name, interest, noninterest, total):
    ticker = name.split()[0]
    _market(monkeypatch, {ticker: _bank(2026, 3, interest * 1e6, noninterest * 1e6, annual=_bank(2025, 0, 200.0, 50.0),
                                        prior={'year': 2025, 'quarter': 3, 'revenue': 100.0, 'noninterest_income': 20.0})})
    row = _served()[ticker]
    assert (row['bank_total_income'], row['revenue']) == (total * 1e9, interest * 1e9), '`revenue` keeps its meaning: the twelve months are read from it'
    assert (row['annual']['bank_total_income'], row['prior']['bank_total_income']) == (250_000.0, 120_000.0)


@pytest.mark.parametrize('row', [_bank(2026, 3, 100.0, None), _bank(2026, 3, None, 100.0), _bank(2026, 3, 0.0, 100.0),
                                 _bank(2026, 3, 100.0, 50.0, field_periods={'revenue': '2025'})])
def test_the_market_never_shows_a_part_of_a_banks_income_as_the_total(monkeypatch, row):
    _market(monkeypatch, {'X': row})
    assert _served()['X']['bank_total_income'] is None


def test_the_market_withholds_the_total_of_a_refused_line(monkeypatch):
    # MCBA 9M 2026: 4е filed as 226 bn against 843 bn of its own lines.
    from server.metrics import checked
    refused = checked.refused_of({'held': {DAY: ['NI']}}, 'bank')
    assert refused == {DAY: ['noninterest_income']}
    _market(monkeypatch, {'MCBA': _bank(2026, 3, 4_236_207e3, 226_233e3)}, {'MCBA': {'kind': 'bank', 'checked': {DAY: {'revenue': 4_236_207e3}}, 'refused_lines': refused}})
    row = _served()['MCBA']
    assert (row['bank_total_income'], row['revenue']) == (None, 4_236_207e6)


def test_the_market_takes_the_checked_lines_and_their_period(monkeypatch):
    # The stored income is last year's indicator; the checked line is of the row's own period.
    record = {'kind': 'bank', 'checked': {DAY: {'revenue': 4_645e6, 'noninterest_income': 4_318e6}}}
    _market(monkeypatch, {'HMKB': _bank(2026, 3, 5_174e6, 4.0, org_type=None, field_periods={'revenue': '2025', 'cash': '2025'})}, {'HMKB': record})
    row = _served()['HMKB']
    assert row['bank_total_income'] == 8_963e9, 'a bank is known by its record where the form was not stored'
    assert row['field_periods'] == {'cash': '2025'}, 'a laid line is no longer of another period'


@pytest.mark.parametrize('org_type', ['jsc', 'insurance', 'microfinance', 'investment_fund', None])
def test_only_a_bank_has_a_banks_total_income(monkeypatch, org_type):
    _market(monkeypatch, {'X': _bank(2026, 3, 100.0, 50.0, org_type=org_type, annual=_bank(2025, 0, 1.0, 1.0, org_type=org_type))}, {'X': {'kind': 'industry', 'checked': {}}})
    row = _served()['X']
    assert 'bank_total_income' not in row and 'bank_total_income' not in row['annual'] and row['revenue'] == 100_000.0


def test_a_refused_part_takes_the_total_income_off_the_company_page():
    from server.company import checked_history
    values = lambda v: {'unit': 'UZS', 'money': True, 'values': {'2025': v}}
    data = {'periods': ['2025'], 'data_gaps': [], 'series': {'interest_income': values(100.0), 'noninterest_income': values(20.0), 'net_revenue': values(120.0)}}
    got = checked_history.withhold(data, {'kind': 'bank', 'refused_lines': {'2025-12-31': ['noninterest_income']}})['series']
    assert {k for k, s in got.items() if s['values']} == {'interest_income'}


def test_the_market_knows_a_bank_by_its_other_filings(monkeypatch):
    # The latest row can be stored without its form, and with no line 6 to show it is a bank's.
    from server.market import routes
    monkeypatch.setattr(routes.catalogue_organization, 'filing_org_types', lambda tickers: {t: 'bank' for t in tickers if t == 'HMKB'})
    lost = {'org_type': None, 'gross_profit': None}
    _market(monkeypatch, {'HMKB': _bank(2026, 3, 4_645e6, 4_318e6, **lost), 'HMKBP': _bank(2026, 3, 4_645e6, 4_318e6, **lost)})
    assert {t: row.get('bank_total_income') for t, row in _served().items()} == {'HMKB': 8_963e9, 'HMKBP': 8_963e9}
