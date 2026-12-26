"""A verified share count holds while Form 1 capital is unchanged; earnings multiples follow the TZ."""
from copy import deepcopy
import json
from pathlib import Path

import pytest

import corporate_actions
import sector_report_service as service
from financial_columns import eps_forecasts, share_disclosures, source_store
from financial_analysis import report_investor_metrics as subject

REPORT = json.loads((Path(__file__).parent / 'fixtures/sector_ui_report.json').read_text())
END, OPENING = '2026-09-30', '2025-12-31'
SOURCE = 'https://new-api.openinfo.uz/api/v2/reports/jsc/quarter/19190/'


@pytest.fixture(autouse=True)
def old_calculation(monkeypatch):
    """The annual-pace P/E exists only while the old calculation is on."""
    from catalogue import switches
    monkeypatch.setattr(switches, 'unified', lambda: False)


@pytest.fixture
def report(monkeypatch):
    monkeypatch.setattr(source_store, 'read', lambda *a, **kw: [])
    monkeypatch.setattr(share_disclosures, 'read', lambda *a, **kw: None)
    monkeypatch.setattr(share_disclosures, 'prior_dates', lambda *a, **kw: set())
    monkeypatch.setattr(corporate_actions, 'actions_for', lambda ticker: ())
    monkeypatch.setattr(eps_forecasts, '_reviewed', lambda *a: ())
    data = deepcopy(REPORT)
    data.update(period='2026Q3', financial_as_of=END, standard='nsbu', scope='separate')
    data['issuer'].update(id='78', ticker='ABKZ')
    data['verified_facts'] = [dict(metric_code=k, value=v, period='2026Q3', unit_normalized='thousand UZS',
                                   verification_status='verified')
                              for k, v in [('total_assets', 136766523), ('total_equity', 94790492), ('net_income', 6317281)]]
    data['instrument'] = {'instrument_type': 'ordinary_share', 'isin': 'UZ7047650005', 'ticker': 'ABKZ',
                          'last_price': 8000, 'market_as_of': '2026-11-20', 'valuation_as_of': '2026-11-20',
                          'freshness': {'status': 'fresh'}}
    return data


def form1(report, *, capital=24070520, treasury=0, opening_capital=24070520, opening_treasury=0, extra=()):
    base = dict(unit='UZS_thousand', issuer_id=report['issuer']['id'], standard='NSBU', scope='separate',
                currency='UZS', kind='stock', quality='valid', source_version='filing-q3', source_url=SOURCE)
    rows = [dict(base, metric_id='total_assets', value='136766523', period_end=END, period_start=END, role='PRIMARY'),
            dict(base, metric_id='total_equity', value='94790492', period_end=END, period_start=END, role='PRIMARY'),
            dict(base, metric_id='share_capital', value=str(capital), period_end=END, period_start=END, role='PRIMARY'),
            dict(base, metric_id='treasury_shares', value=str(treasury), period_end=END, period_start=END, role='PRIMARY')]
    if opening_capital is not None:
        rows += [dict(base, metric_id='share_capital', value=str(opening_capital), period_end=OPENING,
                      period_start=OPENING, role='COMPARATIVE'),
                 dict(base, metric_id='treasury_shares', value=str(opening_treasury), period_end=OPENING,
                      period_start=OPENING, role='COMPARATIVE')]
    return rows + list(extra)


def inject(monkeypatch, rows):
    from financial_columns import observations
    monkeypatch.setattr(source_store, 'read', lambda *a, **kw: [{}])
    monkeypatch.setattr(observations, 'nsbu', lambda _: deepcopy(rows))


def annual_filing(report, capital=24070520, treasury=0):
    """Form 1 of the annual filing that supplied the year-end count."""
    return [dict(metric_id=k, value=str(v), unit='UZS_thousand', issuer_id=report['issuer']['id'], standard='NSBU',
                 scope='separate', period_end=OPENING, period_start=OPENING, role='PRIMARY', quality='valid',
                 source_version='filing-2025', source_url=SOURCE) for k, v in [('share_capital', capital), ('treasury_shares', treasury)]]


def with_annual(monkeypatch, report, rows, **annual):
    load = subject._load
    monkeypatch.setattr(subject, '_load', lambda r: annual_filing(report, **annual) if r['financial_as_of'] == OPENING else load(r))
    inject(monkeypatch, rows)


