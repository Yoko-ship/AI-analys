"""Which page an issuer's statements are drawn on, and in which lines.

Banks have a page of their own. Every other NSBU template is drawn on the
enterprise page (customer's decision, 2026-12-20): leasing companies, funds
and other financial companies file forms 1 and 2 themselves, and an insurer
files its own forms, whose lines are read as forms 1 and 2 by what they mean —
the metric names of `financial_columns.registry`, so a line both forms name
alike (gross profit, net income, total assets…) needs no list here.

A few enterprise lines have no namesake on the insurer's forms: revenue is
its net insurance revenue, cost of sales its cost of insurance services,
inventory its materials total, and total liabilities the derived line that
counts the insurance reserves net of the reinsurers' share.
"""
from __future__ import annotations

from functools import lru_cache

from financial_columns.registry import NSBU

# Enterprise form → the template's own form, profit and loss then balance.
OWN_FORMS = {'insurance': (('F2', 'INSURANCE_PL'), ('F1', 'INSURANCE_BS'))}
ALIASES = {'revenue': 'net_insurance_revenue', 'cost_of_sales': 'insurance_cost', 'inventory': 'materials'}
DERIVED = {'total_liabilities': 'DERIVED:total_liabilities'}
# The lines the site itself adds up (financial_columns.derived) and their parts.
PARTS = {'DERIVED:total_liabilities': ('INSURANCE_BS:720', 'INSURANCE_BS:1190'),
         'DERIVED:customer_funds': ('BANK_BS:15', 'BANK_BS:16', 'BANK_BS:17')}


def drawn_kind(template) -> str:
    """The page an issuer of this template is drawn on: 'bank' or 'industry'."""
    return 'bank' if template == 'bank' else 'industry'


@lru_cache(maxsize=None)
def line_map(template) -> dict[str, str]:
    """{enterprise line id: the template's own line id}; empty where the template files forms 1 and 2."""
    out = {}
    for page_form, own_form in OWN_FORMS.get(template, ()):
        own = {}
        for code, name in NSBU[own_form].items():
            own.setdefault(name, f'{own_form}:{code}')
        for code, name in NSBU[page_form].items():
            source = own.get(ALIASES.get(name, name)) or DERIVED.get(name)
            if source:
                out[f'{page_form}:{code}'] = source
    return out


def source_line(template, line_id) -> str:
    """The template's own line that an enterprise line is read from."""
    return line_map(template).get(line_id, line_id)


def as_drawn(template, lines: dict) -> dict:
    """The issuer's lines with the enterprise lines its own forms stand for added."""
    mapping = line_map(template)
    if not mapping:
        return lines
    out = dict(lines)
    for page_line, own_line in mapping.items():
        if page_line not in out and own_line in lines:
            out[page_line] = lines[own_line]
    return out


def with_parts(template, reasons: dict) -> dict:
    """The reasons of the refused lines ({line: [reason per column]}), with those
    of the sums that could not be struck because a part of theirs was refused."""
    out = dict(reasons)
    for line, parts in PARTS.items():
        held = [reasons[p] for p in parts if p in reasons]
        if held and line not in out:
            row = ['PART_REFUSED' if any(per) else None for per in zip(*held)]
            out[line] = row
            out.update({page: row for page, own in line_map(template).items() if own == line})
    return out
