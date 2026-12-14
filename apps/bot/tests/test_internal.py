import json
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.testclient import TestClient
from linebot.v3.messaging import FlexMessage

from app import api_client, messages
from app.api_client import HttpApiClient, WorkoutSummary
from app.handlers import create_app
from app.internal import CertificateRequest
from app.line_replier import _to_sdk
from app.settings import Settings
from tests.test_webhook import SETTINGS, USER, FakeApi, FakeLine

AUDIENCE = "gac-bot-internal"
API_SA = "api-runtime@project.iam.gserviceaccount.com"
SETTINGS_WITH_INTERNAL = Settings(
    **{**SETTINGS.__dict__, "bot_audience": AUDIENCE, "api_sa_email": API_SA}
)
SUMMARY: dict[str, Any] = {
    "sessionId": "s-1",
    "volumeKg": 4210.5,
    "exerciseCount": 4,
    "setCount": 12,
    "cardioMinutes": 0,
    "prs": [
        {
            "exerciseId": "e-1",
            "nameZh": "槓鈴深蹲",
            "nameEn": "Barbell Squat",
            "e1rm": 116.7,
            "weightKg": 100,
            "reps": 5,
        }
    ],
    "notified": False,
}
BODY = {"lineUserId": USER, "summary": SUMMARY, "templateName": "推日"}


class PushLine(FakeLine):
    def __init__(self, fail: bool = False) -> None:
        super().__init__()
        self.fail = fail
        self.pushes: list[tuple[str, list[dict[str, Any]]]] = []

    def push(self, user_id: str, messages: list[dict[str, Any]]) -> None:
        if self.fail:
            raise RuntimeError(f"429 for {user_id}")
        self.pushes.append((user_id, messages))


def make_verifier(claims: dict[str, Any] | Exception):
    calls: list[tuple[str, str]] = []

    def verify(token: str, audience: str) -> dict[str, Any]:
        calls.append((token, audience))
        if isinstance(claims, Exception):
            raise claims
        return claims

    verify.calls = calls  # type: ignore[attr-defined]
    return verify


GOOD_CLAIMS = {"email": API_SA, "email_verified": True}


def client_for(line: PushLine, claims: dict[str, Any] | Exception = GOOD_CLAIMS):
    verify = make_verifier(claims)
    app = create_app(SETTINGS_WITH_INTERNAL, FakeApi(), line, verify_api_token=verify)
    return TestClient(app), verify


URL = "/internal/notify/workout-finished"
TOKEN = "eyJhbGciOiJSUzI1NiIsImtpZCI6ImsifQ.e30.c2ln"
AUTH = {"Authorization": f"Bearer {TOKEN}"}


def test_notify_without_token_is_401_and_does_not_push() -> None:
    line = PushLine()
    client, verify = client_for(line)
    for headers in ({}, {"Authorization": "Basic abc"}, {"Authorization": "Bearer "}):
        res = client.post(URL, json=BODY, headers=headers)
        assert res.status_code == 401
        assert res.json() == {"error": "unauthorized"}
    assert line.pushes == []
    assert verify.calls == []  # type: ignore[attr-defined]


def test_notify_with_invalid_token_is_401() -> None:
    line = PushLine()
    client, _ = client_for(line, ValueError("bad token"))
    res = client.post(URL, json=BODY, headers=AUTH)
    assert res.status_code == 401
    assert res.json() == {"error": "unauthorized"}
    assert line.pushes == []


def test_notify_authenticates_before_reading_body() -> None:
    client, _ = client_for(PushLine(), ValueError("bad token"))
    res = client.post(URL, content=b"not json", headers=AUTH)
    assert res.status_code == 401


@pytest.mark.parametrize(
    "claims",
    [
        {"email": "someone-else@project.iam.gserviceaccount.com", "email_verified": True},
        {"email": API_SA, "email_verified": False},
        {"email": API_SA},
        {"email_verified": True},
    ],
)
def test_notify_with_wrong_service_account_is_401(claims: dict[str, Any]) -> None:
    line = PushLine()
    client, _ = client_for(line, claims)
    res = client.post(URL, json=BODY, headers=AUTH)
    assert res.status_code == 401
    assert res.json() == {"error": "unauthorized"}
    assert line.pushes == []


