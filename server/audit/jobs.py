from __future__ import annotations

from company_catalog import COMPANY_SECTORS
from typing import Any
from catalogue import filings
import asyncio
import bonds
import formulas
import fundamentals
import heatmap
import instruments
import invariants
import json
import os
import provenance
import server.http as http
import server.market.history as market_history
import server.market.valuations as market_valuations
import server.settings as settings
from server.metrics import warned
import threading
import time


async def _audit_context(with_history: int = 0):
    """Assemble everything the auditor looks at (ТЗ v1.3 §12).

    Raw sources AND what the API currently publishes — the auditor's whole
    method is to recompute the first and compare against the second.
    """
    inputs = await market_valuations._market_inputs()
    catalog = await asyncio.to_thread(_catalog, inputs)

    # XSC-03 needs the same security's absolute block under every period button.
    # History is expensive, so it is sampled unless explicitly asked for.
    history: dict[str, list] = {}
    active = [i for i in catalog["items"] if i["is_active"] and i["isin"]][:int(with_history)] if with_history else []
    for item in active:
        try:
            data = await market_history._full_history(item["isin"])
        except Exception:  # noqa: BLE001 — one unreachable series is a finding, not a crash
            continue
        history[item["ticker"]] = data.get("points") or []
    return await asyncio.to_thread(_assemble, inputs, catalog, history)


def _catalog(inputs: dict[str, Any]) -> dict[str, Any]:
    return instruments.build_catalog(
        securities=inputs["securities"], board=inputs["board"], listings=inputs["listings"],
        financials=inputs["financials"], ratios=inputs["ratios"], sectors=COMPANY_SECTORS)


def _assemble(inputs: dict[str, Any], catalog: dict[str, Any], history: dict[str, list]):
    """What is calculated and read from storage. Blocking: hundreds of reads."""
    from audit import checks
    from audit.checks import AuditContext

    multiples = warned.without(market_valuations._multiples_payload(inputs))
    map_payload = heatmap.build_heatmap(inputs["board"], inputs["securities"],
                                        inputs["stats"], inputs["trade_date"])
    cap = fundamentals.market_capitalisation(inputs["board"], inputs["securities"])
    board = inputs["board"]
    traded = [r for r in board if (formulas.to_number(r.get("trade_count")) or 0) > 0
              or (formulas.to_number(r.get("volume")) or 0) > 0]
    up = down = flat = 0
    for row in traded:
        change = heatmap.day_change(formulas.to_number(row.get("last_price")),
                                    formulas.to_number(row.get("close_price")))
        if change is None:
            continue
        up += change > 0.05
        down += change < -0.05
        flat += -0.05 <= change <= 0.05
    summary = {"instruments": len(board), "traded_today": len(traded), "up": up, "down": down,
               "flat": flat, "market_cap": cap,
               "turnover_today": sum((formulas.to_number(r.get("volume")) or 0) for r in traded),
               "trades_today": sum((formulas.to_number(r.get("trade_count")) or 0) for r in traded)}

    metrics_by_period = {
        ticker: {months: formulas.company_metrics(points, months=months)["absolute"]
                 for months in (1, 3, 6, 12, 36, 60)}
        for ticker, points in history.items()
    }

    references, coupons = provenance.bond_references(), provenance.bond_coupons()
    bond_board = bonds.build_bond_board(board, inputs["securities"], references, coupons)
    catalog_reports = provenance.summary()
    source_reports = [provenance.report(r["id"]) or r
                      for r in provenance.queue(200)]

    filed, calculated = _statements(), _calculations(multiples, inputs["financials"])
    compared = _bank_table(filed or {})
    return AuditContext(
        board=board, securities=inputs["securities"], financials=inputs["financials"],
        ratios=_settled_ratios(inputs["ratios"], _records()), listings=inputs["listings"], stats=inputs["stats"],
        history=history, published_multiples=multiples["items"], published_map=map_payload,
        published_summary=summary, published_catalog=catalog,
        published_metrics_by_period=metrics_by_period,
        published_ma_windows=formulas.company_metrics([], months=12)["ma_windows"],
        published_bonds=bond_board["items"],
        bond_references=references,
        bond_coupons=coupons,
        published_catalog_reports=catalog_reports,
        source_reports=source_reports,
        parse_queue=provenance.queue(1000),
        statements=filed or {},
        calculations=calculated or {},
        bank_table=compared or {},
        unjudged=frozenset().union(*(rules for read, rules in ((filed, checks.ON_STATEMENTS | checks.ON_BANK_TABLE), (calculated, checks.ON_CALCULATIONS), (compared, checks.ON_BANK_TABLE)) if read is None)),
    )