def year_end_filings(report, capitals):
    """Form 1 of each annual filing, by year-end date: {date: (capital, treasury)}."""
    def load(r):
        day = r['financial_as_of']
        if day not in capitals:
            return []
        capital, treasury = capitals[day]
        return [dict(metric_id=k, value=str(v), unit='UZS_thousand', issuer_id=report['issuer']['id'], standard='NSBU',
                     scope='separate', period_end=day, period_start=day, role='PRIMARY', quality='valid',
                     source_version='filing-' + day, source_url=SOURCE)
                for k, v in [('share_capital', capital), ('treasury_shares', treasury)]]
    return load


def metrics(report):
    return {r['metric_code']: r for r in service.public_report(report)['ratios']}


def closing_count(day=END, **terms):
    return {'issuer_id': '78', 'ticker': 'ABKZ', 'isin': 'UZ7047650005', 'scope': 'separate', 'unit': 'shares',
            'period_start': day[:4] + '-01-01', 'period_end': day, 'source_standard': 'NSBU',
            'source_url': 'https://openinfo.uz/media/int_report/form5.xlsx', 'ordinary_shares': '5905427',
            'ordinary_only_at_end': True, 'source_version': 7, 'verification_status': 'verified',
            'source_lines': {'ordinary_shares': 'Form 5, lines 150–152: shares outstanding by class'}, **terms}


def test_constant_capital_all_year_turns_the_closing_count_into_the_weighted_average(report, monkeypatch):
    monkeypatch.setattr(share_disclosures, 'read', lambda org, ticker, day, scope, **kw: closing_count() if day == END else None)
    inject(monkeypatch, form1(report))
    out = metrics(report)
    assert out['book_value_per_share']['value'] == pytest.approx(94790492 * 1000 / 5905427)
    eps = out['eps_basic']
    assert eps['value'] == pytest.approx(6317281 * 1000 / 5905427)
    assert eps['denominator_value'] == 5905427 and eps['period_start'] == '2026-01-01'
    weighted = next(c for c in eps['components'] if c.get('metric_id') == 'weighted_average_shares')
    assert weighted['derivation']['year_constant'] is True
    assert 'eps_closing_estimate' not in out


@pytest.mark.parametrize('capital,opening', [
    ('24070519.99', 24070520),      # KVTS Q3 2026 line 410: 165 410 408.99 / 165 410 409
    ('24070520', '24070520.5'),     # MXUS Q3 2025 line 410: 3 148 983 / 3 148 983.5
])
def test_sub_thousand_rounding_is_not_a_capital_change(report, monkeypatch, capital, opening):
    monkeypatch.setattr(share_disclosures, 'read', lambda org, ticker, day, scope, **kw: closing_count() if day == END else None)
    inject(monkeypatch, form1(report, capital=capital, opening_capital=opening))
    assert metrics(report)['eps_basic']['value'] == pytest.approx(6317281 * 1000 / 5905427)


@pytest.mark.parametrize('change', [
    {'opening_capital': 24070519},                  # one thousand UZS is a real change
    {'opening_capital': 12035260},                  # shares issued during the year
    {'opening_treasury': 100},                      # own shares held at the start
    {'opening_capital': None},                      # opening column not filed
])
def test_a_year_without_proven_constant_capital_keeps_eps_blank(report, monkeypatch, change):
    monkeypatch.setattr(share_disclosures, 'read', lambda org, ticker, day, scope, **kw: closing_count() if day == END else None)
    inject(monkeypatch, form1(report, **change))
    out = metrics(report)
    assert out['book_value_per_share']['value'] == pytest.approx(94790492 * 1000 / 5905427)
    assert out['eps_basic']['value'] is None
    assert 'weighted_average_shares' in out['eps_basic']['missing_inputs']


def test_a_recorded_split_in_the_year_blocks_the_constant_count(report, monkeypatch):
    split = corporate_actions.ShareAction('2026-05-19', 2.0, 'split', 'https://openinfo.uz/fact')
    monkeypatch.setattr(corporate_actions, 'actions_for', lambda ticker: (split,))
    monkeypatch.setattr(share_disclosures, 'read', lambda org, ticker, day, scope, **kw: closing_count() if day == END else None)
    inject(monkeypatch, form1(report))
    assert metrics(report)['eps_basic']['value'] is None