def test_notify_pushes_workout_done_flex() -> None:
    line = PushLine()
    client, verify = client_for(line)
    res = client.post(URL, json=BODY, headers=AUTH)
    assert res.status_code == 204
    assert verify.calls == [(TOKEN, AUDIENCE)]  # type: ignore[attr-defined]
    assert len(line.pushes) == 1
    user_id, sent = line.pushes[0]
    assert user_id == USER
    text = json.dumps(sent, ensure_ascii=False)
    assert "推日" in text
    assert "槓鈴深蹲 估算 1RM 116.7 kg" in text
    assert sent[0]["altText"] == "訓練完成"


def test_notify_push_failure_returns_502(caplog: pytest.LogCaptureFixture) -> None:
    client, _ = client_for(PushLine(fail=True))
    with caplog.at_level("DEBUG"):
        res = client.post(URL, json=BODY, headers=AUTH)
    assert res.status_code == 502
    assert res.json() == {"error": "push_failed"}
    logged = caplog.text
    assert "RuntimeError" in logged
    assert USER not in logged
    assert TOKEN not in logged
    assert "槓鈴深蹲" not in logged


@pytest.mark.parametrize("user_id", ["U123", "u" + "0" * 32, "U" + "G" * 32, "U" + "0" * 33, ""])
def test_notify_rejects_bad_line_user_id(user_id: str) -> None:
    line = PushLine()
    client, _ = client_for(line)
    res = client.post(URL, json={**BODY, "lineUserId": user_id}, headers=AUTH)
    assert res.status_code == 400
    assert res.json() == {"error": "bad_request"}
    assert line.pushes == []


def test_notify_rejects_malformed_summary() -> None:
    line = PushLine()
    client, _ = client_for(line)
    res = client.post(URL, json={**BODY, "summary": {"volumeKg": "x"}}, headers=AUTH)
    assert res.status_code == 400
    assert line.pushes == []


def test_notify_unconfigured_internal_settings_is_401() -> None:
    app = create_app(SETTINGS, FakeApi(), PushLine(), verify_api_token=make_verifier(GOOD_CLAIMS))
    res = TestClient(app).post(URL, json=BODY, headers=AUTH)
    assert res.status_code == 401


def summary(**overrides: Any) -> WorkoutSummary:
    return WorkoutSummary.model_validate({**SUMMARY, **overrides})


def _texts(node: Any) -> list[str]:
    if isinstance(node, dict):
        own = [node["text"]] if node.get("type") == "text" else []
        return own + [t for v in node.values() for t in _texts(v)]
    if isinstance(node, list):
        return [t for v in node for t in _texts(v)]
    return []


NOW = datetime(2026, 12, 1, 17, 30, tzinfo=UTC)  # 12/2 01:30 in Taipei


def test_workout_done_flex_is_valid_for_sdk() -> None:
    with_pr = messages.workout_done(summary(), "推日", "1234-abcd", now=NOW)
    sdk = _to_sdk(with_pr)
    assert isinstance(sdk, FlexMessage)
    assert sdk.alt_text == "訓練完成"
    texts = _texts(with_pr)
    assert texts[:3] == ["訓練完成・12/2 推日", "4,211", "kg 總訓練量"]
    for expected in ["4", "動作", "12", "組", "PR", "槓鈴深蹲 估算 1RM 116.7 kg", "100 kg × 5"]:
        assert expected in texts
    assert "有氧" not in "".join(texts)
    button = with_pr["contents"]["footer"]["contents"][0]
    assert button["action"]["data"] == "action=today"
    assert button["action"]["displayText"] == "今日總覽"


def test_workout_done_shows_cardio_tile_alongside_sets() -> None:
    texts = _texts(messages.workout_done(summary(cardioMinutes=15, prs=[]), None, "x", now=NOW))
    assert texts[0] == "訓練完成・12/2 訓練"
    assert "15" in texts
    assert "分鐘有氧" in texts
    assert "PR" not in texts


