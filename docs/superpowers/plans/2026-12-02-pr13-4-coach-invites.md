# PR 13.4: 教練排課（邀請、接受／婉拒、撤回、教練行程頁）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 教練能幫自己的學員排課（送出邀請）、看到自己的行程並取消或撤回；學員在 `/bookings` 看到待回覆的邀請並接受或婉拒。

**Architecture:**
- 新增 migration `0017`：限制 `pending` 一定要有 `expires_at`。
- api `bookings/` 模組增加兩組路由：
  - `/coach/bookings`：教練用，可以列出行程、排課、取消或撤回。
  - `/my-bookings/:id/accept`、`/my-bookings/:id/decline`：學員用。
- 寫入前一律呼叫 13.3 的 `expireStalePending`，最後由 exclusion constraint 擋住重疊的課。
- LIFF 有兩處改動：
  - 教練頁的「行程」分頁，從「即將推出」換成照設計稿「教練 B」的行程清單，加上排課表單。
  - 學員 `/bookings`「我的課」最上面加「待回覆」區塊。

**Tech Stack:** Fastify 5、Drizzle 0.45 + drizzle-kit、PGlite（測試）、React LIFF、vitest。

**Spec:** [docs/superpowers/specs/2026-11-30-coach-booking-design.md](../specs/2026-11-30-coach-booking-design.md)（§7.2 狀態轉換的「教練排課、接受、婉拒、撤回、教練取消、失效」、§8 教練 `/coach` 與學員 `/bookings`、§11 第 4 項）
**設計稿：** <https://claude.ai/artifact/UiAoNNYwkwB3v2XD3w6AQr>（「教練 B 行程卡片」、「學員 B 依日清單」的待回覆列）
**前一份計畫：** [PR 13.3](2026-12-01-pr13-3-student-booking.md)（[PR #40](https://github.com/papa-Zhao/gym-assistant-coach/pull/40)，尚未合併）。本分支 `pr13-4-coach-invites` 從 `pr13-3-student-booking` 開出；#40 合併後要 rebase 到 `main`。

## 已決定（我的決定，執行前可推翻）

- **排課範圍**：開始時間要晚於現在，對齊 `:00` 或 `:30`，最遠到台北日期今天 +60 天（常數 `COACH_INVITE_MAX_DAYS = 60`）。依 spec，排課**不受每週時段與例外日限制**，也不受「至少 2 小時後」的限制。
- **排課只能排給自己目前綁定的學員**：用 `coach_students where unlinked_at is null`。對象不是自己的學員時回 `404 not_found`。
- **排課重疊**：寫入前先呼叫 `expireStalePending`，再在程式裡檢查教練和學員在這段時間是否已有佔用的課（`holdsSlot`）。有重疊，或寫入時撞到 `23P01`，都回 `409 slot_taken`。
- **`expires_at = min(建立時間 + 24 小時, 開始時間)`**（spec §7.2），`created_by = 'coach'`，`status = 'pending'`，並填入名稱快照。
- **教練取消或撤回**：`DELETE /coach/bookings/:id`。
  - `pending` 視為撤回，`confirmed` 視為取消。兩者都要求開始時間在未來，**不受 24 小時限制**。
  - 結果都是 `status = 'cancelled'`、`cancelled_by = 'coach'`。
  - 課不存在、不是自己的、已經開始，或是其他狀態，都回 `404`。
- **學員接受或婉拒**：
  - `POST /my-bookings/:id/accept` 把狀態改成 `confirmed`；`POST /my-bookings/:id/decline` 改成 `declined`。兩者都要寫入 `responded_at`。
  - 只能處理自己、狀態是 `pending`、而且 `expires_at > now` 的邀請。
  - 已過期時回 `409 invite_expired`，這是新的 `ApiError` 代碼。同一個 transaction 裡也要把這筆改成 `expired`。
  - 其他情況回 `404`。
  - 接受時不需要再檢查重疊：這筆 `pending` 已經佔住時段，exclusion constraint 也算它在內。
- **教練行程列表**：`GET /coach/bookings` 回傳兩組。
  - `upcoming`：開始時間在未來、而且仍佔用時段的課，由近到遠。
  - `history`：其他所有課，由新到舊，最多 30 筆。
  - 已經過期的 `pending` 一律回報成 `expired`，和 13.3 學員端的做法一致。
- **Migration `0017_pending_requires_expiry`**：
  - 先把現有 `status = 'pending' and expires_at is null` 的資料改成 `expired`。正式資料庫應該沒有這種資料，這一步只是保險。
  - 再加上 `CHECK bookings_pending_has_expiry (status <> 'pending' or expires_at is not null)`。
  - schema 端用 Drizzle 的 `check()` 定義，由 `db:generate` 產生 migration，再手動在前面補上那條 update。
- **這次不做**（留給 13.5）：
  - 推播。
  - 行程頁的「上次查看後的變化」摘要和 `schedule_seen_at`。
  - rich menu 入口。

## Global Constraints

- 時區一律 `Asia/Taipei`（`+08:00`）。每堂課 60 分鐘，`during = [startsAt, startsAt + 60 分鐘)`。
- 會佔用時段的課：`confirmed`，以及 `expires_at > now` 的 `pending`。共用 `holdsSlot`；判斷前要先呼叫 `expireStalePending`，不要另寫一套。
- 教練只能看到、操作 `coach_user_id` 是自己的預約；學員只能看到、操作 `student_user_id` 是自己的預約。除了教練排課時要指定 `studentUserId`（而且必須是自己目前的學員），API 不接受其他使用者 id 參數。
- `/coach/*` 只給 `role = 'coach'`，沿用 `coach/guards.ts` 的 `coachOnly`。
- 錯誤代碼只能用 `ApiError` 現有的代碼，加上這次新增的 `invite_expired`。
- 寫入 `bookings` 時一定要填 `coach_name` 和 `student_name` 快照，空字串時改用「LINE 使用者」（用 `||`）。
- 新的控制項外框用 `--color-border-strong`，卡片和分隔線用 `--color-border`。分段按鈕和分頁按鈕在 `:hover`、`:active` 時維持原本的顏色，避免 13.3 深色模式那個問題再出現。
- 每個 task 提交前都要對改過的檔案跑 `npx prettier --check --ignore-unknown`。vitest 一次只跑一個 process。

## Review Focus

1. **重疊**：教練排課的時段和以下任一種課重疊時，要回 `409 slot_taken`，不能回 500：
   - 教練自己已有的課，包括 `confirmed` 和尚未過期的 `pending`。
   - 該學員和其他教練的課。

   如果撞到的是已經過期的 `pending`，排課要成功，舊的那筆要變成 `expired`。測試放在 Task 2。
2. **過期邊界**：`expires_at` 剛好等於現在時，接受要回 `409 invite_expired`。`expires_at` 要取「建立時間 + 24 小時」和「開始時間」較早的那個，兩種情況都要測。測試放在 Task 2。
3. **越權**：以下情況都要回 404，資料不能有任何改變：
   - 教練 A 撤回教練 B 的課。
   - 教練排課給別人的學員，或已解除綁定的學員。
   - 學員接受別人的邀請。

   測試放在 Task 3。
4. **教練取消已確定的課，即使 1 小時後就要上課也要成功**（不受 24 小時限制）。已經開始的課要回 404。測試放在 Task 2。
5. **學員畫面**：已過期的邀請不能出現在「待回覆」。按「接受」時剛好過期，要顯示「這個邀請已經失效了」並重新載入。測試放在 Task 4。

---

### Task 1: Migration 與共用型別

**Files:**
- Modify: `apps/api/src/db/schema.ts`（`bookings` 加上 `check("bookings_pending_has_expiry", …)`）
- Create: `db/migrations/0017_pending_requires_expiry.sql`，以及 `meta/0017_snapshot.json`、`meta/_journal.json` 的更新（由 `db:generate` 產生，在最前面手動補 `UPDATE`）
- Create/Modify: `packages/shared/src/bookings.ts`、`packages/shared/src/auth.ts`（`ApiError` 加 `"invite_expired"`）
- Test: `apps/api/test/coach-schema.test.ts`、`packages/shared/src/bookings.test.ts`（新增或擴充）

**Interfaces:**
- Produces（`@gac/shared`）：

```ts
export const COACH_INVITE_MAX_DAYS = 60;
export interface CoachBooking {
  id: string; studentUserId: string | null; studentName: string;
  startsAt: string; endsAt: string; status: BookingStatus;
  createdBy: "student" | "coach"; cancelledBy: "student" | "coach" | null; expiresAt: string | null;
}
export interface CoachBookingsResponse { upcoming: CoachBooking[]; history: CoachBooking[] }
export function inviteExpiresAt(createdAt: Date, startsAt: string): string; // ISO，min(createdAt + 24h, startsAt)
```

- [ ] **Step 1: 寫失敗的測試**

```ts
// coach-schema.test.ts
it("rejects a pending booking without expires_at (bookings_pending_has_expiry)", …); // 用 expectConstraint
it("allows confirmed/cancelled without expires_at", …);
// shared bookings.test.ts
it("inviteExpiresAt is created+24h when the lesson is later, else the lesson start", …);
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npm test -w @gac/api -- coach-schema && npm test -w @gac/shared`
Expected: FAIL

- [ ] **Step 3: 實作**

1. 在 schema 加上 check。
2. 執行 `DATABASE_URL=postgres://x:y@localhost/z npm run db:generate -w @gac/api`。
3. 把產生的檔案改名為 `0017_pending_requires_expiry.sql`，journal 裡的 tag 也一起改。
4. 在 SQL 最前面加上：
   `UPDATE "bookings" SET "status" = 'expired', "updated_at" = now() WHERE "status" = 'pending' AND "expires_at" IS NULL;--> statement-breakpoint`
5. 再跑一次 `db:generate`，要顯示「No schema changes」，而且不能產生新檔案。

- [ ] **Step 4: 跑測試確認通過**

Run: `npm test -w @gac/api && npm test -w @gac/shared && npm run typecheck`
Expected: PASS。13.3 的測試裡如果有插入沒有 `expires_at` 的 `pending`，要改成有設定 `expires_at` 的資料，或改成直接測試這條 CHECK；在報告裡列出改了哪些。

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/db/schema.ts db/migrations packages/shared/src apps/api/test
git commit -m "feat(db): require expires_at on pending bookings; coach booking types"
```

---

### Task 2: 教練排課、取消，以及學員接受、婉拒（repo）

**Files:**
- Create: `apps/api/src/bookings/coach-repo.ts`
- Modify: `apps/api/src/bookings/repo.ts`（新增 `respondToInvite`）
- Test: `apps/api/test/coach-bookings-repo.test.ts`、`apps/api/test/bookings-repo.test.ts`

**Interfaces:**
- Consumes：`expireStalePending`、`holdsSlot`、`startMs`、`endMs`、`getStudentHolding`、`getBusy`、`isExclusionViolation`（或 13.3 裡等效的寫法）、`inviteExpiresAt`、`COACH_INVITE_MAX_DAYS`。
- Produces：

```ts
// coach-repo.ts
export type InviteResult = { ok: true; booking: CoachBooking } | { ok: false; reason: "not_student" | "out_of_range" | "slot_taken" };
export function createCoachInvite(db: Db, coachUserId: string, studentUserId: string, startsAt: string, now: Date): Promise<InviteResult>;
export function listCoachBookings(db: Db, coachUserId: string, now: Date): Promise<CoachBookingsResponse>;
export function cancelByCoach(db: Db, coachUserId: string, bookingId: string, now: Date): Promise<"cancelled" | "not_found">;
// repo.ts
export function respondToInvite(db: Db, studentUserId: string, bookingId: string, answer: "accept" | "decline", now: Date): Promise<"confirmed" | "declined" | "not_found" | "invite_expired">;
```

- `createCoachInvite` 全部在同一個 transaction 裡做：
  1. 確認對方是自己目前的學員，不是就回 `not_student`。
  2. 檢查開始時間：要晚於 `now`、對齊 `:00`/`:30`，而且台北日期不能超過今天 +60 天，不符合回 `out_of_range`。
  3. 呼叫 `expireStalePending`。
  4. 檢查教練和學員在這段時間是否已有佔用的課，有就回 `slot_taken`。
  5. 插入邀請。撞到 `23P01` 回 `slot_taken`。
- `respondToInvite` 在同一個 transaction 裡做：
  - 用 `SELECT … FOR UPDATE` 鎖住這筆自己的 `pending`。
  - 已過期時，改成 `expired` 並回 `invite_expired`。
  - 否則改成 `confirmed` 或 `declined`，並寫入 `responded_at` 和 `updated_at`。

- [ ] **Step 1: 寫失敗的測試**

`now` 固定為 `2026-12-01T01:00:00Z`。

```ts
it("creates a pending invite with expires_at = created+24h for a lesson 3 days out", …);
it("expires_at = lesson start when the lesson is in 5 hours", …);                       // Review Focus 2
it("rejects a non-student or unlinked student (not_student) and off-grid/past/>60 days (out_of_range)", …);
it("not bound by weekly rules or the 2h lead: 1h from now outside rules succeeds", …);
it("slot_taken when the coach already holds the time or the student holds it with another coach", …); // Review Focus 1
it("an expired pending at the same time is swept and the invite succeeds", …);           // Review Focus 1
it("listCoachBookings: upcoming holding+future ascending; history newest first max 30; stale pending reported expired", …);
it("cancelByCoach: pending → cancelled (withdraw), confirmed 1h ahead → cancelled, started lesson → not_found, other coach's → not_found", …); // Review Focus 4
it("respondToInvite accept → confirmed with responded_at; decline → declined", …);
it("respondToInvite at expires_at == now → invite_expired and row becomes expired", …);    // Review Focus 2
it("respondToInvite on someone else's / confirmed / declined booking → not_found", …);
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npm test -w @gac/api -- coach-bookings-repo bookings-repo`
Expected: FAIL

- [ ] **Step 3: 依 Interfaces 實作**

`toBooking` 中「過期的 `pending` 回報成 `expired`」的推算邏輯，學員和教練兩邊共用一個函式。

- [ ] **Step 4: 跑測試確認通過**

Run: `npm test -w @gac/api`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/bookings apps/api/test
git commit -m "feat(api): coach invites, coach cancel/withdraw, student accept/decline"
```

---

### Task 3: API 路由

**Files:**
- Modify: `apps/api/src/bookings/routes.ts`（新增學員的 accept 和 decline）
- Create: `apps/api/src/bookings/coach-routes.ts`，並在 `app.ts` register
- Test: `apps/api/test/coach-bookings-routes.test.ts`、`apps/api/test/bookings-routes.test.ts`

| Method 與路徑 | 權限 | Body | 成功 | 失敗 |
|---|---|---|---|---|
| `GET /coach/bookings` | 教練 | — | `CoachBookingsResponse` | 403 |
| `POST /coach/bookings` | 教練 | `{ studentUserId: uuid, startsAt }`（`maxProperties: 2`；`startsAt` 用 13.3 的 ISO pattern，並檢查是否對齊整點或半點） | 201 `CoachBooking` | 400（格式錯誤或 `out_of_range`）、403（不是教練）、404（`not_student`）、409 `slot_taken` |
| `DELETE /coach/bookings/:id` | 教練 | — | 204 | 403、404 |
| `POST /my-bookings/:id/accept` | 已登入 | 不帶 body | 200 `StudentBooking` | 404、409 `invite_expired` |
| `POST /my-bookings/:id/decline` | 已登入 | 同上 | 200 `StudentBooking` | 404、409 `invite_expired` |

- `reason` 要用 switch 逐一對應錯誤代碼，最後放 `never` 檢查，寫法和 13.3 一樣。
- accept 和 decline 不需要 body：路由不定義 body schema；LIFF 呼叫時不帶 body，所以 `apiFetch` 也不會加上 `content-type: application/json`，Fastify 不會因為空的 JSON body 回 400。

- [ ] **Step 1: 寫失敗的測試**

```ts
it("coach GET/POST/DELETE /coach/bookings happy path (201 pending, list shows it, DELETE 204)", …);
it("non-coach → 403 on every /coach/bookings route", …);
it("coach A cannot DELETE coach B's booking (404) and cannot invite B's student (404)", …);   // Review Focus 3
it("POST invite bad formats → 400; >60 days → 400; overlap → 409 slot_taken", …);
it("student accept → 200 confirmed; decline → 200 declined; another student's → 404; expired → 409 invite_expired", …); // Review Focus 3
it("accept/decline with no body (no content-type) → 200", …);
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npm test -w @gac/api -- coach-bookings-routes bookings-routes`
Expected: FAIL

- [ ] **Step 3: 實作並 register**

- [ ] **Step 4: 跑全部檢查**

Run: `npm test -w @gac/api && npm run typecheck && npx eslint apps packages && npx prettier --check --ignore-unknown $(git diff --name-only origin/main...HEAD)`
Expected: 全部 PASS

- [ ] **Step 5: Commit**

```bash
git add apps/api/src apps/api/test
git commit -m "feat(api): /coach/bookings routes and invite accept/decline"
```

---

### Task 4: 學員「待回覆」區塊

**Files:**
- Modify: `apps/liff/src/bookingApi.ts`（新增 `acceptInvite(id)`、`declineInvite(id)`）
- Modify: `apps/liff/src/pages/bookings/Bookings.tsx`、`MyLessons.tsx`
- Test: `apps/liff/src/pages/bookings/Bookings.test.tsx`

畫面照設計稿：

- 「我的課」最上面加「待回覆」區塊，只在有邀請時顯示。
  - 資料取自 `upcoming` 中狀態是 `pending` 的項目，不要從 `history` 找。
  - 外框是 `--color-primary-soft` 底、`--color-primary` 邊框的卡片。
  - 標題：「待回覆・N」。
- 每筆邀請：
  - 粗體一行：「12/3（四）19:00」。
  - 灰字一行：「{coachName} 排的課・{M/D HH:MM} 前回覆」。
  - 兩個按鈕：「接受」是主要按鈕；「婉拒」是次要按鈕，按下後要先用 `ConfirmRow` 確認「婉拒這堂課？」。
- 接受成功後：顯示「已接受 12/3（四）19:00」（`role="status"`），並重新載入列表。
- 回 `409 invite_expired` 時：顯示「這個邀請已經失效了」，並重新載入列表。
- 分頁標題的 N 改成「已確定 + 待回覆」的數量。

- [ ] **Step 1: 寫失敗的測試**

```ts
it("shows 待回覆 with pending from upcoming only (stale/expired in history not shown)", …); // Review Focus 5
it("accept confirms and shows 已接受 status then reloads", …);
it("decline requires confirmation then declines", …);
it("409 invite_expired shows 這個邀請已經失效了 and reloads", …);                          // Review Focus 5
it("tab count includes pending", …);
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npm test -w @gac/liff`
Expected: FAIL

- [ ] **Step 3: 實作**

另外在 `apps/liff/preview/mock.ts` 補上待回覆的假資料，以及 accept、decline 的 handler，其中一筆要回 409。這個檔案沒有進版控，不要 commit。

- [ ] **Step 4: 跑全部檢查**

Run: `npm test -w @gac/liff && npm run typecheck && npx eslint apps packages && npm run build -w @gac/liff && npx prettier --check --ignore-unknown $(git diff --name-only origin/main...HEAD)`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/liff
git commit -m "feat(liff): pending invites with accept/decline on the student bookings page"
```

---

### Task 5: 教練「行程」分頁與排課表單

**Files:**
- Modify: `apps/liff/src/coachApi.ts`（新增 `getCoachBookings()`、`createInvite(studentUserId, startsAt)`、`cancelCoachBooking(id)`）
- Create: `apps/liff/src/pages/coach/CoachSchedule.tsx`、`InviteForm.tsx`、`CoachSchedule.test.tsx`
- Modify: `apps/liff/src/pages/coach/CoachHome.tsx`（把「行程」分頁換成 `CoachSchedule`，並改成預設分頁）、`apps/liff/src/theme.ts`

畫面照設計稿「教練 B」：

- **行程清單**：
  - `h1` 是「行程」。
  - `upcoming` 依台北日期分組，每組的標題是「12/3（四）」，下面是一張卡片。
  - 每一列：左邊是時間（粗體，寬 52px）、中間是學員名稱、右邊是狀態徽章。
    - 「已確定」：`--color-accent-soft` 底、`--color-on-accent-soft` 字。
    - 「待接受」：`--color-primary` 虛線框、`--color-primary-strong` 字。
  - 點一列會展開 `ConfirmRow`：
    - `confirmed` 的課：「取消 12/3（四）19:00 林小美 的課？」，按鈕「取消這堂課」。
    - `pending` 的課：「撤回給 林小美 的邀請？」，按鈕「撤回邀請」。
    - 成功後重新載入清單。
  - 沒有任何課時，顯示「還沒有排定的課」。
  - 「過去的課」用 `<details>` 收合，狀態文字沿用學員頁的對應方式。
- **浮動按鈕「＋ 排課」**：
  - 放在右下角，在底部分頁列上方。
  - 主要按鈕樣式，最小高度 52px，帶陰影；圖示用 inline SVG，`aria-hidden`。
  - 按下後，在清單上方展開排課表單卡片。
- **排課表單**（`InviteForm`）：
  - 「學員」`select`：選項來自 `getCoachStudents()`。沒有學員時，顯示「還沒有學員，先到「學員」分頁分享邀請連結」，不顯示表單。
  - 「日期」：`input type="date"`，範圍是台北今天到 +60 天。
  - 「時間」：`select`，選項用 shared 的 `timeOptions()`，但不包含 `24:00`。
  - 如果用 `rangeCoveredByRules` 判斷不在每週時段內，在灰字顯示「這個時間不在你的每週時段內，仍可排課」，只是提醒，不會擋下。規則從 `getRules()` 取得。
  - 按鈕「送出邀請」。成功後收起表單，顯示「已送出邀請給 林小美」（`role="status"`），並重新載入清單。
  - 回 409 時顯示「這個時間你或學員已經有課了」；回 400 時顯示「時間不在可排範圍內」。
- `CoachHome` 的預設分頁改成「行程」。13.1 的測試裡如果有依賴預設是「學員」的地方，要跟著改。

- [ ] **Step 1: 寫失敗的測試**

```ts
it("lists upcoming grouped by day with 已確定/待接受 badges", …);
it("tap a confirmed row → confirm 取消這堂課 → cancelCoachBooking → reload", …);
it("tap a pending row → confirm 撤回邀請", …);
it("invite form: student/date/time → createInvite(studentUserId, ISO +08:00) → 已送出邀請給 … status", …);
it("invite form warns when outside weekly rules but still submits", …);
it("409 shows 這個時間你或學員已經有課了", …);
it("no students → hint instead of form", …);
it("schedule is the default tab", …);
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npm test -w @gac/liff`
Expected: FAIL

- [ ] **Step 3: 實作**

另外在 `apps/liff/preview/mock.ts` 補上 `/coach/bookings` 的 GET、POST、DELETE，資料要同時有 `confirmed` 和 `pending`，其中一個 POST 時段要回 409。這個檔案不要 commit。

- [ ] **Step 4: 跑全部檢查**

指令同 Task 4。

- [ ] **Step 5: 瀏覽器預覽（由 controller 執行）**

教練頁和學員 `/bookings` 都要檢查以下幾點：
- 375px 寬時沒有水平捲動。
- 淺色和深色模式都看得清楚。
- 浮動按鈕不會蓋住最後一列。
- 排課、撤回、取消、接受、婉拒的流程都能走完。

- [ ] **Step 6: Commit**

```bash
git add apps/liff
git commit -m "feat(liff): coach schedule tab with invite form"
```

---

### Task 6: 交接文件

- [ ] **Step 1: 更新這份計畫的「狀態 / 交接備註 / 下一個 PR 需要知道的事」，commit**

## 部署

1. 先在 Neon branch 試跑 migration `0017`，再上正式資料庫。這支 migration 會先把沒有 `expires_at` 的 `pending` 改成 `expired`，再加上 CHECK。
2. 部署 api 和 LIFF，bot 沒有變更。
3. 必須在 #40（13.3）之後部署。

## 狀態

- 已合併：[PR #41](https://github.com/papa-Zhao/gym-assistant-coach/pull/41)，merge commit `b57dbd3`（2026-11-30，GitHub 時間 UTC）。以下是合併前的紀錄。

- 已實作（2026-12-02），分支 `pr13-4-coach-invites`，從 `pr13-3-student-booking` 開出。#40（13.3）已合併，所以 PR 直接以 `main` 為 base。
- 每個 task 都經過 subagent 實作和獨立審查。LIFF 另外用預覽在 375px 寬、淺色與深色模式下檢查過，並走過排課、取消、接受、失效的流程。
- commit：
  - `edc7a5f`：migration 和共用型別。
  - `5251200`：repo。
  - `ab2bd3b`：API。
  - `7a5e139`、`b8199a9`、`fc367cc`：學員「待回覆」。
  - `105e71f`、`3c849b7`：教練「行程」分頁。

## 交接備註

- **Migration `0017_pending_requires_expiry`**
  - 先把沒有 `expires_at` 的 `pending` 改成 `expired`，再加上 `CHECK bookings_pending_has_expiry`。
  - 13.1、13.3 測試裡插入 `pending` 的 helper 都改成會設 `expires_at`。
  - repo 仍保留「`expires_at` 為 null 的 `pending` 視為已失效」的判斷，當作保險。
- **`bookings/repo.ts`**
  - 新 export：`reportedStatus`（把過期的 `pending` 回報成 `expired`）、`isExclusionViolation`、`Tx`、`getStudentBooking`、`respondToInvite`。
  - `respondToInvite` 用 `FOR UPDATE` 鎖住要處理的邀請。邀請已過期時，在同一個 transaction 裡把它改成 `expired`，再回 `invite_expired`。
- **`bookings/coach-repo.ts`**
  - `createCoachInvite` 的步驟都在同一個 transaction 裡完成：檢查綁定、檢查時間範圍、清除過期的邀請、檢查教練和學員的時段是否重疊、寫入。撞到 `23P01` 時回 `slot_taken`。
  - `getBusy`、`getStudentHolding` 現在可以傳入 transaction（`Tx`）。
- **API**
  - `startsAt` 的格式檢查抽到 `bookings/slot-input.ts`，學員和教練的路由共用。
  - `/coach/bookings` 在 `not_student` 時回 404，`out_of_range` 時回 400。
  - accept 和 decline 不帶 body，也沒有定義 body schema。
- **LIFF**
  - 教練頁的預設分頁改成「行程」。13.1 的測試改用 `renderStudents` helper 先切到「學員」分頁。
  - `HISTORY_STATUS` 和 `deadlineLabel` 放在 `availabilityFormat.ts`。
  - 學員頁「待回覆」區塊的錯誤用獨立的 `inviteError` 狀態，即使最後一筆邀請失效、區塊裡沒有邀請了，錯誤訊息仍會顯示。
  - 排課表單的「不在每週時段內」提示，只在每週時段載入成功後才判斷。
  - 教練行程頁重新載入失敗時，保留原本的清單，上方另外顯示錯誤和「重新載入」。
  - 每一列、每個按鈕的無障礙名稱都會帶上日期時間或學員名字，彼此可以分辨。
  - 名字前後不加空格。
- **最終審查後的修正**
  - `cancelByCoach` 的條件改用 `coalesce(holdsSlot(now), false)`，已過期但尚未清除的邀請不能再撤回（回 `not_found`，資料列不變）。
  - `createCoachInvite` 檢查綁定時用 `FOR SHARE` 鎖住 `coach_students` 那一列，同時進行的解除綁定會等邀請寫完。
  - 排課表單新增「這個時間你已經有其他課了」的提示：教練自己的即將到來的課和選的 60 分鐘重疊時顯示，只是提示，不擋送出，最後仍以伺服器的 409 為準。
  - 補上「婉拒別的學員的邀請 → 404，資料列不變」的路由測試。
- **之後再處理的小問題**（審查時記下的 minor）
  - accept、decline 之後讀取回傳資料的那一步不在同一個 transaction 裡。
  - 只剩錯誤訊息時，「待回覆」區塊沒有標題。
  - 分頁列高度 72px 在 CSS 裡寫死了好幾次。
  - 排課表單可以選今天已經過去的時間，送出後伺服器會回 400。

## 下一個 PR 需要知道的事

- PR 13.5（通知）：
  - 以下時機要推播：
    - 教練送出邀請時，推給學員。
    - 教練撤回邀請、取消課程時，推給學員。
    - 學員取消課程時，推給教練。
  - 帳號刪除時取消的課也要推播，但 `cancelled_by` 不可靠，詳見 13.3 的交接說明。
  - 教練行程頁的「上次查看後的變化」和 `schedule_seen_at` 也在 13.5 做。
  - `reportedStatus` 只在回傳時把過期的 `pending` 當成 `expired`，不會寫回資料庫。所以「上次查看後的變化」如果用 `updated_at > schedule_seen_at` 判斷，會漏掉被延遲判定為過期的邀請。可以對過期未清除的 `pending` 改用 `greatest(updated_at, expires_at)`，或讀取時先清除。
  - `unlinkInTx`（`apps/api/src/coach/repo.ts`）會取消這對教練、學員之間所有的 `pending`，包含已經過期的；而且學員換教練時也會把 `cancelled_by` 設成 `'coach'`。推播前要先篩 `expires_at > now`，也不要用 `cancelled_by` 推斷收件人。
  - `cancelByCoach` 只回傳字串，`createCoachInvite` 也沒有回傳學員的 LINE user id。13.5 組推播訊息需要 `.returning(...)` 的資料：學員 id、雙方名字、`startsAt`、原本的狀態。
  - 已知且是刻意的設計：教練送邀請時收到 409，會讓教練知道這位學員那個時段在別的教練那裡有課。
  - 延後處理：撤回和接受之間的競爭。學員先接受後，教練才按下確認撤回，會把已確定的課取消。
