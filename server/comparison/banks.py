"""Bank-only comparisons using the same dated disclosures and settled prices as the terminal."""
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal
import json
import re
from math import prod

from catalogue import filings, market_store
import corporate_actions
import dividends
from financial_columns import matrix, observations, share_disclosures, source_store
from financial_columns.service import _check_filing_rows
from issuer_financials import period_end
from server.terminal import cbu
from technical_screener import normalize, snapshot


# Statutory bank form line IDs. The ECL charge is a flow, not the allowance balance.
LINES = ('earning_assets', 'investments_net', 'total_liabilities', 'interest_expense',
         'net_interest_before_ecl', 'fee_income', 'fee_expense', 'operating_expenses',
         'credit_loss_expense', 'income_tax')
STRUCTURE = {'cbu_loans': 'loans_bn', 'cbu_deposits': 'deposits_bn',
             'company_deposits': 'company_deposits_bn', 'household_deposits': 'household_deposits_bn',
             'company_loans': 'company_loans_bn', 'household_loans': 'household_loans_bn'}
TECH = ('rsi14', 'sma20', 'sma50', 'sma200')
METRICS = (*LINES, 'average_equity', 'shares', 'bvps', 'period_price', *STRUCTURE, 'npl', 'loan_cagr',
           *TECH, 'dividend_dps', 'dividend_yield')


def cell(value, unit, *, source=None, as_of=None, period=None, derived=False, **extra):
    return {'value': value, 'unit': unit, 'status': 'unavailable' if value is None else
            'derived' if derived else 'reported', 'source': source, 'as_of': as_of, 'period': period, **extra}


def inputs(companies, period):
    """Read each CBU publication and each security history once per comparison."""
    end = date.fromisoformat(period_end(period))
    closing = end + timedelta(days=1)
    base = closing.replace(year=closing.year - 3)
    tables = {}
    conn = cbu.connect()
    try:
        for record in conn.execute("SELECT kind, period, payload FROM terminal_cbu WHERE "
                                   "(kind='structure' AND period IN (?,?)) OR (kind='npl' AND period=?)",
                                   (base.isoformat(), closing.isoformat(), closing.isoformat())):
            data = json.loads(record['payload'])
            if data.get('date') == record['period']:
                tables[record['kind'], record['period']] = {
                    r['ticker']: {**r, 'source_url': r.get('source_url') or data.get('source_url')}
                    for r in data.get('rows', []) if r.get('ticker')}
    finally:
        conn.close()
    history = market_store.get_quote_history([c['isin'] for c in companies if c.get('isin')], 600, as_of=end)
    return end, closing.isoformat(), base.isoformat(), tables, history


def statutory_lines(ticker, period, end, statement, source, extra):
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
    candidates = defaultdict(list)
    for row in rows:
        if row['period_end'] != end.isoformat() or row['role'] != 'PRIMARY':
            continue
        key = row.get('metric_id')
        if not key and not row.get('mapping_issue') and row['source_form'] == 'BANK_BS':
            caption = re.sub(r'^\d+[а-яa-z]?[.)]?\s+', '', row['raw_label'].strip().casefold())
            if caption in {'процентные активы', 'активы, приносящие процентный доход', 'interest-earning assets'}:
                key = 'earning_assets'
        if key in LINES:
            candidates[key].append(row)
    result = {}
    aliases = {'fee_expense':'fee_expenses', 'net_interest_before_ecl':'net_interest_income_before_provisions'}
    for key in LINES:
        record = matrix.choose(candidates[key])
        url = record.get('source_url')
        value = record.get('value') if record.get('quality') in {'valid','warn'} else None
        if not candidates[key]:
            value = statement.get(key)
            fact = extra.get(key) or extra.get(aliases.get(key))
            if value is None and fact and fact.get('value') is not None:
                value = float(fact['value']) / (1000 if fact['unit'] == 'UZS' else 1)
                url = fact['source_url']
        result[key] = cell(float(value)*1000 if value is not None else None, 'UZS', period=period,
                           source={'url':url, 'period':period} if url else source)
    return result, issuer


