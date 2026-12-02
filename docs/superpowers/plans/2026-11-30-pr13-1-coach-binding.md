# PR 13.1: 教練綁定與教練設定 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 建立約課功能的全部資料表，並讓教練用邀請連結綁定學員、管理學員名單，以及開關「學員可自行預約」。

**Architecture:**
- 一個 migration 建好約課所需的所有資料表，包含 `bookings` 和它的 exclusion constraint。這樣後面的 PR 不用再改 schema。
- api 新增 `coach/` 模組，內容是 repo 加上路由：`/coach/*` 只給教練用，`/join/*` 給學員用，另外讓 `/me` 多回傳 `role`。
- LIFF 新增兩頁：`/join`（學員加入）和 `/coach`（教練頁），教練頁有「行程 / 學員 / 設定」三個分頁。

**Tech Stack:** Fastify 5、Drizzle 0.45 + drizzle-kit、PGlite（測試，需載入 `btree_gist` extension）、React LIFF、vitest。

**Spec:** [docs/superpowers/specs/2026-11-30-coach-booking-design.md](../specs/2026-11-30-coach-booking-design.md)（§6 資料模型、§8 畫面、§9 權限、§11 第 1 項）
**設計稿：** <https://claude.ai/artifact/UiAoNNYwkwB3v2XD3w6AQr>（教練頁用「教練 B」）

## Global Constraints

- 時區一律 `Asia/Taipei`。資料庫存 `timestamptz`，每週規則存星期加當地時間。
- 一位學員同一時間只綁定一位教練：partial unique index `(student_user_id) where unlinked_at is null`。
- 教練不能綁定自己。
- 解除綁定時，雙方之間的 `pending` 改成 `cancelled`（`cancelled_by = 'coach'`），`confirmed` 保留不動。
- `bookings.coach_user_id` 和 `student_user_id` 可以是 null，外鍵設 `on delete set null`；`coach_name`、`student_name` 存顯示名稱快照。`coach_settings`、`coach_students`、`availability_*` 跟著 user `on delete cascade`。
- `/coach/*` 只給 `users.role = 'coach'`，其他人回 `403 { error: "not_allowed" }`。
- 錯誤回應只能用 `ApiError` 裡已有的代碼：`not_allowed`、`not_found`、`conflict`、`bad_request`。
- 新的控制項（輸入框、選項）外框用 `--color-border-strong`，卡片和分隔線用 `--color-border`（PR 12.1 的交接備註）。
- migration 編號原本是 `0015`。PR #36（餐點份數）先合併並用掉 `0015`，所以本 PR 改用 `0016_coach_booking`。PR 11.2（把手）還沒實作，之後改用 `0017`。

## Review Focus

1. **邀請碼重新產生後還在用舊碼**：舊連結要回 404，畫面顯示「這個邀請連結已失效，請向教練索取新的」，不能綁到人。測試放在 Task 2、Task 3。
2. **已綁定 A 教練的學員點了 B 教練的連結**：沒有帶 `replace: true` 時回 409，不能悄悄改綁。帶了之後 A 的綁定填上 `unlinked_at`，A 的待接受邀請改成 `cancelled`。測試放在 Task 2、Task 3。
3. **再點一次同一位教練的連結**：要是 no-op，回 200 和 `alreadyLinked: true`，不能新增第二筆綁定，也不能撞上 unique index 變成 500。測試放在 Task 2。
4. **已刪除帳號的學員**（`status = 'deleted'`，還沒 purge）：不能出現在教練的學員名單。測試放在 Task 2。
5. **一般使用者直接打 `/coach/*`，或用 URL 打開 `/coach` 頁**：API 回 403，頁面顯示「這個頁面只有教練能使用」，不能拋出錯誤或白畫面。測試放在 Task 3、Task 5。

---

### Task 1: Migration、schema 與測試資料庫

