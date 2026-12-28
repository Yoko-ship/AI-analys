"""Reads for terminal screens, reusing the catalogue's publication boundary."""
from __future__ import annotations

import asyncio
from calendar import monthrange
from copy import deepcopy
from datetime import datetime, timezone
from functools import partial
import logging
from zoneinfo import ZoneInfo

import catalogue.filings as filings
import catalogue.organization as organization
from company_industries import display_sector
from company_catalog import COMPANY_SECTORS
from securities_catalog import get_securities_map
from server.company.financials import financial_series
from server.metrics import checked
from server.terminal import analytics, bank_ratios, cbu, histories
import dividends
import company_imports

logger = logging.getLogger(__name__)


def universe(*, all_filings=False):
    """One row per issuer. The filing screener includes bond-only issuers."""
    approved = company_imports.approved_metadata_map()
    securities = get_securities_map()
    stocks = {t for t, row in securities.items() if str(row.get("type") or "stock").lower() != "bond"}
    companies = filings.list_companies_with_stats()
    kinds = organization.filing_org_types(
        {t for c in companies for t in c.get('tickers') or [c['ticker']]} if all_filings else stocks)
    result = []
    for company in companies:
        tickers = company.get("tickers") or [company["ticker"]]
        if not all_filings and not set(tickers) & stocks:
            continue
        ticker = company["ticker"]
        reviewed = [approved[t] for t in tickers if t in approved]
        if reviewed and not any(bool(r.get("catalog_visible", 1)) for r in reviewed):
            continue
        imported = approved.get(ticker) or {}
        company = {**company, "company_name": imported.get("company_name") or company.get("company_name")}
        legacy = imported.get("sector") or COMPANY_SECTORS.get(ticker, "other")
        sector = display_sector(ticker, legacy, company.get("company_name"))
        kind = organization.resolve_kind(org_type=next((kinds[t] for t in tickers if kinds.get(t)), None),
                                         name=company.get("company_name"), sector=legacy)
        if not all_filings and kind == "financial" and any("micro" in str(kinds.get(t, "")) for t in tickers):
            continue
        result.append({**company, "name": company.get("company_name") or ticker, "sector": sector, "kind": kind,
                       "credit_metrics_applicable": organization.uses_credit_metrics(kind, company.get("company_name"))})
    return result


def class_row(ticker, security, listing, quotes):
    """One share class with its newest stored price, its registry count and
    the evidence whether it trades. Every page that sums a company's classes
    reads this row: the comparison built its own without that evidence, and
    an untraded preferred class (UZALP) left it no market value at all."""
    from server.market.board import _listing_to_stock
    from server.market.dates import _iso_trade_date
    listing = listing or {}
    row = {**security, **listing, "ticker": ticker}
    if listing:
        # The market board supplies the registry provenance and inactivity
        # evidence. Raw stored rows alone have neither, so an untraded
        # preferred class would incorrectly block the entire issuer's cap.
        row.update(_listing_to_stock(row))
    security_day = _iso_trade_date(security.get('last_trade_date'))
    listing_day = _iso_trade_date(row.get('last_trade_date'))
    if security_day and (not listing_day or security_day > listing_day) and analytics.number(security.get('last_price')) is not None:
        # An undated/older registry row is not evidence that a known
        # catalog trade never happened. Keep the newer price and date.
        row.update(last_price=security['last_price'], last_trade_date=security_day,
                   market_cap=security.get('market_cap'), market_cap_source=security.get('market_cap_source'))
    quote = (quotes or {}).get(str(row.get("isin") or "").upper()) or {}
    quote_day, row_day = _iso_trade_date(quote.get("trade_date")), _iso_trade_date(row.get("last_trade_date"))
    if quote_day and (not row_day or quote_day >= row_day) and analytics.number(quote.get("close_price")) is not None:
        row.update(last_price=quote["close_price"], last_trade_date=quote_day,
                   market_cap=quote.get('market_cap'), market_cap_source='openinfo_quote')
        if analytics.number(quote.get('shares_outstanding')) is not None and quote['shares_outstanding']>0:
            row['shares_outstanding']=quote['shares_outstanding']
    return row


