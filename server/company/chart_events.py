"""Dated events drawn as badges on the price charts: dividends and filed reports.

Read-only over what the collectors already stored. An event without a proven
date or amount is left out: a badge promises a fact at that point of the chart.
"""
from collections import defaultdict
from datetime import date
from decimal import Decimal
import logging

logger = logging.getLogger(__name__)

# The top line differs by kind of issuer, so the card names the one it shows.
INCOME_LINES = ('revenue', 'net_insurance_revenue', 'interest_income')
FIRST_YEAR = 2015


def _day(value):
    try:
        return date.fromisoformat(str(value or '')[:10])
    except ValueError:
        return None


def _before_split(day, actions):
    """Prices before a split are restated onto today's share; a filed per-share amount is not."""
    return any(str(a.ex_date) > day.isoformat() for a in actions)


def dividend_events(items, *, preferred, actions, today):
    from dividends import valid_decision_date
    share = 'preferred' if preferred else 'ordinary'
    events = []
    for item in items:
        amount = item.get(f'{share}_amount')
        decided = _day(valid_decision_date(item))
        day = decided or _day(item.get('pub_date'))
        if not amount or amount <= 0 or not day or day > today:
            continue
        events.append({
            'type': 'dividend', 'date': day.isoformat(), 'date_basis': 'decision' if decided else 'published',
            'amount': amount, 'share': share, 'pay_from': item.get(f'{share}_start'), 'pay_to': item.get(f'{share}_end'),
            'before_split': _before_split(day, actions),
        })
    return events


def _amount(rows, metric):
    from financial_columns import matrix
    cell = matrix.choose([r for r in rows if r['metric_id'] == metric and r['unit'] == 'UZS_thousand'])
    if cell.get('value') is None or cell.get('quality') not in {'valid', 'warn'}:
        return None
    return float(Decimal(cell['value']) * 1000)


def _income(rows):
    filed = {r['metric_id'] for r in rows}
    metric = next((m for m in INCOME_LINES if m in filed), None)
    value = _amount(rows, metric) if metric else None
    return {'kind': metric, 'value': value} if value is not None else None


def _published(reports, today):
    """The first publication of each closed NSBU period: {period end: (day, period)}."""
    from issuer_financials import period_end
    first = {}
    for report in reports:
        if report.get('report_form') != 'NSBU' or not report.get('year') or report['year'] < FIRST_YEAR:
            continue
        quarter = report.get('quarter') or 0
        end = period_end(f"{report['year']}Q{quarter}" if quarter else str(report['year']))
        day = _day(report.get('published_at'))
        if not end or not day or not end < day.isoformat() <= today.isoformat():
            continue
        period = str(report['year']) if end.endswith('-12-31') else f"{report['year']}Q{quarter}"
        if end not in first or day < first[end][0]:
            first[end] = (day, period)
    return first


def report_events(reports, rows_by_end, *, today, actions=()):
    events = []
    for end, (day, period) in _published(reports, today).items():
        rows = rows_by_end.get(end) or []
        income, profit = _income(rows), _amount(rows, 'net_income')
        if income is None and profit is None:
            continue
        events.append({'type': 'report', 'date': day.isoformat(), 'period': period, 'period_end': end,
                       'income': income, 'net_income': profit, 'before_split': _before_split(day, actions)})
    return events


def _filed_rows(ticker, org_id):
    """Primary rows of each archived filing, checked the way the statement tables are."""
    from financial_columns import observations, source_store
    from financial_columns.service import _check_filing_rows
    docs = [d for d in source_store.read(org_id, standard='NSBU', scope='separate') if d.get('currency') == 'UZS']
    rows = [r for r in observations.nsbu(docs) if r['role'] == 'PRIMARY']
    _check_filing_rows(rows, ticker, 'NSBU')
    by_end = defaultdict(list)
    for row in rows:
        by_end[row['period_end']].append(row)
    return by_end


def _is_preferred(security):
    return bool(security.get('is_preferred')) or 'preferred' in {security.get('stock_type'), security.get('share_type')}


def report_eps(ticker, period, today=None):
    """Basic EPS of one filed period, only where the report engine can prove the share count.

    The engine reads the whole market for every period it checks, so this
    answers for the one report a reader opened and never for the list.
    """
    import catalogue.filings as filings
    from catalogue.read_batch import scope as read_scope
    from financial_analysis.report_investor_metrics import _metrics_at
    from issuer_financials import IssuerNotFoundError, report_rows, resolve_issuer
    from securities_catalog import get_securities_map

    ticker, today = ticker.strip().upper(), today or date.today()
    # EPS belongs to the ordinary share; a preferred holder's card leaves it out.
    if _is_preferred(get_securities_map().get(ticker) or {}):
        return None
    try:
        issuer = resolve_issuer(ticker)
    except IssuerNotFoundError:
        return None
    end = next((end for end, (_, named) in _published(filings.get_company_reports(ticker), today).items() if named == period), None)
    if not end:
        return None
    try:
        with read_scope():
            metrics = _metrics_at(issuer, 'nsbu', 'separate', period, end, None, report_rows(issuer, 'nsbu'))
    except Exception:  # noqa: BLE001 - EPS is optional on the card
        logger.info('EPS unavailable for %s %s', ticker, period, exc_info=True)
        return None
    return next((m['value'] for m in metrics if m['metric_code'] == 'eps_basic'), None)


def load(ticker, today=None):
    import catalogue.filings as filings
    import corporate_actions
    import dividends
    from issuer_financials import IssuerNotFoundError, resolve_issuer
    from securities_catalog import get_securities_map

    ticker, today = ticker.strip().upper(), today or date.today()
    security = get_securities_map().get(ticker) or {}
    if security.get('security_type') == 'bond':
        return []
    preferred = _is_preferred(security)
    actions = corporate_actions.actions_for(ticker)
    events = []
    try:
        events += dividend_events(dividends.read_snapshot(ticker), preferred=preferred, actions=actions, today=today)
    except Exception:  # noqa: BLE001 - one source must not hide the other
        logger.exception('dividend badges failed for %s', ticker)
    try:
        issuer = resolve_issuer(ticker)
        reports = filings.get_company_reports(ticker)
        rows = _filed_rows(issuer['ticker'], issuer['id'])
        events += report_events(reports, rows, today=today, actions=actions)
    except IssuerNotFoundError:
        pass
    except Exception:  # noqa: BLE001
        logger.exception('report badges failed for %s', ticker)
    return sorted(events, key=lambda e: (e['date'], e['type']))
