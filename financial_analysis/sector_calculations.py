"""Sector calculations. Pure deterministic rules."""
from __future__ import annotations

from decimal import Decimal
import re
from financial_analysis import profitability
from financial_analysis.metric_names import named
import financial_analysis.sector_numbers as financial_analysis_sector_numbers


def period_months(period) -> int:
    """Months a reporting period covers: Qn → 3n, H1 → 6, 9M → 9, a year → 12."""
    text = str(period or "").upper()
    m = re.search(r"Q([1-4])$", text)
    if m:
        return 3 * int(m.group(1))
    if text.endswith("H1") or "6M" in text:
        return 6
    if text.endswith("9M"):
        return 9
    m = re.search(r"-(\d{2})-\d{2}$", text)
    if m and 1 <= int(m.group(1)) <= 12:
        return int(m.group(1))
    return 12


METHODS = {
    "P1": (["form2:c270"], ["form1:c400"], True),
    "P2": (["form2:c240"], ["form1:c390"], True),
    "P3": (["form2:c240"], ["form1:c480", "form1:c570", "form1:c580"], True),
    "P4": (["form2:c240"], ["form1:c480"], True),
    "P5": (["form2:c030"], ["form2:c010"], True),
    "P6": (["form2:c030"], ["form2:c020"], True),
    "P7": (["form2:c240"], ["form2:c010"], True),
    "P8": (["form2:c240"], ["form1:c130"], True),
    "current_ratio": (["form1:c320", "form1:c370", "form1:c210", "form1:c140"], ["form1:c600"], False),
    "quick_ratio": (["form1:c320", "form1:c370", "form1:c210"], ["form1:c600"], False),
    "absolute_liquidity": (["form1:c320", "form1:c370"], ["form1:c600"], False),
}


def enterprise_ratios(lines, organization_type, standard, period, methods=None):
    if organization_type != "non_financial" or standard.lower() != "nsbu":
        return []
    results = []
    for code, (numerators, denominators, percent) in (METHODS if methods is None else methods).items():
        components = numerators + denominators
        values = {key: (lines.get(key) or {}).get("raw_current", (lines.get(key) or {}).get("current")) for key in components}
        numerator, denominator = financial_analysis_sector_numbers.total(*(values[k] for k in numerators)), financial_analysis_sector_numbers.total(*(values[k] for k in denominators))
        value = financial_analysis_sector_numbers.ratio(numerator, denominator, percent)
        reason = None
        if code == "P5" and value == 100:
            cost = lines.get("form2:c020") or {}
            expenses = lines.get("form2:c040") or {}
            if profitability.gross_margin_costs_missing(cost.get("raw_current", cost.get("current")),
                                                       expenses.get("raw_current", expenses.get("current"))):
                # A form that carries all costs below gross profit does not
                # establish a comparable sales margin.
                value = None
                reason = "GROSS_MARGIN_NO_COST_OF_SALES"
        # Balance opening values are comparable for liquidity, not for a
        # prior-year flow divided by this year's opening balance.
        opening = None
        if not percent:
            opening = financial_analysis_sector_numbers.ratio(financial_analysis_sector_numbers.total(*((lines.get(k) or {}).get("raw_previous", (lines.get(k) or {}).get("previous")) for k in numerators)),
                            financial_analysis_sector_numbers.total(*((lines.get(k) or {}).get("raw_previous", (lines.get(k) or {}).get("previous")) for k in denominators)))
        results.append({"metric": code, "metric_code": code, **named(code),
                        "method_id": f"nsbu-enterprise-{'profitability' if percent else 'liquidity'}-1.0:{code}",
                        "accounting_standard": "NSBU", "period": period,
                        "numerator_value": financial_analysis_sector_numbers.number(numerator), "denominator_value": financial_analysis_sector_numbers.number(denominator),
                        "component_facts": components, "formula": f"({' + '.join(numerators)}) / ({' + '.join(denominators)})" + (" * 100" if percent else ""),
                        "raw_result": str(value) if value is not None else None,
                        "value": financial_analysis_sector_numbers.number(value), "display_result": str(value.quantize(Decimal("0.01"))) if value is not None else None,
                        "opening_value": financial_analysis_sector_numbers.number(opening), "change_value": financial_analysis_sector_numbers.number(financial_analysis_sector_numbers.difference(value, opening)),
                        "unit": "percent" if percent else "ratio", "benchmark_type": None if percent else "methodological_reference",
                        "benchmark_min": {"current_ratio": 1.5, "quick_ratio": 1, "absolute_liquidity": .2}.get(code),
                        "benchmark_max": {"current_ratio": 2, "absolute_liquidity": .5}.get(code),
                        "calculation_status": "verified" if value is not None else "missing_or_invalid_components",
                        **({"reason_code": reason} if reason else {}),
                        "verification_status": "verified" if value is not None else "unavailable"})
    return results