def market_context():
    """Apply the market's share-class checks to the latest stored prices."""
    import catalogue.market_store as market
    import public_contract
    import fundamentals
    securities, listings = get_securities_map(), market.get_all_listings()
    quotes = market.get_all_quotes()
    classes = []
    for ticker, security in securities.items():
        if str(security.get("type") or "stock").lower() == "bond":
            continue
        row = class_row(ticker, security, listings.get(ticker), quotes)
        checked = public_contract.market_class_input(row)
        row["market_cap"] = checked["market_cap"] if checked["usable_for_issuer_cap"] else None
        row['market_input']=checked
        classes.append(row)
    result = {}
    registered = {}
    for ticker, entry in market._share_registry().items():
        isin = str(entry.get('isin') or '').upper()
        if isin.startswith('UZ7') and len(isin) == 12:
            registered.setdefault(isin[:8], {})[isin] = ticker
    for group in fundamentals.group_by_issuer(classes).values():
        observed = {str(c.get('isin') or '').upper() for c in group}
        expected = {isin: ticker for stem in {isin[:8] for isin in observed}
                    for isin, ticker in registered.get(stem, {}).items()}
        missing = sorted(expected[isin] for isin in expected.keys() - observed)
        cap = fundamentals.market_cap_issuer(group)
        consistent = fundamentals.share_count_consistency(group)['consistent']
        included = [c for c in group if c['market_input']['included_in_issuer_cap']]
        reason = ('DATA_CONFLICT' if not consistent else 'STALE_PRICE' if any(
            c['market_input']['calculation_status'] == public_contract.STALE_PRICE for c in included) else 'INCOMPLETE_MARKET_CAP')
        quote_dates = [c['market_input']['price_as_of'] for c in included]
        dated = bool(quote_dates) and all(quote_dates)
        for c in group:
            age = c['market_input']['price_age_days']
            value = cap.get('value') if consistent and not missing else None
            result[c['ticker']] = {'market_cap': value, 'market_cap_reason': None if value is not None else reason,
                'excluded_classes': cap.get('excluded_classes', []), 'missing_classes': missing,
                'first_quote_date': min(quote_dates) if dated else None,
                'last_quote_date': max(quote_dates) if dated else None,
                'price': c.get('last_price') if age is not None and 0 <= age <= c['market_input']['max_price_age_days'] else None,
                'market_date': c.get('last_trade_date'), 'isin': c.get('isin'),
                'share_type': 'preferred' if c.get('is_preferred') or c.get('share_type') == 'preferred' else 'ordinary'}
    return result


def _security_dividend(payments, context, *, today=None):
    share_type = context.get('share_type') or 'ordinary'
    resolutions = dividends.reviewed_decisions().get(context.get('isin'), ()) if share_type == 'ordinary' else ()
    return analytics.dividend(payments, context.get('price'), today=today, share_type=share_type, resolutions=resolutions)


def explain_missing(row, *, historical=False, historical_dividend=False):
    """Add source-specific reasons after market, dividend and CBU joins."""
    reasons = row.setdefault('metric_reasons', {})
    for key in ('pe', 'ep', 'pb'):
        if row.get(key) is None and reasons.get(key, {}).get('code') == 'MARKET_CAP_UNAVAILABLE':
            reasons[key] = {'code': 'HISTORICAL_MARKET_UNAVAILABLE' if historical else row.get('market_cap_reason') or 'MARKET_CAP_UNAVAILABLE'}
    if row.get('dy') is None:
        reasons['dy'] = {'code': 'HISTORICAL_MARKET_UNAVAILABLE' if historical or historical_dividend else
                        'PRICE_UNAVAILABLE' if row.get('price') is None else 'NO_RECENT_DIVIDEND'}
    for key in list(reasons):
        if row.get(key) is not None:
            reasons.pop(key)
    return row


BANK_FIELDS = {
    'main': ('assets_share_pct', 'loans_share_pct', 'equity_share_pct', 'deposits_share_pct'),
    'structure': ('household_loans_bn', 'company_loans_bn', 'household_deposits_bn', 'company_deposits_bn'),
}


def _cbu_ticker(banks, ticker, aliases):
    if ticker in banks:
        return ticker
    matches = set(aliases or ()) & banks.keys()
    return matches.pop() if len(matches) == 1 else None


def bank_metrics(bank):
    return {'cbu_' + field: analytics.number((bank.get(kind) or {}).get(field))
            for kind, fields in BANK_FIELDS.items() for field in fields}


