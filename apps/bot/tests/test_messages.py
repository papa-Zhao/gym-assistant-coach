import json

from linebot.v3.messaging import FlexMessage

from app import messages
from app.api_client import (
    Advice,
    AdviceItem,
    Macros,
    Meal,
    MealConfirmed,
    MealItem,
    Program,
    ProgramDay,
    ProgramItem,
)
from app.line_replier import _to_sdk


def test_consent_done_offers_student_and_coach() -> None:
    card = messages.consent_done("1234-abcd")
    text = "謝謝！最後一步：你是哪一種身分？"
    assert card["altText"] == text
    assert card["contents"]["body"]["contents"][0]["text"] == text
    buttons = card["contents"]["footer"]["contents"]
    assert [(b["style"], b["action"]) for b in buttons] == [
        (
            "primary",
            {
                "type": "uri",
                "label": "我是學生，開始設定",
                "uri": "https://liff.line.me/1234-abcd/profile",
            },
        ),
        (
            "secondary",
            {
                "type": "uri",
                "label": "我是教練，申請成為教練",
                "uri": "https://liff.line.me/1234-abcd/apply",
            },
        ),
    ]


def _meal(n_items: int = 2, status: str = "draft") -> Meal:
    return Meal(
        id="m-1",
        meal_type="lunch",
        status=status,
        items=[MealItem(f"食物{i}", 100.0 + i, "g", 200 + i) for i in range(n_items)],
        total_kcal=500,
        total_protein_g=31.5,
    )


def test_meal_draft_has_three_buttons() -> None:
    card = messages.meal_draft(_meal(3), "1234-abcd")
    buttons = card["contents"]["footer"]["contents"]
    assert [b["action"]["label"] for b in buttons] == ["✅ 確認記錄", "✏️ 修改", "🍽 換餐別"]
    assert buttons[0]["action"]["data"] == "action=meal_confirm&id=m-1"
    assert buttons[1]["action"]["uri"] == "https://liff.line.me/1234-abcd/meal?id=m-1"
    assert buttons[2]["action"]["data"] == "action=meal_type_menu&id=m-1"
    text = json.dumps(card, ensure_ascii=False)
    assert "午餐・AI 估計" in text
    assert "數值為 AI 估計，可按修改調整" in text
    assert "合計 500 kcal" in text
    assert "蛋白質 31.5 g" in text
    rows = card["contents"]["body"]["contents"][1]["contents"]
    assert len(rows) == 3
    assert isinstance(_to_sdk(card), FlexMessage)


def test_meal_confirmed_texts() -> None:
    def confirmed(consumed: int, target: int | None) -> MealConfirmed:
        return MealConfirmed(
            meal=_meal(),
            consumed=Macros(consumed, 0, 0, 0),
            targets=Macros(target, 0, 0, 0) if target is not None else None,
        )

    assert messages.meal_confirmed(confirmed(1500, 2200), "x")["text"] == (
        "已記錄！今日已攝取 1500 kcal，還剩 700 kcal"
    )
    assert messages.meal_confirmed(confirmed(2300, 2200), "x")["text"] == (
        "已記錄！今日已攝取 2300 kcal，已超過 100 kcal"
    )
    no_target = messages.meal_confirmed(confirmed(900, None), "x")
    assert no_target["text"] == "已記錄！今日已攝取 900 kcal"
    assert "還剩" not in no_target["text"]
    assert no_target["quickReply"]["items"][0]["action"]["label"] == "看今日總覽"


def _row_texts(item: MealItem) -> str:
    meal = Meal("m-1", "lunch", "draft", [item], 100, 1.0)
    return json.dumps(messages.meal_draft(meal, "1234-abcd"), ensure_ascii=False)


def test_meal_item_without_grams_renders_quantity_and_unit() -> None:
    assert "茶葉蛋 2 顆" in _row_texts(MealItem("茶葉蛋", 2, "顆", 150, None))


