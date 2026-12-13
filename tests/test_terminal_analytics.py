"""Acceptance cases for the PDF terminal, using the public financial contract."""
import pytest

from server.terminal import analytics


def series(values, **extra):
    return {"standard": "NSBU", "currency": "UZS", "scope": "separate",
            "periods": sorted({p for v in values.values() for p in v}, reverse=True),
            "series": {k: {"values": v, "money": True} for k, v in values.items()}, **extra}


def test_cagr_requires_exact_positive_endpoints_and_complete_deflators():
    # SQBN acceptance: +12.1% annually, approximately +2% after inflation.
    values = {"2020": 100, "2025": 100 * 1.121 ** 5}
    assert analytics.growth(values, "2025", 5)["nominal"] == pytest.approx(12.1)
    result = analytics.growth(values, "2025", 5, inflation={str(y): 10 for y in range(2021, 2026)},
                              fx={"2020": 10000, "2025": 12500})
    assert result["real"] == pytest.approx(1.9090909)
    assert result["usd"] == pytest.approx(((1.121 ** 5 / 1.25) ** .2 - 1) * 100)
    assert analytics.growth(values, "2025", 3)["nominal"] is None
    assert analytics.growth({"2020": -100, "2025": 200}, "2025", 5)["reason"] == "NON_POSITIVE_ENDPOINT"
    assert analytics.growth(values, "2025", 5, inflation={"2025": 10})["real"] is None


def test_missing_ratios_explain_uthk_loss_and_uzmt_absent_start_year():
    uthk=analytics.snapshot(series({'net_profit':{'2020':-80188752000,'2025':97944183140},'total_equity':{'2025':155479835070}}))
    assert uthk['metric_reasons']['cg5']=={'code':'NON_POSITIVE_ENDPOINT','start':'2020','end':'2025'}
    assert uthk['metric_reasons']['pe']['code']=='MARKET_CAP_UNAVAILABLE'
    assert uthk['metric_reasons']['nim']['code']=='NOT_APPLICABLE'
    uzmt=analytics.snapshot(series({'net_profit':{'2015':119355276000,'2019':2656957411000}}))
    assert uzmt['metric_reasons']['cg5']=={'code':'MISSING_ENDPOINT','start':'2014','end':'2019'}


def test_utga_roe_explains_negative_average_equity_after_closing_equity_turns_positive():
    result = analytics.snapshot(series({
        'net_profit': {'2023': 7790443680000},
        'total_equity': {'2022': -7856300856000, '2023': 72703702000},
    }))
    assert result['roe'] is None
    assert result['return_basis']['roe']['denominator_value'] == -3891798577000
    assert result['metric_reasons']['roe']['code'] == 'NON_POSITIVE_EQUITY'
    assert result['return_basis']['roe']['signed_value'] == pytest.approx(-200.17592189997865)


@pytest.mark.parametrize(('profit', 'opening', 'closing', 'expected'), [
    (-5886619000, -4040655000, -10829496000, 79.17362775939532),  # TGMQ FY2022
    (0, -4040655000, -10829496000, 0),
    (100, -500, 500, None),
    (None, -400, -800, None),
    (100, None, -800, None),
])
def test_monitor_signed_roe_requires_reported_profit_and_negative_average_equity(profit, opening, closing, expected):
    result = analytics.snapshot(series({'net_profit': {'2022': profit},
                                        'total_equity': {'2021': opening, '2022': closing}}))
    value = result['return_basis']['roe'].get('signed_value')
    if expected is None:
        assert value is None
    else:
        assert value == pytest.approx(expected)



def test_ratios_use_the_selected_annual_and_never_bank_debt_equity():
    data = series({"net_profit": {"2025": 20}, "total_assets": {"2025": 200},
                   "total_equity": {"2025": 100}, "total_liabilities": {"2025": 100}})
    company = analytics.snapshot(data, kind="non_financial", market_cap=250)
    assert company["roe"] == 20 and company["roa"] == 10
    assert company["de"] == 1 and company["pe"] == 12.5 and company["pb"] == 2.5
    assert analytics.snapshot(data, kind="bank")["de"] is None
    assert analytics.snapshot(data, year="2024")["roe"] is None
    data["series"]["net_profit"]["values"]["2025"] = -2
    assert analytics.snapshot(data, market_cap=250)["pe"] is None


