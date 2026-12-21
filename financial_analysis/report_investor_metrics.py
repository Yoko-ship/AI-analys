"""Investor indicators over verified report facts and compatible filed disclosures.

Report money is thousand UZS. Per-share amounts are UZS and share counts are
individual shares. Independently reviewed share disclosures may supply dated
counts and rights, never another standard's profit or equity. Current exchange
counts and nominal capital do not establish historical share entitlement.
"""
from collections import defaultdict
from datetime import date, timedelta

import corporate_actions
from copy import deepcopy
import logging
import re
from urllib.parse import urlsplit

from financial_columns import nsbu as nsbu_lines
from .sector_numbers import decimal, number, ratio, total

ADDITIONAL = {'P2', 'P7', 'P8'}
# Calculated and kept in the run record, but not published: each restates a
# figure the reader already has. P1 is net profit over CLOSING assets beside
# ROA on average assets, P4 pre-tax profit over closing equity beside ROE, and
# the total equity amount sits beside book value per share and P/B.
WITHHELD = {'P1', 'P4', 'book_value'}
VERSION = 'report-investor-metrics-15'
# Form 1 line 760 above this share of all liabilities: the leverage is mostly
# other payables, not loans or suppliers, and the card says so.
OTHER_PAYABLES_SHARE = 50
HISTORICAL_METRICS = {'book_value_per_share', 'price_to_book', 'eps_basic', 'ebit'}
SHARE_METRICS = {'price_to_book', 'book_value_per_share', 'eps_basic', 'eps_closing_estimate',
                 'pe_annualized', 'forward_pe_fy1', 'forward_pe_ntm'}
NAMES = {
    'ebit': ('EBIT', 'EBIT', 'EBIT'),
    'fx_and_other_finance_cost': ('Курсовые и прочие финансовые расходы', 'Kurs farqi va boshqa moliyaviy xarajatlar',
                                  'FX and other finance costs'),
    'book_value_per_share': ('Балансовая стоимость на акцию, сум', 'Aksiyaning balans qiymati, so‘m', 'Book value per share, UZS'),
    'eps_closing_estimate': ('Приблизительная EPS по числу акций на конец периода', 'Davr oxiridagi aksiyalar bo‘yicha taxminiy EPS', 'Estimated EPS using closing shares'),
    'operating_margin': ('Операционная маржа', 'Operatsion marja', 'Operating margin'),
    'book_value': ('Балансовая стоимость капитала', 'Kapitalning balans qiymati', 'Book value of equity'),
    'liabilities_to_equity': ('Долг / капитал (D/E)', 'Qarz / kapital (D/E)', 'Debt / equity (D/E)'),
    'interest_debt_to_equity': ('Кредиты / капитал', 'Kreditlar / kapital', 'Loans / equity'),
    'price_to_book': ('P/BV', 'P/BV', 'P/BV'),
    'eps_basic': ('Базовая прибыль на акцию (EPS)', 'Aksiyaga bazaviy foyda (EPS)', 'Basic earnings per share (EPS)'),
    'pe_annualized': ('P/E по годовому темпу', 'Yillik sur’at bo‘yicha P/E', 'P/E at annual pace'),
    'forward_pe_fy1': ('Forward P/E (FY1)', 'Forward P/E (FY1)', 'Forward P/E (FY1)'),
    'forward_pe_ntm': ('Forward P/E (NTM)', 'Forward P/E (NTM)', 'Forward P/E (NTM)'),
}
MEANINGS = {
    'ebit': ('Прибыль от основной деятельности (строка 100 формы 2), до финансовых доходов и расходов.',
             'Asosiy faoliyatdan olingan foyda (2-shakl, 100-satr), moliyaviy daromad va xarajatlargacha.',
             'Profit from core operations (Form 2 line 100), before finance income and costs.'),
    'fx_and_other_finance_cost': ('Финансовые расходы (стр.170) без процентов (стр.180): курсовые разницы, лизинг, прочее.',
                                  'Moliyaviy xarajatlar (170-satr) foizlarsiz (180-satr): kurs farqi, lizing va boshqalar.',
                                  'Finance costs (line 170) less interest (line 180): FX differences, leasing and other.'),
    'book_value_per_share': ('Капитал обычных акционеров материнской компании на одну обычную акцию в обращении.', 'Bosh kompaniya oddiy aksiyadorlari kapitalining bitta muomaladagi oddiy aksiyaga to‘g‘ri keladigan qismi.', 'Parent ordinary shareholders’ equity per outstanding ordinary share at the balance sheet date.'),
    'eps_closing_estimate': ('Прибыль обычных акционеров делится на количество акций на конец периода.', 'Oddiy aksiyadorlar foydasi davr oxiridagi aksiyalar soniga bo‘linadi.', 'Ordinary shareholders’ profit divided by closing ordinary shares.'),
    'operating_margin': ('Операционная прибыль / выручка за тот же период. Прибыль до налога не подставляется.',
                        'Bir davrdagi operatsion foyda / tushum. Soliqqacha foyda bilan almashtirilmaydi.',
                        'Operating profit / revenue for the same period. Pre-tax profit is not substituted.'),
    'book_value': ('Собственный капитал на отчётную дату, тыс. UZS; весь капитал, включая неконтролирующие доли при консолидации.',
                   'Hisobot sanasidagi jami o‘z kapitali, ming UZS; konsolidatsiyada nazorat qilinmaydigan ulushlar ham kiradi.',
                   'Total equity at the reporting date, thousand UZS; includes non-controlling interests in consolidated accounts.'),
    'liabilities_to_equity': ('Все обязательства / собственный капитал: кредиты, долги поставщикам, авансы, налоги и прочее. Так же считается D/E в скринере.',
                              'Barcha majburiyatlar / o‘z kapitali: kreditlar, yetkazib beruvchilarga qarz, bo‘naklar, soliqlar va boshqalar. Skrinerdagi D/E ham shunday hisoblanadi.',
                              'All liabilities / total equity: loans, supplier debt, advances, taxes and the rest. The screener uses the same D/E.'),
    'interest_debt_to_equity': ('Только кредиты, займы и аренда под проценты / собственный капитал. НСБУ: строки 570 + 580 + 730 + 740 + 750 формы 1. МСФО: краткосрочные и долгосрочные заимствования плюс аренда. Отсутствующий компонент не равен нулю.',
                              'Faqat foizli kreditlar, qarzlar va ijara / o‘z kapitali. NSBU: 1-shaklning 570 + 580 + 730 + 740 + 750 satrlari. MHXS: qisqa va uzoq muddatli qarzlar hamda ijara. Yetishmagan qiymat nol emas.',
                              'Interest-bearing loans, borrowings and leases only / total equity. NSBU: Form 1 lines 570 + 580 + 730 + 740 + 750. IFRS: short- and long-term borrowings plus lease liabilities. Missing components are not zero.'),
    'price_to_book': ('Цена обычной акции / баланс на обычную акцию. Используются подтверждённые капитал обычных акционеров и число акций на отчётную дату; дата котировки указана отдельно.',
                      'Oddiy aksiya narxi / oddiy aksiyaning balans qiymati. Hisobot sanasidagi tasdiqlangan kapital va aksiyalar soni; kotirovka sanasi alohida.',
                      'Ordinary share price / ordinary book value per share. Uses verified ordinary equity and shares at the reporting date; the quote date is shown separately.'),
    'eps_basic': ('Опубликованная базовая EPS либо прибыль обычных акционеров / средневзвешенное число обычных акций за тот же период. UZS на акцию, без пересчёта на год.',
                  'E’lon qilingan bazaviy EPS yoki oddiy aksiyadorlar foydasi / shu davrdagi oddiy aksiyalarning o‘rtacha tortilgan soni. UZS/aksiya, yillikka aylantirilmaydi.',
                  'Disclosed basic EPS, or profit attributable to ordinary shareholders / weighted average ordinary shares for the same period. UZS per share, without annualisation.'),
    'pe_annualized': ('Цена обычной акции / базовая EPS за период, приведённая к году (× 12 / число месяцев). Это не прогноз: сезонность и разовые статьи не устраняются.',
                      'Oddiy aksiya narxi / davrdagi bazaviy EPS yilga keltirilgan (× 12 / oylar soni). Bu prognoz emas: mavsumiylik va bir martalik moddalar chiqarilmaydi.',
                      'Ordinary share price / period basic EPS scaled to a year (× 12 / months). Not a forecast: seasonality and one-off items remain.'),
    'forward_pe_fy1': ('Цена обычной акции / прогнозная EPS на текущий финансовый год. Только датированный прогноз эмитента или аналитика с известной методикой.',
                       'Oddiy aksiya narxi / joriy moliyaviy yil uchun prognoz EPS. Faqat emitent yoki uslubi ma’lum tahlilchining sanali prognozi.',
                       'Ordinary share price / forecast EPS for the current financial year. Only a dated issuer forecast or an analyst forecast with a stated method.'),
    'forward_pe_ntm': ('Цена обычной акции / прогнозная EPS на следующие 12 месяцев. Только датированный прогноз эмитента или аналитика с известной методикой.',
                       'Oddiy aksiya narxi / keyingi 12 oy uchun prognoz EPS. Faqat emitent yoki uslubi ma’lum tahlilchining sanali prognozi.',
                       'Ordinary share price / forecast EPS for the next 12 months. Only a dated issuer forecast or an analyst forecast with a stated method.'),
}


def _facts(report):
    return {f['metric_code']: f for f in report.get('verified_facts', [])
            if f.get('verification_status') == 'verified'
            and f.get('period') == report.get('period')
            and f.get('unit_normalized') == 'thousand UZS'}


def _load(report):
    """Read already imported sources only; no ingestion or network on a page view."""
    from financial_columns import observations, source_store
    from financial_ingestion import publication
    issuer = report['issuer']
    if report['standard'].lower() == 'nsbu':
        docs = source_store.read(issuer['id'], standard='NSBU', scope=report['scope'], period_end=report['financial_as_of'])
        docs = [d for d in docs if not d.get('period_end') or d['period_end'] == report['financial_as_of']]
        rows = _corroborated_bank_balance(report, docs, observations.nsbu(docs))
        rows = _bank_balance_from_split_columns(report, docs, rows)
        rows = _bank_equity_from_components(report, docs, rows)
        rows = _form1_equity_from_components(report, docs, rows)
    else:
        docs = publication.snapshots(issuer['ticker'], scope=report['scope'])
        rows = observations.ifrs([d for d in docs if d['period_end'] == report['financial_as_of']])
    observations.check(rows)
    return rows


BANK_BALANCE_CONTROLS = ('14', '25', '30', '31')


def _bank_sheet_dated(doc, url, sheet, end, first_row):
    """The workbook heading above the balance names this reporting date and one amount heading.

    The income statement further down repeats the amount heading, so only the
    lines before the first balance row are read, as for single-date sheets.
    """
    for form in doc.get('source_forms') or []:
        if form.get('source_url') != url or not (form.get('source_coverage') or {}).get('complete'):
            continue
        for candidate in form.get('sheets') or []:
            if candidate.get('sheet', candidate.get('name')) != sheet:
                continue
            lines = [line.get('cells') or [] for line in candidate.get('source_rows') or []
                     if isinstance(line.get('row'), int) and line['row'] < first_row]
            label = lambda cells: str(cells[0]).strip().lower().replace('ё', 'е') if cells and cells[0] is not None else ''
            dates = {str(cells[1])[:10] for cells in lines if len(cells) > 1 and label(cells) == 'дата отчетности:'}
            headings = [[str(v).strip().lower() for v in cells if v is not None and str(v).strip()]
                        for cells in lines if label(cells) == 'категории']
            return dates == {end} and headings == [['категории', '(тыс.сум.)']]
    return False


