# 加好友時詢問身分 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 同意條款後的卡片提供「學生」和「教練」兩個入口，教練一步到申請頁。

**Architecture:** 只改 bot 的 `consent_done` 訊息卡，兩顆 URI 按鈕分別開 LIFF `/profile` 和 `/apply`。不新增 postback、API 或資料庫欄位。

**Tech Stack:** Python 3.12、line-bot-sdk v3（uv、pytest、ruff）。

**Spec:** `docs/superpowers/specs/2026-12-01-follow-role-choice-design.md`

**Branch:** `pr18-follow-role-choice`，從 `origin/main` 開，用獨立 worktree。目前 `pr17-liff-consent` 上有未 commit 的改動，不要帶過來。spec 和這份計畫尚未 commit，建好 worktree 後複製進去，在第一個 commit 一起提交。

## Global Constraints

- 內文與 `altText` 相同：`謝謝！最後一步：你是哪一種身分？`
- 第一顆：`我是學生，開始設定` → `https://liff.line.me/{liffId}/profile`，`style: primary`，`color: PRIMARY`。
- 第二顆：`我是教練，申請成為教練` → `https://liff.line.me/{liffId}/apply`，`style: secondary`。
- 兩顆都是 URI action，不儲存身分選擇。
- 不改教練審核流程、歡迎卡、`welcome_back`、rich menu、LIFF。

## Review Focus

1. 已是教練的人（條款改版後重新同意）點教練按鈕：`/apply` 顯示「你已經是教練」。這是 LIFF 現有行為，部署後手動確認。
2. 窄螢幕上「我是教練，申請成為教練」被截斷：LINE button 不換行，部署後用手機確認。
3. 卡片被 LINE SDK 拒收：`test_webhook.py` 現有的 `_to_sdk` 測試已涵蓋 `consent_done`。

---

### Task 1: `consent_done` 改成兩顆身分按鈕

**Files:**
- Modify: `apps/bot/app/messages.py`（`consent_done`）
- Test: `apps/bot/tests/test_messages.py`（取代 `test_consent_done_links_profile_path`）

**Interfaces:**
- Produces: `consent_done(liff_id: str) -> Message`，簽名不變，`footer.contents` 從 1 顆按鈕變 2 顆。

- [ ] **Step 1: 寫失敗的測試**

```python
def test_consent_done_offers_student_and_coach() -> None:
    card = messages.consent_done("1234-abcd")
    text = "謝謝！最後一步：你是哪一種身分？"
    assert card["altText"] == text
    assert card["contents"]["body"]["contents"][0]["text"] == text
    buttons = card["contents"]["footer"]["contents"]
    assert [(b["style"], b["action"]) for b in buttons] == [
        (
            "primary",
            {"type": "uri", "label": "我是學生，開始設定",
             "uri": "https://liff.line.me/1234-abcd/profile"},
        ),
        (
            "secondary",
            {"type": "uri", "label": "我是教練，申請成為教練",
             "uri": "https://liff.line.me/1234-abcd/apply"},
        ),
    ]
```

- [ ] **Step 2: 確認測試失敗**

Run: `cd apps/bot && uv run pytest tests/test_messages.py -k consent_done -v`
Expected: FAIL（`altText` 不符）

- [ ] **Step 3: 修改 `consent_done`**

依 Global Constraints 改內文和 footer。footer box 加 `"spacing": "sm"`。

- [ ] **Step 4: 跑全部 bot 測試和 lint**

Run: `cd apps/bot && uv run pytest && uv run ruff check . && uv run ruff format --check .`
Expected: 全部通過

- [ ] **Step 5: 更新本文件的「狀態 / 交接備註 / 下一個 PR 需要知道的事」，spec 狀態改為「已核准」**

- [ ] **Step 6: Commit**

```bash
git add apps/bot/app/messages.py apps/bot/tests/test_messages.py docs/superpowers
git commit -m "feat(bot): ask student or coach after consent"
```

## 部署

只需部署 bot。部署後用一個尚未同意的帳號加好友，確認兩顆按鈕的文字完整、開到正確頁面。

## 狀態

- 已合併：[PR #47](https://github.com/papa-Zhao/gym-assistant-coach/pull/47)，merge commit `3035661`（2026-12-01，GitHub 時間 UTC）。以下是合併前的紀錄。

已實作（2026-12-01），分支 `pr18-follow-role-choice`。尚未 push、尚未部署。

測試：bot 250 通過；ruff check、ruff format 皆乾淨。

## 交接備註

- `test_webhook.py` 的同意 postback 測試也檢查舊文案，一併改了（計畫原本只列 `test_messages.py`）。

## 下一個 PR 需要知道的事

- `pr17-liff-consent` 的 LIFF 同意頁不會送出這張卡，從 LIFF 同意的人不會被詢問身分（spec 的非目標）。
