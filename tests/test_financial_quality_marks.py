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
        'total_equity': 111178602, 'total_liabilities': 26207266, 'cash': 17443960,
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


def test_the_lines_of_a_replaced_asset_side_go_with_its_total(monkeypatch, tmp_path):
    """BIOK's 2024 annual repeats 2023's whole asset side, not just line
    400: its cash, 17 443 960 thousand, is 2023's to the thousand. Once the
    opening of 2025 shows that side was not 2024's, a line from it is not a
    2024 figure either — the page left it marked «?» as a possible copy."""
    result = _biok(monkeypatch, tmp_path, 111178602)
    assert '2024' not in result['series'].get('cash', {}).get('values', {})
    note = next(g for g in result['data_gaps'] if g['code'] == 'ASSET_SIDE_REJECTED')
    assert note == {'period': '2024', 'code': 'ASSET_SIDE_REJECTED', 'fields': ['cash'],
                    'filed_value': 94799303 * thousand}


def test_a_balance_no_later_filing_settles_keeps_its_cash(monkeypatch, tmp_path):
    """Unsettled, which side is wrong cannot be told: the totals go, an asset
    line stays as filed."""
    result = _biok(monkeypatch, tmp_path, 111178000)
    assert result['series']['cash']['values']['2024'] == 17443960 * thousand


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


def _years(**lines):
    """period → value per line, in thousands, as the page's series holds them."""
    series = {name: money({p: v * thousand for p, v in values.items()}) for name, values in lines.items()}
    periods = sorted({p for values in lines.values() for p in values}, reverse=True)
    return {'periods': periods, 'series': series, 'data_gaps': []}


def test_a_balance_repeating_the_year_before_is_withheld():
    """IPKY's 2021 annual (Openinfo report 18100, approved 30.06.2022) states
    «14. Итого активов» 6 956 685 328, «25. Итого обязательств» 5 765 513 851
    and «30. Итого собственного капитала» 1 191 171 477 thousand — to the
    thousand the balance of its 2020 annual (report 15587), while the two
    income statements differ (net profit 251.2 bn against 366.3 bn). A balance
    cannot stand still through a year of profit: the later filing repeats the
    earlier one's, so its totals, the ratios struck on them and a cash line
    that repeats too are withheld, and the note names the year repeated. A
    single «?» on each line said only that the filing «may be a copy»."""
    data = _years(total_assets={'2019': 5_327_477_102, '2020': 6_956_685_328, '2021': 6_956_685_328,
                                '2022': 12_972_823_879},
                  total_equity={'2019': 727_936_782, '2020': 1_191_171_477, '2021': 1_191_171_477,
                                '2022': 2_059_156_086},
                  total_liabilities={'2020': 5_765_513_851, '2021': 5_765_513_851},
                  cash={'2020': 410_000_000, '2021': 410_000_000},
                  net_profit={'2020': 251_187_495, '2021': 366_265_428})
    data['series']['roe'] = {'unit': '%', 'money': False, 'values': {'2020': 21.1, '2021': 30.7}}
    quality_marks.apply(data)
    series = data['series']
    for field in ('total_assets', 'total_equity', 'total_liabilities', 'cash', 'roe'):
        assert '2021' not in series[field]['values'], field
        assert '2020' in series[field]['values'], field
    assert series['net_profit']['values']['2021'] == 366_265_428 * thousand
    assert series['total_assets']['values']['2022'] == 12_972_823_879 * thousand
    note = next(g for g in data['data_gaps'] if g['code'] == 'BALANCE_REPEATED')
    assert note == {'period': '2021', 'code': 'BALANCE_REPEATED', 'source_period': '2020',
                    'fields': ['total_assets', 'total_equity', 'total_liabilities', 'cash']}
    # Nothing withheld is left marked «?».
    assert '2021' not in (series['total_assets'].get('warnings') or {})


