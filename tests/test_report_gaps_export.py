"""One workbook of everything wrong or missing in the issuers' reports.

The owner's contact asked (28.12.2026) for an Excel export of the faults of all
accounting reports and of the reports that are missing. It is a list of what
the site holds: it fills in nothing and changes no figure.
"""
import io
import re
import threading
import time
from datetime import date
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from openpyxl import load_workbook

import api
import web_auth
from audit import store
from audit.checks import AuditContext, Finding, registry
from audit.rules import ALL_RULES
from catalogue import financial_store
from catalogue.filings import _upsert_report
from catalogue.storage import get_catalog_conn
from financial_columns import source_store
from server.audit import jobs, report_gaps, report_gaps_xlsx, statements
from server.catalog import filing_checks

TODAY = date(2026, 12, 28)
URL = '/api/admin/audit/report-gaps.xlsx'
ADMIN = 'owner@example.test'
FULL = {'revenue': 900_000, 'net_income': 50_000, 'total_assets': 700_000, 'total_equity': 300_000, 'total_liabilities': 400_000}


@pytest.fixture
def catalog(tmp_path, monkeypatch):
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))
    monkeypatch.setenv('DATABASE_BACKEND', 'sqlite')
    monkeypatch.setattr(financial_store, '_maybe_seed_financials', lambda *args: None)
    monkeypatch.setattr(report_gaps, 'today', lambda: TODAY)
    securities = {}
    monkeypatch.setattr('server.terminal.service.get_securities_map', lambda: securities)
    get_catalog_conn().close()
    store.init()

    def company(ticker, org='1', name=None):
        securities[ticker] = {'type': 'stock'}
        with (conn := get_catalog_conn()):
            conn.execute('INSERT INTO catalog_companies (ticker, company_name, org_id) VALUES (?,?,?)', (ticker, name or ticker, org))
        conn.close()
    return company


def listed(ticker, year, quarter=0, form='NSBU', values=None, bank=False):
    """A report of the catalogue, and what was read from it."""
    conn = get_catalog_conn()
    with conn:
        _upsert_report(conn, ticker, report_form=form, period_type='quarter' if quarter else 'annual', year=year, quarter=quarter, title=None,
                       published_at='2026-11-01', pdf_url=f'https://openinfo.uz/ru/reports/to_pdf{year}{quarter}/',
                       excel_url='https://new-api.openinfo.uz/export-excel/?org_type=bank' if bank else None, excel_url_form1=None,
                       openinfo_report_id=f'{form}{year}{quarter}', object_id=None)
    conn.close()
    if values:
        financial_store.upsert_financials_cache(ticker, form, year, quarter, values)


def filed(ticker, org, year, quarter, rows):
    """A stored filing on forms 1 and 2: (form, code, label, amount in thousands)."""
    def book(form):
        return {'source_url': f'https://openinfo.uz/ru/reports/{form}-{year}-{quarter}', 'source_coverage': {'complete': True, 'issues': []},
                'sheets': [{'sheet': f'Форма №{form[1]}', 'source_rows': [{'row': 1, 'cells': ['Единица измерения, тыс. сум']}] + [
                    {'row': n, 'cells': [label, code, None, amount]} for n, (f, code, label, amount) in enumerate(rows, 2) if f == form]}]}
    source_store.record_nsbu(ticker=ticker, issuer_id=org, year=year, quarter=quarter, template='jsc',
                             data={'ok': True, 'balance': book('F1'), 'income': book('F2')}, urls={'published_at': '2026-11-01'})


def record(*findings):
    run = store.start_run('test')
    store.record(run, findings)
    store.finish_run(run, status='ok', instruments=1, rules_run=1, counts={}, duration_ms=1)


def rows(found, sheet, *keys):
    return [tuple(r[k] for k in keys) for r in found[sheet]]


BALANCE = [('F1', '400', 'Всего по активу баланса (стр.130+390)', 13_940_896_000), ('F1', '480', 'Итого по разделу I. Собственный капитал', 6_630_896_000),
           ('F1', '770', 'Итого по разделу II. Обязательства (стр.490+600)', 7_310_000_000)]
# UZMK, nine months of 2026: the amounts of the customer's message of 27.12.2026.
UZMK = BALANCE + [('F2', '010', 'Чистая выручка от реализации продукции', 5_430_335_000), ('F2', '020', 'Себестоимость реализованной продукции', -3_847_324_000),
                  ('F2', '030', 'Валовая прибыль (убыток) от реализации продукции (стр.010-020)', 942_390_000), ('F2', '270', 'Чистая прибыль (убыток) отчетного периода', 591_933_000)]


