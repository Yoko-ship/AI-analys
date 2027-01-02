"""Owner commands of the content plan. None of them publishes anything."""
import base64
import binascii

from fastapi import APIRouter, Request
from pydantic import Field

from admin_control.api import ControlRoute, reply
from . import content_plan as plan
from .errors import MarketingError
from .models import Input

router = APIRouter(prefix="/content-plan", route_class=ControlRoute)


class Workbook(Input):
    content: str = Field(max_length=plan.MAX_BYTES * 4 // 3 + 8)

    def data(self):
        try:
            return base64.b64decode(self.content, validate=True)
        except (binascii.Error, ValueError):
            raise MarketingError("PLAN_UNREADABLE", "Не удалось прочитать файл. Нужна таблица Excel в формате .xlsx.", 422) from None


class CheckedWorkbook(Workbook):
    digest: str = Field(pattern=r"^[0-9a-f]{64}$")


class NewPost(Input):
    data: plan.Post


class SavePost(NewPost):
    expected_version: int = Field(ge=1)


class SaveSubscribers(Input):
    data: plan.Subscribers
    expected_version: int = Field(ge=0)


class SaveTargets(Input):
    data: plan.Targets
    expected_version: int = Field(ge=0)


@router.get("")
def read_content_plan(request: Request):
    return reply(request, plan.listing())


@router.post("/preview")
def preview_content_plan(request: Request, body: Workbook):
    return reply(request, {"preview": plan.preview(body.data())})


@router.post("/import")
def import_content_plan(request: Request, body: CheckedWorkbook):
    return reply(request, {"result": plan.apply(request.state.control_actor, body.data(), body.digest)})


@router.post("/posts")
def create_content_post(request: Request, body: NewPost):
    return reply(request, {"item": plan.create(request.state.control_actor, body.data.model_dump(mode="json"))})


@router.put("/posts/{post_id}")
def save_content_post(request: Request, post_id: str, body: SavePost):
    return reply(request, {"item": plan.save(request.state.control_actor, post_id, body.data.model_dump(mode="json"), body.expected_version)})


@router.get("/week")
def read_content_week(request: Request, start: str | None = None):
    return reply(request, {"week": plan.week(start)})


@router.put("/week/{start}")
def save_content_subscribers(request: Request, start: str, body: SaveSubscribers):
    return reply(request, {"item": plan.save_subscribers(request.state.control_actor, start, body.data.model_dump(), body.expected_version)})


@router.put("/targets/{month}")
def save_content_targets(request: Request, month: str, body: SaveTargets):
    return reply(request, {"item": plan.save_targets(request.state.control_actor, month, body.data.model_dump(), body.expected_version)})