def test_one_total_held_still_is_not_a_repeated_balance():
    """Equity can hold still for a year (no profit kept, no new capital) while
    assets move — MXUS's equity went 14 751 092 → 14 758 295 over 2021–22 —
    and assets can hold still while equity moves: neither is a copied
    balance. One line repeating keeps its «?» mark and stays."""
    data = _years(total_assets={'2021': 18_758_352, '2022': 18_766_100},
                  total_equity={'2021': 14_751_092, '2022': 14_751_092},
                  total_liabilities={'2021': 4_007_260, '2022': 4_015_008})
    quality_marks.apply(data)
    assert data['series']['total_equity']['values']['2022'] == 14_751_092 * thousand
    assert data['series']['total_equity']['warnings'] == {'2022': 'REPEATED_VALUE'}
    assert not any(g['code'] == 'BALANCE_REPEATED' for g in data['data_gaps'])


def test_a_dormant_year_that_earned_nothing_keeps_its_balance():
    """A company that did nothing all year — net profit stated as nought —
    closes on its opening balance; that is what it filed, not a copy."""
    data = _years(total_assets={'2023': 900_000, '2024': 900_000},
                  total_equity={'2023': 850_000, '2024': 850_000},
                  net_profit={'2023': 0, '2024': 0})
    quality_marks.apply(data)
    assert data['series']['total_assets']['values']['2024'] == 900_000 * thousand
    assert not any(g['code'] == 'BALANCE_REPEATED' for g in data['data_gaps'])


def test_a_quarter_repeating_the_quarter_before_is_withheld():
    data = _years(total_assets={'2025Q2': 50_000, '2025Q3': 50_000},
                  total_equity={'2025Q2': 20_000, '2025Q3': 20_000},
                  net_profit={'2025Q2': 300, '2025Q3': 450})
    quality_marks.apply(data)
    assert data['series']['total_assets']['values'] == {'2025Q2': 50_000 * thousand}
    assert [(g['period'], g['source_period']) for g in data['data_gaps']] == [('2025Q3', '2025Q2')]


