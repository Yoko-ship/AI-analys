"""The data and calculation auditor (ТЗ v1.3 §12).

The load-bearing test in this file is `TestIsolation`. Everything else the
auditor does is worthless if it shares code with the layer it audits: two
implementations that call the same function agree by construction, and the check
becomes a very expensive way of printing "no problems found". §12.1 states the
rule and §12.9 requires a test to enforce it — this is that test.

The rest exercises each group on data where the answer is known, and the
reference set of §12.8 pins the twenty cases the ТЗ verified by hand, so a
regression in the calculation layer fails the build rather than the market.
"""
from __future__ import annotations

import server.market.valuations as subject_server_market_valuations

import ast
import pathlib
from datetime import date, timedelta

import pytest

from audit import rules as rules_mod
from audit.checks import AuditContext, Finding, registry
from audit.runner import run_audit

AUDIT_DIR = pathlib.Path(__file__).resolve().parent.parent / "audit"

# The production calculation layer. The auditor may not import any of it.
FORBIDDEN = {"formulas", "fundamentals", "heatmap", "instruments", "invariants"}


class TestIsolation:
    def test_the_auditor_does_not_import_the_calculation_layer(self):
        """§12.1: 'код аудитора не имеет права импортировать formulas.py'."""
        offences: list[str] = []
        # Inspect Python package modules, not archived evidence/checkouts stored
        # below audit/. Those snapshots are not part of the running auditor.
        package_dirs = [AUDIT_DIR]
        for directory in package_dirs:
            package_dirs.extend(p for p in directory.iterdir()
                                if p.is_dir() and (p / "__init__.py").is_file())
        for path in sorted(p for directory in package_dirs for p in directory.glob("*.py")):
            tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
            for node in ast.walk(tree):
                if isinstance(node, ast.Import):
                    names = [a.name.split(".")[0] for a in node.names]
                elif isinstance(node, ast.ImportFrom):
                    names = [(node.module or "").split(".")[0]]
                else:
                    continue
                for name in names:
                    if name in FORBIDDEN:
                        offences.append(f"{path.name}:{node.lineno} imports {name}")
        assert offences == [], (
            "the auditor must recompute independently, not call the code it audits:\n"
            + "\n".join(offences))

    def test_it_has_its_own_number_and_date_parsing(self):
        from audit import independent as ind

        assert ind.num("1 234,56") == pytest.approx(1234.56)
        assert ind.num("—") is None and ind.num(None) is None and ind.num("abc") is None
        assert ind.day("31.07.2026") == date(2026, 7, 31)
        assert ind.day("2026-07-31") == date(2026, 7, 31)
        assert ind.day("20260731") == date(2026, 7, 31)

    def test_it_reads_thresholds_from_the_same_configuration(self):
        from audit import independent as ind

        assert ind.threshold("multiples.roe_abs_max") == 100
        assert ind.threshold("quality.flat_share_max") == 0.5
        # ...and has its own defaults, so a missing config cannot mute a rule.
        assert ind.threshold("audit.recompute_tolerance_pct") is not None


class TestRuleBook:
    def test_all_six_groups_are_present_and_complete(self):
        counts: dict[str, int] = {}
        for rule in rules_mod.ALL_RULES:
            counts[rule.group] = counts.get(rule.group, 0) + 1
        assert counts == {"FIN": 29, "CALC": 6, "MUL": 12, "MKT": 14, "CND": 12, "CAT": 6, "XSC": 5,
                          # Дополнение 1: the bond contour and the report catalog.
                          "BND": 12, "SRC": 10}
        assert len(rules_mod.ALL_RULES) == 106

    def test_every_rule_has_an_implementation(self):
        implemented = set(registry())
        declared = {r.code for r in rules_mod.ALL_RULES}
        assert declared - implemented == set()

    def test_severities_are_from_the_defined_set(self):
        allowed = {rules_mod.BLOCKING, rules_mod.WARNING, rules_mod.INFO}
        assert {r.severity for r in rules_mod.ALL_RULES} <= allowed


# ---------------------------------------------------------------------------
# The checks, on data whose answer is known
# ---------------------------------------------------------------------------

def fire(code: str, ctx: AuditContext) -> list[Finding]:
    return list(registry()[code](ctx) or [])


def statement(kind, *periods):
    """A filed statement as the audit context carries it: per period the three
    totals, millions of sum."""
    return {"kind": kind, "periods": [
        {"period": p, "label": label, "assets": a, "liabilities": l, "equity": e}
        for p, label, a, l, e in periods]}


def pnl(kind, *periods):
    """A filed statement with its profit and loss lines: per period revenue,
    gross profit and net income, millions of sum."""
    return {"kind": kind, "periods": [
        {"period": p, "label": label, "assets": None, "liabilities": None, "equity": None,
         "revenue": r, "gross_profit": g, "net_income": n} for p, label, r, g, n in periods]}


