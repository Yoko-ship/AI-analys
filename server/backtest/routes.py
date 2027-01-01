"""What the backtest and the simulation read. Open as other market data: to members and with the guest pass."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, HTTPException, Path, Query, Request, Response
from fastapi.responses import JSONResponse

import server.http as http
from server.backtest import prepared, simulation
from server.backtest.settings import settings

router = APIRouter()
Lang = Literal['ru', 'uz', 'en']
MOST_HISTORIES = 20


async def _market() -> prepared.Market:
    try:
        return await prepared.read()
    except prepared.Unavailable:
        raise HTTPException(status_code=503, detail='Price history is temporarily unavailable') from None


@router.get('/api/backtest/settings')
def api_backtest_settings(request: Request) -> Response:
    return http._etag_json(request, {'ok': True, **settings()}, max_age=300)


@router.get('/api/backtest/securities')
async def api_backtest_securities(request: Request, lang: Lang = 'ru') -> Response:
    return http._etag_bytes(request, prepared.securities(await _market(), lang), max_age=60)


@router.get('/api/backtest/history/{ticker}')
async def api_backtest_history(request: Request, ticker: str = Path(max_length=16), lang: Lang = 'ru') -> Response:
    ticker = ticker.strip().upper()
    found = await prepared.histories(await _market(), [ticker], lang)
    if ticker not in found:
        raise HTTPException(status_code=404, detail='Unknown share')
    return http._etag_bytes(request, found[ticker], max_age=60)


@router.get('/api/backtest/histories')
async def api_backtest_histories(request: Request, tickers: str = Query(max_length=400), lang: Lang = 'ru') -> Response:
    asked = list(dict.fromkeys(ticker for t in tickers.split(',') if (ticker := t.strip().upper())))
    if not 1 <= len(asked) <= MOST_HISTORIES:
        raise HTTPException(status_code=422, detail=f'Ask for 1 to {MOST_HISTORIES} shares')
    found = await prepared.histories(await _market(), asked, lang)
    items = b','.join(b'%s:%s' % (prepared.encoded(ticker), body) for ticker, body in found.items())
    return http._etag_bytes(request, b'{"ok":true,"items":{%s}}' % items, max_age=60)


# Both are reads: the server keeps nothing of a simulation, so the guest pass is enough.
async def _played(answer) -> Response:
    try:
        return JSONResponse(await answer, headers={'Cache-Control': 'no-store'})
    except simulation.Refused as why:
        raise HTTPException(status_code=why.status, detail={'code': why.code}, headers={'Cache-Control': 'no-store'}) from None


@router.get('/api/backtest/simulation')
async def api_backtest_simulation(ticker: str | None = Query(default=None, max_length=16), hidden: bool = True,
                                  start: simulation.Start = '3y', drawn: str | None = None, lang: Lang = 'ru') -> Response:
    """The days before the first move, and the token that gives the next one. Without a ticker: any share that
    trades, but those played before, which the `drawn` of the last start tells."""
    ticker = ticker.strip().upper() if ticker else None
    return await _played(simulation.begin(await _market(), ticker=ticker or None, hidden=hidden, start=start, lang=lang, memo=drawn))


@router.get('/api/backtest/simulation/next')
async def api_backtest_simulation_next(token: str = Query(min_length=1, max_length=600), lang: Lang = 'ru') -> Response:
    """One more day. With the last one: which share it was, and the dates."""
    return await _played(simulation.following(await _market(), token, lang))