async def screener(form="NSBU", scope="separate", year=None, *, peer_ticker=None, rv=False):
    """Share simultaneous identical reads, without retaining completed results.

    SQLite batches serialize across requests as well as across issuers. The
    state belongs to the running loop, so tests/app restarts cannot inherit a
    task or lock from a closed loop. Each consumer gets its own result object.
    """
    loop = asyncio.get_running_loop()
    state = getattr(loop, '_terminal_screener_reads', None)
    if state is None:
        state = {'lock': asyncio.Lock(), 'pending': {}}
        loop._terminal_screener_reads = state
    peer_ticker = peer_ticker.upper() if peer_ticker else None
    selection = {'peer_ticker': peer_ticker} if peer_ticker else {}
    rv = bool(rv and peer_ticker and year is None)
    if rv:
        selection['rv'] = True
    key = (form, scope, str(year) if year is not None else None, peer_ticker, rv)
    task = state['pending'].get(key)
    if task is None:
        async def build():
            try:
                async with state['lock']:
                    return await _screener_batch(form, scope, year, **selection)
            finally:
                state['pending'].pop(key, None)
        task = asyncio.create_task(build())
        state['pending'][key] = task
        # A disconnected sole waiter must not leave an unobserved exception.
        task.add_done_callback(lambda done: None if done.cancelled() else done.exception())
    return deepcopy(await asyncio.shield(task))


async def _screener_batch(form, scope, year, **selection):
    from catalogue.read_batch import scope as read_scope
    with read_scope():
        return await _screener(form, scope, year, **selection)


async def _history(ticker, form, scope):
    """An issuer's annual series. Kept for NSBU only: the version that says a
    kept one is still current covers no IFRS filing."""
    if form != "NSBU":
        return await financial_series(ticker, "annual", form, scope)
    key, state = ("series", ticker), await asyncio.to_thread(histories.version)
    data = histories.get(key, state)
    if data is None:
        data = await financial_series(ticker, "annual", form, None)
        histories.keep(key, state, data)
    return data


def read_reports(job):
    """Everything the market table reads from one issuer's reports, for
    `histories.keep`. Runs in a process of its own (server.parallel)."""
    from catalogue import read_batch
    ticker, kind, state = job
    with read_batch.scope():
        read_batch.get("catalogue_version", lambda: state)  # the state the caller read before any report
        row = analytics.snapshot(asyncio.run(_history(ticker, "NSBU", "separate")), kind=kind)
        if kind == "bank" and row.get("period") and row.get("assets") is not None and row.get("net_profit") is not None:
            try:
                bank_ratios._annual_report(ticker, row["period"], "separate")
            except Exception:  # noqa: BLE001 — the table asks again and says what is missing
                logger.warning("Bank annual report unavailable for %s", ticker, exc_info=True)
    return histories.of(ticker)


async def own_row(ticker, form="NSBU", scope="separate"):
    """The screener's answer with one issuer's row, for a reader of that row
    alone. It reads one history, so it does not queue behind a whole screener."""
    from catalogue.read_batch import scope as read_scope
    with read_scope():
        return await _screener(form, scope, only=ticker.upper())