def test_a_year_with_no_asset_total_shows_no_line_of_its_balance():
    """GRBK's 2024 annual types each figure one row too high: «25. Итого
    обязательств» is 0 and its liabilities, 1 394 671 794 thousand, sit in
    «24. Другие обязательства», so the deposit rows read the row above them.
    The balance totals were withheld, yet the bank lines drawn from the same
    form — gross loans 797.0 bn, customer deposits 680.6 bn and their ratio —
    stayed in the column under the note «баланс … не показан». Every balance
    line of such a year goes, and the note names them; the income statement
    and a well-formed year stay."""
    lines = {'loans_gross': 797_002_929, 'customer_funds': 680_635_533, 'demand_deposits': 0,
             'savings_deposits': 680_388_972, 'term_deposits': 246_561, 'earning_assets_estimate': 797_002_929}
    data = _years(**{name: {'2024': value, '2022': value // 2} for name, value in lines.items()},
                  interest_income={'2024': 258_410_269}, total_assets={'2022': 1_583_659_707})
    data['series']['loans_to_deposits'] = {'unit': 'x', 'money': False, 'values': {'2024': 1.17, '2022': 1.17}}
    data['data_gaps'] = [{'period': '2024', 'code': 'NO_ASSET_TOTAL',
                          'fields': ['total_assets', 'total_equity', 'total_liabilities']}]
    quality_marks.apply(data)
    series = data['series']
    for field in list(lines) + ['loans_to_deposits']:
        assert '2024' not in series[field]['values'], field
        assert '2022' in series[field]['values'], field
    assert series['interest_income']['values'] == {'2024': 258_410_269 * thousand}
    note = next(g for g in data['data_gaps'] if g['code'] == 'NO_ASSET_TOTAL')
    assert note['fields'] == ['total_assets', 'total_equity', 'total_liabilities', 'loans_gross', 'customer_funds',
                              'demand_deposits', 'savings_deposits', 'term_deposits', 'earning_assets_estimate',
                              'loans_to_deposits']


def test_a_balance_line_of_a_year_with_no_asset_total_has_that_one_reason():
    """GRBK 2024's «Депозиты до востребования» was already withheld as a
    false nought when the year's balance was refused, so its cell carried
    two reasons, the second hiding that it is one of the shifted lines. A
    balance line of such a year is named by the balance note alone; another
    note keeps its other lines, and the income lines keep their notes."""
    data = _years(loans_gross={'2024': 797_002_929, '2022': 400_000_000},
                  interest_income={'2024': 258_410_269})
    data['data_gaps'] = [
        {'period': '2024', 'code': 'NO_ASSET_TOTAL', 'fields': ['total_assets', 'total_equity', 'total_liabilities']},
        {'period': '2024', 'code': 'FALSE_ZERO', 'fields': ['demand_deposits']},
        {'period': '2024', 'code': 'FALSE_ZERO', 'fields': ['savings_deposits', 'interest_expense']},
        {'period': '2024', 'code': 'MISSING_FINANCIAL_FIELDS', 'fields': ['net_profit']},
        {'period': '2022', 'code': 'FALSE_ZERO', 'fields': ['demand_deposits']}]
    quality_marks.apply(data)
    gaps = data['data_gaps']
    note = next(g for g in gaps if g['code'] == 'NO_ASSET_TOTAL')
    assert {'demand_deposits', 'savings_deposits', 'loans_gross'} <= set(note['fields'])
    assert [g['fields'] for g in gaps if g['code'] == 'FALSE_ZERO' and g['period'] == '2024'] == [['interest_expense']]
    assert {'period': '2024', 'code': 'MISSING_FINANCIAL_FIELDS', 'fields': ['net_profit']} in gaps
    assert {'period': '2022', 'code': 'FALSE_ZERO', 'fields': ['demand_deposits']} in gaps


def test_a_line_is_named_once_per_reason_and_period():
    """AGBA 2026Q3: the quarterly chain and the bank form each said its net
    profit lacks the prior quarter, and the page listed the sentence twice."""
    data = _years(net_profit={'2025': 1})
    data['data_gaps'] = [
        {'period': '2026Q3', 'code': 'MISSING_COMPARATIVE_INPUT', 'field': 'net_profit', 'required_period': '2026Q2'},
        {'period': '2026Q3', 'code': 'MISSING_COMPARATIVE_INPUT', 'fields': ['net_profit', 'net_revenue']},
        {'period': '2026Q2', 'code': 'MISSING_COMPARATIVE_INPUT', 'fields': ['net_profit']}]
    quality_marks.apply(data)
    assert data['data_gaps'] == [
        {'period': '2026Q3', 'code': 'MISSING_COMPARATIVE_INPUT', 'field': 'net_profit', 'required_period': '2026Q2'},
        {'period': '2026Q3', 'code': 'MISSING_COMPARATIVE_INPUT', 'fields': ['net_revenue']},
        {'period': '2026Q2', 'code': 'MISSING_COMPARATIVE_INPUT', 'fields': ['net_profit']}]


def test_a_line_with_its_own_reason_is_not_also_called_not_collected():
    """QZSM 2026Q3: its revenue and net profit lack the prior quarter, and a
    second note called the same lines «not fully collected». The generic
    reason speaks only for lines no other note explains."""
    data = _years(net_profit={'2025': 1})
    data['data_gaps'] = [
        {'period': '2026Q3', 'code': 'MISSING_FINANCIAL_FIELDS', 'fields': ['net_revenue', 'net_profit', 'cash']},
        {'period': '2026Q3', 'code': 'MISSING_COMPARATIVE_INPUT', 'field': 'net_revenue', 'required_period': '2026Q2'},
        {'period': '2026Q3', 'code': 'MISSING_COMPARATIVE_INPUT', 'field': 'net_profit', 'required_period': '2026Q2'},
        {'period': '2026Q2', 'code': 'MISSING_FINANCIAL_FIELDS', 'fields': ['net_profit']}]
    quality_marks.apply(data)
    assert data['data_gaps'] == [
        {'period': '2026Q3', 'code': 'MISSING_FINANCIAL_FIELDS', 'fields': ['cash']},
        {'period': '2026Q3', 'code': 'MISSING_COMPARATIVE_INPUT', 'field': 'net_revenue', 'required_period': '2026Q2'},
        {'period': '2026Q3', 'code': 'MISSING_COMPARATIVE_INPUT', 'field': 'net_profit', 'required_period': '2026Q2'},
        {'period': '2026Q2', 'code': 'MISSING_FINANCIAL_FIELDS', 'fields': ['net_profit']}]
