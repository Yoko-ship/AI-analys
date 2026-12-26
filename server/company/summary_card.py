"""The headline and verdict a page shows before the full analysis is asked for."""
from __future__ import annotations

import logging
from typing import Any

import issuer_financials as financials


def headline(
    issuer: dict[str, Any],
    available: dict[str, Any],
    sufficient: bool,
    lang: str,
) -> tuple[str, str]:
    """One grounded sentence for the company-page report teaser.

    The long report already carries the evidence and limitations.  The teaser
    must not invent a second assessment layer, so it chooses from a small set of
    statements using only the normalized observations in that same snapshot.
    """
    copy = {
        "ru": {
            "insufficient": "Подтверждённых показателей недостаточно для полного финансового вывода.",
            "loss_leverage": "Компания убыточна, а структура обязательств и ликвидность усиливают финансовые риски.",
            "loss": "Компания завершила период с убытком, поэтому устойчивость восстановления требует проверки.",
            "profit_growth_leverage": "Компания демонстрирует рост финансовых результатов, но структура обязательств и ликвидность требуют внимания.",
            "profit_growth": "Компания демонстрирует рост финансовых результатов и сохраняет прибыльность.",
            "profit_revenue_down": "Компания сохраняет прибыльность, однако снижение выручки требует внимания.",
            "leverage": "Структура обязательств или слабая текущая ликвидность повышают финансовый риск.",
            "stable_profit": "Компания остаётся прибыльной, но динамика ключевых показателей неоднозначна.",
            "mixed": "Финансовые показатели компании неоднозначны; вывод следует читать вместе с ограничениями данных.",
        },
        "uz": {
            "insufficient": "To‘liq moliyaviy xulosa uchun tasdiqlangan ko‘rsatkichlar yetarli emas.",
            "loss_leverage": "Kompaniya davrni zarar bilan yakunladi, majburiyatlar tuzilishi va likvidlik esa moliyaviy xavfni oshiradi.",
            "loss": "Kompaniya davrni zarar bilan yakunladi, shuning uchun tiklanish barqarorligini tekshirish kerak.",
            "profit_growth_leverage": "Kompaniya moliyaviy natijalar o‘sishini ko‘rsatmoqda, ammo majburiyatlar tuzilishi va likvidlik e’tibor talab qiladi.",
            "profit_growth": "Kompaniya moliyaviy natijalar o‘sishini ko‘rsatmoqda va foydalilikni saqlab qolmoqda.",
            "profit_revenue_down": "Kompaniya foydalilikni saqlab qolmoqda, biroq tushumning pasayishi e’tibor talab qiladi.",
            "leverage": "Majburiyatlar tuzilishi yoki joriy likvidlikning zaifligi moliyaviy xavfni oshiradi.",
            "stable_profit": "Kompaniya foyda bilan ishlamoqda, ammo asosiy ko‘rsatkichlar dinamikasi bir xil emas.",
            "mixed": "Kompaniyaning moliyaviy ko‘rsatkichlari turlicha; xulosani ma’lumot cheklovlari bilan birga o‘qish kerak.",
        },
        "en": {
            "insufficient": "There are too few traceable metrics for a complete financial conclusion.",
            "loss_leverage": "The company is loss-making, while its liability structure and liquidity add to financial risk.",
            "loss": "The company ended the period with a loss, so the durability of any recovery needs scrutiny.",
            "profit_growth_leverage": "The company shows improving financial results, but its liability structure and liquidity require attention.",
            "profit_growth": "The company shows improving financial results while remaining profitable.",
            "profit_revenue_down": "The company remains profitable, although declining revenue requires attention.",
            "leverage": "The liability structure or weak current liquidity increases financial risk.",
            "stable_profit": "The company remains profitable, but the direction of its key metrics is mixed.",
            "mixed": "The company’s financial signals are mixed and should be read with the stated data limitations.",
        },
    }
    language = lang if lang in copy else "ru"
    if not sufficient:
        return copy[language]["insufficient"], "neutral"

    net_income = financials.safe_float(available.get("net_income"))
    revenue_growth = financials.safe_float(available.get("revenue_growth_pct"))
    income_growth = financials.safe_float(available.get("net_income_growth_pct"))
    debt_ratio = financials.safe_float(available.get("debt_ratio_pct"))
    current_ratio = financials.safe_float(available.get("current_ratio"))
    sector = str(issuer.get("sector") or "").casefold()
    financial_sector = any(token in sector for token in ("bank", "банк", "insurance", "страх"))
    leverage_risk = not financial_sector and (
        (debt_ratio is not None and debt_ratio >= 70)
        or (current_ratio is not None and current_ratio < 1)
    )
    improving = any(value is not None and value > 3 for value in (revenue_growth, income_growth))

    if net_income is not None and net_income < 0:
        key, tone = ("loss_leverage", "danger") if leverage_risk else ("loss", "warning")
    elif net_income is not None and net_income > 0 and improving:
        key, tone = ("profit_growth_leverage", "warning") if leverage_risk else ("profit_growth", "positive")
    elif net_income is not None and net_income > 0 and revenue_growth is not None and revenue_growth < -3:
        key, tone = "profit_revenue_down", "warning"
    elif leverage_risk:
        key, tone = "leverage", "warning"
    elif net_income is not None and net_income > 0:
        key, tone = "stable_profit", "neutral"
    else:
        key, tone = "mixed", "neutral"
    return copy[language][key], tone


