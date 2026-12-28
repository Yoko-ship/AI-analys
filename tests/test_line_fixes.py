"""Corrections of single filing lines that ship with the code (config/reviewed_line_fixes.json).

UZMK's nine months of 2026 (Openinfo quarter report 19077) carry in line 020
the cost of the same months of 2025, 3 847 324 463: with it the filing's own
revenue less gross profit is 640 bn off, so revenue, cost and gross profit were
all refused. The reviewed cost is 4 487 945 129, which is what
010 − 030 leaves. The correction is data; the filing stays as it was stored.
"""
import copy
import json

import pytest

from catalogue import snapshots
from financial_analysis import sector_inputs
from financial_columns import commercial_history, exports, line_fixes, service, source_store
from server.catalog import filing_checks, issuer_quarters, issuer_service, issuer_view, peer_pack
from server.company import financials

URL = 'https://new-api.openinfo.uz/api/v2/reports/export-excel/?report_type=quarter&org_type=jsc&report_id={}&lang=ru'
FILED, COST = -3847324463, -4487945129
LABELS = {
    '010': 'Чистая выручка от реализации продукции (товаров, работ и услуг)',
    '020': 'Себестоимость реализованной продукции (товаров, работ и услуг)',
    '030': 'Валовая прибыль (убыток) от реализации продукции (товаров, работ и услуг) (стр.010-020)',
    '040': 'Расходы периода, всего (стр.050+060+070+080), в том числе:',
    '090': 'Прочие доходы от основной деятельности',
    '100': 'Прибыль (убыток) от основной деятельности (стр.030-040+090)',
    '240': 'Прибыль (убыток) до уплаты налога на прибыль (стр.220+/-230)',
    '250': 'Налог на прибыль', '260': 'Прочие налоги и другие обязательные платежи от прибыли',
    '270': 'Чистая прибыль (убыток) отчетного периода (стр.240-250-260)',
}
# Thousands of sum, costs below zero, as Openinfo gives them.
NINE_2026 = dict(zip(LABELS, (5430335106, FILED, 942389976, -353346812, 10363795, 599406959, 701177096, -109244591, 0, 591932505)))
NINE_2025 = dict(zip(LABELS, (4653016516, FILED, 805692053, -470901723, 245215260, 580005590, 219994018, -31143629, 0, 188850389)))
YEAR_2024 = dict(zip(LABELS, (7441060978, -6048288917, 1392772061, -738701229, 83873038, 737943871, 412353124, -64278292, 0, 348074832)))
YEAR_2025 = dict(zip(LABELS, (6095213275, -5018862167, 1076351107, -581178587, 302563501, 797736022, 330377558, -64278292, 0, 284061318)))
HALF_2026 = dict(zip(LABELS, (3205904736, -2621090650, 584814086, -216609786, 5301054, 373505355, 375302904, -59415803, 0, 315887100)))


def book(now, before, report):
    def pair(v):
        return [v, 0] if v >= 0 else [0, -v]
    rows = [{'row': 1, 'cells': ['Единица измерения', 'тыс.сум']}]
    rows += [{'row': n, 'cells': [label, int(code), *(pair(before[code]) if before else [None, None]), *pair(now[code])]}
             for n, (code, label) in enumerate(LABELS.items(), 5)]
    return {'sheets': [{'sheet': 'Отчет о финансовых результатах', 'source_rows': rows,
                        'table_rows': [{'row': r['row'], 'label': r['cells'][0], 'source_cells': r['cells']} for r in rows[1:]]}],
            'source_url': URL.format(report), 'source_coverage': {'complete': True, 'issues': []}}


def record(now, before, year, quarter, report, issuer='383', ticker='UZMK'):
    source_store.record_nsbu(ticker=ticker, issuer_id=issuer, year=year, quarter=quarter, template='industry',
                             data={'ok': True, 'income': book(now, before, report)},
                             urls={'excel_url': URL.format(report), 'published_at': f'{year}-10-28'})


