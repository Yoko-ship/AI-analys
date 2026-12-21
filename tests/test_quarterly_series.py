"""Cumulative NSBU quarters must leave the API as three-month columns.

NSBU quarterly form 2 is a running total from 1 January — a Q2 revenue is six
months of revenue — and no issuer on this market files a fourth quarterly: the
annual report IS the Q4 disclosure. `derive_quarterly_series` is the arithmetic
that turns the filings into the standard discrete-quarter presentation, and
these are its rules: difference the flows, pass the balance snapshots through,
form Q4 from the annual, and yield a dash rather than a running total wherever
the predecessor filing is missing.
"""
from __future__ import annotations

import asyncio

import pytest

import catalogue.snapshots as catalogue_snapshots

import server.company.financials as subject_server_company_financials

import server.company.financials as subject_server_company_financials

import api


def _cum(**periods: dict) -> dict:
    return dict(periods)


class TestFlowsAreDifferenced:
    def test_q1_is_the_filing_itself(self):
        periods, series = subject_server_company_financials.derive_quarterly_series(
            {"2024Q1": {"revenue": 100.0, "net_income": 10.0}}, {})

        assert periods == ["2024Q1"]
        assert series["net_revenue"]["2024Q1"] == 100.0
        assert series["net_profit"]["2024Q1"] == 10.0

    def test_later_quarters_are_the_difference_of_running_totals(self):
        periods, series = subject_server_company_financials.derive_quarterly_series(
            {"2024Q1": {"revenue": 100.0},
             "2024Q2": {"revenue": 250.0},
             "2024Q3": {"revenue": 300.0}}, {})

        assert series["net_revenue"] == {"2024Q1": 100.0, "2024Q2": 150.0, "2024Q3": 50.0}

    def test_filed_period_expenses_are_differenced_like_other_income_statement_flows(self):
        periods, series = subject_server_company_financials.derive_quarterly_series(
            {"2026Q1": {"revenue": 100.0, "operating_expenses": 74.424438},
             "2026Q2": {"revenue": 250.0, "operating_expenses": 151.604589}}, {})

        assert periods == ["2026Q2", "2026Q1"]
        assert series["operating_expenses"] == {
            "2026Q1": 74.424438,
            "2026Q2": 77.180151,
        }

    def test_a_missing_predecessor_yields_no_figure_not_a_running_total(self):
        """A six-month sum in a column of quarters is the «full year beside a
        quarter» defect — absence is the honest answer."""
        periods, series = subject_server_company_financials.derive_quarterly_series(
            {"2024Q2": {"revenue": 250.0}}, {})

        assert "2024Q2" not in series.get("net_revenue", {})

    def test_a_loss_quarter_goes_negative_and_stays(self):
        """Cumulative PROFIT legitimately falls when a quarter loses money —
        only the revenue witness polices the chain, never the profit lines."""
        periods, series = subject_server_company_financials.derive_quarterly_series(
            {"2024Q1": {"revenue": 100.0, "net_income": 40.0},
             "2024Q2": {"revenue": 250.0, "net_income": 25.0}}, {})

        assert series["net_profit"]["2024Q2"] == -15.0


class TestQ4ComesFromTheAnnual:
    def test_q4_is_the_annual_less_the_nine_month_filing(self):
        periods, series = subject_server_company_financials.derive_quarterly_series(
            {"2024Q3": {"revenue": 300.0, "cash": 40.0}},
            {"2024": {"revenue": 420.0, "cash": 55.0}})

        assert series["net_revenue"]["2024Q4"] == 120.0
        # The year-end snapshot doubles as Q4's, untouched.
        assert series["cash"]["2024Q4"] == 55.0

    def test_no_q4_without_the_nine_month_filing_to_subtract(self):
        periods, series = subject_server_company_financials.derive_quarterly_series(
            {"2024Q1": {"revenue": 100.0, "cash": 20.0}},
            {"2024": {"revenue": 420.0, "cash": 55.0}})

        assert "2024Q4" not in series.get("net_revenue", {})
        # ... but the balance snapshot needs no subtraction and still lands.
        assert series["cash"]["2024Q4"] == 55.0

    def test_an_annual_only_year_synthesises_no_quarters(self):
        """An issuer that files no quarterlies must not grow a lone Q4 column —
        that would dress the annual view up as a quarterly one."""
        periods, series = subject_server_company_financials.derive_quarterly_series(
            {"2023Q1": {"revenue": 10.0}},
            {"2024": {"revenue": 420.0}})

        assert all(not p.startswith("2024") for p in periods)