class TestStatementWarnings:
    """FIN-05, FIN-08 and FIN-09 read the statement tables, as FIN-01 does.

    They read `catalog_financials`, which lags the filings: on 2026-12-21 it
    still held HMKB's 2024 annual report, so FIN-08 called HMKB's reporting
    «старше 18 месяцев» beside its filed nine months of 2026, and ABKZ's nine
    months with no annual one, so FIN-09 said ABKZ has no annual report at all.
    Each finding now names the period of the table it was judged on.
    """
    TODAY = date(2026, 12, 21)
    STALE = {"HMKB": {"year": 2024, "quarter": 0, "period_months": 12, "gross_profit": 1.0, "net_income": 9.0},
             "ABKZ": {"year": 2026, "quarter": 3, "period_months": 9, "annual": None,
                      "gross_profit": 7_450_975_440.0, "net_income": 14_065_147_400.0}}

    def test_the_indicator_feed_no_longer_decides(self):
        ctx = AuditContext(today=self.TODAY, financials=self.STALE, statements={
            "HMKB": pnl("bank", ("2025A", "2025", None, None, 3_168_483), ("2026Q3", "9 мес. 2026", None, None, 2_900_000)),
            "ABKZ": pnl("industry", ("2025A", "2025", 112_000, 30_000, 9_000),
                        ("2026Q3", "9 мес. 2026", 112_957, 28_000, 8_000))})
        for code in ("FIN-05", "FIN-08", "FIN-09"):
            assert fire(code, ctx) == [], code

    def test_fin_08_names_the_latest_filed_period_and_its_age(self):
        """UTGA: the latest filing the local tables hold is the first quarter of 2025."""
        ctx = AuditContext(today=self.TODAY, statements={"UTGA": pnl(
            "industry", ("2024A", "2024", None, None, None), ("2025Q1", "3 мес. 2025", 10_520_000, 3_337_942, 2_639_067))})
        found = fire("FIN-08", ctx)
        assert [(f.ticker, f.input["period"], f.input["age_months"]) for f in found] == [("UTGA", "2025Q1", 21)]
        assert found[0].severity == rules_mod.WARNING and "3 мес. 2025" in found[0].message

    def test_fin_08_leaves_a_report_inside_the_bound_alone(self):
        """A year stays fresh for 18 months, an unfinished period for 12 (ТЗ §3)."""
        def told(*period):
            return [f.input["limit"] for f in fire("FIN-08", AuditContext(today=self.TODAY, statements={"X": pnl("industry", (*period, 1, 1, 1))}))]
        assert told("2025A", "2025") == [] and told("2025Q4", "2025") == []
        assert told("2026Q1", "3 мес. 2026") == []
        assert told("2025Q2", "6 мес. 2025") == [12]  # YGSY
        assert told("2024A", "2024") == [18]

    def test_fin_09_names_the_latest_report_of_an_issuer_without_an_annual_one(self):
        ctx = AuditContext(statements={"KSCM": pnl(
            "industry", ("2026Q1", "3 мес. 2026", 10_000, 2_000, 500), ("2026Q3", "9 мес. 2026", 31_000, 6_000, 1_500))})
        found = fire("FIN-09", ctx)
        assert [(f.ticker, f.input["period"]) for f in found] == [("KSCM", "2026Q3")]
        assert found[0].input["first"] == "2026Q1"

    def test_fin_05_judges_each_period_on_its_own_lines(self):
        """PLST: the feed held 0.60 bn of gross profit beside 1.46 bn of net
        income, and FIN-05 fired; the 2024 filing reports a loss of 1.46 bn.
        MXUS 2022 (12.5 m of net income on 4.1 m of gross profit) is the one
        period of the table that fires; 5% is allowed."""
        ctx = AuditContext(financials={"PLST": {"gross_profit": 600_548_030.0, "net_income": 1_458_423_410.0}},
                           statements={"PLST": pnl("industry", ("2024A", "2024", 1_281.003, 600.548, -1_458.423),
                                                   ("2025A", "2025", 1_686.199, 777.929, -3_829.433),
                                                   ("2026Q3", "9 мес. 2026", 46_172.724, 18_492.325, 14_823.489))})
        assert fire("FIN-05", ctx) == []
        ctx = AuditContext(statements={"MXUS": pnl("industry", ("2021A", "2021", 854.967, 117.06, 7.008),
                                                   ("2022A", "2022", 14.0568, 4.1053, 12.4585),
                                                   ("2023A", "2023", 208.3198, -474.3242, 1.7249))})
        found = fire("FIN-05", ctx)
        assert [(f.metric, f.input["period"]) for f in found] == [("net_income:2022A", "2022A")]
        assert (found[0].input["gross_profit"], found[0].input["net_income"]) == (4.1053, 12.4585)
        assert "2022" in found[0].message
        # Inside the 5% allowance.
        assert fire("FIN-05", AuditContext(statements={"X": pnl("industry", ("2025A", "2025", 100, 100, 104.9))})) == []

    def test_a_bank_has_no_gross_profit_to_judge(self):
        ctx = AuditContext(statements={"HMKB": pnl("bank", ("2025A", "2025", None, None, 3_168_483))})
        assert fire("FIN-05", ctx) == []

    def test_the_quality_tab_lists_what_the_audit_finds_on_the_same_lines(self):
        """The Quality tab's warnings are these rules run on the page's own
        table (issuer_view.audit_warnings): on the real filings of the fixture,
        period for period, the same findings as the audit run on the raw lines."""
        import json
        from server.audit import statements as audit_statements
        from server.catalog import issuer_forms, issuer_model, issuer_view

        issuers = json.loads((pathlib.Path(__file__).parent / "fixtures" / "catalog_issuers.json").read_text("utf-8"))
        issuers.pop("_source", None)
        # The real filings fire none of the three, so each rule's case is laid
        # on top of one: ABKZ cut off after 2023, CBSK's 2024 net income above
        # its gross profit, and ABKZ's two interim reports of 2026 alone.
        abkz, cbsk = issuers["ABKZ"], issuers["CBSK"]
        cut = abkz["columns"].index("2023") + 1
        issuers["ABKZ_2023"] = {**abkz, "columns": abkz["columns"][:cut],
                                "lines": {k: v[:cut] for k, v in abkz["lines"].items()}}
        at = cbsk["columns"].index("2024")
        net = list(cbsk["lines"]["F2:270"])
        net[at] = cbsk["lines"]["F2:030"][at] * 3
        issuers["CBSK_2024"] = {**cbsk, "lines": {**cbsk["lines"], "F2:270": net}}
        last = abkz["columns"].index("asof:2026-09-30")
        issuers["ABKZ_INTERIM"] = {**abkz, "columns": ["asof:2026-03-31", "asof:2026-09-30"],
                                   "lines": {k: [v[last] * 0.3 if v[last] is not None else None, v[last]]
                                             for k, v in abkz["lines"].items()}}
        seen = set()
        for ticker, f in issuers.items():
            kind = issuer_forms.drawn_kind(f["kind"])
            lines = issuer_forms.as_drawn(f["kind"], f["lines"])
            ctx = AuditContext(today=self.TODAY, statements={ticker: audit_statements.periods(kind, f["columns"], lines)})
            co = issuer_model.issuer(ticker, kind, f["columns"], lines)
            shown = {audit_statements.period_of(k)[0] for k in co.grid["keys"]}
            audited = {(x.rule_code, x.input["period"]) for x in fire("FIN-05", ctx) if x.input["period"] in shown}
            listed = {(w["rule"], audit_statements.period_of(co.grid["keys"][w["y"]])[0])
                      for w in issuer_view.audit_findings(co, issuer_model.dq_checks(co), self.TODAY) if w["lvl"] == "warn"}
            assert listed == audited, ticker
            # A stale or interim-only filing is said of the issuer, on a line of
            # its own: it names its latest report, not a column's error.
            stale = {(x.rule_code, x.input["period"]) for code in ("FIN-08", "FIN-09") for x in fire(code, ctx)}
            said = {(w["rule"], w["args"]["period"]) for w in issuer_view.issuer_findings(co, self.TODAY)}
            assert said == stale, ticker
            seen |= listed | said
        assert seen == {("FIN-08", "2023A"), ("FIN-05", "2024A"), ("FIN-09", "2026Q3")}


