"""Validate classification, units, source context and financial identities before publication."""
from __future__ import annotations
from datetime import date
from decimal import Decimal
from financial_analysis.sector_models import ValidatedFiling
import financial_analysis.sector_calculations as financial_analysis_sector_calculations
import financial_analysis.sector_inputs as financial_analysis_sector_inputs
import financial_analysis.sector_language as financial_analysis_sector_language
import financial_analysis.sector_numbers as financial_analysis_sector_numbers
import financial_analysis.sector_templates as financial_analysis_sector_templates
import re


def subtotal_notes(lines, lang):
    """One note per outcome and column for the Form №1 lines reconciliation changed."""
    found = {}
    for key, row in sorted(lines.items()):
        for column, outcome in (row.get("reconciliation") or {}).items():
            found.setdefault((outcome["status"], column), []).append(key.split(":c", 1)[-1])
    notes = []
    for (status, column), codes in sorted(found.items()):
        listed = ", ".join(codes)
        when = financial_analysis_sector_language.tr(lang, " на начало периода", " davr boshidagi", " at the start of the period") if column == "previous" else ""
        if status == "repaired":
            message = financial_analysis_sector_language.tr(
                lang, f"Строка {listed} формы №1{when} не сходится с итогами самой формы; использована сумма, которую дают её слагаемые и итог раздела.",
                f"1-shakl{when} {listed}-satri shaklning o‘z yakunlariga mos kelmaydi; uning tarkibiy qismlari va bo‘lim yakuni beradigan summa olindi.",
                f"Form 1 line {listed}{when} disagrees with the form's own totals; the amount its parts and the section total give is used.")
        else:
            message = financial_analysis_sector_language.tr(
                lang, f"Строка {listed} формы №1{when} противоречит итогам самой формы; показатели на её основе не рассчитываются.",
                f"1-shakl{when} {listed}-satri shaklning o‘z yakunlariga zid; unga asoslangan ko‘rsatkichlar hisoblanmaydi.",
                f"Form 1 line {listed}{when} contradicts the form's own totals; indicators built on it are not calculated.")
        notes.append({"code": f"FORM1_SUBTOTAL_{status.upper()}" + ("_OPENING" if column == "previous" else ""),
                      "severity": "warning", "lines": [f"form1:c{code}" for code in codes], "message": message})
    return notes


def corrected_notes(lines, lang):
    """One note naming the lines whose amount a review corrected."""
    codes = [key.split(":c", 1)[-1] for key, row in sorted(lines.items()) if row.get("filed") is not None]
    if not codes:
        return []
    listed = ", ".join(codes)
    return [{"code": "LINE_CORRECTED", "severity": "info", "lines": codes, "message": financial_analysis_sector_language.tr(
        lang, f"Сумма в строке {listed} отчёта ошибочна; в расчётах использована исправленная.",
        f"Hisobotning {listed}-satridagi summa xato; hisob-kitobda tuzatilgani olingan.",
        f"The amount on line {listed} of the report is wrong; the calculations use the corrected one.")}]


