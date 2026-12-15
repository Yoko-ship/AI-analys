"""Opening a company in the catalog stays cheap as its history grows.

The page asks six endpoints at once. They slowed each other down by rescanning
every filing for every period, parsing the same filings in each request,
repeating the same lookups, and working on the main loop.
"""
import ast
import asyncio
import json
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor

import pytest
from starlette.requests import Request

from financial_columns import filing_cache, matrix, periods, source_store
from tests.test_financial_columns_store import bank_data, isolated_store, record  # noqa: F401

ROOT = Path(__file__).resolve().parents[1]


def history(years):
    rows = []
    for year in range(2026 - years, 2026):
        for month in ('03-31', '06-30', '09-30', '12-31'):
            for kind, form in (('flow', 'F2'), ('stock', 'F1')):
                end = f'{year}-{month}'
                rows.append({'metric_id': kind, 'raw_label': kind, 'source_form': form, 'source_code': kind,
                             'kind': kind, 'unit': 'UZS_thousand', 'value': '1', 'quality': 'valid', 'role': 'PRIMARY',
                             'period_end': end, 'period_start': f'{year}-01-01' if kind == 'flow' else end,
                             'standard': 'NSBU', 'scope': 'separate', 'issuer_id': '1'})
    return rows


@pytest.mark.parametrize('mode', ['annual', 'quarter', 'interim'])
def test_table_work_grows_with_the_filings_not_with_filings_times_periods(mode, monkeypatch):
    original, calls = periods.statement_end, []
    monkeypatch.setattr(periods, 'statement_end', lambda row: calls.append(1) or original(row))

    def work(years):
        calls.clear()
        matrix.build(history(years), mode=mode)
        return len(calls)
    assert work(16) <= work(4) * 4.5


def test_parallel_requests_parse_a_filing_once_and_see_a_new_one_at_once(isolated_store, monkeypatch):
    filing_cache.clear()
    data = bank_data()
    first = record(data)
    original, parsed = json.loads, []
    monkeypatch.setattr(filing_cache.json, 'loads', lambda text: parsed.append(1) or original(text))

    def read(_=None):
        return source_store.read('217', standard='NSBU', scope='separate')
    with ThreadPoolExecutor(6) as pool:
        results = list(pool.map(read, range(6)))
    assert len(parsed) == 1
    assert all(r == results[0] for r in results) and results[0][0]['source_version'] == first
    # The version list is never reused, so a corrected filing shows immediately.
    second = record(data, urls={'excel_url': data['income']['source_url'], 'published_at': '2026-11-20'})
    assert second != first and read()[0]['source_version'] == second


def test_building_a_table_leaves_the_shared_filings_as_stored(isolated_store):
    from financial_columns import observations
    filing_cache.clear()
    record(bank_data())
    docs = source_store.read('217', standard='NSBU', scope='separate')
    before = json.dumps(docs, sort_keys=True)
    rows = observations.nsbu(docs)
    observations.check(rows)
    for row in rows:
        row.update(value=None, quality='blocked')
    docs[0]['scope'] = 'changed by a caller'
    assert json.dumps(source_store.read('217', standard='NSBU', scope='separate'), sort_keys=True) == before


def test_shared_filings_stay_within_their_memory_limit(monkeypatch):
    filing_cache.clear()
    monkeypatch.setattr(filing_cache, 'MAX_TEXT', 100)
    text = json.dumps({'rows': 'x' * 28})
    for n in range(10):
        assert filing_cache.documents('issuer', [str(n)], lambda ids: [(i, text) for i in ids]) == [{'rows': 'x' * 28}]
    assert 0 < len(filing_cache._entries) * len(text) <= 100
    filing_cache.clear()


def test_one_company_read_repeats_no_lookup(monkeypatch):
    """The endpoints behind a company opening run inside one read batch."""
    import issuer_analysis_api
    from catalogue import read_batch
    from reporting import reads
    from server.company import financials
    from server.terminal import service
    batches = []

    def seen(*args, **kwargs):
        batches.append(read_batch._current.get())
        raise LookupError
    monkeypatch.setattr(financials.catalogue_filings, 'get_company_index', seen)
    monkeypatch.setattr(service.organization, 'organization_kind', seen)
    monkeypatch.setattr(reads, 'read_report', seen)
    for call in (lambda: asyncio.run(financials.financial_series('HMKB')),
                 lambda: asyncio.run(service.issuer('HMKB')),
                 lambda: issuer_analysis_api._sector_ai_report({}, 'nsbu', None, 'separate', 'ru')):
        batches.clear()
        with pytest.raises((LookupError, financials.FinancialDataUnavailable)):
            call()
        assert batches and all(batch is not None for batch in batches)


def test_bank_statistics_read_only_the_datasets_a_screen_shows(monkeypatch):
    from server.terminal import cbu
    read = []
    monkeypatch.setattr(cbu, 'latest', lambda kind, *year: read.append(kind))
    shown = cbu.context()
    assert 'fsi' not in read and 'fsi' not in shown


def test_a_response_is_encoded_once_and_revalidates():
    from server import http

    def request(**headers):
        return Request({'type': 'http', 'headers': [(k.encode(), v.encode()) for k, v in headers.items()]})
    payload = {'имя': 'Хамкорбанк', 'values': (1, None, 2.5)}
    response = http._etag_json(request(), payload, max_age=60)
    assert json.loads(response.body) == {'имя': 'Хамкорбанк', 'values': [1, None, 2.5]}
    assert response.headers['content-type'] == 'application/json'
    again = http._etag_json(request(**{'if-none-match': response.headers['etag']}), payload, max_age=60)
    assert again.status_code == 304 and again.headers['etag'] == response.headers['etag']


# Nothing here opens a database or a file.
IMMEDIATE = {'/api/auth/me', '/api/auth/oauth/google/start', '/api/auth/options', '/api/config', '/robots.txt',
             '/api/admin/terminal/catalogue', '/api/admin/terminal/export'}


def test_no_read_endpoint_works_on_the_main_loop():
    """An ``async def`` that never awaits stalls every other request while it reads."""
    blocking = []
    for path in sorted((ROOT / 'server').rglob('*.py')):
        for node in ast.walk(ast.parse(path.read_text(encoding='utf-8'))):
            if not isinstance(node, ast.AsyncFunctionDef):
                continue
            routes = [d.args[0].value for d in node.decorator_list if isinstance(d, ast.Call)
                      and isinstance(d.func, ast.Attribute) and d.func.attr == 'get'
                      and d.args and isinstance(d.args[0], ast.Constant)]
            waits = any(isinstance(n, (ast.Await, ast.AsyncWith, ast.AsyncFor)) for n in ast.walk(node))
            if not waits:
                blocking += [route for route in routes if route not in IMMEDIATE]
    assert blocking == []