class TestStocksPassThrough:
    def test_balance_lines_are_snapshots_not_differences(self):
        periods, series = subject_server_company_financials.derive_quarterly_series(
            {"2024Q1": {"cash": 20.0, "total_liabilities": 200.0},
             "2024Q2": {"cash": 30.0, "total_liabilities": 180.0}}, {})

        assert series["cash"] == {"2024Q1": 20.0, "2024Q2": 30.0}
        assert series["total_liabilities"] == {"2024Q1": 200.0, "2024Q2": 180.0}

    def test_assets_and_equity_pass_through_and_q4_takes_the_annuals(self):
        """The quarterly Баланс shows the annual view's three lines — Активы,
        Обязательства, Капитал — so the balance totals ride the same snapshot
        rule as cash, year-end doubling as Q4's."""
        periods, series = subject_server_company_financials.derive_quarterly_series(
            {"2024Q3": {"revenue": 300.0, "total_assets": 1000.0, "total_equity": 400.0}},
            {"2024": {"revenue": 420.0, "total_assets": 1100.0, "total_equity": 450.0}})

        assert series["total_assets"] == {"2024Q3": 1000.0, "2024Q4": 1100.0}
        assert series["total_equity"] == {"2024Q3": 400.0, "2024Q4": 450.0}


class TestBalanceByIdentity:
    """assets = liabilities + equity on every published balance, so a period
    that states two of them states the third — the dash was a presentation
    gap, not a missing fact."""

    def _series(self, equity_values=None, with_equity=True):
        s = {"total_assets": {"unit": "UZS", "money": True,
                              "values": {"2015": 1000.0, "2016": 1200.0}},
             "total_liabilities": {"unit": "UZS", "money": True,
                                   "values": {"2015": 600.0, "2016": 700.0}}}
        if with_equity:
            s["total_equity"] = {"unit": "UZS", "money": True,
                                 "values": dict(equity_values or {})}
        return s

    def test_a_missing_period_is_closed_by_the_identity(self):
        s = self._series(equity_values={"2016": 480.0})
        subject_server_company_financials._close_balance_by_identity(s)
        assert s["total_equity"]["values"]["2015"] == 400.0
        # ... and a figure the source carries always wins over the derivation.
        assert s["total_equity"]["values"]["2016"] == 480.0

    def test_an_absent_series_is_created_and_marked_derived(self):
        s = self._series(with_equity=False)
        subject_server_company_financials._close_balance_by_identity(s)
        assert s["total_equity"]["derived"] is True
        assert s["total_equity"]["values"] == {"2015": 400.0, "2016": 500.0}

    def test_missing_liabilities_are_assets_less_equity(self):
        """The register gives banks' and insurers' earlier years «Итого
        активов» and «Итого капитала» only (GRBK 2016: 604 333 488 and
        86 734 309 thousand); «Итого обязательств» is the rest."""
        s = {"total_assets": {"unit": "UZS", "money": True, "values": {"2016": 604_333_488.0, "2017": 716_667_680.0}},
             "total_equity": {"unit": "UZS", "money": True, "values": {"2016": 86_734_309.0, "2017": 168_087_177.0}},
             "total_liabilities": {"unit": "UZS", "money": True, "filed": True, "values": {"2017": 548_580_000.0}}}
        subject_server_company_financials._close_balance_by_identity(s)
        assert s["total_liabilities"]["values"]["2016"] == 517_599_179.0
        # A filed figure wins, even one the identity would contradict.
        assert s["total_liabilities"]["values"]["2017"] == 548_580_000.0

    def test_the_asset_total_is_never_derived(self):
        """Total assets are what each side is checked against; derived, a
        wrong liabilities line (ALSM 2015 registered section III alone) would
        make a balance that always adds up."""
        s = {"total_liabilities": {"unit": "UZS", "money": True, "values": {"2015": 1_582_186.2}},
             "total_equity": {"unit": "UZS", "money": True, "values": {"2015": 17_380_099.9}}}
        subject_server_company_financials._close_balance_by_identity(s)
        assert "total_assets" not in s

    def test_one_side_missing_derives_nothing(self):
        s = {"total_assets": {"unit": "UZS", "money": True, "values": {"2015": 1000.0}}}
        subject_server_company_financials._close_balance_by_identity(s)
        assert "total_equity" not in s