@pytest.fixture
def store(tmp_path, monkeypatch):
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))
    from catalogue.storage import get_catalog_conn
    with get_catalog_conn() as conn:
        conn.execute("INSERT INTO catalog_companies(ticker,company_name,org_id) VALUES ('UZMK','O‘zmetkombinat AJ','383')")
    snapshots.clear_parsed_forms()
    return tmp_path


@pytest.fixture
def uzmk(store):
    record(NINE_2025, NINE_2025, 2025, 3, 15001)
    record(YEAR_2025, YEAR_2024, 2025, 0, 6187)
    record(HALF_2026, None, 2026, 2, 18001)
    record(NINE_2026, NINE_2025, 2026, 3, 19077)


def cost(end, issuer='383'):
    [doc] = source_store.read(issuer, standard='NSBU', scope='separate', period_end=end)
    return next(r for r in doc['rows'] if r['source_code'] == '020')['current']


def test_the_repeated_cost_is_read_as_corrected_and_says_what_was_filed(uzmk):
    got = cost('2026-09-30')
    assert (got['value'], got['filed_value'], got['filed_reason']) == (str(COST), str(FILED), 'PRIOR_YEAR_COST')
    # The same amount is right where it belongs: a year earlier.
    assert cost('2025-09-30')['value'] == str(FILED) and 'filed_value' not in cost('2025-09-30')


def test_only_that_filing_of_that_issuer_is_corrected(store):
    record(NINE_2026, NINE_2025, 2026, 3, 19077, issuer='384', ticker='OTHR')
    assert cost('2026-09-30', '384')['value'] == str(FILED)
    # Filed again with another cost, the report is read as it is.
    record({**NINE_2026, '020': -4487945130}, NINE_2025, 2026, 3, 19500)
    assert cost('2026-09-30')['value'] == '-4487945130' and 'filed_value' not in cost('2026-09-30')


def test_the_stored_filing_is_as_filed_and_reading_writes_nothing(uzmk):
    from catalogue.storage import get_catalog_conn
    conn = get_catalog_conn()
    try:
        cost('2026-09-30')
        assert conn.execute("SELECT COUNT(*) AS n FROM catalog_state WHERE key LIKE 'linefix:%'").fetchone()['n'] == 0
        stored = [json.loads(r['payload_json']) for r in conn.execute("SELECT payload_json FROM financial_form_versions WHERE period_end='2026-09-30'")]
    finally:
        conn.close()
    assert [r['current']['value'] for r in stored[0]['rows'] if r['source_code'] == '020'] == [str(FILED)]


def test_a_filing_read_by_its_own_address_has_the_same_cost(uzmk):
    [doc] = source_store.read_filing_version('383', 'separate', '2026-09-30', {'excel_url': URL.format(19077), 'published_at': '2026-10-28'})
    assert next(r for r in doc['rows'] if r['source_code'] == '020')['current']['value'] == str(COST)


def test_the_administrators_correction_of_the_line_wins_and_his_undo_leaves_the_register(uzmk):
    line_fixes.put('383', '2026-09-30', {'F2:020': {'filed': FILED, 'value': -4500000000}}, 'owner', 'по письму эмитента')
    assert cost('2026-09-30')['value'] == '-4500000000' and 'filed_reason' not in cost('2026-09-30')
    # Another line of the filing corrected by hand does not copy the register into the database.
    line_fixes.drop('383', '2026-09-30')
    held = line_fixes.put('383', '2026-09-30', {'F2:250': {'filed': -109244591, 'value': -109244592}}, 'owner', 'x')
    assert set(held) == {'F2:250'}
    assert set(line_fixes.of('383', '2026-09-30')) == {'F2:020', 'F2:250'}
    line_fixes.drop('383', '2026-09-30')
    assert cost('2026-09-30')['value'] == str(COST)


GOOD = {'issuer_id': '383', 'ticker': 'UZMK', 'period_end': '2026-09-30', 'line': 'F2:020', 'filed': FILED, 'value': COST,
        'reason': 'PRIOR_YEAR_COST', 'source_url': URL.format(19077), 'note': 'x'}