def test_last_year_end_count_carries_to_the_quarter_when_capital_is_unchanged(report, monkeypatch):
    monkeypatch.setattr(share_disclosures, 'prior_dates', lambda *a, **kw: {OPENING})
    monkeypatch.setattr(share_disclosures, 'read',
                        lambda org, ticker, day, scope, **kw: closing_count(OPENING) if day == OPENING else None)
    with_annual(monkeypatch, report, form1(report))
    out = metrics(report)
    book = out['book_value_per_share']
    assert book['value'] == pytest.approx(94790492 * 1000 / 5905427)
    assert book['share_disclosure_url'] == 'https://openinfo.uz/media/int_report/form5.xlsx'
    assert out['price_to_book']['value'] == pytest.approx(8000 / (94790492 * 1000 / 5905427))
    assert out['eps_basic']['value'] == pytest.approx(6317281 * 1000 / 5905427)


@pytest.mark.parametrize('change,annual', [
    ({'capital': 48141040, 'opening_capital': 48141040}, {}),       # this filing disagrees with the annual one
    ({'capital': 48141040}, {}),                                    # capital raised during the year
    ({'treasury': 5}, {}),                                          # own shares bought back
    ({}, {'capital': 12035260}),                                    # the count belongs to other capital
    ({}, {'treasury': 7}),
])
def test_an_earlier_count_never_crosses_a_capital_change(report, monkeypatch, change, annual):
    monkeypatch.setattr(share_disclosures, 'prior_dates', lambda *a, **kw: {OPENING})
    monkeypatch.setattr(share_disclosures, 'read',
                        lambda org, ticker, day, scope, **kw: closing_count(OPENING) if day == OPENING else None)
    with_annual(monkeypatch, report, form1(report, **change), **annual)
    out = metrics(report)
    assert out['book_value_per_share']['value'] is None
    assert 'ordinary_shares' in out['book_value_per_share']['missing_inputs']
    assert out['eps_basic']['value'] is None


def test_a_same_year_count_needs_its_own_filing_to_show_the_same_capital(report, monkeypatch):
    june = '2026-06-30'
    monkeypatch.setattr(share_disclosures, 'prior_dates', lambda *a, **kw: {june})
    monkeypatch.setattr(share_disclosures, 'read',
                        lambda org, ticker, day, scope, **kw: closing_count(june) if day == june else None)
    q2 = [dict(metric_id=k, value=v, unit='UZS_thousand', issuer_id='78', standard='NSBU', scope='separate',
               period_end=june, period_start=june, role='PRIMARY', quality='valid', source_version='filing-q2',
               source_url=SOURCE) for k, v in [('share_capital', '12035260'), ('treasury_shares', '0')]]
    monkeypatch.setattr(subject, '_load', lambda r: deepcopy(q2) if r['financial_as_of'] == june else subject_rows)
    subject_rows = form1(report)
    inject(monkeypatch, subject_rows)
    out = metrics(report)
    assert out['book_value_per_share']['value'] is None


def test_capital_alone_never_supplies_a_share_count(report, monkeypatch):
    inject(monkeypatch, form1(report))
    out = metrics(report)
    assert out['book_value_per_share']['value'] is None
    assert out['eps_basic']['value'] is None


def test_annual_pace_pe_scales_nine_months_and_is_marked_approximate(report, monkeypatch):
    monkeypatch.setattr(share_disclosures, 'read', lambda org, ticker, day, scope, **kw: closing_count() if day == END else None)
    inject(monkeypatch, form1(report))
    out = metrics(report)
    eps = 6317281 * 1000 / 5905427
    pace = out['pe_annualized']
    assert pace['value'] == pytest.approx(8000 / (eps * 12 / 9))
    assert pace['calculation_status'] == 'approximate' and pace['annualization_factor'] == '12/9'
    assert out['forward_pe_fy1']['value'] is None
    assert out['forward_pe_fy1']['reason_code'] == 'NO_VERIFIABLE_FORECAST'
    from catalogue import switches
    monkeypatch.setattr(switches, 'unified', lambda: True)
    assert 'pe_annualized' not in metrics(report)  # gone with the unified calculation


def test_annual_pace_pe_is_not_applicable_for_a_loss(report, monkeypatch):
    report['verified_facts'][2]['value'] = -6317281
    monkeypatch.setattr(share_disclosures, 'read', lambda org, ticker, day, scope, **kw: closing_count() if day == END else None)
    inject(monkeypatch, form1(report))
    pace = metrics(report)['pe_annualized']
    assert pace['value'] is None and pace['calculation_status'] == 'not_applicable'
    assert pace['reason_code'] == 'NON_POSITIVE_EARNINGS'