def _records() -> dict[str, dict]:
    """The unified records, none under the old calculation."""
    from catalogue import switches
    from server.metrics import base

    try:
        return base.read() if switches.unified() else {}
    except Exception:  # noqa: BLE001
        http.logger.exception("unified records unavailable to the audit")
        return {}


def _settled_ratios(ratios: dict[str, dict], records: dict[str, dict]) -> dict[str, dict]:
    """The indicator feed's rows with the checked balance lines of their own day,
    as every table that shows them has it (server.metrics.checked). The feed is
    not rewritten when a filing is put right, so against its raw amount a
    corrected report «disagreed» forever (TNBN)."""
    from server.metrics.refused import end_of

    out = dict(ratios or {})
    for ticker, row in (ratios or {}).items():
        held, periods = (records.get(ticker) or {}).get("checked") or {}, (row or {}).get("periods") or {}
        laid = {field: value * 1000 for field in ("total_assets", "total_equity")  # the lines are thousands, the row sums
                if row.get(field) is not None and (value := (held.get(end_of(periods.get(field))) or {}).get(field)) is not None}
        if laid:
            out[ticker] = {**row, **laid}
    return out


def _bank_table(filed: dict[str, dict]) -> dict[str, Any] | None:
    from server.audit import review

    try:
        return review.compared_banks(filed)
    except Exception:  # noqa: BLE001
        http.logger.exception("outside bank table unavailable")
        return None


def _calculations(multiples: dict[str, Any], financials: dict[str, Any]) -> dict[str, Any] | None:
    """What every page shows of the unified calculation; unreadable, its rules
    have nothing to check and the rest of the audit goes on."""
    try:
        from server.audit import surfaces

        return surfaces.collect(multiples, financials, pages=True)
    except Exception:  # noqa: BLE001
        http.logger.exception("published calculations unavailable")
        return None


def _statements():
    """Every filed period's balance totals for FIN-01; an unreadable statement
    store leaves the rule nothing to check rather than failing the run."""
    try:
        from server.audit import review, statements

        found = statements.collect()
    except Exception:  # noqa: BLE001
        http.logger.exception("audit statements unavailable")
        return None
    try:  # the run's summary only: failing to keep it must not empty the run
        filings.set_state(review.CHECKED_KEY, json.dumps(statements.checked(found)))
    except Exception:  # noqa: BLE001
        http.logger.exception("audit summary not kept")
    return found


_audit_lock = threading.Lock()


_audit_last_started = 0.0


_AUDIT_MIN_INTERVAL = 120.0


# One audit at a time: two at once would both insert the same new finding.
_audit_turn = asyncio.Lock()


# The scheduled audits not finished yet: the running one and the one after it.
_audit_tasks: set[asyncio.Task] = set()


# Set while an audit is asked for and has not begun to read; setting the event begins it early.
_audit_waiting: asyncio.Event | None = None


async def run(trigger: str, *, with_history: int = 0, trace: Any = None, begun: Any = None, **scope: Any) -> dict[str, Any]:
    """Audit what is stored and published now; `scope` narrows the rules.

    Only the waiting happens on the event loop. That loop serves every page of
    the site, and an audit reads every issuer's statements and writes its findings.
    """
    from audit import run_audit

    async with _audit_turn:
        if begun:
            begun()
        ctx = await _audit_context(with_history)
        if trace:
            trace.step("context", instruments=len(ctx.board),
                       published=len(ctx.published_multiples), history=len(ctx.history))
        report = await asyncio.to_thread(run_audit, ctx, trigger=trigger, **scope)
    await _prepare_report_gaps()
    return report


# Finding out whether the file is behind takes a few queries; the file itself is
# built in a thread of its own, and nobody waits for it here.
_GAPS_CHECK_S = 30