**Files:**
- Modify: `apps/api/src/db/schema.ts`（新增 5 張表）
- Create: `db/migrations/0015_coach_booking.sql`（由 drizzle-kit 產生後手動補）、`db/migrations/meta/0015_snapshot.json`、`db/migrations/meta/_journal.json`
- Modify: `apps/api/test/db.ts`（PGlite 載入 btree_gist）
- Test: `apps/api/test/coach-schema.test.ts`

**Interfaces:**
- Produces（Drizzle table 物件，從 `apps/api/src/db/schema.ts` export）：
  - `coachSettings`：`coachUserId` PK → users cascade、`selfBookingEnabled` boolean default true、`inviteCode` text unique not null、`updatedAt`
  - `coachStudents`：`coachUserId`、`studentUserId`，兩者都 → users cascade、`linkedAt` default now、`unlinkedAt` 可為 null。PK 是 `(coachUserId, studentUserId)`。partial unique index `coach_students_one_active_coach` 建在 `(studentUserId) where unlinked_at is null`。check `coach_user_id <> student_user_id`。
  - `availabilityRules`：`id` uuid、`coachUserId` → cascade、`weekday` smallint（check 0–6）、`startTime`、`endTime` time（check `end_time > start_time`）
  - `availabilityExceptions`：`id`、`coachUserId` → cascade、`date` date、`startTime`、`endTime` time，兩者可為 null。check：兩者同時是 null，或者兩者都有值且 `end_time > start_time`。
  - `bookings`：`id`、`coachUserId`、`studentUserId` 可為 null → users `set null`、`coachName`、`studentName` text not null、`during` tstzrange not null、`status` check in (`pending`,`confirmed`,`declined`,`expired`,`cancelled`)、`createdBy` check in (`student`,`coach`)、`expiresAt`、`cancelledBy`（check null 或 in (`student`,`coach`)）、`createdAt`、`updatedAt`、`respondedAt`、`cancelledAt`
- `during` 在 Drizzle 用 `customType<{ data: string }>` 定義，dataType 是 `tstzrange`。

- [ ] **Step 1: 讓測試資料庫支援 btree_gist**

`createTestDb()` 改用 `new PGlite({ extensions: { btree_gist } })`，從 `@electric-sql/pglite/contrib/btree_gist` import。其他測試不能受影響。

- [ ] **Step 2: 寫失敗的測試 `coach-schema.test.ts`**

用 `syncUser` 建立教練 C 和學員 S1、S2，每個 `it` 前清空 `bookings` 與 `coach_students`。

```ts
it("rejects overlapping active bookings for one coach", async () => {
  await insertBooking({ coach: C, student: S1, during: "[2026-12-03 19:00+08,2026-12-03 20:00+08)", status: "confirmed" });
  await expect(insertBooking({ coach: C, student: S2, during: "[2026-12-03 19:30+08,2026-12-03 20:30+08)", status: "pending" }))
    .rejects.toThrow(/bookings_coach_no_overlap/);
});
it("allows overlap when the earlier booking is cancelled/declined/expired", …); // 三種 status 各一次，都插入成功
it("allows back-to-back bookings ([19,20) then [20,21))", …);
it("rejects overlapping active bookings for one student across coaches", …); // 違反 bookings_student_no_overlap
it("allows only one active coach per student", async () => {
  await link(C, S1);
  await expect(link(C2, S1)).rejects.toThrow(/coach_students_one_active_coach/);
  await unlinkRaw(C, S1); // 設定 unlinked_at
  await expect(link(C2, S1)).resolves.toBeDefined();
});
it("rejects a coach linking themself", …); // check coach_students_not_self
it("keeps the other side's booking when a user row is deleted", async () => {
  // 插入 C–S1 的 booking 後 delete users where id = S1
  // 預期 booking 還在，student_user_id 是 null，student_name 不變
});
```

- [ ] **Step 3: 跑測試確認失敗**

Run: `npm test -w @gac/api -- coach-schema`
Expected: FAIL，原因是 relation "bookings" does not exist

