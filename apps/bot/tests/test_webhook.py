import base64
import hashlib
import hmac
import json
import logging
import re
import uuid
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app import messages
from app.api_client import (
    Advice,
    AdviceItem,
    ApiError,
    AskResult,
    Macros,
    Meal,
    MealConfirmed,
    MealItem,
    MealTextResult,
    MetricRecorded,
    PreviousMetric,
    ProgramSaved,
    SyncResult,
    TodayResult,
)
from app.handlers import create_app
from app.rate_limit import UserRateLimiter
from app.settings import CONSENT_VERSION, Settings

SECRET = "test-channel-secret"
USER = "U" + "0123456789abcdef" * 2
SETTINGS = Settings(
    line_channel_secret=SECRET,
    line_channel_access_token="test-access-token",
    api_url="https://api.test",
    internal_audience="gac-api-internal",
    liff_id="1234-abcd",
    public_site_url="https://site.test",
)


MEAL_ID = "0b0e7c9e-3f55-4c0a-9a43-2d4a5f6c7d8e"
MEAL = Meal(
    id=MEAL_ID,
    meal_type="lunch",
    status="draft",
    items=[MealItem("雞腿便當", 600.0, "g", 850)],
    total_kcal=850,
    total_protein_g=35.0,
)


ADVICE = Advice(
    title="晚餐建議",
    items=[AdviceItem("雞胸沙拉", "約 450 kcal")],
    body="先吃蛋白質。",
    today_line="今天還能吃 700 kcal",
    notices=["提醒：有不適請就醫"],
)


class FakeApi:
    def __init__(
        self,
        consented: bool = False,
        fail_status: int | None = None,
        today: TodayResult | None = None,
        metric_previous: dict[str, Any] | None = None,
        meal_outcome: str = "draft",
        meal_fail_status: int | None = None,
    ) -> None:
        self.events: set[str] = set()
        self.meal_outcome = meal_outcome
        self.meal_fail_status = meal_fail_status
        self.meal_raises: Exception | None = None
        self.ask_result = AskResult(outcome="answer", advice=ADVICE)
        self.ask_raises: Exception | None = None
        self.program_saved = ProgramSaved("saved", "推日")
        self.program_raises: Exception | None = None
        self.consented = consented
        self.metric_previous = metric_previous
        self.today_result = today
        self.fail_status = fail_status
        self.calls: list[tuple[Any, ...]] = []

    def begin_event(self, event_id: str, attempt: str) -> bool:
        if event_id in self.events:
            return False
        self.events.add(event_id)
        return True

    def finish_event(self, event_id: str, attempt: str) -> None:
        pass

    def _maybe_fail(self) -> None:
        if self.fail_status is not None:
            raise ApiError(self.fail_status)

    def sync(self, line_user_id: str, display_name: str | None) -> SyncResult:
        self.calls.append(("sync", line_user_id, display_name))
        self._maybe_fail()
        return SyncResult(user_id="u-1", consented=self.consented)

    def consent(self, line_user_id: str, version: str) -> None:
        self.calls.append(("consent", line_user_id, version))
        self._maybe_fail()

    def unfollow(self, line_user_id: str) -> None:
        self.calls.append(("unfollow", line_user_id))
        self._maybe_fail()

    def today(self, line_user_id: str) -> TodayResult:
        self.calls.append(("today", line_user_id))
        self._maybe_fail()
        assert self.today_result is not None
        return self.today_result

    def record_metric(self, line_user_id: str, key: str, value: float) -> MetricRecorded:
        self.calls.append(("record_metric", line_user_id, key, value))
        self._maybe_fail()
        prev = self.metric_previous
        return MetricRecorded(
            key=key,
            value=value,
            date="2026-10-19",
            previous=PreviousMetric(prev["value"], prev["date"]) if prev else None,
        )

    def _meal_fail(self) -> None:
        if self.meal_raises is not None:
            raise self.meal_raises
        if self.meal_fail_status is not None:
            raise ApiError(self.meal_fail_status)

    def log_meal_text(self, line_user_id: str, meal_type: str, text: str) -> MealTextResult:
        self.calls.append(("log_meal_text", meal_type, text))
        self._meal_fail()
        meal = MEAL if self.meal_outcome == "draft" else None
        return MealTextResult(outcome=self.meal_outcome, meal=meal)

    def log_meal_photo(self, line_user_id: str, image: bytes) -> MealTextResult:
        self.calls.append(("log_meal_photo", line_user_id, image))
        self._meal_fail()
        meal = MEAL if self.meal_outcome == "draft" else None
        return MealTextResult(outcome=self.meal_outcome, meal=meal)

    def confirm_meal(self, line_user_id: str, meal_id: str) -> MealConfirmed:
        self.calls.append(("confirm_meal", meal_id))
        self._meal_fail()
        return MealConfirmed(MEAL, Macros(1800, 0, 0, 0), Macros(2200, 0, 0, 0))

    def set_meal_type(self, line_user_id: str, meal_id: str, meal_type: str) -> Meal:
        self.calls.append(("set_meal_type", meal_id, meal_type))
        self._meal_fail()
        return MEAL

    def ask(self, line_user_id: str, text: str) -> AskResult:
        self.calls.append(("ask", line_user_id, text))
        if self.ask_raises is not None:
            raise self.ask_raises
        return self.ask_result

    def reset_conversation(self, line_user_id: str) -> None:
        self.calls.append(("reset_conversation", line_user_id))

    def save_program_day(self, line_user_id: str, program_id: str, day: int) -> ProgramSaved:
        self.calls.append(("save_program_day", line_user_id, program_id, day))
        if self.program_raises is not None:
            raise self.program_raises
        return self.program_saved