def test_gram_item_renders_g() -> None:
    assert "白飯 150 g" in _row_texts(MealItem("白飯", 150, "g", 200, 150))


def test_fractional_quantity_keeps_two_decimals() -> None:
    assert "燕麥 0.25 碗" in _row_texts(MealItem("燕麥", 0.25, "碗", 100))
    assert "吐司 1.5 片" in _row_texts(MealItem("吐司", 1.5, "片", 100))
    assert "蛋 2 顆" in _row_texts(MealItem("蛋", 2.0, "顆", 100))


def test_meal_type_menu_has_four_quick_replies() -> None:
    items = messages.meal_type_menu("m-1")["quickReply"]["items"]
    assert [i["action"]["data"] for i in items] == [
        f"action=meal_type&id=m-1&type={t}" for t in ("breakfast", "lunch", "dinner", "snack")
    ]


def test_meal_type_changed() -> None:
    assert messages.meal_type_changed(_meal(), "x")["type"] == "flex"
    assert messages.meal_type_changed(_meal(status="confirmed"), "x") == {
        "type": "text",
        "text": "已改成午餐",
    }


def test_photo_prompt_has_camera_and_camera_roll_quick_replies() -> None:
    msg = messages.photo_prompt()
    assert msg["text"] == "直接在聊天室傳一張餐點照片，我會幫你估算熱量。"
    actions = [i["action"] for i in msg["quickReply"]["items"]]
    assert actions == [
        {"type": "camera", "label": "拍照"},
        {"type": "cameraRoll", "label": "從相簿選"},
    ]
    assert _to_sdk(msg).to_dict()["quickReply"]["items"][0]["action"]["type"] == "camera"


def test_meal_photo_outcome_covers_all_outcomes() -> None:
    outcomes = ["invalid_image", "limit", "not_food", "refused", "unavailable"]
    for outcome in outcomes:
        assert messages.meal_photo_outcome(outcome)["type"] == "text"
    assert messages.meal_photo_outcome("limit")["text"] != messages.meal_outcome("limit")["text"]
    assert (
        messages.meal_photo_outcome("not_food")["text"]
        != (messages.meal_outcome("not_food")["text"])
    )
    assert messages.meal_photo_outcome("refused") == messages.meal_outcome("refused")
    assert messages.meal_photo_outcome("unavailable") == messages.meal_outcome("unavailable")
    assert (
        messages.meal_photo_outcome("invalid_image")["text"] == "這張照片沒辦法讀取，請換一張再試。"
    )
    assert messages.MEAL_PHOTO_MAX_BYTES == 10 * 1024 * 1024


def _advice(items: int = 3, today_line: str | None = "今天還能吃 700 kcal") -> Advice:
    return Advice(
        title="晚餐建議",
        items=[AdviceItem(f"選項{i}", f"說明{i}") for i in range(items)],
        body="先吃蛋白質。",
        today_line=today_line,
        notices=["提醒一", "提醒二"],
    )


def test_advice_card_content() -> None:
    card = messages.advice_card(_advice())
    assert card["type"] == "flex"
    assert card["altText"] == "晚餐建議"
    dumped = json.dumps(card, ensure_ascii=False)
    for text in ("今天還能吃 700 kcal", "晚餐建議", "先吃蛋白質。", "提醒一", "提醒二"):
        assert text in dumped
    for i in range(3):
        assert f"選項{i}" in dumped
        assert f"說明{i}" in dumped
    assert messages.DISCLAIMER == "AI 建議僅供參考，不能取代醫師或營養師的專業意見。"
    assert messages.DISCLAIMER in dumped
    body = card["contents"]["body"]["contents"]
    assert body[0]["text"] == "今天還能吃 700 kcal"
    assert body[1]["text"] == "晚餐建議"
    assert body[-1]["text"] == messages.DISCLAIMER
    button = card["contents"]["footer"]["contents"][0]
    assert button["action"] == {
        "type": "postback",
        "label": "再問一個問題",
        "data": "action=ask",
        "displayText": "再問一個問題",
    }


