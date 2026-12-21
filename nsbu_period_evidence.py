"""Date an NSBU annual filing by the figures it shares with filings of known year.

Openinfo stamps many annual filings with the day they were approved or
submitted, not the year-end they report, so the stamp cannot date them. The
filing itself can: its balance sheet opens with the previous year's closing
balance, and its income statement repeats the previous year's figures. When
those columns equal, line by line, a filing whose year is known, they place
this one in the year after it (or before it, read the other way round).

Each link is one comparison of two columns:

- ``opening``: this filing's opening balance is a known year's closing, so
  this filing reports the year after it;
- ``closing``: this filing's closing balance is a known year's opening, so it
  reports the year before it;
- ``prior_year``: this filing's prior-year income column is a known year's
  current one, so it reports the year after it;
- ``next_prior``: this filing's current income column is the prior-year column
  of a known year, so it reports the year before it;
- ``quarter_opening``: this filing's closing balance is the opening balance of a
  dated first-quarter filing, so it reports the year before that quarter. Bank
  annuals print one column only, so this is their only link;
- ``same_year``: this filing's closing balance and income are a known filing's
  own, so it is a copy or revision of that year.

A year is accepted only when every link that holds names it, it is not after
the filing's publication, and no consistent filing already holds it. Anything
else leaves the filing unresolved, with the reason. Nothing here fetches.

A stamp can also be wrong and still look like a year: Mikrokreditbank's annual
334 is stamped 2024-01-01 and listed as 2024, but its closing balance is the
opening of the bank's first quarter of 2024. A stated year is contradicted when
every link that holds names one other year and comes from a filing whose own
date is not itself in question; the filing is then dated like an undated one.
A reviewed year is never contradicted.
"""
from __future__ import annotations

from datetime import date, datetime
from typing import Any, Iterable

# Thousand UZS. Filers print one decimal or round to whole thousands, and a
# column copied between two filings differs by at most that rounding.
TOLERANCE = 1.0
# A link holds when at least MIN_LINES of the lines it can compare agree and
# they are at least MIN_SHARE of those lines. Calibrated on the annual and
# quarterly listings of the 63 local issuers that have them (2026-12): of
# 16,327 comparisons between filings of different years, 13 reach a fifth of
# their lines, and each is a mislabelled annual or quarter, a copy, or a
# quarter reprinting an old opening balance; of 1,360 between consecutive
# years, 1,207 pass and 72 more fall between a fifth and a half (restated
# years). Leaving each of 559 catalogued annuals undated in turn,
# 394 are dated back to their year, 164 refused, and the one other answer is
# Mikrokreditbank's mislabelled 334 below.
MIN_LINES = 5
MIN_SHARE = 0.5

# A balance column's two totals: «Всего по активу» and «Всего по пассиву»
# (form 1, lines 400 and 780), an insurer's 490 and 1200, a bank's «14. Итого
# активов» and «31. Итого обязательств и собственного капитала», by the
# listing's title ids. A column is evidence only when both are stated and add
# up: CBSK's 2021 annual (3871) types its closing assets and equity a hundred
# times over, 13 860 612 300 against a passive total of 138 606 123, and a
# figure in units nobody can name cannot place another filing in a year. In
# the local listings 2% of columns fail this (2026-12).
BALANCE_TOTALS = ((74, 119), (351, 429), (208, 234))

FORWARD = {"opening": 1, "prior_year": 1, "closing": -1, "next_prior": -1,
           "quarter_opening": -1, "same_year": 0}