# A financial organization's form carries no enterprise line codes, so its
# indicators are read from the named lines its own mapping produces.  Each
# method: numerators, denominators, unit, and which base its prior value has
# — "opening" for a balance-to-balance share, "previous" for flow-to-flow,
# None where a flow is divided by a balance and no comparable prior exists.
# None of these is a central-bank prudential ratio and none carries a
# benchmark: the filing does not disclose the regulatory components.
FINANCIAL_METHODS = {
    "nim": (["net_interest_income_before_provisions"], ["total_assets"], "percent", None),
    "cost_of_risk": (["credit_loss_provisions"], ["loan_portfolio"], "percent", None),
    "retention": (["ceded_premiums"], ["insurance_premiums"], "percent", "previous"),
    "premium_growth": (["insurance_premiums"], ["insurance_premiums"], "percent", "previous"),
    "loss_ratio": (["insurance_service_cost"], ["revenue"], "percent", "previous"),
    "expense_ratio": (["expenses"], ["revenue"], "percent", "previous"),
    "combined_ratio": (["insurance_service_cost", "expenses"], ["revenue"], "percent", "previous"),
    "investment_to_premiums": (["financial_income"], ["revenue"], "percent", "previous"),
    "net_reserves_to_equity": (["net_insurance_reserves"], ["total_equity"], "ratio", "opening"),
    "roa": (["net_income"], ["total_assets"], "percent", None),
    "roe": (["net_income"], ["total_equity"], "percent", None),
    "equity_to_assets": (["total_equity"], ["total_assets"], "percent", "opening"),
    "loans_to_deposits": (["loan_portfolio"], ["customer_funds"], "ratio", "opening"),
    "liquid_to_deposits": (["cash", "central_bank_balances", "due_from_banks"], ["customer_funds"], "percent", "opening"),
    "loan_reserve_coverage": (["loan_reserves"], ["loan_portfolio"], "percent", "opening"),
    "cost_to_income": (["operating_expenses"], ["net_revenue_before_operating_expenses"], "percent", "previous"),
    "provisions_to_net_interest_income": (["credit_loss_provisions"], ["net_interest_income_before_provisions"], "percent", "previous"),
    "reinsurer_share_of_reserves": (["reinsurer_share_in_reserves"], ["gross_insurance_reserves"], "percent", "opening"),
    "insurance_reserves_to_liabilities": (["net_insurance_reserves"], ["total_liabilities"], "percent", "opening"),
}

_BANK_RATIOS = ("roa", "roe", "equity_to_assets", "loans_to_deposits", "liquid_to_deposits",
                "loan_reserve_coverage", "cost_to_income", "provisions_to_net_interest_income", "nim", "cost_of_risk")

# Which indicators each organization type publishes.  Every type the report
# can publish figures for is either here, enterprise (form line codes), or in
# RATIOS_NOT_APPLICABLE with the reason — a type missing from all three is
# how banks went without indicators.
FINANCIAL_RATIOS = {
    "bank": _BANK_RATIOS,
    "microfinance_bank": _BANK_RATIOS,
    # A microfinance organization takes no deposits.
    "microfinance": ("roa", "roe", "equity_to_assets", "loan_reserve_coverage", "cost_to_income",
                     "provisions_to_net_interest_income"),
    "insurance": ("roa", "roe", "equity_to_assets", "reinsurer_share_of_reserves", "insurance_reserves_to_liabilities",
                  "premium_growth", "retention", "loss_ratio", "expense_ratio", "combined_ratio", "investment_to_premiums", "net_reserves_to_equity"),
}

# Only a result may be negative (a loss).  The mapping reads the sign of the
# credit-loss charge from the form's arithmetic and takes «минус» reserve lines
# by magnitude; a cost or balance line still negative after that is a release
# or a sign the filing leaves unresolved, so a share built on it is withheld
# rather than printed as «−539%».
SIGNED_RATIOS = frozenset({"roa", "roe"})