@pytest.mark.parametrize(('quarter', 'reader', 'current', 'original'), [
    (0, 'get_financials_series', '2025', '2020'),
    (3, 'get_financials_series_quarterly', '2025Q3', '2020Q3'),
])
def test_uzngp_history_excludes_cache_fields_from_another_period(tmp_path, monkeypatch, quarter, reader, current, original):
    from catalogue import financial_store

    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'uzng.db'))
    # Openinfo annual 3748 has profit of 3,424,982,201 thousand UZS.
    # The FY2025 cache for both issuer tickers carries that number with an explicit FY2020 stamp.
    profit = 3424982201
    financial_store.upsert_financials_cache('UZNGP', 'NSBU', 2020, quarter, {'revenue': 11417991844, 'net_income': profit})
    financial_store.upsert_financials_cache('UZNGP', 'NSBU', 2025, quarter, {
        'revenue': 11417991844, 'net_income': profit, 'total_liabilities': 18352649906, 'cash': 0,
        'field_periods': {'revenue': original, 'net_income': original, 'total_liabilities': original, 'cash': current}})
    history = getattr(catalogue_snapshots, reader)('UZNGP')
    assert history[original]['net_income'] == profit
    assert history[current]['cash'] == 0
    assert not {'net_income', 'revenue', 'total_liabilities'}.intersection(history[current])


class TestBalancePeriodFallback:
    def test_a_row_without_the_columns_reads_its_filed_balance_block(self):
        """Rows the reconcile pushed before the total_assets/total_equity
        columns existed carry the same figures in balance_period; the series
        reader serves them rather than a dash on the newest quarters."""
        import reports_catalog as rc
        import catalogue.snapshots as catalogue_snapshots

        row = {"revenue": 100.0, "gross_profit": None, "cash": 5.0,
               "total_liabilities": 600.0, "net_income": 10.0,
               "operating_income": None, "total_assets": None, "total_equity": None,
               "balance_period": '{"assets_end": 1000.0, "assets_start": 900.0, '
                                 '"equity_end": 400.0, "equity_start": 380.0}'}
        fields = catalogue_snapshots._fin_row_fields(row)
        assert fields["total_assets"] == 1000.0
        assert fields["total_equity"] == 400.0

    @pytest.mark.parametrize('opening_assets,opening_equity,expected', [
        (8168369, 4568663, 8168369),
        (8168369, 4500000, 0),
        (8168000, 4568663, 0),
    ])
    def test_orgs_2025_assets_require_an_independent_opening_balance(
            self, tmp_path, monkeypatch, opening_assets, opening_equity, expected):
        from catalogue import financial_store

        # Openinfo annual filing 6166 omits line 400 but discloses lines 480
        # and 770. The opening column in Q3 filing 19145 confirms both.
        monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'orgs.db'))
        financial_store.upsert_financials_cache('ORGS', 'NSBU', 2025, 0, {
            'total_assets': 0, 'total_equity': 4568663, 'total_liabilities': 3599706})
        financial_store.upsert_financials_cache('ORGS', 'NSBU', 2026, 3, {
            'total_assets': 6091071, 'balance': {
                'assets_start': opening_assets, 'equity_start': opening_equity}})
        year = catalogue_snapshots.get_financials_series('ORGS')['2025']
        assert year['total_assets'] == expected
        assert year['total_equity'] == 4568663

    @pytest.mark.parametrize('case', ['quarter', 'next_annual', 'equity_differs', 'openings_disagree', 'balanced'])
    def test_biok_2024_assets_copied_from_2023_give_way_to_the_next_opening(self, tmp_path, monkeypatch, case):
        """Openinfo annual 5494 states BIOK's 2024 assets at 2023's 94 799 303
        thousand beside 480 + 770 = 111 178 602 + 26 207 266 = 137 385 868.
        The opening column of 2025's filings — Q1 16816, Q3 17697, the annual
        5983 — prints 137 385 868 with the same equity. A year that balances
        is never touched, and a year the openings do not settle stays as filed
        (the Финансы table then withholds it)."""
        from catalogue import financial_store

        monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'biok.db'))
        filed_assets = 137385868 if case == 'balanced' else 94799303
        financial_store.upsert_financials_cache('BIOK', 'NSBU', 2024, 0, {
            'total_assets': filed_assets, 'total_equity': 111178602, 'total_liabilities': 26207266,
            'balance': {'assets_end': filed_assets, 'equity_end': 111178602}})
        opening = {'assets_start': 137385868, 'equity_start': 111178602}
        quarter = 0 if case == 'next_annual' else 1
        if case == 'equity_differs':
            opening = {'assets_start': 137385868, 'equity_start': 111178000}
        if case == 'balanced':
            opening = {'assets_start': 137000000, 'equity_start': 111178602}
        financial_store.upsert_financials_cache('BIOK', 'NSBU', 2025, quarter, {
            'total_assets': 128528451, 'balance': opening})
        if case == 'openings_disagree':
            financial_store.upsert_financials_cache('BIOK', 'NSBU', 2025, 3, {
                'total_assets': 134639045, 'balance': {'assets_start': 137385900, 'equity_start': 111178602}})
        year = catalogue_snapshots.get_financials_series('BIOK')['2024']
        if case in {'quarter', 'next_annual'}:
            assert year['total_assets'] == 137385868
            assert year['assets_confirmed_by'] == {'filed': 94799303, 'periods': [f'2025Q{quarter or 4}']}
        else:
            assert year['total_assets'] == filed_assets
            assert 'assets_confirmed_by' not in year

    def test_the_columns_win_over_the_balance_block(self):
        import reports_catalog as rc
        import catalogue.snapshots as catalogue_snapshots

        row = {"revenue": None, "gross_profit": None, "cash": None,
               "total_liabilities": None, "net_income": None,
               "operating_income": None, "total_assets": 1234.0, "total_equity": None,
               "balance_period": '{"assets_end": 1000.0, "equity_end": 400.0}'}
        fields = catalogue_snapshots._fin_row_fields(row)
        assert fields["total_assets"] == 1234.0
        assert fields["total_equity"] == 400.0


