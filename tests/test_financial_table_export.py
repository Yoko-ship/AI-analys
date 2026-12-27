"""Every issuer template must download as the displayed period table in Excel."""
import csv
import io
import json
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from openpyxl import load_workbook

from financial_columns.exports import export
from server.company.financial_routes import router


@pytest.fixture
def biok():
    return json.loads(Path('tests/fixtures/financial_columns/biok_export_matrix.json').read_text(encoding='utf-8'))


@pytest.mark.parametrize('ticker,source_template,display_template,code,label,value', [
    ('ALKB', 'bank', 'bank', '1л', 'Итого процентных доходов', 3230868672),
    ('KFSK', 'insurance', 'insurance', '060', 'Чистая выручка от страховых услуг', 418452510),
    ('UZAL', 'general', 'leasing', '140', 'Доходы от финансовой аренды', 0),
    ('UZTL', 'general', 'telecom', '030', 'Долгосрочные инвестиции, всего', 653365162),
])
@pytest.mark.parametrize('extension', ['csv', 'xlsx'])
def test_real_sector_filings_export_period_columns(ticker, source_template, display_template, code, label, value, extension):
    from financial_columns.nsbu import rows
    from financial_columns.presentation import project
    document = json.loads(Path(f'tests/fixtures/openinfo/{ticker.lower()}_2025_complete_rows.json').read_text(encoding='utf-8'))
    source = [{**r, 'id': r['source_form'] + ':' + r['source_code'], 'cells': {'2025': r['current']}}
              for r in rows(document, template=source_template)]
    data = project({'ticker': ticker, 'issuer_name': ticker, 'template': display_template,
                    'standard': 'NSBU', 'scope': 'separate', 'freq': 'annual', 'rows': source, 'ratios': [],
                    'columns': [{'key': '2025', 'label': '2025', 'end': '2025-12-31', 'basis': 'annual'}]})
    content, _ = export(data, extension, layout='table', tab='original')
    if extension == 'csv':
        table = list(csv.reader(io.StringIO(content.decode('utf-8-sig')), delimiter=';'))
        assert table[0] == ['Показатель', 'Код', 'Единица', '2025']
        item = next(r for r in table[1:] if r[:2] == [label, code])
        assert item[2:] == ['тыс. UZS', str(value)]
    else:
        book = load_workbook(io.BytesIO(content))
        assert book.active['D5'].value == '2025'
        item = next(r for r in book.active.iter_rows(min_row=6) if (r[0].value, r[1].value) == (label, code))
        assert item[2].value == 'тыс. UZS'
        assert item[3].value == value and item[3].data_type == 'n'
        assert book.sheetnames == ['Финансы']


def test_odmp_fund_preserves_fractional_amounts_in_csv_and_excel():
    data = json.loads(Path('tests/fixtures/financial_columns/odmp_export_matrix.json').read_text(encoding='utf-8'))
    content, _ = export(data, 'csv', layout='table')
    table = list(csv.reader(io.StringIO(content.decode('utf-8-sig')), delimiter=';'))
    assert table[0][3:] == ['2024', '2025', '2026 · 9M']
    assert table[1][3:] == ['10466040,15', '16084985,36', '15659261,18']
    assert table[2][-1] == '-288401,4'
    content, _ = export(data, 'xlsx', layout='table')
    sheet = load_workbook(io.BytesIO(content)).active
    assert [c.value for c in sheet[6]][3:] == [10466040.15, 16084985.36, 15659261.18]
    assert sheet['F7'].value == -288401.4
    assert sheet['F7'].data_type == 'n'


