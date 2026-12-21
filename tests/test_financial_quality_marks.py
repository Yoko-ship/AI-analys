"""A doubtful figure is marked «?», not shown as sure (ТЗ v2 §5).

UZHM's 2025 revenue and profit repeat 2024's to the sum (245.6 bn, 6.92 bn):
a filing copied forward. JASM's 2018 revenue is 8.9× its 2017. MXUS's other
operating income exceeds its revenue four years running. Each is kept, marked,
and no growth is formed from it.
"""
from server.company import quality_marks

bn = 1_000_000_000


def money(values):
    return {'unit': 'UZS', 'money': True, 'values': values}


def test_a_figure_copied_from_the_previous_year_is_marked():
    series = {'net_revenue': money({'2023': 118.32 * bn, '2024': 245.6 * bn, '2025': 245.6 * bn}),
              'roe': {'unit': '%', 'values': {'2024': 5.0, '2025': 5.0}}}
    assert quality_marks.marks(series) == {'net_revenue': {'2025': 'REPEATED_VALUE'}}


def test_a_size_line_that_jumps_eightfold_is_marked_and_a_profit_swing_is_not():
    series = {'net_revenue': money({'2017': 3 * bn, '2018': 27 * bn, '2019': 30 * bn}),
              'net_profit': money({'2017': 0.01 * bn, '2018': 2 * bn})}
    assert quality_marks.marks(series) == {'net_revenue': {'2018': 'JUMP'}}


def test_quarters_compare_with_the_quarter_before():
    series = {'total_assets': money({'2024Q2': 50 * bn, '2024Q3': 50 * bn, '2025Q1': 51 * bn, '2024Q4': 51 * bn})}
    assert quality_marks.marks(series) == {'total_assets': {'2024Q3': 'REPEATED_VALUE', '2025Q1': 'REPEATED_VALUE'}}


def test_other_income_above_revenue_is_marked():
    series = {'net_revenue': money({'2023': 2 * bn}), 'other_operating_income': money({'2023': 5 * bn})}
    assert quality_marks.marks(series) == {'other_operating_income': {'2023': 'OTHER_ABOVE_REVENUE'}}


def test_the_endpoint_carries_the_marks(monkeypatch):
    import asyncio
    from server.company import financials

    async def raw(*args):
        return {'ok': True, 'standard': 'NSBU', 'freq': 'annual', 'periods': ['2025', '2024'], 'data_gaps': [],
                'series': {'net_revenue': money({'2024': 245.6 * bn, '2025': 245.6 * bn})}}
    monkeypatch.setattr(financials, '_financial_series', raw)
    monkeypatch.setattr(financials, '_sector_presentation', lambda data, ticker: data)
    result = asyncio.run(financials.financial_series('UZHM', 'annual'))
    assert result['series']['net_revenue']['warnings'] == {'2025': 'REPEATED_VALUE'}


def test_two_sibling_lines_with_one_value_are_withheld():
    """ТЗ v2 §5 «Строки перепутаны»: DRBK's 2021 demand and term deposits are
    both 619.67 bn — one line copied into the other. Across the 101 local
    issuers' annual and quarterly tables it is the only such pair; a parent
    equal to its only child (gross profit = revenue, net = pre-tax profit) is
    not a sibling pair and stays."""
    series = {'demand_deposits': money({'2020': 570.1 * bn, '2021': 619.667159 * bn}),
              'term_deposits': money({'2020': 337.2 * bn, '2021': 619.667159 * bn}),
              'customer_funds': money({'2021': 619.667159 * bn}),
              'net_profit': money({'2021': 5 * bn}), 'profit_before_tax': money({'2021': 5 * bn})}
    data = {'periods': ['2021', '2020'], 'series': series,
            'data_gaps': [{'period': '2021', 'code': 'FALSE_ZERO', 'fields': ['savings_deposits']}]}
    quality_marks.apply(data)
    assert '2021' not in series['demand_deposits']['values'] and '2021' not in series['term_deposits']['values']
    assert series['customer_funds']['values'] == {'2021': 619.667159 * bn}
    assert series['net_profit']['values'] == {'2021': 5 * bn}
    assert {'period': '2021', 'code': 'LINES_COPIED', 'fields': ['demand_deposits', 'term_deposits']} in data['data_gaps']


thousand = 1_000


def balance(assets, equity, liabilities, period='2024', **ratios):
    series = {'total_assets': money({period: assets * thousand}),
              'total_equity': money({period: equity * thousand}),
              'total_liabilities': money({period: liabilities * thousand})}
    for name, value in ratios.items():
        series[name] = {'unit': '%', 'money': False, 'values': {period: value}}
    return {'periods': [period], 'series': series, 'data_gaps': []}


