"""The bundled financials seed is a stand-in until the filings are parsed.

It was taken on 2026-07-02 with the extractor of the day, which read a bank's
line 6, «чистый доход до операционных расходов», as its net profit (fixed on
2026-08-09 by 40c72105). Seeded with the time of seeding, its rows looked
freshly parsed, so the refresh left them standing for its whole TTL and the
company page served SQBN's 2025 net profit as 4 265.64 bn against 1 880 bn of
line 11 (problem report 21.12.2026). A seeded row carries the seed's own date.

Dating alone does not reach a database seeded before: the refresh parses one
report per issuer, its newest, so a seeded older period (HMKB 2024 beside its
2025 annual) was never read again whatever its date. A row the seed put in
and no parse has replaced is a refresh candidate of its own.
"""
import json
from pathlib import Path

import catalogue.financial_store as store
import catalogue.periods as catalogue_periods
import catalogue.refresh as refresh
import catalogue.storage as catalogue_storage


def test_a_seeded_row_is_due_for_a_fresh_parse(tmp_path, monkeypatch):
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))
    year = catalogue_periods._latest_complete_fiscal_year()
    seed = tmp_path / 'seed.json'
    seed.write_text(json.dumps({'form': 'NSBU', 'generated_at': '2026-07-03', 'rows': [
        {'ticker': 'TEST', 'form': 'NSBU', 'year': year, 'quarter': 0, 'net_income': 4265635819.0}]}))
    monkeypatch.setattr(store, '_FINANCIALS_SEED_PATH', str(seed))
    monkeypatch.setattr(store, '_seeded', False)
    conn = catalogue_storage.get_catalog_conn()
    try:
        with conn:
            conn.execute("INSERT INTO catalog_reports (ticker, report_form, period_type, year, quarter, excel_url) "
                         "VALUES ('TEST', 'NSBU', 'annual', ?, 0, 'https://example.invalid/report.xlsx')", (year,))
        store._maybe_seed_financials(conn)
        row = conn.execute("SELECT net_income, updated_at FROM catalog_financials WHERE ticker='TEST'").fetchone()
        assert row['net_income'] == 4265635819.0
        assert str(row['updated_at']).startswith('2026-07-03')
        candidates = refresh._fin_candidates(conn, 'NSBU', 30, None)
    finally:
        conn.close()
    assert {'ticker': 'TEST', 'year': year, 'quarter': 0} in candidates


def seeded_database(tmp_path, monkeypatch, *, seed, reports):
    """A catalogue the old seeder filled: rows dated by the moment of seeding."""
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))
    path = tmp_path / 'seed.json'
    path.write_text(json.dumps(seed))
    monkeypatch.setattr(store, '_FINANCIALS_SEED_PATH', str(path))
    monkeypatch.setattr(store, '_seeded', True)
    conn = catalogue_storage.get_catalog_conn()
    with conn:
        for row in seed['rows'] + seed.get('withdrawn_rows_for_test', []):
            conn.execute("INSERT INTO catalog_financials (ticker, form, year, quarter, cash, total_liabilities, net_income, "
                         "updated_at) VALUES (?, 'NSBU', ?, ?, ?, ?, ?, datetime('now'))",
                         (row['ticker'], row['year'], row['quarter'], row.get('cash'), row.get('total_liabilities'),
                          row.get('net_income')))
        for ticker, year, quarter, kind in reports:
            conn.execute("INSERT INTO catalog_reports (ticker, report_form, period_type, year, quarter, excel_url) "
                         "VALUES (?, 'NSBU', ?, ?, ?, ?)", (ticker, kind, year, quarter, f'https://example.invalid/{ticker}/{year}/{quarter}'))
    conn.close()