def test_reconciliation_keeps_standards_scopes_and_gaps_explicit():
    nsbu = series({"net_profit": {"2024": 10, "2025": 20}})
    ifrs = series({"net_profit": {"2025": 25}}, standard="MSFO", scope="consolidated")
    result = analytics.reconcile(nsbu, ifrs)
    row = next(r for r in result["rows"] if r["period"] == "2025")
    assert row["nsbu"] == 20 and row["ifrs"] == 25 and row["difference"] == 5
    assert result["same_scope"] is False
    assert next(r for r in result["rows"] if r["period"] == "2024")["difference"] is None


def test_quarterly_growth_ltm_and_seasonality_do_not_bridge_missing_quarters():
    data = series({"net_profit": {"2024Q1": 10, "2024Q2": 20, "2024Q3": 30, "2024Q4": 40,
                                   "2025Q1": 15, "2025Q3": 35}})
    rows = {r["period"]: r for r in analytics.quarters(data)["rows"]}
    assert rows["2024Q4"]["ltm"] == 100
    assert rows["2024Q1"]["seasonality"] == 10
    assert rows["2025Q1"]["yoy"] == 50
    assert rows["2025Q1"]["ltm"] == 105
    assert rows["2025Q3"]["ltm"] is None
    assert rows["2025Q1"]["seasonality"] is None
    assert analytics.quarters({**data, "period_basis": "cumulative_ytd"})["rows"] == []


def test_peers_require_same_type_standard_scope_and_period():
    base = {"ticker": "AGBA", "kind": "bank", "standard": "NSBU", "scope": "separate", "period": "2025"}
    candidates = [dict(base, ticker="SQBN"), dict(base, ticker="QZSM", kind="non_financial"),
                  dict(base, ticker="HMKB", standard="MSFO"), dict(base, ticker="IPTB", period="2024"),
                  dict(base, ticker="ALKB", scope="consolidated")]
    assert [r["ticker"] for r in analytics.peers(base, candidates)] == ["SQBN"]


def test_returns_share_the_existing_average_balance_rule():
    data = series({"net_profit": {"2025": 20}, "total_equity": {"2024": 60, "2025": 100}})
    assert analytics.snapshot(data)["roe"] == 25


def test_bank_interim_snapshot_requires_ytd_and_matching_opening_balances():
    # HMKB's filed 9M 2026 profit and year-opening/closing balances, in UZS.
    data = series({
        'net_profit': {'2026Q3': 1_480_422_343_000, '2025': 1_704_969_118_000,
                       '2025Q3': 1_000_000_000_000, '2021Q3': 500_000_000_000},
        'total_equity': {'2026Q3': 8_185_132_247_000, '2025': 6_704_709_904_000},
        'total_assets': {'2026Q3': 44_389_278_550_000, '2025': 35_911_649_727_000},
    }, period_basis='cumulative_ytd')
    row = analytics.snapshot(data, kind='bank', year='2026Q3', market_cap=10_000_000_000_000)
    assert row['roe'] == pytest.approx(26.5133295211)
    assert row['roa'] == pytest.approx(4.9162481672)
    assert row['pe'] == pytest.approx(10_000_000_000_000 / (1_704_969_118_000 + 1_480_422_343_000 - 1_000_000_000_000))
    assert row['ep'] == pytest.approx(100 / row['pe'])
    assert row['cg5'] == pytest.approx(((1_480_422_343 / 500_000_000) ** (1 / 5) - 1) * 100)

    del data['series']['net_profit']['values']['2025Q3']
    del data['series']['total_equity']['values']['2025']
    row = analytics.snapshot(data, kind='bank', year='2026Q3', market_cap=10_000_000_000_000)
    assert row['roe'] is None
    assert row['roa'] == pytest.approx(4.9162481672)
    assert row['pe'] is None and row['ep'] is None
    assert row['metric_reasons']['pe']['code'] == 'MISSING_TTM_EARNINGS'
    assert row['nim'] is None and row['cost_of_risk'] is None
    data.pop('period_basis')
    assert analytics.snapshot(data, kind='bank', year='2026Q3')['roa'] is None


def test_annual_bank_screener_nim_uses_shared_average_asset_method():
    data={'periods':['2024','2025'],'series':{'interest_income':{'values':{'2025':100}},'interest_expense':{'values':{'2025':40}},'total_assets':{'values':{'2024':800,'2025':1000}}}}
    row=analytics.snapshot(data,kind='bank')
    assert row['nim']==pytest.approx(60/900*100)
    assert row['cost_of_risk'] is None
    assert analytics.snapshot(data,kind='industry')['nim'] is None


