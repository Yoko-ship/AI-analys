"""Drawings, the set of indicators and saved strategies: a member's own, in their profile."""
from __future__ import annotations

import asyncio
import json
import logging
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Path
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, model_validator

from identity.charting import Changed, NameTaken
import server.auth.access as auth_access
import web_auth

router = APIRouter()
logger = logging.getLogger(__name__)

# What frontend/src/lib/chartDrawings.js can draw, and its bounds.
Tool = Literal['trend', 'ray', 'extended', 'hline', 'vline', 'channel', 'rect', 'fib', 'xabcd', 'long', 'short', 'brush', 'text', 'emoji', 'ruler']
MOST_DRAWN = 1_000_000  # characters of one security's drawings
Ticker = Annotated[str, Path(pattern=r'^[A-Za-z0-9]{2,16}$')]
Identifier = Annotated[int, Path(ge=1, le=9223372036854775807)]
Text = Annotated[str, Field(pattern=r'^[^\x00-\x1f\x7f]*$')]
Percent = Annotated[FiniteFloat, Field(ge=0, le=100_000)]


class Strict(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)


class Point(Strict):
    time: FiniteFloat
    price: FiniteFloat


class Drawing(Strict):
    id: Text = Field(min_length=1, max_length=60)
    tool: Tool
    points: list[Point] = Field(min_length=1, max_length=400)
    splits: list[tuple[Annotated[str, Field(pattern=r'^\d{4}-\d{2}-\d{2}$')], Annotated[FiniteFloat, Field(gt=0)]]] = Field(default=[], max_length=50)
    text: Text | None = Field(default=None, max_length=80)
    color: str | None = Field(default=None, pattern=r'^#[0-9a-fA-F]{6}$')


class Drawings(Strict):
    items: list[Drawing] = Field(max_length=100)
    revision: int | None = Field(default=None, ge=0)

    @model_validator(mode='after')
    def bounded(self):
        if len({item.id for item in self.items}) < len(self.items):
            raise ValueError('Two drawings have one id')
        if len(json.dumps(self.stored())) > MOST_DRAWN:
            raise ValueError('Too many drawings on one chart')
        return self

    def stored(self) -> list[dict[str, Any]]:
        return [item.model_dump(exclude_none=True) for item in self.items]


class ChartSettings(Strict):
    indicators: list[Annotated[str, Field(pattern=r'^[A-Za-z0-9_.:-]{1,40}$')]] = Field(max_length=40)

    @model_validator(mode='after')
    def once_each(self):
        if len(set(self.indicators)) < len(self.indicators):
            raise ValueError('An indicator is named twice')
        return self


class Operand(Strict):
    id: str = Field(pattern=r'^[a-z][a-z0-9]{0,15}$')
    params: dict[Annotated[str, Field(pattern=r'^[a-z]{1,4}$')], FiniteFloat] | None = Field(default=None, max_length=4)
    value: FiniteFloat | None = None

    @model_validator(mode='after')
    def number_or_indicator(self):
        if (self.id == 'num') != (self.value is not None):
            raise ValueError('A number has a value, an indicator has none')
        return self


class Rule(Strict):
    left: Operand
    op: Literal['xa', 'xb', 'gt', 'lt']
    right: Operand


class StrategyRules(Strict):
    buy: list[Rule] = Field(max_length=4)
    sell: list[Rule] = Field(max_length=4)
    buyMode: Literal['all', 'any'] = 'all'
    sellMode: Literal['all', 'any'] = 'all'
    hold: bool = False
    stop: Percent = 0
    take: Percent = 0
    maxHold: Percent = 0
    partPct: Percent = 0
    partGain: Percent = 0

    @model_validator(mode='after')
    def buys(self):
        if not self.buy and not self.hold:
            raise ValueError('There is nothing to save: no conditions to buy')
        return self


class Result(Strict):
    """How it did when it was saved: «+24%», «URTS, D · 3Г»."""
    net_pct: FiniteFloat | None = None
    where: Text = Field(default='', max_length=120)