@pytest.mark.parametrize('tab', ['summary', 'original'])
@pytest.mark.parametrize('lang,title,headers,unit,source_title', [
    ('ru', 'Финансы', ['Показатель', 'Код', 'Единица'], 'тыс. UZS', 'Источники'),
    ('uz', 'Moliya', ['Ko‘rsatkich', 'Kod', 'Birlik'], 'ming UZS', 'Manbalar'),
    ('en', 'Financials', ['Metric', 'Code', 'Unit'], 'thousands UZS', 'Sources'),
])
def test_biok_table_download_has_only_financials_with_periods_and_numeric_amounts(
        biok, monkeypatch, tab, lang, title, headers, unit, source_title):
    from financial_columns import service
    from financial_columns.presentation import select_statement
    monkeypatch.setattr(service, 'load', lambda ticker, **kwargs: select_statement(biok, kwargs['statement']))
    app = FastAPI()
    app.include_router(router)
    response = TestClient(app).get(
        f'/api/company/BIOK/financials/columns.xlsx?layout=table&tab={tab}&statement=income&lang={lang}')
    assert response.status_code == 200
    book = load_workbook(io.BytesIO(response.content))
    sheet = book.active
    assert book.sheetnames == [title]
    assert source_title not in sheet['A3'].value
    assert [c.value for c in sheet[5]] == [*headers, '2024', '2025', '2026 · 9M']
    assert [c.value for c in sheet[6]] == ['Чистая выручка от реализации', '010', unit, 147678236, 142434170, 112957111]
    assert [c.value for c in sheet[7]][3:] == [-20714060, -18645393, -11675525]
    assert sheet['D7'].data_type == 'n'
    assert sheet.freeze_panes == 'D6'
    assert sheet.auto_filter.ref == ('A5:F7' if tab == 'summary' else 'A5:F8')
    assert 'report_id=5302' in sheet['D7'].comment.text


def test_biok_csv_matches_russian_excel_separator_and_preserves_cyrillic(biok):
    content, media = export(biok, 'csv', layout='table', lang='ru', tab='original', from_year=2025, query='Расходы периода')
    assert content.startswith(b'\xef\xbb\xbf')
    assert not content.decode('utf-8-sig').startswith('sep=')  # Excel drops Unicode detection with this directive.
    assert media == 'text/csv; charset=utf-8'
    rows = list(csv.reader(io.StringIO(content.decode('utf-8-sig')), delimiter=';'))
    assert [row[:5] for row in rows] == [['Показатель', 'Код', 'Единица', '2025', '2026 · 9M'],
                    ['Расходы периода', '040', 'тыс. UZS', '-18645393', '-11675525']]


def test_table_retains_zero_and_missing_and_does_not_execute_source_labels(biok):
    row = biok['rows'][2]
    row['label'] = '=HYPERLINK("https://example.test", "test")'
    row['cells']['2025'].update(value=None, quality='missing')
    row['cells']['2026-09-30'].update(value='99', quality='blocked')
    content, _ = export(biok, 'xlsx', layout='table', tab='original', query='interest_income', lang='en')
    book = load_workbook(io.BytesIO(content))
    sheet = book.active
    assert sheet['A6'].value == row['label'] and sheet['A6'].data_type == 's'
    assert sheet['D6'].value == 0 and sheet['D6'].data_type == 'n'
    assert sheet['E6'].value is None and sheet['F6'].value == 99
    assert sheet['F6'].comment and 'blocked' in sheet['F6'].comment.text
    assert sheet['F6'].fill.fgColor.rgb == '00FFF0C2'
    content, _ = export(biok, 'csv', layout='table', tab='original', query='interest_income')
    assert "'=HYPERLINK" in content.decode('utf-8-sig')


def test_biok_borrowing_components_stay_separate_in_the_same_period_columns(biok):
    content, _ = export(biok, 'xlsx', layout='table', tab='summary', query='Банковские кредиты', from_year=2025)
    rows = list(load_workbook(io.BytesIO(content)).active.values)[5:]
    assert [r[1] for r in rows] == ['570', '580', '730', '740']
    assert [r[3:] for r in rows] == [(2454390, 1453393), (0, 0), (7694292, 2852716), (0, 0)]