def _corroborated_bank_balance(report, docs, rows):
    """Date a bank balance filed wholly in the left column by the verified totals of the same filing.

    Some bank quarterly workbooks put every balance line in the left cell and
    a zero in the right one. The layout alone does not say which date the left
    cell describes, so the source parser leaves both blocked. The left cell is
    used for the reporting date only when the workbook heading names that date,
    its own totals reconcile (line 14 = line 31 = line 25 + line 30), and total
    assets and equity equal, to the unit, the totals verified for this period
    from the issuer's published report. Anything else leaves the rows blocked.
    """
    from financial_columns.nsbu import numeric
    end, facts = report.get('financial_as_of'), _facts(report)
    expected = {key: decimal(facts.get(key, {}).get('value')) for key in ('total_assets', 'total_equity')}
    if not end or None in expected.values():
        return rows
    for doc in docs:
        version, scale = doc.get('source_version'), decimal(doc.get('unit_scale') or 1000)
        if doc.get('template') != 'bank' or doc.get('quality') == 'blocked' or doc.get('period_end') != end or not scale:
            continue
        bank = [r for r in rows if r.get('source_form') == 'BANK_BS' and r.get('source_version') == version]
        current = [r for r in bank if r.get('role') == 'PRIMARY']
        left = [r for r in bank if r.get('role') == 'COMPARATIVE']
        if (not current or any(r.get('value') is not None for r in current)
                or not any(r.get('reason') == 'EMPTY_BANK_BALANCE_COLUMN' for r in current)
                or any(r.get('value') is not None or r.get('reason') not in {'BANK_BALANCE_DATE_UNRESOLVED', None} for r in left)):
            continue
        amount = lambda row: (decimal(numeric(str(row['raw_value']))) * scale / 1000
                              if row.get('reason') == 'BANK_BALANCE_DATE_UNRESOLVED' and row.get('raw_value') is not None else None)
        controls = {}
        for row in left:
            if row.get('source_code') in BANK_BALANCE_CONTROLS:
                controls.setdefault(row['source_code'], set()).add(amount(row))
        if controls.keys() != set(BANK_BALANCE_CONTROLS) or any(len(v) != 1 or None in v for v in controls.values()):
            continue
        total, liabilities, equity, funding = (next(iter(controls[code])) for code in BANK_BALANCE_CONTROLS)
        if (total <= 0 or equity <= 0 or not total == funding == liabilities + equity
                or total != expected['total_assets'] or equity != expected['total_equity']):
            continue
        places = {(r.get('source_url'), r.get('sheet')) for r in left}
        first_row = min((r['row'] for r in left if isinstance(r.get('row'), int)), default=None)
        if len(places) != 1 or first_row is None or not _bank_sheet_dated(doc, *places.pop(), end, first_row):
            continue
        evidence = [facts[key].get('source_url') for key in ('total_assets', 'total_equity')]
        dated = []
        for row in left:
            value = amount(row)
            dated.append({**row, 'role': 'PRIMARY', 'period_end': end, 'period_start': end,
                          'value': str(value) if value is not None else None,
                          'quality': 'valid' if value is not None else row.get('quality'), 'reason': None,
                          'corroborated_by': 'verified_report_totals', 'corroboration_urls': evidence})
        rows = [r for r in rows if not (r.get('source_form') == 'BANK_BS' and r.get('source_version') == version)] + dated
    return rows


BANK_SPLIT_LINES = ('14', '25', '26', '26а', '26б', '27', '28', '29', '30', '31')


def _bank_balance_from_split_columns(report, docs, rows):
    """Add up a reporting-date bank balance that was filed across both columns.

    Some bank workbooks put part of each line in the opening column and the
    rest in the reporting-date column, so neither column balances on its own.
    The two are added only when neither column balances alone; the sums
    satisfy line 14 = line 31 = line 25 + line 30, line 30 = lines 26-29 and
    line 26 = 26a + 26b; and total assets, liabilities and equity each equal
    the totals verified for this period. The summed lines replace the
    reporting-date cells. Every other balance cell of that filing is dropped:
    the opening column no longer describes the opening date, and the other
    lines hold only part of their amount in either column.
    """
    from financial_columns.nsbu import numeric
    end, facts = report.get('financial_as_of'), _facts(report)
    expected = {key: decimal(facts.get(key, {}).get('value'))
                for key in ('total_assets', 'total_liabilities', 'total_equity')}
    if not end or None in expected.values():
        return rows
    for doc in docs:
        version, scale = doc.get('source_version'), decimal(doc.get('unit_scale') or 1000)
        if doc.get('template') != 'bank' or doc.get('quality') == 'blocked' or doc.get('period_end') != end or not scale:
            continue
        bank = [r for r in rows if r.get('source_form') == 'BANK_BS' and r.get('source_version') == version]
        cells = {}
        for row in bank:
            if row.get('source_code') in BANK_SPLIT_LINES and row.get('role') in {'PRIMARY', 'COMPARATIVE'}:
                cells.setdefault((row['role'], row['source_code']), []).append(row)

        # The opening column of a split balance repeats no other filing's
        # closing, so the source layer leaves it undated: its filed amount is
        # read here, where the verified totals date it.
        def filed(row):
            if (row.get('role') == 'COMPARATIVE' and row.get('reason') == 'BANK_BALANCE_DATE_UNRESOLVED'
                    and row.get('raw_value') is not None):
                return decimal(numeric(str(row['raw_value']))) * scale / 1000
            return decimal(row.get('value')) if row.get('quality') in {'valid', 'warn'} else None
        if (len(cells) != 2 * len(BANK_SPLIT_LINES) or any(len(found) != 1 for found in cells.values())
                or any(found[0].get('unit') != 'UZS_thousand' or filed(found[0]) is None for found in cells.values())
                or any(found[0].get('period_end') != end for (role, _), found in cells.items() if role == 'PRIMARY')):
            continue
        amount = {key: filed(found[0]) for key, found in cells.items()}
        column = lambda role: {code: amount[(role, code)] for code in BANK_SPLIT_LINES}
        current, opening = column('PRIMARY'), column('COMPARATIVE')
        balances = lambda c: abs(c['14'] - c['31']) <= 1 and abs(c['31'] - c['25'] - c['30']) <= 1
        if balances(current) or balances(opening):
            continue
        total = {code: current[code] + opening[code] for code in BANK_SPLIT_LINES}
        if (total['14'] <= 0 or total['30'] <= 0 or abs(total['14'] - total['31']) > 1
                or abs(total['31'] - total['25'] - total['30']) > 1
                or abs(total['30'] - sum(total[code] for code in ('26', '27', '28', '29'))) > 1
                or abs(total['26'] - total['26а'] - total['26б']) > 1
                or abs(total['14'] - expected['total_assets']) > 1
                or abs(total['25'] - expected['total_liabilities']) > 1
                or abs(total['30'] - expected['total_equity']) > 1):
            continue
        evidence = [facts[key].get('source_url') for key in ('total_assets', 'total_liabilities', 'total_equity')]
        summed = {id(cells[('PRIMARY', code)][0]): code for code in BANK_SPLIT_LINES}
        repaired = []
        for row in rows:
            if row.get('source_form') == 'BANK_BS' and row.get('source_version') == version:
                # Lines outside the reconciled set hold only part of their amount.
                if id(row) not in summed:
                    continue
                row = {**{k: v for k, v in row.items() if k != 'reconciliation_issues'},
                       'value': str(total[summed[id(row)]]), 'quality': 'valid', 'reason': None,
                       'corroborated_by': 'bank_split_columns', 'corroboration_urls': evidence}
            repaired.append(row)
        rows = repaired
    return rows


BANK_EQUITY_COMPONENTS = ('26', '27', '28', '29')
BANK_EQUITY_LINES = ('14', '25', '30', '31') + BANK_EQUITY_COMPONENTS


def _bank_equity_from_components(report, docs, rows):
    """Replace a mistyped bank equity total (line 30) by the sum of its own lines.

    Used only when everything else in the filing agrees: line 14 equals line
    31, lines 26-29 add up to line 14 less line 25, that sum equals the equity
    verified for this period (allowing one unit of rounding per component),
    and total assets and liabilities equal their verified totals. Line 30 is
    then the only inconsistent cell, and its components are the filed value.
    """
    from financial_columns.nsbu import numeric
    end, facts = report.get('financial_as_of'), _facts(report)
    expected = {key: decimal(facts.get(key, {}).get('value'))
                for key in ('total_assets', 'total_liabilities', 'total_equity')}
    if not end or None in expected.values():
        return rows
    for doc in docs:
        version = doc.get('source_version')
        if doc.get('template') != 'bank' or doc.get('quality') == 'blocked' or doc.get('period_end') != end:
            continue
        current = [r for r in rows if r.get('source_form') == 'BANK_BS' and r.get('source_version') == version
                   and r.get('role') == 'PRIMARY' and r.get('period_end') == end]
        lines = {}
        for row in current:
            if row.get('source_code') in BANK_EQUITY_LINES:
                lines.setdefault(row['source_code'], []).append(row)
        if lines.keys() != set(BANK_EQUITY_LINES) or any(len(v) != 1 for v in lines.values()):
            continue
        cells = {code: found[0] for code, found in lines.items()}
        if any(r.get('unit') != 'UZS_thousand' or r.get('quality') not in {'valid', 'warn'}
               or r.get('value') is None or numeric(str(r['value'])) is None for r in cells.values()):
            continue
        amount = {code: decimal(numeric(str(r['value']))) for code, r in cells.items()}
        if None in amount.values():
            continue
        components = sum(amount[code] for code in BANK_EQUITY_COMPONENTS)
        if (amount['14'] <= 0 or components <= 0 or amount['14'] != amount['31']
                or components != amount['14'] - amount['25']
                or abs(components - expected['total_equity']) > len(BANK_EQUITY_COMPONENTS) / 2
                or abs(amount['14'] - expected['total_assets']) > 1
                or abs(amount['25'] - expected['total_liabilities']) > 1
                or abs(amount['30'] - components) <= 1):
            continue
        evidence = [facts[key].get('source_url') for key in ('total_assets', 'total_liabilities', 'total_equity')]
        repaired = {**cells['30'], 'value': str(components), 'quality': 'valid', 'reason': None,
                    'corroborated_by': 'bank_equity_components', 'corroboration_urls': evidence}
        rows = [repaired if r is cells['30'] else r for r in rows]
    return rows


FORM1_EQUITY_COMPONENTS = (('410', 1), ('420', 1), ('430', 1), ('440', -1), ('450', 1), ('460', 1), ('470', 1))
FORM1_EQUITY_LINES = ('400', '480', '770', '780') + tuple(code for code, _ in FORM1_EQUITY_COMPONENTS)


def _form1_equity_from_components(report, docs, rows):
    """Replace a mistyped Form №1 equity total (стр.480) by its own components.

    The analysis reads 480 as the sum of 410+420+430−440+450+460+470 only
    where 780 − 770 gives the same amount; this takes that reading for the
    filing it was made from. Used only when 400 equals 780, the components
    equal 780 − 770 and the verified equity, and 400 and 770 equal the
    verified assets and liabilities. 480 is then the only inconsistent cell
    (BECM 30.09.2025: 96 373 091 filed for 596 373 091).
    """
    from financial_columns.nsbu import numeric
    end, facts = report.get('financial_as_of'), _facts(report)
    expected = {key: decimal(facts.get(key, {}).get('value'))
                for key in ('total_assets', 'total_liabilities', 'total_equity')}
    if not end or None in expected.values():
        return rows
    for doc in docs:
        version = doc.get('source_version')
        if doc.get('template') in {'bank', 'insurance'} or doc.get('quality') == 'blocked' or doc.get('period_end') != end:
            continue
        lines = {}
        for row in rows:
            if (row.get('source_form') == 'F1' and row.get('source_version') == version and row.get('role') == 'PRIMARY'
                    and row.get('period_end') == end and row.get('source_code') in FORM1_EQUITY_LINES):
                lines.setdefault(row['source_code'], []).append(row)
        if lines.keys() != set(FORM1_EQUITY_LINES) or any(len(v) != 1 for v in lines.values()):
            continue
        cells = {code: found[0] for code, found in lines.items()}
        if any(r.get('unit') != 'UZS_thousand' or r.get('quality') not in {'valid', 'warn'}
               or r.get('value') is None or numeric(str(r['value'])) is None for r in cells.values()):
            continue
        amount = {code: decimal(numeric(str(r['value']))) for code, r in cells.items()}
        if None in amount.values():
            continue
        components = sum(amount[code] * sign for code, sign in FORM1_EQUITY_COMPONENTS)
        if (amount['400'] <= 0 or abs(amount['400'] - amount['780']) > 1
                or abs(components - (amount['780'] - amount['770'])) > 1
                or abs(components - expected['total_equity']) > 1
                or abs(amount['400'] - expected['total_assets']) > 1
                or abs(amount['770'] - expected['total_liabilities']) > 1
                or abs(amount['480'] - components) <= 1):
            continue
        evidence = [facts[key].get('source_url') for key in ('total_assets', 'total_liabilities', 'total_equity')]
        repaired = {**cells['480'], 'value': str(components), 'quality': 'valid', 'reason': None,
                    'corroborated_by': 'form1_equity_components', 'corroboration_urls': evidence}
        rows = [repaired if r is cells['480'] else r for r in rows]
    return rows


def _equity_side_matches(group, facts, end):
    """A faulty asset subtotal can coexist with a reconciled, independently filed equity side."""
    assets = [r for r in group if r.get('metric_id') == 'total_assets' and r.get('source_form') == 'F1']
    if len(assets) != 1 or assets[0].get('reason') != 'SOURCE_ASSET_SUBTOTAL_MISMATCH':
        return False
    if {i['code'] for i in assets[0].get('reconciliation_issues', [])} != {'SOURCE_ASSET_SUBTOTAL_MISMATCH'}:
        return False
    total = decimal(assets[0].get('value'))
    reported = decimal(facts.get('total_assets', {}).get('value'))
    if total is None or reported is None or abs(total - reported) > 1:
        return False
    passive = _pick(group, 'total_equity_liabilities', 'UZS_thousand', end)['value']
    equity = _pick(group, 'total_equity', 'UZS_thousand', end)['value']
    liabilities = _pick(group, 'total_liabilities', 'UZS_thousand', end)['value']
    return (passive is not None and equity is not None and liabilities is not None
            and abs(total - passive) <= 1 and abs(passive - equity - liabilities) <= 1)


