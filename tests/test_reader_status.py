"""The one line a reader is told about a company's figures, and that the
auditor's own tables never leave the server for anyone but the administrator."""
import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import api
import server.auth.access as access
from server.audit import reader

GRID = {'keys': ['2021', '2024', '2025', 'asof:2026-09-30'], 'ytd': 3}


def view(*checks, grid=GRID):
    return {'supported': True, 'grid': grid, 'dq': [{'lvl': 'block', 'args': {}, 'code': 'balance_gap', **c} for c in checks]}


def finding(rule, period, status='new', **input):
    return {'rule_code': rule, 'metric': f'x:{period}', 'status': status, 'input': {'period': period, **input}}


def told(v, found=(), accepted=(), warnings=True):
    s = reader.judge(v, list(found), list(accepted), warnings=warnings)
    return s['status'], s['year'], [(r['kind'], r['period']) for r in s['reasons']]


def test_a_company_without_findings_has_none():
    assert told(view()) == ('ok', None, [])


def test_a_wrong_balance_of_the_last_report_is_a_warning():
    assert told(view({'row': 'bal', 'y': 3}), [finding('FIN-01', '2026Q3')]) == ('warning', None, [('balance', '2026Q3')])


def test_the_last_full_year_counts_too_the_twelve_months_are_made_of_it():
    assert told(view(), [finding('FIN-15', '2025A')])[0] == 'warning'


def test_an_old_year_is_a_grey_note_naming_the_latest_such_year():
    assert told(view({'row': 'jump', 'y': 0, 'code': 'assets_jump'}), [finding('FIN-06', '2019A')]) == \
        ('note', 2021, [('scale', '2021A'), ('scale', '2019A')])


def test_a_finding_the_owner_rejected_does_not_touch_the_status():
    v = view({'row': 'bal', 'y': 3})
    assert told(v, accepted=[finding('FIN-01', '2026Q3', 'accepted')]) == ('ok', None, [])
    # Another period's rejection says nothing of this one.
    assert told(v, accepted=[finding('FIN-01', '2025A', 'accepted')])[0] == 'warning'


def test_what_is_only_the_sites_own_business_is_not_said_to_readers():
    assert told(view({'row': 'zero', 'y': 3, 'lvl': 'warn'}), [finding('MKT-11', None), finding('FIN-23', '2025A'), finding('FIN-02', '2025A')]) == ('ok', None, [])


def test_until_the_owner_turns_warnings_on_none_is_shown_and_none_is_denied():
    assert told(view(), [finding('FIN-01', '2026Q3')], warnings=False) == (None, None, [])
    # The rules of this change are the registry's alone until then.
    assert told(view(), [finding('FIN-28', '2021A')], warnings=False) == ('ok', None, [])
    assert told(view(), [finding('FIN-28', '2021A')]) == ('note', 2021, [('twice', '2021A')])
    assert told(view(), [finding('FIN-01', '2021A')], warnings=False) == ('note', 2021, [('balance', '2021A')])


SERVICE = {'dq', 'audit', 'auditIssuer', 'lvl', 'blocking', 'warnings', 'metrics_withheld', 'blocking_findings', 'rule_code', 'rule'}


def keys(value):
    if isinstance(value, dict):
        return set(value) | {k for v in value.values() for k in keys(v)}
    return {k for v in value for k in keys(v)} if isinstance(value, list) else set()


def as_member(monkeypatch, role=None):
    user = SimpleNamespace(id=7, email='reader@example.test')
    monkeypatch.setattr(access.identity.web_auth_store.sessions, 'get_user_by_token', lambda token: user if token == 'member' else None)
    monkeypatch.setattr(access, '_admin_role', lambda *_a, **_k: role)
    return {'Authorization': 'Bearer member'}


FULL = {'ok': True, 'supported': True, 'kind': 'bank', 'grid': GRID, 'lines': {}, 'pl': [{'withheld': [{'form': 'BANK_PL', 'line': '4е'}]}, {}, {}, {}],
        'dq': [{'lvl': 'block', 'row': 'bal', 'y': 3, 'code': 'bank_balance_gap', 'args': {'pct': 7.0}},
               {'lvl': 'warn', 'row': 'bal', 'y': 2, 'code': 'balance_drift', 'args': {'pct': .7}},
               {'lvl': 'warn', 'row': 'bal', 'y': 2, 'code': 'balance_not_shown', 'args': {}},
               {'lvl': 'info', 'row': 'have', 'y': 1, 'code': 'no_report', 'args': {}},
               {'lvl': 'warn', 'row': 'filing', 'y': 0, 'code': 'filing_sum', 'args': {'form': 'BANK_PL', 'line': '4е', 'col': 'current', 'filed': 1, 'computed': 2}},
               {'lvl': 'warn', 'row': 'filing', 'y': 2, 'code': 'filing_sum', 'args': {'form': 'BANK_BS', 'line': '7', 'col': 'current', 'filed': 1, 'computed': 2}},
               {'lvl': 'block', 'row': 'next', 'y': 0, 'code': 'close_shifted', 'args': {'factor': 100}}],
        'audit': [{'rule': 'FIN-01', 'lvl': 'block', 'y': 3, 'args': {}}], 'auditIssuer': []}


