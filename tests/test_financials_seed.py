"""The bundled financials seed is a stand-in until the filings are parsed.

It was taken on 2026-07-02 with the extractor of the day, which read a bank's
line 6, «чистый доход до операционных расходов», as its net profit (fixed on
2026-08-09 by 40c72105). Seeded with the time of seeding, its rows looked
freshly parsed, so the refresh left them standing for its whole TTL and the
company page served SQBN's 2025 net profit as 4 265.64 bn against 1 880 bn of
line 11 (problem report 21.12.2026). A seeded row carries the seed's own date
and is the first the refresh parses again.
"""
import json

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