class FakeLine:
    def __init__(self, name: str | None = "小明") -> None:
        self.name = name
        self.replies: list[tuple[str, list[dict[str, Any]]]] = []
        self.loading: list[str] = []
        self.loading_seconds: list[int] = []
        self.content = b"\xff\xd8jpeg"
        self.content_error: Exception | None = None
        self.downloads: list[str] = []

    def get_message_content(self, message_id: str) -> bytes:
        self.downloads.append(message_id)
        if self.content_error is not None:
            raise self.content_error
        return self.content

    def reply(self, reply_token: str, messages: list[dict[str, Any]]) -> None:
        self.replies.append((reply_token, messages))

    def profile_name(self, user_id: str) -> str | None:
        return self.name

    def show_loading(self, user_id: str, seconds: int = 10) -> None:
        self.loading.append(user_id)
        self.loading_seconds.append(seconds)


def sign(body: bytes) -> str:
    return base64.b64encode(hmac.new(SECRET.encode(), body, hashlib.sha256).digest()).decode()


def post(client: TestClient, events: list[dict[str, Any]], signature: str | None = None):
    body = json.dumps({"destination": "Ux", "events": events}, ensure_ascii=False).encode()
    return client.post(
        "/webhook",
        content=body,
        headers={"X-Line-Signature": signature or sign(body), "Content-Type": "application/json"},
    )


def event(kind: str, **extra: Any) -> dict[str, Any]:
    base = {
        "type": kind,
        "mode": "active",
        "timestamp": 1760000000000,
        "source": {"type": "user", "userId": USER},
        "webhookEventId": uuid.uuid4().hex,
        "deliveryContext": {"isRedelivery": False},
    }
    if kind == "follow":
        base["follow"] = {"isUnblocked": False}
    if kind != "unfollow":
        base["replyToken"] = "reply-token"
    return {**base, **extra}


def text_event(text: str = "你好") -> dict[str, Any]:
    return event("message", message={"type": "text", "id": "1", "quoteToken": "q", "text": text})


def consent_postback(version: str = CONSENT_VERSION) -> dict[str, Any]:
    return event("postback", postback={"data": f"action=consent&version={version}"})


def menu_postback(data: str) -> dict[str, Any]:
    return event("postback", postback={"data": data})


NO_PROFILE = TodayResult(
    has_profile=False,
    date="2026-10-19",
    targets=None,
    consumed=Macros(0, 0, 0, 0),
    workout_summary=None,
    weight_kg=None,
    streak_days=0,
)
WITH_PROFILE = TodayResult(
    has_profile=True,
    date="2026-10-19",
    targets=Macros(2200, 140, 250, 60),
    consumed=Macros(1500, 90, 160, 40),
    workout_summary=None,
    weight_kg=72.4,
    streak_days=3,
)


def menu_setup(today: TodayResult | None = None, consented: bool = True):
    api, line = FakeApi(consented=consented, today=today), FakeLine()
    return TestClient(create_app(SETTINGS, api, line)), api, line


@pytest.fixture
def api() -> FakeApi:
    return FakeApi()


@pytest.fixture
def line() -> FakeLine:
    return FakeLine()


@pytest.fixture
def client(api: FakeApi, line: FakeLine) -> TestClient:
    return TestClient(create_app(SETTINGS, api, line))


def test_bad_signature_returns_400_and_calls_nothing(client, api, line) -> None:
    res = post(client, [event("follow")], signature="bm9wZQ==")
    assert res.status_code == 400
    assert api.calls == []
    assert line.replies == []
    assert line.loading == []


def test_empty_events_verify_request_returns_200(client, api, line) -> None:
    res = post(client, [])
    assert res.status_code == 200
    assert api.calls == []
    assert line.replies == []


def test_follow_unconsented_replies_welcome_with_consent_postback(client, api, line) -> None:
    res = post(client, [event("follow")])
    assert res.status_code == 200
    assert api.calls == [("sync", USER, "小明")]
    assert line.loading == [USER]
    token, msgs = line.replies[0]
    assert token == "reply-token"
    dumped = json.dumps(msgs, ensure_ascii=False)
    assert "歡迎使用 Gym Assistant Coach" in dumped
    assert "https://site.test/terms.html" in dumped
    assert "https://site.test/privacy.html" in dumped
    assert "我已滿 18 歲，同意並開始" in dumped
    assert f"action=consent&version={CONSENT_VERSION}" in dumped
    assert "#B4492A" in dumped


def test_follow_without_profile_omits_display_name(api, line) -> None:
    line.name = None
    post(TestClient(create_app(SETTINGS, api, line)), [event("follow")])
    assert api.calls == [("sync", USER, None)]


def test_follow_consented_replies_welcome_back() -> None:
    api, line = FakeApi(consented=True), FakeLine()
    post(TestClient(create_app(SETTINGS, api, line)), [event("follow")])
    assert line.replies == [
        ("reply-token", [{"type": "text", "text": "歡迎回來！你的紀錄都還在。"}])
    ]


