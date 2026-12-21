"""The supplied terminal's field lists, independent of full source retention.

Selectors are (source form, optional source code, verified semantic metric).
They do not infer values, merge components, or substitute a different standard.
Multiple explicitly listed components (e.g. loans and leases) retain their own
rows and passports. An undisclosed field is not fabricated from a similar one.
"""
import json
from pathlib import Path
import re
from .overview import compact_rows


FIELDS = json.loads(Path(__file__).with_name('reference_fields.json').read_text(encoding='utf-8'))
RATIOS = {
    'bank': {'NSBU': 'roe roa nim cir cost_of_risk loans_to_deposits',
             'MSFO': 'roe roa nim cir cost_of_risk stage3_to_gross_loans'},
    'insurance': {'NSBU': 'roe roa loss_ratio reinsurance_share premium_retention reserves_to_equity',
                  'MSFO': 'roe roa loss_ratio expense_ratio combined_ratio insurance_service_margin'},
    'leasing': {'NSBU': 'roe roa liabilities_to_equity lease_yield current_ratio',
                'MSFO': 'roe roa lease_nim funding_cost cost_of_risk lease_ecl_ratio'},
    'general': {'NSBU': 'roe roa roce gross_margin current_ratio asset_turnover',
                'MSFO': 'roe roa roce ebitda_margin current_ratio net_debt_to_ebitda'},
    'telecom': {'NSBU': 'roe roa roce current_ratio asset_turnover',
                'MSFO': 'roe roa roce ebitda_margin capex_to_revenue net_debt_to_ebitda'},
    'fund': {'NSBU': 'roe equity_to_assets',
             'MSFO': 'nav_per_share nav_per_share_growth portfolio_revaluation dividends_to_investments'},
}


def template_for(kind, name=''):
    if kind in {'bank', 'insurance', 'fund', 'leasing', 'telecom'}:
        return kind
    if kind == 'financial' and re.search(r'lizing|лизинг|leasing', name or '', re.I):
        return 'leasing'
    if re.search(r'telecom|telekom|телеком|telecommunication|телекоммуникац', name or '', re.I):
        return 'telecom'
    return 'general'


def select_statement(payload, statement):
    if statement == 'all':
        return payload
    def selected(rows):
        return [r for r in rows if (r.get('kind') == 'stock') == (statement == 'balance')]
    return {**payload, 'rows': selected(payload['rows']),
            **({'overview_rows': selected(payload['overview_rows'])} if 'overview_rows' in payload else {}),
            **({'chart_rows': selected(payload['chart_rows'])} if 'chart_rows' in payload else {}),
            'ratios': [], 'published_ratios': [], 'shareholders': []}


_INCOME_FLOW_DETAILS = {
    'finance_cost', 'lease_expense', 'fx_expense', 'other_finance_cost',
    'extraordinary_profit', 'other_profit_payments',
}


# Struck totals the chart reads and the statement does not show: a bank's
# total income (derived.bank_total_income), its net margin's denominator.
_INCOME_FLOW_TOTALS = {'total_income'}


def income_flow_details(rows, selected):
    """Keep filed finance and tax details, and the totals the margins divide
    by, available to the chart."""
    visible = {row['id'] for row in selected}
    return [
        {**{key: row[key] for key in ('id', 'source_form', 'metric_id', 'kind', 'unit', 'label')},
         'cells': {period: {key: value for key, value in cell.items()
                            if key in {'value', 'quality', 'reason', 'role', 'basis', 'source_url', 'source_version',
                                       'period_start', 'period_end', 'reconciliation_issues'}}
                   for period, cell in row['cells'].items()}}
        for row in rows
        if (row['source_form'] in {'F2', 'INSURANCE_PL'} and row['metric_id'] in _INCOME_FLOW_DETAILS
            or row['source_form'] == 'DERIVED' and row['metric_id'] in _INCOME_FLOW_TOTALS)
        and row['id'] not in visible
    ]


def statement_ratios(template, standard, issuer_kind):
    if standard == 'NSBU' and template == 'bank' and issuer_kind in {'financial', 'microfinance'}:
        return {'roe', 'roa'}
    return set(RATIOS[template][standard].split())


def _select_fields(groups, rows):
    selected, used = [], set()
    for group in groups:
        for field in group['fields']:
            for form, code, metric in field['selectors']:
                for row in rows:
                    if (row['id'] not in used and row['source_form'] == form
                            and row.get('metric_id') == metric
                            and (code is None or row.get('source_code') == code)):
                        selected.append({**row, 'label': field['label'],
                                         'source_label': row.get('source_label') or row.get('label') or row.get('raw_label'),
                                         'display_ref': field['ref'],
                                         'display_field': field['field_id'], 'display_group': group['label']})
                        used.add(row['id'])
    return selected


def project(payload):
    kind, standard = payload['template'], payload['standard']
    template = template_for(kind, payload.get('issuer_name'))
    family = 'nsbu' if standard == 'NSBU' else 'ifrs'
    groups = FIELDS[template][family]
    selected = _select_fields(groups, payload['rows'])
    overview = compact_rows(groups, selected, payload['columns'])
    if standard == 'NSBU' and template == 'general' and kind in {'financial', 'microfinance'}:
        # A lender can change the statutory form it files. Keep each form's
        # codes and periods, while its industry classification stays intact.
        bank_groups = FIELDS['bank'][family]
        bank_rows = _select_fields(bank_groups, payload['rows'])
        if any(row['source_form'] in {'BANK_PL', 'BANK_BS'} for row in bank_rows):
            bank_overview = compact_rows(bank_groups, bank_rows, payload['columns'])
            if selected:
                bank_overview = [{**r, 'id': 'bank:' + r['id']} if r['id'].startswith('reference:') else r
                                 for r in bank_overview]
            else:
                template = 'bank'
            selected.extend(bank_rows)
            overview.extend(bank_overview)
    for row in payload['rows']:
        if row['source_form'] in {'MFI_BS','MFI_PL'}:
            group = 'Баланс микрофинансовой организации' if row['kind'] == 'stock' else 'Финансовые результаты микрофинансовой организации'
            entry = {**row, 'display_group':group, 'display_field':row['id'], 'display_ref':row['source_code']}
            selected.append(entry)
            if row.get('metric_id') in {'total_assets','total_equity','total_liabilities','loans_gross','loans_net','net_income','interest_income','profit_before_tax'}:
                overview.append(entry)
    allowed_ratios = statement_ratios(template, standard, kind)
    calculated = allowed_ratios | {'roce'} if standard == 'NSBU' else allowed_ratios
    return {**payload, 'presentation': 'template', 'display_template': template,
            **({'chart_rows': [r for r in payload['rows'] if r['kind'] in {'stock', 'flow'}
                              and r['source_form'] != 'DERIVED']} if standard == 'NSBU' else {}),
            'overview_rows': overview,
            'rows': selected, 'ratios': [r for r in payload.get('ratios', []) if r['metric_id'] in calculated],
            'published_ratios': [r for r in payload.get('published_ratios', []) if r['field'] in allowed_ratios]}