def validate_filing(snapshot, issuer, lang, today, workbook=None, period_label=None):
    today = today or date.today()
    values, previous, opening, lines = financial_analysis_sector_inputs.prepare_inputs(snapshot, workbook)
    resolution = snapshot.get("template_resolution") or financial_analysis_sector_templates.resolve_template(issuer, snapshot.get("organization_type"), today)
    template = resolution["selected_template"]
    org = snapshot.get("organization_type")
    standard, period = snapshot.get("standard", "nsbu"), snapshot.get("period")
    period_text = period_label or period or "—"
    source = snapshot.get("source") or {}
    source_url = source.get("url")
    data_quality = [dict(item) for item in (snapshot.get("quality") or {}).get("data_quality") or []
                    if item.get("code") not in {"BALANCE_COMPONENTS_MISSING", "BALANCE_IDENTITY_FAILED", "SECTOR_TEMPLATE_MISSING"}]
    codes = financial_analysis_sector_templates.block_codes(template)
    # A bank's generic catalog "operating income" is often pre-tax income.
    # It cannot enter a bank verdict without a dedicated source mapping.
    if template in {"bank", "microfinance_bank", "microfinance"}:
        values.pop("operating_income", None)
        previous.pop("operating_income", None)
    balance = financial_analysis_sector_calculations.balance_gate(values, snapshot.get("rounding_unit", 1))
    if balance["status"] != "passed" and values:
        data_quality.append({**balance, "message": financial_analysis_sector_language.tr(lang, "Баланс не прошёл сверку: проверьте компоненты и единицы.", "Balans tekshiruvdan o‘tmadi: tarkib va birliklarni tekshiring.", "Balance validation failed: check components and units.")})
    data_quality.extend(subtotal_notes(lines, lang))
    data_quality.extend(corrected_notes(lines, lang))
    if resolution["resolution_status"] == "classification_conflict":
        data_quality.append({"code": "CLASSIFICATION_CONFLICT", "severity": "blocking", "message": financial_analysis_sector_language.tr(lang, "Источники классификации противоречат друг другу.", "Tasnif manbalari bir-biriga zid.", "Classification sources conflict.")})
    if (template in financial_analysis_sector_templates.FINANCIAL_TYPES or org in financial_analysis_sector_templates.FINANCIAL_TYPES) and template != org:
        data_quality.append({"code": "TEMPLATE_FORM_MISMATCH", "severity": "blocking",
                             "message": financial_analysis_sector_language.tr(lang, "Отраслевой шаблон не соответствует типу исходной формы.", "Tarmoq shabloni asl shakl turiga mos emas.", "The sector template does not match the source form type.")})
    if snapshot.get("scope") == "consolidated" and not snapshot.get("scope_verified"):
        data_quality.append({"code": "SCOPE_NOT_VERIFIED", "severity": "blocking", "message": financial_analysis_sector_language.tr(lang, "Консолидированный периметр не подтверждён источником.", "Konsolidatsiya doirasi manbada tasdiqlanmagan.", "Consolidated scope is not verified by the source.")})
    for key, row in lines.items():
        if row.get("conflict"):
            data_quality.append({"code": "DUPLICATE_SOURCE_LINE", "severity": "blocking", "message": key})
        for field, expected in (("period", period), ("accounting_standard", standard.upper()), ("issuer_id", issuer["id"])):
            if row.get(field) is not None and str(row[field]).upper() != str(expected).upper():
                data_quality.append({"code": "FACT_CONTEXT_MISMATCH", "severity": "blocking", "message": f"{key}: {field}"})
    # A thousandfold form discrepancy cannot be silently repaired by scaling.
    scale = financial_analysis_sector_numbers.ratio(abs(financial_analysis_sector_numbers.decimal(values.get("net_income")) or 0), values.get("total_assets"))
    declared_units = snapshot.get("form_units") or {}
    if (scale is not None and scale > 100) or len(set(declared_units.values())) > 1:
        data_quality.append({"code": "blocked_unit_mismatch", "severity": "blocking", "message": financial_analysis_sector_language.tr(lang, "Масштаб Форм №1 и №2 не сопоставим; коэффициенты скрыты.", "1- va 2-shakl masshtablari mos emas; koeffitsiyentlar yashirilgan.", "Form 1 and Form 2 scales are incompatible; ratios are withheld.")})
    if template == "investment_fund_ifrs_annual" and (standard != "ifrs" or not snapshot.get("audited")):
        data_quality.append({"code": "AUDITED_IFRS_REQUIRED", "severity": "blocking", "message": financial_analysis_sector_language.tr(lang, "Нужна аудированная годовая МСФО фонда.", "Fondning auditdan o‘tgan yillik MHXS hisoboti kerak.", "The fund requires audited annual IFRS statements.")})
    if template == "spv":
        data_quality.append({"code": "SPV_ASSET_LINK_REQUIRED", "severity": "blocking", "message": financial_analysis_sector_language.tr(lang, "Не подтверждены обеспечивающие активы и денежные потоки SPV.", "SPV ta’minot aktivlari va pul oqimlari tasdiqlanmagan.", "SPV backing assets and cash flows have not been verified.")})
    if not source_url and values:
        data_quality.append({"code": "SOURCE_NOT_VERIFIED", "severity": "blocking", "message": financial_analysis_sector_language.tr(lang, "Нет ссылки на исходный документ.", "Asl hujjat havolasi yo‘q.", "The source document link is missing.")})
    capital = financial_analysis_sector_calculations.capital_analysis(values, opening)
    quality = financial_analysis_sector_calculations.profit_quality(values, previous)
    return_opening = opening
    if org in {"bank", "microfinance", "microfinance_bank"}:
        # A bank's comparison can be last quarter or last year's same quarter.
        # Only a dated year opening may average a cumulative YTD profit.
        sources = snapshot.get("comparison_sources") or {}
        year_start = f"{int(str(period)[:4]) - 1}-12-31" if period else None
        if sources.get("opening_from_filing") and sources.get("opening_date") != year_start:
            return_opening = snapshot.get("return_opening_values") or {}
    computed_ratios = (financial_analysis_sector_calculations.enterprise_ratios(lines, org, standard, period, methods=snapshot.get("formula_methods"))
                       or financial_analysis_sector_calculations.financial_ratios(values, previous, return_opening, org, standard, period, methods=snapshot.get("financial_formula_methods")))
    if org == "non_financial":
        # P1/P4 remain the separately named statutory closing-balance and
        # pre-tax methods. They are not substitutes for net-profit ROA/ROE.
        computed_ratios += financial_analysis_sector_calculations.return_ratios(values, opening, standard, period)
    for item in computed_ratios:
        disclosed = financial_analysis_sector_numbers.decimal((snapshot.get("reported_ratios") or {}).get(item["metric"]))
        if item["unit"] == "percent" and disclosed is not None and item["raw_result"] is not None and abs(disclosed - financial_analysis_sector_numbers.decimal(item["raw_result"])) > Decimal("0.1"):
            data_quality.append({"code": "PERCENTAGE_RECONCILIATION_FAILED", "severity": "blocking", "message": item["metric"]})
    if capital["reconciliation_status"] == "failed":
        data_quality.append({"code": "CAPITAL_COMPONENTS_MISMATCH", "severity": "blocking", "message": financial_analysis_sector_language.tr(lang, "Изменение капитала не сходится с его компонентами.", "Kapital o‘zgarishi uning tarkibiga mos emas.", "Equity movement does not reconcile to its components.")})
    elif capital.get("closing_components_difference") is not None:
        difference = capital["closing_components_difference"]
        gap = abs(financial_analysis_sector_numbers.decimal(difference))
        shown = f"{gap:,.1f}".replace(",", " ").removesuffix(".0")
        if lang != "en":
            shown = shown.replace(".", ",")
        data_quality.append({"code": "CAPITAL_CLOSING_COMPONENTS_CONFLICT", "severity": "warning",
                             "difference": difference,
                             "message": financial_analysis_sector_language.tr(
                                 lang, f"Составляющие капитала на конец периода расходятся с итогом стр.480 на {shown} тыс. сум; итог подтверждает баланс (стр.400 − стр.770), поэтому использован он. Изменение капитала по составляющим не сверяется.",
                                 f"Davr oxiridagi kapital tarkibiy qismlari 480-satr yakunidan {shown} ming so‘mga farq qiladi; yakunni balans (400-satr − 770-satr) tasdiqlaydi, shuning uchun u olindi. Kapital o‘zgarishi tarkibiy qismlar bo‘yicha solishtirilmaydi.",
                                 f"The closing equity components differ from line 480 by {shown} thousand UZS; the balance (line 400 − line 770) confirms the total, so it is used. The equity movement is not reconciled by component.")})
    elif capital.get("opening_components_difference") is not None:
        data_quality.append({"code": "CAPITAL_OPENING_COMPONENTS_CONFLICT", "severity": "warning",
                             "difference": capital["opening_components_difference"],
                             "message": financial_analysis_sector_language.tr(
                                 lang, "Составляющие капитала на начало периода не сходятся с итогом стр.480, который подтверждает баланс; изменение капитала по составляющим не сверяется.",
                                 "Davr boshidagi kapital tarkibiy qismlari balans tasdiqlagan 480-satr yakuniga mos kelmaydi; kapital o‘zgarishi tarkibiy qismlar bo‘yicha solishtirilmaydi.",
                                 "The opening equity components do not add up to line 480, which the balance confirms; the equity movement is not reconciled by component.")})
    if not period or not values:
        status = "no_source"
    elif any(q.get("severity") == "blocking" for q in data_quality):
        status = "mapping_failed" if any(q.get("code") == "SOURCE_MAPPING_FAILED" for q in data_quality) else "quality_blocked"
    else:
        status = "available"
    year = int(str(period)[:4]) if period and str(period)[:4].isdigit() else today.year
    quarter = int(str(period)[-1]) if period and re.fullmatch(r"\d{4}Q[1-4]", period) else 4
    end = date(year, quarter * 3, (31, 30, 30, 31)[quarter - 1])
    if status == "available" and (today - end).days > snapshot.get("max_age_days", 550 if standard == "ifrs" else 210):
        status = "stale"
    # An issuer that has stopped filing is still analyzable from its last
    # traceable statement.  Keep the distinct ``stale`` status and date so it
    # can never be mistaken for current information, but do not turn a valid
    # historical report into an empty screen.
    publishable = status in {"available", "stale"}
    ratios = computed_ratios if publishable else []
    if template == "commodity_exchange" and any(values.get(k) is None for k in ("own_cash", "client_cash", "settlement_liabilities")):
        ratios = [r for r in ratios if r["metric"].startswith("P") or r["metric"] in {"roe", "roa"}]
    return ValidatedFiling(snapshot=snapshot, issuer=issuer, lang=lang, today=today, values=values, previous=previous, opening=opening, lines=lines, resolution=resolution, template=template, org=org, standard=standard, period=period, period_text=period_text, source=source, source_url=source_url, data_quality=data_quality, codes=codes, balance=balance, capital=capital, quality=quality, status=status, year=year, end=end, publishable=publishable, ratios=ratios)