def test_consent_postback_records_and_replies_liff_link(client, api, line) -> None:
    res = post(client, [consent_postback()])
    assert res.status_code == 200
    assert api.calls == [("consent", USER, CONSENT_VERSION)]
    dumped = json.dumps(line.replies[0][1], ensure_ascii=False)
    assert "謝謝！最後一步：你是哪一種身分？" in dumped
    assert "開始設定" in dumped
    assert "https://liff.line.me/1234-abcd" in dumped


def test_postback_with_other_version_is_ignored(client, api, line) -> None:
    post(client, [consent_postback("1999-01-01")])
    assert api.calls == []
    assert line.replies == []


def test_message_before_consent_replies_welcome_again(client, api, line) -> None:
    post(client, [text_event()])
    assert api.calls == [("sync", USER, "小明")]
    assert "我已滿 18 歲，同意並開始" in json.dumps(line.replies[0][1], ensure_ascii=False)


def test_message_after_consent_asks_ai_and_replies_advice_card() -> None:
    from app import messages

    api, line = FakeApi(consented=True), FakeLine()
    post(TestClient(create_app(SETTINGS, api, line)), [text_event("晚餐吃什麼")])
    assert api.calls == [("sync", USER, "小明"), ("ask", USER, "晚餐吃什麼")]
    assert line.replies[0][1] == [messages.advice_card(ADVICE)]
    assert line.loading_seconds == [30]
    assert len(line.replies) == 1


def test_unfollow_calls_api_and_does_not_reply(client, api, line) -> None:
    res = post(client, [event("unfollow")])
    assert res.status_code == 200
    assert api.calls == [("unfollow", USER)]
    assert line.replies == []


def test_chinese_text_body_signature_verified_on_raw_bytes(client, api) -> None:
    body = json.dumps(
        {"destination": "Ux", "events": [text_event("今天練胸，臥推 60 公斤 💪")]},
        ensure_ascii=False,
    ).encode("utf-8")
    res = client.post(
        "/webhook",
        content=body,
        headers={"X-Line-Signature": sign(body), "Content-Type": "application/json"},
    )
    assert res.status_code == 200
    assert api.calls == [("sync", USER, "小明")]


def test_api_failure_still_returns_200(line, caplog) -> None:
    api = FakeApi(fail_status=503)
    client = TestClient(create_app(SETTINGS, api, line))
    with caplog.at_level(logging.INFO):
        res = post(client, [event("follow"), event("unfollow")])
    assert res.status_code == 200
    assert line.replies == []
    assert [c[0] for c in api.calls] == ["sync", "unfollow"]
    logged = caplog.text
    assert "503" in logged
    assert "follow" in logged
    assert USER not in logged
    assert "test-access-token" not in logged


def test_health_needs_no_settings(monkeypatch) -> None:
    for name in (
        "LINE_CHANNEL_SECRET",
        "LINE_CHANNEL_ACCESS_TOKEN",
        "API_URL",
        "INTERNAL_AUDIENCE",
        "LIFF_ID",
        "PUBLIC_SITE_URL",
    ):
        monkeypatch.delenv(name, raising=False)
    from app.main import app

    res = TestClient(app).get("/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok", "service": "bot"}


def test_messages_are_valid_for_the_line_sdk() -> None:
    from app import messages
    from app.line_replier import _to_sdk

    for message in (
        messages.welcome("https://site.test"),
        messages.consent_done("1234-abcd"),
        messages.welcome_back(),
        messages.ask_menu(),
        messages.advice_card(ADVICE),
        messages.ask_outcome("limit"),
        messages.ask_too_long(),
        messages.conversation_reset(),
    ):
        assert _to_sdk(message).to_dict()["type"] == message["type"]


def test_today_without_profile_replies_profile_link() -> None:
    client, api, line = menu_setup(NO_PROFILE)
    post(client, [menu_postback("action=today")])
    assert [c[0] for c in api.calls] == ["sync", "today"]
    dumped = json.dumps(line.replies[0][1], ensure_ascii=False)
    assert "先完成個人檔案，我才能幫你算每天的目標。" in dumped
    assert "填寫個人檔案" in dumped
    assert "https://liff.line.me/1234-abcd/profile" in dumped


def test_today_with_profile_replies_flex_with_targets() -> None:
    client, api, line = menu_setup(WITH_PROFILE)
    post(client, [menu_postback("action=today")])
    msg = line.replies[0][1][0]
    assert msg["type"] == "flex"
    assert msg["altText"] == "今日總覽"
    dumped = json.dumps(msg, ensure_ascii=False)
    assert "1500 / 2200 kcal" in dumped
    assert "還能吃 700 kcal" in dumped
    assert "10 月 19 日・星期一" in dumped
    assert "今天還沒有訓練紀錄" in dumped
    assert "體重 72.4 kg" in dumped
    assert "已經連續記錄 3 天" in dumped
    assert "我的紀錄" in dumped
    assert "https://liff.line.me/1234-abcd/records" in dumped


def test_photo_replies_prompt_and_ask_menu() -> None:
    from app import messages

    client, _, line = menu_setup()
    post(client, [menu_postback("action=photo"), menu_postback("action=ask")])
    assert line.replies[0][1] == [messages.photo_prompt()]
    assert line.replies[1][1] == [messages.ask_menu()]
    items = line.replies[1][1][0]["quickReply"]["items"]
    assert [i["action"]["text"] for i in items] == list(messages.ASK_QUICK_QUESTIONS)