def _openinfo_filing(url):
    from financial_columns.share_disclosures import filing_key
    key = filing_key(url)
    if key:
        return key
    parts = urlsplit(url or '')
    if parts.scheme == 'https' and parts.netloc == 'new-api.openinfo.uz':
        match = re.fullmatch(r'/api/v2/reports/([a-z_]+)/(annual|quarter)/([0-9]+)/?', parts.path)
        if match:
            return match.groups()
    return None


def _reviewed_assets_match_funding(group, facts):
    """An independent asset correction can corroborate the original financing lines."""
    asset_fact = facts.get('total_assets', {})
    source = asset_fact.get('source') or {}
    total = decimal(asset_fact.get('value'))
    reviewed_filing = _openinfo_filing(source.get('url'))
    if (source.get('provider') != 'reviewed_correction' or not reviewed_filing
            or not str(source.get('document_id', '')).startswith('correction:') or total is None):
        return False
    balance_check = 'SOURCE_BALANCE_MISMATCH'
    funding_check = 'SOURCE_PASSIVE_TOTAL_MISMATCH'
    expected = {'total_assets': {balance_check, funding_check}, 'total_equity_liabilities': {funding_check},
                'total_equity': {balance_check}, 'total_liabilities': {balance_check}}
    funding = {}
    urls = set()
    for key, codes in expected.items():
        rows = [r for r in group if r.get('metric_id') == key]
        if len(rows) != 1:
            return False
        row = rows[0]
        issues = row.get('reconciliation_issues') or []
        if (row.get('unit') != 'UZS_thousand' or row.get('source_form') != 'F1' or row.get('quality') != 'blocked'
                or row.get('reason') not in codes or {i['code'] for i in issues} != codes
                or any(i['metric_id'] != 'total_assets' or decimal(i['reconciled_total']) != total for i in issues)):
            return False
        urls.add(row['source_url'])
        if key in ('total_equity', 'total_liabilities'):
            fact = facts.get(key, {})
            if fact.get('source_url') != row['source_url'] or decimal(fact.get('value')) != decimal(row.get('value')):
                return False
            funding[key] = decimal(row['value'])
        if key == 'total_equity_liabilities' and decimal(row['value']) != total:
            return False
    if len(urls) != 1 or None in funding.values() or sum(funding.values()) != total:
        return False
    original = _openinfo_filing(urls.pop())
    return original is not None and original[0] == reviewed_filing[0] and original != reviewed_filing


def _compatible(report, rows, facts, *, income=False):
    """Match a source revision using the statements needed by the indicator."""
    standard = 'NSBU' if report['standard'].lower() == 'nsbu' else 'MSFO'
    end = report['financial_as_of']
    cutoff = (report.get('instrument') or {}).get('valuation_as_of') or date.today().isoformat()
    groups = defaultdict(list)
    for row in rows:
        if (str(row.get('issuer_id')) == str(report['issuer']['id']) and row.get('standard') == standard
                and row.get('scope') == report['scope'] and row.get('period_end') == end
                and row.get('source_url') and row.get('source_version')):
            if row.get('role') == 'COMPARATIVE' and standard != 'MSFO':
                continue
            groups[row['source_version']].append(row)
    accepted = []
    for group in groups.values():
        direct = [r for r in group if r.get('role') != 'COMPARATIVE']
        comparative = not direct
        group = direct or group
        if not income and standard == 'NSBU' and _reviewed_assets_match_funding(group, facts):
            accepted.append(group)
            continue
        # One thousand UZS is the source form's existing rounding tolerance.
        keys = ['total_assets', 'total_equity']
        if not income and standard == 'NSBU' and _equity_side_matches(group, facts, end):
            keys = ['total_liabilities', 'total_equity']
        if not income and any(r.get('corroborated_by') in {'bank_equity_components', 'form1_equity_components'}
                              for r in group):
            # The verified equity was already matched to the filed components.
            keys = ['total_assets', 'total_liabilities']
        if income:
            income_keys = [key for key in ('net_income', 'revenue')
                           if key in facts and any(r.get('metric_id') == key for r in group)]
            if income_keys:
                keys = income_keys
        if comparative:
            # A selected IFRS filing can itself report this period as a comparative.
            # Require the same audited document as each verified statement anchor.
            urls = {facts.get(key, {}).get('source_url') for key in keys}
            if (income and 'net_income' not in keys and 'revenue' not in keys
                    or len(urls) != 1 or None in urls
                    or any(r['source_url'] not in urls
                           or r.get('audit_status') != 'audited'
                           or not end <= str(r.get('published_at') or r.get('received_at') or '')[:10] <= cutoff for r in group)):
                continue
        anchors = [_pick(group, key, 'UZS_thousand', end,
                         end[:4] + '-01-01' if key in {'net_income', 'revenue'} else None) for key in keys]
        expected = [decimal(facts.get(key, {}).get('value')) for key in keys]
        if all(a['value'] is not None and e is not None and abs(a['value'] - e) <= 1 for a, e in zip(anchors, expected)):
            accepted.append(group)
    # Independently plausible revisions must not supply halves of one ratio.
    return accepted[0] if len(accepted) == 1 else []


def _pick(rows, key, unit, end, start=None):
    candidates = [r for r in rows if r.get('metric_id') == key and r.get('unit') == unit
                  and r.get('period_end') == end and (start is None or r.get('period_start') == start)]
    values = {decimal(r.get('value')) for r in candidates}
    good = candidates and all(r.get('quality') in {'valid', 'warn'} for r in candidates)
    value = next(iter(values)) if good and len(values) == 1 else None
    return {'value': value, 'components': candidates}


CARRIED_FIELDS = {'issuer_id', 'ticker', 'isin', 'scope', 'source_url', 'source_standard', 'unit',
                  'ordinary_shares', 'preferred_liquidation', 'class_capital_thousand'}


def _capital_at(rows, issuer_id, day, *, role=None, version=None):
    """Registered capital and own shares held at a date, in thousand UZS, from NSBU Form 1.

    A value is returned only when every matching cell agrees. An empty line is
    not evidence of zero.
    """
    found = {}
    for key in ('share_capital', 'treasury_shares'):
        cells = [r for r in rows if r.get('metric_id') == key and r.get('unit') == 'UZS_thousand'
                 and r.get('standard') == 'NSBU' and str(r.get('issuer_id')) == str(issuer_id)
                 and r.get('period_end') == day and (role is None or r.get('role') == role)
                 and (version is None or r.get('source_version') == version)]
        values = {decimal(r.get('value')) for r in cells}
        if not cells or len(values) != 1 or None in values or any(r.get('quality') not in {'valid', 'warn'} for r in cells):
            return None
        found[key] = (next(iter(values)), cells)
    return found


def _same_capital(a, b):
    """Form 1 states capital in thousand UZS; a difference under one unit is rounding, not an issue."""
    return a is not None and b is not None and abs(a - b) < 1


def _share_actions_between(ticker, after, until):
    return [a for a in corporate_actions.actions_for(ticker) if after < a.ex_date <= until]


def _filed_capital(rows, issuer_id, day):
    """Registered capital (Form 1 line 410, bank line 26) filed for a date, in thousand UZS, when every cell agrees."""
    cells = [r for r in rows if r.get('metric_id') == 'share_capital' and r.get('unit') == 'UZS_thousand'
             and r.get('standard') == 'NSBU' and str(r.get('issuer_id')) == str(issuer_id)
             and r.get('period_end') == day and r.get('role', 'PRIMARY') == 'PRIMARY'
             and r.get('quality') in {'valid', 'warn'}]
    values = {decimal(r.get('value')) for r in cells}
    return next(iter(values)) if len(values) == 1 and None not in values else None


def _quarter_end_before(day):
    """The last quarter end on or before ``day``."""
    for month, last in ((12, 31), (9, 30), (6, 30), (3, 31)):
        if date(day.year, month, last) <= day:
            return date(day.year, month, last)
    return date(day.year - 1, 12, 31)


def _capital_since_trade(report, rows, traded):
    """None when the capital filed for the last quarter before an old trade is
    the capital filed for this report, else why that trade cannot price it.

    A share count is not dated; capital is. DRBK's 31.10.2019 trade was made
    at 100 000 000 thousand UZS of capital (30.09.2019) against 500 000 000 on
    30.09.2026, so its price was for a fifth of today's shares. Up to four
    quarters before the trade are read; no filing on record proves nothing.
    """
    issuer_id, end = report['issuer']['id'], report['financial_as_of']
    skipped = lambda reason, **more: {'reason': reason, 'market_as_of': traded, **more}
    text = lambda value: str(int(value)) if value == int(value) else str(value)
    now = _filed_capital(rows, issuer_id, end)
    if now is None:
        return skipped('CAPITAL_AT_TRADE_UNVERIFIED')
    checkpoint = _quarter_end_before(date.fromisoformat(traded[:10]))
    for _ in range(4):
        day = checkpoint.isoformat()
        try:
            then = _filed_capital(_load({**report, 'financial_as_of': day}), issuer_id, day)
        except Exception:
            logging.getLogger(__name__).warning('Capital at %s unavailable for %s', day, issuer_id, exc_info=True)
            then = None
        if then is not None:
            return None if _same_capital(then, now) else skipped(
                'CAPITAL_CHANGED_SINCE_TRADE', capital_then_as_of=day, capital_then_thousand=text(then),
                capital_now_thousand=text(now))
        checkpoint = _quarter_end_before(checkpoint - timedelta(days=1))
    return skipped('CAPITAL_AT_TRADE_UNVERIFIED')


def carried_basis(report, rows, basis, load_rows=None, *, later=True):
    """Extend a verified share count over dates when the share capital did not change.

    Form 1 states registered capital and own shares held at the start of the
    year and at the reporting date. When they are equal, no own shares are
    held, and no split, consolidation or bonus issue is recorded in between,
    the number of shares outstanding did not change. A verified count from
    another date then holds at the reporting date when its own filing and
    every year-end filing between the two show the same capital and no own
    shares. Over a full constant year that count is the weighted average (TZ:
    EPS, current share count). Capital alone never supplies a count.

    ``later`` admits counts dated after the reporting date. A view of a past
    date passes False, so it uses only what had been published by then.
    """
    issuer = report.get('issuer') or {}
    end = report.get('financial_as_of')
    if (report.get('standard', '').lower() != 'nsbu' or report.get('scope') != 'separate'
            or not end or not issuer.get('id') or not issuer.get('ticker')):
        return basis
    if basis and (basis.get('verification_status') != 'verified' or 'weighted_average_shares' in basis
                  or 'share_intervals' in basis or basis.get('period_end') != end):
        return basis
    year_start, opening = end[:4] + '-01-01', f'{int(end[:4]) - 1}-12-31'
    group = _compatible(report, rows, _facts(report))
    version = group[0]['source_version'] if group else None
    closing = _capital_at(group, issuer['id'], end, role='PRIMARY') if group else None
    if not closing or closing['treasury_shares'][0] != 0 or closing['share_capital'][0] <= 0:
        return basis
    capital = closing['share_capital'][0]
    start = _capital_at(rows, issuer['id'], opening, role='COMPARATIVE', version=version)
    whole_year = (start is not None and _same_capital(start['share_capital'][0], capital) and start['treasury_shares'][0] == 0
                  and not _share_actions_between(issuer['ticker'], opening, end))

    source = basis
    since = end
    evidence = [*closing['share_capital'][1], *closing['treasury_shares'][1]]
    if source is None:
        from financial_columns import share_disclosures
        load = load_rows or _load
        dates = share_disclosures.prior_dates(issuer['id'], issuer['ticker'], '9999-12-31' if later else end, 'separate')
        distance = lambda day: abs((date.fromisoformat(day) - date.fromisoformat(end)).days)
        seen = set()
        for day in sorted(dates - {end}, key=lambda day: (distance(day), day)):
            prior = share_disclosures.read(issuer['id'], issuer['ticker'], day, 'separate')
            # A share count does not depend on the accounting standard of the
            # document that states it; the capital it is tied to is NSBU Form 1.
            if not prior or not prior.get('ordinary_shares'):
                continue
            count = decimal(prior['ordinary_shares'])
            # A different nearer count at unchanged capital means an unrecorded
            # split or consolidation; no farther count may cross it.
            if seen - {count}:
                return basis
            seen.add(count)
            lo, hi = min(day, end), max(day, end)
            filed = prior.get('closing_share_capital_thousand')
            if ((filed is not None and not _same_capital(decimal(filed), capital))
                    or _share_actions_between(issuer['ticker'], lo, hi)
                    or any(lo < str(change.get('date')) <= hi for change in prior.get('capital_changes', []))
                    or day < opening and start is None):
                continue
            # The count's own filing, then every year-end filing between it and
            # this report, must each show the same capital and no own shares.
            checkpoints = [day] + [f'{y}-12-31' for y in range(int(lo[:4]), int(hi[:4]) + 1) if lo < f'{y}-12-31' < hi]
            # Each candidate count stands on its own evidence; one that cannot be
            # tied to capital leaves a farther, fully evidenced count usable.
            found = []
            for checkpoint in checkpoints:
                then = _capital_at(load({**report, 'financial_as_of': checkpoint}), issuer['id'], checkpoint, role='PRIMARY')
                if not then or not _same_capital(then['share_capital'][0], capital) or then['treasury_shares'][0] != 0:
                    break
                found += [*then['share_capital'][1], *then['treasury_shares'][1]]
            else:
                if start is None or _same_capital(start['share_capital'][0], capital) or day > opening:
                    evidence += found
                    source, since = prior, day
                    break

    if source is None or (since == end and not whole_year):
        return basis

    rights_at_end = source.get('ordinary_only_at_end') is True or source.get('ordinary_only') is True
    # A basis for this very date keeps all its reviewed terms; an earlier one
    # lends only its count and class rights, never period-specific amounts.
    carried = ({k: deepcopy(v) for k, v in source.items() if k not in {'source_version', 'verification_status'}}
               if since == end else {k: deepcopy(v) for k, v in source.items() if k in CARRIED_FIELDS})
    lines = dict(source.get('source_lines') or {})
    lines['closing_share_capital_thousand'] = (
        f'Form 1 line 410 shows registered capital of {capital} thousand UZS and no own shares held on {end}'
        + (f', the same as on {since}.' if since != end else '.'))
    carried.update(period_end=end, period_start=end, source_lines=lines,
                   closing_share_capital_thousand=str(capital), ordinary_only_at_end=rights_at_end,
                   derivation={'method': 'constant_share_capital', 'count_date': source['period_end'],
                               'capital_thousand': str(capital), 'year_constant': whole_year,
                               'source_version': source.get('source_version'),
                               'evidence': [{k: c.get(k) for k in ('metric_id', 'value', 'period_end', 'role', 'source_url', 'source_version')}
                                            for c in evidence]})
    if whole_year:
        carried.update(period_start=year_start, weighted_average_shares=str(source['ordinary_shares']))
        lines['weighted_average_shares'] = (
            f'Registered capital stayed at {capital} thousand UZS with no own shares held from {opening} to {end} '
            '(Form 1, start and end of period), and no split, consolidation or bonus issue is recorded. '
            'Shares outstanding were therefore constant, so the weighted average equals the verified count.')
        if rights_at_end and source.get('ordinary_only') is not False:
            carried['ordinary_only'] = True
            lines['ordinary_only'] = ('Only ordinary shares were outstanding on the count date, and unchanged '
                                      'registered capital admits no new share class during the period.')
    return {**carried, 'source_version': f"{source.get('source_version')}:carried:{end}",
            'verification_status': 'verified'}