def parse_with(monkeypatch, values):
    fetched = []

    def fetch(ticker, form, year, quarter, **kwargs):
        fetched.append((ticker, year, quarter))
        return {'ok': True, 'income': {'ok': True}, 'balance': {'ok': True}}
    monkeypatch.setattr(refresh.catalogue_sources, 'fetch_report_excel_data', fetch)
    monkeypatch.setattr(refresh.catalogue_parsing, 'compute_filing_values',
                        lambda income, balance: {'source_values': dict(values), 'metrics': {}})
    monkeypatch.setattr(refresh, '_register_parse', lambda *args, **kwargs: None)
    return fetched


def test_a_row_seeded_before_the_fix_is_parsed_again_by_the_next_refresh(tmp_path, monkeypatch):
    last = catalogue_periods._latest_complete_fiscal_year()
    # HMKB's shape: the seed holds an older annual beside the issuer's newest,
    # parsed one; a withdrawn bank row (no longer seeded) is still in the database.
    seed = {'form': 'NSBU', 'generated_at': '2026-07-03',
            'rows': [{'ticker': 'TEST', 'form': 'NSBU', 'year': last - 1, 'quarter': 0, 'net_income': 3168483582.0}],
            'withdrawn': [{'ticker': 'BANK', 'form': 'NSBU', 'year': last - 1, 'quarter': 0}],
            'withdrawn_rows_for_test': [{'ticker': 'BANK', 'year': last - 1, 'quarter': 0, 'net_income': 4265635819.0}]}
    seeded_database(tmp_path, monkeypatch, seed=seed,
                    reports=[('TEST', last - 1, 0, 'annual'), ('TEST', last, 0, 'annual'), ('BANK', last - 1, 0, 'annual')])
    fetched = parse_with(monkeypatch, {'net_income': 1426604717.0, 'total_assets': 28708226712.0,
                                       'total_equity': 5161403031.0, 'balance': {'period': 'current'}})
    refresh.refresh_financials_cache(ttl_days=0, sync_missing=False, limit=1000)
    assert {('TEST', last - 1, 0), ('BANK', last - 1, 0)} <= set(fetched)
    conn = catalogue_storage.get_catalog_conn()
    try:
        parsed = {(r['ticker'], r['year']): r['net_income'] for r in conn.execute('SELECT * FROM catalog_financials')}
    finally:
        conn.close()
    assert parsed[('TEST', last - 1)] == parsed[('BANK', last - 1)] == 1426604717.0
    # Read again, a row is the parser's: the next refresh leaves it to the TTL.
    fetched.clear()
    refresh.refresh_financials_cache(ttl_days=14, sync_missing=False, limit=1000)
    assert ('TEST', last - 1, 0) not in fetched and ('BANK', last - 1, 0) not in fetched


def test_a_seeded_period_takes_no_other_filing_in_its_place(tmp_path, monkeypatch):
    # The refresh falls back to another report when the preferred one reads
    # empty; a seeded row must be read from its own filing or left alone.
    last = catalogue_periods._latest_complete_fiscal_year()
    seed = {'form': 'NSBU', 'generated_at': '2026-07-03',
            'rows': [{'ticker': 'TEST', 'form': 'NSBU', 'year': last - 1, 'quarter': 0, 'net_income': 5.0}]}
    seeded_database(tmp_path, monkeypatch, seed=seed, reports=[('TEST', last - 1, 0, 'annual')])
    fetched = parse_with(monkeypatch, {})
    monkeypatch.setattr(refresh, '_latest_excel_report', lambda *args, **kwargs: {'year': last, 'quarter': 0})
    # Not 0 days: once the clock passed a second, the row was due by its age as well.
    refresh.refresh_financials_cache(ttl_days=1, sync_missing=False, limit=1000)
    assert fetched == [('TEST', last - 1, 0)]