def test_menu_before_consent_replies_welcome() -> None:
    client, api, line = menu_setup(WITH_PROFILE, consented=False)
    post(client, [menu_postback("action=today")])
    assert [c[0] for c in api.calls] == ["sync"]
    assert "我已滿 18 歲，同意並開始" in json.dumps(line.replies[0][1], ensure_ascii=False)


@pytest.mark.parametrize(
    "data",
    ["action=nope", "action=today&action=photo", "action=today&x=1", "x=today", "action=", ""],
)
def test_unknown_action_is_ignored(data) -> None:
    client, api, line = menu_setup(WITH_PROFILE)
    res = post(client, [menu_postback(data)])
    assert res.status_code == 200
    assert api.calls == []
    assert line.replies == []


def test_today_summary_is_valid_flex() -> None:
    from dataclasses import replace

    from linebot.v3.messaging import FlexMessage

    from app import messages

    over = replace(WITH_PROFILE, consumed=Macros(3000, 0, 999, 40))
    for t in (WITH_PROFILE, over):
        msg = messages.today_summary(t, "1234-abcd")
        FlexMessage.from_dict(msg)
        widths = [m for m in re.findall(r'"width": "(\d+)%"', json.dumps(msg))]
        assert widths and all(1 <= int(w) <= 100 for w in widths)
    assert '"width": "100%"' in json.dumps(messages.today_summary(over, "x"))


def _metric_setup(previous: dict[str, Any] | None = None, consented: bool = True):
    api, line = FakeApi(consented=consented, metric_previous=previous), FakeLine()
    return TestClient(create_app(SETTINGS, api, line)), api, line


def _reply_text(line: FakeLine) -> str:
    return line.replies[0][1][0]["text"]


def test_weight_command_records_and_replies_diff() -> None:
    client, api, line = _metric_setup({"value": 72.9, "date": "2026-10-14"})
    post(client, [text_event("體重 72.5")])
    assert ("record_metric", USER, "weightKg", 72.5) in api.calls
    assert _reply_text(line) == "已記錄體重 72.5 kg，比上次（10/14）少 0.4 kg。"


def test_heavier_than_last_says_more() -> None:
    client, _, line = _metric_setup({"value": 72.0, "date": "2026-10-14"})
    post(client, [text_event("體重 73")])
    assert _reply_text(line) == "已記錄體重 73 kg，比上次（10/14）多 1 kg。"


def test_first_weight_has_no_diff() -> None:
    client, _, line = _metric_setup(None)
    post(client, [text_event("體重 72.5")])
    assert _reply_text(line) == "已記錄體重 72.5 kg。"


def test_same_value_says_unchanged() -> None:
    client, _, line = _metric_setup({"value": 72.5, "date": "2026-10-14"})
    post(client, [text_event("體重 72.5")])
    assert _reply_text(line) == "已記錄體重 72.5 kg，和上次（10/14）一樣。"


def test_invalid_weight_replies_range_and_does_not_call_api() -> None:
    client, api, line = _metric_setup()
    post(client, [text_event("體重 7250")])
    assert [c[0] for c in api.calls] == ["sync"]
    assert (
        _reply_text(line) == "體重的數字好像不太對，請輸入 30–300 之間的數字，例如「體重 72.5」。"
    )
    assert "quickReply" in line.replies[0][1][0]
    assert len(line.replies) == 1


def test_non_command_text_asks_ai() -> None:
    client, api, line = _metric_setup()
    post(client, [text_event("今天吃了雞腿便當")])
    assert [c[0] for c in api.calls] == ["sync", "ask"]
    assert line.replies[0][1][0]["type"] == "flex"
    assert len(line.replies) == 1


def test_command_before_consent_replies_welcome() -> None:
    client, api, line = _metric_setup(consented=False)
    post(client, [text_event("體重 72.5")])
    assert [c[0] for c in api.calls] == ["sync"]
    assert "我已滿 18 歲，同意並開始" in json.dumps(line.replies[0][1], ensure_ascii=False)


def test_reply_has_trend_quick_reply() -> None:
    client, _, line = _metric_setup(None)
    post(client, [text_event("腰圍 81 公分")])
    assert line.replies[0][1][0]["quickReply"] == {
        "items": [
            {
                "type": "action",
                "action": {
                    "type": "uri",
                    "label": "看趨勢",
                    "uri": "https://liff.line.me/1234-abcd/records/body",
                },
            }
        ]
    }
    assert _reply_text(line) == "已記錄腰圍 81 cm。"


def test_metric_reply_is_valid_for_the_line_sdk() -> None:
    from app import messages
    from app.line_replier import _to_sdk

    msg = messages.metric_range_error("bodyFatPct", "1234-abcd")
    assert _to_sdk(msg).to_dict()["quickReply"]["items"][0]["action"]["label"] == "看趨勢"


def meal_setup(**kwargs: Any):
    api, line = FakeApi(consented=True, **kwargs), FakeLine()
    return TestClient(create_app(SETTINGS, api, line)), api, line


def test_meal_text_replies_draft_card() -> None:
    client, api, line = meal_setup()
    post(client, [text_event("午餐 雞腿便當")])
    assert api.calls == [("sync", USER, "小明"), ("log_meal_text", "lunch", "雞腿便當")]
    assert line.loading == [USER]
    assert line.loading_seconds == [30]
    assert len(line.replies) == 1
    card = line.replies[0][1][0]
    assert card["type"] == "flex"
    assert "午餐・AI 估計" in json.dumps(card, ensure_ascii=False)