def _exchange_url(entry):
    source = str(entry.get('source') or '')
    return source if source.startswith('https://') else f"https://www.uzse.uz/isu_infos/{entry['isin']}/detail?locale=ru"


def derived_basis(report, rows):
    """A share count from the exchange, used only when it matches the filed capital.

    config/share_registry.json holds each class's issued count and par as the
    exchange listed them on a stated day. That count describes the reporting
    date only when the report is not later than that day, no split,
    consolidation or bonus issue falls in between, and the count times par
    equals the capital the issuer itself filed for the reporting date: Form 1
    line 410 with no own shares (line 440) for companies, or every class line
    (26a/26b, 311/312) for banks and microfinance. Capital alone never
    supplies a count, and a preferred class's claim on equity is not assumed.
    Only a current view uses it; a past date relies on what was published then.
    """
    issuer = report.get('issuer') or {}
    end = report.get('financial_as_of')
    if (report.get('standard', '').lower() != 'nsbu' or report.get('scope') != 'separate'
            or not end or not issuer.get('id') or not issuer.get('ticker')):
        return None
    from catalogue import market_store
    registry = market_store._share_registry()
    ticker = issuer['ticker'].upper()
    ordinary, preferred = registry.get(ticker), registry.get(ticker + 'P')
    isin = (report.get('instrument') or {}).get('isin')
    if not ordinary or not ordinary.get('isin') or (isin and ordinary['isin'] != isin):
        return None
    classes = [entry for entry in (ordinary, preferred) if entry]
    if preferred and (not preferred.get('isin') or preferred['isin'] == ordinary['isin']
                      or preferred['isin'][:7] != ordinary['isin'][:7]):
        return None
    amounts = []
    for entry in classes:
        shares, par, as_of = decimal(entry.get('shares')), decimal(entry.get('par')), str(entry.get('as_of') or '')
        if (shares is None or par is None or shares <= 0 or par <= 0 or shares != int(shares)
                or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', as_of) or as_of < end
                or _share_actions_between(issuer['ticker'], end, as_of)):
            return None
        amounts.append(shares * par / 1000)
    group = _compatible(report, rows, _facts(report))
    if not group:
        return None
    version = group[0]['source_version']
    lines = {'ordinary_shares': (f"{ordinary['shares']} ordinary shares at par {ordinary['par']} UZS listed by the "
                                 f"exchange on {ordinary['as_of']}; no share action is recorded since {end}.")}
    filed_class = _pick(group, 'ordinary_share_capital', 'UZS_thousand', end)
    basis = {}
    if filed_class['components']:
        filed_preferred = _pick(group, 'preferred_share_capital', 'UZS_thousand', end)
        filed_total = _pick(group, 'share_capital', 'UZS_thousand', end)
        expected_preferred = amounts[1] if preferred else 0
        if (not _same_capital(filed_class['value'], amounts[0])
                or (filed_preferred['components'] or preferred)
                and not _same_capital(filed_preferred['value'], expected_preferred)
                or filed_total['components'] and not _same_capital(filed_total['value'], sum(amounts))):
            return None
        basis['class_capital_thousand'] = {'ordinary_share_capital': str(filed_class['value'])}
        if filed_preferred['components']:
            basis['class_capital_thousand']['preferred_share_capital'] = str(filed_preferred['value'])
        lines['class_capital_thousand'] = (f'The balance sheet at {end} shows each class at its listed count times par.')
        whole_year = False
    else:
        closing = _capital_at(group, issuer['id'], end, role='PRIMARY')
        if not closing or closing['treasury_shares'][0] != 0 or not _same_capital(closing['share_capital'][0], sum(amounts)):
            return None
        capital = closing['share_capital'][0]
        basis['closing_share_capital_thousand'] = str(capital)
        lines['closing_share_capital_thousand'] = (
            f'Form 1 line 410 shows registered capital of {capital} thousand UZS and no own shares held on {end}, '
            'equal to the listed shares times par.')
        opening = f'{int(end[:4]) - 1}-12-31'
        start = _capital_at(rows, issuer['id'], opening, role='COMPARATIVE', version=version)
        whole_year = (start is not None and _same_capital(start['share_capital'][0], capital)
                      and start['treasury_shares'][0] == 0 and not _share_actions_between(issuer['ticker'], opening, end))
    basis.update(issuer_id=str(issuer['id']), ticker=issuer['ticker'], isin=ordinary['isin'], scope='separate',
                 source_url=_exchange_url(ordinary), source_standard='NSBU', unit='shares',
                 period_start=end, period_end=end, ordinary_shares=str(ordinary['shares']),
                 ordinary_only_at_end=not preferred, source_lines=lines,
                 derivation={'method': 'exchange_count_matches_filed_capital', 'count_as_of': ordinary['as_of'],
                             'classes': [{k: e.get(k) for k in ('isin', 'shares', 'par', 'as_of')} | {'source_url': _exchange_url(e)}
                                         for e in classes],
                             'filing_version': version, 'year_constant': whole_year},
                 source_version=f'{version}:exchange:{end}', verification_status='verified')
    if whole_year:
        basis.update(period_start=end[:4] + '-01-01', weighted_average_shares=str(ordinary['shares']))
        lines['weighted_average_shares'] = (
            f'Registered capital stayed the same with no own shares held from {opening} to {end}, and no split, '
            'consolidation or bonus issue is recorded, so the weighted average equals the listed count.')
        if not preferred:
            basis['ordinary_only'] = True
    return basis


# An exchange count is used for a marked estimate when the capital it implies
# is within this share of the capital the issuer filed for the reporting date.
ESTIMATE_CAPITAL_TOLERANCE = decimal('0.05')


def _exchange_class(registry, listings, ticker):
    """One share class as the exchange lists it: the reviewed registry first, then the listing cache."""
    entry = registry.get(ticker)
    if entry and entry.get('isin'):
        return {'shares': decimal(entry.get('shares')), 'par': decimal(entry.get('par')),
                'as_of': str(entry.get('as_of') or '')[:10], 'isin': entry['isin'],
                'source': 'exchange_registry', 'source_url': _exchange_url(entry)}
    listing = listings.get(ticker)
    if listing and listing.get('isin'):
        return {'shares': decimal(listing.get('shares_outstanding')), 'par': decimal(listing.get('nominal')),
                'as_of': str(listing.get('updated_at') or '')[:10], 'isin': listing['isin'],
                'source': 'exchange_listing', 'source_url': _exchange_url(listing)}
    return None


# Own shares held back (Form 1 line 440, at cost) up to this share of the
# registered capital leave the listed count usable for an estimate.
ESTIMATE_TREASURY_LIMIT = decimal('0.01')


FORM1_EQUITY_METRICS = (('share_capital', 1), ('share_premium', 1), ('reserve_capital', 1), ('treasury_shares', -1),
                        ('retained_earnings', 1), ('target_receipts', 1), ('future_expense_reserves', 1))


def _blank_treasury_is_zero(group, end, facts):
    """A blank line 440 is read as zero only where the form's own sum proves it.

    An empty line is not evidence of zero by itself. Here it is: every
    section-I line is filed or blank, line 410 is filed, and the filed lines
    alone add up to line 480, which is the verified equity (BECM 30.06.2026:
    684 828 + 164 726 013,7 + 394 771 629,7 = 560 182 471,4 with lines 420,
    440, 460 and 470 blank).
    """
    total = decimal(0)
    for key, sign in FORM1_EQUITY_METRICS:
        cells = [r for r in group if r.get('metric_id') == key and r.get('unit') == 'UZS_thousand'
                 and r.get('period_end') == end]
        if len(cells) > 1:
            return False
        cell = cells[0] if cells else None
        if cell is None or (cell.get('quality') == 'missing' and cell.get('value') is None):
            # Line 410 must be filed and line 440 must be the blank in question.
            if key == 'share_capital' or (key == 'treasury_shares' and cell is None):
                return False
            continue
        value = decimal(cell.get('value'))
        if cell.get('quality') not in {'valid', 'warn'} or value is None:
            return False
        total += value * sign
    equity = _pick(group, 'total_equity', 'UZS_thousand', end)['value']
    verified = decimal(facts.get('total_equity', {}).get('value'))
    return (equity is not None and verified is not None
            and abs(equity - total) <= 1 and abs(equity - verified) <= 1)


