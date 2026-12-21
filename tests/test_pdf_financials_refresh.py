"""The PDF fallback (catalogue.refresh.refresh_financials_from_pdf) writes
the served financials, so it is held to every writer's rules: a period that
has not ended is no report, and a figure is stored under the period of the
document it was read from, with that document's report id."""
import catalogue.periods as catalogue_periods
import catalogue.refresh as refresh
import catalogue.storage as catalogue_storage
import collectors.openinfo.documents as documents
import collectors.openinfo.pdf as pdf


def catalog(tmp_path, monkeypatch, reports, live):
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))
    conn = catalogue_storage.get_catalog_conn()
    with conn:
        conn.execute("INSERT INTO catalog_companies (ticker, company_name, org_id) VALUES ('MFO', 'Micro', '501')")
        for year, quarter, kind, url in reports:
            conn.execute("INSERT INTO catalog_reports (ticker, report_form, period_type, year, quarter, pdf_url) "
                         "VALUES ('MFO', 'NSBU', ?, ?, ?, ?)", (kind, year, quarter, url))
    conn.close()
    parsed = []
    monkeypatch.setattr(refresh.catalogue_sources, '_make_session', lambda: None)
    monkeypatch.setattr(documents, 'fetch_report_documents', lambda *a, **k: {'items': [
        {'report_form': 'NSBU', 'pdf_url': url, 'organization_id': '501', 'period_type': 'annual'} for url in live]})

    def parse(session, url):
        parsed.append(url)
        return {'net_income': 5.0, 'revenue': 50.0}
    monkeypatch.setattr(pdf, 'parse_nsbu_pdf_financials', parse)
    return parsed


def rows():
    conn = catalogue_storage.get_catalog_conn()
    try:
        return [(r['year'], r['quarter'], r['report_id'], r['net_income'])
                for r in conn.execute('SELECT year, quarter, report_id, net_income FROM catalog_financials')]
    finally:
        conn.close()


def test_a_figure_is_stored_under_the_period_of_the_document_read(tmp_path, monkeypatch):
    last = catalogue_periods._latest_complete_fiscal_year()
    parsed = catalog(tmp_path, monkeypatch, [(last, 0, 'annual', 'https://openinfo.uz/ru/reports/to_pdf10/')],
                     live=['https://openinfo.uz/ru/reports/to_pdf10/'])
    import provenance
    provenance.sync_from_catalog()
    refresh.refresh_financials_from_pdf()
    assert parsed == ['https://openinfo.uz/ru/reports/to_pdf10/']
    assert [(y, q, n) for y, q, _, n in rows()] == [(last, 0, 5.0)]
    # The report it was read from, as the parse path records it.
    assert rows()[0][2] == provenance.report_id_for('MFO', 'NSBU', 'annual', last) is not None


def test_another_document_is_never_stored_under_a_catalogued_period(tmp_path, monkeypatch):
    # The newest live document is not the catalogued report: its figures
    # would be labelled with a period they do not describe.
    last = catalogue_periods._latest_complete_fiscal_year()
    catalog(tmp_path, monkeypatch, [(last, 0, 'annual', 'https://openinfo.uz/ru/reports/to_pdf10/')],
            live=['https://openinfo.uz/ru/reports/to_pdf99/'])
    refresh.refresh_financials_from_pdf()
    assert rows() == []


def test_a_period_that_has_not_ended_is_not_stored(tmp_path, monkeypatch):
    last = catalogue_periods._latest_complete_fiscal_year()
    catalog(tmp_path, monkeypatch, [(last + 1, 0, 'annual', 'https://openinfo.uz/ru/reports/to_pdf11/')],
            live=['https://openinfo.uz/ru/reports/to_pdf11/'])
    refresh.refresh_financials_from_pdf()
    assert rows() == []