@pytest.mark.parametrize(
    ("outcome", "expected"),
    [
        ("limit", "今天的文字記錄次數用完了，明天再試。"),
        ("not_food", "看不太出吃了什麼，可以寫得更具體一點，例如「午餐 雞腿便當 無糖豆漿」。"),
        ("refused", "這則內容沒辦法處理，換個說法再試試。"),
        ("unavailable", "AI 暫時忙不過來，請稍後再試。"),
    ],
)
def test_meal_text_outcomes(outcome: str, expected: str) -> None:
    client, _, line = meal_setup(meal_outcome=outcome)
    post(client, [text_event("午餐 雞腿便當")])
    assert line.replies[0][1] == [{"type": "text", "text": expected}]


def test_meal_confirm_postback() -> None:
    client, api, line = meal_setup()
    post(client, [menu_postback(f"action=meal_confirm&id={MEAL_ID}")])
    assert ("confirm_meal", MEAL_ID) in api.calls
    assert line.replies[0][1][0]["text"] == "已記錄！今日已攝取 1800 kcal，還剩 400 kcal"


def test_meal_confirm_not_found() -> None:
    client, _, line = meal_setup(meal_fail_status=404)
    post(client, [menu_postback(f"action=meal_confirm&id={MEAL_ID}")])
    assert line.replies[0][1] == [{"type": "text", "text": "找不到這一餐，可能已經刪除了。"}]


def test_meal_type_menu_and_change_postbacks() -> None:
    client, api, line = meal_setup()
    post(client, [menu_postback(f"action=meal_type_menu&id={MEAL_ID}")])
    assert len(line.replies[0][1][0]["quickReply"]["items"]) == 4
    post(client, [menu_postback(f"action=meal_type&id={MEAL_ID}&type=dinner")])
    assert ("set_meal_type", MEAL_ID, "dinner") in api.calls
    assert line.replies[1][1][0]["type"] == "flex"


def test_meal_postback_with_bad_id_is_ignored() -> None:
    client, api, line = meal_setup()
    post(client, [menu_postback("action=meal_confirm&id=abc")])
    assert api.calls == []
    assert line.replies == []


def test_meal_text_before_consent_replies_welcome() -> None:
    api, line = FakeApi(consented=False), FakeLine()
    post(TestClient(create_app(SETTINGS, api, line)), [text_event("午餐 便當")])
    assert all(c[0] != "log_meal_text" for c in api.calls)
    assert "我已滿 18 歲，同意並開始" in json.dumps(line.replies[0][1], ensure_ascii=False)


def test_meal_postback_before_consent_replies_welcome() -> None:
    api, line = FakeApi(consented=False), FakeLine()
    post(
        TestClient(create_app(SETTINGS, api, line)),
        [menu_postback(f"action=meal_confirm&id={MEAL_ID}")],
    )
    assert all(c[0] != "confirm_meal" for c in api.calls)
    assert "我已滿 18 歲，同意並開始" in json.dumps(line.replies[0][1], ensure_ascii=False)


def test_metric_text_still_records_metric() -> None:
    client, api, line = meal_setup()
    post(client, [text_event("體重 72")])
    assert ("record_metric", USER, "weightKg", 72.0) in api.calls
    assert all(c[0] != "log_meal_text" for c in api.calls)
    assert "已記錄體重" in line.replies[0][1][0]["text"]
    assert len(line.replies) == 1
    assert line.loading_seconds == [10]


UNAVAILABLE = [{"type": "text", "text": "AI 暫時忙不過來，請稍後再試。"}]


@pytest.mark.parametrize(
    ("event_payload"),
    [text_event("午餐 雞腿便當"), menu_postback(f"action=meal_confirm&id={MEAL_ID}")],
)
def test_meal_api_timeout_replies_unavailable_once(event_payload: dict[str, Any]) -> None:
    client, api, line = meal_setup()
    api.meal_raises = httpx.ReadTimeout("slow")
    post(client, [event_payload])
    assert [r[1] for r in line.replies] == [UNAVAILABLE]


@pytest.mark.parametrize(
    ("event_payload"),
    [text_event("午餐 雞腿便當"), menu_postback(f"action=meal_confirm&id={MEAL_ID}")],
)
def test_meal_api_5xx_replies_unavailable_once(event_payload: dict[str, Any]) -> None:
    client, api, line = meal_setup()
    api.meal_fail_status = 500
    post(client, [event_payload])
    assert [r[1] for r in line.replies] == [UNAVAILABLE]


def image_event(provider: str = "line", token: str = "reply-token") -> dict[str, Any]:
    ev = event(
        "message",
        message={
            "type": "image",
            "id": "img-1",
            "quoteToken": "q",
            "contentProvider": {"type": provider},
        },
    )
    ev["replyToken"] = token
    return ev


def test_image_message_logs_photo_and_replies_draft() -> None:
    client, api, line = meal_setup()
    post(client, [image_event()])
    assert api.calls == [("sync", USER, "小明"), ("log_meal_photo", USER, line.content)]
    assert line.downloads == ["img-1"]
    assert line.loading_seconds == [30]
    card = line.replies[0][1][0]
    assert card["type"] == "flex"
    assert "午餐・AI 估計" in json.dumps(card, ensure_ascii=False)


