"""Prepare public reports from saved sources; workers own source downloads."""
import json
import logging
from datetime import date

import catalogue.sources as sources
import issuer_financials as financials
import sector_report_service as service
from catalogue import read_batch
from . import read_cache, store


def read_report(issuer, standard, period, scope, lang):
    return read_cache.get_or_build(issuer, standard, period, scope, lang,
        lambda: _prepare(issuer, standard, period, scope, lang))


def ready(ticker, standard, period, scope, lang, note):
    """A kept report as the route sends it, or None: then `read_report`."""
    return read_cache.ready(ticker, standard, period, scope, lang,
        lambda: _prepare(financials.resolve_issuer(ticker), standard, period, scope, lang), note)


def keep_ready(budget_s=10):
    """Have the published analyses, and those readers ask for, ready before the
    next reader. One pass works `budget_s` seconds, the next goes on from there.

    An analysis that was never published is left to its first reader: making it
    publishes it."""
    until = read_cache.monotonic() + budget_s
    published = [(ticker, 'nsbu', None, 'separate', lang)
                 for ticker, lang in sorted(store.published('nsbu'), key=lambda one: one[1] != 'ru')]  # most readers
    with read_batch.scope():
        for question in read_cache.due(published):
            if read_cache.monotonic() >= until:
                return
            ticker, *asked = question
            ready = False
            try:
                issuer = financials.resolve_issuer(ticker)
                ready = read_cache.refresh(issuer, *asked, lambda: _prepare(issuer, *asked))
            except Exception:
                logging.getLogger(__name__).exception('preparing the analysis of %s failed', ticker)
            read_cache.checked(question, ready)


def _prepare(issuer, standard, period, scope, lang):
    missing = False

    def read_source(*args):
        nonlocal missing
        workbook = sources.cached_report_excel_data(*args)
        missing = missing or not workbook.get('ok')
        return workbook

    report = service.sector_report(issuer, standard, period, scope, lang, source_reader=read_source)
    incomplete = report.get('content_status') == 'shortened' or any(
        item.get('code') == 'KEY_LINE_MISSING' for item in report.get('data_quality', []))
    if standard == 'nsbu' and (missing or incomplete or report.get('source_refresh_failed')):
        context = dict(standard=standard, period=period, scope=scope, lang=lang,
                       date=date.today().isoformat(), source=report.get('source_snapshot_hash'))
        store.enqueue(issuer['ticker'], 'report-read:' + json.dumps(context, sort_keys=True),
                      reason='report_source_detail_missing')
    complete = report.get('status') == 'available' and not report.get('source_refresh_failed')
    return service.public_report(report), complete
