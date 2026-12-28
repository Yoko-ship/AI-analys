"""«Было и стало» (ТЗ аудитора §9): the figures as they stood before the new
rules are kept once, and the administrator reads them beside today's."""
import sqlite3

import migrations
from catalogue.storage import get_catalog_conn

[STEP] = [m for m in migrations.MIGRATIONS if m.version == 22]


def before(conn):
    conn.execute('CREATE TABLE IF NOT EXISTS unified_metrics (ticker TEXT, metric TEXT, value REAL, period TEXT, report_date TEXT, price_date TEXT, status TEXT, reason TEXT, inputs TEXT, calculated_at TEXT)')
    conn.executemany('INSERT INTO unified_metrics (ticker,metric,value,period,status,reason,calculated_at) VALUES (?,?,?,?,?,?,?)', [
        ('AA', 'pb', None, 'на 30.09.2026', 'report_error', 'ошибка в отчёте', 'x'), ('AA', 'roe', 5.0, '2025', 'ok', None, 'x'), ('AA', 'roa', 2.0, '2025', 'ok', None, 'x')])
    conn.execute("CREATE TABLE IF NOT EXISTS audit_findings (id INTEGER PRIMARY KEY, run_id TEXT, rule_code TEXT, ticker TEXT, metric TEXT, severity TEXT, message TEXT, status TEXT, note TEXT, first_seen TEXT, last_seen TEXT, fingerprint TEXT)")
    conn.executemany('INSERT INTO audit_findings (run_id,rule_code,ticker,metric,severity,message,status,first_seen,last_seen,fingerprint) VALUES (?,?,?,?,?,?,?,?,?,?)',
                     [('r', 'FIN-01', 'AA', 'balance:2026Q3', 'blocking', 'снят', 'new', 'x', 'x', 'f1'), ('r', 'FIN-02', 'AA', 'assets', 'blocking', 'старое', 'fixed', 'x', 'x', 'f2')])
    conn.commit()


def test_the_snapshot_is_taken_once_and_only_of_open_findings():
    conn = sqlite3.connect(':memory:')
    before(conn)
    assert migrations.upgrade(conn, [STEP])['ok'] is True
    conn.execute("UPDATE unified_metrics SET value = 9 WHERE metric = 'roe'")
    STEP.apply(conn)  # must neither raise nor overwrite what was kept
    assert conn.execute("SELECT value FROM audit_snapshot_metrics WHERE metric = 'roe'").fetchall() == [(5.0,)]
    assert conn.execute('SELECT rule_code, taken_at IS NOT NULL FROM audit_snapshot_findings').fetchall() == [('FIN-01', 1)]


def test_a_database_without_either_table_still_starts():
    conn = sqlite3.connect(':memory:')
    assert migrations.upgrade(conn, [STEP])['ok'] is True
    assert conn.execute('SELECT COUNT(*) FROM audit_snapshot_metrics').fetchone() == (0,)


def test_what_changed_is_listed_with_its_reason(tmp_path, monkeypatch):
    from server.audit import changes
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'changes.db'))
    conn = get_catalog_conn()
    before(conn)
    assert migrations.upgrade(conn, [STEP])['ok'] is True
    conn.execute("UPDATE unified_metrics SET value = 1.19, status = 'ok', reason = NULL WHERE metric = 'pb'")
    conn.execute("UPDATE unified_metrics SET value = NULL, status = 'negative_equity', reason = 'капитал отрицательный' WHERE metric = 'roe'")
    conn.execute("UPDATE audit_findings SET status = 'fixed' WHERE rule_code = 'FIN-01'")
    conn.execute("INSERT INTO unified_metrics (ticker,metric,value,status,calculated_at) VALUES ('BB','pe',4.0,'ok','x')")
    conn.commit()
    conn.close()
    got = changes.read()
    rows = {(r['ticker'], r['metric']): r for r in got['figures']}
    assert {k: r['change'] for k, r in rows.items()} == {('AA', 'pb'): 'appeared', ('AA', 'roe'): 'gone', ('BB', 'pe'): 'appeared'}
    assert (rows['AA', 'pb']['before'], rows['AA', 'pb']['after']) == (None, 1.19)
    assert rows['AA', 'roe']['reason'] == 'капитал отрицательный' and ('AA', 'roa') not in rows
    assert [(f['rule'], f['change']) for f in got['findings']] == [('FIN-01', 'closed')]
    body = changes.csv(got)
    assert body.startswith('\ufeff') and 'AA;P/B;;1,19;появилось' in body


def test_no_snapshot_says_so(tmp_path, monkeypatch):
    from server.audit import changes
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'none.db'))
    get_catalog_conn().close()
    assert changes.read() == {'taken_at': None, 'figures': [], 'findings': []}