# ---------------------------------------------------------------- what is missing
def test_a_year_between_two_filed_ones_is_missing_and_those_before_the_first_are_not(catalog):
    catalog('AAAA')
    for year in (2023, 2025):
        listed('AAAA', year, values=FULL)
    found = report_gaps.collect()
    annual = [r for r in rows(found, 'missing', 'ticker', 'period', 'status') if len(r[1]) == 4]
    assert annual == [('AAAA', '2024', report_gaps.ABSENT)]
    assert not any('2022' in r['period'] for r in found['missing'])
    # The interim reports after the first one are asked for too, without a fourth quarter.
    assert {r['period'] for r in found['missing'] if '2026' in r['period']} == {'3 мес. 2026', '6 мес. 2026', '9 мес. 2026'}
    assert not any('12 мес' in r['period'] for r in found['missing'])


def test_a_listed_report_without_figures_is_there(catalog):
    catalog('AAAA')
    listed('AAAA', 2024, values=FULL)
    listed('AAAA', 2025)
    [row] = [r for r in report_gaps.collect()['missing'] if r['period'] == '2025']
    assert row['status'] == report_gaps.UNREAD and row['url'] == 'https://openinfo.uz/ru/reports/to_pdf20250/'


def test_a_stored_filing_of_noughts_is_a_report_without_figures_and_named_once(catalog):
    """SQBN 2024: the filing is there, every balance line at nought (FIN-24)."""
    catalog('AAAA')
    listed('AAAA', 2023, values=FULL)
    filed('AAAA', '1', 2024, 0, [('F1', f'{n}0', f'Строка {n}', 0) for n in range(10, 20)])
    record(Finding('FIN-24', 'отчёт на 2024-12-31 есть, но цифры в нём не прочитаны', 'AAAA', 'unread:2024-12-31', None, None, None, {'period': '2024-12-31'}))
    found = report_gaps.collect()
    assert ('2024', report_gaps.UNREAD) in rows(found, 'missing', 'period', 'status') and found['errors'] == []


def test_an_issuer_without_any_report_is_not_clean(catalog):
    catalog('AAAA')
    found = report_gaps.collect()
    assert rows(found, 'missing', 'ticker', 'status') == [('AAAA', report_gaps.ABSENT)]
    assert found['issuers'][0]['absent'] == 1 and found['issuers'][0]['latest'] is None


def test_a_report_nobody_could_date_is_listed_as_such(catalog):
    catalog('AAAA')
    listed('AAAA', 2025, values=FULL)
    with (conn := get_catalog_conn()):
        conn.execute("INSERT INTO catalog_reports (ticker, report_form, period_type, year, quarter, pdf_url) VALUES ('AAAA','MSFO','annual',NULL,0,'https://openinfo.uz/x.pdf')")
    conn.close()
    assert ('МСФО', report_gaps.UNDATED, report_gaps.UNREAD) in rows(report_gaps.collect(), 'missing', 'standard', 'period', 'status')


def test_two_share_classes_are_one_issuer_and_a_period_not_due_is_not_asked_for(catalog, monkeypatch):
    catalog('AAAA')
    catalog('AAAAP')
    listed('AAAA', 2024, values=FULL)
    listed('AAAAP', 2025, values=FULL)
    found = report_gaps.collect()
    assert [r['ticker'] for r in found['issuers']] == ['AAAA'] and not any(r['period'] == '2025' for r in found['missing'])
    assert not any(r['period'] == '2026' for r in found['missing'])
    # The nine months end on 30 September; the window closes 70 days later.
    for day, due in ((date(2026, 12, 8), False), (date(2026, 12, 9), True)):
        monkeypatch.setattr(report_gaps, 'today', lambda day=day: day)
        assert any(r['period'] == '9 мес. 2026' for r in report_gaps.collect()['missing']) is due


def test_an_ifrs_report_is_never_said_to_be_absent(catalog):
    catalog('AAAA')
    listed('AAAA', 2023, values=FULL)
    listed('AAAA', 2023, form='MSFO')
    listed('AAAA', 2025, form='MSFO', values={**FULL, 'net_income': None})
    found = report_gaps.collect()
    assert [r for r in rows(found, 'missing', 'standard', 'period', 'status') if r[0] == 'МСФО'] == [('МСФО', '2023', report_gaps.UNREAD)]
    assert [r for r in rows(found, 'empty', 'standard', 'period', 'line') if r[0] == 'МСФО'] == [('МСФО', '2025', 'Чистая прибыль')]


