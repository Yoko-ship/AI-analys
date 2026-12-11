"""Terminal projections of published financials. Never fill missing figures.

All statement amounts at this boundary are UZS, as in financial_series.
No ingestion, network calls or model-generated figures belong here.
"""
from __future__ import annotations

import math
import re
from financial_analysis.profitability import return_on


def number(value):
    if value is None or isinstance(value, bool):
        return None
    try:
        value = float(value)
        return value if math.isfinite(value) else None
    except (ValueError, TypeError):
        return None


def ratio(numerator, denominator, scale=1):
    n, d = number(numerator), number(denominator)
    return n / d * scale if n is not None and d is not None and d > 0 else None


def growth(values, end, years, *, inflation=None, fx=None):
    end = str(end)
    start = str(int(end[:4]) - years) + end[4:]
    first, last = number(values.get(start)), number(values.get(end))
    result = {"start": start, "end": end, "years": years, "nominal": None,
              "real": None, "usd": None, "reason": None}
    if first is None or last is None:
        return {**result, "reason": "MISSING_ENDPOINT"}
    if first <= 0 or last <= 0:
        return {**result, "reason": "NON_POSITIVE_ENDPOINT"}
    factor = last / first
    result["nominal"] = (factor ** (1 / years) - 1) * 100
    if len(end) > 4:
        return result
    rates = [number((inflation or {}).get(str(y))) for y in range(int(start) + 1, int(end) + 1)]
    if all(r is not None and r > -100 for r in rates):
        result["real"] = ((factor / math.prod(1 + r / 100 for r in rates)) ** (1 / years) - 1) * 100
    first_fx, last_fx = number((fx or {}).get(start)), number((fx or {}).get(str(end)))
    if first_fx and last_fx and first_fx > 0 and last_fx > 0:
        result["usd"] = ((factor * first_fx / last_fx) ** (1 / years) - 1) * 100
    return result


def values(data, field):
    return (data.get("series", {}).get(field) or {}).get("values", {})


NON_TRADING = frozenset({"bank", "fund", "insurance", "financial"})


def margins(v, kind):
    """Operating margin, gross margin (P5) and gross profit / cost of sales (P6).

    A statement whose gross profit is not below its revenue carries no cost of
    sales, so it establishes neither gross measure (the filing's P5 = 100%
    case); an operating result may be a loss and keeps its sign.
    """
    if kind in NON_TRADING:
        return {"operating_margin": None, "gross_margin": None, "gross_markup": None}
    revenue, gross = v("net_revenue"), v("gross_profit")
    cost = revenue - gross if revenue is not None and gross is not None and gross < revenue else None
    return {"operating_margin": ratio(v("operating_income"), revenue, 100),
            "gross_margin": ratio(gross, revenue, 100) if cost is not None else None,
            "gross_markup": ratio(gross, cost, 100)}