RATIOS_NOT_APPLICABLE = {
    "investment_fund_ifrs_annual": "the fund is described by its NAV block",
    "spv": "an SPV report is blocked until its backing assets are verified",
}


# A credit-loss charge within this share of the bank's «other» non-interest
# income reads as a gross-up — one operation booked as a provision and as an
# income — rather than as credit risk (bank sector tab: «одного порядка, ±10%»).
GROSS_UP_TOLERANCE = Decimal("0.10")


def provisions_offset_by_other_income(values):
    """Whether the credit-loss charge is matched by other non-interest income.

    Only a charge that at least consumes the net interest income counts: that
    is when the match decides the result.  On the 2026 H1/9M bank filings it
    fires for SQBN (9.70 trn of provisions against 9.55 trn of other income,
    2.27 trn of net interest income) and for no other bank — AGBA (3.28 trn
    against 4.31 trn) and the smaller banks' charges are not within 10%.
    """
    provisions = financial_analysis_sector_numbers.decimal(values.get("credit_loss_provisions"))
    other = financial_analysis_sector_numbers.decimal(values.get("other_noninterest_income"))
    interest = financial_analysis_sector_numbers.decimal(values.get("net_interest_income_before_provisions"))
    if not provisions or not other or provisions <= 0 or other <= 0 or interest is None or provisions < interest:
        return False
    return abs(other / provisions - 1) <= GROSS_UP_TOLERANCE


def return_ratios(values, opening, standard, period):
    """The same period-specific net-profit returns served by the screener."""
    results = []
    for code, item in profitability.returns(values, opening, months=period_months(period)).items():
        value = financial_analysis_sector_numbers.decimal(item["raw_result"])
        labels = named(code)
        for lang, text in {
            "ru": "База — среднее на начало и конец периода." if item["denominator_basis"] == "average" else "Начальная величина отсутствует; база — на конец периода.",
            "uz": "Baza — davr boshi va oxiridagi o‘rtacha qiymat." if item["denominator_basis"] == "average" else "Boshlang‘ich qiymat yo‘q; baza — davr oxiridagi qiymat.",
            "en": "Uses the average opening and closing balance." if item["denominator_basis"] == "average" else "Opening balance unavailable; uses the closing balance.",
        }.items():
            labels[f"meaning_{lang}"] += " " + text
        results.append({**item, "metric": code, "metric_code": code, **labels,
                        "accounting_standard": standard.upper(), "period": period,
                        "component_facts": ["net_income", "total_equity" if code == "roe" else "total_assets"],
                        "display_result": str(value.quantize(Decimal("0.01"))) if value is not None else None,
                        "opening_value": None, "change_value": None, "unit": "percent",
                        "benchmark_type": None, "benchmark_min": None, "benchmark_max": None,
                        "verification_status": "verified" if value is not None else "unavailable"})
    return results