def test_advice_card_without_today_line() -> None:
    card = messages.advice_card(_advice(today_line=None))
    body = card["contents"]["body"]["contents"]
    assert body[0]["text"] == "晚餐建議"
    assert "今天還能吃" not in json.dumps(card, ensure_ascii=False)


def test_advice_card_without_items_has_no_item_block() -> None:
    with_items = messages.advice_card(_advice(items=2))["contents"]["body"]["contents"]
    without = messages.advice_card(_advice(items=0))["contents"]["body"]["contents"]
    assert len(with_items) == len(without) + 1
    assert all(b.get("backgroundColor") != messages.SURFACE_ALT for b in without)


def test_advice_card_is_json_and_valid_flex() -> None:
    card = messages.advice_card(_advice())
    json.dumps(card)
    assert isinstance(_to_sdk(card), FlexMessage)


def test_ask_menu_has_three_message_quick_replies() -> None:
    menu = messages.ask_menu()
    assert menu["text"] == "想問什麼？直接打字問我，或選一個常見問題。"
    actions = [i["action"] for i in menu["quickReply"]["items"]]
    assert [a["type"] for a in actions] == ["message"] * 3
    assert [a["text"] for a in actions] == ["今天練什麼", "晚餐吃什麼", "幫我排一週課表"]
    assert [a["label"] for a in actions] == ["今天練什麼", "晚餐吃什麼", "幫我排一週課表"]


def test_ask_outcome_and_fixed_texts() -> None:
    assert (
        messages.ask_outcome("limit")["text"]
        == "今天的 AI 提問次數（20 次）用完了，明天再來問我吧！"
    )
    assert messages.ask_outcome("refused")["text"] == "這個問題我沒辦法回答，換個方式問問看？"
    assert messages.ask_outcome("unavailable") == messages.meal_outcome("unavailable")
    assert messages.ask_too_long()["text"] == "問題有點長，請精簡到 500 字以內再問一次。"
    assert messages.conversation_reset()["text"] == "好，我們重新開始，之前的對話不會再當作參考。"
    assert messages.ASK_MAX_CHARS == 500


def _texts(node: object) -> list[str]:
    if isinstance(node, dict):
        found = [node["text"]] if node.get("type") == "text" else []
        return found + [t for v in node.values() for t in _texts(v)]
    if isinstance(node, list):
        return [t for v in node for t in _texts(v)]
    return []


def test_advice_card_skips_blank_text_components() -> None:
    advice = Advice(
        title=" ",
        items=[AdviceItem("雞胸沙拉", ""), AdviceItem("燕麥", "  ")],
        body="",
        today_line=" ",
        notices=["", "  ", "提醒"],
    )
    card = messages.advice_card(advice)
    texts = _texts(card["contents"])
    assert all(t.strip() for t in texts)
    assert "雞胸沙拉" in texts
    assert "提醒" in texts
    assert card["altText"] == "AI 建議"
    assert isinstance(_to_sdk(card), FlexMessage)


PROGRAM_ID = "0b0e7c9e-3f55-4c0a-9a43-2d4a5f6c7d8e"


def _program(names: list[str]) -> Program:
    return Program(
        id=PROGRAM_ID,
        days=[
            ProgramDay(n, [ProgramItem("槓鈴臥推", 4, 8), ProgramItem("伏地挺身", 3, 12)])
            for n in names
        ],
    )


def _with_program(program: Program | None) -> Advice:
    base = _advice()
    return Advice(base.title, base.items, base.body, base.today_line, base.notices, program)


def test_advice_card_without_program_is_single_bubble() -> None:
    plain = messages.advice_card(_advice())
    assert plain["contents"]["type"] == "bubble"
    assert messages.advice_card(_with_program(None)) == plain
    assert messages.advice_card(_with_program(Program(PROGRAM_ID, []))) == plain