def snapshot(data, *, kind="industry", year=None, market_cap=None):
    periods = sorted(p for p in data.get("periods", []) if re.fullmatch(r"\d{4}", str(p)))
    period = str(year) if year is not None else (periods[-1] if periods else None)
    quarter = re.fullmatch(r"(\d{4})Q([1-4])", period or "")
    months = int(quarter[2]) * 3 if quarter else 12
    if quarter and data.get("period_basis") != "cumulative_ytd":
        data = {**data, "series": {}}
    v = lambda field: number(values(data, field).get(period))
    profit, equity, assets = v("net_profit"), v("total_equity"), v("total_assets")
    prior = str(int(period[:4]) - 1) if period else None
    returns = {}
    for code, field in (("roe", "total_equity"), ("roa", "total_assets")):
        opening = number(values(data, field).get(prior))
        returns[code] = return_on(profit if not quarter or opening not in (None, 0) else None,
                                 v(field), opening, months=months)
    roe = returns["roe"]
    if (roe["calculation_status"] == "invalid_denominator" and roe["denominator_basis"] == "average"
            and roe["denominator_value"] < 0):
        # MON displays this signed percentage alongside its negative-equity basis.
        roe["signed_value"] = number(roe["annualised_net_income"] / roe["denominator_value"] * 100)
    earnings = profit
    if quarter and months < 12:
        annual_profit = number(values(data, "net_profit").get(prior))
        previous_ytd = number(values(data, "net_profit").get(prior + period[4:]))
        # Both flows must cover the same number of months to roll the annual forward.
        earnings = annual_profit + profit - previous_ytd if None not in (annual_profit, profit, previous_ytd) else None
    result = {"period": period, "standard": data.get("standard", "NSBU"),
              "scope": data.get("scope") or "separate", "kind": kind,
              "net_profit": profit, "equity": equity, "assets": assets,
              "revenue": None if kind in {"bank", "fund"} else v("net_revenue"),
              "roe": returns["roe"]["value"], "roa": returns["roa"]["value"],
              "de": None if kind in {"bank", "fund", "insurance", "financial"} else ratio(v("total_liabilities"), equity),
              "pe": ratio(market_cap, earnings), "pb": ratio(market_cap, equity),
              "ps": None if kind in {"bank", "fund"} else ratio(market_cap, v("net_revenue")),
              "ep": ratio(earnings, market_cap, 100), "return_basis": returns,
              "cg3": None, "cg5": None, "dy": None, "npl": None, "nim": None, "cost_of_risk": None,
              # Filing ratios restated on these same statement lines, so a
              # report card's peer median compares one definition throughout.
              **margins(v, kind), "equity_to_assets": ratio(equity, assets, 100),
              "loans_to_deposits": None, "cost_to_income": None,
              "source": (data.get("period_sources") or {}).get(period),
              "issues": [g for g in data.get("data_gaps", []) if g.get("period") == period]}
    if period and kind == "bank" and not quarter:
        from financial_analysis.sector_calculations import financial_ratios
        current = {field:v(field) for field in data.get("series", {})}
        opening = {field:number(values(data, field).get(prior)) for field in data.get("series", {})}
        if current.get("net_interest_income_before_provisions") is None:
            income, expense = v("interest_income"), v("interest_expense")
            if income is not None and expense is not None:
                # Reviewed IFRS stores expense as a negative amount; NSBU
                # commonly supplies its positive magnitude. Both are costs.
                current["net_interest_income_before_provisions"] = income - abs(expense)
        for item in financial_ratios(current, {}, opening, "bank", "ifrs" if data.get("standard") == "MSFO" else "nsbu", period):
            if item["metric"] in {"nim", "cost_of_risk"}:result[item["metric"]] = item["value"]
    reasons = {}
    for metric in ('roe', 'roa', 'pe', 'ep', 'pb', 'de', 'nim', 'cost_of_risk', 'npl'):
        if result[metric] is not None:
            continue
        code = 'MISSING_FINANCIALS'
        if (metric in {'nim', 'cost_of_risk', 'npl'} and kind != 'bank') or (metric == 'de' and kind in {'bank', 'fund', 'insurance', 'financial'}):
            code = 'NOT_APPLICABLE'
        elif metric in {'pe', 'ep', 'pb'} and (number(market_cap) is None or number(market_cap) <= 0):
            code = 'MARKET_CAP_UNAVAILABLE'
        elif metric in {'pe', 'ep'} and quarter and months < 12 and earnings is None:
            code = 'MISSING_TTM_EARNINGS'
        elif metric == 'pe' and earnings is not None and earnings <= 0:
            code = 'NON_POSITIVE_PROFIT'
        elif metric == 'roe' and returns['roe']['calculation_status'] == 'invalid_denominator':
            code = 'NON_POSITIVE_EQUITY'
        elif metric in {'roe', 'pb', 'de'} and equity is not None and equity <= 0:
            code = 'NON_POSITIVE_EQUITY'
        elif metric in {'nim', 'cost_of_risk'}:
            code = 'MISSING_BANK_FIELDS'
        elif metric in {'roe', 'roa'} and quarter and returns[metric]['opening_balance'] is None:
            code = 'MISSING_OPENING_BALANCE'
        elif metric == 'npl':
            code = 'MISSING_CBU_DATA'
        reasons[metric] = {'code': code}
    if period:
        for years in (3, 5):
            item = growth(values(data, "net_profit"), period, years)
            result[f"cg{years}"] = item["nominal"]
            if item['reason']:
                reasons[f'cg{years}'] = {'code': item['reason'], 'start': item['start'], 'end': item['end']}
    result['metric_reasons'] = reasons
    return result


def peers(base, candidates):
    return [r for r in candidates if r.get("ticker") != base.get("ticker")
            and all(r.get(k) == base.get(k) for k in ("kind", "standard", "scope", "period"))]