def _blocked_line(issuer: dict[str, Any], snapshot: dict[str, Any], lang: str) -> dict[str, Any] | None:
    """The dated snapshot and the one reason a blocked filing is not analysed."""
    from financial_analysis.sector_narrative import blocked_text
    from financial_analysis.sector_validation import validate_filing
    try:
        filing = validate_filing(snapshot, issuer, lang, financials.now().date(), None, financials.period_label(snapshot.get('period'), lang))
    except Exception:
        logging.getLogger(__name__).warning("Blocked snapshot unavailable for %s", issuer.get("ticker"), exc_info=True)
        return None
    if filing.publishable:
        return None
    text, snapshot_line, reason = blocked_text(filing)
    return {'text': text, 'snapshot': snapshot_line, 'reason': reason}


def _published_analysis(issuer: dict[str, Any], standard: str, lang: str, period: str | None, scope: str = 'separate') -> dict[str, Any] | None:
    """The issuer's published six-block analysis for this period, if any."""
    try:
        from reporting import store
        report = store.latest_publication(issuer["id"], lang, standard, scope)
    except Exception:
        logging.getLogger(__name__).warning("Published analysis unavailable for %s", issuer.get("ticker"), exc_info=True)
        return None
    if not report or report.get("scope", "separate") != scope or report.get("narrative_structure") != "six-blocks-v1" or report.get("period") != period or not report.get("card_text"):
        return None
    return report


def build(issuer: dict[str, Any], snapshot: dict[str, Any], standard: str, period: str | None, scope: str, lang: str) -> dict[str, Any]:
    """The headline and verdict a page shows before the full report is asked for."""
    values = {item['metric']: item for item in snapshot['observations']}
    normalized = {key: item['normalized'] for key, item in values.items() if item['normalized'] is not None}
    organization_type = snapshot.get('organization_type')
    if organization_type in {'commodity_exchange', 'insurance'}:
        required = {'revenue', 'net_income', 'total_assets', 'total_equity', 'total_liabilities'}
        available = required.issubset(normalized)
    elif organization_type in {'bank', 'microfinance_bank', 'microfinance'}:
        required = {'revenue', 'net_income', 'total_assets', 'total_equity'}
        available = required.issubset(normalized)
    else:
        required = {'revenue', 'net_income', 'net_margin_pct', 'debt_ratio_pct', 'roe_pct'}
        available = len(required & set(normalized)) >= 4
    quality = snapshot.get('quality', {})
    quality_blockers = [item for item in quality.get('data_quality', []) if item.get('severity') == 'blocking']
    blocking_quality = [item for item in quality_blockers if not (organization_type == 'commodity_exchange' and item.get('code') == 'SECTOR_TEMPLATE_MISSING')]
    commodity_override_only = organization_type == 'commodity_exchange' and bool(quality_blockers) and (not blocking_quality)
    available = bool(snapshot.get('period')) and available and (not blocking_quality) and (quality.get('verification_status') != 'blocked' or commodity_override_only)
    headline_text, headline_tone = headline(issuer, normalized, available, lang)
    card_text, verdict_line = headline_text, None
    blocked = None if available else _blocked_line(issuer, snapshot, lang)
    if blocked:
        headline_text, headline_tone = blocked['text'], 'neutral'
        card_text = headline_text
    published = _published_analysis(issuer, standard, lang, snapshot.get('period'), scope)
    if published:
        # The card shows the analysis's own headline and verdict, the same
        # line the full report opens with, not a second wording of it.
        available = True
        headline_text, headline_tone = published['headline'], published['headline_tone']
        card_text, verdict_line = published['card_text'], published.get('verdict_line')
    result = {'ok': True, 'issuer': {key: issuer[key] for key in ('id', 'ticker', 'name')}, 'standard': standard, 'period': snapshot.get('period'), 'period_label': financials.period_label(snapshot.get('period'), lang), 'scope': scope, 'language': lang, 'status': 'available' if available else 'quality_blocked', 'content_status': 'complete' if available else 'shortened', 'headline': headline_text, 'headline_tone': headline_tone, 'verdict_line': verdict_line, 'card_text': card_text, 'short_summary': card_text, 'card_word_count': len(str(card_text or '').split()), 'deferred_full_report': available, 'availability': {'reason_code': 'available' if available else 'quality_blocked', 'last_source_period': snapshot.get('period'), 'last_successful_period': snapshot.get('period') if available else None, 'next_action': None, 'snapshot_text': (blocked or {}).get('snapshot'), 'reason_text': (blocked or {}).get('reason')}, 'source_snapshot_hash': snapshot.get('source_snapshot_hash')}
    if not available and not snapshot.get('current_values'):
        from catalogue.sources import cached_report_excel_data
        from sector_report_service import public_report, sector_report
        filing = sector_report(issuer, standard, period, scope, lang, persist=False, source_reader=cached_report_excel_data)
        if filing.get('status') == 'no_source':
            history = public_report(filing).get('ratios', [])
            if history:
                result.update(status='no_source', ratios=history)
                result['availability']['reason_code'] = 'no_source'
    return result