def _number(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _published(value: Any) -> date | None:
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00")).date()
    except (TypeError, ValueError):
        return None


def statement(record: dict, *, income: dict | None = None, year: int | None = None,
              quarter: int = 0, published_at: Any = None, basis: str | None = None) -> dict:
    """The columns of one Openinfo accounting-report listing record.

    ``record`` is the balance sheet (form 1) and ``income`` the matching
    income statement (form 2). A form 1 line carries ``value1`` (opening) and
    ``value2`` (closing); a form 2 line ``value1``/``value2`` (prior year) and
    ``value3``/``value4`` (this year). A bank's annual prints only ``value``.
    """
    opening, closing, prior, current = {}, {}, {}, {}
    for line in (record or {}).get("accounting_report") or []:
        key = line.get("title_id")
        if key is None:
            continue
        if "value2" in line:
            opening[key], closing[key] = _number(line.get("value1")), _number(line.get("value2"))
        else:
            closing[key] = _number(line.get("value"))
    for line in (income or {}).get("accounting_report") or []:
        key = line.get("title_id")
        if key is None:
            continue
        if "value4" in line:
            for side, a, b in (("i", "value1", "value3"), ("e", "value2", "value4")):
                prior[(key, side)], current[(key, side)] = _number(line.get(a)), _number(line.get(b))
        else:
            current[(key, "v")] = _number(line.get("value"))
    opening, closing = (column if _adds_up(column) else {} for column in (opening, closing))
    return {"id": str((record or income or {}).get("id") or ""), "year": year, "quarter": quarter,
            "published": _published(published_at), "basis": basis,
            "opening": opening or None, "closing": closing or None,
            "prior": prior or None, "current": current or None}


def _adds_up(column: dict) -> bool:
    """Whether a balance column states both its totals and they agree, to the
    tolerance the page holds a balance to (catalogue.fields.balance_mismatch)."""
    from catalogue.fields import balance_mismatch

    for assets, funding in BALANCE_TOTALS:
        if assets in column or funding in column:
            stated = column.get(assets), column.get(funding)
            return all(stated) and not balance_mismatch(stated[0], stated[1], 0.0)
    return False


def agreement(values: dict | None, anchor: dict | None, moved: dict | None = None) -> tuple[int, int]:
    """(lines that agree, lines compared) between two columns.

    A line is compared when both columns state it and either is nonzero. With
    ``moved`` (the anchor's other column), a line the anchor carried unchanged
    through its own period is skipped: a share capital that never changes says
    nothing about which year follows which.
    """
    if not values or not anchor:
        return 0, 0
    agree = compared = 0
    for key, theirs in anchor.items():
        ours = values.get(key)
        if ours is None or theirs is None or (ours == 0 and theirs == 0):
            continue
        if moved is not None:
            other = moved.get(key)
            if other is None or abs(other - theirs) <= TOLERANCE:
                continue
        compared += 1
        agree += abs(ours - theirs) <= TOLERANCE
    return agree, compared


def holds(agree: int, compared: int) -> bool:
    return agree >= MIN_LINES and agree >= MIN_SHARE * compared


def links(target: dict, anchor: dict) -> list[dict]:
    """Every comparison between ``target`` and a filing of known period."""
    out = []
    def add(kind, pair):
        agree, compared = pair
        if compared:
            out.append({"kind": kind, "anchor": anchor["id"], "anchor_year": anchor["year"],
                        "anchor_quarter": anchor.get("quarter") or 0,
                        "year": anchor["year"] + FORWARD[kind], "lines": agree, "compared": compared,
                        "holds": holds(agree, compared)})
    if anchor.get("quarter"):
        if anchor["quarter"] == 1:
            add("quarter_opening", agreement(target["closing"], anchor["opening"], anchor["closing"]))
        return out
    add("opening", agreement(target["opening"], anchor["closing"], anchor["opening"]))
    add("closing", agreement(target["closing"], anchor["opening"], anchor["closing"]))
    add("prior_year", agreement(target["prior"], anchor["current"]))
    add("next_prior", agreement(target["current"], anchor["prior"]))
    # A copy repeats both statements; a balance alone may stand still.
    same = agreement(target["closing"], anchor["closing"], anchor["opening"])
    if not anchor["opening"]:
        same = agreement(target["closing"], anchor["closing"])
    income = agreement(target["current"], anchor["current"])
    if same[1] or income[1]:
        agree, compared = same[0] + income[0], same[1] + income[1]
        out.append({"kind": "same_year", "anchor": anchor["id"], "anchor_year": anchor["year"],
                    "anchor_quarter": 0, "year": anchor["year"], "lines": agree, "compared": compared,
                    "holds": holds(*same) and (not income[1] or holds(*income))})
    return out


def _judge(target: dict, anchors: Iterable[dict], latest_year: int) -> dict:
    found = [link for anchor in anchors if anchor.get("quarter") or anchor["id"] != target["id"]
             for link in links(target, anchor)]
    evidence = [link for link in found if link["holds"]]
    years = sorted({link["year"] for link in evidence})
    if not years:
        return {"year": None, "reason": "no filing of known year shares its figures", "evidence": []}
    if len(years) > 1:
        return {"year": None, "reason": "its figures continue more than one year: "
                + ", ".join(map(str, years)), "evidence": evidence}
    year = years[0]
    if any(link["kind"] == "same_year" for link in evidence):
        return {"year": None, "reason": f"it repeats the filing for {year}", "evidence": evidence}
    published = target.get("published")
    if year > latest_year or (published is not None and published <= date(year, 12, 31)):
        return {"year": None, "reason": f"its figures continue {year}, which had not ended "
                "when it was published", "evidence": evidence}
    return {"year": year, "reason": None, "evidence": evidence}


def infer_years(annuals: list[dict], quarters: Iterable[dict] = (), *, today: date | None = None) -> dict[str, dict]:
    """Date each annual whose ``year`` is None from the figures it shares.

    ``annuals`` are :func:`statement` results; those with a year are the
    anchors. A filing dated here anchors the others in turn, so a run of
    mis-stamped years is dated from one known end. Returns, for each undated
    filing, ``{"year", "reason", "evidence"}``; ``year`` is None when the
    evidence is missing, conflicting, or names a year another filing holds.
    """
    latest_year = (today or date.today()).year - 1
    quarters = [q for q in quarters if q.get("year") and q.get("quarter")]
    contradicted = _contradicted([a for a in annuals if a.get("year")], quarters)
    annuals = [{**a, "year": None, "stated_year": a["year"]} if a["id"] in contradicted else a
               for a in annuals]
    known = [a for a in annuals if a.get("year")]
    held = {a["year"] for a in known}
    # Newest first: of two copies of one year, the later publication is dated
    # and the earlier refused as its repeat, as a revision wins elsewhere.
    undated = sorted((a for a in annuals if not a.get("year")),
                     key=lambda a: (a.get("published") or date.min, a["id"]), reverse=True)
    excluded: set[str] = set()
    while True:
        dated: dict[str, int] = {}
        verdicts: dict[str, dict] = {}
        progress = True
        while progress:
            progress = False
            anchors = [*known, *quarters, *({**a, "year": dated[a["id"]]} for a in undated if a["id"] in dated)]
            for filing in undated:
                if filing["id"] in dated or filing["id"] in excluded:
                    continue
                verdict = _judge(filing, anchors, latest_year)
                verdicts[filing["id"]] = verdict
                if verdict["year"] is not None and verdict["year"] not in held | set(dated.values()):
                    dated[filing["id"]] = verdict["year"]
                    progress = True
                    anchors.append({**filing, "year": verdict["year"]})
        # Re-read every dated filing against all the others: a later link may
        # contradict the one it was dated by, and two filings may claim a year.
        anchors = [*known, *quarters, *({**a, "year": dated[a["id"]]} for a in undated if a["id"] in dated)]
        failed = set()
        for filing in undated:
            if filing["id"] in excluded:
                continue
            verdict = _judge(filing, anchors, latest_year)
            year = verdict["year"]
            if filing["id"] in dated and year != dated[filing["id"]]:
                failed.add(filing["id"])
            elif year is not None and filing["id"] not in dated:
                rivals = [i for i, y in dated.items() if y == year]
                if year in held:
                    holder = next(a["id"] for a in known if a["year"] == year)
                    verdict = {**verdict, "year": None,
                               "reason": f"its figures continue {year}, which filing {holder} already holds"}
                else:
                    failed.update(rivals)
                    failed.add(filing["id"])
            elif year is None and filing["id"] not in dated and len(
                    {l["year"] for l in verdict["evidence"] if not l["anchor_quarter"]}) > 1:
                # A filing dated here that puts another in two years at once
                # was itself dated on too little: withdraw it, not the known
                # ones. Only annuals can outvote it: a quarter's label is a
                # stamp too, and can be a year off (O'zbekneftgaz lists its
                # 2017 quarters under 2016), so a clash with a quarter only
                # leaves the filing it touches unresolved.
                failed.update(l["anchor"] for l in verdict["evidence"]
                              if l["anchor"] in dated and not l["anchor_quarter"])
            verdicts[filing["id"]] = verdict
        if not failed:
            break
        excluded |= failed
    out = {}
    for filing in undated:
        fid = filing["id"]
        verdict = verdicts.get(fid) or {"year": None, "reason": "no filing of known year shares its figures",
                                        "evidence": []}
        if fid in excluded:
            verdict = {"year": None, "evidence": verdict.get("evidence") or [],
                       "reason": "another undated filing's figures claim the same year, or later links "
                                 "contradict it"}
        elif fid in dated:
            verdict = {**verdict, "year": dated[fid], "reason": None}
        if fid in contradicted:
            verdict = {**verdict, "contradicts": filing["stated_year"], "contradicted_by": contradicted[fid]}
        out[fid] = verdict
    return out


def _contradicted(known: list[dict], quarters: list[dict]) -> dict[str, list[dict]]:
    """Stated years every holding link names one other year for.

    Only a filing whose own date is not in question may contradict another: a
    reviewed annual, a dated quarter, or a stated annual none of whose links
    names another year. Two stated filings that only contradict each other (a
    re-upload listed under the next year's label) leave both as they are.
    """
    questioned = {}
    for filing in known:
        if filing.get("basis") == "reviewed":
            continue
        held = [link for anchor in [*known, *quarters]
                if anchor.get("quarter") or anchor["id"] != filing["id"]
                for link in links(filing, anchor) if link["holds"]]
        if any(link["year"] != filing["year"] for link in held):
            questioned[filing["id"]] = held
    return {fid: held for fid, held in questioned.items()
            if len({link["year"] for link in held}) == 1
            and not any(link["anchor"] in questioned and not link["anchor_quarter"] for link in held)}


def _link(link: dict) -> str:
    quarter = f"Q{link['anchor_quarter']}" if link["anchor_quarter"] else ""
    return f"{link['kind']} {link['anchor']}{quarter} ({link['anchor_year']}) {link['lines']}/{link['compared']}"


def describe(verdict: dict) -> str:
    """One line for the sync log: the year, or why none, and the links that hold."""
    head = f"dated {verdict['year']} by its figures" if verdict.get("year") else str(verdict.get("reason"))
    if verdict.get("contradicts"):
        head = f"stated {verdict['contradicts']} contradicted by its figures; {head}"
    found = verdict.get("evidence") or verdict.get("contradicted_by") or []
    return head + (": " + "; ".join(map(_link, found)) if found else "")
