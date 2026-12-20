"""Apply session access to data routers before creating version aliases."""
import os

from fastapi import APIRouter, Depends, Header, Request
from fastapi.routing import APIRoute

from server.auth.access import _require_admin, _require_user
from server.auth.app_guest import _require_reader
from server.auth.local import local_preview


COLLECTOR_READS = frozenset({
    '/api/market/stocks', '/api/market/financials', '/api/market/ratios', '/api/market/audit',
    '/api/coverage', '/api/securities', '/api/bonds', '/api/news/feed', '/api/facts/{ticker}', '/api/terminal/screener',
    '/api/terminal/filing-metrics', '/api/company/{ticker}/financials/columns',
})


def _require_member(request: Request, authorization: str | None = Header(default=None),
                    x_app_guest: str | None = Header(default=None)):
    """The production guard, or an anonymous read on a loopback-only local setup."""
    if not authorization and local_preview(request):
        return None
    return _require_reader(request, authorization, x_app_guest)


def include_member_router(app, router):
    # Only an app started for local development installs the anonymous
    # loopback exception; every other build asks for a session or the mobile app's guest pass.
    guard = _require_member if os.getenv('APP_ENV') == 'local' else _require_reader
    mounted = APIRouter()
    mounted.include_router(router)
    for route in mounted.routes:
        if isinstance(route, APIRoute) and route.path in COLLECTOR_READS:
            app.add_api_route('/api/admin/collector' + route.path[len('/api'):], route.endpoint,
                             methods=['GET'], dependencies=[*route.dependencies, Depends(_require_admin)],
                             response_model=route.response_model, include_in_schema=False,
                             name=route.name + '__collector')
        if (isinstance(route, APIRoute) and not route.path.startswith('/api/admin/')
                and route.path != '/api/terminal/events'):
            route.dependencies.insert(0, Depends(guard))
    app.include_router(mounted)


def _declared_max_age(cache_control: bytes) -> int:
    for directive in cache_control.decode('latin-1').split(','):
        name, _, value = directive.strip().partition('=')
        if name.lower() == 'max-age':
            try:
                return max(0, int(value.strip().strip('"')))
            except ValueError:
                return 0
    return 0


class PrivateApiCacheMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        async def private_send(message):
            route = scope.get('route')
            protected = isinstance(route, APIRoute) and (
                '/admin/collector/' in route.path or any(
                    dependency.call in (_require_user, _require_reader, _require_member) for dependency in route.dependant.dependencies))
            if message['type'] == 'http.response.start' and protected:
                existing = dict(message.get('headers', [])).get(b'cache-control', b'')
                if b'no-store' in existing:
                    await send(message)
                    return
                headers = [(k, v) for k, v in message.get('headers', [])
                           if k.lower() not in (b'cache-control', b'x-max-age')]
                headers.append((b'cache-control', b'private, no-store'))
                # The browser's cache is keyed by URL, not by account, so it stays
                # off; the freshness the route declared goes to the app's own
                # per-account memory instead (session/sharedReads.js).
                seconds = _declared_max_age(existing) if 200 <= message.get('status', 0) < 300 else 0
                if seconds:
                    headers.append((b'x-max-age', str(seconds).encode()))
                message['headers'] = headers
            await send(message)
        private = scope['type'] == 'http' and scope.get('path', '').startswith('/api/')
        await self.app(scope, receive, private_send if private else send)