async def _screener(form="NSBU", scope="separate", year=None, *, peer_ticker=None, rv=False, only=None):
    central_read = partial(cbu.context,year=year) if year is not None else cbu.context
    if peer_ticker:
        companies = await asyncio.to_thread(universe)
        base = next((c for c in companies if c['ticker'] == peer_ticker), None)
        # FV and RV compare only the same issuer type. Select before loading
        # histories so an industrial issuer never waits for unrelated banks.
        companies = [c for c in companies if c['kind'] == base['kind']] if base else []
        if rv and base and base['kind'] == 'bank':
            return await asyncio.to_thread(_current_bank_peers, base, companies, form, scope)
        market, central = {}, {'banks': {}}
        if companies:
            if base['kind'] == 'bank':
                market, central = await asyncio.gather(asyncio.to_thread(market_context), asyncio.to_thread(central_read))
            else:
                market = await asyncio.to_thread(market_context)
    else:
        companies, market, central = await asyncio.gather(asyncio.to_thread(universe), asyncio.to_thread(market_context), asyncio.to_thread(central_read))
        if only:
            companies = [c for c in companies if only in {c['ticker'], *(c.get('tickers') or [])}]
    # SQLite issuer reads contend across executor threads: the 65-issuer
    # production probe took 1.33s serialized versus 4.19s with six readers.
    semaphore = asyncio.Semaphore(1)

    async def load(company):
        ticker = company["ticker"]
        async with semaphore:
            try:
                data = await _history(ticker, form, scope)
            except Exception:
                logger.exception("Terminal history unavailable for %s", ticker)
                return {**company, **analytics.snapshot({}, kind=company["kind"], year=year),
                        "standard": form, "scope": scope, "issues": [{"code": "SOURCE_UNAVAILABLE"}], "years": []}
        context = market.get(ticker) or {}
        latest = max((p for p in data.get("periods", []) if len(str(p)) == 4), default=None)
        cap = context.get("market_cap") if year is None or str(year) == latest else None
        row = analytics.snapshot(data, kind=company["kind"], year=year, market_cap=cap)
        if company['kind'] == 'bank':
            async with semaphore:
                row = await asyncio.to_thread(bank_ratios.enrich, ticker, row, form, scope)
        if row.get("pb") is not None and row["pb"] > 10:
            from server.terminal import journal
            journal.emit("pb_high", ticker=ticker, standard=form, period=row["period"],
                         message="Проверить число акций: P/B > 10", details={"pb": row["pb"]},
                         dedupe_key=f"{ticker}:{form}:{scope}:{row['period']}:{context.get('market_date')}:{row['pb']}")
        bank = central["banks"].get(_cbu_ticker(central["banks"], ticker, company.get("tickers")), {}) if company["kind"] == "bank" else {}
        payments = await asyncio.to_thread(dividends.read_snapshot, ticker)
        dividend = _security_dividend(payments, context) if year is None else {"dy": None}
        return explain_missing({**company, **row, **context, "dy": dividend["dy"], "dividend": dividend,
                "cbu": bank, **bank_metrics(bank), "npl": (bank.get("npl") or {}).get("npl_pct"), "years": data.get("periods", []),
                "profit_history": analytics.values(data, "net_profit")}, historical=year is not None and str(year) != latest,
                               historical_dividend=year is not None)

    rows = await asyncio.gather(*(load(c) for c in companies))
    return {"ok": True, "rows": rows, "years": sorted({p for r in rows for p in r["years"] if len(str(p)) == 4}, reverse=True),
            "standard": form, "scope": scope, "deposit_rate": (central.get("deposit") or {}).get("value"),
            "deposit": central.get("deposit"), "sector_series": central.get("sector_series", {}),
            "as_of": datetime.now(timezone.utc).isoformat()}


def _current_bank_peers(base, companies, form, scope):
    from data_quality import held_public_periods
    from server.comparison import service as comparison

    now = datetime.now(ZoneInfo("Asia/Tashkent"))
    reporting_year = now.year
    standard = "IFRS" if form == "MSFO" else form
    period, period_end = None, None
    reporting_status = "MISSING_CURRENT_YEAR"
    years, rows = set(), []
    market = market_context()
    central = cbu.context(year=reporting_year)
    # Resolve the selected bank's period once, before reading any peers.
    for company in [base, *(c for c in companies if c["ticker"] != base["ticker"])]:
        ticker = company["ticker"]
        selected = ticker == base["ticker"]
        try:
            held = set().union(*(held_public_periods(alias, form) for alias in company.get("tickers") or [ticker]))
            series, published = comparison.read_statement_series(ticker, standard, scope)
            if standard == "NSBU":
                series = checked.series(series, checked.record_for(ticker))
            years.update(p for p in series if p not in held and len(p) == 4 and p.isdigit() and int(p) < reporting_year)
            if selected:
                period, period_end = _latest_bank_interim(ticker, standard, scope, series, held, now.date())
            if not period or period in held:
                continue
            context = market.get(ticker) or {}
            row = _bank_interim_snapshot(ticker, form, scope, period, series, published, held, context)
            if row is None:
                continue
            bank_ratios.enrich_interim(company, row, published, held, period_end)
            bank = central["banks"].get(_cbu_ticker(central["banks"], ticker, company.get("tickers")), {})
            dividend = _security_dividend(dividends.read_snapshot(ticker), context)
            rows.append(explain_missing({**company, **row, **context, "dy": dividend["dy"], "dividend": dividend,
                                         "cbu": bank, **bank_metrics(bank), "npl": (bank.get("npl") or {}).get("npl_pct")}))
            if selected:
                reporting_status = "AVAILABLE"
        except Exception:
            logger.exception("Terminal interim statements unavailable for %s", ticker)
            if selected:
                period, period_end = None, None
                reporting_status = "SOURCE_UNAVAILABLE"
    return {"ok": True, "rows": rows, "years": sorted(years, reverse=True),
            "period": period, "reporting_year": reporting_year, "reporting_status": reporting_status,
            "standard": form, "scope": scope,
            "sector_series": central.get("sector_series", {}), "as_of": now.isoformat()}