def test_an_unreadable_issuer_is_named_and_the_others_are_read(catalog, monkeypatch):
    catalog('AAAA')
    catalog('BBBB', org='2')
    for ticker in ('AAAA', 'BBBB'):
        listed(ticker, 2025, values=FULL)
    real = filing_checks.issuer_docs

    def docs(ticker):
        if ticker == 'BBBB':
            raise ValueError('broken filing')
        return real(ticker)
    monkeypatch.setattr(filing_checks, 'issuer_docs', docs)
    found = report_gaps.collect()
    state = {r['ticker']: r for r in found['issuers']}
    assert state['AAAA']['state'] == report_gaps.READ and state['BBBB']['state'] == report_gaps.UNREADABLE
    assert state['BBBB']['absent'] is None
    assert [r['status'] for r in found['missing'] if r['ticker'] == 'BBBB'] == [report_gaps.UNREADABLE]
    assert found['partial']


# ------------------------------------------------------------- lines and errors
def test_an_empty_main_line_is_apart_from_one_that_was_filed(catalog):
    catalog('AAAA')
    listed('AAAA', 2025, values={**FULL, 'revenue': None, 'net_income': None})
    filed('AAAA', '1', 2025, 0, BALANCE + [('F2', '010', 'Чистая выручка от реализации продукции', None), ('F2', '270', 'Чистая прибыль (убыток) отчетного периода', 4_692_000)])
    found = report_gaps.collect()
    assert rows(found, 'empty', 'period', 'line') == [('2025', 'Выручка')]
    [held] = [r for r in found['errors'] if r['title'] == report_gaps.WITHHELD]
    assert (held['period'], held['name'], held['filed']) == ('2025', 'Чистая прибыль', 4_692)
    assert found['issuers'][0]['empty'] == 1


def test_a_manual_correction_alone_is_not_a_loaded_report(catalog, monkeypatch):
    from catalogue import history
    catalog('AAAA')
    listed('AAAA', 2023, values=FULL)
    monkeypatch.setattr(history, 'correction_periods_for', lambda ticker: {'2024': {'revenue': SimpleNamespace(value_thousands_uzs=5.)}})
    found = report_gaps.collect()
    assert ('2024', report_gaps.ABSENT) in rows(found, 'missing', 'period', 'status') and found['empty'] == []


def test_the_empty_lines_of_a_filing_the_catalogue_did_not_take_are_listed(catalog):
    catalog('AAAA')
    filed('AAAA', '1', 2025, 0, BALANCE + [('F2', '010', 'Чистая выручка от реализации продукции', 0)])
    found = report_gaps.collect()
    assert rows(found, 'empty', 'period', 'line') == [('2025', 'Чистая прибыль')] and not any(r['period'] == '2025' for r in found['missing'])


def test_uzmk_nine_months_2026_gross_profit_is_an_error_with_both_amounts(catalog):
    catalog('UZMK')
    listed('UZMK', 2026, 3, values={**FULL})
    filed('UZMK', '1', 2026, 3, UZMK)
    [error] = [r for r in report_gaps.collect()['errors'] if r['code'] == '030']
    assert (error['period'], error['form'], error['culprit'], error['severity']) == ('9 мес. 2026', 'Форма №2', 'эмитент', 'предупреждение')
    assert (error['filed'], error['computed']) == (942_390, 1_583_011) and error['diff'] == pytest.approx(-640_621)


