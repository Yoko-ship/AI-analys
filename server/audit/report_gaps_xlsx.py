"""The administrator's workbook of report faults (`report_gaps`), kept ready.

An audit prepares it and a request only takes it. It is current while the
reports, the published IFRS figures, the list of issuers and the auditor's open
findings are what it was made of: an audit follows every quote load, so what an
audit found belongs to the key and that it ran does not.
"""
from __future__ import annotations

from concurrent.futures import Future
from datetime import datetime, timedelta, timezone
import hashlib
import io
import json
import threading
import time
from typing import Any

import dbx
from catalogue.storage import get_catalog_conn
from catalogue.version import fingerprint
from financial_columns.table_export import style_table, write_text
from server.audit import report_gaps
from server.catalog import peer_pack
from server.last_good import LastGood, Partial

MEDIA_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
TASHKENT = timezone(timedelta(hours=5))
# A failure is told to whoever has been asking for the file; a request that
# comes later starts afresh.
ASKING_S = 60

ISSUER = (('Тикер', 'ticker', 11), ('Эмитент', 'company', 34))
# (heading, key, width); a line of `report_gaps` per row
SHEETS = {
    'missing': ('Нет отчётов', (*ISSUER, ('Стандарт', 'standard', 11), ('Период', 'period', 22), ('Что не так', 'status', 32), ('Примечание', 'note', 40), ('Ссылка на отчёт', 'url', 46))),
    'empty': ('Пустые строки', (*ISSUER, ('Стандарт', 'standard', 11), ('Период', 'period', 14), ('Пустая строка', 'line', 38), ('Ссылка на отчёт', 'url', 46))),
    'errors': ('Ошибки', (*ISSUER, ('Период', 'period', 14), ('Важность', 'severity', 17), ('Что не так', 'title', 46), ('Подробно', 'detail', 60), ('Чья ошибка', 'culprit', 17),
                          ('Форма', 'form', 24), ('Строка', 'code', 9), ('Название строки', 'name', 38), ('Графа', 'column', 22), ('Сумма в отчёте, млн сум', 'filed', 20),
                          ('Сумма по расчёту, млн сум', 'computed', 20), ('Разница, млн сум', 'diff', 18), ('Впервые замечено', 'first_seen', 17), ('Ссылка на отчёт', 'url', 46))),
}
SUMMARY = (*ISSUER, ('Тип', 'kind', 20), ('Данные', 'state', 20), ('Последний загруженный отчёт (НСБУ)', 'latest', 19), ('Нет отчётов', 'absent', 12), ('Отчёты без цифр', 'unread', 12),
           ('Пустые строки', 'empty', 12), ('Ошибки', 'blocking', 11), ('Предупреждения', 'warnings', 17), ('К сведению', 'notes', 13))
WRAPPED = {'company', 'title', 'detail', 'name', 'line', 'note'}


def _when(stamp) -> str:
    at = datetime.fromisoformat(stamp) if isinstance(stamp, str) else stamp
    return at.astimezone(TASHKENT).strftime('%d.%m.%Y %H:%M') if at else 'ещё не было'


def _notes(found) -> list[str]:
    periods = found['periods']
    return [
        'Недостатки бухгалтерской отчётности эмитентов на UZStock',
        '«Нет на сайте» не означает, что эмитент не сдал отчёт: проверьте на Openinfo.uz.',
        f"Подготовлено {_when(found['prepared_at'])} (Ташкент). Проверка аудитора: {_when(found['audit_at'])}.",
        f"НСБУ: годовые отчёты с {report_gaps.FROM_YEAR} года, промежуточные (3, 6 и 9 месяцев) с {report_gaps.INTERIM_FROM_YEAR} года" + (f", последний период — {periods[-1]}." if periods else '.')
        + f" Отчёт считается пропущенным через {report_gaps.DUE_DAYS} дней после конца периода.",
        'Периоды до первого отчёта эмитента на сайте пропущенными не считаются. Четвёртый квартал отдельно не указан: его закрывает годовой отчёт.',
        'МСФО: только отчёты из каталога сайта, у которых не загружены цифры или пусты главные строки. Кто обязан сдавать МСФО, сайт не знает.',
        'В файл входят эмитенты акций из каталога сайта. Цифры здесь не исправлены и не дополнены. Находки, отклонённые администратором, не показаны.',
    ]


