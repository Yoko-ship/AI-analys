"""The screener's rows under the unified calculation.

A figure with a mark leaves the field every median, rank and filter reads and
is kept in `marks`, from which the page draws it with its words. The filed
year's own amounts (`net_profit`, `equity`…) stay the year's; the twelve
months' stand in `unified`.
"""
from __future__ import annotations

from datetime import date
from typing import Any

from server.metrics.checked import refuses_line, why_no_return
from server.metrics.refused import end_of, judge, refuses
from server.metrics.warned import told
from unified import status

PRICED = ('pe', 'pb', 'ps')
# Of the balance of the row's own year.
AT_DATE = ('de', 'equity_to_assets', 'loans_to_deposits')
FIELDS = {'roe': 'roe', 'roa': 'roa', 'nim': 'nim', 'cost_of_risk': 'cor', 'cost_to_income': 'cir', 'gross_margin': 'gm', 'operating_margin': 'om', 'net_margin': 'nm'}


def row_of(row: dict[str, Any], item: dict | None, record: dict, end: str | None = None, today: date | None = None) -> dict[str, Any]:
    """`end`, when given, is the last day of the twelve months the row is
    compared over: a record over others keeps its figures under a mark."""
    out, marks = dict(row), {}
    other = end is not None and (record['base'] or {}).get('end') != end
    pe_end = (((item or {}).get('pe') or {}).get('period') or {}).get('end')

    def over_others(field, period):
        """Whether a price multiple was counted on other twelve months than `end`; P/B stands on a balance."""
        return end is not None and field != 'pb' and (period or {}).get('end') not in (None, end)

    def put(field, value, judged_as, counted, refuted=None, every=(), months=None, own=None, filed=None):
        out[field] = value if counted else None
        reasoned = field in (row.get('metric_reasons') or {})  # the row's own words are more exact
        if not counted and judged_as != 'not_applicable' and not (judged_as == status.NO_DATA and reasoned):
            marks[field] = {'value': value, 'status': judged_as, **({'refuted': refuted} if refuted else {}),
                            # UZMT: «>100×» of a report from 2019 is «Старый отчёт» too, and P/E has months where the record has none.
                            **({'marks': list(every)} if len(every) > 1 else {}), **({'period': months} if months and months != record['base'] else {}), **told(own or {}),
                            # For the catalogue alone, which draws it marked as «Рынок» does (server.metrics.market).
                            **({'as_filed': {'value': filed['value'], 'marks': list(filed['marks']), 'why': status.reasons(filed['why'])}} if filed else {})}
    if item:
        for field in PRICED:
            m = item.get(field) or {}
            if 'mark' in m:
                if status.counted(m) and over_others(field, m.get('period')):
                    put(field, m['value'], 'other_period', False)
                    continue
                put(field, m.get('value'), m['mark'], status.counted(m), m.get('refuted'), m.get('marks') or (), m.get('period') if field != 'pb' else None, own=m, filed=m.get('as_filed'))
        pe = item.get('pe') or {}
        if 'mark' in pe:  # earnings to price: the same figure turned over, under the same words
            aside = (status.counted(pe) or pe['mark'] == status.OVER_100) and pe.get('value') is not None and over_others('ep', pe.get('period'))
            put('ep', 100 / pe['value'] if pe.get('value') else None, 'other_period' if aside else pe['mark'], status.counted(pe) and not aside, None if aside else pe.get('refuted'),
                () if aside else pe.get('marks') or (), None if aside else pe.get('period'), own=None if aside else pe)
    for field, code in FIELDS.items():
        judged = record['metrics'].get(code)
        if judged is not None and (field in row or field == 'cost_to_income'):
            taken = (item or {}).get(field) or {}
            if taken.get('withheld'):  # the auditor took it off «Рынок»: off every page (OCBK's ROE)
                put(field, None, taken['mark'], False, taken.get('refuted'))
            elif other and status.counted(judged):
                put(field, judged['value'], 'other_period', False)
            else:
                put(field, judged['value'], judged['status'], status.counted(judged), judged.get('refuted'), judged['marks'] if judged.get('instead') else (), own=judged)
    day = end_of(row.get('period'))
    for field in AT_DATE if day else ():
        if row.get(field) is not None:
            judged = judge(field, row[field], record, day, today or date.today())
            put(field, judged['value'], judged['status'], status.counted(judged), judged.get('refuted'))
    flows = record.get('flows') or {}
    return {**out, 'marks': marks, 'unified': {'base': record['base'], 'end': record['end'], 'balance_refused': bool(record.get('balance_refused')), 'refused_ends': list(record.get('refused_ends') or ()),
                                              **({'pe_end': pe_end} if pe_end else {}),  # a comparison holds P/E to one period by it
                                              'net_profit': flows.get('NP', flows.get('np')), 'equity': record.get('equity')}}