class TestTheWitnessLine:
    """Cumulative revenue cannot decrease; a filing that breaks the year's
    chain misstates its period and its INCOME lines must not be differenced."""

    def test_tnbn_2023_q1_larger_than_the_half_year_is_dropped_not_subtracted(self):
        """The live defect: 932 B «Q1» against a 585 B half-year printed a
        revenue of −347 B. The odd point out loses its flows; its balance
        snapshot stays."""
        periods, series = subject_server_company_financials.derive_quarterly_series(
            {"2023Q1": {"revenue": 932.0, "net_income": 21.0, "cash": 50.0},
             "2023Q2": {"revenue": 585.0, "net_income": 28.0},
             "2023Q3": {"revenue": 894.0, "net_income": 33.0}},
            {"2023": {"revenue": 1256.0}})

        assert "2023Q1" not in series["net_revenue"]
        assert "2023Q1" not in series["net_profit"]
        assert series["cash"]["2023Q1"] == 50.0
        # Q2 has no trusted predecessor left — a dash, never the running total.
        assert "2023Q2" not in series["net_revenue"]
        assert series["net_revenue"]["2023Q3"] == 894.0 - 585.0
        assert series["net_revenue"]["2023Q4"] == 1256.0 - 894.0

    def test_an_empty_annual_never_becomes_a_negative_q4(self):
        """SQBN 2024: a zero annual against a 8 018 B nine-month would have
        printed Q4 revenue of −8 T. The rejected annual contributes nothing —
        not even its (equally empty) balance."""
        periods, series = subject_server_company_financials.derive_quarterly_series(
            {"2024Q1": {"revenue": 2551.0}, "2024Q2": {"revenue": 5196.0},
             "2024Q3": {"revenue": 8018.0, "cash": 100.0}},
            {"2024": {"revenue": 0.0, "cash": 0.0}})

        assert "2024Q4" not in periods
        assert series["net_revenue"]["2024Q3"] == 8018.0 - 5196.0

    def test_a_consistent_chain_is_left_alone(self):
        periods, series = subject_server_company_financials.derive_quarterly_series(
            {"2024Q1": {"revenue": 100.0}, "2024Q2": {"revenue": 100.0},
             "2024Q3": {"revenue": 300.0}},
            {"2024": {"revenue": 420.0}})

        assert series["net_revenue"] == {"2024Q1": 100.0, "2024Q2": 0.0,
                                         "2024Q3": 200.0, "2024Q4": 120.0}

    def test_on_a_tie_the_later_filing_is_believed(self):
        """KSCM 2024: Q1 36.5 against Q2 27.3 with Q3 91.5 — either of the
        first two chains with Q3. The later filing wins the tie."""
        periods, series = subject_server_company_financials.derive_quarterly_series(
            {"2024Q1": {"revenue": 36.5}, "2024Q2": {"revenue": 27.3},
             "2024Q3": {"revenue": 91.5}}, {})

        assert "2024Q1" not in series["net_revenue"]
        assert series["net_revenue"]["2024Q3"] == 91.5 - 27.3