def test_advice_card_with_program_is_carousel() -> None:
    card = messages.advice_card(_with_program(_program(["推日", "拉日", "腿日"])))
    assert card["altText"] == "晚餐建議"
    carousel = card["contents"]
    assert carousel["type"] == "carousel"
    assert len(carousel["contents"]) == 4
    assert carousel["contents"][0] == messages.advice_card(_advice())["contents"]
    day1 = carousel["contents"][1]
    body = day1["body"]["contents"]
    assert body[0]["text"] == "第 1 天"
    assert body[0]["size"] == "xs"
    assert body[0]["color"] == messages.MUTED
    assert body[1]["text"] == "推日"
    assert body[1]["weight"] == "bold"
    assert body[1]["size"] == "lg"
    assert body[1]["color"] == messages.TEXT
    assert body[2]["text"] == "槓鈴臥推 4×8"
    assert body[2]["size"] == "sm"
    assert body[2]["wrap"] is True
    button = day1["footer"]["contents"][0]
    assert button["style"] == "primary"
    assert button["action"]["label"] == "存成範本"
    assert button["action"]["data"] == f"action=program_save&id={PROGRAM_ID}&day=1"
    assert button["action"]["displayText"] == "存成範本：推日"
    last = carousel["contents"][3]["footer"]["contents"][0]["action"]["data"]
    assert last.endswith("&day=3")
    assert isinstance(_to_sdk(card), FlexMessage)


def test_advice_card_program_blank_day_name_and_no_empty_text() -> None:
    card = messages.advice_card(_with_program(_program(["  "])))
    day1 = card["contents"]["contents"][1]
    assert day1["body"]["contents"][1]["text"] == "第 1 天"
    assert day1["footer"]["contents"][0]["action"]["displayText"] == "存成範本：第 1 天"
    assert all(t.strip() for t in _texts(card["contents"]))
    assert all(t != "" for t in _all_strings(card))


def _all_strings(node: object) -> list[str]:
    if isinstance(node, str):
        return [node]
    if isinstance(node, dict):
        return [s for v in node.values() for s in _all_strings(v)]
    if isinstance(node, list):
        return [s for v in node for s in _all_strings(v)]
    return []


def test_program_messages() -> None:
    assert messages.program_saved("推日") == {"type": "text", "text": "「推日」範本已經儲存"}
    assert messages.program_already_saved("推日") == {
        "type": "text",
        "text": "「推日」範本已經存過了",
    }
    assert messages.program_expired() == {
        "type": "text",
        "text": "這份課表已過期，請重新問 AI。",
    }


def test_rate_limited_text() -> None:
    assert messages.rate_limited() == {"type": "text", "text": "訊息太多了，請稍等一分鐘再傳。"}