def financial_ratios(values, previous, opening, organization_type, standard, period, *, methods=None):
    results = []
    gross_up = provisions_offset_by_other_income(values)
    returns = {item["metric"]: item for item in return_ratios(values, opening, standard, period)}
    for code in FINANCIAL_RATIOS.get(organization_type, ()):
        # IFRS 17 has different measures; NSBU insurer line formulas must
        # never run on IFRS statements that happen to reuse a field name.
        if organization_type == "insurance" and standard.lower() != "nsbu" and code in {
                "premium_growth", "retention", "loss_ratio", "expense_ratio", "combined_ratio", "investment_to_premiums", "net_reserves_to_equity"}:
            continue
        if code in returns and code not in (methods or {}):
            results.append(returns[code])
            continue
        numerators, denominators, unit, basis = (methods or {}).get(code, FINANCIAL_METHODS[code])
        percent = unit == "percent"

        def measure(data):
            parts = [financial_analysis_sector_numbers.decimal(data.get(k)) for k in numerators]
            if code not in SIGNED_RATIOS and any(part is not None and part < 0 for part in parts):
                return None
            result = financial_analysis_sector_numbers.ratio(
                financial_analysis_sector_numbers.total(*parts),
                financial_analysis_sector_numbers.total(*(data.get(k) for k in denominators)), percent)
            return 100 - result if code == "retention" and result is not None else result

        value = measure(values)
        prior = measure({"opening": opening, "previous": previous}[basis]) if basis else None
        # A charge matched by other income is a gross-up, not credit risk:
        # its share of interest income is not published without that caveat.
        withheld = gross_up and "credit_loss_provisions" in numerators
        if withheld:
            value = prior = None
        numerator = financial_analysis_sector_numbers.total(*(values.get(k) for k in numerators))
        denominator = financial_analysis_sector_numbers.total(*(values.get(k) for k in denominators))
        formula = f"({' + '.join(numerators)}) / ({' + '.join(denominators)})" + (" * 100" if percent else "")
        if code in {"nim", "cost_of_risk"} or code in returns:
            item = profitability.return_on(numerator, denominator, financial_analysis_sector_numbers.total(*(opening.get(k) for k in denominators)), months=period_months(period))
            value = financial_analysis_sector_numbers.decimal(item["raw_result"]) if not withheld else None
            denominator = financial_analysis_sector_numbers.decimal(item["denominator_value"])
            formula = item["formula"].replace("net_income", numerators[0] if len(numerators) == 1 else "(" + " + ".join(numerators) + ")")
        if code == "retention":
            num_term = numerators[0] if len(numerators) == 1 else "(" + " + ".join(numerators) + ")"
            den_term = denominators[0] if len(denominators) == 1 else "(" + " + ".join(denominators) + ")"
            formula = f"(1 - {num_term} / {den_term}) * 100"
        if code == "premium_growth":
            denominator = financial_analysis_sector_numbers.total(*(previous.get(k) for k in denominators))
            base = financial_analysis_sector_numbers.ratio(numerator, denominator, True)
            value = base - 100 if base is not None else None
            prior = None
            formula = (f"(({' + '.join(numerators)}) / previous_same_period({' + '.join(denominators)}) - 1) * 100" if code in (methods or {}) else "(insurance_premiums / previous_same_period_premiums - 1) * 100")
        results.append({"metric": code, "metric_code": code, **named(code),
                        "method_id": f"{standard.lower()}-{organization_type}-indicators-1.0:{code}",
                        "accounting_standard": standard.upper(), "period": period,
                        "numerator_value": financial_analysis_sector_numbers.number(numerator),
                        "denominator_value": financial_analysis_sector_numbers.number(denominator),
                        "component_facts": numerators + denominators,
                        "formula": formula,
                        "raw_result": str(value) if value is not None else None,
                        "value": financial_analysis_sector_numbers.number(value),
                        "display_result": str(value.quantize(Decimal("0.01"))) if value is not None else None,
                        "opening_value": financial_analysis_sector_numbers.number(prior),
                        "change_value": financial_analysis_sector_numbers.number(financial_analysis_sector_numbers.difference(value, prior)),
                        "unit": unit, "benchmark_type": None, "benchmark_min": None, "benchmark_max": None,
                        "calculation_status": "withheld_gross_up" if withheld else "verified" if value is not None else "missing_or_invalid_components",
                        "verification_status": "verified" if value is not None else "unavailable"})
    return results


# Liabilities a template holds for others and that are no debt of its own:
# an exchange's trading participants' money (URTS: 6.83 of 6.85 trn).
CLIENT_LIABILITIES = {"commodity_exchange": "settlement_liabilities"}


def own_liabilities(current, base, template):
    """Liabilities at the period end and at the base less the money held for clients.

    Both sides net, or neither: a client line known on one side only would
    turn the change in liabilities into the change in what is deducted.
    """
    client = CLIENT_LIABILITIES.get(template)
    sides = (current, base)
    if not client or any(financial_analysis_sector_numbers.decimal(side.get(client)) is None for side in sides):
        return tuple(side.get("total_liabilities") for side in sides)
    return tuple(financial_analysis_sector_numbers.number(financial_analysis_sector_numbers.difference(side.get("total_liabilities"), side.get(client)))
                 for side in sides)


def balance_gate(values, rounding_unit=1):
    assets, equity, liabilities = (financial_analysis_sector_numbers.decimal(values.get(k)) for k in ("total_assets", "total_equity", "total_liabilities"))
    if any(v is None for v in (assets, equity, liabilities)):
        return {"status": "not_checked", "code": "BALANCE_COMPONENTS_MISSING", "severity": "blocking"}
    difference_value = assets - equity - liabilities
    tolerance = min(financial_analysis_sector_numbers.decimal(rounding_unit) or Decimal(1), abs(assets) * Decimal("0.0005"))
    passed = abs(difference_value) <= tolerance and assets > 0
    return {"status": "passed" if passed else "failed", "code": "BALANCE_IDENTITY_FAILED",
            "severity": None if passed else "blocking", "difference": financial_analysis_sector_numbers.number(difference_value),
            "tolerance": financial_analysis_sector_numbers.number(tolerance), "formula": "assets = equity + liabilities"}