def test_ratio_export_does_not_mix_in_statements_or_shareholders(biok):
    biok['ratios'] = [{'id':'roe', 'metric_id':'roe', 'label':'ROE', 'unit':'percent',
                      'cells': {'2025': {'value':'12.5', 'quality':'warn', 'reason':'ANNUALIZED'}}}]
    biok['shareholders'] = [{'name':'An owner','share':'59','date':'2025-12-31'}]
    content, _ = export(biok, 'xlsx', layout='table', tab='ratios', lang='en', from_year=2025)
    sheet = load_workbook(io.BytesIO(content)).active
    assert sheet.max_row == 6
    assert [c.value for c in sheet[6]] == ['ROE', None, '%', 12.5, None]
    assert sheet['D6'].comment and 'ANNUALIZED' in sheet['D6'].comment.text


@pytest.mark.parametrize('lang,separator,value', [('ru',';','12,5'), ('uz',';','12,5'), ('en',',','12.5')])
def test_csv_uses_the_language_number_and_column_separators(biok, lang, separator, value):
    biok['rows'][0]['cells']['2024']['value'] = '12.5'
    content, _ = export(biok, 'csv', layout='table', tab='original', query='revenue', lang=lang)
    rows = list(csv.reader(io.StringIO(content.decode('utf-8-sig')), delimiter=separator))
    assert rows[1][3] == value
    assert len(rows[1]) == 6


@pytest.mark.parametrize('value,expected,kind', [
    ('-20714060', -20714060, 'n'), ('123456789012345', 123456789012345, 'n'),
    ('1234567890123456', '1234567890123456', 's'), ('NaN', None, 'n'), ('Infinity', None, 'n'),
])
def test_numeric_cells_do_not_lose_precision_or_export_nonfinite_numbers(biok, value, expected, kind):
    biok['rows'][0]['cells']['2024']['value'] = value
    content, _ = export(biok, 'xlsx', layout='table', tab='original', query='revenue')
    cell = load_workbook(io.BytesIO(content)).active['D6']
    assert cell.value == expected
    if expected is not None:
        assert cell.data_type == kind
    if kind == 'n' and expected is not None:
        assert '.' not in cell.number_format  # Excel must not show a dangling decimal separator on integers.


def test_company_reported_ratios_keep_their_period_table_without_a_source_sheet(biok):
    biok['published_ratios'] = [{'field':'roe', 'period':'2025', 'value':'12.5', 'unit':'%',
                                'source_url':'https://openinfo.uz/reports/5302'}]
    content, _ = export(biok, 'xlsx', layout='table', tab='ratios', lang='en')
    book = load_workbook(io.BytesIO(content))
    assert book['Reported ratios']['D5'].value == '2025'
    assert book['Reported ratios']['D6'].value == 12.5
    assert book.sheetnames == ['Financials', 'Reported ratios']
    assert 'Sources' not in book['Reported ratios']['A3'].value
    assert 'https://openinfo.uz/reports/5302' in book['Reported ratios']['D6'].comment.text


@pytest.mark.parametrize('parameter', ['layout=wrong', 'tab=owners', 'lang=xx', 'from_year=abc'])
def test_export_rejects_unknown_table_options(parameter):
    app = FastAPI()
    app.include_router(router)
    assert TestClient(app).get('/api/company/BIOK/financials/columns.xlsx?' + parameter).status_code == 422


def test_csv_names_the_amounts_the_report_contradicts(biok):  # GRBK 2021: a CSV has no yellow cell
    export_ = lambda lang: list(csv.reader(io.StringIO(export(biok, 'csv', layout='table', lang=lang, tab='original', from_year=2025, query='')[0].decode('utf-8-sig')), delimiter=';' if lang == 'ru' else ','))
    for r in biok['rows']:
        for cell in r['cells'].values():
            cell.update(quality='valid', reason=None)
    assert all('Примечание' not in row for row in export_('ru')), 'a table with nothing to say has no such column'
    row = next(r for r in biok['rows'] if r['cells'].get('2025', {}).get('value') is not None)
    row['cells']['2025'].update(quality='blocked', reason='SOURCE_BALANCE_MISMATCH')
    head, *rows = export_('ru')
    noted = [r for r in rows if r[-1]]
    assert head[-1] == 'Примечание' and [r[-1] for r in noted] == ['2025: сумма как в отчёте, строки отчёта не сходятся'] and all(len(r) == len(head) for r in rows)