def _notice(**overrides):
    payload = {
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
    payload.update(overrides)
    return payload


def _notice_lines(card):
    body = card["contents"]["body"]["contents"]
    return [c["text"] for c in body], card["contents"]["footer"]["contents"][-1]["action"]


def test_invite_notice_copy_and_uri() -> None:
    card = messages.booking_notice(_notice(), "1234-abcd")
    lines, action = _notice_lines(card)
    assert lines == ["王教練邀請你上課", "12/3（四）19:00–20:00", "12/2 19:30 前回覆，逾時自動失效"]
    assert action["label"] == "回覆邀請"
    assert action["uri"] == "https://liff.line.me/1234-abcd/bookings"
    assert card["contents"]["size"] == "kilo"
    assert isinstance(_to_sdk(card), FlexMessage)


def test_withdrawn_notice_switched_reason() -> None:
    card = messages.booking_notice(
        _notice(event="cancelled", kind="withdrawn", reason="switched", expiresAt=None),
        "1234-abcd",
    )
    lines, action = _notice_lines(card)
    assert lines == ["邀請已撤回", "12/3（四）19:00–20:00", "林小美已改加入其他教練"]
    assert action["label"] == "看我的課表"
    assert card["contents"]["body"]["contents"][0]["color"] == messages.DANGER


def test_withdrawn_notice_by_coach_action() -> None:
    card = messages.booking_notice(
        _notice(event="cancelled", kind="withdrawn", expiresAt=None), "1234-abcd"
    )
    assert _notice_lines(card)[0][2] == "王教練撤回了這個邀請"


def test_withdrawn_notice_deleted_reason() -> None:
    card = messages.booking_notice(
        _notice(event="cancelled", kind="withdrawn", reason="deleted", expiresAt=None),
        "1234-abcd",
    )
    lines, _ = _notice_lines(card)
    assert lines == ["邀請已撤回", "12/3（四）19:00–20:00", "王教練已刪除帳號"]


def test_cancelled_notice_deleted_reason() -> None:
    card = messages.booking_notice(
        _notice(event="cancelled", kind="cancelled", reason="deleted", expiresAt=None),
        "1234-abcd",
    )
    lines, _ = _notice_lines(card)
    assert lines == ["課程已取消", "12/3（四）19:00–20:00", "王教練已刪除帳號"]


def test_cancelled_notice_by_action() -> None:
    card = messages.booking_notice(
        _notice(event="cancelled", kind="cancelled", otherName="林小美", expiresAt=None),
        "1234-abcd",
    )
    assert _notice_lines(card)[0][2] == "由林小美取消"


def test_notice_times_are_taipei() -> None:
    card = messages.booking_notice(_notice(startsAt="2026-12-03T11:00:00Z"), "1234-abcd")
    assert _notice_lines(card)[0][1].startswith("12/3（四）19:00")


def test_booking_entry_links_bookings() -> None:
    card = messages.booking_entry("1234-abcd")
    action = card["contents"]["footer"]["contents"][-1]["action"]
    assert action["label"] == "打開約課頁"
    assert action["uri"] == "https://liff.line.me/1234-abcd/bookings"
    assert isinstance(_to_sdk(card), FlexMessage)


def test_coach_application_notice_approved() -> None:
    card = messages.coach_application_notice("approved", None, "1234-abcd")
    assert card["altText"] == "你的教練申請通過了"
    assert _texts(card["contents"]["body"]) == [
        "申請通過",
        "歡迎成為教練",
        "1",
        "設定可上課時段",
        "2",
        "邀請學員加入",
        "3",
        "幫學員排課表",
    ]
    button = card["contents"]["footer"]["contents"][-1]
    assert button["style"] == "primary"
    assert button["action"]["label"] == "開始設定"
    assert button["action"]["uri"] == "https://liff.line.me/1234-abcd/coach"


def test_coach_application_notice_rejected_with_reason() -> None:
    card = messages.coach_application_notice("rejected", "請補場館", "1234-abcd")
    lines, action = _notice_lines(card)
    assert card["altText"] == "你的教練申請沒有通過"
    assert lines == ["你的教練申請沒有通過", "原因：請補場館"]
    assert action["label"] == "修改後重送"
    assert action["uri"] == "https://liff.line.me/1234-abcd/apply"


def test_coach_application_notice_rejected_without_reason() -> None:
    lines, _ = _notice_lines(messages.coach_application_notice("rejected", None, "1234-abcd"))
    assert lines == ["你的教練申請沒有通過", "可以修改後重新送出"]


def test_coach_application_notice_is_valid_for_sdk() -> None:
    card = messages.coach_application_notice("approved", None, "1234-abcd")
    assert isinstance(_to_sdk(card), FlexMessage)


def test_booking_notice_still_links_bookings() -> None:
    _, action = _notice_lines(messages.booking_notice(_notice(), "1234-abcd"))
    assert action["uri"] == "https://liff.line.me/1234-abcd/bookings"