Name = Annotated[Text, Field(min_length=1, max_length=60)]


class NewStrategy(Strict):
    name: Name
    strategy: StrategyRules
    result: Result | None = None


class StrategyChange(Strict):
    name: Name | None = None
    strategy: StrategyRules | None = None
    result: Result | None = None
    revision: int | None = Field(default=None, ge=1)

    @model_validator(mode='after')
    def something(self):
        if not self.changes():
            raise ValueError('Nothing to change')
        return self

    def changes(self) -> dict[str, Any]:
        """What was sent. A result can be taken away with null; a name or the rules cannot."""
        sent = self.model_dump(include=self.model_fields_set - {'revision'}, exclude={'strategy'})
        if self.strategy:
            sent['strategy'] = _rules(self.strategy)
        return {key: value for key, value in sent.items() if value is not None or key == 'result'}


def _rules(strategy: StrategyRules) -> dict[str, Any]:
    return strategy.model_dump(exclude_none=True)


async def _stored(method: str, *args: Any) -> Any:
    try:
        return await asyncio.wait_for(asyncio.to_thread(getattr(web_auth.web_auth_store.charting, method), *args), timeout=15)
    except (Changed, NameTaken) as exc:
        code = 'changed' if isinstance(exc, Changed) else 'name_taken'
        raise HTTPException(status_code=409, detail={'code': code, 'message': str(exc)}) from None
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None
    except Exception:
        logger.exception('Chart data of a member could not be stored or read')
        raise HTTPException(status_code=503, detail='Saved charts are temporarily unavailable', headers={'Cache-Control': 'no-store'}) from None


def _answer(**body: Any) -> JSONResponse:
    return JSONResponse({'ok': True, **body}, headers={'Cache-Control': 'no-store'})


Member = Annotated[Any, Depends(auth_access._require_user)]


@router.get('/api/chart-drawings/{ticker}')
async def api_chart_drawings(ticker: Ticker, current_user: Member) -> JSONResponse:
    return _answer(**await _stored('drawings', current_user.id, ticker.upper()))


@router.put('/api/chart-drawings/{ticker}')
async def api_save_chart_drawings(ticker: Ticker, payload: Drawings, current_user: Member) -> JSONResponse:
    return _answer(**await _stored('draw', current_user.id, ticker.upper(), payload.stored(), payload.revision))


@router.get('/api/chart-settings')
async def api_chart_settings(current_user: Member) -> JSONResponse:
    return _answer(settings={'indicators': await _stored('indicators', current_user.id)})


@router.put('/api/chart-settings')
async def api_save_chart_settings(payload: ChartSettings, current_user: Member) -> JSONResponse:
    return _answer(settings={'indicators': await _stored('set_indicators', current_user.id, payload.indicators)})


@router.get('/api/backtest/strategies')
async def api_backtest_strategies(current_user: Member) -> JSONResponse:
    return _answer(items=await _stored('strategies', current_user.id))


@router.post('/api/backtest/strategies')
async def api_save_backtest_strategy(payload: NewStrategy, current_user: Member) -> JSONResponse:
    result = payload.result.model_dump() if payload.result else None
    return _answer(item=await _stored('save_strategy', current_user.id, payload.name, _rules(payload.strategy), result))


@router.patch('/api/backtest/strategies/{strategy_id}')
async def api_change_backtest_strategy(strategy_id: Identifier, payload: StrategyChange, current_user: Member) -> JSONResponse:
    item = await _stored('change_strategy', current_user.id, strategy_id, payload.changes(), payload.revision)
    if item is None:
        raise HTTPException(status_code=404, detail='Strategy not found')
    return _answer(item=item)


@router.delete('/api/backtest/strategies/{strategy_id}')
async def api_delete_backtest_strategy(strategy_id: Identifier, current_user: Member) -> JSONResponse:
    if not await _stored('delete_strategy', current_user.id, strategy_id):
        raise HTTPException(status_code=404, detail='Strategy not found')
    return _answer()
