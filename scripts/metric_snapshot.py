#!/usr/bin/env python3
"""Every indicator of every issuer for every period, and what a change moved.

ТЗ «единый расчёт показателей», «Как не сломать то, что уже работает»: take a
snapshot before the work, one after each stage, and account for every value
that differs.

    python scripts/metric_snapshot.py take before.csv
    python scripts/metric_snapshot.py compare before.csv after.csv changes.csv

`compare` writes «было / стало» and prints one line: how many values changed
and how many of them are outside the list the ТЗ allows to change. It exits 1
when any is. Reads the stores under APP_DATA_DIR; asks no network and writes
nothing but the file named.
"""
from __future__ import annotations

import argparse
import asyncio
import csv
import math
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

FIELDS = ('page', 'ticker', 'metric', 'period', 'value', 'state')
BOARD = ('pe', 'pb', 'ps', 'roe', 'roa', 'net_margin', 'equity_assets', 'bvps')
SCREENER = ('pe', 'pb', 'ps', 'ep', 'roe', 'roa', 'de', 'dy', 'nim', 'cost_of_risk', 'npl', 'price', 'market_cap', 'net_profit', 'equity',
            'assets', 'revenue', 'cg3', 'cg5', 'operating_margin', 'gross_margin', 'equity_to_assets')

# What the ТЗ's left column allows to change, by page. A year that has ended
# (a period that is four digits) never does.
RETURNS = frozenset({'roe', 'roa'})
CATALOG_INDUSTRY = RETURNS | {'gm', 'om', 'nm', 'at', 'ic'}
CATALOG_BANK = RETURNS | {'nim', 'yiea', 'yl', 'cof', 'spr', 'nis', 'cir', 'cor'}


def _value(v):
    if v is None or isinstance(v, bool):
        return None
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    return v if math.isfinite(v) else None


def _on_screen(row, metric):
    """(value, state) as the reader sees it: a figure of an old report is out of
    the sorting and the medians, and stands on the page with its mark."""
    mark = (row.get('marks') or {}).get(metric) or {}
    value = row.get(metric) if row.get(metric) is not None or mark.get('status') != 'old_report' else mark.get('value')
    return _value(value), mark.get('status') or (row.get('metric_reasons') or {}).get(metric, {}).get('code')


def rows():
    from catalogue import read_batch
    from server.catalog import issuer_service, peer_pack
    from server.market import board, multiples, routes, valuations
    from server.terminal import market_table, service as terminal

    async def boards():
        return await board._cached_market_board('stock'), await board._cached_market_board('bond')

    payload = valuations._multiples_payload(valuations.read_inputs(*asyncio.run(boards())))
    multiples.clear()
    for item in payload['items']:
        for metric in BOARD:
            cell = item.get(metric) or {}
            yield 'market', item['ticker'], metric, cell.get('base_period') or '', _value(cell.get('value')), cell.get('mark') or cell.get('status')
    for ticker, row in asyncio.run(routes.api_market_ratios())['ratios'].items():
        for metric, calc in (row.get('calculations') or {}).items():
            yield 'market-ratios', ticker, metric, '', _value(calc.get('value')), calc.get('mark') or calc.get('status')
    with read_batch.scope():
        table = market_table.read()
    for row in table['rows']:
        for metric in SCREENER:
            yield 'screener', row['ticker'], metric, 'live', *_on_screen(row, metric)
    shown = issuer_service.market_map(table)
    # Issuers with only bonds listed have a catalogue page too, though no peer compares with them.
    for ticker in sorted({c['ticker'] for c in terminal.universe(all_filings=True)} | set(peer_pack.build()['issuers'])):
        try:
            view = issuer_service.statement(ticker)
        except issuer_service.NotFiled:
            continue
        if not view.get('supported'):
            continue
        keys = view['grid']['keys']
        for i, key in enumerate(keys):
            for metric, value in view['hist'][i].items():
                yield f"catalog-{view['kind']}", ticker, metric, key, _value(value), None
            for code, line in view['lines'].items():
                yield 'statement', ticker, code, key, _value(line[i]), None
        for metric in ('pe', 'pb', 'dy'):
            yield 'catalog-price', ticker, metric, 'live', _value((shown.get(ticker) or {}).get(metric)), None