class TestHygiene:
    def test_an_all_zero_row_is_an_empty_filing_and_is_dropped(self):
        periods, series = subject_server_company_financials.derive_quarterly_series(
            {"2024Q1": {"revenue": 0.0, "net_income": 0.0, "cash": 0.0}}, {})

        assert periods == []

    def test_periods_come_newest_first(self):
        periods, _ = subject_server_company_financials.derive_quarterly_series(
            {"2023Q3": {"revenue": 3.0, "cash": 5.0}, "2024Q1": {"revenue": 2.0},
             "2023Q1": {"revenue": 1.0}}, {})

        assert periods == ["2024Q1", "2023Q3", "2023Q1"]

    def test_a_quarter_with_nothing_derivable_gets_no_column(self):
        """A lone cumulative Q3 (no Q2 to subtract, no balance snapshot) has no
        figure to show — a column of dashes would be noise."""
        periods, _ = subject_server_company_financials.derive_quarterly_series({"2023Q3": {"revenue": 1.0}}, {})

        assert periods == []


thousand = 1000


def _quarterly(monkeypatch, tmp_path, ticker, name, rows, form=None):
    """The company page's quarterly answer from catalogue rows (thousands),
    with a bank form of tests/fixtures/bank_forms_line_31.json recorded."""
    import asyncio
    from catalogue import financial_store
    from catalogue.storage import get_catalog_conn

    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / f'{ticker}.db'))
    c = get_catalog_conn()
    with c:
        c.execute("INSERT INTO catalog_companies(ticker,company_name,org_id) VALUES (?,?,?)", (ticker, name, ticker))
    c.close()
    for (year, quarter), fields in rows.items():
        financial_store.upsert_financials_cache(ticker, 'NSBU', year, quarter, fields)
    if form:
        from tests.test_financial_corrections import _file_bank_form
        _file_bank_form(form, ticker, company=False)
    return asyncio.run(subject_server_company_financials.financial_series(ticker, 'quarterly'))


def _notes(body, period):
    return [g for g in body['data_gaps'] if g['period'] == period]


