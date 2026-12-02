# PR 13.3: 學員預約（預約、取消、/bookings 畫面）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 學員能在 LIFF 看到自己教練的空檔，點一下就預約成功；也能取消上課前 24 小時以上的課，並看到自己的課表與過去的紀錄。

**Architecture:**
- api 新增 `bookings/` 模組，包含 repo 和路由。
  - `/my-bookings` 給學員用：列表、預約、取消。
  - 預約前會在伺服器端重算一次空檔，最後由 13.1 的 exclusion constraint 擋住同時搶同一格的情況。
- 13.2 的 `/my-coach/availability` 要多扣掉學員自己已經佔用的時段。
- 帳號刪除時，取消該帳號未來的 `confirmed` 課。
- 資料匯出加入預約紀錄。
- LIFF 新增 `/bookings` 頁，照設計稿「學員 B」：分成「我的課」和「找空檔」兩個分頁。教練打開 `/bookings` 時，直接顯示教練頁。

**Tech Stack:** Fastify 5、Drizzle 0.45、PGlite（測試）、React LIFF、vitest。

**Spec:** [docs/superpowers/specs/2026-11-30-coach-booking-design.md](../specs/2026-11-30-coach-booking-design.md)（§7.2 狀態轉換的「學員預約」與「學員取消」、§8 學員 `/bookings`、§9 帳號刪除與匯出、§11 第 3 項）
**設計稿：** <https://claude.ai/artifact/UiAoNNYwkwB3v2XD3w6AQr>（「學員 B 依日清單」）
**前一份計畫：** [PR 13.2](2026-12-01-pr13-2-availability.md)（[PR #39](https://github.com/papa-Zhao/gym-assistant-coach/pull/39)，已合併）。本分支 `pr13-3-student-booking` 從 `main`（`9b86a9c`）開出。

## 已決定（我的決定，執行前可推翻）

- **路徑**：學員的預約 API 放在 `/my-bookings`，和 13.2 的 `/my-coach/availability` 一樣，用 `/my-*` 表示學員自己的資料。
- **預約只送開始時間**：`POST /my-bookings { startsAt }`。伺服器會重新檢查以下幾點：
  - 學員目前有綁定教練。
  - 教練開啟了自行預約。
  - `startsAt` 落在 `computeSlots(now)` 算出的空檔裡。
  - 空檔已經扣掉教練被佔用的時段，以及學員自己被佔用的時段。

  任何一項不符合就回 `409 slot_taken`。寫入時撞到任一條 exclusion constraint（Postgres 錯誤碼 `23P01`），也回 `409 slot_taken`。
- **新增兩個 `ApiError` 代碼**：
  - `slot_taken`：時段已被約走，或已經不是空檔。
  - `too_late`：上課前 24 小時內不能取消。
- **沒綁教練，或教練關閉自行預約**：回 `403 not_allowed`。
- **取消**：
  - 學員只能取消自己 `confirmed`、而且開始時間在 24 小時以後的課。
  - 剛好 24 小時也可以取消，條件是 `start - now >= 24h`。
  - 24 小時內回 `409 too_late`。
  - 課不存在、不是自己的、或狀態不是 `confirmed`，都回 `404 not_found`。
  - 取消後 `cancelled_by = 'student'`。
  - 24 小時是程式常數 `STUDENT_CANCEL_CUTOFF_HOURS = 24`，放在 shared，不做成設定。
- **列表**：`GET /my-bookings` 回傳兩組，不分頁。
  - `upcoming`：開始時間在未來，而且仍佔用時段的課（`confirmed`，或未過期的 `pending`）。
  - `history`：其他所有課，依開始時間由新到舊，最多 20 筆。
- **待接受的邀請**（`pending`）會出現在 `upcoming` 裡，但 13.3 的畫面只顯示 `confirmed`。接受或婉拒的按鈕由 13.4 加上。
- **學員換過教練**：舊教練的 `confirmed` 課仍會列出，也照常可以取消。這是 spec §6 的「已成立的課保留」。
- **帳號刪除**：同一個 transaction 裡，把該使用者為參與者、開始時間在未來的 `confirmed` 課改成 `cancelled`。
  - 刪除的人是學員時，`cancelled_by = 'student'`；是教練時，`cancelled_by = 'coach'`。
  - 已經開始或過去的課不動。
  - 通知對方由 13.5 處理。
- **資料匯出**：`DataExport.bookings` 列出使用者身為教練或學員的所有預約，`otherName` 取名稱快照。
- **教練打開 `/bookings`**：畫面直接改顯示 `CoachHome`，不做網址跳轉。這是 spec §8「LIFF 依 role 判斷」。
- **這次不做**：
  - rich menu 的「約課」按鈕，屬於 13.5。
  - 推播通知，屬於 13.5。
  - 教練行程頁，屬於 13.4。

## Global Constraints

- 時區一律 `Asia/Taipei`（`+08:00`）。每堂課 60 分鐘，`during = [startsAt, startsAt + 60 分鐘)`。
- 會佔用時段的課：`confirmed` 的課，以及 `expires_at > now` 的 `pending` 課。共用 13.2 `availability-repo.ts` 的 `holdsSlot` 判斷，不要重寫一份。
- 學員可預約的範圍：今天（台北時間）起 14 天內，而且開始時間不能早於「現在 + 2 小時」。直接沿用 13.2 的 `computeSlots`，不另寫一套。
- 寫入 `bookings` 時一定要填 `coach_name`、`student_name` 快照，取自 `users.display_name`，沒有值時用「LINE 使用者」。學員自己預約的課 `created_by = 'student'`、`status = 'confirmed'`、`expires_at = null`。
- 學員只能看到、取消自己的預約。所有查詢都以 session 使用者的 id 篩選，API 沒有任何可以帶 `studentUserId` 或 `coachUserId` 的參數。
- 錯誤代碼只能用 `ApiError` 已有的代碼，加上這次新增的 `slot_taken`、`too_late`。
- 新的控制項外框用 `--color-border-strong`，卡片和分隔線用 `--color-border`。
- 這個 PR 不新增 migration。
- 每個 task 提交前都要跑 `npx prettier --check --ignore-unknown` 檢查改過的檔案，因為 CI 會跑 `prettier --check .`。

## Review Focus

1. **兩個人同時搶同一格**：兩個 `POST /my-bookings` 的 `startsAt` 相同時，只有一筆成功，另一筆回 `409 slot_taken`，不能回 500。PGlite 是單一連線，兩個請求會依序執行，第二筆會在伺服器重算空檔時被擋下。另外用測試直接插入衝突的資料，模擬撞到 exclusion constraint 的情況，確認也會轉成 `slot_taken`。測試放在 Task 1、Task 2。
2. **學員自己在舊教練那邊有課**：那個時段不能出現在 `/my-coach/availability`；如果直接 POST 那個時段，要回 `409 slot_taken`。測試放在 Task 2。
3. **取消的 24 小時邊界**：開始時間剛好在 24 小時後可以取消；23 小時 59 分後的回 `409 too_late`；已經取消過的回 `404`。測試放在 Task 1。
4. **偽造 `startsAt`**：不是整點或半點、不在 14 天內、少於 2 小時後、不是合法的 ISO 字串，都要被擋下：格式錯回 400，格式對但不在空檔內回 409。不能寫入資料庫。測試放在 Task 2。
5. **教練帳號打開 `/bookings`**：要看到教練頁，不能看到學員的「請向教練索取邀請連結」。測試放在 Task 4。

---

### Task 1: 預約 repo 與共用型別

**Files:**
- Create: `packages/shared/src/bookings.ts`（並在 `packages/shared/src/index.ts` export）
- Modify: `packages/shared/src/auth.ts`（`ApiError` 加 `"slot_taken" | "too_late"`）
- Create: `apps/api/src/bookings/repo.ts`
- Modify: `apps/api/src/coach/availability-repo.ts`（export 既有的 `holdsSlot`，並新增 `getStudentHolding`）
- Test: `apps/api/test/bookings-repo.test.ts`

**Interfaces:**
- Produces（`@gac/shared`）：

```ts
export const STUDENT_CANCEL_CUTOFF_HOURS = 24;
export type BookingStatus = "pending" | "confirmed" | "declined" | "expired" | "cancelled";
export interface StudentBooking {
  id: string; coachName: string; startsAt: string; endsAt: string; // UTC ISO
  status: BookingStatus; createdBy: "student" | "coach"; cancelledBy: "student" | "coach" | null;
  expiresAt: string | null;
}
export interface MyBookingsResponse { upcoming: StudentBooking[]; history: StudentBooking[] }
export function canStudentCancel(b: Pick<StudentBooking, "status" | "startsAt">, now: Date): boolean; // confirmed 且 start - now >= 24h
```

- Produces（`apps/api/src/bookings/repo.ts`，`Db` 型別來自 `../users/repo`）：

```ts
export type CreateResult = { ok: true; booking: StudentBooking } | { ok: false; reason: "no_coach" | "self_booking_off" | "slot_taken" };
export function createStudentBooking(db: Db, studentUserId: string, startsAt: string, now: Date): Promise<CreateResult>;
export function listStudentBookings(db: Db, studentUserId: string, now: Date): Promise<MyBookingsResponse>;
export type CancelResult = "cancelled" | "not_found" | "too_late";
export function cancelStudentBooking(db: Db, studentUserId: string, bookingId: string, now: Date): Promise<CancelResult>;
// 給測試用的內部 helper（也被 createStudentBooking 使用）：寫入一筆 confirmed，23P01 → "slot_taken"
export function insertStudentBooking(db: Db, values: { coachUserId: string; studentUserId: string; coachName: string; studentName: string; startsAt: string }, now: Date): Promise<StudentBooking | "slot_taken">;
```

- Produces（`availability-repo.ts`）：`getStudentHolding(db, studentUserId, fromIso, toIso, now): Promise<BusyRange[]>`，篩選學員自己 `holdsSlot` 的課。

`createStudentBooking` 的步驟：
1. 呼叫 `getStudentCoach`。沒有綁定教練時回 `no_coach`；教練關閉自行預約時回 `self_booking_off`。
2. 取 `startsAt` 的台北日期 `d`，用該教練的 rules、exceptions 跑 `computeSlots(from = d, to = d, now)`。busy 由兩部分組成：該教練當天的 `getBusy`，加上學員自己當天的 `getStudentHolding`。
3. `startsAt` 換成毫秒後，如果不在 slots 裡，回 `slot_taken`。
4. 插入一筆 `confirmed` 預約，`during = [startsAt, startsAt + 60m)`，並填入兩個名稱快照。插入時撞到 Postgres 錯誤碼 `23P01`（exclusion constraint 違反，錯誤碼在 `err.cause.code`），也回 `slot_taken`；其他錯誤照常拋出。

- [ ] **Step 1: 寫失敗的測試 `bookings-repo.test.ts`**

`now` 固定為 `2026-12-01T01:00:00Z`，也就是台北時間週二 09:00。教練 C 的每週時段是週三 19:00–22:00，學員 S1、S2 都綁定 C。

```ts
it("books a free slot as confirmed with name snapshots and created_by student", …);
it("returns no_coach when unlinked and self_booking_off when the coach disabled it", …);
it("returns slot_taken for a start not in computed slots (not on the hour, outside rules, <2h, >13 days)", …);
it("second student booking the same slot gets slot_taken (sequential)", …);                // Review Focus 1
it("insertStudentBooking maps an exclusion violation (23P01) to slot_taken", …); // 先直接插入 C 在該格的 confirmed，再對同一 during 呼叫 insertStudentBooking（換另一位學員）；Review Focus 1
it("returns slot_taken when the student already holds that time with a former coach", …);   // Review Focus 2
it("listStudentBookings splits upcoming (holding, future) and history (newest first, max 20)", …);
it("cancel: confirmed ≥24h ahead → cancelled with cancelled_by student", …);
it("cancel: exactly 24h ahead is allowed; 23h59m → too_late", …);                         // Review Focus 3
it("cancel: someone else's booking, already cancelled, or pending → not_found", …);
it("canStudentCancel matches the 24h rule", …);
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npm test -w @gac/api -- bookings-repo`
Expected: FAIL，原因是找不到模組

- [ ] **Step 3: 依 Interfaces 實作**

- 把 `holdsSlot` 從 `availability-repo.ts` export 出來共用，不要複製。
- 查詢時，用 `lower(during)`、`upper(during)` 取出開始和結束時間，轉成 ISO 字串，寫法比照 13.2。

- [ ] **Step 4: 跑測試確認通過**

Run: `npm test -w @gac/api -- bookings-repo && npm test -w @gac/shared`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src apps/api/src/bookings apps/api/src/coach/availability-repo.ts apps/api/test/bookings-repo.test.ts
git commit -m "feat(api): student booking repo with server-side slot re-check"
```

---

### Task 2: 學員預約 API，以及空檔扣除自己的課

**Files:**
- Create: `apps/api/src/bookings/routes.ts`
- Modify: `apps/api/src/app.ts`（register `bookingRoutes(deps)`）、`apps/api/src/coach/availability-routes.ts`（`/my-coach/availability` 的 busy 加上 `getStudentHolding`）
- Test: `apps/api/test/bookings-routes.test.ts`、`apps/api/test/availability-routes.test.ts`（新增一個案例）

**Interfaces:**
- Consumes：Task 1 的 repo 和型別；13.2 `coach/guards.ts` 的 `authenticate`。學員路由只需要登入，不需要 `requireCoach`。

| Method 與路徑 | Body | 成功 | 失敗 |
|---|---|---|---|
| `GET /my-bookings` | — | `MyBookingsResponse` | 401 |
| `POST /my-bookings` | `{ startsAt }`，`maxProperties: 1`；`startsAt` 是字串，`Date.parse` 要能解析，且分鐘為 00 或 30、秒為 0 | 201 `StudentBooking` | 400（格式錯）；403 `not_allowed`（`no_coach`、`self_booking_off`）；409 `slot_taken` |
| `DELETE /my-bookings/:id`（`:id` 是 uuid） | — | 204 | 404 `not_found`；409 `too_late` |

- `/my-coach/availability`：busy 改成教練的 `getBusy` 加上學員自己的 `getStudentHolding`，其他行為不變。

- [ ] **Step 1: 寫失敗的測試**

測試寫法比照 `availability-routes.test.ts`，`deps.now` 固定為 `2026-12-01T01:00:00Z`。

```ts
it("POST books a slot (201) and GET lists it in upcoming", …);
it("POST same slot twice → second is 409 slot_taken", …);                         // Review Focus 1
it("POST with bad startsAt formats → 400 (not ISO, :15 minutes, extra field)", …); // Review Focus 4
it("POST valid-format start outside slots (<2h, outside rules, >13 days) → 409 slot_taken", …); // Review Focus 4
it("POST when unlinked or self-booking off → 403 not_allowed", …);
it("DELETE own confirmed ≥24h → 204; within 24h → 409 too_late; other student's → 404", …);
it("GET /my-coach/availability excludes the student's own booking with a former coach", …); // Review Focus 2（加在 availability-routes.test.ts）
it("unauthenticated → 401 on all /my-bookings routes", …);
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npm test -w @gac/api -- bookings-routes availability-routes`
Expected: FAIL

- [ ] **Step 3: 實作並 register**

- [ ] **Step 4: 跑全部檢查**

Run: `npm test -w @gac/api && npm run typecheck && npx eslint apps packages && npx prettier --check --ignore-unknown $(git diff --name-only origin/main...HEAD)`
Expected: 全部 PASS

- [ ] **Step 5: Commit**

```bash
git add apps/api/src apps/api/test
git commit -m "feat(api): /my-bookings routes; availability excludes the student's own bookings"
```

---

### Task 3: 帳號刪除取消已確定的課，以及資料匯出

**Files:**
- Modify: `apps/api/src/users/repo.ts`（`requestAccountDeletion`）
- Modify: `packages/shared/src/export.ts`、`apps/api/src/users/export.ts`
- Test: `apps/api/test/coach-repo.test.ts`（既有的「account deletion」區塊）、`apps/api/test/export.test.ts`

**Interfaces:**
- `requestAccountDeletion` 在既有的 transaction 裡加一步：

```sql
update bookings set status='cancelled', cancelled_by=<'student' 或 'coach'>, cancelled_at=now, updated_at=now
where status='confirmed' and lower(during) > now
  and (student_user_id = userId or coach_user_id = userId)
```

  使用者是 `student_user_id` 時，`cancelled_by = 'student'`；是 `coach_user_id` 時，`cancelled_by = 'coach'`。可以分成兩條 update。
- `DataExport` 新增：

```ts
bookings: { role: "coach" | "student"; otherName: string; startsAt: string; endsAt: string; status: string; createdBy: string; cancelledBy: string | null; createdAt: string }[];
```

  - `role` 是對方的角色，和 13.1 `coachLinks` 的寫法一致。
  - `otherName` 取對方的名稱快照。
  - 列出全部紀錄，依 `startsAt` 排序。

- [ ] **Step 1: 寫失敗的測試**

```ts
it("account deletion cancels future confirmed bookings as student (cancelled_by student) and as coach (cancelled_by coach)", …);
it("account deletion leaves past confirmed bookings untouched and stays idempotent", …);
it("export lists bookings from both sides with the other party's snapshot name", …);
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npm test -w @gac/api -- coach-repo export`
Expected: FAIL

- [ ] **Step 3: 實作**

把 `users/repo.ts` 裡的註解「Confirmed bookings are left to the booking flow (PR 13.3)」改成描述現在的行為。

- [ ] **Step 4: 跑測試確認通過**

Run: `npm test -w @gac/api && npm run typecheck`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/users packages/shared/src/export.ts apps/api/test
git commit -m "feat(api): cancel confirmed bookings on account deletion; export bookings"
```

---

### Task 4: LIFF `/bookings` 頁

**Files:**
- Modify: `apps/liff/src/router.ts`（`Route` 加 `"bookings"`）、`apps/liff/src/router.test.ts`、`apps/liff/src/App.tsx`
- Create: `apps/liff/src/bookingApi.ts`
- Create: `apps/liff/src/pages/bookings/Bookings.tsx`、`MyLessons.tsx`、`FindSlots.tsx`、`Bookings.test.tsx`
- Modify: `apps/liff/src/theme.ts`

**Interfaces:**
- `bookingApi.ts`：
  - `getMyBookings()`
  - `book(startsAt)`：POST，一定要帶 JSON body。
  - `cancelBooking(id)`
  - `getMyCoachAvailability(from, to)`：`from` 是台北的今天，`to` 是今天 +13。
- `Bookings` 的 props：`{ liffId: string; onFatal: (err?: unknown) => void }`。
  - 先呼叫 `getMe()`。如果 `role === "coach"`，直接 render `<CoachHome liffId onFatal />`。
  - 否則 render 學員畫面。

畫面照設計稿「學員 B」，元件和配色沿用 13.1 教練頁：

- 標題 `h1`：「約課」。
- 上方是兩段切換，兩個按鈕放在 `--color-surface-alt` 底的膠囊裡，選中的那個是 `--color-surface` 底、粗體，並加 `aria-pressed`：
  - 「我的課・N」：N 是 upcoming 中 `confirmed` 的數量。
  - 「找空檔」。
  - 預設是「我的課」。
- **我的課**
  - 「已確定」區塊：卡片列表，每列依序是：
    - 左邊一條 8px 寬的 `--color-accent` 色條。
    - 日期時間，格式「12/2（三）20:00」。
    - 灰字：「{coachName}」，如果是教練排的課，後面加上「・教練排的課」。
    - 右邊的「取消」按鈕，用安靜的 danger 文字樣式。
  - 不能取消的課（`canStudentCancel` 為 false）不顯示取消按鈕，灰字改成「已無法取消，請聯絡教練」。
  - 按「取消」後，用 `ConfirmRow` 確認，文案是「取消 12/2（三）20:00 的課？」，確認按鈕寫「取消這堂課」。
    - API 回 `409 too_late` 時，顯示「已在 24 小時內，無法取消」，並重新載入列表。
  - 沒有 confirmed 的課時，顯示「還沒有預約的課」，下面放一個「去找空檔」按鈕，按下切到「找空檔」分頁。
  - 「過去的課」區塊：預設收合，用 `<details><summary>過去的課</summary>`。每列格式是「11/28（五）19:00 王教練・已取消」。狀態文字的對應：
    - `confirmed` → 「已上課」
    - `cancelled` → 「已取消」
    - `declined` → 「已婉拒」
    - `expired` → 「已失效」
- **找空檔**
  - 依日期分組，每組的標題是「12/4（五）」，下面是時段按鈕（`.chip`），文字如「18:00」。
  - 點時段按鈕後，在該組下方顯示 `ConfirmRow`：「預約 12/4（五）18:00？」，確認按鈕寫「預約」。
    - 成功時切回「我的課」，顯示「已預約 12/4（五）18:00」（`role="status"`），並重新載入兩個分頁的資料。
    - 回 `409 slot_taken` 時，顯示「這個時段剛被約走了」，並重新載入空檔。
  - 依回應顯示不同畫面：
    - `coach` 是 null：「還沒有加入教練，請向教練索取邀請連結」。
    - `selfBookingEnabled` 是 false：「目前由教練幫你排課」。
    - `slots` 是空的：「這兩週沒有可預約的時段」。
- 日期和時間的格式，共用 13.2 的 `apps/liff/src/pages/coach/availabilityFormat.ts`（`bookingLabel` 等）。如果需要搬到更共用的位置，就搬到 `apps/liff/src/pages/bookings/format.ts` 之類的地方，並更新 13.2 的 import。
- 這個頁面不需要底部分頁列。

- [ ] **Step 1: 寫失敗的測試**

```ts
// router.test.ts
it("routes /bookings", () => expect(route("/x/bookings")).toBe("bookings"));
// Bookings.test.tsx（mock bookingApi 與 coachApi.getMe）
it("coach role renders the coach page instead of the student page", …);                // Review Focus 5
it("lists confirmed upcoming lessons with cancel only when ≥24h away", …);
it("cancels after confirmation and handles 409 too_late with the message", …);
it("shows empty state with 去找空檔 that switches tabs", …);
it("find slots: groups by day, books after confirmation, switches back with 已預約 status", …);
it("find slots: 409 slot_taken shows 這個時段剛被約走了 and reloads availability", …);
it("find slots: coach null / self booking off / no slots messages", …);
it("history is collapsed and labels statuses", …);
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npm test -w @gac/liff`
Expected: FAIL，在新的測試

- [ ] **Step 3: 實作**

另外在 `apps/liff/preview/mock.ts` 補上 `/my-bookings`、`/my-coach/availability` 的假資料，並提供 `?page=bookings&role=user`。這個檔案沒有進版控，不要 commit。

- [ ] **Step 4: 跑全部檢查**

Run: `npm test -w @gac/liff && npm run typecheck && npx eslint apps packages && npm run build -w @gac/liff && npx prettier --check --ignore-unknown $(git diff --name-only origin/main...HEAD)`
Expected: 全部 PASS

- [ ] **Step 5: 瀏覽器預覽（由 controller 執行）**

檢查以下幾點：
- 375px 寬時沒有水平捲動。
- 淺色和深色模式的文字都看得清楚。
- 兩個分頁可以切換。
- 預約和取消流程都能走完。

- [ ] **Step 6: Commit**

```bash
git add apps/liff
git commit -m "feat(liff): student bookings page (my lessons, find slots)"
```

---

### Task 5: 交接文件

- [ ] **Step 1: 更新這份計畫的「狀態 / 交接備註 / 下一個 PR 需要知道的事」，commit**

## 部署

- 沒有 migration。部署 api 和 LIFF，bot 沒有變更。
- 部署前 `ApiError` 會新增代碼。LIFF 和 api 是同一次部署，不會有相容性問題。

## 狀態

- 已合併：[PR #40](https://github.com/papa-Zhao/gym-assistant-coach/pull/40)，merge commit `eaad3ec`（2026-11-30，GitHub 時間 UTC）。以下是合併前的紀錄。

- 已實作（2026-12-02），分支 `pr13-3-student-booking`，從 `main`（`9b86a9c`）開出，已開 [PR #40](https://github.com/papa-Zhao/gym-assistant-coach/pull/40)。
- 每個 task 都經過 subagent 實作和獨立審查。LIFF 另外用預覽檢查過：375px 寬、淺色和深色模式，以及預約、時段被約走、取消三個流程。
- commit：
  - `1ab96a2`、`6d43196`：預約 repo。
  - `1006ecf`：API。
  - `72e025b`：帳號刪除與資料匯出。
  - `823fd64`、`15f2ace`：LIFF。

## 交接備註

- **`apps/api/src/bookings/repo.ts`**
  - `createStudentBooking` 自己會檢查 14 天上限，條件是 `date > addDays(taipeiDate(now), 13)` 就回 `slot_taken`，因為 `computeSlots` 不負責這個上限。
  - `expireStalePending(tx, {coachUserId, studentUserId}, now)` 已經 export，13.4 可以直接用。
    - 每次寫入預約之前，它在同一個 transaction 裡先把該教練或該學員已過期的 `pending` 改成 `expired`（spec §7.2）。
    - 原因：exclusion constraint 不認得 `expires_at`，過期的 `pending` 會繼續佔住時段。
  - `insertStudentBooking` 遇到 `23P01` 會轉成 `slot_taken`。教練和學員兩條 constraint 都有測試。
  - 名稱快照的預設值用 `||`，所以空字串也會換成「LINE 使用者」。
- **`availability-repo.ts`** 已經 export `holdsSlot`、`startMs`、`endMs`、`getStudentHolding`。`/my-coach/availability` 的佔用時段，現在是教練的 `getBusy` 加上學員自己的 `getStudentHolding`。
- **`bookings/routes.ts`**
  - `startsAt` 用嚴格的 ISO（含時區）pattern 驗證。原因是 Ajv 會把數字 `12345` 轉成字串 `"12345"`，`Date.parse` 會把它當成西元 12345 年，結果回 500。
  - 驗證完格式後，再檢查分鐘數是 00 或 30、秒數是 0。
- **帳號刪除**：`requestAccountDeletion` 用兩條 update 取消未來 `confirmed` 的課，學員那一邊寫 `cancelled_by = 'student'`，教練那一邊寫 `cancelled_by = 'coach'`。13.1 的刪除測試已經改成新的行為。
- **LIFF**
  - `Bookings.tsx` 負責拿資料和處理 API 錯誤，`MyLessons`、`FindSlots` 只負責顯示。
  - 409 的意思依請求不同：POST 是 `slot_taken`，DELETE 是 `too_late`。
  - 其他錯誤會重新載入資料。只有登入過期才呼叫 `onFatal`；其他載入失敗，畫面上顯示「重新載入」。
  - 分段按鈕 `.segmented` 在 hover、active、focus 時固定原本的顏色，避免手機點過之後在深色模式變成灰底白字。
  - `availabilityFormat.ts` 新增 `timeLabel`。
- **之後再處理的小問題**（審查時記下的 minor）
  - 有兩個邊界情況沒有測試：快照名稱是空的時匯出的預設值、刪除帳號重複執行時未來的課。
  - 最終審查已修掉：建立預約的失敗原因改成逐一列出（新增原因會編譯失敗）、載入失敗提示分成預約和空檔兩個旗標且各自成功後會清除、取消課程會清掉「已預約」提示、登入過期不會重複呼叫 `onFatal`、正在上課中的課不會被帳號刪除取消的測試、學員 exclusion constraint 的測試。

## 下一個 PR 需要知道的事

- PR 13.4（教練排課）：
  - `/bookings` 的「我的課」要加上「待回覆」區塊，放在最上面，含接受和婉拒按鈕，資料來自 `upcoming` 裡的 `pending`。
  - 教練排課時，要設定 `expires_at = min(建立時間 + 24 小時, 開始時間)`，`created_by = 'coach'`。
- PR 13.5（通知）：學員取消、帳號刪除取消課程時，要推播給教練。目前程式裡沒有推播。
- PR 13.4 另外要注意：
  - 加一個 migration：`CHECK (status <> 'pending' or expires_at is not null)`，而且建立 `pending` 時一律要設 `expires_at`。目前資料庫允許 `pending` 沒有 `expires_at`。
  - `listStudentBookings` 現在會把過期（或沒有 `expires_at`）的 `pending` 回報成 `expired`，而且只在讀取時推算，不寫資料庫。所以 13.4 的「待回覆」清單只能用 `upcoming`，不要從 `history` 找。
- PR 13.5 另外要注意：帳號刪除時，`pending` 邀請是透過 `unlinkInTx` 取消，`cancelled_by` 一律是 `'coach'`，即使是學員自己刪帳號也一樣。取消通知不能靠 `cancelled_by` 來判斷是誰取消的。
- 已知而且接受的風險：
  - `createStudentBooking` 檢查綁定和自己約課開關的那一步，在寫入 transaction 之外，中間有很小的空窗。
  - 同時執行的 `expireStalePending` 理論上可能死鎖（40P01），結果會是 500。
