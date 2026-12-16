"""Anonymous catalog reads exist only on a loopback, local-database development setup."""
from types import SimpleNamespace

import pytest

from server.auth.local import local_preview

LOCAL_DB = 'postgresql://app:secret@127.0.0.1:55441/uzstock'


def request(method='GET', client='127.0.0.1', host='127.0.0.1', site=None):
    return SimpleNamespace(method=method, client=SimpleNamespace(host=client) if client else None,
                           url=SimpleNamespace(hostname=host),
                           headers={'sec-fetch-site': site} if site else {})


def test_a_local_read_against_a_local_database_is_allowed(monkeypatch):
    monkeypatch.setenv('APP_ENV', 'local')
    for host in ('127.0.0.1', 'localhost', '::1'):
        assert local_preview(request(client=host, host=host), LOCAL_DB)


@pytest.mark.parametrize('env,req,db', [
    ('production', request(), LOCAL_DB),
    (None, request(), LOCAL_DB),
    ('local', request(method='POST'), LOCAL_DB),
    ('local', request(client='10.0.0.7'), LOCAL_DB),
    ('local', request(client=None), LOCAL_DB),
    ('local', request(host='uzstock.uz'), LOCAL_DB),
    ('local', request(site='cross-site'), LOCAL_DB),
    ('local', request(), 'postgresql://app:secret@db.railway.internal:5432/uzstock'),
    ('local', request(), 'not a connection string ='),
])
def test_anything_else_needs_a_session(monkeypatch, env, req, db):
    if env is None:
        monkeypatch.delenv('APP_ENV', raising=False)
    else:
        monkeypatch.setenv('APP_ENV', env)
    assert not local_preview(req, db)


def test_only_a_local_app_installs_the_exception(monkeypatch):
    from fastapi import APIRouter, FastAPI
    from server.auth import member_routes
    from server.auth.app_guest import _require_reader

    def mounted(env):
        monkeypatch.setenv('APP_ENV', env)
        router, app = APIRouter(), FastAPI()
        router.add_api_route('/api/thing', lambda: {'ok': True}, methods=['GET'])
        member_routes.include_member_router(app, router)
        route = next(r for r in app.routes if getattr(r, 'path', '') == '/api/thing')
        return {d.call for d in route.dependant.dependencies}

    assert mounted('production') == {_require_reader}
    assert mounted('local') == {member_routes._require_member}