def _write(sheet, columns, rows, header=1) -> None:
    from openpyxl.styles import Alignment

    for n, (title, _, _) in enumerate(columns, 1):
        write_text(sheet.cell(header, n), title)
    links = []
    for at, row in enumerate(rows, header + 1):
        for n, (_, key, _) in enumerate(columns, 1):
            value, cell = row.get(key), sheet.cell(at, n)
            if isinstance(value, (int, float)):
                cell.value = round(value, 3)
            else:
                write_text(cell, _when(value)[:10] if key == 'first_seen' and value else value)
                if key == 'url' and str(value).startswith(('https://', 'http://')):
                    links.append(cell)
    style_table(sheet, header, [width for *_, width in columns])
    sheet.row_dimensions[header].height = 46
    wrapped = [(n, key, width) for n, (_, key, width) in enumerate(columns, 1) if key in WRAPPED]
    for at, row in enumerate(rows, header + 1):
        lines = 1
        for n, key, width in wrapped:
            if text := str(row.get(key) or ''):
                sheet.cell(at, n).alignment = Alignment(vertical='center', wrap_text=True, horizontal='left')
                lines = max(lines, -(-len(text) * 11 // (width * 10)))
        sheet.row_dimensions[at].height = max(22, 15 * lines + 5)
    for cell in links:
        cell.hyperlink = str(cell.value)
        cell.data_type = 's'
    sheet.freeze_panes = sheet.cell(header + 1, 2)


def workbook(found: dict[str, Any]) -> tuple[str, bytes]:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font

    book = Workbook()
    summary = book.active
    summary.title = 'Сводка'
    notes = _notes(found)
    _write(summary, SUMMARY, found['issuers'], header=len(notes) + 2)
    for n, text in enumerate(notes, 1):
        summary.merge_cells(start_row=n, start_column=1, end_row=n, end_column=len(SUMMARY))
        write_text(summary.cell(n, 1), text)
        summary.cell(n, 1).font = Font(name='Calibri', size=16 if n == 1 else 11, bold=n <= 2, color='172A46')
        summary.cell(n, 1).alignment = Alignment(vertical='center', wrap_text=True)
        summary.row_dimensions[n].height = 26 if n == 1 else 20
    for key, (title, columns) in SHEETS.items():
        _write(book.create_sheet(title), columns, found[key])
    stream = io.BytesIO()
    book.save(stream)
    return f"uzstock-otchety-nedostatki-{found['day'].isoformat()}.xlsx", stream.getvalue()


# ----------------------------------------------------------------- kept ready
def _build():
    found = report_gaps.collect()
    file = workbook(found)
    return Partial(file) if found['partial'] else file   # an issuer that could not be read is tried again


_file = LastGood(_build)
_lock = threading.Lock()
_asked: tuple[Future, float] | None = None   # the build requests are waiting for, and when one last asked


def _key() -> tuple:
    conn = get_catalog_conn()
    try:
        ifrs = [tuple(dict(r).values()) for r in conn.execute("SELECT org_id, scope, period_end, snapshot_id FROM ingest_heads WHERE standard='MSFO' ORDER BY 1, 2, 3")] \
            if 'ingest_heads' in dbx.tables(conn) else []
    finally:
        conn.close()
    issuers = [(c['ticker'], c['name'], c.get('kind'), c.get('tickers')) for c in peer_pack.universe()]
    findings = sorted((f['id'], f['severity'], f['message'], f['first_seen'], json.dumps(f['input'], sort_keys=True, ensure_ascii=False)) for f in report_gaps.open_findings())
    return report_gaps.today(), fingerprint(), hashlib.sha256(repr((ifrs, issuers, findings)).encode()).hexdigest()


def prepare() -> None:
    """Begin a new file if the kept one is behind; does not wait for it."""
    _file.ask(_key())


def ask() -> tuple[str, bytes] | None:
    """(name, content), or None while the file is being prepared. Raises what
    the preparation the caller was waiting for failed with."""
    global _asked
    with _lock:
        waited, _asked = _asked, None
        if waited and waited[0].done() and time.monotonic() - waited[1] <= ASKING_S and (failure := waited[0].exception()):
            raise failure
    answer = _file.ask(_key())
    if not isinstance(answer, Future):
        return answer
    with _lock:
        _asked = answer, time.monotonic()
    return None


def kept() -> tuple[str, bytes] | None:
    return _file.held


def clear() -> None:
    global _asked
    _asked = None
    _file.clear()