@pytest.mark.parametrize('records', [
    [GOOD, GOOD], [{**GOOD, 'value': '4487945129'}], [{**GOOD, 'filed': True}], [{**GOOD, 'value': float('nan')}], [{**GOOD, 'period_end': '2026Q3'}],
    [{**GOOD, 'line': '020'}], [{**GOOD, 'issuer_id': ''}], [{**GOOD, 'source_url': None}], [{**GOOD, 'reason': None}],
    [{k: v for k, v in GOOD.items() if k != 'filed'}]])
def test_a_malformed_or_repeated_entry_is_refused(tmp_path, records):
    path = tmp_path / 'fixes.json'
    path.write_text(json.dumps({'records': records}), encoding='utf-8')
    with pytest.raises(ValueError):
        line_fixes.load_register(path)


def test_the_shipped_register_is_sound():
    held = line_fixes.load_register(line_fixes.REGISTER)
    assert held['383:2026-09-30']['F2:020']['value'] == COST


# ------------------------------------------------------------- the pages
@pytest.mark.parametrize('unified', [False, True])
def test_the_issuer_page_draws_the_period_and_names_the_correction(uzmk, monkeypatch, unified):
    monkeypatch.setattr(issuer_service.switches, 'unified', lambda: unified)
    co, _ = issuer_service.own_issuer('UZMK')
    view, j = issuer_view.statement_view(co), co.grid['index']['asof:2026-09-30']
    assert [view['lines'][c][j] for c in ('F2010', 'F2020', 'F2030')] == [pytest.approx(x) for x in (5430335.106, -4487945.129, 942389.976)]
    assert not any(row[j] for row in view['asFiled'].values())
    assert view['corrected'] == {'F2020': [{'filed': pytest.approx(-3847324.463), 'reason': 'PRIOR_YEAR_COST'} if i == j else None
                                           for i in range(co.grid['n'])]}
    hist = view['hist'][j]
    if unified:
        # The indicators' column covers twelve months. The profit of 2025 is refused, so by the rule
        # (unified.periods) it stands on 2024 and says so; the correction does not change that.
        assert co.twelve['base']['year'] == 2024 and hist['gm'] == pytest.approx(18.717, abs=.001)
        assert co.twelve['metrics']['gm']['marks'] == ['old_year']
    else:
        assert (hist['gm'], hist['om'], hist['nm']) == (pytest.approx(17.354, abs=.001), pytest.approx(11.038, abs=.001), pytest.approx(10.900, abs=.001))
    # The bridge of the nine months: each step as a share of their own revenue.
    shares = {x['l']: x['share'] for x in view['pl'][j]['bridge']['segs']}
    assert (shares['Себестоимость'], shares['Валовая прибыль']) == (pytest.approx(-82.646, abs=.001), pytest.approx(17.354, abs=.001))
    assert view['asFiled']['F2270'][j - 1] == {'v': pytest.approx(284061.318), 'reason': 'SOURCE_NET_PROFIT_MISMATCH'}, '2025 is refused as before'
    assert 'withheld' not in view['pl'][j] and 'error' not in view['pl'][j]['flow']
    usd = issuer_view.convert_view(view, [{'flow': 12_000.0, 'stock': 13_000.0}] * co.grid['n'])
    assert usd['corrected']['F2020'][j] == {'filed': pytest.approx(-3847324.463 / 12_000), 'reason': 'PRIOR_YEAR_COST'}
    assert issuer_view.convert_view(view, [None] * co.grid['n'])['corrected']['F2020'][j] is None


def test_the_third_quarter_is_struck_from_the_corrected_total(uzmk):
    view = issuer_service.quarters('UZMK')
    i = view['keys'].index('2026-09-30')
    assert view['lines']['F2020'][i] == pytest.approx((COST + 2621090650) / 1000)
    assert not any(row[i] for row in view['asFiled'].values())
    assert view['withdrawn'] == [] and set(view['corrected']) == {'F2020'}
    assert view['corrected']['F2020'][i] == {'filed': pytest.approx((FILED + 2621090650) / 1000), 'reason': 'PRIOR_YEAR_COST', 'calc': True}
    assert [x for k, x in enumerate(view['corrected']['F2020']) if k != i] == [None] * (len(view['keys']) - 1)
    usd = issuer_quarters.convert(view, [{'flow': 10.0, 'stock': 20.0}] * len(view['keys']))
    assert usd['corrected']['F2020'][i]['filed'] == pytest.approx((FILED + 2621090650) / 10_000)