async def _prepare_report_gaps() -> None:
    """Have the administrator's list of report faults ready after an audit. The
    switch is the one of every background preparation (server.lifecycle)."""
    if os.getenv("CATALOG_WARM", "1") != "1":
        return
    try:
        from server.audit import report_gaps_xlsx

        await asyncio.wait_for(asyncio.to_thread(report_gaps_xlsx.prepare), _GAPS_CHECK_S)
    except Exception:  # noqa: BLE001 — the audit stands without the file
        http.logger.exception("list of report faults not prepared")


def _schedule_audit(trigger: str, insist: bool = False) -> bool:
    """Run the auditor after a data load, in the background (ТЗ v1.3 §12.7).

    The check is worth having precisely because data changes without anyone
    looking, so it fires on the load rather than on a person remembering. It
    never blocks the ingest that triggered it and never raises into it: a failed
    audit is a failed audit, not a failed collection. A load during an audit, or
    within the pause after one began, is audited next, never left out: figures an
    older finding withholds would stay off the page until some later load (CBSK).
    More of them share that one, since it reads what is stored then.
    `insist` is a person's decision: it is audited however recent the last one.
    """
    global _audit_waiting
    if not settings.FEATURE_FLAGS.get("audit_v1", True):
        return False
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return False
    with _audit_lock:
        if _audit_waiting is not None:
            if insist:
                _audit_waiting.set()
            return False
        wake = _audit_waiting = asyncio.Event()
    pause = 0.0 if insist else _audit_last_started + _AUDIT_MIN_INTERVAL - time.time()

    def _begun() -> None:
        global _audit_last_started, _audit_waiting
        _audit_last_started, _audit_waiting = time.time(), None

    async def _go() -> None:
        if pause > 0:
            try:
                await asyncio.wait_for(wake.wait(), pause)
            except asyncio.TimeoutError:
                pass
        try:
            report = await run(trigger, begun=_begun)
            http.logger.info("audit after %s: %s, blocking=%d", trigger, report["status"],
                        report["summary"]["blocking"])
        except Exception:  # noqa: BLE001 — never propagate into the ingest path
            http.logger.exception("scheduled audit after %s failed", trigger)
        try:
            # The invariant report is the fourth level of testing and belongs on
            # the same trigger: both answer "is what we just loaded sane?", and
            # an empty report is the only normal outcome for either.
            report = await _run_invariants()
            level = http.logger.warning if not report["ok"] else http.logger.info
            level("invariants after %s: %d finding(s), ok=%s", trigger,
                  len(report["findings"]), report["ok"])
        except Exception:  # noqa: BLE001
            http.logger.exception("scheduled invariants after %s failed", trigger)

    task = loop.create_task(_go())
    _audit_tasks.add(task)

    def _done(done: asyncio.Task) -> None:
        global _audit_waiting
        _audit_tasks.discard(done)
        if _audit_waiting is wake:  # stopped before it began: the next load must not wait for it
            _audit_waiting = None
    task.add_done_callback(_done)
    return True


async def _run_invariants() -> dict[str, Any]:
    """The fourth level of testing (ТЗ §11.5), on this morning's data."""
    return await asyncio.to_thread(_invariants, await market_valuations._market_inputs())


def _invariants(inputs: dict[str, Any]) -> dict[str, Any]:
    payload = warned.without(market_valuations._multiples_payload(inputs))
    map_payload = heatmap.build_heatmap(inputs["board"], inputs["securities"],
                                        inputs["stats"], inputs["trade_date"])
    catalog = _catalog(inputs)
    cap = fundamentals.market_capitalisation(inputs["board"], inputs["securities"])
    return invariants.run([
        ("multiples_agree", lambda: invariants.check_multiples_agree_across_classes(
            payload["by_issuer"])),
        ("multiples_in_range", lambda: invariants.check_multiples_in_range(payload["items"])),
        ("statements_suppressed", lambda: invariants.check_invalid_statements_are_suppressed(
            payload["items"])),
        ("market_map", lambda: invariants.check_map(map_payload)),
        ("catalog", lambda: invariants.check_catalog(catalog)),
        ("market_cap", lambda: invariants.check_market_cap(cap)),
    ])
