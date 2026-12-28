"""Banks held to an outside table (ТЗ §6): their form carries no column of the
year before, so nothing inside it can be checked. The owner uploads what a
third party publishes (assets, equity, net interest income, profit), the
auditor compares it to a tenth of a percent; a bank without a row is said to be
unverified.

Pure: a file's bytes in, rows out; rows and the site's figures in, findings
out. Amounts in millions of sum.
"""
from __future__ import annotations

import csv
import io
import re
from typing import Any

TOLERANCE = 1e-3
FIELDS = {'assets': 'Активы', 'equity': 'Капитал', 'nii': 'Чистый процентный доход', 'net_income': 'Чистая прибыль'}
_HEAD = {
    'ticker': r'тикер|ticker', 'period': r'период|period|дата|date', 'assets': r'актив|assets',
    'equity': r'капитал|equity', 'nii': r'чист\w*\s+процент|чпд|nii|net interest', 'net_income': r'прибыл|net income|net profit',
}
UNITS = {'th': 1e-3, 'mn': 1.0, 'bn': 1e3}
MAX_BYTES = 2_000_000


class TableError(ValueError):
    """What is wrong with the uploaded table, in words the owner reads."""


def _cells(name: str, body: bytes) -> list[list[Any]]:
    if len(body) > MAX_BYTES:
        raise TableError('Файл больше 2 МБ')
    if name.lower().endswith('.xlsx'):
        import openpyxl
        try:
            sheet = openpyxl.load_workbook(io.BytesIO(body), read_only=True, data_only=True).worksheets[0]
            return [list(row) for row in sheet.iter_rows(values_only=True, max_row=2000, max_col=30)]
        except Exception as exc:  # noqa: BLE001 — any broken workbook is the same answer
            raise TableError('Файл Excel не открывается') from exc
    for encoding in ('utf-8-sig', 'cp1251'):
        try:
            text = body.decode(encoding)
            break
        except UnicodeDecodeError:
            continue
    else:
        raise TableError('Не удалось прочитать кодировку файла')
    first = text.partition('\n')[0]
    delimiter = max(';\t,', key=first.count)
    return [list(row) for row in csv.reader(io.StringIO(text), delimiter=delimiter)]


def _amount(raw) -> tuple[float, float] | None:
    """(the amount, half of its last printed digit): 38,6 is known to ±0,05."""
    if raw is None or str(raw).strip() in ('', '-', '—', 'н/д'):
        return None
    if isinstance(raw, (int, float)) and not isinstance(raw, bool):
        text = repr(raw)
    else:
        text = re.sub(r'[\s\u00a0\u202f]', '', str(raw))
        text = text.replace(',', '.') if text.count(',') == 1 and '.' not in text else text.replace(',', '')
    if not re.fullmatch(r'-?\d+(\.\d+)?', text):
        raise TableError(f'Не число: {raw}')
    return float(text), 0.5 * 10 ** -len(text.partition('.')[2] if not text.endswith('.0') else '')


def period_key(raw) -> str:
    """'2025', '2025-12-31', '31.12.2025', '9М2026', '2026Q3' → '2025A' | '2026Q3'."""
    text = str(raw or '').strip().upper().replace(' ', '')
    if m := re.fullmatch(r'(\d{4})(?:\.0|A|Г\.?)?', text):
        return f'{m[1]}A'
    if m := re.match(r'(\d{4})-(\d{2})-\d{2}', text) or re.fullmatch(r'(\d{4})Q([1-4])', text):
        quarter = int(m[2]) if 'Q' in text else (int(m[2]) + 2) // 3
        return f'{m[1]}A' if quarter == 4 else f'{m[1]}Q{quarter}'
    if m := re.fullmatch(r'\d{2}\.(\d{2})\.(\d{4})', text):
        return period_key(f'{m[2]}-{m[1]}-01')
    if m := re.fullmatch(r'([369]|12)(?:М|M|МЕС)\.?(\d{4})', text):
        return f'{m[2]}A' if m[1] == '12' else f'{m[2]}Q{int(m[1]) // 3}'
    raise TableError(f'Непонятный период: {raw}')