def test_workout_done_cardio_only_leads_with_minutes() -> None:
    cardio_only = messages.workout_done(
        summary(setCount=0, volumeKg=0, exerciseCount=1, cardioMinutes=30, prs=[]),
        None,
        "x",
        now=NOW,
    )
    assert isinstance(_to_sdk(cardio_only), FlexMessage)
    texts = _texts(cardio_only)
    assert texts[:3] == ["訓練完成・12/2 訓練", "30", "分鐘有氧"]
    assert "1" in texts and "動作" in texts
    joined = "".join(texts)
    assert "組" not in joined
    assert "總訓練量" not in joined
    assert "PR" not in texts


MEAL_JSON: dict[str, Any] = {
    "id": "m-1",
    "eatenOn": "2026-10-22",
    "mealType": "lunch",
    "status": "draft",
    "source": "text",
    "items": [
        {
            "id": "i-1",
            "foodId": None,
            "name": "雞腿便當",
            "grams": 600,
            "kcal": 850.4,
            "proteinG": 35,
            "carbG": 90,
            "fatG": 30,
            "aiConfidence": 0.8,
        }
    ],
    "total": {"kcal": 850.4, "proteinG": 35, "carbG": 90, "fatG": 30},
}
MACROS_JSON = {"kcal": 1800, "proteinG": 90, "carbG": 200, "fatG": 50}


class _Res:
    status_code = 200

    def __init__(self, payload: dict[str, Any]) -> None:
        self._payload = payload

    def json(self) -> dict[str, Any]:
        return self._payload


def _http_client(monkeypatch: pytest.MonkeyPatch, payload: dict[str, Any]):
    sent: list[dict[str, Any]] = []

    def fake_post(url: str, **kwargs: Any) -> _Res:
        sent.append({"url": url, **kwargs})
        return _Res(payload)

    monkeypatch.setattr(api_client.id_token, "fetch_id_token", lambda *_: "tok")
    monkeypatch.setattr(api_client.httpx, "post", fake_post)
    return HttpApiClient(SETTINGS), sent


def test_log_meal_text_request_and_parse(monkeypatch: pytest.MonkeyPatch) -> None:
    client, sent = _http_client(monkeypatch, {"outcome": "draft", "meal": MEAL_JSON})
    result = client.log_meal_text(USER, "lunch", "雞腿便當")
    assert sent[0]["url"] == "https://api.test/internal/meals/text"
    assert sent[0]["json"] == {"lineUserId": USER, "mealType": "lunch", "text": "雞腿便當"}
    assert sent[0]["timeout"] == 30.0
    assert result.outcome == "draft"
    assert result.meal is not None
    assert (result.meal.total_kcal, result.meal.items[0].kcal) == (850, 850)

    client, _ = _http_client(monkeypatch, {"outcome": "limit"})
    assert client.log_meal_text(USER, "lunch", "x").meal is None


def _meal_with_item(**overrides: Any) -> dict[str, Any]:
    item = {**MEAL_JSON["items"][0], **overrides}
    return {**MEAL_JSON, "items": [item]}