@pytest.fixture
def page(monkeypatch):
    from server.catalog import issuer_service
    monkeypatch.setattr(issuer_service, 'statement', lambda ticker, ccy='UZS': FULL)


def test_a_reader_gets_the_page_without_the_auditors_tables(monkeypatch, page):
    body = TestClient(api.app).get('/api/catalog/issuer/OCBK/view', headers=as_member(monkeypatch)).json()
    assert not keys(body) & SERVICE
    # Only what the tabs say of a figure they do not show.
    assert [(w['y'], w['code']) for w in body['why']] == [(3, 'bank_balance_gap'), (2, 'balance_not_shown'), (1, 'no_report'), (0, 'filing_sum'), (0, 'close_shifted')]
    assert 'dq' in FULL, 'the kept page is not touched'


def test_a_reader_gets_the_status_and_no_counts(monkeypatch, page):
    monkeypatch.setattr(reader, '_findings', lambda ticker: ([finding('FIN-01', '2026Q3')], []))
    monkeypatch.setattr(reader, '_lead', lambda ticker: ticker)
    body = TestClient(api.app).get('/api/audit/badge/OCBK', headers=as_member(monkeypatch)).json()
    assert set(body) == {'ok', 'ticker', 'status', 'year', 'reasons', 'last_run_at'}
    assert not keys(body) & SERVICE and 'FIN-' not in json.dumps(body)


ADMIN = ['/api/admin/catalog/issuer/OCBK/quality', '/api/admin/catalog/issuer-registry', '/api/admin/audit/badge/OCBK', '/api/admin/audit/changes.csv', '/api/admin/audit/warnings']


@pytest.mark.parametrize('path', ADMIN)
@pytest.mark.parametrize('prefix', ['/api', '/api/v2'])
def test_the_service_tables_are_the_administrators_alone(monkeypatch, page, path, prefix):
    client, url = TestClient(api.app), path.replace('/api', prefix, 1)
    assert client.get(url).status_code == 401
    assert client.get(url, headers=as_member(monkeypatch)).status_code == 403
    assert client.get(url, headers=as_member(monkeypatch, 'editor')).status_code == 403


def test_the_registry_has_left_the_readers_address(monkeypatch):
    assert TestClient(api.app).get('/api/catalog/issuer-registry', headers=as_member(monkeypatch)).status_code == 404


def test_an_administrator_gets_the_tables(monkeypatch, page):
    head = as_member(monkeypatch, 'administrator')
    body = TestClient(api.app).get('/api/admin/catalog/issuer/OCBK/quality', headers=head).json()
    assert body['dq'] == FULL['dq'] and body['audit'] == FULL['audit'] and body['auditIssuer'] == [] and 'lines' not in body


def _missing(y, code='no_annual_report'):
    return {'row': 'have', 'y': y, 'code': code, 'lvl': 'info', 'args': {}}


def test_the_page_names_the_annual_reports_that_are_missing_and_the_last_one_there_is():
    from server.catalog.issuer_view import reports_told
    grid = {'keys': ['2020', '2021', '2022', '2023', '2024', '2025', 'asof:2026-09-30'], 'ytd': 6}
    # BNGP: 2025 alone is missing.
    assert reports_told(grid, [_missing(5)], []) == {'unread': [], 'absent': ['2025'], 'last': 'asof:2026-09-30', 'old': False}
    # KSCM: 2021 is there but was not read, nothing was filed since.
    kscm = [_missing(1, 'report_unreadable'), *(_missing(i) for i in (2, 3, 4, 5))]
    assert reports_told(grid, kscm, []) == {'unread': ['2021'], 'absent': ['2022', '2023', '2024', '2025'], 'last': 'asof:2026-09-30', 'old': False}
    # A gap with later annual reports after it is not today's news.
    assert reports_told(grid, [_missing(2)], []) is None
    assert reports_told(grid, [], []) is None
    # Old is said only when nothing newer exists: of the latest report there is.
    stale = {'keys': ['2020', '2021', '2022', '2023', '2024'], 'ytd': -1}
    assert reports_told(stale, [], [{'rule': 'FIN-08', 'args': {}}]) == {'unread': [], 'absent': [], 'last': '2024', 'old': True}
