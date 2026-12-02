# PR 13.2: 教練時段（每週時段、例外日、空檔計算）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 教練可以設定每週時段和例外日，學員可以用 API 查到自己教練未來 14 天的空檔。

**Architecture:**
- 空檔計算是一個純函式，放在 `@gac/shared`，不碰資料庫，方便測試。
- api 新增 `coach/availability-repo.ts` 讀寫時段資料，加上兩組路由：
  - `/coach/availability/*` 給教練用。
  - `/my-coach/availability` 給學員用。
- LIFF 教練頁的「設定」分頁，把「即將推出」換成每週時段編輯器和例外日清單。
- 學員的預約畫面（`/bookings`）留給 PR 13.3。

**Tech Stack:** TypeScript（shared 純函式）、Fastify 5、Drizzle 0.45、PGlite（測試）、React LIFF、vitest。

**Spec:** [docs/superpowers/specs/2026-11-30-coach-booking-design.md](../specs/2026-11-30-coach-booking-design.md)（§6 `availability_rules`、`availability_exceptions` 與「改規則時已約的課」、§7.1 空檔計算、§11 第 2 項）
**前一份計畫：** [PR 13.1](2026-11-30-pr13-1-coach-binding.md)（[PR #37](https://github.com/papa-Zhao/gym-assistant-coach/pull/37)）。本分支 `pr13-2-availability` 從 `pr13-1-coach-binding` 開出，#37 合併後再 rebase 到 `main`。

## 已決定（我的決定，執行前可推翻）

- **學員查空檔的路徑改成 `GET /my-coach/availability`**。規格寫的是 `GET /coach/availability`，但 13.1 已經把 `/coach/*` 整組限定為教練專用。學員用的 API 改名，比在 `/coach/*` 裡開例外清楚。
- **每週時段整批覆蓋**：`PUT /coach/availability/rules` 送出一週全部的時段。理由：
  - 畫面上是一張週表，編輯完一次存檔最直覺。
  - 也不用處理單筆新增、修改、刪除各自的錯誤狀態。
- **時間以 30 分鐘為單位**。
  - 開始和結束時間可選 `05:00` 到 `24:00`，每 30 分鐘一格。`24:00` 存成 PostgreSQL 的 `24:00:00`，`time` 型別允許這個值。
  - 一段時段至少 60 分鐘，否則切不出一格。
  - 同一天的時段不能重疊，但可以首尾相接。
  - 一位教練最多 30 段。
- **例外日**：
  - 只能新增今天到 365 天內的日期。
  - 列表只顯示今天以後的例外日，過去的不顯示，也不清除。
- **「衝突的課」怎麼算**（規格說存檔後要列出衝突的課）：
  - 存每週時段時：未來的、`pending` 或 `confirmed`、由**學員自己約的**（`created_by = 'student'`）課，如果不在新的每週時段內，就列出來。教練排的課本來就可以不受每週時段限制，所以不列，不然每次存檔都會出現一堆雜訊。
  - 新增例外日時：未來的、`pending` 或 `confirmed`、和這個例外時段重疊的課，不論是誰約的，都列出來。
  - 只列出提醒，不取消，也不擋存檔。
- **空檔查詢的回應**：
  - 只回傳每格的開始時間，是 UTC ISO 字串的陣列；每格固定 60 分鐘。
  - 教練關閉自行預約時，`slots` 是空陣列，並回 `selfBookingEnabled: false`。
  - 學員沒有綁定教練時，回 `coach: null`。
- **台北時區固定 UTC+8**，台灣沒有日光節約時間。把當地日期加時間轉成 instant 時，一律用 `Date.parse("YYYY-MM-DDTHH:MM:00+08:00")`，不引入時區套件。`24:00` 換算成隔天的 00:00。

## Global Constraints

- 時區一律 `Asia/Taipei`，也就是固定 `+08:00`。資料庫存 `timestamptz`，每週規則存星期加當地時間；`weekday` 用 0–6，0 是週日。
- 每堂課 60 分鐘。從每段時段的開始時間起，每 60 分鐘切一格；剩下不足 60 分鐘的部分捨去。
- 學員能查的範圍是今天（台北時間）起 14 天內，也就是今天到今天 +13。
- 開始時間早於「現在 + 2 小時」的格子不顯示。
- 會佔用時段的課：`confirmed` 的課，以及 `expires_at > now` 的 `pending` 課。已經過期的 `pending` 視同無效。
- `/coach/*` 只給 `role = 'coach'` 使用，沿用 13.1 的 `coachOnly`；不是教練就回 `403 { error: "not_allowed" }`。
- 錯誤代碼只能用 `ApiError` 已有的：`not_allowed`、`not_found`、`bad_request`。
- 新的控制項（`select`、`input`）外框用 `--color-border-strong`，卡片和分隔線用 `--color-border`。
- 這個 PR 不新增 migration，資料表在 13.1 的 `0016_coach_booking` 已經建好。

## Review Focus

1. **跨午夜和 `24:00`**：時段 `22:00–24:00` 應該切出 22:00 和 23:00 兩格，23:00 那格的結束時間是隔天 00:00（台北時間）。不能產生錯誤的日期，也不能少一格。測試放在 Task 1。
2. **時段跨過「現在 + 2 小時」**：例如現在是 17:30，時段 18:00–21:00 只會留下 20:00 這格，因為 19:30 之前開始的都排除。今天和明天的邊界也要對，例如台北時間 23:30 查詢時，「今天」仍然是台北日期，不是 UTC 日期。測試放在 Task 1。
3. **半天例外**：例外是 19:00–20:00 時，只拿掉和它重疊的那一格，其他格保留。例外是 19:30–20:00 時，會拿掉 19:00 這一格，因為這格和例外重疊。測試放在 Task 1。
4. **已過期的 `pending`**：`expires_at` 已經過去的邀請不能擋住空檔。測試放在 Task 2。
5. **非教練寫入時段、學員查別人的教練**：沒有可以帶 `coachUserId` 的參數，學員只能查到自己目前綁定的教練。解除綁定後回 `coach: null`。測試放在 Task 3。

---

### Task 1: 空檔計算純函式（shared）

**Files:**
- Create: `packages/shared/src/availability.ts`（並在 `packages/shared/src/index.ts` export）
- Test: `packages/shared/src/availability.test.ts`

**Interfaces:**
- Produces（`@gac/shared`）：

```ts
export const SLOT_MINUTES = 60;
export const BOOKING_WINDOW_DAYS = 14;
export const MIN_LEAD_MINUTES = 120;
export const TIME_STEP_MINUTES = 30;
export const MAX_RULES = 30;
export type HHMM = string; // "HH:MM"，"05:00"…"24:00"
export interface WeeklyRule { weekday: number; startTime: HHMM; endTime: HHMM }
export interface AvailabilityException { id: string; date: string; startTime: HHMM | null; endTime: HHMM | null }
export interface BusyRange { start: string; end: string } // ISO instants
export interface ConflictBooking { id: string; studentName: string; startsAt: string; status: "pending" | "confirmed" }
export function taipeiInstant(date: string, time: HHMM): number;          // epoch ms；"24:00" → 隔天 00:00
export function addDays(date: string, days: number): string;              // "YYYY-MM-DD"
export function weekdayOf(date: string): number;                          // 0=週日
export function timeOptions(): HHMM[];                                     // "05:00","05:30",…,"24:00"（39 個）
export function validateRules(rules: WeeklyRule[]): "ok" | "invalid";     // 格式、30 分鐘一格、end-start≥60、同日不重疊、≤ MAX_RULES
export function computeSlots(input: {
  rules: WeeklyRule[];
  exceptions: AvailabilityException[];
  busy: BusyRange[];
  from: string; to: string;   // 台北日期，含頭尾
  now: Date;
}): string[];                 // 每格開始時間（UTC ISO），由早到晚
export function rangeCoveredByRules(rules: WeeklyRule[], start: string, end: string): boolean; // 一堂課是否完整落在某天的某段時段內
```

- [ ] **Step 1: 寫失敗的測試 `availability.test.ts`**

```ts
it("taipeiInstant treats input as +08:00 and 24:00 as next day 00:00", () => {
  expect(new Date(taipeiInstant("2026-12-03", "19:00")).toISOString()).toBe("2026-12-03T11:00:00.000Z");
  expect(new Date(taipeiInstant("2026-12-03", "24:00")).toISOString()).toBe("2026-12-03T16:00:00.000Z");
});
it("weekdayOf: 2026-12-06 is Sunday (0)", () => expect(weekdayOf("2026-12-06")).toBe(0));
it("timeOptions runs 05:00..24:00 in 30-min steps", () => { const o = timeOptions(); expect(o[0]).toBe("05:00"); expect(o.at(-1)).toBe("24:00"); expect(o).toHaveLength(39); });
it("validateRules rejects bad format, non-30-min, <60 min, same-day overlap, >30 rules; allows back-to-back", …);
// computeSlots：now 固定為 2026-12-01T01:00:00Z（台北 09:00，週二）
it("cuts 19:00–21:30 into 19:00 and 20:00", …);
it("cuts 22:00–24:00 into 22:00 and 23:00", …);           // Review Focus 1
it("drops slots starting before now + 2h", …);             // now 台北 17:30，時段 18:00–21:00 → 只剩 20:00；Review Focus 2
it("uses the Taipei date, not UTC, for 'today'", …);       // now = 2026-12-01T15:30:00Z（台北 12/1 23:30）：from="2026-12-01" 的格子不包含 12/1 白天
it("full-day exception removes the whole day", …);
it("partial exception removes only overlapping slots", …); // 19:30–20:00 拿掉 19:00 這格；Review Focus 3
it("busy ranges remove overlapping slots, back-to-back stays", …);
it("returns slots sorted across days", …);
it("rangeCoveredByRules: inside one rule true, spanning two back-to-back rules true, outside false", …);
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npm test -w @gac/shared -- availability`
Expected: FAIL，原因是找不到模組 `./availability`

- [ ] **Step 3: 依 Interfaces 實作 `availability.ts`**

`computeSlots` 的做法：
1. 從 `from` 到 `to` 逐日處理，取當天 `weekdayOf` 對應的規則。
2. 每段規則從開始時間起，每 60 分鐘產生一格 `[s, s+60m)`，直到 `s+60m <= end`。
3. 過濾掉開始時間 `< now + 120m` 的格子。
4. 過濾掉和例外重疊的格子。整天例外等同 `[00:00, 24:00)`。
5. 過濾掉和 busy 重疊的格子。重疊的定義是半開區間：`a.start < b.end && b.start < a.end`。

`rangeCoveredByRules`：把當天的規則按開始時間排序，首尾相接的合併成一段，再檢查課程是否完整落在其中一段內。

- [ ] **Step 4: 跑測試確認通過**

Run: `npm test -w @gac/shared`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/availability.ts packages/shared/src/availability.test.ts packages/shared/src/index.ts
git commit -m "feat(shared): availability slot computation"
```

---

### Task 2: 時段 repo（api）

**Files:**
- Create: `apps/api/src/coach/availability-repo.ts`
- Test: `apps/api/test/availability-repo.test.ts`

**Interfaces:**
- Consumes：Task 1 的型別、13.1 的 `availabilityRules`、`availabilityExceptions`、`bookings`、`coachStudents`、`coachSettings`、`users`，以及 `getOrCreateCoachSettings`
- Produces（`Db` 型別來自 `../users/repo`）：

```ts
// ConflictBooking 從 @gac/shared import（Task 1）
export function getRules(db: Db, coachUserId: string): Promise<WeeklyRule[]>;                       // 依 weekday、startTime 排序；time 轉成 "HH:MM"
export function replaceRules(db: Db, coachUserId: string, rules: WeeklyRule[], now: Date): Promise<ConflictBooking[]>; // transaction：先刪後插，回傳衝突
export function listExceptions(db: Db, coachUserId: string, today: string): Promise<AvailabilityException[]>; // date >= today，依日期排序
export function addException(db: Db, coachUserId: string, ex: Omit<AvailabilityException, "id">, now: Date): Promise<{ exception: AvailabilityException; conflicts: ConflictBooking[] }>;
export function deleteException(db: Db, coachUserId: string, id: string): Promise<boolean>;      // 不是自己的或不存在 → false
export function getBusy(db: Db, coachUserId: string, fromIso: string, toIso: string, now: Date): Promise<BusyRange[]>; // confirmed + 未過期 pending，和區間重疊
export function getStudentCoach(db: Db, studentUserId: string): Promise<{ coachUserId: string; coachName: string; selfBookingEnabled: boolean } | null>; // 有效綁定；教練是 coach 且未刪除
```

- `time` 欄位從資料庫讀出來是 `"HH:MM:SS"`，要轉成 `"HH:MM"`；`"24:00:00"` 轉成 `"24:00"`。
- `bookings.during` 是 `tstzrange` 字串。在 SQL 裡用 `lower(during)`、`upper(during)` 取值，用 `during && tstzrange($1,$2,'[)')` 判斷重疊。

- [ ] **Step 1: 寫失敗的測試**

```ts
it("replaceRules replaces the whole week and getRules returns HH:MM sorted", …);
it("replaceRules stores and returns 24:00", …);
it("replaceRules returns future student-made bookings outside the new rules, ignores coach-made and past ones", …);
it("listExceptions hides past dates", …);
it("addException returns overlapping future bookings regardless of creator", …);
it("deleteException only deletes the caller's own exception", …);
it("getBusy includes confirmed and unexpired pending, excludes expired pending and cancelled", …); // Review Focus 4
it("getStudentCoach returns null when unlinked or coach deleted", …);
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npm test -w @gac/api -- availability-repo`
Expected: FAIL，原因是找不到模組

- [ ] **Step 3: 依 Interfaces 實作**

衝突判斷用 Task 1 的 `rangeCoveredByRules` 和重疊規則；開始時間 `<= now` 的課不列入衝突。

- [ ] **Step 4: 跑測試確認通過**

Run: `npm test -w @gac/api -- availability-repo`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/coach/availability-repo.ts apps/api/test/availability-repo.test.ts
git commit -m "feat(api): availability rules, exceptions and busy ranges repo"
```

---

### Task 3: 時段 API 與學員空檔 API

**Files:**
- Modify: `packages/shared/src/coach.ts`（新增回應型別）
- Create: `apps/api/src/coach/availability-routes.ts`
- Modify: `apps/api/src/app.ts`（register `availabilityRoutes(deps)`）
- Test: `apps/api/test/availability-routes.test.ts`

**Interfaces:**
- Consumes：Task 1、Task 2 的函式；13.1 `coach/routes.ts` 的 `authenticate` 與 `requireCoach`。這兩個要從 `coach/routes.ts` 抽到 `coach/guards.ts` 共用，不要複製一份。
- Produces（`@gac/shared`）：

```ts
export interface RulesResponse { rules: WeeklyRule[]; conflicts: ConflictBooking[] } // GET 時 conflicts 是 []
export interface ExceptionsResponse { exceptions: AvailabilityException[] }
export interface AddExceptionResponse { exception: AvailabilityException; conflicts: ConflictBooking[] }
export interface MyCoachAvailabilityResponse {
  coach: { name: string; selfBookingEnabled: boolean } | null;
  slots: string[];
}
```


| Method 與路徑 | 權限 | Body / Query | 成功 | 失敗 |
|---|---|---|---|---|
| `GET /coach/availability/rules` | 教練 | — | `RulesResponse` | 403 |
| `PUT /coach/availability/rules` | 教練 | `{ rules: WeeklyRule[] }`（`maxProperties: 1`，比照 13.1 擋多餘欄位） | `RulesResponse` | 403；`validateRules` 不是 `"ok"` 時 400 |
| `GET /coach/availability/exceptions` | 教練 | — | `ExceptionsResponse` | 403 |
| `POST /coach/availability/exceptions` | 教練 | `{ date, startTime?, endTime? }` | `AddExceptionResponse` | 403；400：日期不在今天到 +365 內、只給一個時間、不是 30 分鐘一格、結束時間早於開始時間 |
| `DELETE /coach/availability/exceptions/:id` | 教練 | — | 204 | 403；404 |
| `GET /my-coach/availability` | 已登入 | `?from=YYYY-MM-DD&to=YYYY-MM-DD` | `MyCoachAvailabilityResponse` | 400：`from` 早於今天、`to` 晚於今天 +13、或 `from` 晚於 `to` |

- 「今天」一律用 `taipeiDate(deps.now())`。
- `GET /my-coach/availability` 的處理：
  - 呼叫 `getStudentCoach`，沒有綁定時回 `{ coach: null, slots: [] }`。
  - 教練關閉自行預約時，回 `slots: []`。
  - 其他情況，用該教練的 rules、exceptions，以及 `getBusy(from 00:00, to 24:00)` 跑 `computeSlots`。

- [ ] **Step 1: 寫失敗的測試 `availability-routes.test.ts`**

寫法比照 13.1 的 `coach-routes.test.ts`。`deps.now` 固定為 `2026-12-01T01:00:00Z`。

```ts
it("non-coach gets 403 on every /coach/availability route", …);                   // Review Focus 5
it("PUT rules then GET returns them; invalid rules (overlap, 45-min step) → 400", …);
it("PUT rules with an extra field → 400", …);
it("POST exception full-day and partial; one-sided time → 400; date beyond +365 → 400", …);
it("DELETE another coach's exception → 404", …);
it("GET /my-coach/availability returns coach null when unlinked", …);
it("returns slots for the linked coach within 14 days, minus exceptions and bookings", …);
it("returns empty slots and selfBookingEnabled=false when the coach turned it off", …);
it("rejects from before today and to after today+13 with 400", …);
it("after unlink the student gets coach null (cannot see the old coach)", …);    // Review Focus 5
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npm test -w @gac/api -- availability-routes`
Expected: FAIL，回 404

- [ ] **Step 3: 實作**

先把 guards 抽成 `coach/guards.ts`，13.1 的路由改用它，原有測試要維持通過。接著新增 `availability-routes.ts`，並在 `app.ts` register。

- [ ] **Step 4: 跑全部檢查**

Run: `npm test -w @gac/api && npm test -w @gac/shared && npm run typecheck && npx eslint apps packages && npx prettier --check --ignore-unknown $(git diff --name-only origin/main...HEAD)`
Expected: 全部 PASS。CI 會跑 `prettier --check .`，13.1 曾經因為沒跑 prettier 而失敗。

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src apps/api/src apps/api/test
git commit -m "feat(api): coach availability routes and student availability lookup"
```

---

### Task 4: LIFF 每週時段與例外日編輯

**Files:**
- Modify: `apps/liff/src/coachApi.ts`（新增 5 個函式）
- Create: `apps/liff/src/pages/coach/WeeklyRulesEditor.tsx`、`apps/liff/src/pages/coach/ExceptionsEditor.tsx`
- Modify: `apps/liff/src/pages/coach/CoachSettings.tsx`（把「即將推出」換成兩個編輯器）、`apps/liff/src/theme.ts`
- Test: `apps/liff/src/pages/coach/WeeklyRulesEditor.test.tsx`、`ExceptionsEditor.test.tsx`

**Interfaces:**
- Consumes：Task 3 的型別與路由；shared 的 `timeOptions`、`validateRules`、`weekdayOf`
- `coachApi.ts` 新增的函式：`getRules()`、`saveRules(rules)`（PUT）、`getExceptions()`、`addException({ date, startTime?, endTime? })`、`deleteException(id)`

畫面與文案：

- **每週時段卡片**（標題「每週時段」）
  - 7 列，依序是週一到週日，週日顯示在最後，但存的 `weekday` 仍是 0。
  - 每列：左邊是星期名稱（「週一」…「週日」）；右邊是這天各段時段，每段是「開始 `select` – 結束 `select`」，旁邊有「刪除這段」icon 按鈕，`aria-label` 寫「刪除週一 19:00–22:00」。
  - 每列下方有「＋ 加一段」，按下後新增一段，預設 `19:00`–`22:00`。
  - 卡片底部是主要按鈕「儲存每週時段」。
    - 存檔前先在前端跑 `validateRules`。不通過時顯示「時段有重疊，或短於 1 小時，請調整」，不送出。
    - 存檔成功顯示「已儲存」。
    - 回傳的 `conflicts` 不是空陣列時，顯示提醒卡片：
      - 標題：「以下 N 堂學員自己約的課不在新時段內」
      - 列表每項：「12/3（四）19:00 王小明」
      - 說明：「課程不會自動取消，需要的話請到行程頁處理」
  - 沒有任何時段時，顯示說明「還沒設定時段，學員看不到可以預約的空檔」。
- **例外日卡片**（標題「不開放的日子」）
  - 列出今天以後的例外日，每列是「12/24（四）整天」或「12/24（四）19:00–20:00」，加上「刪除」按鈕。刪除不需要確認，因為可以再加回來。
  - 新增表單：
    - 日期用 `input type="date"`，`min` 是今天，`max` 是今天 +365。
    - 「整天」開關，沿用 13.1 的 switch 樣式；預設開啟。
    - 關閉「整天」時，才顯示開始和結束兩個 `select`。
    - 按鈕「新增」。
  - 新增後如果有衝突的課，用和每週時段相同的提醒卡片，標題改成「這天有 N 堂課受影響」。
- 日期顯示格式統一為 `M/D（週）`，週用一個字，例如「12/3（四）」。

- [ ] **Step 1: 寫失敗的測試**

```ts
// WeeklyRulesEditor.test.tsx（mock coachApi）
it("shows existing rules per weekday with Monday first and Sunday last", …);
it("adds a 19:00–22:00 segment and saves the whole week via saveRules", …);
it("blocks saving overlapping segments with the validation message and does not call saveRules", …);
it("shows the conflicts card after save when conflicts are returned", …);
it("delete button aria-label names weekday and range", …);
// ExceptionsEditor.test.tsx
it("adds a full-day exception and lists it as 「12/24（四）整天」", …);
it("adds a partial exception with times when 整天 is off", …);
it("deletes an exception", …);
it("shows the affected-bookings card when addException returns conflicts", …);
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npm test -w @gac/liff`
Expected: FAIL，在新的測試

- [ ] **Step 3: 依文案與 Interfaces 實作**

- 在 `apps/liff/preview/mock.ts` 補上新 API 的假資料。這個檔案沒有進版控，不要 commit。
- 新的 `select` 和 `input` 外框用 `--color-border-strong`。

- [ ] **Step 4: 跑全部檢查**

Run: `npm test -w @gac/liff && npm run typecheck && npx eslint apps packages && npm run build -w @gac/liff && npx prettier --check --ignore-unknown $(git diff --name-only origin/main...HEAD)`
Expected: 全部 PASS

- [ ] **Step 5: 瀏覽器預覽（由 controller 執行）**

打開 `?page=coach`，切到「設定」分頁，檢查以下幾點：
- 375px 寬時沒有水平捲動。
- 7 列加上多段時段時，排版不會擠在一起。
- 淺色和深色模式的文字都看得清楚。

- [ ] **Step 6: Commit**

```bash
git add apps/liff
git commit -m "feat(liff): weekly availability and exception editors for coaches"
```

---

### Task 5: 交接文件

- [ ] **Step 1: 更新這份計畫的「狀態 / 交接備註 / 下一個 PR 需要知道的事」，commit**

## 部署

- 沒有 migration。依序部署 api、LIFF；bot 沒有變更。
- 必須在 PR #37（13.1）之後部署。

## 狀態

- 已合併：[PR #39](https://github.com/papa-Zhao/gym-assistant-coach/pull/39)，merge commit `9b86a9c`（2026-11-30，GitHub 時間 UTC）。以下是合併前的紀錄。

- 已實作（2026-12-01），分支 `pr13-2-availability`，從 `pr13-1-coach-binding` 開出。#37（13.1）已合併，所以 PR 直接以 `main` 為 base。
- 每個 task 都經過 subagent 實作和獨立審查，LIFF 部分另外用預覽檢查過 375px 寬、淺色和深色模式。
- commit：
  - `c01b553`、`ce027ee`：shared 的空檔計算。
  - `5c3a3ef`：時段 repo。
  - `7f943be`：API。
  - `2a909de`、`f0147a0`：LIFF 編輯器。

## 交接備註

- **shared**（`packages/shared/src/availability.ts`）
  - `addDays` 沿用 `metrics.ts` 原有的版本，沒有另外定義。
  - `validateRules` 除了計畫列的條件，還會擋以下情況：分鐘數 ≥ 60、時間早於 05:00 或晚於 24:00、`weekday` 不在 0–6。
  - `computeSlots` 假設傳入的 rules 已經通過 `validateRules`，不會自己去除重複。
- **api**
  - `requireCoach` 和 `authenticate` 已從 13.1 的 `coach/routes.ts` 抽到 `coach/guards.ts`，兩組路由共用。
  - 學員路由讀取使用者 id 時，用的是 `req.coachSessionUserId`。這個名稱沿用自 guards，看起來像教練專用，其實是一般的 session 使用者 id。
  - `POST /coach/availability/exceptions` 的 body 用 `oneOf` 限定只能是 `{date}` 或 `{date,startTime,endTime}`，多餘欄位會回 400。
  - 每位教練的例外日目前沒有數量上限。
  - `replaceRules` 在交易的第一步用 `pg_advisory_xact_lock(hashtext(coachUserId))`，同一位教練同時存檔會依序執行，不會混在一起。
  - 「衝突的課」只計算 `confirmed`，以及尚未過期的 `pending`；開始時間要晚於現在。
- **LIFF**
  - 新增兩個共用檔案：`ConflictsCard.tsx`（衝突提醒卡片）和 `availabilityFormat.ts`（`12/3（四）` 這類日期標籤，以及 UTC 轉台北時間）。13.4 的教練行程頁可以沿用。
  - 例外日在前端也會檢查結束時間要晚於開始時間，錯誤訊息是「結束時間要晚於開始時間」。
  - 時段段落用 ref 計數器產生的 id 當 key。
  - 每週時段和不開放的日子兩個編輯器，讀取失敗時只顯示錯誤文字和「重新載入」按鈕，不顯示編輯畫面，也不能儲存或新增。這是為了避免把讀取失敗當成空白一週，存檔後蓋掉教練原本的時段。
  - 超過 30 段時，驗證訊息是「最多 30 段時段」。
- **之後再處理的小問題**（審查時記下的 minor）
  - 教練路由對格式錯誤的請求先回 400、後檢查 403，沿用 13.1 的寫法。
  - 例外日沒有數量上限。
  - 有一些邊界情況沒有測試。
  - 日期如果是手動輸入的，前端沒有檢查範圍，只靠伺服器擋。

## 下一個 PR 需要知道的事

- PR 13.3（學員預約）：
  - 學員畫面用 `GET /my-coach/availability` 拿空檔。
  - 預約前，要用 `getStudentCoach` 加上 `computeSlots` 再確認一次該格仍是空檔。即使沒再確認，最後還是由 exclusion constraint 把關。
  - 每堂課的 `during` 是 `[startsAt, startsAt + 60 分鐘)`。
  - `getBusy` 只讀該教練的預約。學員自己在前一位教練那邊約的課不會從 `/my-coach/availability` 扣掉，所以 13.3 要另外扣掉學員自己佔用中的預約，或是把 `bookings_student_no_overlap` 違反的錯誤轉成友善的訊息。
  - 教練代學員建立的 pending 邀請一定要設 `expires_at`，這樣才算佔住時段（`holdsSlot`）。
  - 預約 endpoint 要重新檢查綁定關係、`selfBookingEnabled`，並用同一個 `now` 和 2 小時的提前量再跑一次 `computeSlots`。
- `ConflictBooking` 型別放在 shared。13.4 的教練行程頁可以拿來標示衝突。