def _latest_bank_interim(ticker, standard, scope, series, held, today):
    from server.comparison.service import exact_statement

    # The current calendar year can only have completed interim periods.
    for quarter in (3, 2, 1):
        period = f"{today.year}Q{quarter}"
        month = quarter * 3
        end = today.replace(month=month, day=monthrange(today.year, month)[1])
        if end >= today or period in held:
            continue
        current, _ = exact_statement(ticker, period, standard, scope, series)
        if current:
            return period, end.isoformat()
    return None, None


def _bank_interim_snapshot(ticker, form, scope, period, series, published, held, market):
    from server.comparison import service as comparison

    standard = "IFRS" if form == "MSFO" else form
    current, _ = comparison.exact_statement(ticker, period, standard, scope, series)
    if not current:
        return None
    year, quarter = int(period[:4]), period[4:]
    references = [str(year - 1), *(f"{year - n}{quarter}" for n in (1, 3, 5))]
    statements = {period: current}
    for p in references:
        if p not in held:
            statements[p], _ = comparison.exact_statement(ticker, p, standard, scope, series)
    fields = {key: {"values": {p: comparison.money(statement.get(field)) for p, statement in statements.items()}}
              for key, field in (("net_profit", "net_income"), ("total_equity", "total_equity"), ("total_assets", "total_assets"))}
    source = comparison.statement_source(ticker, period, standard, scope, published)
    data = {"standard": form, "scope": scope, "period_basis": "cumulative_ytd",
            "series": fields, "period_sources": {period: source}}
    return analytics.snapshot(data, kind="bank", year=period, market_cap=market.get("market_cap"))


async def issuer(ticker, form="NSBU", scope="separate"):
    from catalogue.read_batch import scope as read_scope
    with read_scope():
        return await _issuer(ticker, form, scope)


async def _issuer(ticker, form, scope):
    annual, quarterly, kind, index = await asyncio.gather(
        financial_series(ticker, "annual", form, scope if form == "MSFO" else None),
        financial_series(ticker, "quarterly", form, scope if form == "MSFO" else None),
        asyncio.to_thread(organization.organization_kind, ticker),
        asyncio.to_thread(filings.get_company_index, ticker))
    from financial_analysis.sector_templates import resolve_template
    template = resolve_template(index or {}, {"fund": "investment_fund", "industry": "non_financial"}.get(kind, kind))
    from server.currency import history
    central, fx, market, payments = await asyncio.gather(asyncio.to_thread(cbu.context), asyncio.to_thread(history.cached_usd),
                                                  asyncio.to_thread(market_context), asyncio.to_thread(dividends.read_snapshot, ticker))
    context = market.get(ticker) or {}
    snap = {**analytics.snapshot(annual, kind=kind, market_cap=context.get("market_cap")), **context}
    snap["credit_metrics_applicable"] = organization.uses_credit_metrics(kind, (index or {}).get("company_name"))
    snap = await asyncio.to_thread(bank_ratios.enrich, ticker, snap, form, scope)
    payment = _security_dividend(payments, context)
    snap["dy"] = payment["dy"]
    explain_missing(snap)
    cbu_ticker = _cbu_ticker(central['banks'], ticker, (index or {}).get('tickers')) if kind == 'bank' else None
    bank_history = await asyncio.to_thread(cbu.monthly_bank_history, cbu_ticker) if cbu_ticker else []
    growth = []
    if snap["period"]:
        for field in ("net_profit", "net_revenue", "total_assets"):
            series = annual.get("series", {}).get(field) or {}
            labels = {key: series[key] for key in ("label_ru", "label_uz", "label_en") if series.get(key)}
            for years in (3, 5):
                rates = analytics.growth(series.get("values", {}), snap["period"], years,
                                         inflation=central.get("inflation"), fx=fx)
                growth.append({"field": field, **labels, **rates})
    return {"ok": True, "ticker": ticker, "snapshot": snap, "growth": growth,
            "quarters": analytics.quarters(quarterly), "template": template, "deposit": central.get("deposit"), "dividend":payment,
            "cbu": central["banks"].get(cbu_ticker, {}), "cbu_history":bank_history, "sector": central.get("sector", {}), "sector_series":central.get("sector_series", {}),
            "macro_sources": {"inflation": cbu.INFLATION_URL, "fx": "https://cbu.uz/ru/arkhiv-kursov-valyut/"}}