# Largest closing equity-components gap read as a component typo, as a share
# of the larger of |equity| and assets (TGMQ 2026Q3: 100 on 159,7 m of assets).
CLOSING_COMPONENTS_TOLERANCE = Decimal("0.001")


def closing_gap_is_immaterial(values, gap):
    """The balance confirms line 480 and its components miss it by a trifle."""
    if balance_gate(values)["status"] != "passed":
        return False
    equity = financial_analysis_sector_numbers.decimal(values.get("total_equity"))
    assets = financial_analysis_sector_numbers.decimal(values.get("total_assets"))
    return abs(gap) <= CLOSING_COMPONENTS_TOLERANCE * max(abs(equity), assets)


def capital_analysis(values, opening):
    result = {"method_id": "nsbu-capital-structure-1.0",
              "equity_open": financial_analysis_sector_numbers.number(opening.get("total_equity")), "equity_end": financial_analysis_sector_numbers.number(values.get("total_equity")),
              "equity_change": financial_analysis_sector_numbers.number(financial_analysis_sector_numbers.difference(values.get("total_equity"), opening.get("total_equity"))),
              "change_sources": []}
    for suffix, data in (("open", opening), ("end", values)):
        result[f"equity_to_assets_{suffix}"] = financial_analysis_sector_numbers.number(financial_analysis_sector_numbers.ratio(data.get("total_equity"), data.get("total_assets"), True))
        result[f"liabilities_to_equity_{suffix}"] = financial_analysis_sector_numbers.number(financial_analysis_sector_numbers.ratio(data.get("total_liabilities"), data.get("total_equity")))
    for key in ("share_capital", "additional_capital", "reserve_capital", "treasury_shares", "retained_earnings", "target_receipts", "future_expense_reserves"):
        delta = financial_analysis_sector_numbers.difference(values.get(key), opening.get(key))
        result["change_sources"].append({"metric_code": key, "change_value": financial_analysis_sector_numbers.number(-delta if delta is not None and key == "treasury_shares" else delta)})
    sum_changes = financial_analysis_sector_numbers.total(*(item["change_value"] for item in result["change_sources"]))
    result["reconciliation_difference"] = financial_analysis_sector_numbers.number(financial_analysis_sector_numbers.difference(result["equity_change"], sum_changes))
    result["reconciliation_status"] = "not_available" if result["reconciliation_difference"] is None else "passed" if abs(financial_analysis_sector_numbers.decimal(result["reconciliation_difference"])) <= 1 else "failed"
    # The period-end equity must equal its own components whatever the
    # comparison column holds: a comparison set aside as unbalanced must not
    # take this check with it.
    import financial_analysis.sector_inputs as financial_analysis_sector_inputs
    end_gap = financial_analysis_sector_inputs.equity_components_gap(values)
    if end_gap is not None:
        result["end_components_difference"] = financial_analysis_sector_numbers.number(end_gap)
        if abs(end_gap) > 1:
            # A small gap under a total the balance confirms (480 = 400 − 770)
            # is a typo in a component, not in the equity: TGMQ 2026Q3, report
            # 19198, components −27 053 501 against 480 = 400 − 770 = −27 053 601.
            # The movement is then not reconciled by component.
            if closing_gap_is_immaterial(values, end_gap):
                result["closing_components_difference"] = financial_analysis_sector_numbers.number(end_gap)
                result["reconciliation_status"] = "not_available"
                return result
            result["reconciliation_status"] = "failed"
            return result
    # An opening total the balance confirms (400 − 770), whose components
    # miss it, leaves no movement to reconcile: the change in equity is read
    # off two confirmed totals, its sources off one side that does not add
    # up (KSCM 2026Q3: the opening components are 30.1 above 480 = 400 − 770).
    # The closing column, checked above, still decides.
    open_gap = financial_analysis_sector_inputs.equity_components_gap(opening)
    if end_gap is not None and abs(end_gap) <= 1 and open_gap is not None and abs(open_gap) > 1 \
            and balance_gate(opening)["status"] == "passed":
        result["opening_components_difference"] = financial_analysis_sector_numbers.number(open_gap)
        result["reconciliation_status"] = "not_available"
    return result


