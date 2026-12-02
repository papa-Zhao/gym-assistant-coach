# PR 13.5: 約課通知、教練行程「變化摘要」與約課入口 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 這個 PR 做三件事：
- 教練送出邀請、撤回或取消課程，學員取消課程，以及解除綁定或刪除帳號造成課程被取消時，用 LINE 推播通知另一方。
- 教練行程頁最上面顯示「上次查看後有 N 個變化」。
- 補上「約課」入口。

**Architecture:**
- **bot**：新增 `/internal/notify/booking`，用 Flex 小卡推播。卡片照設計稿「Flex C 精簡文字」，事件只有 `invited` 和 `cancelled` 兩種（spec §7.3）。
- **api**：
  - 新增 `NotifyBooking` 相依，寫法比照 `notifyWorkoutFinished`。
  - 各個寫入路徑在 transaction commit 之後，才帶逾時呼叫推播。推播失敗只記 log，不影響原本的請求結果。
  - repo 要回傳推播需要的資料，用 `.returning`。
- **Migration `0018`**：在 `coach_settings` 新增 `schedule_seen_at` 欄位。
  - `GET /coach/bookings` 多回傳 `changes`。
  - 新增 `POST /coach/schedule-seen`，用來標記已查看。
- **入口**：
  - bot 收到文字「約課」時，回覆一張帶 LIFF `/bookings` 按鈕的 Flex。
  - LIFF 設定頁加一列「約課」連結。
  - rich menu 這次不改，原因見「已決定」。

**Tech Stack:** Python bot（FastAPI、line-bot-sdk v3、pytest、uv）、Fastify 5、Drizzle 0.45、PGlite、React LIFF、vitest。