class TestStatementBlocking:
    """FIN-03, FIN-04, FIN-07 and FIN-20 read the statement tables too, period
    by period, as FIN-01, FIN-05, FIN-08 and FIN-09 do.

    On the feed they compared its latest interim report with whichever annual
    one it held: Biokimyo's nine months of 2026 (181 227 m of revenue) against
    its 2025 year (147 678 m), so FIN-07 called the year's growth «накопительный
    период больше годового» and named no period. An interim report is now held
    to the annual report of its own year.
    """

    def test_the_indicator_feed_no_longer_decides(self):
        ctx = AuditContext(financials={
            "BIOK": {"period_months": 9.0, "revenue": 181_226_961_000.0, "annual": {"revenue": 147_678_236_000.0}},
            "SANE": {"revenue": 657_935_000.0, "gross_profit": 900_000_000.0},
            "X": {"revenue": -5.0, "period_months": 6.0, "annual": {"revenue": 1.0}}})
        for code in ("FIN-03", "FIN-04", "FIN-07", "FIN-20"):
            assert fire(code, ctx) == [], code

    def test_fin_07_holds_an_interim_report_to_its_own_year(self):
        """BIOK's real revenue: 2025 147 678 m, nine months of 2026 181 227 m —
        a different year, no finding. A nine months above its own year fires
        on that interim period."""
        biok = pnl("industry", ("2024A", "2024", 238_093.34, 60_592.511, 31_978.705),
                   ("2025A", "2025", 147_678.236, None, None),
                   ("2026Q3", "9 мес. 2026", 181_226.961, 26_277.42, 12_628.226))
        assert fire("FIN-07", AuditContext(statements={"BIOK": biok})) == []
        laid = pnl("industry", ("2025Q3", "9 мес. 2025", 160_000.0, None, None), ("2025A", "2025", 147_678.236, None, None))
        found = fire("FIN-07", AuditContext(statements={"X": laid}))
        assert [(f.input["period"], f.input["revenue"], f.input["annual_revenue"]) for f in found] == [
            ("2025Q3", 160_000.0, 147_678.236)]
        assert found[0].severity == rules_mod.BLOCKING and "9 мес. 2025" in found[0].message

    def test_fin_03_scales_an_interim_report_against_its_own_year(self):
        laid = pnl("industry", ("2025Q2", "6 мес. 2025", 1_000.0, None, None), ("2025A", "2025", 100.0, None, None),
                   ("2026Q2", "6 мес. 2026", 1_000.0, None, None))
        found = fire("FIN-03", AuditContext(statements={"X": laid}))
        assert [(f.input["period"], f.input["months"]) for f in found] == [("2025Q2", 6)]
        assert found[0].input["scaled"] == 2_000.0 and found[0].input["limit"] == 5

    def test_fin_04_fires_on_gross_profit_above_revenue_not_on_a_gross_loss(self):
        """MXUS 2023 (revenue 208.3 m, cost 682.6 m, gross loss 474.3 m) and
        SANE 2024 (657.9 m, 2 845.9 m, −2 188.0 m) file a loss their own form
        adds up to; the rule read |gross profit| and blocked them."""
        real = {"MXUS": pnl("industry", ("2023A", "2023", 208.3198, -474.3242, 1.7249)),
                "SANE": pnl("industry", ("2024A", "2024", 657.935, -2_187.998, 280.388))}
        assert fire("FIN-04", AuditContext(statements=real)) == []
        found = fire("FIN-04", AuditContext(statements={"X": pnl("industry", ("2024A", "2024", 657.935, 700.0, 1.0))}))
        assert [(f.metric, f.input["period"], f.input["gross_profit"]) for f in found] == [("gross_profit:2024A", "2024A", 700.0)]

    def test_fin_20_names_the_period_of_a_negative_revenue(self):
        found = fire("FIN-20", AuditContext(statements={"X": pnl("industry", ("2024A", "2024", -3.0, None, None),
                                                                     ("2025A", "2025", 10.0, None, None))}))
        assert [(f.input["period"], f.input["revenue"]) for f in found] == [("2024A", -3.0)]

    def test_a_bank_has_no_revenue_line_to_judge(self):
        bank = {"HMKB": pnl("bank", ("2025A", "2025", None, None, 3_168_483), ("2025Q3", "9 мес. 2025", None, None, 2_000_000))}
        for code in ("FIN-03", "FIN-04", "FIN-07", "FIN-20"):
            assert fire(code, AuditContext(statements=bank)) == [], code

    def test_the_page_runs_every_statement_rule_with_its_severity(self):
        from audit.checks import STATEMENT_RULES, statement_findings
        from audit.checks import ISSUER_RULES
        assert set(STATEMENT_RULES) == {"FIN-03", "FIN-04", "FIN-05", "FIN-07", "FIN-08", "FIN-09", "FIN-20"}
        # Of them, a stale report and a filing with no annual one judge the
        # issuer as a whole: the page says them apart from any column's count.
        assert set(ISSUER_RULES) == {"FIN-08", "FIN-09"} and set(ISSUER_RULES) <= set(STATEMENT_RULES)
        stmt = pnl("industry", ("2025Q3", "9 мес. 2025", 160_000.0, 170_000.0, None), ("2025A", "2025", 147_678.236, None, None))
        found = {(f.rule_code, f.severity) for f in statement_findings("X", stmt, date(2026, 12, 21))}
        assert found == {("FIN-04", rules_mod.BLOCKING), ("FIN-07", rules_mod.BLOCKING)}