class TestTheYearEndIsHeldToTheAnnualRules:
    """Q4's balance is the annual's year-end. The annual view withholds a
    year-end whose asset total is nought, one that repeats the year before
    to the thousand, and the asset lines of a side the next opening replaced;
    the quarterly view took the same year-end as filed and showed it."""

    def test_a_year_end_with_no_asset_total_shows_no_balance_in_q4(self, monkeypatch, tmp_path):
        # GRBK's 2024 annual (to_pdf25104): «14. Итого активов» 0, «25. Итого
        # обязательств» 0, «30. Итого собственного капитала» 546 908 188 — the
        # register copies those lines. Its quarters are illustrative.
        body = _quarterly(monkeypatch, tmp_path, 'GRBK', 'Garant Bank', {
            (2024, 3): {'revenue': 190_000_000, 'net_income': 9_000_000, 'total_assets': 1_850_000_000,
                        'total_equity': 520_000_000, 'total_liabilities': 1_330_000_000, 'cash': 300_000_000},
            (2024, 0): {'revenue': 258_410_269, 'net_income': 21_000_000, 'cash': 327_357_317}})
        series = body['series']
        assert '2024Q4' in body['periods']
        for field in ('total_assets', 'total_equity', 'total_liabilities', 'cash'):
            assert '2024Q4' not in (series.get(field) or {}).get('values', {}), field
            assert series[field]['values']['2024Q3'] > 0, field
        assert series['net_profit']['values']['2024Q4'] == (21_000_000 - 9_000_000) * thousand
        notes = _notes(body, '2024Q4')
        assert any(g['code'] == 'NO_ASSET_TOTAL' for g in notes)
        assert not any(g['code'] in ('FALSE_ZERO', 'MISSING_FINANCIAL_FIELDS')
                       and {'total_assets', 'total_equity', 'total_liabilities'} & set(g.get('fields') or ())
                       for g in notes)

    def test_a_year_end_with_no_balance_and_no_income_row_keeps_its_q4_column(self, monkeypatch, tmp_path):
        # GRBK's 2024 annual reaches the catalogue through the register alone
        # (assets 0, equity, liabilities 0) — no income line. Its Q4 stays a
        # column, as the year stays one in the annual view, so the income
        # the bank form gives that quarter still has a place; only the
        # balance is blank. Quarter figures: GRBK's 2024Q3 (Openinfo 1035).
        body = _quarterly(monkeypatch, tmp_path, 'GRBK', 'Garant Bank', {
            (2024, 3): {'revenue': 195_083_765, 'net_income': 1_477_605, 'total_assets': 2_141_048_311,
                        'total_equity': 286_689_853, 'total_liabilities': 1_854_358_458, 'cash': 160_884_379}})
        assert body['periods'][:2] == ['2024Q4', '2024Q3']
        for field in ('total_assets', 'total_equity', 'total_liabilities'):
            assert '2024Q4' not in (body['series'].get(field) or {}).get('values', {}), field
        assert any(g['code'] == 'NO_ASSET_TOTAL' for g in _notes(body, '2024Q4'))

    def test_a_year_end_repeating_the_year_before_is_withheld_in_q4(self, monkeypatch, tmp_path):
        # IPKY's 2021 annual (to_pdf18100) states its 2020 balance (to_pdf15587)
        # to the thousand beside a different profit. The quarters repeat
        # nothing: Q4 against Q3 is no copy, the year-end against 2020's is.
        balance = {'total_assets': 6_956_685_328, 'total_equity': 1_191_171_477,
                   'total_liabilities': 5_765_513_851}
        body = _quarterly(monkeypatch, tmp_path, 'IPKY', 'Ipoteka bank', {
            (2020, 0): {'revenue': 700_000_000, 'net_income': 251_187_495, **balance},
            (2021, 3): {'revenue': 600_000_000, 'net_income': 250_000_000, 'total_assets': 8_900_000_000,
                        'total_equity': 1_500_000_000, 'total_liabilities': 7_400_000_000},
            (2021, 0): {'revenue': 900_000_000, 'net_income': 366_265_428, **balance}})
        series = body['series']
        for field in ('total_assets', 'total_equity', 'total_liabilities'):
            assert '2021Q4' not in (series.get(field) or {}).get('values', {}), field
        assert series['net_profit']['values']['2021Q4'] == (366_265_428 - 250_000_000) * thousand
        note = next(g for g in _notes(body, '2021Q4') if g['code'] == 'BALANCE_REPEATED')
        assert note['source_period'] == '2020'
        assert note['fields'] == ['total_assets', 'total_equity', 'total_liabilities']

    def test_a_settled_year_end_names_its_source_and_drops_the_rejected_side_in_q4(self, monkeypatch, tmp_path):
        # BIOK's 2024 annual (5494) repeats 2023's assets, 94 799 303, and
        # 2023's cash; 2025's opening settles the year-end at 137 385 868.
        body = _quarterly(monkeypatch, tmp_path, 'BIOK', 'Biokimyo', {
            (2024, 3): {'revenue': 170_000_000, 'net_income': 22_000_000, 'total_assets': 130_000_000,
                        'total_equity': 105_000_000, 'total_liabilities': 25_000_000, 'cash': 15_000_000},
            (2024, 0): {'revenue': 238_093_340, 'net_income': 31_978_705, 'total_assets': 94_799_303,
                        'total_equity': 111_178_602, 'total_liabilities': 26_207_266, 'cash': 17_443_960,
                        'balance': {'assets_end': 94_799_303, 'equity_end': 111_178_602}},
            (2025, 1): {'total_assets': 138_999_125, 'total_equity': 114_650_987, 'total_liabilities': 24_348_138,
                        'balance': {'assets_start': 137_385_868, 'equity_start': 111_178_602}}})
        series = body['series']
        assert series['total_assets']['values']['2024Q4'] == 137_385_868 * thousand
        assert '2024Q4' not in series['cash']['values']
        notes = {g['code']: g for g in _notes(body, '2024Q4')}
        assert notes['ASSETS_FROM_NEXT_OPENING']['source_periods'] == ['2025Q1']
        assert notes['ASSETS_FROM_NEXT_OPENING']['filed_value'] == 94_799_303 * thousand
        assert notes['ASSET_SIDE_REJECTED']['fields'] == ['cash']

    def test_a_year_end_whose_asset_total_sits_a_row_high_takes_line_31_in_q4(self, monkeypatch, tmp_path):
        # TNBN's 2017 annual (to_pdf7696): 14 = 0, 25 + 30 = 31 = 1 564 800 772.
        # The register copies 14 and 30; the year-end is the form's line 31.
        body = _quarterly(monkeypatch, tmp_path, 'TNBN', 'Turonbank', {
            (2017, 3): {'revenue': 150_000_000, 'net_income': 20_000_000, 'total_assets': 1_400_000_000,
                        'total_equity': 350_000_000, 'total_liabilities': 1_050_000_000},
            (2017, 0): {'revenue': 210_000_000, 'net_income': 25_000_000}}, form='TNBN_2017')
        series = body['series']
        assert series['total_assets']['values']['2017Q4'] == 1_564_800_772 * thousand
        assert series['total_liabilities']['values']['2017Q4'] == 1_195_931_408 * thousand
        codes = [g['code'] for g in _notes(body, '2017Q4')]
        assert codes.count('ASSETS_FROM_PASSIVE_TOTAL') == 1 and 'NO_ASSET_TOTAL' not in codes