**Spec:** [docs/superpowers/specs/2026-11-30-coach-booking-design.md](../specs/2026-11-30-coach-booking-design.md)（§7.3 通知、§8 教練行程頁與入口、§11 第 5 項）
**設計稿：** <https://claude.ai/artifact/UiAoNNYwkwB3v2XD3w6AQr>（「Flex C 精簡文字」、「教練 B」的變化摘要卡片）
**前一份計畫：** [PR 13.4](2026-12-02-pr13-4-coach-invites.md)（[PR #41](https://github.com/papa-Zhao/gym-assistant-coach/pull/41)，尚未合併）。本分支 `pr13-5-notifications` 從 `pr13-4-coach-invites` 開出，#41 合併後要 rebase 到 `main`。

## 已決定（我的決定，執行前可推翻）

- **推播的對象和時機**（spec §7.3，只推這兩種）：

| 觸發的動作 | 事件 | 推給 | 卡片種類 |
|---|---|---|---|
| 教練送出邀請（`POST /coach/bookings`） | `invited` | 學員 | 邀請 |
| 教練撤回待接受的邀請（`DELETE /coach/bookings/:id`，原本是 `pending`） | `cancelled` | 學員 | 撤回 |
| 教練取消已確定的課（同上，原本是 `confirmed`） | `cancelled` | 學員 | 取消 |
| 學員取消已確定的課（`DELETE /my-bookings/:id`） | `cancelled` | 教練 | 取消 |
| 教練移除學員（`DELETE /coach/students/:id`），未過期的邀請被撤回 | `cancelled` | 學員 | 撤回 |
| 學員改綁別的教練（`POST /join/:code` 帶 `replace`），舊教練未過期的邀請被撤回 | `cancelled` | 舊教練 | 撤回 |
| 帳號刪除，未來的 `confirmed` 和未過期的 `pending` 被取消 | `cancelled` | 對方 | 取消或撤回，依原本的狀態 |

  - 推給誰，一律依「是誰做了這個動作」決定，不看 `cancelled_by`（13.3、13.4 的交接說明）。
  - 已經過期的 `pending` 被順便改成 `cancelled` 時，不推播。
  - 對方帳號已刪除，或找不到 LINE id 時，跳過不推。
- **推播失敗不影響請求**：
  - 一律在 transaction commit 之後才推播，每一則推播最多等 `notifyTimeoutMs`，沿用既有設定。
  - 失敗時只記錄錯誤名稱，不記內容，因為內容可能包含 LINE id，寫法比照 `session-routes.ts`。
  - 多則推播依序送出，不並行，避免一次大量呼叫 bot。
- **Flex 卡片**（照「Flex C 精簡文字」：寬度 kilo 的小卡，下方一個文字按鈕，按下開 LIFF `/bookings`）：
  - 邀請：
    - 標題：「{coachName}邀請你上課」。
    - 時間行：「12/3（四）19:00–20:00」。
    - 灰字：「{M/D HH:MM} 前回覆，逾時自動失效」。
    - 按鈕：「回覆邀請」。
  - 撤回：
    - 標題用 danger 色：「邀請已撤回」。
    - 時間行。
    - 灰字：「{coachName}撤回了這個邀請」。如果是學員改綁造成的撤回（推給舊教練），灰字改成「{studentName}已改加入其他教練」。
    - 按鈕：「看我的課表」。
  - 取消：
    - 標題用 danger 色：「課程已取消」。
    - 時間行。
    - 灰字：「由{對方名字}取消」。如果是帳號刪除造成的取消，灰字改成「{對方名字}已刪除帳號」。
    - 按鈕：「看我的課表」。
  - 名字前後不加空格。時間一律換算成台北時間。
  - 教練收到的卡片也開 `/bookings`，13.3 已經做了教練會自動看到教練頁。
- **bot 的 payload**：

  ```json
  { "lineUserId", "event": "invited"|"cancelled", "kind": "invite"|"withdrawn"|"cancelled",
    "reason": "action"|"switched"|"deleted", "coachName", "studentName", "otherName",
    "startsAt", "endsAt", "expiresAt": string|null }
  ```

  - `otherName` 是「做這個動作的人」的名字。
  - 所有欄位都用 pydantic 驗證，不合格回 400。
  - 驗證身分的方式和 `workout-finished` 相同。
- **變化摘要**：
  - **Migration `0018_schedule_seen_at`**：`coach_settings` 新增 `schedule_seen_at timestamptz` 欄位，可以是 null。
  - **`GET /coach/bookings` 多回傳 `changes`**：
    - 範圍是 `schedule_seen_at` 之後的變化，依時間由新到舊，最多 20 筆。
    - `schedule_seen_at` 是 null 時，`changes` 一律回空陣列，第一次打開不顯示任何變化。
  - **哪些算變化**（只看這位教練自己的課）：

    | 類型 | 條件 | 時間點 |
    |---|---|---|
    | `booked` | `created_by = 'student'`，而且建立時間晚於上次查看 | `created_at` |
    | `accepted` | 狀態是 `confirmed`、`created_by = 'coach'`，而且學員回覆的時間晚於上次查看 | `responded_at` |
    | `declined` | 學員婉拒的時間晚於上次查看 | `responded_at` |
    | `expired` | 邀請在上次查看之後才過期：狀態已經是 `expired`，或還是 `pending` 但已經過期。過期時間晚於上次查看、早於或等於現在 | `expires_at` |
    | `student_cancelled` | 學員取消的時間晚於上次查看 | `cancelled_at` |

    其中 `expired` 這樣算，是因為過期只在讀取時推算、不會寫回資料庫（13.4 的交接說明）。
  - **`POST /coach/schedule-seen`**：把 `schedule_seen_at` 設成 now，回 204。LIFF 在行程頁載入成功後呼叫一次。
- **約課入口**：
  - **rich menu 這次不改。** 目前 2×3 的六格都已經用掉，選單是圖片加上對應的點擊區域。要加入口得重做選單圖片，這需要美術稿，所以留給你決定之後再做。
  - 替代做法一：bot 收到文字「約課」時，回覆一張 Flex 卡片，內容是「打開約課頁」按鈕，連到 LIFF `/bookings`。
  - 替代做法二：LIFF 設定頁加一列「約課」連結，同樣連到 `/bookings`。

## Global Constraints

- 推播只有 `invited`、`cancelled` 兩種事件，不推「學員自己預約」、「接受」、「婉拒」、「失效」（spec §7.3）。
- 推播一律在 transaction commit 之後才送。失敗、逾時或找不到 LINE id，都不能改變 API 的回應和狀態碼。log 只記錯誤名稱和事件種類，不記 LINE id、名字或時間。
- 推給誰依「是誰做了這個動作」決定，不看 `cancelled_by`。已經過期的 `pending` 被順便取消時不推播。
- 時區一律 `Asia/Taipei`（`+08:00`）。文案中名字前後不加空格。
- 錯誤代碼只能用 `ApiError` 現有的代碼。
- `/coach/*` 只給教練使用；`schedule_seen_at` 只能改自己的。
- 新的控制項外框用 `--color-border-strong`。按鈕在 `:hover`、`:active` 時維持原本的顏色。
- 每個 task 提交前，Node 改過的檔案要跑 `npx prettier --check --ignore-unknown`，Python 要跑 `uv run ruff check . && uv run ruff format --check .`。vitest 一次只跑一個 process。

## Review Focus

1. **推播失敗不影響請求**：bot 回 500、逾時、找不到 LINE id 時，原本的 API 仍然回成功，資料庫已經 commit。測試放在 Task 2。
2. **推播對象正確**：每一列觸發動作，各自推給正確的人，而且只推一次。已經過期的 `pending` 被順便取消時，不會推播。學員改綁時，推給的是舊教練，不是學員。測試放在 Task 2 和 Task 3。
3. **transaction 失敗不推播**：寫入失敗（例如 `slot_taken`）時，不能送出推播。測試放在 Task 2。
4. **變化摘要的時間界線**：剛好等於 `schedule_seen_at` 的事件不算新變化。邀請在上次查看之後過期、但資料庫還是 `pending` 時，要列為 `expired`。`schedule_seen_at` 是 null 時沒有任何變化。測試放在 Task 4。
5. **Flex 卡片**：名字前後沒有空格，時間是台北時間，結束時間比開始時間晚 1 小時，按鈕的 URI 是 `https://liff.line.me/{liffId}/bookings`。payload 欄位缺漏時，bot 回 400。測試放在 Task 1。

---

### Task 1: bot 推播 endpoint、Flex 卡片與「約課」關鍵字

**Files:**
- Modify: `apps/bot/app/messages.py`（新增 `booking_notice(payload, liff_id)` 和 `booking_entry(liff_id)`）
- Modify: `apps/bot/app/internal.py`（新增 `BookingNotice` pydantic model 和 `POST /internal/notify/booking`）
- Modify: `apps/bot/app/commands.py` 或 `handlers.py`（收到文字「約課」時，回覆 `booking_entry`；依現有指令的寫法放在對應的位置）
- Test: `apps/bot/tests/test_messages.py`、`test_internal.py`、`test_commands.py`（或 `test_webhook.py`）

**Interfaces:**
- `POST /internal/notify/booking`：body 就是「已決定」裡的 payload。
  - 驗證身分沿用 `_is_api_caller`，失敗回 401。
  - 驗證不過回 400。
  - 推播失敗回 502，成功回 204。
- `booking_notice` 依 `event`、`kind`、`reason` 產生「已決定」表格裡的文案。台北時間用 Python 的 `zoneinfo("Asia/Taipei")` 轉換。日期格式是「12/3（四）」，週幾用一個中文字。

- [ ] **Step 1: 寫失敗的測試**

```python
def test_invite_notice_copy_and_uri(): ...          # 標題「王教練邀請你上課」、「12/3（四）19:00–20:00」、「12/2 19:30 前回覆，逾時自動失效」、按鈕 uri …/bookings
def test_withdrawn_notice_switched_reason(): ...    # 「邀請已撤回」、「林小美已改加入其他教練」
def test_cancelled_notice_deleted_reason(): ...     # 「課程已取消」、「王教練已刪除帳號」
def test_notice_times_are_taipei(): ...             # startsAt 2026-12-03T11:00:00Z → 19:00
def test_notify_booking_endpoint_401_400_204_502(): ...
def test_keyword_yueke_replies_entry_flex(): ...    # 文字「約課」→ booking_entry
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `cd apps/bot && uv run pytest -q`
Expected: FAIL

- [ ] **Step 3: 實作**

Flex 卡片的結構參考 `workout_done` 和設計稿：kilo 大小的 bubble，body 有三行文字，footer 是一個 link 樣式的按鈕。

- [ ] **Step 4: 跑全部檢查**

Run: `cd apps/bot && uv run ruff check . && uv run ruff format --check . && uv run pytest -q`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/bot
git commit -m "feat(bot): booking notification flex and 約課 keyword"
```

---

### Task 2: api 推播接線（排課、撤回、取消）

**Files:**
- Modify: `apps/api/src/deps.ts`（新增 `notifyBooking: NotifyBooking`）、`apps/api/src/notify/bot.ts`（新增 `createBookingNotifier`，或擴充既有的 notifier）、`apps/api/src/server.ts`（接上）
- Create: `apps/api/src/bookings/notify.ts`（`sendBookingNotices(deps, notices, log)`：依序送出、逾時、記錄錯誤，並負責查 LINE id）
- Modify: `apps/api/src/bookings/coach-repo.ts`、`repo.ts`（`cancelByCoach` 和 `cancelStudentBooking` 改用 `.returning` 回傳推播需要的資料；`createCoachInvite` 回傳的資料要足以組出推播）
- Modify: `apps/api/src/bookings/coach-routes.ts`、`routes.ts`
- Modify: 所有建立 `AppDeps` 的測試檔，加上 `notifyBooking` 的預設 stub
- Test: `apps/api/test/booking-notify.test.ts`（新檔）

**Interfaces:**

```ts
// deps.ts
export interface BookingNoticePayload {
  event: "invited" | "cancelled"; kind: "invite" | "withdrawn" | "cancelled";
  reason: "action" | "switched" | "deleted";
  coachName: string; studentName: string; otherName: string;
  startsAt: string; endsAt: string; expiresAt: string | null;
}
export type NotifyBooking = (lineUserId: string, notice: BookingNoticePayload) => Promise<void>;
// bookings/notify.ts
export interface PendingNotice { recipientUserId: string | null; notice: BookingNoticePayload }
export function sendBookingNotices(deps: Pick<AppDeps, "db" | "notifyBooking" | "notifyTimeoutMs">, notices: PendingNotice[], log: FastifyBaseLogger): Promise<void>;
```

- `cancelByCoach` 的回傳改成 `{ result: "cancelled"; prior: "pending" | "confirmed"; booking: { studentUserId, coachName, studentName, startsAt, endsAt } } | { result: "not_found" }`。路由層依 `prior` 決定 `kind`：`pending` 是 `withdrawn`，`confirmed` 是 `cancelled`。
- `cancelStudentBooking` 的回傳也比照這個形狀擴充，推給教練。
- 不可以在 transaction 裡呼叫推播。

- [ ] **Step 1: 寫失敗的測試**

`booking-notify.test.ts` 用 `buildApp`，把 `notifyBooking` 換成會記錄呼叫的假函式。

```ts
it("POST /coach/bookings pushes invited to the student once with expiresAt", …);
it("DELETE pending → withdrawn to the student; DELETE confirmed → cancelled to the student", …);
it("student DELETE /my-bookings → cancelled to the coach", …);
it("slot_taken / 404 paths push nothing", …);                                              // Review Focus 3
it("notifier throwing, timing out, or missing LINE id still returns the normal status", …); // Review Focus 1
it("log lines carry no LINE id or names", …);
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npm test -w @gac/api -- booking-notify`
Expected: FAIL

- [ ] **Step 3: 實作**

先改 deps 和 notifier，再改 repo 的回傳，最後在路由的 commit 之後呼叫 `sendBookingNotices`。13.3、13.4 已有的測試要維持通過。

- [ ] **Step 4: 跑全部檢查**

Run: `npm test -w @gac/api && npm run typecheck && npx eslint apps packages && npx prettier --check --ignore-unknown $(git diff --name-only origin/main...HEAD)`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/api
git commit -m "feat(api): push booking notices after invites and cancellations"
```

---

### Task 3: api 推播接線（解除綁定、改綁、帳號刪除）

**Files:**
- Modify: `apps/api/src/coach/repo.ts`
  - `unlinkInTx` 回傳被撤回、而且**還沒過期**的邀請清單。已經過期的照樣改成 `cancelled`，但不放進清單。
  - `unlinkStudent` 和 `joinCoach` 把這份清單往上傳。
- Modify: `apps/api/src/users/repo.ts`（`requestAccountDeletion` 回傳被取消的課，要包含原本的狀態和對方的 id）
- Modify: `apps/api/src/coach/routes.ts`（`DELETE /coach/students/:id` 和 `POST /join/:code`）、`apps/api/src/auth/routes.ts`（`DELETE /me`）
- Test: `apps/api/test/booking-notify.test.ts`（擴充）

**Interfaces:**
- 推播對象：
  - 教練移除學員：推給學員，`withdrawn`，`reason = "action"`。
  - 學員改綁：推給舊教練，`withdrawn`，`reason = "switched"`。
  - 帳號刪除：推給另一方，`reason = "deleted"`；原本是 `pending` 的用 `withdrawn`，原本是 `confirmed` 的用 `cancelled`。
- 回傳形狀用 `{ studentUserId, coachUserId, coachName, studentName, startsAt, endsAt, prior }[]`。

- [ ] **Step 1: 寫失敗的測試**

```ts
it("coach removing a student pushes withdrawn for each live pending only (stale pending not pushed)", …); // Review Focus 2
it("student switching coaches pushes withdrawn to the OLD coach with reason switched", …);              // Review Focus 2
it("account deletion pushes to the other side: confirmed → cancelled, pending → withdrawn, reason deleted", …);
it("repeat deletion (idempotent) pushes nothing the second time", …);
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npm test -w @gac/api -- booking-notify`
Expected: FAIL

- [ ] **Step 3: 實作**

- [ ] **Step 4: 跑全部檢查**

指令同 Task 2。

- [ ] **Step 5: Commit**

```bash
git add apps/api
git commit -m "feat(api): push notices for unlink, coach switch and account deletion"
```

---

### Task 4: 教練行程「變化摘要」API

**Files:**
- Modify: `apps/api/src/db/schema.ts`（`coachSettings.scheduleSeenAt`）
- Create: `db/migrations/0018_schedule_seen_at.sql`，以及 `meta/0018_snapshot.json`、`meta/_journal.json` 的更新（由 `db:generate` 產生，tag 改成 `0018_schedule_seen_at`）
- Modify: `packages/shared/src/bookings.ts`（新增 `ScheduleChange` 型別，`CoachBookingsResponse` 加上 `changes`）
- Modify: `apps/api/src/bookings/coach-repo.ts`（新增 `listScheduleChanges`、`markScheduleSeen`）、`coach-routes.ts`
- Test: `apps/api/test/coach-bookings-repo.test.ts`、`coach-bookings-routes.test.ts`

**Interfaces:**

```ts
export interface ScheduleChange {
  kind: "booked" | "accepted" | "declined" | "expired" | "student_cancelled";
  studentName: string; startsAt: string; at: string; // ISO
}
export interface CoachBookingsResponse { upcoming: CoachBooking[]; history: CoachBooking[]; changes: ScheduleChange[] }
// coach-repo.ts
export function listScheduleChanges(db: Db, coachUserId: string, now: Date): Promise<ScheduleChange[]>;
export function markScheduleSeen(db: Db, coachUserId: string, now: Date): Promise<void>; // upsert coach_settings
```

- 只有 `coach_settings` 這一筆的 `schedule_seen_at` 有值時，才計算變化。
- 每種變化的條件，照「已決定」的表格，一律用「嚴格大於 `schedule_seen_at`」比較。
- `expired` 的條件是 `expires_at > seen 且 expires_at <= now`，而且狀態是 `expired`，或是還在 `pending`。
- 結果依 `at` 由新到舊，最多 20 筆。

- [ ] **Step 1: 寫失敗的測試**

```ts
it("no schedule_seen_at → changes is []", …);                                           // Review Focus 4
it("lists booked/accepted/declined/student_cancelled after seen, newest first, max 20", …);
it("an event exactly at schedule_seen_at is not a change", …);                          // Review Focus 4
it("a pending that lapsed after seen (still status pending in DB) is listed as expired", …); // Review Focus 4
it("only the coach's own bookings", …);
it("POST /coach/schedule-seen sets seen_at; non-coach 403; GET /coach/bookings includes changes", …);
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npm test -w @gac/api -- coach-bookings`
Expected: FAIL

- [ ] **Step 3: 實作**

產生 migration 的指令：`DATABASE_URL=postgres://x:y@localhost/z npm run db:generate -w @gac/api`。產生後檢查 SQL，不能有刪除 0016 那兩條 EXCLUDE constraint 的語句。最後再跑一次 `db:generate`，要顯示「No schema changes」，而且不能產生新檔案。

- [ ] **Step 4: 跑全部檢查**

指令同 Task 2，再加上 `npm test -w @gac/shared`。

- [ ] **Step 5: Commit**

```bash
git add apps/api packages/shared db/migrations
git commit -m "feat(api): schedule changes since last view"
```

---

### Task 5: LIFF 變化摘要與設定頁的約課入口

**Files:**
- Modify: `apps/liff/src/coachApi.ts`（新增 `markScheduleSeen()`）
- Modify: `apps/liff/src/pages/coach/CoachSchedule.tsx`（加上變化摘要卡片，載入成功後呼叫 `markScheduleSeen`）
- Modify: `apps/liff/src/pages/Settings.tsx`（加一列「約課」）
- Modify: `apps/liff/src/theme.ts`
- Test: `apps/liff/src/pages/coach/CoachSchedule.test.tsx`、`apps/liff/src/pages/Settings.test.tsx`

畫面照設計稿「教練 B」：

- **變化摘要卡片**：只在 `changes` 不是空的時候顯示，位置在行程清單最上方，教練送出邀請後的成功訊息下面。
  - 卡片是 `--color-primary-soft` 底，不加邊框。
  - 標題：「上次查看後有 N 個變化」，13px 粗體，用 `--color-primary-strong`。
  - 每一行的格式是「**{studentName}** 自己預約了 12/3（四）18:00」：學員名字粗體，名字和後面的動詞之間有空格（設計稿就是這樣）。各種變化的動詞：
    - `booked` → 「自己預約了」
    - `accepted` → 「接受了」
    - `declined` → 「婉拒了」
    - `expired` → 「沒有回覆，邀請已失效：」
    - `student_cancelled` → 「取消了」
- **標記已查看**：第一次載入成功後呼叫 `markScheduleSeen()`。失敗時不顯示任何訊息，只把錯誤交給 `onFatal`，而且只限登入過期的情況。之後重新載入時，不再重複呼叫。
- **設定頁**：在現有清單中加一列「約課」，`a href` 指向 `/bookings`，寫法和設定頁其他列一致（看現有的結構）。

- [ ] **Step 1: 寫失敗的測試**

```ts
it("shows 上次查看後有 2 個變化 with lines for booked and declined", …);
it("hides the summary when changes is empty", …);
it("calls markScheduleSeen once after the first successful load, not on reload", …);
it("Settings has a 約課 link to /bookings", …);
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npm test -w @gac/liff`
Expected: FAIL

- [ ] **Step 3: 實作**

另外在 `apps/liff/preview/mock.ts` 補上 `changes` 和 `schedule-seen` 的假資料。這個檔案沒有進版控，不要 commit。

- [ ] **Step 4: 跑全部檢查**

Run: `npm test -w @gac/liff && npm run typecheck && npx eslint apps packages && npm run build -w @gac/liff && npx prettier --check --ignore-unknown $(git diff --name-only origin/main...HEAD)`
Expected: PASS

- [ ] **Step 5: 瀏覽器預覽（由 controller 執行）**

檢查以下幾點：
- 375px 寬時沒有水平捲動。
- 淺色和深色模式都看得清楚。
- 摘要卡片和成功訊息的上下順序正確。

- [ ] **Step 6: Commit**

```bash
git add apps/liff
git commit -m "feat(liff): schedule changes summary and 約課 entry in settings"
```

---

### Task 6: 交接文件

- [ ] **Step 1: 更新這份計畫的「狀態 / 交接備註 / 下一個 PR 需要知道的事」，commit**

## 部署

1. 先在 Neon branch 試跑 migration `0018`，再上正式資料庫。
2. 部署順序：先部署 **bot**，新增的 endpoint 要先存在；再部署 api 和 LIFF。如果 api 先上線，推播會失敗，但因為推播失敗不影響請求，只會記 log。
3. LINE 免費方案每月 200 則推播，和訓練完成通知共用。用完後推播會失敗，但只記 log。

## 狀態

- 已合併：[PR #42](https://github.com/papa-Zhao/gym-assistant-coach/pull/42)，merge commit `d7e871b`（2026-12-01，GitHub 時間 UTC）。以下是合併前的紀錄。

- 已實作（2026-12-02），Task 1–5 全部完成並通過逐任務審查。分支 `pr13-5-notifications`，從 `pr13-4-coach-invites` 開出；#41 合併後需要 rebase 到 `main`。
- 整個分支經過最終審查（opus），一輪修正後再審查通過。
- 測試：bot 244、api 664、shared 103、liff 365 全數通過；typecheck、eslint、prettier、LIFF build 皆乾淨。
- 瀏覽器預覽（375px、淺色與深色）已確認變化摘要卡片與設定頁「約課」列。

## 交接備註

- **bot**：`POST /internal/notify/booking` 的 pydantic `BookingNotice` 要求每個欄位都存在（`expiresAt` 可以是 null，但 key 必須在），時間必須帶時區。「約課」關鍵字放在同意條款檢查之後，不會觸發長時間的 loading 動畫。
- **api 推播**：一律在 transaction 提交後送出，透過 `bookings/notify.ts` 的 `sendBookingNotices`；失敗、逾時、找不到收件人都只記錯誤名稱，不影響回應狀態。推播會在回應前 await（和訓練完成通知一致），bot 很慢時回應最多延遲 `notifyTimeoutMs`。這是刻意的決定：Cloud Run 在回應後會降低 CPU，fire-and-forget 可能讓推播遺失。
- 同一個請求要送多則推播時（例如教練刪除帳號），整批有 `2 × notifyTimeoutMs` 的總時限；逾時或任一則逾時後，剩下的不送，只記一行被略過的數量。被略過的推播不會重試。
- `deadline` 逾時工具移到 `apps/api/src/notify/deadline.ts`，訓練完成通知和約課推播共用。
- `cancelByCoach` 改成在 transaction 裡用 `FOR UPDATE` 讀出原本狀態，再決定推 `withdrawn` 還是 `cancelled`。
- `joinCoach` 回傳 `{ result, withdrawn }`；`unlinkStudent` 回傳 `CancelledBooking[] | null`（null 代表沒有綁定，路由回 404）。過期但還沒被掃掉的 pending 照樣改成 cancelled，但不推播。
- **變化摘要**：`listScheduleChanges` 用參數化的 raw SQL `UNION ALL`，全部條件「嚴格大於 `schedule_seen_at`」，`expired` 用 `expires_at` 當時間，依 `at desc, starts_at desc, kind` 排序，最多 20 筆（`SCHEDULE_CHANGES_LIMIT`，達上限時標題顯示「20+」）。
- `GET /coach/bookings` 回傳 `seenUpTo`（計算變化時用的時間）；`POST /coach/schedule-seen` 可帶 `{ seenUpTo }`，設成 `greatest(原值, min(seenUpTo, now))`，所以載入和標記之間發生的變化不會漏掉。body 是手動驗證的，因為舊版 LIFF 不送 body；不帶 body 時用 `now`。
- `markScheduleSeen` 只更新、不新增。沒有 `coach_settings` 的教練永遠不會有變化摘要；教練產生邀請碼時就會建立這一筆，所以實際上不影響有學員的教練。
- **LIFF**：`CoachSchedule` 只保留第一次載入的 `changes`，之後重新載入（取消、排課後）不會讓卡片消失；`markScheduleSeen` 只呼叫一次。名字和動詞之間不加空格（遵守「名字前後不加空格」的全域規則，優先於設計稿）。時間標籤用 `.change-time` 保持不換行。
- 設定頁「約課」列暫時用 `timer` 圖示，因為 `Icon.tsx` 還沒有日曆圖示。

## 下一個 PR 需要知道的事

- rich menu 的「約課」格子需要新的選單圖片，等美術稿確定後另外開 PR，並更新 `richmenu.py` 和 workflow 用的圖片。
- 13.4 延後處理的問題：「教練撤回前學員剛好接受」的時間差仍然存在。13.5 之後，這種情況會推播「課程已取消」，內容至少是正確的。
- 逐任務審查留下的小問題（未修）：
  - `findLineUserId` 不檢查帳號狀態，已刪除帳號的 `line_user_id` 是 `deleted:<id>`；目前刪除帳號會先取消對方的課，所以走不到。
  - 尚未有測試：pending 的 `expires_at` 為 null、`needs_replace` / `already_linked` / 解除綁定 404 不推播、`accepted` 排除學員自己預約、`student_cancelled` 排除教練取消、卡片和成功訊息的上下順序。
  - `cancelByCoach` 先 SELECT 再 UPDATE，可以合成一個查詢。
  - 批次推播用錯誤訊息字串 `"timeout"` 判斷逾時，改成專用的錯誤類別會更穩；逾時時會記兩行 log（單則失敗 + 略過數量）。
  - 設定頁需要日曆圖示時再換掉 `timer`。