def parse(name: str, body: bytes, unit: str = 'bn') -> list[dict[str, Any]]:
    """[{ticker, period, assets: [amount, precision], …}] in millions."""
    if unit not in UNITS:
        raise TableError('Неизвестная единица')
    table = [row for row in _cells(name, body) if any(str(c or '').strip() for c in row)]
    if not table:
        raise TableError('В файле нет строк')
    at: dict[str, int] = {}
    for i, head in enumerate(table[0]):
        field = next((f for f, pattern in _HEAD.items() if f not in at and re.search(pattern, str(head or ''), re.I)
                      # «Чистый процентный доход» also says nothing of profit; «Чистая прибыль» nothing of interest.
                      and not (f in ('net_income', 'assets', 'equity') and re.search(r'процент', str(head or ''), re.I))), None)
        if field:
            at[field] = i
    missing = [f for f in ('ticker', 'period') if f not in at]
    if missing or not set(at) & set(FIELDS):
        raise TableError('Нужны столбцы: тикер, период и хотя бы один из: активы, капитал, чистый процентный доход, прибыль')
    out, scale = [], UNITS[unit]
    for number, row in enumerate(table[1:], 2):
        cell = lambda f: row[at[f]] if f in at and at[f] < len(row) else None  # noqa: E731
        ticker = str(cell('ticker') or '').strip().upper()
        if not ticker:
            continue
        if not re.fullmatch(r'[A-Z0-9]{2,20}', ticker):
            raise TableError(f'Строка {number}: непонятный тикер {ticker}')
        try:
            entry = {'ticker': ticker, 'period': period_key(cell('period'))}
            for field in FIELDS:
                amount = _amount(cell(field))
                if amount:
                    entry[field] = [amount[0] * scale, amount[1] * scale]
        except TableError as exc:
            raise TableError(f'Строка {number}: {exc}') from exc
        out.append(entry)
    if not out:
        raise TableError('В таблице нет ни одного банка')
    return out


def compare(rows: list[dict], banks: dict[str, dict[str, dict]], names: dict[str, str]) -> dict[str, Any]:
    """`banks` is {lead ticker: {period: {field: millions}}}, `names` every
    ticker of a bank → its lead. {'off': […], 'matched': n, 'unverified': [tickers],
    'skipped': [rows that are no bank's or of a period with no report],
    'banks': [{ticker, period, fields: {field: {state, site, table}}}]} where
    `state` is matched, differs or absent (the table has no such amount). A
    bank the table does not name is unverified, which is not an error."""
    off, matched, seen, skipped, each = [], 0, set(), [], []
    for row in rows:
        ticker = names.get(row['ticker'])
        ours = (banks.get(ticker) or {}).get(row['period'])
        if not ours:
            skipped.append({'ticker': row['ticker'], 'period': row['period'], 'known': bool(ticker)})
            continue
        fields: dict[str, dict] = {}
        each.append({'ticker': ticker, 'period': row['period'], 'fields': fields})
        for field in FIELDS:
            mine = ours.get(field)
            if field not in row:
                fields[field] = {'state': 'absent', 'site': mine, 'table': None}
                continue
            theirs, precision = row[field]
            seen.add(ticker)
            same = mine is not None and abs(mine - theirs) <= max(TOLERANCE * abs(theirs), precision)
            fields[field] = {'state': 'matched' if same else 'differs', 'site': mine, 'table': theirs}
            if same:
                matched += 1
            else:
                off.append({'ticker': ticker, 'period': row['period'], 'field': field, 'site': mine, 'table': theirs})
    return {'off': off, 'matched': matched, 'unverified': sorted(set(banks) - seen), 'skipped': skipped, 'banks': each}