def forecast(**terms):
    return eps_forecasts.validate({
        'issuer_id': '78', 'ticker': 'ABKZ', 'isin': 'UZ7047650005', 'horizon': 'FY1', 'horizon_end': '2026-12-31',
        'published_at': '2026-10-01', 'source_url': 'https://openinfo.uz/forecast.pdf', 'source_type': 'issuer',
        'eps': '1500', 'source_lines': {'eps': 'Business plan 2026, p. 4.'}, **terms})


@pytest.mark.parametrize('terms,value,status', [
    ({}, 8.0, 'verified'),                                              # TZ example: 12 000 / 1 500
    ({'eps': '-10'}, None, 'not_applicable'),
    ({'published_at': '2026-11-25', 'horizon_end': '2026-12-31'}, None, 'missing_or_invalid_components'),
    ({'published_at': '2025-10-01', 'horizon_end': '2025-12-31'}, None, 'missing_or_invalid_components'),
])
def test_forward_pe_uses_only_a_dated_forecast_in_force_on_the_valuation_date(report, monkeypatch, terms, value, status):
    report['instrument']['last_price'] = 12000
    monkeypatch.setattr(eps_forecasts, '_reviewed', lambda *a: (forecast(**terms),))
    inject(monkeypatch, form1(report))
    fy1 = metrics(report)['forward_pe_fy1']
    assert fy1['value'] == (pytest.approx(value) if value else None)
    assert fy1['calculation_status'] == status


FORECAST = {'issuer_id': '78', 'ticker': 'ABKZ', 'isin': 'UZ7047650005', 'horizon': 'FY1',
            'horizon_end': '2026-12-31', 'published_at': '2026-10-01', 'source_url': 'https://openinfo.uz/forecast.pdf',
            'source_type': 'issuer', 'source_lines': {'eps': 'Business plan 2026, p. 4.'}}


@pytest.mark.parametrize('terms', [
    {'eps': '1500', 'source_type': 'analyst'},                        # no methodology
    {'eps': '1500', 'currency': 'USD'},
    {'eps': '1500', 'horizon_end': '2026-09-01'},                     # ends before publication
    {'eps': '1500', 'source_url': 'http://openinfo.uz/forecast.pdf'},
    {'net_profit_thousand': '100', 'weighted_average_shares': '0'},
    {'eps': '1500', 'net_profit_thousand': '100', 'weighted_average_shares': '10'},
])
def test_unverifiable_forecasts_are_rejected(terms):
    with pytest.raises(ValueError):
        eps_forecasts.validate({**FORECAST, **terms})


def test_forecast_profit_becomes_ordinary_eps_on_forecast_shares():
    entry = eps_forecasts.validate({**FORECAST, 'horizon': 'NTM', 'horizon_end': '2027-10-01',
                                    'source_type': 'analyst', 'methodology': 'Volumes × prices, stated in the note',
                                    'net_profit_thousand': '300000', 'preferred_profit_thousand': '0',
                                    'weighted_average_shares': '1500000'})
    assert float(entry['eps_uzs']) == 200.0


def test_negative_book_value_is_not_interpreted_as_pbv(report, monkeypatch):
    report['verified_facts'][1]['value'] = -644511
    monkeypatch.setattr(share_disclosures, 'read', lambda org, ticker, day, scope, **kw: closing_count() if day == END else None)
    rows = form1(report)
    rows[1]['value'] = '-644511'
    inject(monkeypatch, rows)
    pbv = metrics(report)['price_to_book']
    assert pbv['value'] is None and pbv['calculation_status'] == 'not_applicable'
    assert pbv['reason_code'] == 'NON_POSITIVE_EQUITY' and pbv['missing_inputs'] == []