def test_a_bank_quarter_whose_sides_disagree_says_so(monkeypatch, tmp_path):
    # OCBK's 2026 Q3 (Openinfo 1308): «14.» = «31.» = 14 620 710 893, while
    # 25 + 30 = 13 322 924 733 + 266 359 743 = 13 589 284 476, 7.1% short.
    body = _quarterly(monkeypatch, tmp_path, 'OCBK', 'Orient Finans Bank', {
        (2026, 3): {'revenue': 900_000_000, 'net_income': 40_000_000, 'total_assets': 14_620_710_893,
                    'total_equity': 266_359_743, 'total_liabilities': 13_322_924_733}}, form='OCBK_2026Q3')
    totals = ['total_assets', 'total_equity', 'total_liabilities']
    for field in totals:
        assert '2026Q3' not in (body['series'].get(field) or {}).get('values', {}), field
    notes = _notes(body, '2026Q3')
    assert {'period': '2026Q3', 'code': 'BALANCE_MISMATCH', 'fields': totals, 'assets': 14_620_710_893 * thousand,
            'equity_and_liabilities': 13_589_284_476 * thousand} in notes
    assert not any(set(g.get('fields') or ()) & set(totals) for g in notes if g['code'] != 'BALANCE_MISMATCH')


def test_a_year_that_has_not_ended_has_no_q4(monkeypatch, tmp_path):
    # OCBK and QZSM showed «Q4 2026» in December 2026: a stray annual row of
    # the running year (seeded, no report) less its Q3 made a fourth quarter
    # (OCBK: net profit 417.18 bn, the liabilities of its 2025 line 25).
    from catalogue import periods as catalogue_periods
    from catalogue.storage import get_catalog_conn
    year = catalogue_periods._latest_complete_fiscal_year() + 1
    monkeypatch.setattr(catalogue_periods, '_is_future_period',
                        lambda y, q, today=None: int(y) > year or (int(y) == year and int(q or 0) in (0, 4)))
    body = _quarterly(monkeypatch, tmp_path, 'QZSM', 'Qizilqumsement', {
        (year, 3): {'revenue': 900_000_000, 'net_income': 90_000_000, 'total_assets': 3_000_000_000,
                    'total_equity': 2_000_000_000, 'total_liabilities': 1_000_000_000}})
    c = get_catalog_conn()
    with c:
        c.execute("INSERT INTO catalog_financials (ticker, form, year, quarter, revenue, net_income, total_liabilities) "
                  "VALUES ('QZSM', 'NSBU', ?, 0, 1421648942, 1018622, 169390000)", (year,))
    c.close()
    body = asyncio.run(subject_server_company_financials.financial_series('QZSM', 'quarterly'))
    assert f'{year}Q4' not in body['periods']
    assert all(f'{year}Q4' not in (entry.get('values') or {}) for entry in body['series'].values())
    assert not _notes(body, f'{year}Q4')