def take(path):
    with open(path, 'w', newline='', encoding='utf-8') as f:
        writer = csv.writer(f)
        writer.writerow(FIELDS)
        n = 0
        for row in rows():
            writer.writerow(['' if v is None else repr(v) if isinstance(v, float) else v for v in row])
            n += 1
    print(f'{n} values → {path}')


def allowed(page, metric, period, state='') -> bool:
    """Whether the ТЗ's left column lists this value («Может измениться»)."""
    if page == 'market' and state == 'old_report':
        return True  # «кроме бумаг, где … отчёт устарел»: the figure stays, with its mark
    if page == 'catalog-price':
        return metric in ('pe', 'pb')
    if page == 'market':
        return metric in RETURNS | {'net_margin'}
    if page == 'market-ratios':  # these two scaled part of a year; the rest stand on a balance
        return metric in ('total_asset_turnover', 'return_to_capital_employed')
    if page == 'screener':
        # Its margins are the catalogue's last column, the same everywhere (CALC-01).
        return metric in ('pe', 'pb', 'ps', 'ep', 'nim', 'cost_of_risk', 'gross_margin', 'operating_margin') or metric in RETURNS
    if period[:4].isdigit() and len(period) == 4:
        return False
    if page == 'catalog-industry':
        return metric in CATALOG_INDUSTRY
    if page == 'catalog-bank':
        return metric in CATALOG_BANK
    return False


def _read(path):
    with open(path, newline='', encoding='utf-8') as f:
        found = {}
        for r in csv.DictReader(f):
            # The market's period is part of the answer, not of the question.
            period = '' if r['page'] == 'market' else r['period']
            found[(r['page'], r['ticker'], r['metric'], period)] = r
        return found


def same(a, b):
    if a == b:
        return True
    if not a or not b:
        return False
    return math.isclose(float(a), float(b), rel_tol=1e-9, abs_tol=1e-9)


def compare(before, after, out, explained=None):
    old, new = _read(before), _read(after)
    notes = {}
    if explained:
        with open(explained, newline='', encoding='utf-8') as f:
            notes = {(r['page'], r['ticker'], r['metric'], r['period']): r['why'] for r in csv.DictReader(f)}
    changed = outside = 0
    with open(out, 'w', newline='', encoding='utf-8') as f:
        writer = csv.writer(f)
        writer.writerow(('страница', 'тикер', 'показатель', 'период', 'было', 'стало', 'состояние', 'в списке', 'пояснение'))
        for key in sorted(old.keys() | new.keys()):
            a, b = old.get(key, {}), new.get(key, {})
            if same(a.get('value', ''), b.get('value', '')):
                continue
            changed += 1
            fine = allowed(key[0], key[2], key[3], b.get('state', ''))
            why = next((notes[k] for k in (key, (*key[:2], '*', key[3]), (*key[:2], '*', '*')) if k in notes), '')
            outside += not fine and not why
            writer.writerow((*key, a.get('value', ''), b.get('value', ''), b.get('state', ''), 'да' if fine else 'нет', why))
    print(f'изменилось значений: {changed}, из них вне списка: {outside} → {out}')
    return outside


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('take').add_argument('path')
    c = commands.add_parser('compare')
    for name in ('before', 'after', 'out'):
        c.add_argument(name)
    c.add_argument('--explained', help='CSV page,ticker,metric,period,why: changes the ТЗ names one by one (section 8); * for any')
    args = parser.parse_args()
    if args.command == 'take':
        take(args.path)
    else:
        sys.exit(1 if compare(args.before, args.after, args.out, args.explained) else 0)


if __name__ == '__main__':
    main()