@pytest.mark.parametrize(
    "outcome", ["invalid_image", "limit", "not_food", "refused", "unavailable"]
)
def test_image_message_outcomes(outcome: str) -> None:
    from app import messages

    client, _, line = meal_setup(meal_outcome=outcome)
    post(client, [image_event()])
    assert line.replies[0][1] == [messages.meal_photo_outcome(outcome)]


def test_image_before_consent_replies_welcome_without_download() -> None:
    client, api, line = meal_setup()
    api.consented = False
    post(client, [image_event()])
    assert [c[0] for c in api.calls] == ["sync"]
    assert line.downloads == []
    assert "我已滿 18 歲，同意並開始" in json.dumps(line.replies[0][1], ensure_ascii=False)


def test_image_over_10mb_is_not_sent_to_api() -> None:
    from app import messages

    client, api, line = meal_setup()
    line.content = b"x" * (10 * 1024 * 1024 + 1)
    post(client, [image_event()])
    assert [c[0] for c in api.calls] == ["sync"]
    assert line.replies[0][1] == [messages.meal_photo_outcome("invalid_image")]


def test_image_exactly_10mb_is_sent() -> None:
    client, api, line = meal_setup()
    line.content = b"x" * (10 * 1024 * 1024)
    post(client, [image_event()])
    assert api.calls[-1][0] == "log_meal_photo"


def test_external_image_is_invalid_without_download() -> None:
    from app import messages

    client, api, line = meal_setup()
    post(client, [image_event(provider="external")])
    assert line.downloads == []
    assert [c[0] for c in api.calls] == ["sync"]
    assert line.replies[0][1] == [messages.meal_photo_outcome("invalid_image")]


@pytest.mark.parametrize(
    ("setup", "outcome"),
    [
        ({"meal_fail_status": 404}, "unavailable"),
        ({"meal_fail_status": 413}, "invalid_image"),
        ({"meal_fail_status": 500}, "unavailable"),
    ],
)
def test_image_api_errors(setup: dict[str, Any], outcome: str) -> None:
    from app import messages

    client, _, line = meal_setup(**setup)
    post(client, [image_event()])
    assert [r[1] for r in line.replies] == [[messages.meal_photo_outcome(outcome)]]


def test_image_api_timeout_replies_unavailable_once() -> None:
    client, api, line = meal_setup()
    api.meal_raises = httpx.ReadTimeout("slow")
    post(client, [image_event()])
    assert [r[1] for r in line.replies] == [UNAVAILABLE]


def test_image_download_failure_replies_unavailable() -> None:
    client, api, line = meal_setup()
    line.content_error = RuntimeError("boom")
    post(client, [image_event()])
    assert [c[0] for c in api.calls] == ["sync"]
    assert [r[1] for r in line.replies] == [UNAVAILABLE]


def test_two_images_one_fails_each_gets_reply() -> None:
    client, api, line = meal_setup()
    results = [ApiError(500), None]

    def flaky(line_user_id: str, image: bytes) -> MealTextResult:
        err = results.pop(0)
        if err:
            raise err
        return MealTextResult(outcome="draft", meal=MEAL)

    api.log_meal_photo = flaky  # type: ignore[method-assign]
    post(client, [image_event(token="t1"), image_event(token="t2")])
    assert [r[0] for r in line.replies] == ["t1", "t2"]
    assert line.replies[0][1] == UNAVAILABLE
    assert line.replies[1][1][0]["type"] == "flex"


def test_image_logs_do_not_leak_ids(caplog: pytest.LogCaptureFixture) -> None:
    client, _, line = meal_setup(meal_outcome="not_food")
    with caplog.at_level(logging.INFO, logger="gac.bot"):
        post(client, [image_event()])
    text = " ".join(r.getMessage() for r in caplog.records)
    assert "img-1" not in text
    assert "outcome=not_food" in text


def ask_setup(consented: bool = True):
    api, line = FakeApi(consented=consented), FakeLine()
    return TestClient(create_app(SETTINGS, api, line)), api, line


def test_ask_flow_does_not_hijack_meal_or_metric_text() -> None:
    client, api, _ = ask_setup()
    post(client, [text_event("午餐 雞腿便當"), text_event("體重 72.5")])
    names = [c[0] for c in api.calls]
    assert "ask" not in names
    assert "log_meal_text" in names
    assert "record_metric" in names


@pytest.mark.parametrize(
    "question", ["晚餐吃什麼好？", "宵夜可以吃什麼", "早餐推薦", "午餐要吃什麼"]
)
def test_meal_prefixed_question_goes_to_ask(question: str) -> None:
    client, api, _ = ask_setup()
    post(client, [text_event(question)])
    names = [c[0] for c in api.calls]
    assert "ask" in names
    assert "log_meal_text" not in names


@pytest.mark.parametrize("text", ["晚餐 雞腿便當", "午餐 雞腿便當 滷蛋"])
def test_meal_prefixed_food_is_logged(text: str) -> None:
    client, api, _ = ask_setup()
    post(client, [text_event(text)])
    names = [c[0] for c in api.calls]
    assert "log_meal_text" in names
    assert "ask" not in names


def test_ask_text_is_stripped_before_sending() -> None:
    client, api, _ = ask_setup()
    post(client, [text_event("  晚餐吃什麼\n")])
    assert ("ask", USER, "晚餐吃什麼") in api.calls


def test_restart_resets_conversation_without_asking() -> None:
    from app import messages

    client, api, line = ask_setup()
    post(client, [text_event(" 重新開始 ")])
    assert api.calls == [("sync", USER, "小明"), ("reset_conversation", USER)]
    assert line.replies[0][1] == [messages.conversation_reset()]