def test_meal_item_with_quantity_unit_and_null_grams_parses(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    meal = _meal_with_item(name="茶葉蛋", quantity=2, unit="顆", grams=None)
    client, _ = _http_client(monkeypatch, {"outcome": "draft", "meal": meal})
    result = client.log_meal_text(USER, "lunch", "茶葉蛋")
    assert result.meal is not None
    item = result.meal.items[0]
    assert (item.quantity, item.unit, item.grams) == (2.0, "顆", None)


def test_meal_item_from_old_api_falls_back_to_grams(monkeypatch: pytest.MonkeyPatch) -> None:
    client, _ = _http_client(monkeypatch, {"outcome": "draft", "meal": MEAL_JSON})
    result = client.log_meal_text(USER, "lunch", "雞腿便當")
    assert result.meal is not None
    item = result.meal.items[0]
    assert (item.quantity, item.unit, item.grams) == (600.0, "g", 600.0)


def test_log_meal_photo_request_and_parse(monkeypatch: pytest.MonkeyPatch) -> None:
    client, sent = _http_client(monkeypatch, {"outcome": "draft", "meal": MEAL_JSON})
    result = client.log_meal_photo(USER, b"\xff\xd8raw")
    assert sent[0]["url"] == "https://api.test/internal/meals/photo"
    assert sent[0]["content"] == b"\xff\xd8raw"
    assert "json" not in sent[0]
    assert sent[0]["headers"] == {
        "Authorization": "Bearer tok",
        "x-line-user-id": USER,
        "content-type": "application/octet-stream",
    }
    assert sent[0]["timeout"] == 30.0
    assert result.outcome == "draft"
    assert result.meal is not None
    assert result.meal.total_kcal == 850

    client, _ = _http_client(monkeypatch, {"outcome": "not_food"})
    assert client.log_meal_photo(USER, b"x").meal is None


def test_confirm_meal_request_and_parse(monkeypatch: pytest.MonkeyPatch) -> None:
    payload = {
        "meal": MEAL_JSON,
        "today": {"date": "2026-10-22", "consumed": MACROS_JSON, "targets": None},
    }
    client, sent = _http_client(monkeypatch, payload)
    result = client.confirm_meal(USER, "m-1")
    assert sent[0]["url"] == "https://api.test/internal/meals/m-1/confirm"
    assert sent[0]["json"] == {"lineUserId": USER}
    assert sent[0]["timeout"] == 30.0
    assert result.consumed.kcal == 1800
    assert result.targets is None


def test_set_meal_type_request_and_parse(monkeypatch: pytest.MonkeyPatch) -> None:
    client, sent = _http_client(monkeypatch, {"meal": MEAL_JSON})
    meal = client.set_meal_type(USER, "m-1", "dinner")
    assert sent[0]["url"] == "https://api.test/internal/meals/m-1/type"
    assert sent[0]["json"] == {"lineUserId": USER, "mealType": "dinner"}
    assert sent[0]["timeout"] == 30.0
    assert meal.id == "m-1"


def test_other_calls_keep_five_second_timeout(monkeypatch: pytest.MonkeyPatch) -> None:
    client, sent = _http_client(monkeypatch, {})
    client.unfollow(USER)
    assert sent[0]["timeout"] == 5.0


ADVICE_JSON = {
    "title": "晚餐建議",
    "items": [{"name": "雞胸沙拉", "detail": "約 450 kcal"}],
    "body": "先吃蛋白質。",
    "todayLine": "今天還能吃 700 kcal",
    "notices": ["提醒"],
}


def test_ask_request_and_parse_answer(monkeypatch: pytest.MonkeyPatch) -> None:
    client, sent = _http_client(monkeypatch, {"outcome": "answer", "advice": ADVICE_JSON})
    result = client.ask(USER, "晚餐吃什麼")
    assert sent[0]["url"] == "https://api.test/internal/ai/ask"
    assert sent[0]["json"] == {"lineUserId": USER, "text": "晚餐吃什麼"}
    assert sent[0]["timeout"] == 30.0
    assert result.outcome == "answer"
    assert result.advice is not None
    assert result.advice.title == "晚餐建議"
    assert (result.advice.items[0].name, result.advice.items[0].detail) == (
        "雞胸沙拉",
        "約 450 kcal",
    )
    assert result.advice.today_line == "今天還能吃 700 kcal"
    assert result.advice.notices == ["提醒"]


def test_ask_parses_null_today_line_and_non_answer(monkeypatch: pytest.MonkeyPatch) -> None:
    client, _ = _http_client(
        monkeypatch, {"outcome": "answer", "advice": {**ADVICE_JSON, "todayLine": None}}
    )
    result = client.ask(USER, "x")
    assert result.advice is not None
    assert result.advice.today_line is None

    for outcome in ("limit", "refused", "unavailable"):
        client, _ = _http_client(monkeypatch, {"outcome": outcome})
        result = client.ask(USER, "x")
        assert (result.outcome, result.advice) == (outcome, None)


def test_reset_conversation_request(monkeypatch: pytest.MonkeyPatch) -> None:
    client, sent = _http_client(monkeypatch, {})
    assert client.reset_conversation(USER) is None
    assert sent[0]["url"] == "https://api.test/internal/ai/reset"
    assert sent[0]["json"] == {"lineUserId": USER}
    assert sent[0]["timeout"] == 5.0


PROGRAM_ADVICE_JSON = {"title": "t", "items": [], "body": "b", "notices": []}
PROGRAM_JSON = {
    "id": "0b0e7c9e-3f55-4c0a-9a43-2d4a5f6c7d8e",
    "days": [{"name": "推日", "items": [{"nameZh": "槓鈴臥推", "sets": 4, "reps": 8}]}],
}


def test_ask_parses_program(monkeypatch: pytest.MonkeyPatch) -> None:
    client, _ = _http_client(
        monkeypatch,
        {"outcome": "answer", "advice": {**PROGRAM_ADVICE_JSON, "program": PROGRAM_JSON}},
    )
    advice = client.ask(USER, "q").advice
    assert advice is not None
    assert advice.program == api_client.Program(
        id=PROGRAM_JSON["id"],
        days=[api_client.ProgramDay("推日", [api_client.ProgramItem("槓鈴臥推", 4, 8)])],
    )


@pytest.mark.parametrize("extra", [{"program": None}, {}])
def test_ask_program_null_or_missing(monkeypatch: pytest.MonkeyPatch, extra: dict) -> None:
    client, _ = _http_client(
        monkeypatch, {"outcome": "answer", "advice": {**PROGRAM_ADVICE_JSON, **extra}}
    )
    advice = client.ask(USER, "q").advice
    assert advice is not None
    assert advice.program is None


def test_save_program_day_request_and_parse(monkeypatch: pytest.MonkeyPatch) -> None:
    client, sent = _http_client(monkeypatch, {"outcome": "already_saved", "templateName": "推日"})
    result = client.save_program_day(USER, PROGRAM_JSON["id"], 2)
    assert sent[0]["url"] == "https://api.test/internal/ai/program-save"
    assert sent[0]["json"] == {"lineUserId": USER, "programId": PROGRAM_JSON["id"], "day": 2}
    assert sent[0]["timeout"] == 5.0
    assert result == api_client.ProgramSaved("already_saved", "推日")


BOOKING_URL = "/internal/notify/booking"
BOOKING_BODY = {
    "lineUserId": USER,
    "event": "invited",
    "kind": "invite",
    "reason": "action",
    "coachName": "王教練",
    "studentName": "林小美",
    "otherName": "王教練",
    "startsAt": "2026-12-03T11:00:00Z",
    "endsAt": "2026-12-03T12:00:00Z",
    "expiresAt": "2026-12-02T11:30:00Z",
}


def test_notify_booking_endpoint_401_400_204_502(caplog: pytest.LogCaptureFixture) -> None:
    line = PushLine()
    client, _ = client_for(line)
    assert client.post(BOOKING_URL, json=BOOKING_BODY).status_code == 401
    assert line.pushes == []

    for bad in (
        {**BOOKING_BODY, "lineUserId": "nope"},
        {**BOOKING_BODY, "kind": "other"},
        {**BOOKING_BODY, "startsAt": "not-a-date"},
        {k: v for k, v in BOOKING_BODY.items() if k != "coachName"},
    ):
        assert client.post(BOOKING_URL, json=bad, headers=AUTH).status_code == 400
    assert line.pushes == []

    res = client.post(BOOKING_URL, json=BOOKING_BODY, headers=AUTH)
    assert res.status_code == 204
    user_id, sent = line.pushes[0]
    assert user_id == USER
    assert "王教練邀請你上課" in json.dumps(sent, ensure_ascii=False)

    failing, _ = client_for(PushLine(fail=True))
    with caplog.at_level("DEBUG"):
        res = failing.post(BOOKING_URL, json=BOOKING_BODY, headers=AUTH)
    assert res.status_code == 502
    assert USER not in caplog.text
    assert "王教練" not in caplog.text


def test_notify_booking_accepts_null_expires_at() -> None:
    line = PushLine()
    client, _ = client_for(line)
    body = {**BOOKING_BODY, "event": "cancelled", "kind": "cancelled", "expiresAt": None}
    assert client.post(BOOKING_URL, json=body, headers=AUTH).status_code == 204


APPLICATION_URL = "/internal/notify/coach-application"
APPLICATION_BODY = {"lineUserId": USER, "result": "rejected", "reason": "請補場館"}


def test_notify_coach_application_401_400_204_502(caplog: pytest.LogCaptureFixture) -> None:
    line = PushLine()
    client, _ = client_for(line)
    assert client.post(APPLICATION_URL, json=APPLICATION_BODY).status_code == 401
    assert line.pushes == []

    for bad in (
        {**APPLICATION_BODY, "lineUserId": "nope"},
        {**APPLICATION_BODY, "result": "other"},
        {k: v for k, v in APPLICATION_BODY.items() if k != "reason"},
        {**APPLICATION_BODY, "reason": "字" * 201},
    ):
        assert client.post(APPLICATION_URL, json=bad, headers=AUTH).status_code == 400
    assert line.pushes == []

    res = client.post(APPLICATION_URL, json=APPLICATION_BODY, headers=AUTH)
    assert res.status_code == 204
    user_id, sent = line.pushes[0]
    assert user_id == USER
    assert "請補場館" in json.dumps(sent, ensure_ascii=False)

    ok = {**APPLICATION_BODY, "result": "approved", "reason": None}
    assert client.post(APPLICATION_URL, json=ok, headers=AUTH).status_code == 204

    failing, _ = client_for(PushLine(fail=True))
    with caplog.at_level("DEBUG"):
        res = failing.post(APPLICATION_URL, json=APPLICATION_BODY, headers=AUTH)
    assert res.status_code == 502
    assert USER not in caplog.text
    assert "請補場館" not in caplog.text


def test_malformed_internal_token_never_calls_verifier():
    client, verify = client_for(PushLine())
    for token in ["x", "e30.e30.", "eA.eA.eA", "x" * 9000]:
        res = client.post(URL, json=BODY, headers={"Authorization": f"Bearer {token}"})
        assert res.status_code == 401
    assert verify.calls == []


def test_bad_token_flood_does_not_lock_out_a_valid_caller():
    bad, _ = client_for(PushLine(), ValueError("bad token"))
    for _ in range(100):
        assert bad.post(URL, json=BODY, headers=AUTH).status_code == 401
    good, _ = client_for(PushLine())
    assert good.post(URL, json=BODY, headers=AUTH).status_code == 204


def test_certificate_response_is_reused_until_remaining_max_age_expires():
    clock = [10]
    calls = []

    def fetch(url, **kwargs):
        calls.append(url)
        return SimpleNamespace(
            status=200, headers={"cache-control": "public, max-age=20", "age": "5"}
        )

    request = CertificateRequest(fetch, lambda: clock[0])
    first = request("https://certs.test")
    clock[0] = 24
    assert request("https://certs.test") is first
    clock[0] = 25
    assert request("https://certs.test") is not first
    assert len(calls) == 2


def test_parallel_verification_is_bounded_and_slots_are_released():
    entered = threading.Barrier(5)
    release = threading.Event()

    def verify(token, audience):
        if not release.is_set():
            entered.wait(timeout=5)
            assert release.wait(timeout=5)
        return GOOD_CLAIMS

    client = TestClient(
        create_app(SETTINGS_WITH_INTERNAL, FakeApi(), PushLine(), verify_api_token=verify)
    )

    def post():
        return client.post(URL, json=BODY, headers=AUTH).status_code

    with ThreadPoolExecutor(max_workers=4) as pool:
        in_flight = [pool.submit(post) for _ in range(4)]
        try:
            entered.wait(timeout=5)
            assert post() == 429
        finally:
            release.set()
        assert all(call.result() == 204 for call in in_flight)
    assert post() == 204