def metrics(company, period, statement, source, extra, classes, multiples, returns, market_source, inputs):
    end, day, base_day, tables, histories = inputs
    ticker = company['ticker']
    result, issuer = statutory_lines(ticker, period, end, statement, source, extra)
    average = returns['denominator_value'] if returns['denominator_basis'] == 'average' else None
    result['average_equity'] = cell(average * 1000 if average is not None else None, 'UZS',
                                    period=period, source=source, derived=True)
    selected = next((c.get('market_input') or {} for c in classes if c['ticker'] == ticker), {})
    disclosure = (share_disclosures.read(issuer, ticker, end.isoformat(), 'separate') or {}
                  if issuer and company['share_type'] == 'ordinary' else {})
    if disclosure.get('ordinary_shares') is not None:
        result['shares'] = cell(int(Decimal(str(disclosure['ordinary_shares']))), 'shares', as_of=end.isoformat(),
                                source={'url': disclosure.get('source_url'), 'period':period})
    else:
        result['shares'] = cell(selected.get('shares_outstanding'), 'shares', source=market_source,
                                as_of=selected.get('shares_as_of'), basis='registry')
    book = multiples.get('bvps') or {}
    result['bvps'] = cell(book.get('value'), 'UZS/share', source=source, period=period, derived=True,
                          formula='ending equity / outstanding shares of all issuer classes')

    ordinary = next((c['ticker'] for c in classes if not c.get('is_preferred')), ticker)
    def observation(kind, stamp):
        table = tables.get((kind, stamp), {})
        return table.get(ticker) or table.get(ordinary) or {}
    structure, npl = observation('structure', day), observation('npl', day)
    for key, field in STRUCTURE.items():
        value = structure.get(field)
        result[key] = cell(value * 1e9 if value is not None else None, 'UZS',
                           source={'url':structure.get('source_url')}, as_of=day if structure else None)
    result['npl'] = cell(npl.get('npl_pct'), '%', source={'url':npl.get('source_url')}, as_of=day if npl else None)
    base = observation('structure', base_day)
    start, finish = base.get('loans_bn'), structure.get('loans_bn')
    growth = ((finish/start)**(1/3)-1)*100 if start and start > 0 and finish is not None and finish >= 0 else None
    result['loan_cagr'] = cell(growth, '%', as_of=day if growth is not None else None,
                               source={'url':structure.get('source_url')}, base_period=base_day,
                               base_source={'url':base.get('source_url')}, derived=True,
                               formula='((closing loans / opening loans)^(1/3) − 1) × 100')

    result.update(trading_and_dividends(company, end, histories, market_source, period))
    return result


def trading_and_dividends(company, end, histories, market_source, period):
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
                           source={'url':market_source['url'], 'isin':isin}, as_of=tech['as_of'], derived=True)

    # OpenInfo records the decision date, which can differ from the fiscal year it distributes.
    decisions = [(d, row) for row in dividends.read_snapshot(ticker)
                 if (d := dividends.valid_decision_date(row)) and f'{end.year}-01-01' <= d <= end.isoformat()
                 and row.get(company['share_type'] + '_amount') is not None]
    amounts = [{'date':d, 'dps':float(row[company['share_type']+'_amount'])} for d, row in decisions]
    adjusted_dps, _ = corporate_actions.adjust_history(amounts, ticker, isin, price_fields=('dps',))
    actions = corporate_actions.actions_for(corporate_actions.resolve_ticker(ticker, isin))
    after_period = prod(action.ratio for action in actions if action.ex_date > end.isoformat())
    total = sum(a['dps'] for a in adjusted_dps) * after_period if amounts else None
    # Use the same split basis on both sides of the yield, including historical comparisons.
    adjusted_sessions = normalize(adjusted)
    close = adjusted_sessions[-1]['close'] if adjusted_sessions else None
    yield_pct = sum(a['dps'] for a in adjusted_dps) / close * 100 if amounts and close else None
    links = [r['link'] for _,r in decisions if r.get('link')]
    evidence = {'url':links[0] if links else None, 'urls':links, 'period':period}
    result['dividend_dps'] = cell(total, 'UZS/share', period=period, source=evidence, derived=True)
    result['dividend_yield'] = cell(yield_pct, '%', period=period, source=evidence,
                                    as_of=tech['as_of'], derived=True)
    return result
