"""Period-specific filing rows and market observations shared by comparison profiles."""
from catalogue import filings
import corporate_actions
from financial_columns import observations, source_store
from financial_columns.service import _check_filing_rows
from technical_screener import normalize, snapshot

TECH = ('rsi14', 'sma20', 'sma50', 'sma200')


def cell(value, unit, *, source=None, as_of=None, period=None, derived=False, **extra):
    return {'value': value, 'unit': unit, 'status': 'unavailable' if value is None else
            'derived' if derived else 'reported', 'source': source, 'as_of': as_of, 'period': period, **extra}


def filing_rows(ticker, period, end):
    index = filings.get_company_index(ticker) or {}
    issuer = index.get('org_id')
    docs = []
    if issuer and end.month == 12:
        urls = filings.get_report_urls(ticker, 'NSBU', end.year, 4 if 'Q' in period else 0)
        docs = source_store.read_filing_version(issuer, 'separate', end.isoformat(), urls or {})
    elif issuer:
        docs = source_store.read(issuer, standard='NSBU', scope='separate', period_end=end.isoformat())
    rows = observations.nsbu(docs)
    _check_filing_rows(rows, ticker, 'NSBU', period)
    return issuer, rows


def trading(company, end, histories, market_source, period):
    ticker = company['ticker']
    isin = str(company.get('isin') or '').upper()
    quotes = histories.get(isin, [])
    adjusted, _ = corporate_actions.adjust_history(quotes, ticker, isin, date_key='trade_date',
                          price_fields=('open_price', 'high_price', 'low_price', 'close_price'))
    tech = snapshot(adjusted, end)
    sessions = normalize(quotes)
    period_close = sessions[-1]['close'] if sessions else None
    result = {'period_price': cell(period_close, 'UZS/share', period=period, as_of=tech['as_of'],
                                   source={'url':market_source['url'], 'isin':isin})}
    for key in TECH:
        result[key] = cell(tech['values'][key], 'points' if key == 'rsi14' else '%',
                           source={'url':market_source['url'], 'isin':isin}, as_of=tech['as_of'], period=period, derived=True)

    return result, adjusted