# The liabilities, and whether the assets are kept out of the figures: a balance whose three
# totals agree stands whatever its inner lines say (27.12.2026), one that is 7% apart does not.
@pytest.mark.parametrize('liabilities, withheld', [(7_310_000_000, []), (6_310_000_000, [('withheld', '400'), ('withheld', '480'), ('withheld', '770')])])
def test_findings_are_open_ones_about_reports_and_nothing_is_said_twice(catalog, liabilities, withheld):
    catalog('AAAA')
    catalog('AAAAP')
    listed('AAAA', 2025, values=FULL)
    filed('AAAA', '1', 2025, 0, BALANCE[:1] + [('F1', '130', 'Итого по разделу I', 5_000_000_000), ('F1', '390', 'Итого по разделу II', 8_940_896_000),
                                               ('F1', '480', 'Капитал', 6_630_896_000), ('F1', '770', 'Обязательства', liabilities),
                                               ('F1', '780', 'Всего по пассиву баланса (стр.480+770)', 0)])
    twice = [Finding('FIN-10', 'выручка равна нулю', t, 'revenue', None, 0., None, {}) for t in ('AAAA', 'AAAAP')]
    record(*twice, Finding('FIN-16', 'итог «Всего по пассиву баланса» за 2025 равен нулю', 'AAAA', 'empty_total:F1:780:2025A', 1., 0., None, {'line': 'F1:780', 'period': '2025A'}),
           Finding('MKT-01', 'топ роста', 'AAAA', 'top'), Finding('FIN-14', 'ноль вместо пропуска', 'AAAA', 'zero:F1:140:2025A', None, 0., None, {'period': '2025A'}))
    rejected = next(f for f in store.find_findings(ticker='AAAA') if f['rule_code'] == 'FIN-14')
    store.update_finding(rejected['id'], status='accepted', note='так и есть')
    found = report_gaps.collect()['errors']
    # What is kept out of the figures is a line of its own.
    assert sorted((r['rule'], r.get('code')) for r in found) == [('FIN-10', None), ('filing_sum', '780'), *withheld]
    total = next(r for r in found if r['rule'] == 'filing_sum')
    assert total['code'] == '780' and total['first_seen']   # the finding's own date is kept


def test_a_marked_line_the_sheet_already_has_is_not_listed_again(catalog):
    """FIN-29 records every line the catalogue shows under a mark: UZMK's gross
    profit is there with both amounts, its operating profit is not yet."""
    catalog('UZMK')
    listed('UZMK', 2026, 3, values={**FULL})
    filed('UZMK', '1', 2026, 3, UZMK)
    line = lambda code, name: {'line': code, 'label': name, 'filed': 942_390_000, 'reason': 'SOURCE_GROSS_PROFIT_MISMATCH', 'why': 'не сходится'}  # noqa: E731
    marked = lambda *lines: Finding('FIN-29', 'в отчёте за 9 мес. 2026 строки не сходятся', 'UZMK', 'lines:2026Q3', None, None, None, {'period': '2026Q3', 'lines': list(lines)})  # noqa: E731
    record(marked(line('F2:030', 'Валовая прибыль')))
    assert 'FIN-29' not in {r['rule'] for r in report_gaps.collect()['errors']}
    record(marked(line('F2:030', 'Валовая прибыль'), line('F2:100', 'Прибыль от основной деятельности')))
    [entry] = [r for r in report_gaps.collect()['errors'] if r['rule'] == 'FIN-29']
    assert entry['period'] == '9 мес. 2026' and 'основной деятельности' in entry['detail'] and 'Валовая' not in entry['detail']


def test_every_error_of_a_filing_has_a_russian_title():
    source = Path(filing_checks.__file__).read_text(encoding='utf-8').split('def check_disclosure')[0]
    codes = set(re.findall(r"_finding\('(\w+)'", source))
    assert len(codes) >= 5 and codes == set(report_gaps.FILING_TITLES)
    assert all(re.search('[а-я]', title) for title in report_gaps.FILING_TITLES.values())


def test_the_workbook_names_the_fault_and_not_the_state_a_check_wants(catalog):
    """A page review (28.12.2026) read «Капитал строго больше нуля» under «Что не
    так» for an equity of −120 million: a rule's title says what is right."""
    catalog('AAAA')
    listed('AAAA', 2025, values=FULL)
    year = {'period': '2025A', 'label': '2025'}
    ctx = AuditContext(ratios={'AAAA': {'total_equity': -120.}}, bank_table={'off': [{'ticker': 'AAAA', 'field': 'assets', 'period': '2025', 'site': 700., 'table': 900.}]},
                       statements={'AAAA': {'kind': 'industry', 'line_checks': {'unread': ['2019-12-31']}, 'periods': [
                           {**year, 'assets': 700., 'liabilities': 400., 'equity': 100., 'revenue': 900., 'pretax': 1_000., 'net_income': 5_000.},
                           {'period': '2025Q3', 'label': '9 мес. 2025', 'revenue': 950.}, {'period': '2024A', 'label': '2024', 'revenue': -30.}]}})
    said = {'FIN-01': 'Баланс не сходится или не прошёл проверку', 'FIN-07': 'Выручка с начала года больше годовой', 'FIN-11': 'Собственный капитал равен нулю или отрицательный',
            'FIN-15': 'Прибыль до налога меньше чистой прибыли', 'FIN-20': 'Выручка отрицательная', 'FIN-22': 'Цифра банка не совпадает с внешней таблицей или её нет на сайте',
            'FIN-24': 'Отчёт загружен, но цифры в нём не прочитаны'}
    findings = [f for rule in said for f in registry()[rule](ctx)]
    assert {f.rule_code for f in findings} == set(said)
    record(*findings)
    sheet = load_workbook(io.BytesIO(report_gaps_xlsx.workbook(report_gaps.collect())[1]))['Ошибки']
    heads = [c.value for c in sheet[1]]
    shown = {r[heads.index('Подробно')]: r[heads.index('Что не так')] for r in sheet.iter_rows(min_row=2, values_only=True)}
    assert shown == {f.message[:1].upper() + f.message[1:]: said[f.rule_code] for f in findings}