- [ ] **Step 4: 在 `schema.ts` 加 5 張表，執行 `npm run db:generate -w @gac/api`，把產生的檔名改成 `0015_coach_booking.sql`**

journal 的 `tag` 要跟著改。Drizzle 無法表達的部分，手動加到 SQL 裡：

- 檔案最前面：`CREATE EXTENSION IF NOT EXISTS btree_gist;--> statement-breakpoint`
- 檔案最後面：

```sql
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_coach_no_overlap"
  EXCLUDE USING gist ("coach_user_id" WITH =, "during" WITH &&)
  WHERE ("status" IN ('pending', 'confirmed'));--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_student_no_overlap"
  EXCLUDE USING gist ("student_user_id" WITH =, "during" WITH &&)
  WHERE ("status" IN ('pending', 'confirmed'));
```

另外，在 `schema.ts` 的 `bookings` 上加註解，說明這兩條 constraint 只存在 SQL 裡，drizzle-kit 下次 generate 不會刪掉它們。

- [ ] **Step 5: 跑測試確認通過，再跑全部 api 測試**

Run: `npm test -w @gac/api`
Expected: 全部 PASS，包含原有的 suite

- [ ] **Step 6: Commit**

```bash
git add apps/api/src/db/schema.ts db/migrations apps/api/test/db.ts apps/api/test/coach-schema.test.ts
git commit -m "feat(api): add coach booking tables with overlap constraints"
```

---

### Task 2: 教練 repo

**Files:**
- Create: `apps/api/src/coach/repo.ts`
- Test: `apps/api/test/coach-repo.test.ts`

**Interfaces:**
- Consumes：Task 1 的 table 物件、`users`
- Produces（全部從 `apps/api/src/coach/repo.ts` export，`db: Db` 是 `../users/repo` 的型別）：
  - `getUserRole(db, userId: string): Promise<"user" | "coach" | "admin" | null>`
  - `getOrCreateCoachSettings(db, coachUserId: string, now: Date): Promise<{ selfBookingEnabled: boolean; inviteCode: string }>`：沒有資料就新增一筆，`ON CONFLICT DO NOTHING` 之後再讀，避免同時請求造成錯誤
  - `setSelfBooking(db, coachUserId: string, enabled: boolean, now: Date): Promise<void>`
  - `rotateInviteCode(db, coachUserId: string, now: Date): Promise<string>`
  - `newInviteCode(): string`：10 個字元，字母表 `ABCDEFGHJKMNPQRSTUVWXYZ23456789`（去掉容易混淆的 0/O/1/I/L），用 `crypto.randomInt` 產生
  - `listStudents(db, coachUserId: string): Promise<{ userId: string; displayName: string; linkedAt: Date }[]>`：只列有效綁定和 `users.status <> 'deleted'` 的學員，依 `linkedAt` 由新到舊；`displayName` 是 null 時顯示「LINE 使用者」
  - `unlinkStudent(db, coachUserId: string, studentUserId: string, now: Date): Promise<boolean>`：在同一個 transaction 裡填 `unlinked_at`，並把雙方之間的 `pending` 改成 `cancelled`（`cancelled_by = 'coach'`、`cancelled_at = now`）。沒有有效綁定時回傳 `false`
  - `findInvite(db, code: string, studentUserId: string): Promise<{ coachUserId: string; coachName: string; currentCoachName: string | null; alreadyLinked: boolean } | null>`：碼不存在、教練已不是 `coach` 或帳號已刪除時回傳 `null`；比對大小寫不敏感，先轉大寫
  - `joinCoach(db, code: string, studentUserId: string, replace: boolean, now: Date): Promise<"linked" | "already_linked" | "needs_replace" | "self" | "not_found">`：在 transaction 裡處理。需要改綁時，舊綁定的處理方式和 `unlinkStudent` 相同（共用同一個內部 helper）

- [ ] **Step 1: 寫失敗的測試 `coach-repo.test.ts`**