class TestFinGroup:
    def test_fin_01_does_not_mix_the_indicator_feed_with_the_filing(self):
        """Problem report 20.12.2026 §4.1: «Баланс не сходится» for 16 banks whose
        every period balances. FIN-01 took assets and equity from the indicator
        feed (each field at its own latest period) and liabilities from the
        latest filing: HMKB's nine months of 2026 against its 2025 liabilities."""
        ctx = AuditContext(
            financials={"HMKB": {"total_liabilities": 30_000_000.0, "year": 2025}},
            ratios={"HMKB": {"total_assets": 44_000_000.0, "total_equity": 7_000_000.0, "period": "2026Q3"}},
            statements={"HMKB": statement("bank", ("2025A", "2025", 36_500_000, 30_000_000, 6_500_000),
                                          ("2026Q3", "9 мес. 2026", 44_000_000, 37_000_000, 7_000_000))})
        assert fire("FIN-01", ctx) == []

    def test_fin_01_names_the_period_and_the_lines_that_do_not_balance(self):
        """OCBK, nine months of 2026: 14 620 711 of assets, 13 589 285 of liabilities
        and equity — 7.1% apart."""
        ctx = AuditContext(statements={"OCBK": statement(
            "bank", ("2025A", "2025", 12_201_759, 11_000_000, 1_201_759),
            ("2026Q3", "9 мес. 2026", 14_620_711, 12_000_000, 1_589_285))})
        found = fire("FIN-01", ctx)
        assert [(f.ticker, f.metric) for f in found] == [("OCBK", "balance:2026Q3")]
        assert found[0].severity == rules_mod.BLOCKING
        assert "9 мес. 2026" in found[0].message and "стр. 14" in found[0].message
        assert found[0].input["gap_pct"] == pytest.approx(7.05, abs=0.01)
        assert (found[0].input["assets"], found[0].input["sides"]) == (14_620_711, 13_589_285)

    @pytest.mark.parametrize("assets, liabilities, equity, fires", [
        (107_890, 23_440, 86_420, True),        # BNGP 2018: 1.8% apart, a year the site shows
        (1_000_000, 900_000, 89_000, True),     # 1.1%: an error
        (1_000_000, 900_000, 91_000, False),    # 0.9%: inside the bound
        (6_130_029, 5_000_000, 1_130_513, False),  # DRBK 2023: 484 of 6.1 trillion
        (0, 500_000, 46_908, True),             # GRBK 2024: assets not filed beside the rest
    ])
    def test_fin_01_holds_every_year_from_2015_to_one_percent(self, assets, liabilities, equity, fires):
        ctx = AuditContext(statements={"X": statement(
            "industry", ("2018A", "2018", assets, liabilities, equity))})
        assert [f.metric for f in fire("FIN-01", ctx)] == (["balance:2018A"] if fires else [])

    def test_fin_01_flags_a_balance_without_its_liabilities_or_equity(self):
        ctx = AuditContext(statements={"X": statement("bank", ("2025A", "2025", 1_000_000, None, 90_000))})
        found = fire("FIN-01", ctx)
        assert [f.metric for f in found] == ["balance:2025A"] and "стр. 25" in found[0].message

    def test_fin_01_and_the_quality_table_agree_period_for_period(self):
        """The summary above the table and the table are two readings of the same
        filed lines with the same bound, so they flag the same periods."""
        import json
        from server.audit import statements as audit_statements
        from server.catalog import issuer_model

        issuers = json.loads((pathlib.Path(__file__).parent / "fixtures" / "catalog_issuers.json").read_text("utf-8"))
        issuers.pop("_source", None)
        # Two of the report's cases on top of the real filings.
        issuers["OCBK"] = {"kind": "bank", "columns": ["2025", "asof:2026-09-30"], "lines": {
            "BANK_BS:14": [12_201_759_000, 14_620_711_000], "BANK_BS:25": [11_000_000_000, 12_000_000_000],
            "BANK_BS:30": [1_201_759_000, 1_589_285_000]}}
        issuers["TNBN"] = {"kind": "bank", "columns": ["2025", "asof:2026-09-30"], "lines": {
            "BANK_BS:14": [21_767_899_109, 9_165_004_164], "BANK_BS:25": [19_675_758_850, 8_899_075_879],
            "BANK_BS:30": [2_092_140_259, 0]}}
        # OCBK's nine months as the statement layer now hands them over: all three
        # totals refuted (blocked), held at their filed amounts.
        issuers["OCBK"]["refuted"] = {k: [None, v[1]] for k, v in issuers["OCBK"]["lines"].items()}
        issuers["OCBK"]["lines"] = {k: [v[0], None] for k, v in issuers["OCBK"]["lines"].items()}
        identity = {"bank_balance_gap", "balance_gap", "bank_balance_total_missing", "balance_total_missing", "balance_refuted"}
        for ticker, f in issuers.items():
            kind = "bank" if f["kind"] == "bank" else "industry"
            refuted = f.get("refuted") or {}
            ctx = AuditContext(statements={ticker: audit_statements.periods(
                kind, f["columns"], audit_statements.filed(f["lines"], refuted, len(f["columns"])), refuted)})
            audited = {x.metric.split(":", 1)[1] for x in fire("FIN-01", ctx)}
            co = issuer_model.issuer(ticker, kind, f["columns"], f["lines"], refuted)
            table = {audit_statements.period_of(co.grid["keys"][c["y"]])[0] for c in issuer_model.dq_checks(co)
                     if c["lvl"] == "block" and c["code"] in identity}
            shown = {audit_statements.period_of(k)[0] for k in co.grid["keys"]}
            assert audited & shown == table, ticker
        # A total refuted on other grounds, closing within 1%: withheld by the page, reported by both.
        closes = {"kind": "bank", "columns": ["2025"], "lines": {k: [None] for k in ("BANK_BS:14", "BANK_BS:25", "BANK_BS:30")},
                  "refuted": {"BANK_BS:14": [1_000_000_000], "BANK_BS:25": [900_000_000], "BANK_BS:30": [98_000_000]}}
        stmt = audit_statements.periods("bank", closes["columns"], audit_statements.filed(closes["lines"], closes["refuted"], 1), closes["refuted"])
        assert [x.metric for x in fire("FIN-01", AuditContext(statements={"X": stmt}))] == ["balance:2025A"]
        co = issuer_model.issuer("X", "bank", closes["columns"], closes["lines"], closes["refuted"])
        assert [c["code"] for c in issuer_model.dq_checks(co) if c["row"] == "bal" and c["lvl"] == "block"] == ["balance_refuted"]
        assert {x.metric for x in fire("FIN-01", AuditContext(statements={"TNBN": audit_statements.periods(
            "bank", issuers["TNBN"]["columns"], issuers["TNBN"]["lines"])}))} == {"balance:2026Q3"}


    def test_fin_06_names_the_year_that_stands_apart_from_both_its_neighbours(self):
        """CBSK 2021. The sector's median used to judge it, which measures a company, not its report."""
        jump = {"year": "2021", "lines": [{"line": f"F1:{n}", "before": 1e5, "filed": 9e6, "after": 1.2e5} for n in range(5)]}
        found = fire("FIN-06", AuditContext(statements={"CBSK": {"kind": "industry", "periods": [], "line_checks": {"scale": [jump]}}}))
        assert [(f.ticker, f.metric, len(f.input["lines"])) for f in found] == [("CBSK", "scale:2021A", 5)]
        big = AuditContext(financials={"BIG": {"revenue": 5e9}, **{f"P{i}": {"revenue": 1e6} for i in range(5)}},
                           securities={k: {"sector": "finance"} for k in ("BIG", "P0", "P1", "P2", "P3", "P4")})
        assert fire("FIN-06", big) == []

    def test_fin_11_and_fin_12(self):
        ctx = AuditContext(financials={"X": {"year": 2025}},
                           ratios={"X": {"total_equity": -1.0, "period": "2019"}})
        assert fire("FIN-11", ctx)[0].metric == "total_equity"
        assert fire("FIN-12", ctx)[0].ticker == "X"

    def test_fin_14_catches_nothing_when_periods_are_unique(self):
        ctx = AuditContext(financials={"A": {"year": 2025, "quarter": 0},
                                       "B": {"year": 2025, "quarter": 0}})
        assert fire("FIN-19", ctx) == []


