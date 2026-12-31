"""Every figure of the unified calculation, stored with what it rests on (ТЗ §2):
issuer, metric, value, period, report date, price date, status, why, inputs.

Written each time the market's answer is prepared, which a new filing, a
correction and a new price all lead to. Only what changed is written, so
`calculated_at` says when a figure last became what it is.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any

import catalogue.storage as catalogue_storage
from server.catalog.issuer_twelve import READS
from server.metrics.market import PRICED

MILLION = 1e6
# Whose average stands under the line.
AVERAGE_OF = {'roe': 'E', 'roa': 'A', 'at': 'A', 'nim': 'IEA', 'yiea': 'IEA', 'yl': 'NL', 'cof': 'L', 'spr': 'NL', 'cor': 'GL'}
REASONS = {
    'loss': 'убыток за 12 месяцев', 'negative_equity': 'капитал отрицательный', 'no_shares': 'нет числа акций', 'no_period': 'нет цифр годового отчёта', 'negative_average': 'средний капитал за период отрицательный', 'no_price': 'нет свежей цены', 'report_error': 'цифры отчёта не сходятся',
    'over_100': 'P/E больше 100', 'incomparable': 'больше 300%, база слишком мала', 'one_off': 'разовая операция в резервах и прочих доходах',
    'old_report': 'отчёт старый', 'sound_year': 'отчёт не сходится, взят последний верный год',
    'as_filed': 'отчёт не сходится, взята сумма из отчёта', 'shares_differ': 'число акций не сходится с уставным капиталом',
    'old_year': 'цифра за более ранний год', 'no_data': 'нет нужных строк отчёта',
}
MONTHS = ('января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря')
COLUMNS = ('value', 'period', 'report_date', 'price_date', 'status', 'reason', 'inputs')


def period_name(period: dict | None) -> str | None:
    """«12 мес. до сентября 2026», «2025», «на 30.09.2026»."""
    if not period:
        return None
    if period['kind'] == 'ttm':
        year, month = period['end'].split('-')[:2]
        return f'12 мес. до {MONTHS[int(month) - 1]} {year}'
    return 'на ' + '.'.join(reversed(period['end'].split('-'))) if period['kind'] == 'date' else str(period['year'])


def _row(period, report, price, value, status, marks, inputs) -> dict[str, Any]:
    why = '; '.join(REASONS[m] for m in marks if m in REASONS) or None
    return dict(zip(COLUMNS, (value, period_name(period), report, price, status, why,
                              json.dumps({k: v for k, v in inputs.items() if v is not None}, ensure_ascii=False, sort_keys=True))))


def rows(items: list[dict], records: dict[str, dict]) -> dict[tuple[str, str], dict]:
    """{(ticker, metric): what is stored}; amounts of the inputs in millions of sum."""
    out = {}
    for ticker, rec in records.items():
        for code, m in rec['metrics'].items():
            lines = [*READS[rec['kind']].get(code, ())]  # a balance ratio is here only as an earlier year's
            short = {'F2010': 'rev', 'F2030': 'gp', 'F2100': 'op', 'F2180': 'int', 'F2270': 'np'}
            inputs = {short.get(line, line): rec['flows'].get(short.get(line, line)) for line in lines}
            if (base := AVERAGE_OF.get(code)) and rec['average']:
                inputs[f'average_{base}'] = rec['average'].get(base)
            if m.get('instead'):
                inputs = {}  # the year's own figure: these months' amounts are not what it was struck on
            out[ticker, code] = _row(m.get('period') or rec['base'], rec['end'], None, m['value'], m['status'], m['marks'], inputs)
    for item in items:
        rec = records.get(item['ticker'])
        for code in PRICED if rec else ():
            m = item.get(code)
            if isinstance(m, dict) and m.get('mark'):
                given = {k: v / MILLION if isinstance(v, (int, float)) else v for k, v in (m.get('inputs') or {}).items()}
                out[item['ticker'], code] = _row(m.get('period'), rec['end'], m.get('market_date'), m.get('value'), m['mark'], m.get('marks') or [], given)
    return out


def keep(items: list[dict], records: dict[str, dict]) -> int:
    """Store what changed; the number of figures written or taken away."""
    new = rows(items, records)
    conn = catalogue_storage.get_catalog_conn()
    try:
        held = {(r['ticker'], r['metric']): {c: r[c] for c in COLUMNS} for r in conn.execute(
            f"SELECT ticker, metric, {', '.join(COLUMNS)} FROM unified_metrics").fetchall()}
        changed, gone = [k for k, v in new.items() if held.get(k) != v], [k for k in held if k not in new]
        at = datetime.now(timezone.utc).isoformat(timespec='seconds')
        with conn:
            for key in gone:
                conn.execute('DELETE FROM unified_metrics WHERE ticker = ? AND metric = ?', key)
            for key in changed:
                conn.execute(
                    f"INSERT INTO unified_metrics (ticker, metric, {', '.join(COLUMNS)}, calculated_at) VALUES ({', '.join('?' * (len(COLUMNS) + 3))}) "
                    f"ON CONFLICT(ticker, metric) DO UPDATE SET {', '.join(f'{c} = excluded.{c}' for c in (*COLUMNS, 'calculated_at'))}",
                    (*key, *new[key].values(), at))
        return len(changed) + len(gone)
    finally:
        conn.close()