def test_a_quarters_cell_does_not_carry_the_running_totals_filed_amount(uzmk):
    rows = service.load('UZMK', view='full', freq='quarter', scope='separate')['rows']
    cell = next(r for r in rows if r['id'] == 'F2:020')['cells']['2026-09-30']
    assert cell['value'] == str(COST + 2621090650) and 'filed_value' not in cell and 'filed_reason' not in cell


def test_the_peers_and_the_data_check_read_the_same_cost(uzmk):
    from server.catalog.issuer_lines import read
    args = dict(form='NSBU', scope='separate', include_sources=False, include_ratios=False)
    columns, lines, refuted, _, _ = read('UZMK', 'industry', peer_pack.load_columns('UZMK', view='template', **args), peer_pack.load_columns('UZMK', view='full', **args))
    j = columns.index('asof:2026-09-30')
    assert lines['F2:020'][j] == COST and not any(row[j] is not None for row in refuted.values())
    [doc] = source_store.read('383', standard='NSBU', scope='separate', period_end='2026-09-30')
    balance = {'source_form': 'F1', 'source_code': '400', 'metric_id': 'total_assets', 'current': {'value': '13940896000', 'quality': 'valid'}}
    codes = lambda d: [(f['code'], f['line']) for f in filing_checks.check_filing({**d, 'rows': [balance, *d['rows']]}) if f['col'] == 'current']
    assert ('filing_sum', '030') not in codes(doc)
    raw = copy.deepcopy(doc)
    next(r for r in raw['rows'] if r['source_code'] == '020')['current']['value'] = str(FILED)
    assert ('filing_sum', '030') in codes(raw), 'the check does judge the line'


def test_the_company_page_takes_the_cost_and_says_what_the_report_gives(uzmk):
    history = commercial_history.cells('383', ['2026Q3'])
    assert history['2026Q3']['cost_of_sales'] == -(COST + 2621090650) * 1000
    assert 'gross_profit' not in commercial_history.failed_periods(history).get('2026Q3', [])
    data = {'series': {}, 'periods': ['2026Q3'], 'freq': 'quarterly'}
    financials._commercial_income_statement(data, '383')
    assert data['data_gaps'] == [{'period': '2026Q3', 'code': 'LINE_CORRECTED', 'severity': 'info', 'fields': ['cost_of_sales'],
                                  'filed_value': -(FILED + 2621090650) * 1000, 'reason': 'PRIOR_YEAR_COST'}]


@pytest.mark.parametrize('lang, words', [('ru', 'Исправлено'), ('uz', 'Tuzatilgan'), ('en', 'Corrected')])
def test_the_downloaded_statement_says_it(uzmk, lang, words):
    import io
    from openpyxl import load_workbook
    payload = service.load('UZMK', view='template', scope='separate', statement='income', from_year=2020)
    data, _ = exports.export(payload, 'csv', layout='table', lang=lang, tab='original')
    row = next(line for line in data.decode('utf-8-sig').splitlines() if 'Себестоимость' in line)
    assert str(COST) in row and words in row and str(FILED) in row
    assert sum(words in line for line in data.decode('utf-8-sig').splitlines()) == 1
    data, _ = exports.export(payload, 'xlsx', layout='table', lang=lang, tab='original')
    notes = [c.comment.text for r in load_workbook(io.BytesIO(data)).active.iter_rows() for c in r if c.comment and words in c.comment.text]
    assert len(notes) == 1 and str(FILED) in notes[0]


# ------------------------------------------------------ the full analysis
def corrected_workbook(now, issuer='383', end='2026-09-30'):
    return line_fixes.on_workbook({'ok': True, 'income': book(now, NINE_2025, 19077)}, issuer, end)