class TestMulGroup:
    def _ctx(self, **kw):
        base = AuditContext(
            published_multiples=[{
                "ticker": "A", "issuer": "acme", "share_class": "ordinary",
                "market_cap_issuer": {"value": 1000.0, "status": "ok"},
                "pe": {"value": 5.0, "status": "ok", "base_period": "2025A"},
                "pb": {"value": 1.0, "status": "ok"},
                "roe": {"value": 20.0, "status": "ok"}}],
            financials={"A": {"net_income": 200.0, "year": 2025}},
            ratios={"A": {"total_equity": 1000.0, "period": "2025"}},
            today=date(2026, 1, 15))
        for k, v in kw.items():
            setattr(base, k, v)
        return base

    def test_mul_01_passes_when_the_recomputation_agrees(self):
        assert fire("MUL-01", self._ctx()) == []

    def test_mul_01_catches_a_published_pe_that_cannot_be_reproduced(self):
        ctx = self._ctx()
        ctx.published_multiples[0]["pe"]["value"] = 42.0
        found = fire("MUL-01", ctx)
        assert found and found[0].expected == pytest.approx(5.0)
        assert found[0].actual == pytest.approx(42.0)

    def test_mul_04_catches_two_classes_disagreeing(self):
        """KFSK 203.56 against KFSKP 0.19 — one issuer, one profit."""
        ctx = self._ctx(published_multiples=[
            {"ticker": "KFSK", "issuer": "kfsk", "pe": {"value": 203.56}},
            {"ticker": "KFSKP", "issuer": "kfsk", "pe": {"value": 0.19}}])
        found = fire("MUL-04", ctx)
        assert found and found[0].metric == "pe"
        assert found[0].severity == rules_mod.BLOCKING

    def test_mul_04_is_silent_when_they_agree(self):
        ctx = self._ctx(published_multiples=[
            {"ticker": "KFSK", "issuer": "kfsk", "pe": {"value": 8.4}},
            {"ticker": "KFSKP", "issuer": "kfsk", "pe": {"value": 8.4}}])
        assert fire("MUL-04", ctx) == []

    def test_mul_05_catches_the_thousandfold_share_count(self):
        ctx = self._ctx(board=[{"ticker": "ALKBP", "last_price": 8.0,
                                "shares_outstanding": 25.0, "market_cap": 200_000.0}])
        found = fire("MUL-05", ctx)
        assert found and found[0].input["looks_like_thousands"] is True

    def test_mul_09_catches_an_impossible_roe(self):
        ctx = self._ctx()
        ctx.published_multiples[0]["roe"]["value"] = 10715.33
        assert fire("MUL-09", ctx)[0].actual == pytest.approx(10715.33)

    def test_mul_10_catches_a_multiple_published_on_a_loss(self):
        ctx = self._ctx(financials={"A": {"net_income": -50.0}})
        assert fire("MUL-10", ctx)[0].metric == "pe"

    def _of_months(self, pe, months, fin, filed=()):
        """One published P/E of the unified calculation, its filed profits in millions."""
        return AuditContext(
            calculations={"records": {"A": {}}}, financials={"A": fin},
            published_multiples=[{"ticker": "AP", "issuer_classes": ["A", "AP"], "market_cap_issuer": {"value": 36_388_513e6},
                                  "pe": {"value": pe, "period": months}}],
            statements={"A": {"periods": [{"period": p, "net_income": v} for p, v in filed]}} if filed else {})

    YEAR = {"kind": "last_year", "year": 2025, "end": "2025-12-31"}
    TTM = {"kind": "ttm", "year": 2026, "end": "2026-09-30"}

    def test_the_filed_statement_of_the_named_year_judges_pe_not_the_raw_row(self):
        """IPTB: the raw row kept the income before expenses, 2 358 bn, as the profit of 2025."""
        fin = {"year": 2026, "quarter": 3, "net_income": 2072e9, "annual": {"year": 2025, "net_income": 2358225e6}}
        filed = [("2025A", 399_925.532), ("2026Q3", 2_072_293.767)]
        assert fire("MUL-01", self._of_months(90.99, self.YEAR, fin, filed)) == []
        assert fire("MUL-01", self._of_months(15.43, self.YEAR, fin, filed))[0].expected == pytest.approx(90.99, abs=.01)

    def test_twelve_months_are_put_together_from_the_filed_reports(self):
        filed = [("2025A", 2000.0), ("2026Q3", 1800.0), ("2025Q3", 1400.0)]
        assert fire("MUL-01", self._of_months(36_388_513 / 2400, self.TTM, {}, filed)) == []
        assert fire("MUL-01", self._of_months(36_388_513 / 2000, self.TTM, {}, filed))

    def test_a_raw_row_of_other_months_refutes_nothing(self):
        """BRBN: a loss in 2024, the last year of the raw row, under a P/E of 2025's profit."""
        fin = {"year": 2026, "quarter": 3, "net_income": 1e9, "annual": {"year": 2024, "net_income": -5e9}}
        ctx = self._of_months(7.99, self.YEAR, fin)
        assert fire("MUL-01", ctx) == [] and fire("MUL-10", ctx) == []
        own = {**fin, "annual": {"year": 2025, "net_income": -5e9}}
        assert fire("MUL-10", self._of_months(7.99, self.YEAR, own))

    def test_the_raw_row_still_judges_the_twelve_months_it_holds(self):
        fin = {"year": 2026, "quarter": 3, "net_income": 1800e6, "annual": {"year": 2025, "net_income": 2000e6}, "prior": {"year": 2025, "quarter": 3, "net_income": 1400e6}}
        assert fire("MUL-01", self._of_months(36_388_513 / 2400, self.TTM, fin)) == []
        assert fire("MUL-01", self._of_months(3.0, self.TTM, fin))

    def test_a_figure_already_withheld_is_judged_by_what_was_calculated(self):
        """UZMK: hidden by one run, its dash passed the next, which showed it again."""
        filed = [("2025A", 284_061.318)]
        ctx = self._of_months(None, self.YEAR, {}, filed)
        ctx.published_multiples[0]["pe"].update(status="audit_blocked", computed=479.71)
        assert fire("MUL-01", ctx)[0].actual == pytest.approx(479.71)
        ctx.published_multiples[0]["pe"]["computed"] = 36_388_513 / 284_061.318
        assert fire("MUL-01", ctx) == []


class TestMktGroup:
    def _map(self, tiles, sectors=None, counts=None):
        return {"tiles": tiles, "sectors": sectors or [], "counts": counts or {}}

    def test_mkt_01_recomputes_every_change(self):
        ctx = AuditContext(
            board=[{"ticker": "A", "last_price": 110.0, "close_price": 100.0}],
            published_map=self._map([{"ticker": "A", "change_pct": 5.0}]))
        found = fire("MKT-01", ctx)
        assert found and found[0].expected == pytest.approx(10.0)

    def test_mkt_02_catches_a_top_built_on_one_trade(self):
        """UQEQ led the screen on one trade of one share for 30 720 sums."""
        tiles = [{"ticker": "UQEQ", "change_pct": 20.0, "trades": 1, "quantity": 1,
                  "turnover": 30720.0, "confidence": None}]
        assert fire("MKT-02", AuditContext(published_map=self._map(tiles)))[0].ticker == "UQEQ"

    def test_mkt_02_accepts_a_marked_tile(self):
        tiles = [{"ticker": "UQEQ", "change_pct": 20.0, "trades": 1, "confidence": "low"}]
        assert fire("MKT-02", AuditContext(published_map=self._map(tiles))) == []

    def test_mkt_03_catches_trades_without_a_price(self):
        tiles = [{"ticker": "UTYK", "trades": 8, "turnover": 34_050_000.0, "last_price": None}]
        assert fire("MKT-03", AuditContext(published_map=self._map(tiles)))[0].ticker == "UTYK"

    def test_mkt_04_catches_a_change_on_a_tile_that_did_not_trade(self):
        tiles = [{"ticker": "SANE", "status": "not_traded", "change_pct": 0.0}]
        assert fire("MKT-04", AuditContext(published_map=self._map(tiles)))[0].ticker == "SANE"

    def test_mkt_09_catches_a_capitalisation_computed_for_a_bond(self):
        ctx = AuditContext(
            board=[{"ticker": "S", "market_cap": 100.0, "type": "stock"},
                   {"ticker": "B1", "market_cap": 50.0, "type": "bond"}],
            published_summary={"market_cap": {"value": 100.0}})
        found = fire("MKT-09", ctx)
        assert any(f.actual == pytest.approx(50.0) for f in found)

    def test_mkt_12_recomputes_the_sector_aggregate(self):
        tiles = [{"ticker": "BIG", "sector": "finance", "change_pct": 1.0,
                  "turnover": 99_000_000.0, "status": "ok"},
                 {"ticker": "TINY", "sector": "finance", "change_pct": 20.0,
                  "turnover": 100.0, "status": "ok"}]
        ctx = AuditContext(published_map=self._map(
            tiles, sectors=[{"name": "finance", "change_pct": 10.5, "tiles_counted": 2}]))
        found = fire("MKT-12", ctx)
        assert found and found[0].expected == pytest.approx(1.0, abs=0.01)