def test_every_rule_about_reports_has_a_title_that_says_what_is_wrong():
    exported = {r.code for r in ALL_RULES if (r.group in report_gaps.RULE_GROUPS or r.code in report_gaps.OTHER_RULES) and r.code not in report_gaps.LEFT_OUT}
    assert set(report_gaps.FAULT_TITLES) == exported
    assert not {t.casefold() for t in report_gaps.FAULT_TITLES.values()} & {r.title.casefold() for r in ALL_RULES}


def test_a_rule_without_a_title_of_its_own_shows_its_finding(catalog, monkeypatch):
    catalog('AAAA')
    listed('AAAA', 2025, values=FULL)
    monkeypatch.delitem(report_gaps.FAULT_TITLES, 'FIN-11')
    record(Finding('FIN-11', 'собственный капитал не положителен', 'AAAA', 'total_equity', None, -120., None, {'equity': -120.}))
    assert rows(report_gaps.collect(), 'errors', 'title') == [('Собственный капитал не положителен',)]


# ------------------------------------------------------------------ the workbook
def test_the_workbook_opens_with_numbers_as_numbers_and_text_as_text(catalog):
    catalog('UZMK', name='=HYPERLINK("http://bad","x")')
    listed('UZMK', 2026, 3, values={**FULL, 'revenue': None})
    filed('UZMK', '1', 2026, 3, [r for r in UZMK if r[1] != '010'] + [('F1', '780', 'Всего по пассиву баланса (стр.480+770)', 1_000_000)])
    name, content = report_gaps_xlsx.workbook(report_gaps.collect())
    assert name == 'uzstock-otchety-nedostatki-2026-12-28.xlsx'
    book = load_workbook(io.BytesIO(content))
    assert book.sheetnames == ['Сводка', 'Нет отчётов', 'Пустые строки', 'Ошибки']
    summary = list(book['Сводка'].iter_rows())
    assert any('не означает, что эмитент не сдал отчёт' in str(r[0].value) for r in summary)
    [issuer] = [r for r in summary if r[0].value == 'UZMK']
    assert issuer[1].data_type == 's' and issuer[1].value.startswith('=HYPERLINK')
    errors = book['Ошибки']
    heads = [c.value for c in errors[1]]
    assert 'Сумма в отчёте, млн сум' in heads
    row = next(r for r in errors.iter_rows(min_row=2) if r[heads.index('Строка')].value == '780')
    assert row[heads.index('Сумма в отчёте, млн сум')].value == 1_000 and row[heads.index('Сумма в отчёте, млн сум')].data_type == 'n'
    for sheet in book:
        assert sheet.freeze_panes and sheet.auto_filter.ref


# ------------------------------------------------------------------ the download
@pytest.fixture
def client(catalog, monkeypatch):
    catalog('AAAA')
    listed('AAAA', 2025, values=FULL)
    monkeypatch.setenv('ADMIN_EMAILS', ADMIN)
    users = {'admin': SimpleNamespace(id=1, email=ADMIN, email_verified=True), 'reader': SimpleNamespace(id=2, email='reader@example.test', email_verified=True)}
    monkeypatch.setattr(web_auth.web_auth_store.sessions, 'get_user_by_token', users.get)
    report_gaps.collect()   # the first reading of a new catalogue creates the tables of decisions
    report_gaps_xlsx.clear()
    yield TestClient(api.app)
    report_gaps_xlsx.clear()


def ask(client, who='admin'):
    return client.get(URL, headers={'Authorization': f'Bearer {who}'})


def ready(client):
    until = time.monotonic() + 20
    while (answer := ask(client)).status_code == 202 and time.monotonic() < until:
        time.sleep(0.02)
    return answer