async def reconciliation(ticker, scope="separate"):
    left, right = await asyncio.gather(financial_series(ticker, "annual", "NSBU"),
                                        financial_series(ticker, "annual", "MSFO", scope))
    return {"ok": True, "ticker": ticker, **analytics.reconcile(left, right)}

def filing_market_context():
    from catalogue.read_batch import get
    return get('filing_market_context', market_context)


def _issuer_price_to_book(report, market):
    """Latest separate equity is attributable to all of the issuer's share classes."""
    if report.get('status') not in {'available', 'stale'} or market.get('excluded_classes'):
        return None
    published = str((report.get('sources') or [{}])[0].get('publication_date') or '')[:10]
    earliest = market.get('first_quote_date')
    end = report.get('financial_as_of')
    if not end or not published or not earliest or not end <= published <= earliest:
        return None
    values = {analytics.number(f.get('value')) for f in report.get('verified_facts', [])
              if f.get('verification_status') == 'verified' and f.get('period') == report.get('period')
              and f.get('metric_code') == 'total_equity' and f.get('unit_normalized') == 'thousand UZS'}
    cap = analytics.number(market.get('market_cap'))
    if len(values) != 1 or not cap or cap <= 0:
        return None
    equity = values.pop()
    if equity is None or equity <= 0:
        return None
    return {'value':cap / (equity * 1000), 'unit':'ratio', 'market_as_of':market['last_quote_date'],
            'first_quote_date':earliest, 'market_cap_uzs':cap, 'equity_thousand_uzs':equity}



def _issuer_book_at_quote(issuer, report, market):
    current = _issuer_price_to_book(report, market)
    if current is not None:
        return current
    from issuer_financials import period_end
    from financial_columns.source_store import CONSOLIDATED_TITLE
    from catalogue.sources import cached_report_excel_data
    from sector_report_service import sector_report, public_report

    quote = market.get('first_quote_date')
    published = str((report.get('sources') or [{}])[0].get('publication_date') or '')[:10]
    if (not quote or not quote < published or market.get('excluded_classes')
            or not market.get('market_cap') or not report.get('financial_as_of')):
        return None
    candidates = {}
    for filing in filings.get_company_reports(issuer['ticker']):
        if (filing.get('report_form') != 'NSBU' or filing.get('scope') not in (None, 'separate')
                or CONSOLIDATED_TITLE.search(filing.get('title') or '') or not filing.get('excel_url')):
            continue
        year, quarter = filing.get('year'), filing.get('quarter')
        period = f'{year}Q{quarter}' if quarter else str(year)
        end = period_end(period)
        date = str(filing.get('published_at') or '')[:10]
        if end and end < report['financial_as_of'] and end <= date <= quote:
            candidates.setdefault((end, period), set()).add(date)
    if not candidates:
        return None
    end, period = max(candidates)
    prior = public_report(sector_report(issuer, 'nsbu', period, 'separate', 'ru', persist=False,
                                        source_reader=cached_report_excel_data))
    if (prior.get('financial_as_of') != end or prior.get('period') != period or prior.get('scope') != 'separate'
            or prior.get('standard') != 'nsbu' or str(prior.get('issuer', {}).get('id')) != str(issuer['id'])):
        return None
    publication = str((prior.get('sources') or [{}])[0].get('publication_date') or '')[:10]
    if publication not in candidates[(end, period)]:
        return None
    historical = _issuer_price_to_book(prior, market)
    if historical is not None:
        return {'value': None, 'unit': 'ratio', 'last_verified': {**historical, 'period_end': end,
                                                                  'publication_date': publication}}


def _independent_ordinary_eps(company, report):
    from data_quality import held_public_periods
    from financial_ingestion.investor_eps import official_eps

    instrument = report.get('instrument') or {}
    end = report.get('financial_as_of')
    cutoff = instrument.get('valuation_as_of')
    if (instrument.get('instrument_type') != 'ordinary_share' or not end or not cutoff
            or not company.get('org_id') or str(report['issuer']['id']) != str(company['org_id'])):
        return None
    filing = official_eps(company['org_id'], end, cutoff, report['scope'])
    if filing and all(filing['period'] not in held_public_periods(alias, 'MSFO')
                      for alias in company.get('tickers') or [company['ticker']]):
        return {'value': None, 'other_filing': filing}