class TestCndGroup:
    def _hist(self, rows):
        return [{"date": d, "open": o, "high": h, "low": lo, "close": c,
                 "trading_volume": v, "trading_value": t} for d, o, h, lo, c, v, t in rows]

    def test_cnd_01_catches_broken_ohlc(self):
        hist = {"X": self._hist([("2026-04-01", 10, 8, 9, 11, 5, 50)])}
        assert fire("CND-01", AuditContext(history=hist))[0].ticker == "X"

    def test_cnd_02_catches_a_flat_series(self):
        rows = [(f"2026-04-{d:02d}", 100, 100, 100, 100, 5, 500) for d in range(1, 21)]
        found = fire("CND-02", AuditContext(history={"UQEQ": self._hist(rows)}))
        assert found and found[0].actual == pytest.approx(1.0)

    def test_cnd_06_catches_a_declared_window_that_is_too_wide(self):
        """133 calendar days may not be published under the name "MA20"."""
        found = fire("CND-06", AuditContext(published_ma_windows={"ma20": 133, "ma50": 200}))
        assert found and found[0].metric == "ma20_window"
        assert found[0].actual == pytest.approx(133.0)

    def test_cnd_06_accepts_the_configured_window(self):
        assert fire("CND-06", AuditContext(published_ma_windows={"ma20": 28, "ma50": 70})) == []

    def test_cnd_06_catches_a_server_that_declares_nothing(self):
        """With no declared window the chart is free to invent its own."""
        found = fire("CND-06", AuditContext(published_ma_windows={}))
        assert found and found[0].metric == "ma20_window"

    def test_cnd_07_catches_windows_that_are_not_a_single_rule(self):
        found = fire("CND-07", AuditContext(published_ma_windows={"ma20": 70, "ma50": 28}))
        assert found and found[0].metric == "ma_windows"
        assert fire("CND-07", AuditContext(published_ma_windows={"ma20": 28, "ma50": 70})) == []

    def test_cnd_10_catches_an_invented_point(self):
        rows = [("2026-04-01", 100, 100, 100, 100, 5, 500),
                ("2026-04-02", 100, 110, 100, 110, 0, 0)]
        assert fire("CND-10", AuditContext(history={"X": self._hist(rows)}))[0].ticker == "X"


class TestCatAndXsc:
    def test_cat_01_catches_disagreeing_universes(self):
        ctx = AuditContext(published_catalog={
            "source_counts": {"securities": 82, "board": 85, "financials": 107}})
        assert fire("CAT-01", ctx)[0].input["counts"]["board"] == 85

    def test_cat_03_catches_a_duplicated_isin(self):
        ctx = AuditContext(published_catalog={"items": [
            {"ticker": "A", "isin": "UZ1"}, {"ticker": "B", "isin": "UZ1"}]})
        assert fire("CAT-03", ctx)[0].ticker == "B"

    def test_xsc_03_is_the_main_invariant(self):
        """YTD moved on 83 of 84 securities when the period button changed."""
        ctx = AuditContext(published_metrics_by_period={
            "BNGPP": {1: {"ytd": {"value": 9.52}}, 12: {"ytd": {"value": 557.14}}}})
        found = fire("XSC-03", ctx)
        assert found and found[0].ticker == "BNGPP"
        assert found[0].severity == rules_mod.BLOCKING

    def test_xsc_03_is_silent_when_the_block_holds(self):
        block = {"ytd": {"value": -26.86}, "yoy": {"value": None}}
        ctx = AuditContext(published_metrics_by_period={
            "UQEQ": {m: block for m in (1, 3, 6, 12, 36, 60)}})
        assert fire("XSC-03", ctx) == []

    def test_xsc_05_compares_the_header_with_the_rows(self):
        ctx = AuditContext(published_summary={"instruments": 96},
                           published_map={"counts": {"tiles": 85}})
        assert fire("XSC-05", ctx)[0].deviation == pytest.approx(11.0)


# ---------------------------------------------------------------------------
# The runner
# ---------------------------------------------------------------------------

class TestRunner:
    def test_a_clean_pass_reports_ok(self):
        # An empty context still has to declare its MA windows: "the server
        # published nothing" is itself a CND-06/07 finding.
        report = run_audit(AuditContext(published_ma_windows={"ma20": 28, "ma50": 70}),
                           persist=False)
        assert report["status"] == "ok"
        assert report["rules_run"] == 106 and report["summary"]["blocking"] == 0

    def test_a_blocking_finding_fails_the_run(self):
        ctx = AuditContext(published_multiples=[
            {"ticker": "KFSK", "issuer": "k", "pe": {"value": 203.56}},
            {"ticker": "KFSKP", "issuer": "k", "pe": {"value": 0.19}}])
        report = run_audit(ctx, persist=False)
        assert report["status"] == "failed"
        assert report["summary"]["blocking"] >= 1

    def test_a_rule_that_threw_does_not_close_its_findings(self, clean_store, monkeypatch):
        """A failed check found nothing because it did not look."""
        store, marker = clean_store
        run = store.start_run("pytest")
        store.record(run, [Finding("FIN-01", "баланс не сходится", marker, "balance:2025A"), Finding("FIN-04", "больше выручки", marker, "gross_profit:2025A")])
        from audit import checks

        def boom(ctx):
            raise RuntimeError("source unavailable")
        monkeypatch.setitem(checks._REGISTRY, "FIN-01", boom)
        run_audit(AuditContext(), trigger="pytest")
        assert {f["rule_code"] for f in store.find_findings(ticker=marker)} == {"FIN-01"}

    def test_one_broken_rule_does_not_take_the_run_down(self, monkeypatch):
        from audit import checks as checks_mod

        def boom(_ctx):
            raise RuntimeError("source unavailable")

        original = checks_mod._REGISTRY["FIN-01"]
        monkeypatch.setitem(checks_mod._REGISTRY, "FIN-01", boom)
        try:
            report = run_audit(AuditContext(), persist=False)
        finally:
            checks_mod._REGISTRY["FIN-01"] = original
        assert report["rules_failed"] == [{"rule": "FIN-01", "error": "source unavailable"}]
        assert report["rules_run"] == 106

    def test_a_group_can_be_run_alone(self):
        report = run_audit(AuditContext(), group="MUL", persist=False)
        assert report["rules_run"] == 12
        assert run_audit(AuditContext(), group="BND", persist=False)["rules_run"] == 12
        assert run_audit(AuditContext(), group="SRC", persist=False)["rules_run"] == 10

    def test_a_full_pass_reports_whether_it_fits_the_budget(self):
        report = run_audit(AuditContext(), persist=False)
        assert report["within_budget"] is True
        assert report["duration_ms"] >= 0


# ---------------------------------------------------------------------------
# The reference set (ТЗ §12.8)
# ---------------------------------------------------------------------------