def _class_problem(entry, ticker, end):
    """Why a listed share class cannot describe the reporting date, or None."""
    if (entry['shares'] is None or entry['par'] is None or entry['shares'] <= 0 or entry['par'] <= 0
            or entry['shares'] != int(entry['shares']) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', entry['as_of'])):
        return 'COUNT_INCOMPLETE'
    if entry['as_of'] < end:
        return 'COUNT_BEFORE_REPORT'
    if _share_actions_between(ticker, end, entry['as_of']):
        return 'SHARE_ACTION_AFTER_REPORT'
    return None


def estimated_basis(report, rows, reasons=None):
    """An exchange share count close to, but not proven by, the filed capital.

    Used only for values marked as estimates, never for confirmed indicators.
    The count must be dated on or after the reporting date with no split,
    consolidation or bonus issue in between, and count × par (plus any
    preferred class) must be within ESTIMATE_CAPITAL_TOLERANCE of the filed
    share capital: the class line for banks, Form 1 line 410 for companies,
    whose own shares held back (line 440) may not exceed
    ESTIMATE_TREASURY_LIMIT of it. Preferred shares are valued at par; a bank's
    filed preferred line makes a listed preferred count unnecessary.

    When no basis is found, one reason code is appended to ``reasons``.
    """
    def missing(code):
        if reasons is not None:
            reasons.append(code)
        return None

    issuer = report.get('issuer') or {}
    end = report.get('financial_as_of')
    instrument = report.get('instrument') or {}
    if (report.get('standard', '').lower() != 'nsbu' or report.get('scope') != 'separate'
            or not end or not issuer.get('id') or not issuer.get('ticker')
            or instrument.get('instrument_type') not in (None, 'ordinary_share')):
        return None
    from catalogue import market_store
    registry = market_store._share_registry()
    try:
        listings = market_store.get_all_listings()
    except Exception:
        listings = {}
    ticker = issuer['ticker'].upper()
    ordinary, preferred = (_exchange_class(registry, listings, t) for t in (ticker, ticker + 'P'))
    if not ordinary or (instrument.get('isin') and ordinary['isin'] != instrument['isin']):
        return missing('NO_EXCHANGE_COUNT')
    if preferred and (preferred['isin'] == ordinary['isin'] or preferred['isin'][:7] != ordinary['isin'][:7]):
        preferred = None
    if problem := _class_problem(ordinary, issuer['ticker'], end):
        return missing(problem)
    group = _compatible(report, rows, _facts(report))
    if not group:
        return missing('FILING_NOT_MATCHED')
    at_par = lambda entry: entry['shares'] * entry['par'] / 1000
    treasury_value = decimal(0)
    filed_class = _pick(group, 'ordinary_share_capital', 'UZS_thousand', end)
    filed_preferred = _pick(group, 'preferred_share_capital', 'UZS_thousand', end)
    # The preferred listing is needed only when no filed line values the class.
    needs_preferred = preferred and not (filed_class['components'] and filed_preferred['components'])
    if needs_preferred and (problem := _class_problem(preferred, issuer['ticker'], end)):
        return missing(problem)
    if filed_class['components']:
        if filed_preferred['components'] and (filed_preferred['value'] is None or filed_preferred['value'] < 0):
            return missing('NO_FILED_CAPITAL')
        filed, expected = filed_class['value'], at_par(ordinary)
        claim = (filed_preferred['value'] if filed_preferred['components']
                 else at_par(preferred) if preferred else decimal(0))
    else:
        capital, treasury = (_pick(group, key, 'UZS_thousand', end) for key in ('share_capital', 'treasury_shares'))
        claim = at_par(preferred) if preferred else decimal(0)
        filed, expected = capital['value'], at_par(ordinary) + claim
        if treasury['components']:
            treasury_value = treasury['value']
            if treasury_value is None and _blank_treasury_is_zero(group, end, _facts(report)):
                treasury_value = decimal(0)
            if (treasury_value is None or treasury_value < 0
                    or filed is not None and filed > 0 and treasury_value / filed > ESTIMATE_TREASURY_LIMIT):
                return missing('OWN_SHARES')
    if filed is None or filed <= 0:
        return missing('NO_FILED_CAPITAL')
    gap = abs(expected - filed) / filed
    if gap > ESTIMATE_CAPITAL_TOLERANCE:
        return missing('CAPITAL_GAP')
    return {'ordinary_shares': ordinary['shares'], 'preferred_claim_thousand': claim, 'has_preferred': claim > 0,
            'count_as_of': ordinary['as_of'], 'count_source': ordinary['source'], 'gap_pct': gap * 100,
            'filed_capital_thousand': filed, 'treasury_thousand': treasury_value, 'source_url': ordinary['source_url']}


def _filed_preferred(report, rows):
    """The preferred capital line a bank files, at par, when present."""
    group = _compatible(report, rows, _facts(report))
    line = _pick(group, 'preferred_share_capital', 'UZS_thousand', report['financial_as_of']) if group else None
    if line and line['components'] and line['value'] is not None and line['value'] >= 0:
        return line['value']
    return None


def _grouped(value):
    return f'{int(value):,}'.replace(',', ' ')


def _estimate_notes(*, count, estimate, claim=None, flow=False, preferred=False, months=None, treasury=None,
                    traded=None, balance=None):
    """Say what an estimate rests on. ``count=None``: a confirmed per-share
    value, so only the price (``traded``, a trade before the report) is new.
    ``balance``: the trade is no current quote for this balance sheet (more
    than a year before it, or after it but stale), so both dates are named."""
    if count is None:
        parts = [[], [], []]
    elif estimate:
        day = '.'.join(reversed(estimate['count_as_of'].split('-')))
        gap = estimate['gap_pct']
        same = gap < decimal('0.05')
        shown = f'{gap:.1f}'
        ru = (f'{_grouped(count)} обычных акций по данным биржи на {day}; '
              + ('совпадает с уставным капиталом в балансе' if same else f'уставный капитал в балансе расходится на {shown.replace(".", ",")} %'))
        uz = (f'birja ma’lumotiga ko‘ra {day} holatiga {_grouped(count)} ta oddiy aksiya; '
              + ('balansdagi ustav kapitali bilan mos' if same else f'balansdagi ustav kapitalidan {shown.replace(".", ",")} % farq qiladi'))
        en = (f'{_grouped(count)} ordinary shares per the exchange on {day}; '
              + ('matches the share capital in the balance sheet' if same else f'differs from the balance-sheet share capital by {shown}%'))
    else:
        ru = f'{_grouped(count)} обычных акций на конец периода'
        uz = f'davr oxiridagi {_grouped(count)} ta oddiy aksiya'
        en = f'{_grouped(count)} ordinary shares at the period end'
    if count is not None:
        parts = [[ru], [uz], [en]]
    if count is not None and claim:
        parts[0].append(f'привилегированные акции вычтены по номиналу ({_grouped(claim)} тыс. сум)')
        parts[1].append(f'imtiyozli aksiyalar nominal qiymatida chegirildi ({_grouped(claim)} ming so‘m)')
        parts[2].append(f'preferred shares deducted at par ({_grouped(claim)} thousand UZS)')
    if count is not None and treasury:
        parts[0].append(f'выкупленные собственные акции (строка 440: {_grouped(treasury)} тыс. сум) '
                        'не вычтены из числа акций, влияние менее 1 %')
        parts[1].append(f'sotib olingan o‘z aksiyalari (440-satr: {_grouped(treasury)} ming so‘m) '
                        'aksiyalar sonidan chegirilmagan, ta’siri 1 % dan kam')
        parts[2].append(f'own shares bought back (line 440: {_grouped(treasury)} thousand UZS) '
                        'are not deducted from the count; effect under 1%')
    if flow:
        parts[0].append('по числу акций на конец периода, не среднее за период')
        parts[1].append('davr oxiridagi aksiyalar soni bo‘yicha, davr o‘rtachasi emas')
        parts[2].append('uses the period-end share count, not the period average')
        if preferred:
            parts[0].append('дивиденды по привилегированным акциям не вычтены')
            parts[1].append('imtiyozli aksiyalar dividendi chegirilmagan')
            parts[2].append('preferred dividends not deducted')
    if months:
        parts[0].append(f'годовой темп × 12/{months}')
        parts[1].append(f'yillik sur’at × 12/{months}')
        parts[2].append(f'annual pace × 12/{months}')
    if traded and balance:
        day, as_of = ('.'.join(reversed(value[:10].split('-'))) for value in (traded, balance))
        parts[0].append(f'цена последней сделки {day}, баланс на {as_of}')
        parts[1].append(f'oxirgi bitim narxi {day}, balans {as_of} holatiga')
        parts[2].append(f'price of the last trade on {day}, balance sheet as of {as_of}')
    elif traded:
        day = '.'.join(reversed(traded[:10].split('-')))
        parts[0].append(f'цена последней сделки {day}, до отчётной даты')
        parts[1].append(f'oxirgi bitim narxi {day}, hisobot sanasidan oldin')
        parts[2].append(f'price of the last trade on {day}, before the reporting date')
    return {f'note_{lang}': prefix + '; '.join(items) + '.'
            for lang, prefix, items in zip(('ru', 'uz', 'en'), ('Оценка: ', 'Taxminiy: ', 'Estimate: '), parts)}


def _open_for_estimate(row, end):
    # Another filing's EPS (e.g. IFRS) is shown beside an estimate, not instead
    # of it. So is a value confirmed for an earlier date (KVTS 2026Q3 had only
    # 30.06; PLST's newest confirmed EPS is for 2015): it describes another
    # period. One confirmed for this reporting date is the answer itself.
    older = row.get('last_verified') if row is not None else None
    return (row is not None and row.get('value') is None
            and (not older or str(older.get('period_end') or end) < end)
            and row.get('calculation_status') not in {'conflict', 'not_applicable'}
            and row.get('reason_code') != 'ORDINARY_SHARES_ONLY')


# A trade before the reporting date values the shares only as a marked
# estimate (OCBK 2026Q3: 03.06.2026). One more than a year before it does so
# only while the filed capital is what it was at that trade
# (``_capital_since_trade``): ORFI's 27.07.2021 and DRBK's 31.10.2019 trades
# value nothing, as both banks have issued shares since.
PRIOR_TRADE_DAYS = 365
# Nor does a token trade: UZAS's only deal on 11.09.2026 was 1 share for
# 178 000 UZS, which priced the company at P/BV ≈ 42,9 and P/E ≈ 1 204.
# A day counts from 100 000 UZS and 10 shares: OCBK (10 shares, 470 000 UZS),
# TKDM (70, 205 100) and OTNGK (59, 354 000) do; UZAS (1–3 shares) and SANE
# (1 share, 21 043) do not.
MIN_PRIOR_TRADE_TURNOVER_UZS = 100_000
MIN_PRIOR_TRADE_SHARES = 10


def _negligible_trade(isin, quoted):
    """The recorded size of that trade day when it is too small to value the shares, else None."""
    if not isin or not quoted:
        return None
    try:
        from catalogue import market_store
        day = market_store.trade_day(isin, quoted[:10])
    except Exception:
        logging.getLogger(__name__).warning('Trade size unavailable for %s %s', isin, quoted, exc_info=True)
        return None
    if not day:
        return None
    turnover, quantity = decimal(day.get('turnover')), decimal(day.get('quantity'))
    if ((turnover is not None and turnover < MIN_PRIOR_TRADE_TURNOVER_UZS)
            or (quantity is not None and quantity < MIN_PRIOR_TRADE_SHARES)):
        return {'turnover': str(turnover) if turnover is not None else None,
                'quantity': str(quantity) if quantity is not None else None}
    return None


def _fill_estimates(report, rows, metrics):
    """Attach marked estimates beside empty per-share indicators.

    The confirmed ``value`` is never changed. An ``estimate`` holds a value
    computed from the period-end share count (confirmed when available, else an
    exchange count close to the filed capital), with preferred shares at par
    and, for EPS, no preferred dividend deducted. Screeners and history read
    only confirmed values.
    """
    instrument = report.get('instrument') or {}
    if (report.get('standard', '').lower() != 'nsbu' or report.get('scope') != 'separate'
            or instrument.get('instrument_type') not in (None, 'ordinary_share')):
        return
    by_code = {row['metric_code']: row for row in metrics}
    book, market, eps, pace = (by_code.get(code) for code in
                               ('book_value_per_share', 'price_to_book', 'eps_basic', 'pe_annualized'))
    end = report['financial_as_of']
    open_row = lambda row: _open_for_estimate(row, end)
    if not any(open_row(row) for row in (book, market, eps, pace)):
        return
    confirmed = (decimal(book.get('denominator_value')) if book and 'ordinary_shares' not in book.get('missing_inputs', [])
                 else None)
    reasons = []
    exchange = estimated_basis(report, rows, reasons)
    if confirmed is not None and confirmed > 0:
        count, source = confirmed, book.get('share_disclosure_url')
        exchange_note = None
        if exchange:
            claim, has_preferred = exchange['preferred_claim_thousand'], exchange['has_preferred']
        else:
            claim = _filed_preferred(report, rows)
            has_preferred = claim is None or claim > 0
    elif exchange:
        count, source, exchange_note = exchange['ordinary_shares'], exchange['source_url'], exchange
        claim, has_preferred = exchange['preferred_claim_thousand'], exchange['has_preferred']
    else:
        # Recorded for review only; the page does not show it.
        for row in (book, eps):
            if open_row(row):
                row['estimate_unavailable'] = reasons[0] if reasons else 'NO_EXCHANGE_COUNT'
        return
    treasury = exchange_note.get('treasury_thousand') if exchange_note else None
    facts = _facts(report)
    basis = {'ordinary_shares': str(count), 'count_as_of': exchange_note['count_as_of'] if exchange_note else end,
             'count_source': exchange_note['count_source'] if exchange_note else 'confirmed',
             'gap_pct': float(exchange_note['gap_pct']) if exchange_note else None, 'has_preferred': has_preferred,
             'preferred_claim_thousand': str(claim) if claim is not None else None}

    def attach(row, value, notes, **extra):
        row['estimate'] = {'value': number(value), 'raw_result': str(value), **notes, 'basis': basis, 'source_url': source,
                           **extra}

    price, quoted = decimal(instrument.get('last_price')), instrument.get('market_as_of')
    price_ok = lambda row: (price is not None and price > 0 and quoted and quoted >= end
                            and 'usable_quote' not in row.get('missing_inputs', [])
                            and not _share_actions_between(report['issuer']['ticker'], end, quoted))
    prior = (market or {}).get('prior_trade')
    balance = end if prior and prior.get('stale') else None

    def quote_for(row):
        """The price an estimate may use, and the trade date when it predates the report."""
        if price_ok(row):
            return price, None
        if prior and 'usable_quote' in row.get('missing_inputs', []):
            return decimal(prior['price']), prior['market_as_of']
        return None, None

    equity = decimal(facts.get('total_equity', {}).get('value'))
    book_estimate = None
    if equity is not None and claim is not None:
        book_estimate = ratio((equity - claim) * 1000, count)
    if book_estimate is not None and open_row(book):
        attach(book, book_estimate, _estimate_notes(count=count, estimate=exchange_note, treasury=treasury, claim=claim))
    market_price, traded = quote_for(market) if market else (None, None)
    if (book_estimate is not None and book_estimate > 0 and open_row(market)
            and market.get('reason_code') != 'CAPITAL_CHANGED' and market_price is not None):
        attach(market, ratio(market_price, book_estimate),
               _estimate_notes(count=count, estimate=exchange_note, treasury=treasury, claim=claim, traded=traded, balance=traded and balance),
               **({'market_as_of': traded} if traded else {}))
    # A confirmed book value already excludes the preferred claim, so it needs
    # no preferred line: the price is the only estimated input (MIQE, SANE,
    # UZHM, OTNGK, UZAS 2026Q3, last traded before 30.09).
    confirmed_book = decimal(market.get('denominator_value')) if market and book and book.get('value') is not None else None
    if (market is not None and 'estimate' not in market and confirmed_book is not None and confirmed_book > 0
            and open_row(market) and market.get('reason_code') not in {'CAPITAL_CHANGED', 'NON_POSITIVE_EQUITY'}
            and market_price is not None):
        attach(market, ratio(market_price, confirmed_book), _estimate_notes(count=None, estimate=None, traded=traded, balance=traded and balance),
               **({'market_as_of': traded} if traded else {}))

    closing = by_code.get('eps_closing_estimate')
    profit = decimal(facts.get('net_income', {}).get('value'))
    per_share = decimal(closing['raw_result']) if closing and closing.get('value') is not None else None
    eps_notes = _estimate_notes(count=count, estimate=exchange_note, treasury=treasury, flow=True, preferred=has_preferred)
    if (per_share is None and profit is not None and open_row(eps)
            and 'reported_eps_conflict' not in eps.get('missing_inputs', [])):
        per_share = ratio(profit * 1000, count)
        if per_share is not None:
            attach(eps, per_share, eps_notes)
    confirmed_eps = per_share is None and eps is not None and eps.get('value') is not None
    if confirmed_eps:
        per_share = decimal(eps['raw_result'])
    months = (pace or {}).get('annualization_factor') or ''
    months = int(months.split('/')[1]) if re.fullmatch(r'12/\d+', months) else None
    pace_price, traded = quote_for(pace) if pace else (None, None)
    if (per_share is not None and per_share > 0 and months and open_row(pace) and pace_price is not None
            and (not confirmed_eps or traded)):
        attach(pace, ratio(pace_price, per_share * 12 / months),
               _estimate_notes(count=None if confirmed_eps else count, estimate=exchange_note, treasury=treasury,
                               flow=not confirmed_eps, preferred=has_preferred, months=months, traded=traded, balance=traded and balance),
               **({'market_as_of': traded} if traded else {}))


def _other_payables_note(rows, liabilities):
    """Say when most of the liabilities are other payables (Form 1 line 760).

    An exchange holds its participants' money there, so its D/E is not
    borrowing and must not be judged against producers.
    """
    line = _pick([{**r, 'metric_id': 'F1/760'} for r in rows
                  if r.get('source_form') == 'F1' and r.get('source_code') == '760'],
                 'F1/760', 'UZS_thousand', rows[0]['period_end'])['value'] if rows else None
    share = ratio(line, liabilities, True)
    if share is None or not OTHER_PAYABLES_SHARE < share <= 100:
        return {}
    pct = int(share)
    return {'flags': ['OTHER_PAYABLES_DOMINATE'],
            'note_ru': f'{pct} % обязательств — не кредиты, а прочие долги (стр. 760).',
            'note_uz': f'Majburiyatlarning {pct} % i kredit emas, boshqa qarzlar (760-satr).',
            'note_en': f'{pct}% of liabilities are other payables (line 760), not loans.'}


def calculate(report, rows, share_basis=None):
    facts = _facts(report)
    end, start = report['financial_as_of'], report['financial_as_of'][:4] + '-01-01'
    balance_rows = _compatible(report, rows, facts)
    income_rows = _compatible(report, rows, facts, income=True)
    # A failed income check must not discard independently verified balance
    # sheet inputs. EPS still requires the matching income revision as well.
    pick = lambda key, unit='UZS_thousand', flow=False: _pick(
        income_rows if flow else balance_rows, key, unit, end, start if flow else None)
    fact = lambda key: {'value': decimal(facts.get(key, {}).get('value')), 'components': [facts[key]] if key in facts else []}
    basis = share_basis or {}
    basis_ok = (basis.get('verification_status') == 'verified'
                and str(basis.get('issuer_id')) == str(report['issuer']['id'])
                and basis.get('ticker') == report['issuer']['ticker']
                and basis.get('scope') == report['scope'] and basis.get('period_end') == end)
    capital_evidence = []
    if basis_ok and 'closing_share_capital_thousand' in basis:
        capital, treasury = pick('share_capital'), pick('treasury_shares')
        basis_ok = (report['standard'].lower() == 'nsbu'
                    and capital['value'] == decimal(basis['closing_share_capital_thousand'])
                    and treasury['value'] == 0)
        capital_evidence = capital['components'] + treasury['components']
    if basis_ok and basis.get('class_capital_thousand'):
        basis_ok = report['standard'].upper() == basis.get('source_standard')
        for code, filed_amount in basis['class_capital_thousand'].items():
            capital = pick(code)
            basis_ok = basis_ok and capital['value'] == decimal(filed_amount)
            capital_evidence.extend(capital['components'])
    ordinary_only = basis_ok and basis.get('ordinary_only') is True
    ordinary_at_close = basis_ok and basis.get('ordinary_only_at_end') is True

    def disclosed_count(part, key, *, flow=False):
        # A conflicting/blocked source cell is not a missing source cell.
        if part['components'] or not basis_ok or (flow and basis.get('period_start') != start):
            return part
        value = decimal(basis.get(key))
        if value is None or value <= 0:
            return part
        return {'value': value, 'components': [{**basis, 'metric_id': key, 'value': str(value)}, *capital_evidence]}

    def ordinary_fact(part, key, *, flow=False):
        ordinary_context = ordinary_only and basis.get('period_start') == start if flow else ordinary_only or ordinary_at_close
        if part['components']:
            return part
        group = fact(key)
        parent = group
        if report['scope'] == 'consolidated':
            parent = pick('profit_owners' if flow else 'equity_owners', flow=flow)
            minority = pick('profit_nci' if flow else 'nci', flow=flow)
            if minority['components']:
                derived = group['value'] - minority['value'] if None not in (group['value'], minority['value']) else None
                if parent['components'] and (parent['value'] is None or derived is None or abs(parent['value'] - derived) > 1):
                    derived = None
                    parent = {**parent, 'components': [{**c, 'attribution_conflict': True} for c in parent['components']]}
                parent = {'value': derived, 'components': parent['components'] + group['components'] + minority['components']}
        elif report['scope'] != 'separate':
            return part
        claim = pick('preferred_profit_allocation' if flow else 'preferred_equity_claim', flow=flow)
        reviewed = None
        compatible_basis = basis_ok and report['standard'].upper() == basis.get('source_standard')
        if compatible_basis and not flow and (terms := basis.get('preferred_liquidation')):
            reviewed = decimal(terms['outstanding_shares']) * decimal(terms['uzs_per_share']) / 1000
        if compatible_basis and flow and basis['period_start'] == start and (allocation := basis.get('preferred_profit_allocation')):
            if parent['value'] == decimal(allocation['net_profit_thousand']):
                reviewed = decimal(allocation['preferred_thousand'])
        if reviewed is not None:
            key = 'preferred_profit_allocation' if flow else 'preferred_equity_claim'
            right = {**basis, 'metric_id': key, 'value': str(reviewed), 'unit': 'UZS_thousand'}
            if claim['components'] and claim['value'] != reviewed:
                right['attribution_conflict'] = True
                reviewed = None
            claim = {'value': reviewed, 'components': [*claim['components'], right, *capital_evidence]}
        if claim['components']:
            amount = claim['value']
            consistent = amount is not None and amount >= 0 and (not ordinary_context or amount == 0)
            return {'value': parent['value'] - amount if consistent and parent['value'] is not None else None,
                    'components': parent['components'] + claim['components']}
        if not ordinary_context:
            return part
        return {'value': parent['value'], 'components': parent['components'] +
                [{**basis, 'metric_id': 'ordinary_only' if ordinary_only else 'ordinary_only_at_end'}]}
    result = []

    def emit(code, value, formula, parts, unit='ratio', reason='INPUTS_MISSING', **extra):
        result.append({
            'metric': code, 'metric_code': code, 'method_id': f'{VERSION}:{code}',
            **dict(zip(('name_ru', 'name_uz', 'name_en'), NAMES[code])),
            **dict(zip(('meaning_ru', 'meaning_uz', 'meaning_en'), MEANINGS[code])),
            'value': number(value), 'raw_result': str(value) if value is not None else None,
            'unit': unit, 'formula': formula, 'period': report['period'], 'period_end': end,
            'accounting_standard': report['standard'].upper(), 'scope': report['scope'],
            'publication_date': (report.get('sources') or [{}])[0].get('publication_date'),
            'period_basis': report.get('period_basis'), 'isin': (report.get('instrument') or {}).get('isin'),
            'origin': 'calculated', 'verification_status': 'verified' if value is not None else 'unavailable',
            'calculation_status': ('verified' if value is not None else 'conflict' if any(
                c.get('quality') == 'blocked' or c.get('attribution_conflict') for p in parts for c in p['components'])
                else 'missing_or_invalid_components'),
            'reason_code': None if value is not None else reason,
            'numerator_value': number(parts[0]['value']) if parts else None,
            'denominator_value': number(parts[1]['value']) if len(parts) > 1 else None,
            'components': [deepcopy(c) for p in parts for c in p['components']],
            **extra,
        })

    operating, revenue, equity = fact('operating_income'), fact('revenue'), fact('total_equity')
    emit('operating_margin', ratio(operating['value'], revenue['value'], True),
         'operating_income / revenue × 100', [operating, revenue], 'percent')
    emit('book_value', equity['value'], 'total_equity = total_assets − total_liabilities', [equity], 'UZS_thousand')
    liabilities = fact('total_liabilities')
    if not liabilities['components']:
        liabilities = pick('total_liabilities')
    if liabilities['value'] is not None and liabilities['value'] < 0:
        liabilities['value'] = None
    emit('liabilities_to_equity', ratio(liabilities['value'], equity['value']), 'total_liabilities / total_equity',
         [liabilities, equity], reason='LIABILITIES_INPUTS_MISSING', **_other_payables_note(balance_rows, liabilities['value']))
    fields = (['bank_borrowings_long', 'other_borrowings_long', 'bank_borrowings_short',
               'other_borrowings_short', 'current_portion_long_term_debt'] if report['standard'].lower() == 'nsbu'
              else ['borrowings_short', 'borrowings_long', 'lease_liabilities'])
    debt_parts = [pick(k) for k in fields]
    debt = {'value': total(*(p['value'] for p in debt_parts)), 'components': [c for p in debt_parts for c in p['components']]}
    if any(p['value'] is not None and p['value'] < 0 for p in debt_parts):
        debt['value'] = None
    emit('interest_debt_to_equity', ratio(debt['value'], equity['value']),
         f"({' + '.join(fields)}) / total_equity", [debt, equity], reason='DEBT_INPUTS_MISSING')

    if report['standard'].lower() == 'nsbu' and enterprise(report):
        validated = [{**r, 'quality': 'blocked', 'reason': 'CODE_LABEL_MISMATCH'} if not nsbu_lines.ebit_line(r) else r
                     for r in income_rows if r.get('metric_id') in nsbu_lines.EBIT_LINES]
        operating, finance, pretax, interest = (_pick(validated, field, 'UZS_thousand', end, start) for field in
                                                ('operating_income', 'finance_cost', 'profit_before_tax',
                                                 'interest_expense'))
        charge = interest['value']
        # The NSBU signed income/expense pair records an expense as negative.
        control = nsbu_lines.ebit_control(pretax['value'], charge)
        deviation, flags = nsbu_lines.ebit_check(operating['value'], control)
        emit('ebit', nsbu_lines.ebit(operating['value']), 'F2/100', [operating], 'UZS_thousand',
             reason='EBIT_INPUTS_MISSING', period_start=start, numerator_value=None, denominator_value=None,
             control_value=number(control), control_formula='F2/240 + interest expense (F2/180)',
             control_deviation=float(deviation) if deviation is not None else None, flags=flags,
             control_addends=[number(pretax['value']), number(-charge) if charge is not None and charge <= 0 else None],
             control_components=[deepcopy(c) for p in (pretax, interest) for c in p['components']])
        emit('fx_and_other_finance_cost', nsbu_lines.other_finance_cost(finance['value'], charge),
             '−(F2/170 − F2/180)', [finance, interest], 'UZS_thousand',
             reason='FX_OTHER_FINANCE_COST_INPUTS_MISSING', period_start=start,
             numerator_value=None, denominator_value=None)

    common = ordinary_fact(pick('common_equity'), 'total_equity')
    shares = disclosed_count(pick('ordinary_shares', 'shares'), 'ordinary_shares')
    bvps = ratio(common['value'] * 1000 if common['value'] is not None else None, shares['value'])
    instrument = report.get('instrument') or {}
    ordinary_issue = instrument.get('instrument_type') in (None, 'ordinary_share')
    caveat = basis.get('count_caveat') if basis_ok and shares['value'] is not None else None
    caveat_note = lambda value: ({f'note_{lang}': caveat[lang] for lang in ('ru', 'uz', 'en')}
                                 if caveat and value is not None else {})
    emit('book_value_per_share', bvps if ordinary_issue else None, 'common_equity × 1000 / ordinary_shares',
         [common, shares], 'UZS_per_share', **caveat_note(bvps if ordinary_issue else None), missing_inputs=(
             (['common_equity'] if common['value'] is None else []) +
             (['ordinary_shares'] if shares['value'] is None or shares['value'] <= 0 else [])), share_disclosure_url=next(
             (c['source_url'] for c in shares['components'] if c.get('source_url')), None))
    price, quoted = decimal(instrument.get('last_price')), instrument.get('market_as_of')
    market_bvps = bvps
    actions = []
    if quoted and bvps is not None:
        for action in corporate_actions.actions_for(report['issuer']['ticker']):
            if end < action.ex_date <= quoted:
                market_bvps /= decimal(action.ratio)
                actions.append({'source_url': action.source, 'metric_id': action.kind,
                                'effective_date': action.ex_date, 'value': str(action.ratio)})
    valuation_date = instrument.get('valuation_as_of')
    age = (instrument.get('freshness') or {}).get('days_since_trade')
    if not valuation_date and quoted and isinstance(age, int):
        valuation_date = (date.fromisoformat(quoted[:10]) + timedelta(days=age)).isoformat()
    published = max((str(s.get('publication_date') or '')[:10] for s in report.get('sources', [])), default='')
    changed = any(end < action['date'] <= quoted for action in (basis.get('capital_changes', []) if basis_ok and quoted else []))
    same_security = (instrument.get('instrument_type') == 'ordinary_share'
                     and (not valuation_date or not published or published <= valuation_date)
                     and (instrument.get('currency') or 'UZS') == 'UZS'
                     and (not instrument.get('issuer_id') or str(instrument['issuer_id']) == str(report['issuer']['id']))
                     and (not instrument.get('ticker') or instrument['ticker'] == report['issuer']['ticker'])
                     and (not instrument.get('quote_isin') or instrument['quote_isin'] == instrument.get('isin'))
                     and (not basis_ok or not basis.get('isin') or basis['isin'] == instrument.get('isin'))
                     and price is not None and price > 0)
    usable = (same_security and not changed and (not valuation_date or not quoted or quoted <= valuation_date)
              and quoted and quoted >= end
              and (instrument.get('freshness') or {}).get('status') in {'fresh', 'aging', 'stale'})
    # The last trade before the reporting date, within a year of it, may value
    # the shares only as a dated estimate (``_fill_estimates``): no share
    # action or recorded capital change may fall after that trade.
    # A trade more than a year before it, or one after it but no longer a
    # current quote (YGSY: 11.09.2026 against 30.06.2025), does too, with both
    # dates named, but only while the filed capital is what it was then.
    prior_trade = prior_trade_skipped = None
    status = (instrument.get('freshness') or {}).get('status')
    # "Never traded" is said only of a known security: without an ISIN (ABKZ,
    # last traded 20.05.2025 on uzse.uz) its trades are simply not looked up.
    if not usable and not quoted and status in {None, 'never_traded'} and instrument.get('isin'):
        prior_trade_skipped = {'reason': 'NO_TRADES'}
    elif not usable and same_security and quoted and status in {'fresh', 'aging', 'stale', 'very_stale'}:
        recent = (quoted < end and date.fromisoformat(end) - date.fromisoformat(quoted[:10])
                  <= timedelta(days=PRIOR_TRADE_DAYS))
        old = quoted < end and not recent
        after = (quoted >= end and status == 'very_stale' and not changed
                 and (not valuation_date or quoted <= valuation_date))
        if recent or old or after:
            moved = (any(quoted < str(action.get('date') or '') for action in (basis.get('capital_changes', []) if basis_ok else []))
                     or _share_actions_between(report['issuer']['ticker'], min(quoted, end)[:10],
                                               valuation_date or date.today().isoformat()))
            if moved:
                prior_trade_skipped = {'reason': 'CAPITAL_CHANGED_SINCE_TRADE', 'market_as_of': quoted}
            elif old:
                prior_trade_skipped = _capital_since_trade(report, balance_rows or rows, quoted)
            if not prior_trade_skipped:
                prior_trade = {'price': str(price), 'market_as_of': quoted, **({'stale': True} if old or after else {})}
    if prior_trade and (size := _negligible_trade(instrument.get('quote_isin') or instrument.get('isin'), quoted)):
        prior_trade, prior_trade_skipped = None, {'reason': 'NEGLIGIBLE_TRADE', 'market_as_of': quoted, **size}
    negative_book = market_bvps is not None and market_bvps <= 0
    price_to_book = ratio(price, market_bvps) if usable else None
    emit('price_to_book', price_to_book,
         'ordinary_share_price / (common_equity × 1000 / ordinary_shares)',
         [{'value': price, 'components': [instrument]}, {'value': market_bvps, 'components': common['components'] + shares['components'] + actions}],
          reason='NON_POSITIVE_EQUITY' if negative_book else 'CAPITAL_CHANGED' if changed else 'BOOK_OR_QUOTE_INPUTS_MISSING',
          **caveat_note(price_to_book),
          **({'calculation_status': 'not_applicable'} if negative_book else {}), market_as_of=quoted,
          valuation_as_of=valuation_date, price_basis_actions=actions,
          **({'prior_trade': prior_trade} if prior_trade else {}),
          **({'prior_trade_skipped': prior_trade_skipped} if prior_trade_skipped else {}),
          share_disclosure_url=basis.get('source_url') if basis_ok and shares['value'] is not None else None,
          missing_inputs=([key for key, part in [('common_equity',common),('ordinary_shares',shares)]
                           if part['value'] is None or part['value'] <= 0 and key == 'ordinary_shares']
                          + ([] if usable or negative_book else ['usable_quote'])))

    disclosed = pick('eps_basic', 'UZS_per_share', True)
    if disclosed['value'] is not None:
        emit('eps_basic', disclosed['value'], 'disclosed basic earnings per share', [disclosed], 'UZS_per_share',
             origin='reported', period_start=start)
    else:
        profit = ordinary_fact(pick('profit_ordinary', flow=True), 'net_income', flow=True)
        weighted = disclosed_count(pick('weighted_average_shares', 'shares', True), 'weighted_average_shares', flow=True)
        value = ratio(profit['value'] * 1000 if profit['value'] is not None else None, weighted['value'])
        # A conflicting/blocked disclosed EPS must not be bypassed by recomputing it.
        if disclosed['components']:
            value = None
        emit('eps_basic', value, 'profit_ordinary × 1000 / weighted_average_shares',
              [profit, weighted], 'UZS_per_share', reason='EPS_INPUTS_MISSING', period_start=start,
              closing_share_count_verified=basis_ok and shares['value'] is not None,
              missing_inputs=(['reported_eps_conflict'] if disclosed['components'] else
                  (['profit_ordinary'] if profit['value'] is None else []) +
                  (['weighted_average_shares'] if weighted['value'] is None or weighted['value'] <= 0 else [])),
              basis='verified_share_disclosure' if any(c.get('verification_status') == 'verified' and c.get('unit') == 'shares'
                    for p in [profit, weighted] for c in p['components']) else 'filing')
        if (not disclosed['components'] and ordinary_issue and shares['value'] is not None
                and (not weighted['components'] or weighted['value'] is not None and weighted['value'] != shares['value'])):
            estimate = ratio(profit['value'] * 1000 if profit['value'] is not None else None, shares['value'])
            if estimate is not None:
                emit('eps_closing_estimate', estimate, 'profit_ordinary × 1000 / closing_ordinary_shares',
                     [profit, shares], 'UZS_per_share', calculation_status='approximate', origin='estimate')

    _earnings_multiples(report, result, emit, price if usable else None, quoted, valuation_date or quoted)
    # The annual-pace P/E is blank for the same missing price; say why there too.
    pace = next((r for r in result if r['metric_code'] == 'pe_annualized'), None)
    if prior_trade_skipped and pace and pace.get('value') is None and 'usable_quote' in pace.get('missing_inputs', []):
        pace['prior_trade_skipped'] = dict(prior_trade_skipped)

    if not ordinary_issue:
        for metric in result:
            if metric['metric_code'] in SHARE_METRICS:
                metric.update(value=None, raw_result=None, verification_status='unavailable',
                              calculation_status='not_applicable', reason_code='ORDINARY_SHARES_ONLY', missing_inputs=[])
    return result


def _earnings_multiples(report, result, emit, price, quoted, valuation_date):
    """Annual-pace P/E from verified period EPS, and forward P/E from a dated forecast."""
    from financial_columns import eps_forecasts

    eps = next((r for r in result if r['metric_code'] == 'eps_basic'), None)
    period = str(report.get('period') or '')
    months = 3 * int(period[5]) if len(period) == 6 and period[4] == 'Q' else 12 if period.isdigit() else None
    value = decimal(eps['raw_result']) if eps and eps.get('value') is not None else None
    annual = value * 12 / months if value is not None and months else None
    quote = {'value': price, 'components': [report.get('instrument') or {}]}
    # A quote date describes a value; an empty indicator carries only its reason.
    dated = lambda value: dict(market_as_of=quoted, valuation_as_of=valuation_date) if value is not None else {}
    common = dict(period_start=report['financial_as_of'][:4] + '-01-01')
    if annual is not None and annual <= 0:
        emit('pe_annualized', None, 'ordinary_share_price / (eps_basic × 12 / months)',
             [quote, {'value': annual, 'components': eps['components']}], reason='NON_POSITIVE_EARNINGS',
             calculation_status='not_applicable', annualization_factor=f'12/{months}', **common)
    else:
        pace = ratio(price, annual)
        emit('pe_annualized', pace, 'ordinary_share_price / (eps_basic × 12 / months)',
             [quote, {'value': annual, 'components': eps['components'] if eps else []}],
             reason='PE_ANNUALIZED_INPUTS_MISSING', origin='estimate', annualization_factor=f'12/{months}' if months else None,
             **({'calculation_status': 'approximate'} if annual is not None and price is not None else {}),
             missing_inputs=(['eps_basic'] if annual is None else []) + (['usable_quote'] if price is None else []),
             **common, **dated(pace))

    instrument = report.get('instrument') or {}
    for horizon, code in (('FY1', 'forward_pe_fy1'), ('NTM', 'forward_pe_ntm')):
        forecast = eps_forecasts.latest(report['issuer']['id'], report['issuer']['ticker'], instrument.get('isin'),
                                        horizon, valuation_date) if valuation_date else None
        forward = decimal(forecast['eps_uzs']) if forecast else None
        evidence = {'value': forward, 'components': [{k: v for k, v in forecast.items() if k != 'source_lines'}] if forecast else []}
        value = ratio(price, forward) if forward is not None and forward > 0 else None
        extra = dict(**dated(value),
                     forecast_horizon_end=forecast['horizon_end'] if forecast else None,
                     forecast_published_at=forecast['published_at'] if forecast else None,
                     forecast_source_type=forecast['source_type'] if forecast else None)
        if forward is not None and forward <= 0:
            emit(code, None, 'ordinary_share_price / forecast_eps', [quote, evidence], reason='NON_POSITIVE_EARNINGS',
                 calculation_status='not_applicable', origin='forecast', **extra)
            continue
        emit(code, value, 'ordinary_share_price / forecast_eps', [quote, evidence],
             reason='NO_VERIFIABLE_FORECAST' if forecast is None else 'BOOK_OR_QUOTE_INPUTS_MISSING', origin='forecast',
             missing_inputs=(['eps_forecast'] if forecast is None else []) + (['usable_quote'] if price is None else []),
             **extra)


def enterprise(report):
    issuer = report.get('issuer') or {}
    from catalogue.organization import uses_credit_metrics
    return (not uses_credit_metrics('financial', issuer.get('name') or '')
            and issuer.get('organization_type') in {'non_financial', 'commodity_exchange'}
            and 'leas' not in str(issuer.get('sector') or '').lower()
            and 'leas' not in str(report.get('sector_template_code') or '').lower())


def _historical_instrument(report, basis, filings, cutoff, *, latest=False):
    """Find the last valuation while this balance sheet was public and current."""
    from bond_quality import day, freshness
    from catalogue.market_store import quote_at
    from issuer_financials import period_end

    instrument = report.get('instrument') or {}
    if instrument.get('instrument_type') != 'ordinary_share':
        return instrument
    isin = instrument.get('isin') or (basis or {}).get('isin')
    if not isin or ((basis or {}).get('isin') and basis['isin'] != isin):
        return instrument
    end = report['financial_as_of']
    published = max((s.get('publication_date') or '' for s in report.get('sources', [])), default='')[:10]
    publication_day = day(published)
    if not publication_day:
        return instrument
    filing_dates = [(period_end(f.get('period')), day(f.get('published_at'))) for f in filings if f.get('period')]
    later = [published_at for closing, published_at in filing_dates if closing and closing > end]
    last_filed = not later and (end, publication_day) in filing_dates
    limit = publication_day
    if later and all(later):
        limit = min(later) - timedelta(days=1)
    elif (latest or last_filed) and cutoff:
        limit = day(cutoff)
    if cutoff:
        limit = min(limit, day(cutoff))
    quote = quote_at(isin, limit.isoformat()) if limit >= publication_day else {}
    if not quote:
        existing = day(instrument.get('market_as_of'))
        if existing and (existing > limit or limit < publication_day):
            return {**instrument, 'last_price': None, 'market_as_of': None}
        return instrument
    traded = day(quote['trade_date'])
    valuation = max(traded, publication_day)
    return {**instrument, 'isin': isin, 'quote_isin': quote['isin'], 'market_as_of': traded.isoformat(),
            'last_price': quote['close_price'], 'freshness': freshness(traded, valuation),
            'valuation_as_of': valuation.isoformat()}


def _metrics_at(issuer, standard, scope, period, stamp, cutoff, filings):
    from catalogue.sources import cached_report_excel_data
    from financial_columns import share_disclosures
    from sector_report_service import sector_report

    old = sector_report(issuer, standard, period, scope, 'ru', persist=False, source_reader=cached_report_excel_data)
    if (old.get('status') not in {'available', 'stale'} or old.get('financial_as_of') != stamp
            or old.get('standard') != standard or old.get('scope') != scope or old.get('period') != period
            or str(old['issuer']['id']) != str(issuer['id']) or old['issuer']['ticker'] != issuer['ticker']):
        return []
    if cutoff and any(str(s.get('publication_date') or '')[:10] > cutoff for s in old.get('sources', [])):
        return []
    basis = share_disclosures.read(issuer['id'], issuer['ticker'], stamp, scope)
    rows = _load(old)
    basis = carried_basis(old, rows, basis, later=False)
    old['instrument'] = _historical_instrument(old, basis, filings, cutoff)
    return [row for row in calculate(old, rows, basis) if row['verification_status'] == 'verified'
            and (row['metric_code'] != 'price_to_book' or not cutoff or row['market_as_of'] <= cutoff)]


def _include_history(report, metrics):
    """Keep the current result and the newest independently verified result for each metric."""
    from financial_columns import share_disclosures, source_store
    from financial_ingestion import publication
    from issuer_financials import IssuerNotFoundError, resolve_issuer, period_end, report_rows

    org, ticker = report['issuer']['id'], report['issuer']['ticker']
    end, standard, scope = report['financial_as_of'], report['standard'], report['scope']
    missing = {r['metric_code']: r for r in metrics if r['metric_code'] in HISTORICAL_METRICS
               and r['value'] is None and not r.get('last_verified') and r['calculation_status'] != 'not_applicable'}
    if not missing:
        return
    candidates = defaultdict(set)
    for stamp in share_disclosures.prior_dates(org, ticker, end, scope):
        candidates[stamp].update(('book_value_per_share', 'price_to_book', 'eps_basic'))
    if 'ebit' in missing and standard == 'nsbu':
        for stamp in source_store.prior_dates(org, standard='NSBU', scope=scope, end=end):
            candidates[stamp].add('ebit')
    if standard == 'ifrs':
        from financial_ingestion.investor_eps import published_rows
        for snapshot in publication.snapshots(ticker, scope=scope):
            if str(snapshot.get('org_id')) == str(org) and snapshot.get('period_end') and snapshot['period_end'] < end:
                keys = {r.get('metric_id') for r in [*(snapshot['payload'].get('source_rows') or []), *published_rows(snapshot)]}
                if 'ordinary_shares' in keys:
                    candidates[snapshot['period_end']].update(('price_to_book', 'book_value_per_share'))
                if keys & {'eps_basic', 'weighted_average_shares'}:
                    candidates[snapshot['period_end']].add('eps_basic')
    if not any(missing.keys() & codes for codes in candidates.values()):
        return
    try:
        issuer = resolve_issuer(ticker)
    except IssuerNotFoundError:
        return
    if str(issuer['id']) != str(org) or issuer['ticker'] != ticker:
        return
    cutoff = (report.get('instrument') or {}).get('valuation_as_of') or date.today().isoformat()
    filings = report_rows(issuer, standard) if scope == 'separate' else []
    from data_quality import held_public_periods
    held = held_public_periods(ticker, 'NSBU' if standard == 'nsbu' else 'MSFO')
    for stamp in sorted(candidates, reverse=True):
        if not candidates[stamp].intersection(missing):
            continue
        day = date.fromisoformat(stamp)
        if day.month not in (3, 6, 9, 12) or (standard == 'ifrs' and day.month != 12):
            continue
        periods = [str(day.year)] if day.month == 12 else []
        if standard == 'nsbu':
            periods.append(f'{day.year}Q{day.month // 3}')
        for period in periods:
            if period in held or (day.month == 12 and str(day.year) in held) or period_end(period) != stamp:
                continue
            try:
                historical = _metrics_at(issuer, standard, scope, period, stamp, cutoff, filings)
            except Exception:
                logging.getLogger(__name__).warning('Historical indicators unavailable for %s %s', ticker, period, exc_info=True)
                continue
            for row in historical:
                current = missing.pop(row['metric_code'], None)
                if current is not None:
                    current['last_verified'] = row
            if not missing:
                return


def historical_ebit(report, company):
    """Return a dated earlier EBIT when the latest enterprise filing is held."""
    issuer = report.get('issuer') or {}
    if (report.get('status') != 'quality_blocked' or report.get('standard') != 'nsbu' or not enterprise(report)
            or issuer.get('ticker') != company['ticker'] or str(issuer.get('id')) != str(company.get('org_id'))):
        return None
    metric = {'metric_code': 'ebit', 'value': None, 'calculation_status': 'missing_or_invalid_components',
              'reason_code': 'EBIT_INPUTS_MISSING', 'unit': 'UZS_thousand'}
    _include_history(report, [metric])
    prior = metric.get('last_verified')
    if prior:
        result = {k: prior[k] for k in ('value', 'raw_result', 'unit', 'period_start', 'period_end', 'publication_date')}
        result['source_url'] = next((c['source_url'] for c in prior['components'] if c.get('source_url')), None)
        return {**metric, 'last_verified': result}


def _with_history(report, rows, basis):
    metrics = calculate(report, rows, basis)
    try:
        book = next(r for r in metrics if r['metric_code'] == 'book_value_per_share')
        market = next(r for r in metrics if r['metric_code'] == 'price_to_book')
        cutoff = (report.get('instrument') or {}).get('valuation_as_of')
        if book['value'] is not None and market['value'] is None and cutoff:
            instrument = _historical_instrument(report, basis, [], cutoff, latest=True)
            if instrument.get('valuation_as_of') and instrument['valuation_as_of'] < cutoff:
                previous = next(r for r in calculate({**report, 'instrument':instrument}, rows, basis)
                                if r['metric_code'] == 'price_to_book')
                if previous['value'] is not None:
                    market['last_verified'] = previous
        _include_history(report, metrics)
        if report['standard'] == 'nsbu' and report.get('status') in {'available', 'stale'}:
            eps = next(r for r in metrics if r['metric_code'] == 'eps_basic')
            if eps['value'] is None and not eps.get('last_verified') and eps['calculation_status'] != 'not_applicable':
                other = _published_ifrs_eps(report)
                if other:
                    eps['other_filing'] = other
    except Exception:
        logging.getLogger(__name__).warning('Optional historical indicators unavailable for %s',
                                            report['issuer']['ticker'], exc_info=True)
    return metrics


def _published_ifrs_eps(report):
    from financial_ingestion import investor_eps, publication
    from issuer_financials import resolve_issuer

    ticker, org = report['issuer']['ticker'], str(report['issuer']['id'])
    cutoff = (report.get('instrument') or {}).get('valuation_as_of') or date.today().isoformat()
    candidates = []
    for scope in ('separate', 'consolidated'):
        for snapshot in publication.snapshots(ticker, scope=scope):
            payload = snapshot['payload']
            source = payload.get('source') or {}
            stamp = snapshot['period_end']
            published = str(source.get('source_published_at') or '')[:10]
            if (str(snapshot['org_id']) != org or stamp > report['financial_as_of'] or not stamp.endswith('-12-31')
                    or not stamp <= published <= cutoff or not source.get('pdf_url')
                    or payload['classification'].get('role') != 'PRIMARY'):
                continue
            if (any(r.get('metric_id') == 'eps_basic' for r in payload.get('source_rows') or [])
                    or investor_eps.published_rows(snapshot)):
                candidates.append((stamp, scope, source['pdf_url']))
    direct = investor_eps.official_eps(org, report['financial_as_of'], cutoff, report['scope'])
    if not candidates:
        return direct
    issuer = resolve_issuer(ticker)
    if str(issuer['id']) != org or issuer['ticker'] != ticker:
        return None
    for stamp, scope, url in sorted(candidates, key=lambda c:(c[0], c[1]==report['scope']), reverse=True):
        if direct and direct['period'] > stamp[:4]:
            return direct
        for row in _metrics_at(issuer, 'ifrs', scope, stamp[:4], stamp, cutoff, []):
            if row['metric_code'] != 'eps_basic':
                continue
            evidence = next((c for c in row['components'] if c.get('source_url')==url and c.get('metric_id')=='eps_basic'), None)
            if evidence:
                if (direct and direct['period'] == stamp[:4] and direct['scope'] == scope
                        and (direct['value'], direct['unit']) != (row['value'], row['unit'])):
                    return None
                return {'standard':'ifrs', 'scope':scope, 'period':stamp[:4], 'value':row['value'], 'unit':row['unit'],
                        'source_url':url, 'page':evidence.get('page')}
    # An unusable newer statement does not invalidate an independently verified earlier filing.
    if direct and all(stamp[:4] != direct['period'] or scope != direct['scope'] for stamp, scope, _ in candidates):
        return direct
    return None


def project(report):
    """Change only the public indicator selection, retaining statutory evidence."""
    if report.get('status') not in {'available', 'stale'}:
        report['ratios'], report['additional_ratios'] = [], []
        if report.get('status') == 'no_source' and report.get('financial_as_of') and report.get('issuer', {}).get('ticker'):
            metrics = _with_history({**report, 'verified_facts': []}, [], None)
            report['ratios'] = [r for r in metrics if r.get('last_verified')]
        return report
    is_enterprise = enterprise(report)
    if report['issuer'].get('organization_type') == 'investment_fund_ifrs_annual':
        return report
    try:
        rows = _load(report)
    except Exception:
        logging.getLogger(__name__).warning('Optional investor disclosures unavailable for %s', report['issuer']['ticker'], exc_info=True)
        rows = []
    from financial_columns import share_disclosures
    try:
        basis = share_disclosures.read(report['issuer']['id'], report['issuer']['ticker'],
                                       report['financial_as_of'], report['scope'])
    except Exception:
        logging.getLogger(__name__).warning('Share disclosure unavailable for %s', report['issuer']['ticker'], exc_info=True)
        basis = None
    try:
        basis = carried_basis(report, rows, basis)
    except Exception:
        logging.getLogger(__name__).warning('Share count carry-forward unavailable for %s', report['issuer']['ticker'], exc_info=True)
    if basis is None:
        try:
            basis = derived_basis(report, rows)
        except Exception:
            logging.getLogger(__name__).warning('Exchange share count unavailable for %s', report['issuer']['ticker'], exc_info=True)
    metrics = _with_history(report, rows, basis)
    try:
        _fill_estimates(report, rows, metrics)
    except Exception:
        logging.getLogger(__name__).warning('Estimated per-share indicators unavailable for %s', report['issuer']['ticker'], exc_info=True)
    eps = next((r for r in metrics if r['metric_code'] == 'eps_basic'), {})
    if eps.get('value') is None and {'profit_ordinary', 'weighted_average_shares'}.intersection(eps.get('missing_inputs', [])):
        from .report_valuation import issuer_pe_ttm
        try:
            pe = issuer_pe_ttm(report, rows, _load)
            if pe:
                metrics.insert(metrics.index(eps) + 1, pe)
        except Exception:
            logging.getLogger(__name__).warning('Issuer P/E unavailable for %s', report['issuer']['ticker'], exc_info=True)
    if not is_enterprise:
        report['ratios'] = [r for r in [r for r in metrics if r['metric_code'] in SHARE_METRICS | {'issuer_pe_ttm'}]
                            + report['ratios'] if r['metric_code'] not in WITHHELD]
        report['ratio_policy_version'] = VERSION
        return report
    report['additional_ratios'] = [r for r in report['ratios'] if r['metric_code'] in ADDITIONAL]
    report['ratios'] = [r for r in metrics + [r for r in report['ratios'] if r['metric_code'] not in ADDITIONAL]
                        if r['metric_code'] not in WITHHELD]
    report['ratio_policy_version'] = VERSION
    return report