def overlay(table: dict[str, Any], payload: dict[str, Any], records: dict[str, dict], end: str | None = None) -> dict[str, Any]:
    items = {i['ticker']: i for i in payload.get('items') or []}

    def one(row):
        names = [row.get('ticker'), *(row.get('tickers') or [])]
        record = next((records[t] for t in names if t in records), None)
        return row if record is None else row_of(row, next((items[t] for t in names if t in items), None), record, end)
    return {**table, 'rows': [one(row) for row in table.get('rows') or []]}


# What a year's own table strikes on that year's balance.
ON_LINE = {'net_income': ('pe', 'ep', 'roe', 'roa', 'net_profit'), 'revenue': ('ps', 'gross_margin', 'operating_margin', 'gross_markup', 'revenue'), 'gross_profit': ('gross_margin', 'gross_markup'), 'operating_income': ('operating_margin',)}
ON_BALANCE = ('roe', 'roa', 'pb', 'nim', 'cost_of_risk', *AT_DATE)


def _of_its_year(row: dict[str, Any], record: dict | None) -> tuple[dict[str, Any], dict[str, dict]]:
    """(figures, marks) of a year's row: the indicators the catalogue has for
    that very year, and the price multiples under the rules of ТЗ §5. A year
    the catalogue has no column for keeps the row's own."""
    values, marks = {}, {}

    def put(field, judged):
        values[field] = judged['value'] if status.counted(judged) else None
        if not status.counted(judged):
            marks[field] = {'value': judged['value'], 'status': judged['status'], **({'refuted': judged['refuted']} if judged.get('refuted') else {}), 'end': end_of(row.get('period'))}
    held = ((record or {}).get('years') or {}).get(str(row.get('period'))) or {}
    for field, code in FIELDS.items():
        if field in row and code in held and not (held[code]['status'] == status.NO_DATA and row[field] is None):
            put(field, held[code])
    for field in PRICED if held else ():
        if row.get(field) is not None:
            put(field, status.judge(field, row[field]))
    if 'pe' in marks and row.get('ep') is not None:
        values['ep'], marks['ep'] = None, {**marks['pe'], 'value': row['ep']}  # the same figure turned over
    return values, marks


def of_year(table: dict[str, Any], records: dict[str, dict]) -> dict[str, Any]:
    """A chosen year's own table: the catalogue's figures of that year, without
    those of a balance or a line the site refuses, as under «Последний»."""
    def one(row):
        record = next((records[t] for t in (row.get('ticker'), *(row.get('tickers') or [])) if t in records), None)
        day = end_of(row.get('period'))
        values, marks = _of_its_year(row, record)
        mark = {'value': None, 'status': status.REPORT_ERROR, 'refuted': 'balance', 'end': day}
        if refuses(record, day):
            marks.update({f: mark for f in ON_BALANCE if row.get(f) is not None})
        if day and (why := why_no_return(record, day)):
            marks.update({f: {**mark, 'refuted': why} for f in ('roe', 'roa') if f in row})
        for line, fields in ON_LINE.items():
            if refuses_line(record, line, day):
                marks.update({f: {**mark, 'refuted': 'line'} for f in fields if f in row})
        return {**row, **values, **dict.fromkeys(marks), 'marks': {**(row.get('marks') or {}), **marks}} if values or marks else row
    return {**table, 'rows': [one(row) for row in table.get('rows') or []]}