class TestReferenceSet:
    """Cases verified by hand, used twice: the rule must find the known problem,
    and after the fix the number must be right."""

    def test_uqeq_style_vwap_is_turnover_over_volume(self):
        from audit import independent as ind

        points = ind.series([
            {"date": "2026-01-05", "close": 100, "trading_volume": 10, "trading_value": 500},
            {"date": "2026-01-06", "close": 60, "trading_volume": 10, "trading_value": 700},
        ])
        assert ind.vwap(points) == pytest.approx(60.0)     # not (100+60)/2 = 80

    def test_kasu_moves_at_one_hundredth_of_a_sum(self):
        from audit import independent as ind

        assert ind.day_change(0.0125, 0.01) == pytest.approx(25.0)

    def test_alkbp_share_count_ratio_is_flagged(self):
        ctx = AuditContext(board=[{"ticker": "ALKBP", "last_price": 8.0,
                                   "shares_outstanding": 25.0, "market_cap": 200_000.0}])
        assert fire("MUL-05", ctx)

    def test_utgap_roe_is_flagged(self):
        ctx = AuditContext(published_multiples=[{"ticker": "UTGAP", "roe": {"value": 10715.33}}])
        assert fire("MUL-09", ctx)

    def test_bngpp_ytd_spread_is_flagged(self):
        ctx = AuditContext(published_metrics_by_period={
            "BNGPP": {1: {"ytd": {"value": 18.42}}, 12: {"ytd": {"value": 542.86}}}})
        assert fire("XSC-03", ctx)

    def test_sane_no_trades_is_not_zero_percent(self):
        ctx = AuditContext(published_map={"tiles": [
            {"ticker": "SANE", "status": "not_traded", "change_pct": 0.0}]})
        assert fire("MKT-04", ctx)

    def test_utyk_has_trades_and_must_have_a_price(self):
        ctx = AuditContext(published_map={"tiles": [
            {"ticker": "UTYK", "trades": 8, "turnover": 34_050_000.0, "last_price": None}]})
        assert fire("MKT-03", ctx)


# ---------------------------------------------------------------------------
# Persistence and the control it enables (ТЗ §12.2, §12.4)
# ---------------------------------------------------------------------------

@pytest.fixture()
def clean_store():
    """Findings for a reserved ticker, removed afterwards.

    The store writes to the project's catalog database on purpose — auditing a
    different file than the application writes would be worse than not auditing.
    """
    from audit import store

    store.init()
    marker = "ZZAUDITTEST"
    yield store, marker
    conn = store._conn()
    try:
        conn.execute("DELETE FROM audit_findings WHERE ticker = ?", (marker,))
        conn.execute("DELETE FROM audit_runs WHERE trigger = 'pytest'")
        conn.commit()
    finally:
        conn.close()


class TestStore:
    def test_the_same_problem_seen_twice_is_one_row(self, clean_store):
        """Twenty runs must not produce twenty rows nobody reads (§12.4)."""
        store, marker = clean_store
        finding = Finding("MUL-09", "ROE вне диапазона", marker, "roe", 100.0, 10715.33)
        run_a = store.start_run("pytest")
        store.record(run_a, [finding])
        run_b = store.start_run("pytest")
        store.record(run_b, [finding])
        rows = store.find_findings(ticker=marker)
        assert len(rows) == 1
        assert rows[0]["seen_count"] == 2
        assert rows[0]["first_seen"] <= rows[0]["last_seen"]

    def test_a_finding_is_resolved_not_deleted(self, clean_store):
        store, marker = clean_store
        run = store.start_run("pytest")
        store.record(run, [Finding("MUL-09", "ROE вне диапазона", marker, "roe")])
        [row] = store.find_findings(ticker=marker)
        updated = store.update_finding(row["id"], status="accepted", note="known exception")
        assert updated["status"] == "accepted" and updated["note"] == "known exception"
        # Accepted findings leave the open list but still exist.
        assert store.find_findings(ticker=marker) == []
        assert store.find_findings(ticker=marker, status="accepted")

    def test_an_unknown_status_is_refused(self, clean_store):
        store, _ = clean_store
        with pytest.raises(ValueError):
            store.update_finding(1, status="probably-fine")


class TestBlockingSuppression:
    def test_a_blocking_finding_removes_the_number_from_publication(self, clean_store):
        """§12.2: the auditor is a control, not a commentary.

        Without this the module would describe a wrong figure accurately while
        the wrong figure kept being published beside the description.
        """
        import api

        store, marker = clean_store
        run = store.start_run("pytest")
        # MUL-01 (independent P/E recompute) stays BLOCKING; MUL-09 became a
        # WARNING under ТЗ мультипликаторов V15 — out-of-range values are now
        # published with the «проверить» flag, so it may not blank a cell.
        store.record(run, [Finding("MUL-01", "P/E не воспроизводится", marker, "pe",
                                   8.0, 42.0)])
        rows = [{"ticker": marker, "pe": {"value": 42.0, "status": "ok"},
                 "pb": {"value": 1.5, "status": "ok"}}]
        withheld = subject_server_market_valuations._apply_audit_blocks(rows)
        assert withheld == 1
        assert rows[0]["pe"]["value"] is None
        assert rows[0]["pe"]["display_value"] == pytest.approx(42.0)
        assert rows[0]["pe"]["display_warning"] is True
        assert rows[0]["pe"]["status"] == "audit_blocked"
        # Only the flagged metric is withheld; the rest of the row still serves.
        assert rows[0]["pb"]["value"] == pytest.approx(1.5)

    def test_the_badge_says_what_was_withheld(self, clean_store):
        store, marker = clean_store
        run = store.start_run("pytest")
        store.record(run, [Finding("MUL-01", "P/E не воспроизводится", marker, "pe")])
        badge = store.ticker_badge(marker)
        assert badge["status"] == "blocking"
        assert badge["metrics_withheld"] == ["pe"]
        assert badge["reasons"]

    BALANCE_FIELDS = ["bvps", "equity_assets", "pb", "roa", "roe"]

    def _board(self, marker, balance_period):
        """Both classes of one issuer, as /api/market/multiples publishes them."""
        metric = {"value": 1.7, "status": "ok"}
        return [{"ticker": t, "issuer_classes": [marker, f"{marker}P"], "balance_period": balance_period,
                 **{k: dict(metric) for k in ("pe", "pb", "ps", "bvps", "roe", "roa", "net_margin", "equity_assets")}}
                for t in (marker, f"{marker}P")]

    @pytest.mark.parametrize("balance_period, withheld", [
        # The board's P/B, BVPS, ROE, ROA and equity/assets stand on the
        # 9-month balance that does not close: all five are withheld, for both classes.
        ("2026Q3", BALANCE_FIELDS),
        # They stand on another balance: a gap in an older period withholds nothing.
        ("2025A", []),
    ])
    def test_a_balance_that_does_not_close_withholds_what_is_built_on_it(self, clean_store, balance_period, withheld):
        """Problem report 20.12.2026 §4.2: HMKB's summary said «Скрыто до
        исправления: баланс и всё, что из него считается, капитализация» while
        the company page showed P/B 1.73, BVPS 63.29 and equity/assets 18.44 —
        the withholding matched the metric «balance» against no published field."""
        store, marker = clean_store
        board = self._board(marker, balance_period)
        ctx = AuditContext(published_multiples=board, statements={marker: {"kind": "bank", "periods": [
            {"period": "2026Q3", "label": "9 мес. 2026", "assets": 14_620_711, "liabilities": 12_000_000, "equity": 1_589_285}]}})
        run_audit(ctx, trigger="pytest", codes=["FIN-01"], ticker=marker)
        rows = self._board(marker, balance_period)
        subject_server_market_valuations._apply_audit_blocks(rows)
        for row in rows:
            assert sorted(k for k, v in row.items() if isinstance(v, dict) and v.get("status") == "audit_blocked") == withheld
            assert all(row[k]["value"] is None for k in withheld)
        badge = store.ticker_badge(marker)
        # The summary says exactly what the board and the company page withhold.
        assert badge["blocking"] == 1 and badge["metrics_withheld"] == withheld
        finding = badge["blocking_findings"][0]
        assert finding["rule_code"] == "FIN-01" and finding["input"]["label"] == "9 мес. 2026"

    @pytest.mark.parametrize("board_period, finding, withheld", [
        # The board writes a year-end balance period as «2016» as well as «2016A» (CBSK).
        ("2016", "balance:2016A", True), ("2016A", "balance:2016A", True), ("2025Q4", "balance:2025A", True),
        ("2016", "balance:2017A", False), ("2026Q3", "balance:2026Q2", False), (None, "balance:2025A", False),
    ])
    def test_the_balance_period_is_read_however_the_board_writes_it(self, board_period, finding, withheld):
        from audit import withhold
        board = [{"ticker": "CBSK", "issuer_classes": ["CBSK"], "balance_period": board_period}]
        assert bool(withhold.decide(finding, "CBSK", board)["fields"]) is withheld

    @pytest.mark.parametrize("months, withheld", [
        # OCBK: the profit is the year's, on balances that close; the nine months' balance spoils only what is of that day.
        ({"kind": "last_year", "year": 2025, "end": "2025-12-31"}, ["bvps", "equity_assets", "pb"]),
        ({"kind": "ttm", "year": 2026, "end": "2026-09-30"}, BALANCE_FIELDS),
        (None, BALANCE_FIELDS),
    ])
    def test_a_return_is_withheld_with_the_balance_it_is_struck_on(self, months, withheld):
        from audit import withhold
        own = {"value": 30.0, "period": months} if months else {"value": 30.0}
        board = [{"ticker": "OCBK", "issuer_classes": ["OCBK"], "balance_period": "2026Q3", "roe": own, "roa": own}]
        assert withhold.decide("balance:2026Q3", "OCBK", board)["fields"] == withheld

    def test_a_finding_with_no_published_figure_behind_it_withholds_nothing(self, clean_store):
        """A capitalisation mismatch (MUL-03) concerns the board's class cap, which
        no audit control can take off the page: it is a reason, not «скрыто»."""
        store, marker = clean_store
        run = store.start_run("pytest")
        store.record(run, [Finding("MUL-03", "капитализация не равна цене, умноженной на число бумаг",
                                   marker, "market_cap", 1.0, 2.0)])
        rows = self._board(marker, "2026Q3")
        assert subject_server_market_valuations._apply_audit_blocks(rows) == 0
        badge = store.ticker_badge(marker)
        assert badge["blocking"] == 1 and badge["metrics_withheld"] == []

    def test_publication_survives_an_audit_outage(self, monkeypatch):
        """An auditor that cannot answer must not blank the board."""
        import api
        import audit

        def boom():
            raise RuntimeError("audit database unavailable")

        monkeypatch.setattr(audit, "blocking_index", boom)
        rows = [{"ticker": "A", "pe": {"value": 8.0, "status": "ok"}}]
        assert subject_server_market_valuations._apply_audit_blocks(rows) == 0
        assert rows[0]["pe"]["value"] == pytest.approx(8.0)