def test_a_filed_balance_whose_sides_disagree_is_withheld_with_its_ratios():
    """BIOK's 2024 annual (Openinfo report 5494) states «Всего по активу» 400 =
    94 799 303 thousand — 2023's figure — and «Всего по пассиву» 780 = 480 +
    770 = 111 178 602 + 26 207 266 = 137 385 868. Which side is right the
    filing cannot say, so none of the three totals is shown as a figure, nor
    a ratio struck on them; the note names the lines."""
    data = balance(94_799_303, 111_178_602, 26_207_266, roa=33.7, debt_ratio=27.6, net_margin=13.4)
    quality_marks.apply(data)
    series = data['series']
    for field in ('total_assets', 'total_equity', 'total_liabilities', 'roa', 'debt_ratio'):
        assert '2024' not in series[field]['values'], field
    assert series['net_margin']['values'] == {'2024': 13.4}
    gap = next(g for g in data['data_gaps'] if g['code'] == 'BALANCE_MISMATCH')
    assert gap['period'] == '2024'
    assert gap['fields'] == ['total_assets', 'total_equity', 'total_liabilities']
    assert gap['assets'] == 94_799_303 * thousand
    assert gap['equity_and_liabilities'] == 137_385_868 * thousand


def test_a_two_billion_gap_is_a_mismatch_too():
    """BNGP 2018 (report 2708): 400 = 780 = 107 889 274 thousand, while 480 +
    770 = 86 417 229 + 23 437 056 = 109 854 285 — 1.8% of the balance."""
    data = balance(107_889_274, 86_417_229, 23_437_056, period='2018')
    quality_marks.apply(data)
    assert not data['series']['total_assets']['values']
    assert [g['code'] for g in data['data_gaps']] == ['BALANCE_MISMATCH']


def test_rounding_of_a_bank_balance_is_not_a_mismatch():
    """GRBK 2025: assets 4 358 519 496 against 4 358 547 thousand-odd on the
    other side (−28 million UZS, 0.0006%), DRBK 2023: −484 million on 6.13
    trillion. Lines rounded one by one, not a broken balance; MXUS 2023 adds
    up to the thousand."""
    for assets, equity, liabilities in [(4_358_519_496, 552_060_543, 3_806_486_953),
                                        (6_130_029_000, 820_000_000, 5_310_513_000),
                                        (15_120_055.9, 12_369_498.6, 2_750_557.3)]:
        data = balance(assets, equity, liabilities)
        quality_marks.apply(data)
        assert data['series']['total_assets']['values'] == {'2024': assets * thousand}
        assert not data['data_gaps']


def test_a_balance_missing_a_side_is_not_judged():
    data = balance(94_799_303, 111_178_602, 26_207_266)
    del data['series']['total_liabilities']
    quality_marks.apply(data)
    assert data['series']['total_assets']['values'] == {'2024': 94_799_303 * thousand}
    assert not data['data_gaps']


def _biok(monkeypatch, tmp_path, opening_equity):
    import asyncio
    from catalogue import financial_store
    from catalogue.storage import get_catalog_conn
    from server.company import financials

    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'biok.db'))
    c = get_catalog_conn()
    with c:
        c.execute("INSERT INTO catalog_companies(ticker,company_name,org_id) VALUES ('BIOK','Biokimyo','396')")
    c.close()
    financial_store.upsert_financials_cache('BIOK', 'NSBU', 2024, 0, {
        'revenue': 238093340, 'net_income': 31978705, 'total_assets': 94799303,
        'total_equity': 111178602, 'total_liabilities': 26207266,
        'balance': {'assets_end': 94799303, 'equity_end': 111178602}})
    financial_store.upsert_financials_cache('BIOK', 'NSBU', 2025, 1, {
        'total_assets': 138999125, 'total_equity': 114650987, 'total_liabilities': 24348138,
        'balance': {'assets_start': 137385868, 'equity_start': opening_equity}})
    return asyncio.run(financials.financial_series('BIOK'))


def test_the_finance_table_names_the_filing_whose_opening_settled_the_assets(monkeypatch, tmp_path):
    result = _biok(monkeypatch, tmp_path, 111178602)
    assert result['series']['total_assets']['values']['2024'] == 137385868 * thousand
    assert result['series']['total_equity']['values']['2024'] == 111178602 * thousand
    note = next(g for g in result['data_gaps'] if g['code'] == 'ASSETS_FROM_NEXT_OPENING')
    assert note == {'period': '2024', 'code': 'ASSETS_FROM_NEXT_OPENING', 'fields': ['total_assets'],
                    'severity': 'info', 'filed_value': 94799303 * thousand, 'source_periods': ['2025Q1']}
    assert not any(g['code'] == 'BALANCE_MISMATCH' for g in result['data_gaps'])


def test_the_finance_table_withholds_a_balance_no_later_filing_settles(monkeypatch, tmp_path):
    result = _biok(monkeypatch, tmp_path, 111178000)
    assert '2024' not in result['series']['total_assets']['values']
    assert '2024' not in result['series'].get('roa', {}).get('values', {})
    assert result['series']['net_profit']['values']['2024'] == 31978705 * thousand
    assert any(g['code'] == 'BALANCE_MISMATCH' and g['period'] == '2024' for g in result['data_gaps'])


