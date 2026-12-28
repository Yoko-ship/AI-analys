"""Sector inputs. Pure deterministic rules."""
from __future__ import annotations

from decimal import Decimal

import financial_analysis.balance_subtotals as financial_analysis_balance_subtotals
import financial_analysis.sector_numbers as financial_analysis_sector_numbers
import re


FORM1 = {"c400": "total_assets", "c480": "total_equity", "c770": "total_liabilities",
         "c390": "current_assets", "c320": "cash", "c370": "short_term_investments",
         "c210": "receivables", "c140": "inventories", "c600": "current_liabilities",
         "c490": "long_term_liabilities", "c130": "non_current_assets", "c012": "fixed_assets", "c100": "construction_in_progress",
         "c030": "long_term_investments", "c410": "share_capital", "c420": "additional_capital",
         "c430": "reserve_capital", "c440": "treasury_shares", "c450": "retained_earnings",
         "c460": "target_receipts", "c470": "future_expense_reserves"}


FORM2 = {"c010": "revenue", "c020": "cost_of_sales", "c030": "gross_profit",
         "c040": "period_expenses", "c090": "other_operating_income", "c100": "operating_income",
         "c110": "financial_income", "c150": "fx_income", "c170": "financial_expenses",
         "c180": "interest_expenses", "c200": "fx_expenses", "c240": "profit_before_tax", "c270": "net_income"}


EXPENSE_LINES = {"c020", "c040", "c170", "c180", "c200"}


def statement_rows(sheet, form):
    rows = sheet.get("table_rows") or []
    start = next((i for i, row in enumerate(rows) if re.search(
        r"^чистая выручка от реализации|^доходы от оказания страховых услуг|^31\.\s*итого обязательств и собственного капитала",
        str(row.get("label") or ""), re.I)), None)
    if start is not None:
        bank_end = str(rows[start].get("label") or "").startswith("31.")
        boundary = start + 1 if bank_end else start
        rows = rows[boundary:] if form == "form2" else rows[:boundary]
    return [row for row in rows if not re.search(r"^(мфо|кфс|оконх|окпо|соато|период квартала|номер расчетного|присвоенные)", str(row.get("label") or ""), re.I)]


def bank_closing_totals(balance):
    """The bank form's totals at the period end: lines 14, 25, 30 and 31."""
    closing = {}
    for sheet in (balance or {}).get("sheets") or []:
        for row in statement_rows(sheet, "form1"):
            label = str(row.get("label") or "").strip().lower()
            match = re.match(r"^(14|25|30|31)\.\s*итого\s+", label)
            if match:
                cells = row.get("numeric_values") or (row.get("source_cells") or [])[1:]
                if cells:
                    closing[match[1]] = financial_analysis_sector_numbers.decimal(cells[-1])
    return closing


def bank_income_is_placeholder(income, balance):
    """Detect a zero income form attached to an incomplete bank balance."""
    closing = bank_closing_totals(balance)
    if not (closing.get("14") and closing["14"] > 0
            and closing.get("25") == closing.get("30") == closing.get("31") == 0):
        return False
    saw_amount = False
    for sheet in (income or {}).get("sheets") or []:
        for row in statement_rows(sheet, "form2"):
            cells = row.get("numeric_values") or (row.get("source_cells") or [])[1:]
            for cell in cells:
                value = financial_analysis_sector_numbers.decimal(cell)
                if value is not None:
                    if value:
                        return False
                    saw_amount = True
    return saw_amount