```ts
it("creates settings once with selfBookingEnabled=true and a 10-char code", …); // 呼叫兩次，inviteCode 相同
it("newInviteCode uses only the unambiguous alphabet", …);             // 跑 200 次都符合 /^[A-HJKMNP-Z2-9]{10}$/
it("rotateInviteCode invalidates the old code", …);                    // findInvite(舊碼) 回傳 null、findInvite(新碼) 找得到
it("findInvite is case-insensitive", …);
it("joinCoach links, then returns already_linked without a second row", …);
it("joinCoach returns needs_replace when linked elsewhere, and replace=true moves the link and cancels pending invites from the old coach", …);
it("joinCoach returns self when the coach opens their own link", …);
it("findInvite returns null when the inviter is no longer a coach", …); // 把 role 改回 user
it("listStudents hides unlinked and deleted students", …);
it("unlinkStudent cancels pending but keeps confirmed bookings", …);   // 直接插入 pending 與 confirmed 各一筆來測
it("unlinkStudent returns false when there is no active link", …);
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npm test -w @gac/api -- coach-repo`
Expected: FAIL，原因是 Cannot find module '../src/coach/repo'

- [ ] **Step 3: 依上面的 Interfaces 實作 `apps/api/src/coach/repo.ts`**

- [ ] **Step 4: 跑測試確認通過**