def test_ratios_the_source_built_on_the_replaced_assets_are_withheld():
    # BIOK 2024: the feed's ROA 33.73% and debt ratio 27.64% divide by the
    # filed 94 799 303; on the settled 137 385 868 they would be 23.28% and
    # 19.08%. ROE does not use assets and stays.
    data = balance(137_385_868, 111_178_602, 26_207_266)
    data['series'].update({name: {'unit': '%', 'values': {'2024': value}} for name, value in
                           (('roa', 33.73), ('debt_ratio', 27.64), ('roe', 46.62))})
    data['data_gaps'] = [{'period': '2024', 'code': 'ASSETS_FROM_NEXT_OPENING', 'fields': ['total_assets'],
                          'filed_value': 94_799_303 * thousand, 'source_periods': ['2025Q1', '2025Q3']}]
    quality_marks.apply(data)
    assert data['series']['roa']['values'] == {}
    assert data['series']['debt_ratio']['values'] == {}
    assert data['series']['roe']['values'] == {'2024': 46.62}
    assert data['series']['total_assets']['values'] == {'2024': 137_385_868 * thousand}
    note = next(g for g in data['data_gaps'] if g['code'] == 'RATIO_ON_REPLACED_ASSETS')
    assert note == {'period': '2024', 'code': 'RATIO_ON_REPLACED_ASSETS', 'fields': ['roa', 'debt_ratio']}


def test_a_balance_without_a_replaced_total_keeps_its_ratios():
    data = balance(137_385_868, 111_178_602, 26_207_266)
    data['series']['roa'] = {'unit': '%', 'values': {'2024': 23.28}}
    quality_marks.apply(data)
    assert data['series']['roa']['values'] == {'2024': 23.28}
    assert not data['data_gaps']


def test_the_passport_of_a_settled_total_names_the_opening_not_the_filed_cell(monkeypatch, tmp_path):
    import asyncio
    from server.company import financials

    _biok(monkeypatch, tmp_path, 111178602)
    passport = asyncio.run(financials.financial_passport('BIOK', '2024', 'total_assets'))
    assert passport['status'] == 'NEXT_OPENING'
    assert passport['value'] == 137385868 * thousand
    assert passport['filed_value'] == 94799303 * thousand
    assert passport['source_periods'] == ['2025Q1']
    # A total the filing settles itself keeps its ordinary passport.
    other = asyncio.run(financials.financial_passport('BIOK', '2024', 'total_equity'))
    assert other['status'] != 'NEXT_OPENING'


def anor_bank(scale_2021=1):
    # Anor Bank's NSBU annuals on Openinfo (thousands of UZS): 2020 (report
    # 200) is its opening year, 2021 (report 254) its first full one.
    k = 1000
    year_2021 = {'total_assets': 1124935038, 'total_liabilities': 937857956, 'total_equity': 187077082,
                 'interest_income': 88707841, 'net_revenue': 132125115, 'operating_expenses': 66660638}
    year_2020 = {'total_assets': 106061691, 'total_liabilities': 5939967, 'total_equity': 100121724,
                 'interest_income': 3470014, 'net_revenue': 5242815, 'operating_expenses': 4708299}
    return {field: money({'2020': year_2020[field] * k, '2021': year_2021[field] * k * scale_2021})
            for field in year_2021}


def test_a_bank_that_grew_on_new_funding_is_not_a_units_suspicion():
    # Anor Bank's assets grew 10.6× in 2021 on deposits (liabilities 158×),
    # its equity 1.9×, and both years balance: growth, not a misread unit.
    assert quality_marks.marks(anor_bank()) == {}


def test_a_statement_rescaled_whole_is_still_marked():
    # The same year read in units instead of thousands moves equity with
    # everything else: every size line stays marked.
    marked = quality_marks.marks(anor_bank(scale_2021=1000))
    assert set(marked) == {'total_assets', 'total_liabilities', 'total_equity', 'interest_income',
                           'net_revenue', 'operating_expenses'}


def test_a_jump_without_a_balance_to_confirm_growth_is_still_marked():
    # ALKB's 2025 liabilities of 2 768 066 bn beside 2024's 20 169 bn, with
    # no 2025 asset total to weigh them against.
    series = anor_bank()
    del series['total_assets']['values']['2021']
    assert '2021' in quality_marks.marks(series)['interest_income']
    # Nor when a side of the balance does not add up (BIOK 2024).
    series = anor_bank()
    series['total_liabilities']['values']['2021'] *= 1.3
    assert '2021' in quality_marks.marks(series)['interest_income']


def test_an_income_line_that_jumps_while_the_bank_holds_still_is_marked():
    # A single misread line in a year whose balance did not grow.
    series = anor_bank()
    for field in ('total_assets', 'total_liabilities', 'total_equity'):
        series[field]['values']['2021'] = series[field]['values']['2020']
    assert '2021' in quality_marks.marks(series)['interest_income']
