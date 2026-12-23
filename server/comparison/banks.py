"""Bank-only comparisons using the same dated disclosures and settled prices as the terminal."""
from collections import defaultdict
from datetime import timedelta
from decimal import Decimal
import json
import re
from math import prod

import corporate_actions
import dividends
from financial_columns import matrix, share_disclosures
from financial_columns.derived import bank_earning_assets
from .evidence import TECH, cell, filing_rows
from server.catalog import issuer_model
from server.terminal import cbu
from technical_screener import normalize


# Statutory bank form line IDs. The ECL charge is a flow, not the allowance balance.
LINES = ('earning_assets', 'investments_net', 'total_liabilities', 'interest_expense',
         'net_interest_before_ecl', 'fee_income', 'fee_expense', 'operating_expenses',
         'credit_loss_expense', 'income_tax')
STRUCTURE = {'cbu_loans': 'loans_bn', 'cbu_deposits': 'deposits_bn',
             'company_deposits': 'company_deposits_bn', 'household_deposits': 'household_deposits_bn',
             'company_loans': 'company_loans_bn', 'household_loans': 'household_loans_bn'}
METRICS = (*LINES, 'average_equity', 'shares', 'bvps', 'period_price', *STRUCTURE, 'npl', 'loan_cagr',
           *TECH, 'dividend_dps', 'dividend_yield')


def inputs(end):
    """Read the CBU publications for the selected reporting date."""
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
    return end, closing.isoformat(), base.isoformat(), tables


NET_LOANS_FORMULA = 'BANK_BS:7г, checked against 7а + 7б − |7в|'
INVESTMENTS_FORMULA = 'BANK_BS:5а − |5б|'


def filing_balance(ticker, end, rows):
    """Net loans and investments (UZS) by the issuer page's rules, from one filing's balance.

    Banks leave the net lines 7г and 5в at nought or file them wrongly, so
    both pages settle them from the gross lines the same way. Net loans need a
    balance that adds up; a line the statement layer blocked is absent here.
    """
    lines, url = {}, None
    for row in rows:
        if (row['source_form'] == 'BANK_BS' and row['role'] == 'PRIMARY' and row['period_end'] == end.isoformat()
                and row.get('value') is not None and row.get('quality') in {'valid', 'warn'}):
            lines.setdefault(f"BANK_BS:{row['source_code']}", [row['value']])
            url = url or row.get('source_url')
    if not lines:
        return None, None, None
    # A dated slot, not a year: the issuer page's grid holds no year before 2020.
    slot = f'asof:{end.isoformat()}'
    bank = issuer_model.issuer(ticker, 'bank', [slot], lines)
    period = bank.grid['index'][slot]
    in_sum = lambda millions: None if millions is None else float(round(millions * 1e6))
    return (in_sum(issuer_model.bank_checked(bank)[period]['NL']),
            in_sum(issuer_model.bank_investments(bank, period)), url)


def statutory_lines(ticker, period, end, statement, source, extra):
    issuer, rows = filing_rows(ticker, period, end)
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
    estimated = set()
    if not candidates['earning_assets']:
        # The same form-line estimate as NIM, from this filing's own balance sheet.
        estimate = bank_earning_assets([r for r in rows if r['period_end'] == end.isoformat() and r['role'] == 'PRIMARY'])
        if estimate:
            candidates['earning_assets'].append(estimate)
            estimated.add('earning_assets')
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
                           source={'url':url, 'period':period} if url else source, derived=key in estimated,
                           **({'formula': record.get('formula')} if key in estimated else {}))
    loans, investments, url = filing_balance(ticker, end, rows)
    evidence = {'url': url, 'period': period} if url else source
    result['loan_book'] = cell(loans, 'UZS', period=period, source=evidence, derived=True, formula=NET_LOANS_FORMULA)
    unfilled = not candidates['investments_net'] or matrix.choose(candidates['investments_net']).get('reason') == 'UNFILLED_BANK_LINE'
    if result['investments_net']['value'] is None and unfilled and investments is not None:
        result['investments_net'] = cell(investments, 'UZS', period=period, source=evidence, derived=True,
                                         formula=INVESTMENTS_FORMULA)
    return result, issuer


def metrics(company, period, statement, source, extra, classes, multiples, returns, market_source, inputs, trading_cells, adjusted):
    end, day, base_day, tables = inputs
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

    result.update(trading_cells)
    result.update(dividend_metrics(company, end, adjusted, trading_cells['period_price']['as_of'], period))
    return result


def dividend_metrics(company, end, adjusted, as_of, period):
    ticker = company['ticker']
    isin = str(company.get('isin') or '').upper()
    result = {}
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
                                    as_of=as_of, derived=True)
    return result