def source_line_pairs(workbook, form, known_codes=None):
    """Read explicit positions; never compress blanks or copy opening into end.

    In the parser's numeric_cells representation the original column indexes
    retain holes. The numeric_values fallback is accepted only for complete,
    unambiguous 3/5-cell exported layouts.

    A reviewed correction of a line (`line_fixes` beside the sheets, set by
    financial_columns.line_fixes.on_workbook) replaces the current amount while
    the filing still states the one it was made for; `filed` keeps that one.
    """
    result = {}
    for sheet in (workbook or {}).get("sheets") or []:
        for row in statement_rows(sheet, form):
            cells = row.get("numeric_cells") or []
            raw = list(row.get("numeric_values") or [])
            if row.get("source_cells"):
                original = row["source_cells"]
                known_codes = known_codes or (set(FORM2) if form == "form2" else set(FORM1) | {"c570", "c580"})
                code_index = next((i for i, v in enumerate(original) if financial_analysis_sector_numbers.decimal(v) is not None), None)
                if code_index is not None:
                    candidate = financial_analysis_sector_numbers.decimal(original[code_index])
                    if candidate != int(candidate) or f"c{int(candidate):03d}" not in known_codes:
                        continue
                    count = 4 if form == "form2" else 2
                    raw = original[code_index:code_index + count + 1]
                    raw += [None] * (count + 1 - len(raw))
            elif cells:
                columns = [c.get("column_index", c.get("index")) for c in cells]
                if all(isinstance(c, int) for c in columns):
                    cell_map = dict(zip(columns, [c.get("value") for c in cells]))
                    raw = [cell_map.get(c) for c in range(min(columns), max(columns) + 1)]
            if len(raw) not in (3, 5):
                continue
            code_number = financial_analysis_sector_numbers.decimal(raw[0])
            if code_number is None or code_number != int(code_number) or not 0 < code_number < 2000:
                continue
            code = f"c{int(code_number):03d}"
            if len(raw) == 3:
                previous, current = financial_analysis_sector_numbers.decimal(raw[1]), financial_analysis_sector_numbers.decimal(raw[2])
            elif form == "form2":
                from financial_columns.nsbu import flow_pair, profit_or_loss_line
                result_line = profit_or_loss_line(str(row.get("label") or ""))
                previous = financial_analysis_sector_numbers.decimal(flow_pair(raw[1:3], profit_or_loss=result_line)["value"])
                current = financial_analysis_sector_numbers.decimal(flow_pair(raw[3:5], profit_or_loss=result_line)["value"])
                if code in EXPENSE_LINES:
                    previous = abs(previous) if previous is not None else None
                    current = abs(current) if current is not None else None
            else:
                continue
            if code in result:
                # A duplicated code in another statement cannot overwrite one.
                if result[code]["current"] != financial_analysis_sector_numbers.number(current):
                    result[code]["conflict"] = True
                continue
            result[code] = {"current": financial_analysis_sector_numbers.number(current), "previous": financial_analysis_sector_numbers.number(previous),
                            "raw_current": str(current) if current is not None else None,
                            "raw_previous": str(previous) if previous is not None else None,
                            "source_line_id": f"{form}:{code}", "label": row.get("label"),
                            "source_url": workbook.get("source_url"),
                            "sheet": sheet.get("sheet", sheet.get("name")), "row": row.get("row", row.get("row_index"))}
    for code, fix in ((workbook or {}).get("line_fixes") or {}).items():
        row = result.get(code) or {}
        stated = financial_analysis_sector_numbers.decimal(row.get("raw_current"))
        # A cost is read here without its sign: the correction takes the reading's.
        sign = -1 if stated is not None and stated * Decimal(str(fix["filed"])) < 0 else 1
        if stated is not None and abs(stated - sign * Decimal(str(fix["filed"]))) <= 1:
            value = sign * Decimal(str(fix["value"]))
            row.update(current=financial_analysis_sector_numbers.number(value), raw_current=str(value), filed=str(stated))
    return result


def blank_column(values):
    """Whether a statement column carries no amounts.

    A column in which every mapped amount is zero, or none is filled, is how
    a filing leaves its comparison (or, after a parser miss, its current)
    column empty.  Reading it as a set of real zeros produced «снизился на
    100%» and «−100%» for whole balance sheets, so such a column is treated as
    absent and the comparison comes from the issuer's other filings.
    """
    amounts = [financial_analysis_sector_numbers.decimal(value) for value in values]
    amounts = [amount for amount in amounts if amount is not None]
    return not amounts or all(amount == 0 for amount in amounts)


def prior_column_blank(lines, form):
    mapping = FORM1 if form == "form1" else FORM2
    rows = [lines.get(f"{form}:{code}") for code in mapping]
    return blank_column(row.get("raw_previous", row.get("previous")) for row in rows if row is not None)


# A comparison column whose assets differ from equity plus liabilities by
# more than this share is not a balance sheet of one date.  On the 2026
# filings the gaps are either nil, a typo of 0.013% (TKDM, kept) or material:
# AGBA 2026Q1 0.9%, DORI 1.9%, MCBA 2026Q2 11%, BECM 2025Q3 over 100%.
COMPARISON_BALANCE_TOLERANCE = Decimal("0.005")

# Lines a template reads beyond Form №1's general set.  An exchange holds its
# trading participants' money in «Прочие кредиторские задолженности» (c760):
# URTS carries 6.83 of its 6.85 trn of liabilities there.
TEMPLATE_FORM1 = {"commodity_exchange": {"c760": "settlement_liabilities"}}


def column_unbalanced(assets, equity, liabilities):
    """Whether a comparison column's totals contradict each other materially."""
    a, e, l = (financial_analysis_sector_numbers.decimal(item) for item in (assets, equity, liabilities))
    if None in (a, e, l) or a <= 0:
        return False
    return abs(a - e - l) > a * COMPARISON_BALANCE_TOLERANCE


def prior_column_unbalanced(lines):
    rows = [lines.get(f"form1:{code}") or {} for code in ("c400", "c480", "c770")]
    return column_unbalanced(*(row.get("raw_previous", row.get("previous")) for row in rows))


EQUITY_COMPONENTS = (("share_capital", 1), ("additional_capital", 1), ("reserve_capital", 1), ("treasury_shares", -1),
                     ("retained_earnings", 1), ("target_receipts", 1), ("future_expense_reserves", 1))


def equity_components_gap(column):
    """Equity total less the sum Form №1 defines it by (стр.410+420+430−440+450+460+470)."""
    parts = [financial_analysis_sector_numbers.decimal(column.get(key)) for key, _ in EQUITY_COMPONENTS]
    total = financial_analysis_sector_numbers.decimal(column.get("total_equity"))
    if total is None or any(part is None for part in parts):
        return None
    return total - sum(part * sign for part, (_, sign) in zip(parts, EQUITY_COMPONENTS))