def test_a_finished_audit_run_changes_the_multiples_cache_key(clean_store):
    """The multiples payload carries the auditor's withholding; a run must not
    be hidden behind a cached board until the next trade."""
    from server.market import multiples

    store, _ = clean_store
    before = multiples._audit_version()
    run = store.start_run("pytest")
    store.finish_run(run, status="ok", instruments=0, rules_run=0, counts={}, duration_ms=0)
    assert multiples._audit_version() != before


def test_the_audit_reads_every_filed_period_from_2015(monkeypatch):
    """FIN-01 is fed the statement tables from 2015 (ALSM 2015, BNGP 2018 are
    years the site shows), keyed like the board's balance periods."""
    from server.audit import statements
    from server.catalog import peer_pack

    asked = []

    def columns(ticker, **kw):
        asked.append(kw.get("from_year"))
        keys = ["2015", "2025", "2026-09-30"]
        lines = {"400": [107_890_000, 200_000, 210_000], "770": [23_440_000, 50_000, 60_000],
                 "480": [86_420_000, 150_000, 150_000]}
        return {"template": "industry", "columns": [{"key": k} for k in keys],
                "rows": [{"id": f"F1:{c}", "source_form": "F1", "source_code": c,
                          "cells": {k: {"value": v} for k, v in zip(keys, vs)}} for c, vs in lines.items()]}

    monkeypatch.setattr(peer_pack, "load_columns", columns)
    monkeypatch.setattr(peer_pack, "universe", lambda: [{"ticker": "ALSM"}])
    got = statements.collect()["ALSM"]
    assert set(asked) == {2015}
    assert [(p["period"], p["label"]) for p in got["periods"]] == [("2015A", "2015"), ("2025A", "2025"),
                                                                    ("2026Q3", "9 мес. 2026")]
    assert got["periods"][0]["assets"] == pytest.approx(107_890)
    # 2015 is 1.8% apart (the BNGP 2018 shape); the later periods close.
    assert [f.metric for f in fire("FIN-01", AuditContext(statements={"ALSM": got}))] == ["balance:2015A"]


def test_statements_are_read_again_only_after_a_filing_or_a_failure(monkeypatch):
    """An audit follows every quote load, 53 of them by noon on 22.12.2026."""
    from server.audit import statements
    from server.catalog import peer_pack

    state, asked, broken = ["f1"], [], []

    def issuer(ticker):
        asked.append(ticker)
        if ticker in broken:
            raise OSError("unreadable filing")
        return {"kind": "industry", "periods": [{"period": "2025A"}]}

    monkeypatch.setattr(statements, "fingerprint", lambda: state[0], raising=False)
    monkeypatch.setattr(statements, "reviews", lambda: "", raising=False)
    monkeypatch.setattr(statements, "_issuer", issuer)
    monkeypatch.setattr(peer_pack, "universe", lambda: [{"ticker": "UZTL"}, {"ticker": "ALSM"}])
    assert list(statements.collect()) == list(statements.collect()) == ["UZTL", "ALSM"]
    assert asked == ["UZTL", "ALSM"]
    state[0] = "f2"
    broken.append("ALSM")
    assert list(statements.collect()) == ["UZTL"]
    broken.clear()  # one unreadable issuer is asked again by the next audit
    assert list(statements.collect()) == ["UZTL", "ALSM"]
    assert len(asked) == 6


def test_src_03_names_the_period_and_the_figures_without_a_report():
    """Review: GRBK's reason «У публикуемого числа нет ссылки на отчёт» named
    neither the figure nor its period."""
    ctx = AuditContext(financials={"GRBK": {"year": 2022, "quarter": 2, "report_id": None, "revenue": 2_691_184_300.0,
                                            "net_income": 6_358_220_900.0, "total_liabilities": 2_748_366_110.0,
                                            "cash": None}})
    found = fire("SRC-03", ctx)
    assert len(found) == 1
    message = found[0].message
    assert "6 мес. 2022" in message and "выручка" in message and "чистая прибыль" in message and "обязательства" in message
    assert found[0].input["figures"] == ["revenue", "net_income", "total_liabilities"]
    assert fire("SRC-03", AuditContext(financials={"X": {"year": 2025, "report_id": None, "revenue": 1.0}}))[0].message \
        == "у показателей за 2025 (выручка) нет ссылки на исходный отчёт"