def test_restart_before_consent_replies_welcome() -> None:
    client, api, line = ask_setup(consented=False)
    post(client, [text_event("重新開始")])
    assert [c[0] for c in api.calls] == ["sync"]
    assert "我已滿 18 歲，同意並開始" in json.dumps(line.replies[0][1], ensure_ascii=False)


def test_restart_not_found_replies_unavailable() -> None:
    client, api, line = ask_setup()

    def boom(line_user_id: str) -> None:
        raise ApiError(404)

    api.reset_conversation = boom  # type: ignore[method-assign]
    post(client, [text_event("重新開始")])
    assert [r[1] for r in line.replies] == [UNAVAILABLE]


def test_too_long_question_is_rejected_without_calling_api() -> None:
    from app import messages

    client, api, line = ask_setup()
    post(client, [text_event("問" * 501)])
    assert [c[0] for c in api.calls] == ["sync"]
    assert line.replies[0][1] == [messages.ask_too_long()]
    assert line.loading_seconds == [10]


def test_question_of_exactly_500_chars_is_asked() -> None:
    client, api, _ = ask_setup()
    post(client, [text_event("問" * 500)])
    assert [c[0] for c in api.calls] == ["sync", "ask"]


def test_blank_text_replies_ask_menu_without_calling_api() -> None:
    from app import messages

    client, api, line = ask_setup()
    post(client, [text_event("   ")])
    assert [c[0] for c in api.calls] == ["sync"]
    assert line.replies[0][1] == [messages.ask_menu()]


@pytest.mark.parametrize("outcome", ["limit", "refused", "unavailable"])
def test_ask_non_answer_outcomes(outcome: str) -> None:
    from app import messages

    client, api, line = ask_setup()
    api.ask_result = AskResult(outcome=outcome, advice=None)
    post(client, [text_event("晚餐吃什麼")])
    assert line.replies[0][1] == [messages.ask_outcome(outcome)]


@pytest.mark.parametrize(
    "failure",
    [ApiError(404), ApiError(503), httpx.ReadTimeout("slow"), httpx.ConnectError("down")],
)
def test_ask_api_failures_reply_unavailable_once(failure: Exception) -> None:
    client, api, line = ask_setup()
    api.ask_raises = failure
    post(client, [text_event("晚餐吃什麼")])
    assert [r[1] for r in line.replies] == [UNAVAILABLE]


def test_ask_api_client_error_is_not_swallowed() -> None:
    client, api, line = ask_setup()
    api.ask_raises = ApiError(400)
    post(client, [text_event("晚餐吃什麼")])
    assert line.replies == []


def test_ask_before_consent_replies_welcome() -> None:
    client, api, line = ask_setup(consented=False)
    post(client, [text_event("晚餐吃什麼")])
    assert [c[0] for c in api.calls] == ["sync"]
    assert "我已滿 18 歲，同意並開始" in json.dumps(line.replies[0][1], ensure_ascii=False)


PROGRAM_POSTBACK = f"action=program_save&id={MEAL_ID}&day=1"


def test_program_save_postback_saved() -> None:
    client, api, line = meal_setup()
    post(client, [menu_postback(PROGRAM_POSTBACK)])
    assert ("save_program_day", USER, MEAL_ID, 1) in api.calls
    assert line.replies[0][1] == [{"type": "text", "text": "「推日」範本已經儲存"}]


def test_program_save_postback_already_saved() -> None:
    client, api, line = meal_setup()
    api.program_saved = ProgramSaved("already_saved", "推日")
    post(client, [menu_postback(PROGRAM_POSTBACK)])
    assert line.replies[0][1] == [{"type": "text", "text": "「推日」範本已經存過了"}]


def test_program_save_postback_expired() -> None:
    client, api, line = meal_setup()
    api.program_raises = ApiError(404)
    post(client, [menu_postback(PROGRAM_POSTBACK)])
    assert line.replies[0][1] == [{"type": "text", "text": "這份課表已過期，請重新問 AI。"}]


@pytest.mark.parametrize("error", [ApiError(500), httpx.ReadTimeout("slow")])
def test_program_save_postback_unavailable(error: Exception) -> None:
    client, api, line = meal_setup()
    api.program_raises = error
    post(client, [menu_postback(PROGRAM_POSTBACK)])
    assert line.replies[0][1] == [messages.meal_outcome("unavailable")]


def test_program_save_postback_before_consent_replies_welcome() -> None:
    api, line = FakeApi(consented=False), FakeLine()
    post(TestClient(create_app(SETTINGS, api, line)), [menu_postback(PROGRAM_POSTBACK)])
    assert all(c[0] != "save_program_day" for c in api.calls)
    assert "我已滿 18 歲，同意並開始" in json.dumps(line.replies[0][1], ensure_ascii=False)


def test_program_save_postback_malformed_is_ignored() -> None:
    client, api, line = meal_setup()
    post(client, [menu_postback(f"action=program_save&id={MEAL_ID}&day=8")])
    assert api.calls == []
    assert line.replies == []


class FakeClock:
    def __init__(self) -> None:
        self.t = 1000.0

    def __call__(self) -> float:
        return self.t


RATE_LIMITED = {"type": "text", "text": "訊息太多了，請稍等一分鐘再傳。"}
OTHER_USER = "U" + "fedcba9876543210" * 2