def test_only_an_administrator_gets_the_file(client):
    assert client.get(URL).status_code == 401 and ask(client, 'reader').status_code == 403


def test_the_file_is_prepared_apart_from_the_request_and_kept(client, monkeypatch):
    built, gate, real = [], threading.Event(), report_gaps.collect

    def collect():
        built.append(threading.current_thread().name)
        assert gate.wait(10)
        return real()
    monkeypatch.setattr(report_gaps, 'collect', collect)
    first = ask(client)   # answered while the build stands still
    assert first.status_code == 202 and first.json() == {'status': 'preparing'} and first.headers['cache-control'] == 'private, no-store'
    gate.set()
    file = ready(client)
    assert file.status_code == 200 and file.headers['cache-control'] == 'private, no-store'
    assert file.headers['content-disposition'] == 'attachment; filename="uzstock-otchety-nedostatki-2026-12-28.xlsx"'
    assert load_workbook(io.BytesIO(file.content)).sheetnames[0] == 'Сводка'
    assert built == ['last-good']

    # Quotes, and an audit that found nothing else, leave it in place.
    with (conn := get_catalog_conn()):
        conn.execute("INSERT INTO catalog_state (key, value) VALUES ('quotes:last', '1')")
    conn.close()
    record()
    assert ask(client).status_code == 200 and len(built) == 1
    # A new report, a removed one and a new finding each replace it.
    listed('AAAA', 2024)
    assert ready(client).status_code == 200 and len(built) == 2
    with (conn := get_catalog_conn()):
        conn.execute("DELETE FROM catalog_reports WHERE year=2024")
    conn.close()
    assert ready(client).status_code == 200 and len(built) == 3
    record(Finding('FIN-14', 'ноль вместо пропуска', 'AAAA', 'zero', None, 0., None, {'period': '2025A'}))
    assert ready(client).status_code == 200 and len(built) == 4


def test_a_failed_preparation_is_said_and_the_next_request_tries_again(client, monkeypatch):
    real = report_gaps.collect
    monkeypatch.setattr(report_gaps, 'collect', lambda: 1 / 0)
    failed = ready(client)
    assert failed.status_code == 503 and 'spreadsheet' not in failed.headers['content-type']
    monkeypatch.setattr(report_gaps, 'collect', real)
    assert ready(client).status_code == 200


def test_reading_too_long_is_given_up(catalog, monkeypatch):
    catalog('AAAA')
    monkeypatch.setattr(report_gaps, 'LIMIT_S', -1)
    with pytest.raises(TimeoutError):
        report_gaps.collect()


def test_an_audit_prepares_the_file_and_survives_its_failure(client, monkeypatch):
    import asyncio

    async def context(with_history=0):
        return SimpleNamespace(board=[], published_multiples=[], history={})
    monkeypatch.setattr(jobs, '_audit_context', context)
    monkeypatch.setattr(jobs, '_audit_turn', asyncio.Lock())
    monkeypatch.setattr('audit.run_audit', lambda ctx, **scope: {'status': 'ok', 'summary': {'blocking': 0}})
    monkeypatch.setenv('CATALOG_WARM', '1')
    assert asyncio.run(jobs.run('test'))['status'] == 'ok'
    until = time.monotonic() + 20
    while report_gaps_xlsx.kept() is None and time.monotonic() < until:
        time.sleep(0.02)
    assert ask(client).status_code == 200   # nobody waits after an audit

    def broken():
        raise OSError('disk')
    monkeypatch.setattr(report_gaps_xlsx, 'prepare', broken)
    monkeypatch.setattr(jobs, '_audit_turn', asyncio.Lock())
    assert asyncio.run(jobs.run('test'))['status'] == 'ok'


def test_the_statements_say_which_issuers_could_not_be_read(monkeypatch):
    monkeypatch.setattr(statements.peer_pack, 'universe', lambda: [{'ticker': 'AAAA'}, {'ticker': 'BBBB'}])
    monkeypatch.setattr(statements, 'fingerprint', lambda: 'x')
    monkeypatch.setattr(statements, 'reviews', lambda: '')
    monkeypatch.setattr(statements.parallel, 'each', lambda task, jobs: [({'periods': [1]}, None), (None, 'broken')])
    assert statements.read_all() == ({'AAAA': {'periods': [1]}}, {'BBBB'}) and statements.collect() == {'AAAA': {'periods': [1]}}