def filing_metrics(scope, period, search, offset, limit):
    """Page visible issuers before reading their filings."""
    from catalogue.read_batch import scope as read_scope
    from catalogue.sources import cached_report_excel_data
    from financial_analysis.report_investor_metrics import SHARE_METRICS, historical_ebit
    from financial_columns.service import filing_ebit, filing_roce
    from issuer_financials import period_end, resolve_issuer
    from sector_report_service import public_report, sector_report
    with read_scope():
        query = search.strip().casefold()
        companies = sorted((c for c in universe(all_filings=True) if query in (' '.join(c.get('tickers') or [c['ticker']]) + ' ' + (c.get('name') or '')).casefold()),
                           key=lambda c:c['ticker'])
        market = {}
        if not period and scope == 'separate' and companies[offset:offset + limit]:
            try:
                market = filing_market_context()
            except Exception:
                logger.warning('Filing screener market data unavailable', exc_info=True)
        rows = []
        for company in companies[offset:offset + limit]:
            ticker = company['ticker']
            item = {'ticker':ticker, 'period':None, 'metrics':{}, 'status':'no_source'}
            try:
                item['period'], item['metrics']['roce'] = filing_roce(company, period_end(period), scope, period)
                if item['metrics']['roce'].get('value') is not None:
                    item['status'] = 'available'
                issuer = resolve_issuer(ticker)
                report = public_report(sector_report(issuer, 'nsbu', item['period'] or period, scope, 'ru', persist=False,
                                                     source_reader=cached_report_excel_data))
                if (report.get('scope') == scope and report.get('standard') == 'nsbu'
                        and (not item['period'] or report.get('period') == item['period'])):
                    item.update(period=report.get('period'), status=report.get('status') if item['status'] != 'available' else item['status'])
                    item['metrics'].update({r['metric_code']: {k:r.get(k) for k in
                        ('value','raw_result','unit','calculation_status','reason_code','missing_inputs','market_as_of','first_quote_date','other_filing',
                         'annualization_factor','forecast_horizon_end','forecast_published_at')}
                        for r in report['ratios'] if r['metric_code'] in SHARE_METRICS | {'ebit', 'issuer_pe_ttm'}})
                    if report.get('status') in {'quality_blocked', 'no_source'} and 'eps_basic' not in item['metrics']:
                        eps = _independent_ordinary_eps(company, report)
                        if eps:
                            item['metrics']['eps_basic'] = eps
                    if item['metrics'].get('ebit', {}).get('value') is None:
                        ebit = filing_ebit(company, report)
                        if ebit is None and not period:
                            ebit = historical_ebit(report, company)
                        if ebit is not None:
                            item['metrics']['ebit'] = ebit
                    if ticker in market:
                        issuer_pb = _issuer_book_at_quote(issuer, report, market[ticker])
                        if issuer_pb is not None:
                            item['metrics']['issuer_price_to_book'] = issuer_pb
                    for r in report['ratios']:
                        if r.get('last_verified') and r['metric_code'] in item['metrics']:
                            item['metrics'][r['metric_code']]['last_verified'] = {
                                k:r['last_verified'][k] for k in ('value','raw_result','period_start','period_end','market_as_of')
                                if k in r['last_verified']}
                elif (report.get('standard') == 'ifrs' and report.get('scope') == scope
                      and report.get('issuer', {}).get('organization_type') == 'investment_fund_ifrs_annual'
                      and str(report['issuer'].get('id')) == str(company.get('org_id'))):
                    from fund_analysis import interim_filing_metrics, reported_eps
                    item['metrics'].update(interim_filing_metrics(report['issuer'], scope, market.get(ticker, {}), period))
                    audited = reported_eps(report) if report.get('period') == (period or item['period']) else None
                    if audited:
                        item['metrics']['eps_basic'] = {'value': None, 'other_filing': audited}
            except Exception:
                logger.warning('Filing indicators unavailable for %s', ticker, exc_info=True)
                if item['status'] != 'available':
                    item['status'] = 'source_unavailable'
            rows.append(item)
    return {'rows':rows,'total':len(companies),'scope':scope,'standard':'NSBU'}