def limited_setup():
    clock = FakeClock()
    api, line = FakeApi(consented=True), FakeLine()
    app = create_app(SETTINGS, api, line, limiter=UserRateLimiter(now=clock))
    return TestClient(app), api, line, clock


def syncs(api: FakeApi, user: str = USER) -> int:
    return sum(1 for c in api.calls if c[0] == "sync" and c[1] == user)


def test_rate_limit_warns_once_then_drops_across_webhooks() -> None:
    client, api, line, _ = limited_setup()
    for _ in range(20):
        post(client, [text_event()])
    assert syncs(api) == 20
    assert all(msgs != [RATE_LIMITED] for _, msgs in line.replies)
    post(client, [text_event()])
    assert line.replies[-1] == ("reply-token", [RATE_LIMITED])
    replies = len(line.replies)
    post(client, [text_event()])
    assert syncs(api) == 20
    assert len(line.replies) == replies


def test_rate_limit_within_one_webhook_replies_once() -> None:
    client, api, line, _ = limited_setup()
    post(client, [text_event() for _ in range(25)])
    assert syncs(api) == 20
    assert sum(1 for _, msgs in line.replies if msgs == [RATE_LIMITED]) == 1
    assert len(line.replies) == 21


def test_rate_limit_still_processes_unfollow() -> None:
    client, api, line, _ = limited_setup()
    post(client, [text_event() for _ in range(25)])
    post(client, [event("unfollow")])
    assert api.calls[-1] == ("unfollow", USER)


def test_rate_limit_is_per_user_and_resets() -> None:
    client, api, line, clock = limited_setup()
    post(client, [text_event() for _ in range(22)])
    other = text_event()
    other["source"] = {"type": "user", "userId": OTHER_USER}
    post(client, [other])
    assert syncs(api, OTHER_USER) == 1
    clock.t += 60
    post(client, [text_event()])
    assert syncs(api) == 21


def test_rate_limited_log_has_no_user_id(caplog) -> None:
    client, _, _, _ = limited_setup()
    with caplog.at_level(logging.INFO, logger="gac.bot"):
        post(client, [text_event() for _ in range(21)])
    limited = [r for r in caplog.records if r.getMessage().startswith("rate limited")]
    assert [r.getMessage() for r in limited] == ["rate limited event=message"]
    assert USER not in caplog.text


def test_keyword_yueke_replies_entry_flex() -> None:
    client, api, line = _metric_setup()
    post(client, [text_event("約課")])
    msg = line.replies[0][1][0]
    assert msg["type"] == "flex"
    assert msg["contents"]["footer"]["contents"][-1]["action"]["uri"] == (
        "https://liff.line.me/1234-abcd/bookings"
    )
    assert not [c for c in api.calls if c[0] == "ask"]


@pytest.mark.parametrize("source_type", ["group", "room"])
@pytest.mark.parametrize("limit", [0, 20])
def test_shared_chat_with_user_id_has_no_side_effects(source_type, limit):
    api, line = FakeApi(consented=True), FakeLine()
    client = TestClient(create_app(SETTINGS, api, line, limiter=UserRateLimiter(limit=limit)))
    source = {"type": source_type, f"{source_type}Id": "shared", "userId": USER}
    for item in [text_event(), consent_postback(), event("follow"), event("unfollow")]:
        assert post(client, [{**item, "source": source}]).status_code == 200
    assert api.calls == line.replies == line.loading == []
    assert not api.events


def test_missing_signature_does_not_consume_body(client, monkeypatch):
    from starlette.requests import Request

    def unread(*args):
        pytest.fail("unsigned webhook body consumed")

    monkeypatch.setattr(Request, "stream", unread)
    assert client.post("/webhook", content=b"x").status_code == 400


def test_webhook_limits_stream_even_with_small_declared_length(client):
    chunks = [b"x" * 600_000, b"x" * 600_000]
    response = client.post(
        "/webhook",
        content=iter(chunks),
        headers={"X-Line-Signature": sign(b"x"), "content-length": "1"},
    )
    assert response.status_code == 413


def test_webhook_rejects_signature_for_lossily_decoded_body(client):
    raw = b'{"events":[],"bad":"\xff"}'
    signature = sign(raw.decode(errors="replace").encode())
    assert (
        client.post("/webhook", content=raw, headers={"X-Line-Signature": signature}).status_code
        == 400
    )


def test_meal_redelivery_skips_all_effects_on_another_bot_instance():
    api, line = FakeApi(consented=True), FakeLine()
    meal = text_event("午餐 雞腿便當")
    for retry in (False, True):
        meal["deliveryContext"]["isRedelivery"] = retry
        client = TestClient(create_app(SETTINGS, api, line))
        assert post(client, [meal]).status_code == 200
    assert [c[0] for c in api.calls] == ["sync", "log_meal_text"]
    assert len(line.replies) == len(line.loading) == 1


def test_unavailable_event_store_requests_redelivery_without_handling_the_event(monkeypatch):
    api, line = FakeApi(consented=True), FakeLine()
    client = TestClient(create_app(SETTINGS, api, line))

    def unavailable(event_id, attempt):
        raise ApiError(503)

    with monkeypatch.context() as patch:
        patch.setattr(api, "begin_event", unavailable)
        meal = text_event("午餐 雞腿便當")
        assert post(client, [meal]).status_code == 503
        assert not api.calls
    assert post(client, [meal]).status_code == 200
    assert len(line.replies) == 1