def test_reviewed_bank_ifrs_expense_sign_cannot_inflate_net_interest_margin():
    from financial_ingestion import extract,validation
    entries=[e for e in extract.review_entries() if e['ticker']=='HMKB' and e['year'] in {2024,2025}]
    periods={str(e['year']):validation.validate(validation.from_review(e),page_count=e['page_count'])['normalized_uzs'] for e in entries}
    series={field:{'values':{year:float(values[field]) for year,values in periods.items() if field in values}}
            for field in {'interest_income','interest_expense','total_assets','total_equity','net_income'}}
    series['net_profit']=series.pop('net_income')
    data={'standard':'MSFO','periods':['2025','2024'],'series':series}
    row=analytics.snapshot(data,kind='bank')
    income=float(periods['2025']['interest_income']);expense=float(periods['2025']['interest_expense'])
    assert expense<0
    average=(float(periods['2025']['total_assets'])+float(periods['2024']['total_assets']))/2
    assert row['nim']==pytest.approx((income+expense)/average*100)


def test_uztl_quarterly_blanks_explain_losses_missing_inputs_and_incomplete_years():
    # Actual discrete UZTL profits from filed cumulative statements, UZS.
    data = series({'net_profit': {
        '2023Q2': -9782449000, '2024Q2': 99630592000,
        '2025Q2': -15718964000, '2026Q2': 483750314000,
        '2026Q3': 483738227000,
    }})
    rows = {r['period']: r for r in analytics.quarters(data)['rows']}
    assert rows['2024Q2']['yoy'] is None
    assert rows['2024Q2']['metric_reasons']['yoy'] == {'code': 'NON_POSITIVE_BASE', 'required_period': '2023Q2'}
    assert rows['2026Q3']['metric_reasons']['yoy'] == {'code': 'MISSING_COMPARATIVE_INPUT', 'required_period': '2025Q3'}
    assert rows['2026Q2']['metric_reasons']['ltm']['periods'] == ['2025Q3', '2025Q4', '2026Q1']
    assert rows['2026Q2']['metric_reasons']['seasonality']['code'] == 'INCOMPLETE_YEAR'
    assert rows['2026Q2']['metric_reasons']['cg3']['code'] == 'NON_POSITIVE_ENDPOINT'
    assert rows['2025Q2']['yoy'] == pytest.approx((-15718964000 / 99630592000 - 1) * 100)
    assert 'yoy' not in rows['2025Q2']['metric_reasons']


def test_report_card_peer_fields_restate_the_filing_ratios_on_statement_lines():
    # UZMK 2024 annual lines, UZS.
    uzmk = analytics.snapshot(series({
        'net_revenue': {'2024': 7441060978000}, 'gross_profit': {'2024': 1392772061000},
        'operating_income': {'2024': 737943871000}, 'total_assets': {'2024': 12776733776920},
        'total_equity': {'2024': 5923508305060}}))
    assert uzmk['operating_margin'] == pytest.approx(737943871000 / 7441060978000 * 100)
    assert uzmk['gross_margin'] == pytest.approx(1392772061000 / 7441060978000 * 100)
    assert uzmk['gross_markup'] == pytest.approx(1392772061000 / (7441060978000 - 1392772061000) * 100)
    assert uzmk['equity_to_assets'] == pytest.approx(5923508305060 / 12776733776920 * 100)
    # An operating loss keeps its sign; a form with no cost of sales has no gross measure.
    loss = analytics.snapshot(series({'net_revenue': {'2024': 1000}, 'gross_profit': {'2024': 1000},
                                      'operating_income': {'2024': -50}}))
    assert loss['operating_margin'] == pytest.approx(-5)
    assert loss['gross_margin'] is None and loss['gross_markup'] is None
    # Bank revenue lines are not a trading margin's base.
    bank = analytics.snapshot(series({'net_revenue': {'2024': 1000}, 'gross_profit': {'2024': 400},
                                      'operating_income': {'2024': 100}, 'total_assets': {'2024': 5000},
                                      'total_equity': {'2024': 600}}), kind='bank')
    assert bank['operating_margin'] is None and bank['gross_margin'] is None and bank['gross_markup'] is None
    assert bank['equity_to_assets'] == pytest.approx(12)