# Profit is «formed by exchange differences» when the net FX result is more
# than this share of profit before tax (bank sector tab of the specification).
# Checked on the 2026 H1/9M filings: BRBN 31%, UNVB 31%, HMKB 33%, IPKY 46%,
# UZMK 47%, SQBN 71%, GRBK 114%, KSCM 128%, QZSM 255%, OCBK 910% are caught;
# ALKB 28%, MCBA 22%, UZAS 19%, UZMT 18%, INFB 17% and ORFI 13% are not.
FX_SHARE_OF_PRETAX = Decimal(30)


def profit_quality(values, previous):
    op = financial_analysis_sector_numbers.change(values.get("operating_income"), previous.get("operating_income"))
    profit = financial_analysis_sector_numbers.change(values.get("net_income"), previous.get("net_income"))
    fx, fx_prev = financial_analysis_sector_numbers.difference(values.get("fx_income"), values.get("fx_expenses")), financial_analysis_sector_numbers.difference(previous.get("fx_income"), previous.get("fx_expenses"))
    fx_delta = financial_analysis_sector_numbers.difference(fx, fx_prev)
    pretax = financial_analysis_sector_numbers.decimal(values.get("profit_before_tax"))
    # A share only of a positive FX result in a positive pre-tax profit: an
    # FX loss forms no profit, and a share of a loss says nothing.  The old
    # rule — FX change ≥ half of the profit change — called UTGA's shrinking
    # FX loss and UZTL's 5% FX result «profit formed by exchange differences»
    # and missed SQBN's 71%.
    fx_share = fx / pretax * 100 if fx is not None and pretax and fx > 0 and pretax > 0 else None
    driver = "unknown"
    unrealized = financial_analysis_sector_numbers.decimal(values.get("unrealized_fair_value_gain"))
    if unrealized is not None and (financial_analysis_sector_numbers.decimal(values.get("net_income")) or 0) > 0 and unrealized > 0 and unrealized >= financial_analysis_sector_numbers.decimal(values["net_income"]) * Decimal("0.5"):
        driver = "unrealized_revaluation"
    elif fx_share is not None and fx_share > FX_SHARE_OF_PRETAX:
        driver = "FX-driven"
    return {"method_id": "nsbu-profit-quality-1.1", "operating_profit_change": op,
            "net_profit_change": profit, "net_fx_result_current": financial_analysis_sector_numbers.number(fx), "net_fx_result_previous": financial_analysis_sector_numbers.number(fx_prev),
            "net_fx_result_change": financial_analysis_sector_numbers.number(fx_delta),
            "net_fx_share_of_pretax": financial_analysis_sector_numbers.number(fx_share),
            "driver": driver, "cash_confirmation": "not_available"}


def trend_state(points):
    """Describe only trends supported by comparable observations.

    Two observations are a comparison, not a trend.  Three comparable points
    can establish a direction; saying that a metric fell three times in a row
    requires four observations.  Context fields are part of comparability so a
    year, YTD and standalone quarter can never be joined into one sequence.
    """
    clean = []
    for point in points or []:
        value = financial_analysis_sector_numbers.decimal(point.get("value"))
        period = point.get("period")
        if value is None or not period:
            continue
        clean.append({**point, "value": financial_analysis_sector_numbers.number(value)})
    clean.sort(key=lambda item: str(item["period"]))
    if not clean:
        return {"status": "unavailable", "points": 0, "direction": None, "consecutive_moves": 0}
    contexts = {
        (item.get("period_basis"), item.get("accounting_standard"), item.get("consolidation_scope"))
        for item in clean
    }
    if len(contexts) > 1:
        return {"status": "not_comparable", "points": len(clean), "direction": None, "consecutive_moves": 0}
    if len(clean) == 1:
        return {"status": "single_point", "points": 1, "direction": None, "consecutive_moves": 0}
    moves = [clean[index]["value"] - clean[index - 1]["value"] for index in range(1, len(clean))]
    direction = "up" if all(move > 0 for move in moves) else "down" if all(move < 0 for move in moves) else "mixed"
    if len(clean) == 2:
        status = "comparison_only"
    elif direction == "down" and len(moves) >= 3:
        status = "three_consecutive_declines"
    elif direction in {"up", "down"}:
        status = "trend"
    else:
        status = "mixed"
    return {"status": status, "points": len(clean), "direction": direction,
            "consecutive_moves": len(moves) if direction in {"up", "down"} else 0,
            "periods": [item["period"] for item in clean]}
