import base64
import json
import logging
import re
import threading
import time
from collections.abc import Callable
from typing import Any, Literal

from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, ValidationError
from starlette.concurrency import run_in_threadpool

from app import messages
from app.api_client import WorkoutSummary
from app.line_replier import LineReplier
from app.settings import Settings

logger = logging.getLogger("gac.bot")

VerifyApiToken = Callable[[str, str], dict[str, Any]]
"""(token, audience) -> verified claims; raises on any invalid token."""


class CertificateRequest:
    """Serialize certificate refreshes and honor the remaining HTTP freshness lifetime."""

    def __init__(self, fetch=None, now=time.monotonic):
        self._fetch = fetch if fetch is not None else google_requests.Request()
        self._now = now
        self._lock = threading.Lock()
        self._url = ""
        self._expires = 0.0
        self._response = None

    def __call__(self, url, method="GET"):
        with self._lock:
            if self._url == url and self._now() < self._expires:
                return self._response
            response = self._fetch(url, method=method, timeout=5)
            control = response.headers.get("cache-control", "").lower()
            age = response.headers.get("age", "0")
            lifetime = re.search(r"(?:^|,)\s*max-age=(\d+)\s*(?:,|$)", control)
            if (
                response.status == 200
                and lifetime
                and age.isdecimal()
                and "no-cache" not in control
                and "no-store" not in control
            ):
                self._url = url
                self._expires = self._now() + max(0, int(lifetime[1]) - int(age))
                self._response = response
            return response


_certificates = CertificateRequest()


def google_verifier(token: str, audience: str) -> dict[str, Any]:
    return id_token.verify_oauth2_token(token, _certificates, audience=audience)


class WorkoutFinished(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    line_user_id: str = Field(alias="lineUserId", pattern=r"^U[0-9a-f]{32}$")
    summary: WorkoutSummary
    template_name: str | None = Field(default=None, alias="templateName")


class BookingNotice(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    line_user_id: str = Field(alias="lineUserId", pattern=r"^U[0-9a-f]{32}$")
    event: Literal["invited", "cancelled"]
    kind: Literal["invite", "withdrawn", "cancelled"]
    reason: Literal["action", "switched", "deleted"]
    coach_name: str = Field(alias="coachName")
    student_name: str = Field(alias="studentName")
    other_name: str = Field(alias="otherName")
    starts_at: AwareDatetime = Field(alias="startsAt")
    ends_at: AwareDatetime = Field(alias="endsAt")
    expires_at: AwareDatetime | None = Field(alias="expiresAt")


class CoachApplicationNotice(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    line_user_id: str = Field(alias="lineUserId", pattern=r"^U[0-9a-f]{32}$")
    result: Literal["approved", "rejected"]
    reason: str | None = Field(max_length=200)


def _token_from_request(request: Request) -> str | None:
    scheme, _, token = request.headers.get("Authorization", "").partition(" ")
    if scheme.lower() != "bearer" or len(token) > 8192:
        return None
    if not re.fullmatch(r"[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){2}", token):
        return None
    try:
        header, payload, signature = [
            base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)) for part in token.split(".")
        ]
        header = json.loads(header)
        if (
            not isinstance(header, dict)
            or header.get("alg") != "RS256"
            or not isinstance(header.get("kid"), str)
            or not header["kid"]
            or not isinstance(json.loads(payload), dict)
            or not signature
        ):
            return None
    except (ValueError, RecursionError):
        return None
    return token


def _is_api_caller(token: str, settings: Settings, verify: VerifyApiToken) -> bool:
    try:
        claims = verify(token, settings.bot_audience)
    except Exception:
        return False
    return claims.get("email") == settings.api_sa_email and claims.get("email_verified") is True


def internal_router(settings: Settings, line: LineReplier, verify: VerifyApiToken) -> APIRouter:
    router = APIRouter(prefix="/internal")

    # Certificates are cached, so a bad token costs little CPU. Bound how many
    # verifications run at once, but never lock a caller out by network address:
    # behind the Cloud Run front end every caller can share one peer address.
    verification_slots = threading.BoundedSemaphore(4)

    async def authenticate(request: Request) -> Response | None:
        token = _token_from_request(request)
        if not token or not settings.bot_audience or not settings.api_sa_email:
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        if not await run_in_threadpool(verification_slots.acquire, True, 1.0):
            return JSONResponse({"error": "rate_limited"}, status_code=429)
        try:
            if not await run_in_threadpool(_is_api_caller, token, settings, verify):
                return JSONResponse({"error": "unauthorized"}, status_code=401)
        finally:
            verification_slots.release()
        return None

    @router.post("/notify/workout-finished")
    async def workout_finished(request: Request) -> Response:
        # Authenticate before the body is read.
        if error := await authenticate(request):
            return error
        try:
            payload = WorkoutFinished.model_validate_json(await request.body())
        except ValidationError:
            return JSONResponse({"error": "bad_request"}, status_code=400)
        message = messages.workout_done(payload.summary, payload.template_name, settings.liff_id)
        try:
            await run_in_threadpool(line.push, payload.line_user_id, [message])
        except Exception as err:
            logger.error("push failed error=%s", type(err).__name__)
            return JSONResponse({"error": "push_failed"}, status_code=502)
        return Response(status_code=204)

    @router.post("/notify/booking")
    async def booking(request: Request) -> Response:
        if error := await authenticate(request):
            return error
        try:
            payload = BookingNotice.model_validate_json(await request.body())
        except ValidationError:
            return JSONResponse({"error": "bad_request"}, status_code=400)
        message = messages.booking_notice(
            payload.model_dump(mode="json", by_alias=True), settings.liff_id
        )
        try:
            await run_in_threadpool(line.push, payload.line_user_id, [message])
        except Exception as err:
            logger.error("push failed error=%s", type(err).__name__)
            return JSONResponse({"error": "push_failed"}, status_code=502)
        return Response(status_code=204)

    @router.post("/notify/coach-application")
    async def coach_application(request: Request) -> Response:
        if error := await authenticate(request):
            return error
        try:
            payload = CoachApplicationNotice.model_validate_json(await request.body())
        except ValidationError:
            return JSONResponse({"error": "bad_request"}, status_code=400)
        message = messages.coach_application_notice(
            payload.result, payload.reason, settings.liff_id
        )
        try:
            await run_in_threadpool(line.push, payload.line_user_id, [message])
        except Exception as err:
            logger.error("push failed error=%s", type(err).__name__)
            return JSONResponse({"error": "push_failed"}, status_code=502)
        return Response(status_code=204)

    return router