@pytest.mark.parametrize('annuals,carried', [
    ({'2024-12-31': (24070520, 0), '2025-12-31': (24070520, 0)}, True),
    ({'2024-12-31': (24070520, 0), '2025-12-31': (36105780, 0)}, False),    # issue in 2025, reversed nowhere
    ({'2024-12-31': (24070520, 0), '2025-12-31': (24070520, 12)}, False),   # own shares at the 2025 year end
    ({'2024-12-31': (24070520, 0)}, False),                                 # 2025 annual filing not available
])
def test_an_older_count_crosses_year_ends_only_with_every_annual_filing(report, monkeypatch, annuals, carried):
    # UZAS: the reviewed count is dated 2024-12-31.
    monkeypatch.setattr(share_disclosures, 'prior_dates', lambda *a, **kw: {'2024-12-31'})
    monkeypatch.setattr(share_disclosures, 'read', lambda org, ticker, day, scope, **kw:
                        closing_count('2024-12-31', source_standard='MSFO') if day == '2024-12-31' else None)
    rows = form1(report)
    load = year_end_filings(report, annuals)
    monkeypatch.setattr(subject, '_load', lambda r: load(r) if r['financial_as_of'] != END else deepcopy(rows))
    inject(monkeypatch, rows)
    out = metrics(report)
    expected = 94790492 * 1000 / 5905427
    assert out['book_value_per_share']['value'] == (pytest.approx(expected) if carried else None)
    assert out['eps_basic']['value'] == (pytest.approx(6317281 * 1000 / 5905427) if carried else None)


@pytest.mark.parametrize('june_count,carried', [('5905427', True), ('11810854', False)])
def test_an_untied_newer_count_lets_an_older_one_carry_only_when_they_agree(report, monkeypatch, june_count, carried):
    # KVTS: the June count has no Q2 filing to tie it to capital; the year-end count does.
    june = '2026-06-30'
    monkeypatch.setattr(share_disclosures, 'prior_dates', lambda *a, **kw: {june, OPENING})
    monkeypatch.setattr(share_disclosures, 'read', lambda org, ticker, day, scope, **kw:
                        closing_count(june, ordinary_shares=june_count) if day == june
                        else closing_count(OPENING, source_standard='MSFO') if day == OPENING else None)
    rows = form1(report)
    load = year_end_filings(report, {OPENING: (24070520, 0)})
    monkeypatch.setattr(subject, '_load', lambda r: load(r) if r['financial_as_of'] != END else deepcopy(rows))
    inject(monkeypatch, rows)
    out = metrics(report)
    assert out['book_value_per_share']['value'] == (pytest.approx(94790492 * 1000 / 5905427) if carried else None)


def annual_report(report):
    report.update(period='2025', financial_as_of=OPENING)
    for fact in report['verified_facts']:
        fact['period'] = '2025'
    return report


def annual_form1(report, capital=24070520, opening_capital=24070520):
    rows = []
    for row in form1(report, capital=capital, opening_capital=None):
        rows.append({**row, 'period_end': OPENING, 'period_start': OPENING, 'source_version': 'filing-2025'})
    base = {**rows[2], 'role': 'COMPARATIVE', 'period_end': '2024-12-31', 'period_start': '2024-12-31'}
    return rows + [{**base, 'metric_id': 'share_capital', 'value': str(opening_capital)},
                   {**base, 'metric_id': 'treasury_shares', 'value': '0'}]


@pytest.mark.parametrize('q3_capital,later,carried', [
    (24070520, True, True),       # URTS: the only count is in the September 2026 charter review
    (36105780, True, False),      # capital changed after the year end
    (24070520, False, False),     # a past-date view never uses a later document
])
def test_a_later_count_applies_to_the_annual_report_only_across_unchanged_capital(report, monkeypatch, q3_capital, later, carried):
    annual_report(report)
    monkeypatch.setattr(share_disclosures, 'prior_dates', lambda org, ticker, end, scope: {END} if END < end else set())
    monkeypatch.setattr(share_disclosures, 'read', lambda org, ticker, day, scope, **kw: closing_count() if day == END else None)
    rows = annual_form1(report)
    q3 = [r for r in form1(report, capital=q3_capital) if r['role'] == 'PRIMARY']
    monkeypatch.setattr(subject, '_load', lambda r: deepcopy(q3) if r['financial_as_of'] == END else deepcopy(rows))
    inject(monkeypatch, rows)
    basis = subject.carried_basis(report, subject._load(report), None, later=later)
    assert (basis is not None) == carried
    if carried:
        assert basis['period_end'] == OPENING and basis['weighted_average_shares'] == '5905427'
        assert basis['derivation']['count_date'] == END
        out = metrics(report)
        assert out['eps_basic']['value'] == pytest.approx(6317281 * 1000 / 5905427)