def test_the_full_analysis_reads_the_corrected_cost_only_while_the_report_states_the_old_one(store):
    snapshot = {'organization_type': 'non_financial'}
    values, previous, _, lines = sector_inputs.prepare_inputs(snapshot, corrected_workbook(NINE_2026))
    assert float(values['cost_of_sales']) == -COST and float(previous['cost_of_sales']) == -FILED
    assert float(lines['form2:c020']['filed']) == -FILED
    values, *_ = sector_inputs.prepare_inputs(snapshot, corrected_workbook({**NINE_2026, '020': -4487945130}))
    assert float(values['cost_of_sales']) == 4487945130
    for other in (corrected_workbook(NINE_2026, issuer='384'), corrected_workbook(NINE_2025, end='2025-09-30')):
        assert float(sector_inputs.prepare_inputs(snapshot, other)[0]['cost_of_sales']) == -FILED


def test_the_analysis_says_the_line_was_corrected(store):
    from financial_analysis.sector_validation import corrected_notes
    *_, lines = sector_inputs.prepare_inputs({'organization_type': 'non_financial'}, corrected_workbook(NINE_2026))
    for lang in ('ru', 'uz', 'en'):
        [note] = corrected_notes(lines, lang)
        assert note['code'] == 'LINE_CORRECTED' and note['severity'] == 'info' and '020' in note['message']
    *_, lines = sector_inputs.prepare_inputs({'organization_type': 'non_financial'}, corrected_workbook(NINE_2025, end='2025-09-30'))
    assert corrected_notes(lines, 'ru') == []


def test_a_later_reports_comparison_takes_the_corrected_cost(store, monkeypatch):
    # Nine months of 2027 are compared with the report of 2026 where they carry no column of their own.
    import sector_report_service as reports
    row = {'period': '2026Q3', 'excel_url': URL.format(19077)}
    workbook = reports._earlier_workbook({'id': '383', 'ticker': 'UZMK'}, [row], '2026Q3',
                                         source_reader=lambda *a: {'ok': True, 'income': book(NINE_2026, NINE_2025, 19077)})
    assert float(reports._filed_lines(workbook, 'non_financial')['cost_of_sales']) == -COST


def test_a_corrected_line_does_not_hide_a_report_in_two_units(store):
    # The current column a hundred times too large and corrected, the comparison left as printed.
    from sector_report_service import _has_comparative_unit_conflict
    workbook = {'ok': True, 'income': book({**NINE_2026, '010': 543033510600}, {**NINE_2025, '010': 465301651600}, 19077)}
    snapshot = {'reviewed_correction_fields': ['revenue'], 'current_values': {'revenue': 5430335106}, 'previous_values': {'revenue': 4653016516}}
    assert _has_comparative_unit_conflict(snapshot, workbook)
    workbook['income']['line_fixes'] = {'c010': {'filed': 543033510600, 'value': 5430335106}}
    assert _has_comparative_unit_conflict(snapshot, workbook)


# -------------------------------------------------------- the kept answers
def test_a_changed_register_moves_the_keys_and_nothing_reads_the_file_again(store, monkeypatch, tmp_path):
    from catalogue import version
    before = version.read().key, version.reviews()
    monkeypatch.setattr(type(line_fixes.REGISTER), 'read_text', lambda *a, **k: pytest.fail('read once a process'))
    assert (version.read().key, version.reviews()) == before
    monkeypatch.undo()
    monkeypatch.setenv('CATALOG_DB_PATH', str(store / 'catalog.db'))
    path = tmp_path / 'fixes.json'
    path.write_text(json.dumps({'records': [{**GOOD, 'value': COST - 1}]}), encoding='utf-8')
    monkeypatch.setattr(line_fixes, 'REGISTER', path)
    line_fixes.register.cache_clear()
    try:
        after = version.read().key, version.reviews()
    finally:
        line_fixes.register.cache_clear()
    assert after[0] != before[0] and after[1] != before[1]