def reconcile(nsbu, ifrs):
    rows = []
    for field in ("net_revenue", "net_profit", "total_assets", "total_equity", "total_liabilities"):
        left, right = values(nsbu, field), values(ifrs, field)
        for period in sorted(set(left) | set(right), reverse=True):
            a, b = number(left.get(period)), number(right.get(period))
            rows.append({"field": field, "period": period, "nsbu": a, "ifrs": b,
                         "difference": b - a if a is not None and b is not None else None,
                         "nsbu_source": (nsbu.get("period_sources") or {}).get(period),
                         "ifrs_source": (ifrs.get("period_sources") or {}).get(period)})
    return {"rows": rows, "nsbu_scope": nsbu.get("scope") or "separate", "ifrs_scope": ifrs.get("scope"),
            "same_scope": (nsbu.get("scope") or "separate") == ifrs.get("scope")}


def quarters(data, field="net_profit"):
    if data.get("period_basis") == "cumulative_ytd":
        return {"rows": [], "reason": "CUMULATIVE_NOT_STANDALONE"}
    source, rows = values(data, field), []
    for p in sorted(source):
        if not re.fullmatch(r"\d{4}Q[1-4]", p) or int(p[:4]) < 2022:
            continue
        year, quarter = int(p[:4]), int(p[-1])
        current, prior = number(source[p]), number(source.get(f"{year-1}Q{quarter}"))
        index = year * 4 + quarter - 1
        trailing = [number(source.get(f"{i//4}Q{i%4+1}")) for i in range(index - 3, index + 1)]
        annual = [number(source.get(f"{year}Q{q}")) for q in range(1, 5)]
        total = sum(annual) if all(v is not None for v in annual) else None
        same_quarter = {k[:4]: v for k, v in source.items() if k.endswith(f"Q{quarter}")}
        cagr = growth(same_quarter, str(year), 3)
        reasons = {}
        if current is None or prior is None or prior <= 0:
            reasons["yoy"] = {"code": "NON_POSITIVE_BASE" if prior is not None and prior <= 0 else "MISSING_COMPARATIVE_INPUT",
                              "required_period": f"{year-1}Q{quarter}"}
        missing_trailing = [f"{i//4}Q{i%4+1}" for i, v in zip(range(index - 3, index + 1), trailing) if v is None]
        if missing_trailing:
            reasons["ltm"] = {"code": "MISSING_QUARTERS", "periods": missing_trailing}
        if total is None or total <= 0:
            reasons["seasonality"] = {"code": "INCOMPLETE_YEAR" if total is None else "NON_POSITIVE_YEAR"}
        if cagr["reason"]:
            reasons["cg3"] = {"code": cagr["reason"], "start": f"{year-3}Q{quarter}", "end": p}
        rows.append({"period": p, "value": current,
                     "yoy": (current / prior - 1) * 100 if current is not None and prior is not None and prior > 0 else None,
                     "ltm": sum(trailing) if all(v is not None for v in trailing) else None,
                     "seasonality": ratio(current, total, 100),
                     "cg3": cagr["nominal"], "metric_reasons": reasons})
    return {"rows": rows, "reason": None}


def dividend(items, price, *, today=None, share_type="ordinary", resolutions=()):
    """Per-share amount from the latest applicable dividend decision for the priced class."""
    from datetime import date
    today = today or date.today()
    eligible = []
    for item in items:
        try:
            day = date.fromisoformat(str(item.get('decision_date'))[:10])
        except ValueError:
            continue
        amount = number(item.get(f'{share_type}_amount'))
        if amount is not None and amount > 0 and 0 <= (today-day).days <= 366:
            eligible.append((day, amount, item))
    for decision in resolutions:
        published = date.fromisoformat(decision['pub_date'][:10])
        day = date.fromisoformat(decision['decision_date'])
        if (share_type == 'ordinary' and decision.get('ordinary_amount') == 0
                and day <= published <= today and 0 <= (today-day).days <= 366):
            eligible.append((day, 0.0, decision))
    latest = max(eligible, key=lambda r: (r[0], r[1] > 0), default=None)
    return {'dy':ratio(latest[1], price, 100) if latest else None,
            'basis':'latest_decision', 'share_type':share_type, 'decision':latest[2] if latest else None}