def sign_retained_earnings(column):
    """Read the sign of «нераспределённая прибыль (непокрытый убыток)» from line 480.

    An accumulated deficit typed without its minus (DORI 2026Q2: 17.8 bn
    where the equity total needs −17.8 bn) is the only reading under which
    the form's own sum holds; the sign is taken from that sum, never guessed.
    """
    gap = equity_components_gap(column)
    retained = financial_analysis_sector_numbers.decimal(column.get("retained_earnings"))
    if gap is None or retained is None or retained == 0 or abs(gap) <= 1:
        return
    if abs(gap + 2 * retained) <= 1:
        column["retained_earnings"] = financial_analysis_sector_numbers.number(-retained)


EQUITY_TOTAL_LINES = ("c480",)


def reconcile_subtotals(lines, balance_table=None):
    """Check the liquidity subtotals of ``lines`` against the form's own formulas.

    The parts of each subtotal (610…760 under 600) are read from the workbook
    when it is at hand; lines prepared earlier were reconciled then, and are
    checked again only against the totals they carry.
    """
    rows = {key.split(":", 1)[1]: row for key, row in lines.items() if key.startswith("form1:")}
    if balance_table:
        rows = {**source_line_pairs(balance_table, "form1", financial_analysis_balance_subtotals.ALL_CODES), **rows}
    changed = financial_analysis_balance_subtotals.apply(lines, financial_analysis_balance_subtotals.reconcile(rows))
    # The equity total (480) is repaired only where its components and the
    # balance (780 − 770) agree on another amount: BECM 2025Q3 printed
    # 96 373 091 for 596 373 091, UZIR 2026Q3 1 010 784 365 for 1 010 784 356.
    # It is never withheld: the balance and capital checks judge a 480 no
    # two witnesses correct, and block the filing on it.
    equity = {code: {column: resolution for column, resolution in columns.items() if resolution["status"] == "repaired"}
              for code, columns in financial_analysis_balance_subtotals.reconcile(rows, EQUITY_TOTAL_LINES).items()}
    return changed + financial_analysis_balance_subtotals.apply(lines, equity)


def reviewed_observations(snapshot):
    """Keep the dated evidence for each confirmed catalogue correction."""
    fields = set(snapshot.get("reviewed_correction_fields") or ())
    return {row["metric"]: row for row in snapshot.get("observations") or ()
            if row.get("metric") in fields and row.get("unit") == "thousand UZS"
            and row.get("normalized") is not None
            and all(row.get(key) == snapshot.get(key) for key in ("period", "standard", "scope"))
            and (source := row.get("source") or {}).get("provider") == "reviewed_correction"
            and source.get("url") and source.get("document_id")}


def prepare_inputs(snapshot, workbook=None):
    """Add exact form lines without changing the independent comparison API."""
    values = dict(snapshot.get("current_values") or {})
    previous = dict(snapshot.get("previous_values") or {})
    opening = dict(snapshot.get("opening_values") or {})
    lines = dict(snapshot.get("source_lines") or {})
    reviewed = {str(field) for field in snapshot.get("reviewed_correction_fields") or []}
    org = snapshot.get("organization_type")
    template = (snapshot.get("template_resolution") or {}).get("selected_template")
    extra = TEMPLATE_FORM1.get(template, {})
    if workbook and org == "non_financial" and not snapshot.get("control_lines_prepared"):
        for form, table in (("form1", workbook.get("balance")), ("form2", workbook.get("income"))):
            known = (set(FORM1) | {"c570", "c580"} | set(extra)) if form == "form1" else None
            lines.update({f"{form}:{key}": row for key, row in source_line_pairs(table, form, known).items()})
    if org == "non_financial":
        reconcile_subtotals(lines, workbook.get("balance") if workbook and not snapshot.get("control_lines_prepared") else None)
    for form, mapping in (("form1", {**FORM1, **extra}), ("form2", FORM2)):
        # A blank comparison column leaves the catalogue's comparison (the
        # issuer's previous filings) in place instead of replacing it by zeros;
        # so does a balance column that does not balance.
        prior_blank = prior_column_blank(lines, form) or (form == "form1" and prior_column_unbalanced(lines))
        for code, key in mapping.items():
            row = lines.get(f"{form}:{code}")
            if row is not None and org == "non_financial":
                # A confirmed catalogue correction is the authority over the
                # parsed workbook line.  Without this guard the analysis
                # recheck would see the original bad number and reject a
                # correction that the public financial data already uses.
                if key not in reviewed:
                    values[key] = row.get("raw_current", row.get("current"))
                prior = row.get("raw_previous", row.get("previous"))
                if (form == "form1" or key not in reviewed) and not prior_blank and prior is not None:
                    (opening if form == "form1" else previous)[key] = prior
    if org == "non_financial":
        for column in (values, opening):
            sign_retained_earnings(column)
    return values, previous, opening, lines