Run: `npm test -w @gac/api -- coach-repo`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/coach/repo.ts apps/api/test/coach-repo.test.ts
git commit -m "feat(api): coach settings, invite codes and student links"
```

---

### Task 3: API 路由與共用型別

**Files:**
- Create: `packages/shared/src/coach.ts`（並在 `packages/shared/src/index.ts` export）
- Modify: `packages/shared/src/auth.ts`（`MeResponse` 加 `role`）
- Create: `apps/api/src/coach/routes.ts`
- Modify: `apps/api/src/app.ts`（register `coachRoutes(deps)`）、`apps/api/src/auth/routes.ts`（`/me` 回傳 role）
- Test: `apps/api/test/coach-routes.test.ts`、`apps/api/test/auth.test.ts`（`/me` 的 role）

**Interfaces:**
- Consumes：Task 2 的所有 repo 函式
- Produces（`@gac/shared`）：

```ts
export type UserRole = "user" | "coach" | "admin";
export interface MeResponse { displayName: string; role: UserRole }
export interface CoachSettingsResponse { selfBookingEnabled: boolean; inviteCode: string }
export interface CoachStudent { userId: string; displayName: string; linkedAt: string }
export interface CoachStudentsResponse { students: CoachStudent[] }
export interface JoinPreviewResponse { coachName: string; currentCoachName: string | null; alreadyLinked: boolean }
export interface JoinResponse { result: "linked" | "already_linked" }
```

- 路由（全部使用 `verifyActiveSession`；寫法比照 `profile/routes.ts`，用 `bearerAuth` 加上 `apiErrorHandler`）：

| Method 與路徑 | Body | 成功 | 失敗 |
|---|---|---|---|
| `GET /coach/settings` | — | `CoachSettingsResponse` | 403 `not_allowed` |
| `PATCH /coach/settings` | `{ selfBookingEnabled: boolean }`（`additionalProperties: false`） | `CoachSettingsResponse` | 403、400 |
| `POST /coach/invite-code` | — | `CoachSettingsResponse`（帶新的碼） | 403 |
| `GET /coach/students` | — | `CoachStudentsResponse` | 403 |
| `DELETE /coach/students/:userId` | — | 204 | 403；沒有有效綁定時 404 `not_found` |
| `GET /join/:code` | — | `JoinPreviewResponse` | 404 `not_found`；自己的碼回 403 `not_allowed` |
| `POST /join/:code` | `{ replace?: boolean }` | `JoinResponse` | 404；403（自己的碼）；409 `conflict`（`needs_replace`） |

- `:code` 的格式限制是 `^[A-Za-z0-9]{4,32}$`，不符合就回 400。`:userId` 的格式限制是 uuid。
- `/coach/*` 用 Fastify 的 `preHandler` 檢查 `getUserRole(...) === "coach"`，不是就回 403。

- [ ] **Step 1: 寫失敗的測試 `coach-routes.test.ts`**

測試環境照 `profile-routes.test.ts` 架設，`deps` 用同一套。用 SQL 把教練 C 的 role 改成 `coach`；S1 和 S2 是一般使用者。

```ts
it("GET /coach/settings is 403 not_allowed for a regular user", …);
it("GET /coach/settings returns selfBookingEnabled true and an inviteCode for a coach", …);
it("PATCH /coach/settings toggles selfBookingEnabled and rejects extra fields with 400", …);
it("POST /coach/invite-code returns a new code; GET /join/<old> is then 404", …);
it("GET /join/:code shows coachName and alreadyLinked=false", …);
it("POST /join/:code links; GET /coach/students lists the student", …);
it("POST /join/:code twice returns already_linked", …);
it("POST /join/:code for another coach is 409 conflict, then 200 with { replace: true }", …);
it("POST /join/:code with the coach's own code is 403", …);
it("GET /join/bad!code is 400", …);
it("DELETE /coach/students/:id unlinks and is 404 the second time", …);
it("a coach cannot unlink another coach's student (404)", …);
```

另外在 `auth.test.ts` 加一個測試：`GET /me` 回傳 `{ displayName, role: "user" }`。

- [ ] **Step 2: 跑測試確認失敗**

Run: `npm test -w @gac/api -- coach-routes auth`
Expected: FAIL，`/coach/settings` 回 404

- [ ] **Step 3: 實作 shared 型別、`coachRoutes`，並讓 `/me` 回傳 role（`findById` 要多選出 `role`）**

- [ ] **Step 4: 跑 lint、typecheck 和測試**

Run: `npm run lint && npm run typecheck && npm test -w @gac/api`
Expected: 全部 PASS。LIFF 如果因為 `MeResponse` 多了欄位出現型別錯誤，就在這一步一起修。

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src apps/api/src apps/api/test
git commit -m "feat(api): coach settings, students and join routes; role on /me"
```

---

### Task 4: 資料匯出與隱私權政策

**Files:**
- Modify: `packages/shared/src/export.ts`（`DataExport` 加兩個欄位）、`apps/api/src/users/export.ts`
- Modify: `apps/liff/public/privacy.html`
- Test: `apps/api/test/export.test.ts`

**Interfaces:**
- `DataExport` 新增兩個欄位：
  - `coachLinks: { role: "coach" | "student"; otherName: string; linkedAt: string; unlinkedAt: string | null }[]`：使用者無論是學員還是教練，相關的綁定都列出來
  - `coachSettings: { selfBookingEnabled: boolean; updatedAt: string } | null`：刻意不匯出邀請碼。邀請碼是存取憑證，不是個人資料
- 約課紀錄（`bookings`）由 PR 13.3 加進匯出。

- [ ] **Step 1: 寫失敗的測試**

```ts
it("exports coach links from both sides without the invite code", …);
// 學員的匯出有 { role: "coach", otherName: "<教練名>" }
// 教練的匯出有 { role: "student", … } 以及 coachSettings
// JSON.stringify(export) 不包含 inviteCode
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npm test -w @gac/api -- export`
Expected: FAIL

- [ ] **Step 3: 實作匯出；在 `privacy.html` 蒐集項目的段落加上：「若你加入教練，該教練可看到你的 LINE 顯示名稱與約課紀錄；你的訓練與飲食資料不會分享給教練。」**

- [ ] **Step 4: 跑測試確認通過**

Run: `npm test -w @gac/api -- export`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/export.ts apps/api/src/users/export.ts apps/api/test/export.test.ts apps/liff/public/privacy.html
git commit -m "feat: include coach links in data export; privacy note for coaches"
```

---

### Task 5: LIFF：`/join` 與 `/coach` 頁

**Files:**
- Modify: `apps/liff/src/router.ts`（`Route` 加上 `"join"` 和 `"coach"`）、`apps/liff/src/router.test.ts`、`apps/liff/src/App.tsx`
- Create: `apps/liff/src/coachApi.ts`、`apps/liff/src/pages/Join.tsx`、`apps/liff/src/pages/Join.test.tsx`
- Create: `apps/liff/src/pages/coach/CoachHome.tsx`、`CoachStudents.tsx`、`CoachSettings.tsx`、`CoachHome.test.tsx`
- Modify: `apps/liff/src/theme.ts`（底部分頁列 `.tab-bar` 的樣式）
- Modify: `apps/liff/package.json`（加入 `qrcode@1.5.4` 與 `@types/qrcode`）

**Interfaces:**
- Consumes：Task 3 的 shared 型別與路由
- `coachApi.ts`：每個函式包一層 `apiFetch`，包括 `getMe()`、`getCoachSettings()`、`setSelfBooking(enabled)`、`rotateInviteCode()`、`getCoachStudents()`、`removeStudent(userId)`、`previewJoin(code)`、`join(code, replace)`
- `CoachHome` props：`{ liffId: string; onFatal: (err?: unknown) => void }`。`App` 從 `main.tsx` 已有的 `VITE_LIFF_ID` 傳入 `liffId`；`App` 目前沒有這個 prop，要新增
- `Join` props：`{ code: string | null; onClose: () => void; onFatal: … }`
- 邀請連結：`https://liff.line.me/${liffId}/join?code=${inviteCode}`

畫面依設計稿「教練 B」的元件風格，文案如下：

- **`/coach`**
  - 先呼叫 `getMe()`。如果 `role !== "coach"`，只顯示一張卡片：「這個頁面只有教練能使用」。
  - 底部 `.tab-bar` 有「行程 / 學員 / 設定」三個 `<button>`，選中的那個加 `aria-current="page"`，預設是「學員」。
  - 「行程」分頁：先放一張卡片，文案是「排課與行程即將推出」（PR 13.4 會換掉）。
  - 「學員」分頁：
    - 邀請卡片：放 QR code（`qrcode` 的 `toString(url, { type: "svg" })`，以 `<img src="data:image/svg+xml;...">` 呈現，alt 是「邀請連結 QR code」），下面有「複製邀請連結」按鈕，用 `navigator.clipboard.writeText`，成功時顯示「已複製」，失敗時直接顯示連結文字讓人手動複製。另外有「重新產生連結」按鈕，按下後要用 `ConfirmRow` 確認，確認文案是「舊的連結會失效，已加入的學員不受影響」。
    - 學員名單：每列顯示名稱和「加入於 M/D」，右邊有「移除」按鈕，同樣用 `ConfirmRow` 確認，文案是「移除後他的待接受邀請會一併取消」。
    - 沒有學員時，顯示「還沒有學員，把上面的連結傳給學員吧」。
  - 「設定」分頁：「學員可自行預約」開關，是 `<input type="checkbox" role="switch">` 加上 `<label>`。說明文字是「關閉後，學員只能由你排課」。每週時段的部分放一行「即將推出」（PR 13.2 會換掉）。
- **`/join?code=`**
  - 沒有 code，或 `previewJoin` 回 404：顯示「這個邀請連結已失效，請向教練索取新的」。
  - 回 403：顯示「這是你自己的邀請連結」。
  - `alreadyLinked`：顯示「你已經是 {coachName} 的學員」，下面有「關閉」按鈕。
  - `currentCoachName` 有值：顯示「你目前是 {current} 的學員，要改成 {coachName} 嗎？」，按鈕是「改成 {coachName}」，送出時帶 `replace=true`。下方說明「已確定的課會保留」。
  - 其他情況：顯示「加入 {coachName} 的學員名單」和「加入」按鈕。成功後顯示「加入成功」和「關閉」按鈕。

- [ ] **Step 1: 寫失敗的測試**

```ts
// router.test.ts
it("routes /join and /coach", () => { expect(route("/join")).toBe("join"); expect(route("/x/coach")).toBe("coach"); });
// Join.test.tsx（mock coachApi，寫法比照現有頁面測試）
it("shows the expired message when previewJoin is 404", …);
it("asks to switch coach and sends replace=true", …);
it("shows already-linked state without a join button", …);
// CoachHome.test.tsx
it("shows the coach-only message for role user and does not call coach endpoints", …);
it("lists students and removes one after confirmation", …);
it("copies the invite link https://liff.line.me/<liffId>/join?code=<code>", …);
it("toggles self booking via setSelfBooking(false)", …);
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npm test -w @gac/liff`
Expected: FAIL，在新的測試

- [ ] **Step 3: 依上面的 Interfaces 與文案實作**

- [ ] **Step 4: 跑全部檢查**

Run: `npm run lint && npm run typecheck && npm test && npm run build`
Expected: 全部 PASS

- [ ] **Step 5: 在瀏覽器預覽確認畫面**

`apps/liff/preview/` 沒有進版控，在 `mock.ts` 補上 `/coach/*`、`/join/*` 的假資料，再用 `?` 參數看兩頁。
Expected：
- 寬度 390px 時沒有水平捲動。
- 底部分頁列不會蓋住內容。
- 淺色和深色模式的文字都看得清楚。

- [ ] **Step 6: Commit**

```bash
git add apps/liff package-lock.json
git commit -m "feat(liff): coach page (students, invite, settings) and join page"
```

---

### Task 6: 交接文件

- [ ] **Step 1: 更新這份計畫的「狀態 / 交接備註 / 下一個 PR 需要知道的事」，commit**

## 部署

1. 先在 Neon 開一個 branch 試跑 migration `0016`，確認 `CREATE EXTENSION btree_gist` 有權限執行。沒問題再到正式資料庫（Singapore 專案 `long-darkness-88670332`）執行。
2. 再部署 api 和 LIFF。bot 這次沒有變更。
3. 部署後，手動把三位教練設成教練：

```sql
update users set role = 'coach' where id in (…);
```

## 狀態

- 已合併：[PR #37](https://github.com/papa-Zhao/gym-assistant-coach/pull/37)，merge commit `25559ef`（2026-11-30，GitHub 時間 UTC）。以下是合併前的紀錄。

- 已實作（2026-12-01），分支 `pr13-1-coach-binding`，已開 [PR #37](https://github.com/papa-Zhao/gym-assistant-coach/pull/37)。
  - [PR #36](https://github.com/papa-Zhao/gym-assistant-coach/pull/36) 也叫 13.1，也用 migration `0015`。使用者決定 #36 先合併，所以本分支 rebase 到 #36 之上，migration 改成 `0016_coach_booking`，snapshot 和 journal 也重新產生，`db:generate` 顯示沒有變更。每個 task 都經過 subagent 實作和獨立審查。
- commit 依序如下：
  - `d66b6db`：資料表與兩條重疊限制。
  - `8a0ab95`：教練 repo。
  - `a0f288c`：Task 1 測試的型別修正。
  - `0e57ed7`：邀請碼查詢不重複，以及同時加入時的處理。
  - `29b029c`：API 與 `/me` 回傳 role。
  - `1530b09`：資料匯出與隱私權政策。
  - `af7723e`：LIFF 教練頁與 `/join`。
  - `51000ee`：開關樣式、中文文案空格、錯誤訊息位置。

## 交接備註

- **約課資料表**
  - 全部在 `0016_coach_booking.sql`（原本是 `0015`，因 #36 改號）。`bookings` 的兩條 `EXCLUDE` constraint（`bookings_coach_no_overlap`、`bookings_student_no_overlap`）是手寫加進 SQL 的。
  - 測試用的 PGlite 已在 `apps/api/test/db.ts` 載入 `btree_gist`。
  - Drizzle 會把 PG 錯誤包起來，constraint 名稱要從 `err.cause` 讀。可以參考 `coach-schema.test.ts` 的 `expectConstraint`，或 `coach/repo.ts` 的 `isOneActiveCoachViolation`。
- **`apps/api/src/coach/repo.ts`**
  - `unlinkInTx` 統一處理兩件事：填上 `unlinked_at`，以及把雙方之間的 pending 改成 cancelled。
  - 學員重新加入同一位教練時，舊的那筆 `(coach, student)` 會被復用，用的是 `ON CONFLICT DO UPDATE`；`linked_at` 會更新成新的時間。
  - 同時兩次加入撞到 unique index（23505）時，會回傳 `already_linked` 或 `needs_replace`。這個分支在 PGlite 測不到，因為 PGlite 只有單一連線。
- **帳號刪除與空時段**
  - `requestAccountDeletion` 現在在同一個 transaction 裡，把該使用者（不論是教練或學員）所有有效的綁定填上 `unlinked_at`，並用 `unlinkInTx` 取消雙方之間的 pending 預約（`cancelled_by = 'coach'`）。confirmed 預約不動，可重複呼叫。
  - `findActiveLink` 會略過教練帳號已刪除的綁定，所以 `currentCoachName` 不會顯示已刪除的教練。
  - `bookings` 新增 CHECK `bookings_during_not_empty`（`NOT isempty("during")`），已併入同一個 migration（現在是 `0016_coach_booking`）。
- **API**
  - Fastify 預設的 Ajv 遇到多餘欄位只會默默刪掉，不會報錯。所以 PATCH `/coach/settings` 和 POST `/join/:code` 另外加了 `maxProperties: 1`，多餘欄位會回 400。其他舊路由還是默默刪掉。
  - CORS 多開了 `PATCH`。
  - POST `/join/:code` 一定要帶 JSON body；空 body 加上 JSON content-type 會回 400。
  - `/coach/*` 的權限檢查放在 `preHandler`，在 body 驗證之後才執行。所以一般使用者送了格式錯的 body 會拿到 400，不是 403。
- **LIFF**
  - `App` 新增 `liffId` prop，由 `main.tsx` 傳入。
  - 教練頁的底部分頁列是 `.tab-bar`。開關是 `input[role=switch]`，用 CSS 畫成軌道加圓點。
  - QR code 用 `qrcode@1.5.4`。
  - `apps/liff/preview/` 沒有進版控，裡面有 `?page=coach`、`?page=join&code=…` 的假資料。
- **之後再處理的小問題**（審查時記下的 minor，不影響功能）
  - 簡單的 CHECK constraint 沒有測試。
  - `role` 有兩處未檢查的型別轉型。
  - 匯出的 `coachLinks` 排序沒有次要排序鍵。
  - QR code 產生失敗、`getMe` 失敗、移除失敗時錯誤訊息的位置，這幾條路徑沒有測試。
  - 隱私權政策已提到「約課紀錄」，但預約功能要到 13.3 才上線。

## 下一個 PR 需要知道的事

- PR 13.2（時段）：`availability_rules` 和 `availability_exceptions` 已經建好，不需要再寫 migration。教練頁「設定」分頁裡「即將推出」那一行要換成時段設定。
- PR 13.3（學員預約）：`/bookings` 頁還不存在。學員目前綁定哪位教練，可以從 `coach_students where unlinked_at is null` 查到。13.3 要把 `bookings` 加進資料匯出。
- 寫入 `bookings` 時，要記得填 `coach_name` 和 `student_name` 的快照。這兩欄是 not null。
- PR 11.2（把手）的 migration 改用 `0016`。
- `bookings` 的兩條 exclusion constraint 只存在 SQL 裡。修改 schema 後執行 `db:generate` 時，要檢查產生的 SQL 有沒有想刪掉它們。
- PR 13.3 必須在帳號刪除時取消該使用者 confirmed 的預約（`requestAccountDeletion` 目前只處理 pending）；PR 13.5 要通知另一方。
