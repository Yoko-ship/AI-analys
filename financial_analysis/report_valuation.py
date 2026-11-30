"""Issuer P/E for a dated filing, using the market's complete share-class cap."""
from data_quality import held_public_periods
from financial_columns.periods import calculate as period_value
from .sector_numbers import decimal, number, ratio


def issuer_pe_ttm(report, rows, load_rows):
    from server.terminal.service import filing_market_context

    issuer, end = report['issuer'], report['financial_as_of']
    cutoff = (report.get('instrument') or {}).get('valuation_as_of')
    if not cutoff:
        return None
    facts = [f for f in report['verified_facts'] if f.get('metric_code') == 'net_income'
             and f.get('verification_status') == 'verified' and f.get('unit_normalized') == 'thousand UZS'
             and f.get('period') == report['period'] and f.get('period_end') == end
             and f.get('period_start') == end[:4] + '-01-01' and f.get('source_url')]
    if len(facts) != 1 or decimal(facts[0].get('value')) is None:
        return None
    fact = facts[0]
    market = filing_market_context().get(issuer['ticker'], {})
    first, last = market.get('first_quote_date'), market.get('last_quote_date')
    cap = decimal(market.get('market_cap'))
    published = str(fact.get('source_published_at') or '')[:10]
    if (cap is None or cap <= 0 or market.get('excluded_classes') or market.get('missing_classes')
            or not first or not last or not end <= published <= first <= last <= cutoff):
        return None

    standard = 'NSBU' if report['standard'].lower() == 'nsbu' else 'MSFO'
    held = held_public_periods(issuer['ticker'], standard)
    if report['period'] in held:
        return None

    def profits(items):
        return [r for r in items if r.get('metric_id') == 'net_income' and r.get('kind') == 'flow'
                and r.get('unit') == 'UZS_thousand' and str(r.get('issuer_id')) == str(issuer['id'])
                and r.get('standard') == standard and r.get('scope') == report['scope']
                and r.get('source_url') and r.get('source_version')
                and r['period_end'] <= str(r.get('published_at') or r.get('received_at') or '')[:10] <= first]

    current_rows = profits(rows)
    matching = [r for r in current_rows if r['period_end'] == end and r.get('period_start') == fact['period_start']
                and r.get('quality') in {'valid', 'warn'} and decimal(r['value']) == decimal(fact['value'])]
    models = {r.get('accounting_model') for r in matching}
    if len(models) > 1:
        return None
    current = {**fact, 'quality': 'valid', 'kind': 'flow', 'value': str(fact['value']),
               'issuer_id': str(issuer['id']), 'scope': report['scope'], 'standard': standard,
               'accounting_model': next(iter(models), None)}
    inputs = [current]
    if not end.endswith('-12-31'):
        year = str(int(end[:4]) - 1)
        prior_end = year + end[4:]
        if {year, year + report['period'][4:]} & held:
            return None
        annual_end = year + '-12-31'
        inputs.extend(r for r in profits(load_rows({**report, 'financial_as_of': annual_end}))
                      if r['period_end'] == annual_end)
        versions = {r['source_version'] for r in matching}
        comparative = [r for r in current_rows if r['period_end'] == prior_end
                       and r['source_version'] in versions and r.get('quality') != 'missing']
        inputs.extend(comparative or [r for r in profits(load_rows({**report, 'financial_as_of': prior_end}))
                                      if r['period_end'] == prior_end])

    ttm = period_value(inputs, end, 'ttm')
    earnings = decimal(ttm.get('value'))
    earnings_uzs = earnings * 1000 if earnings is not None else None
    value = ratio(cap, earnings_uzs)
    if value is None:
        return None
    return {
        'metric': 'issuer_pe_ttm', 'metric_code': 'issuer_pe_ttm', 'method_id': 'issuer_pe_ttm:1',
        'name_ru': 'P/E TTM эмитента', 'name_uz': 'Emitent P/E TTM', 'name_en': 'Issuer P/E TTM',
        'meaning_ru': 'Общая капитализация / чистая прибыль за последние 12 месяцев.',
        'meaning_uz': 'Emitentning jami bozor kapitallashuvi / oxirgi 12 oydagi sof foyda.',
        'meaning_en': 'Total issuer market capitalization / net income for the trailing 12 months.',
        'formula': 'issuer_market_cap / ttm_net_income', 'unit': 'ratio', 'value': number(value),
        'raw_result': str(value), 'origin': 'calculated', 'verification_status': 'verified',
        'calculation_status': 'verified', 'numerator_value': number(cap), 'denominator_value': number(earnings_uzs),
        'period': report['period'], 'period_basis': 'ttm', 'period_start': ttm['period_start'], 'period_end': end,
        'scope': report['scope'], 'accounting_standard': report['standard'].upper(),
        'first_quote_date': first, 'market_as_of': last, 'components': ttm['components'],
    }