def test_the_bundled_seed_holds_no_figure_the_old_extractor_misread():
    # The seed's July cash disagreed with the parser of 21.12.2026 on 19 of the
    # 27 rows a cached workbook could check, so it was withdrawn. No seed row
    # carries cash: the parse states it, by today's rule (nsbu_cash).
    seed = json.loads(Path('financials_seed.json').read_text(encoding='utf-8'))
    assert seed['rows'] and not [r['ticker'] for r in seed['rows'] if r.get('cash') is not None]
    withdrawn = {(r['ticker'], r['year'], r['quarter']) for r in seed['withdrawn']}
    assert not withdrawn & {(r['ticker'], r['year'], r['quarter']) for r in seed['rows']}
    assert all(r.get('reason') for r in seed['withdrawn'])


def test_the_seed_stores_no_period_that_has_not_ended(tmp_path, monkeypatch):
    # QZSM and TKDMP «2026 annual» rows were taken in July 2026, from Openinfo's
    # current-year placeholders; every other writer refuses such a period.
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))
    last = catalogue_periods._latest_complete_fiscal_year()
    seed = tmp_path / 'seed.json'
    seed.write_text(json.dumps({'form': 'NSBU', 'generated_at': '2026-07-03', 'rows': [
        {'ticker': 'DONE', 'form': 'NSBU', 'year': last, 'quarter': 0, 'net_income': 1.0},
        {'ticker': 'OPEN', 'form': 'NSBU', 'year': last + 1, 'quarter': 0, 'net_income': 1.0}]}))
    monkeypatch.setattr(store, '_FINANCIALS_SEED_PATH', str(seed))
    monkeypatch.setattr(store, '_seeded', False)
    conn = catalogue_storage.get_catalog_conn()
    try:
        store._maybe_seed_financials(conn)
        assert [r['ticker'] for r in conn.execute('SELECT ticker FROM catalog_financials')] == ['DONE']
    finally:
        conn.close()


def test_a_seeded_row_stands_only_on_a_filing_of_its_period(tmp_path, monkeypatch):
    # OCBK, QZSM and TKDMP carry a seeded «2026 annual», a year that has not
    # ended, and BNGP 2022 a seeded annual no filing in the catalogue covers.
    # Seeded rows are the July extractor's reading of some filing; with no
    # filing of their period they say nothing the page can stand behind
    # (problem report 21.12.2026: OCBK's «Q4 2026» net profit 417.18 bn).
    import catalogue.snapshots as snapshots
    last = catalogue_periods._latest_complete_fiscal_year()
    seed = {'form': 'NSBU', 'generated_at': '2026-07-03', 'rows': [
        {'ticker': 'HELD', 'form': 'NSBU', 'year': last, 'quarter': 0, 'net_income': 7.0},
        {'ticker': 'LOST', 'form': 'NSBU', 'year': last, 'quarter': 0, 'net_income': 8.0},
        {'ticker': 'OPEN', 'form': 'NSBU', 'year': last + 1, 'quarter': 0, 'net_income': 9.0}]}
    seeded_database(tmp_path, monkeypatch, seed=seed, reports=[('HELD', last, 0, 'annual'), ('OPEN', last + 1, 3, 'quarter')])
    assert snapshots.get_financials_series('HELD')[str(last)]['net_income'] == 7.0
    assert str(last) not in snapshots.get_financials_series('LOST')
    assert str(last + 1) not in snapshots.get_financials_series('OPEN')


def test_no_row_makes_a_year_that_has_not_ended(tmp_path, monkeypatch):
    # Whatever wrote it, an annual row of the current year is not a year.
    import catalogue.snapshots as snapshots
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))
    last = catalogue_periods._latest_complete_fiscal_year()
    conn = catalogue_storage.get_catalog_conn()
    with conn:
        conn.execute("INSERT INTO catalog_financials (ticker, form, year, quarter, net_income, total_assets, report_id) "
                     "VALUES ('OPEN', 'NSBU', ?, 0, 9.0, 10.0, 77)", (last + 1,))
    conn.close()
    assert str(last + 1) not in snapshots.get_financials_series('OPEN')
