"""Apply session access to data routers before creating version aliases."""
from fastapi import APIRouter, Depends
from fastapi.routing import APIRoute

from server.auth.access import _require_admin, _require_user


COLLECTOR_READS = frozenset({
    '/api/market/stocks', '/api/market/financials', '/api/market/ratios', '/api/market/audit',
    '/api/coverage', '/api/securities', '/api/bonds', '/api/news/feed', '/api/facts/{ticker}', '/api/terminal/screener',
    '/api/terminal/filing-metrics', '/api/company/{ticker}/financials/columns',
})


def include_member_router(app, router):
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
            route.dependencies.insert(0, Depends(_require_user))
    app.include_router(mounted)


class PrivateApiCacheMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        async def private_send(message):
            route = scope.get('route')
            protected = isinstance(route, APIRoute) and (
                '/admin/collector/' in route.path or any(
                    dependency.call is _require_user for dependency in route.dependant.dependencies))
            if message['type'] == 'http.response.start' and protected:
                existing = dict(message.get('headers', [])).get(b'cache-control', b'')
                if b'no-store' in existing:
                    await send(message)
                    return
                headers = [(k, v) for k, v in message.get('headers', [])
                           if k.lower() != b'cache-control']
                message['headers'] = [*headers, (b'cache-control', b'private, no-store')]
            await send(message)
        private = scope['type'] == 'http' and scope.get('path', '').startswith('/api/')
        await self.app(scope, receive, private_send if private else send)
