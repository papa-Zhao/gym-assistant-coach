# PR 15 教練申請與審核 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 使用者在 LIFF 申請當教練，管理員在 LIFF 審核，結果用 LINE 推播。

**Architecture:** 新表 `coach_profiles`（每人一列的狀態機）與 `users.is_admin`。api 提供申請端與 admin 端兩組路由；通過時在同一 transaction 改 `users.role`。commit 後經 bot 的新 internal 端點推播。

**Tech Stack:** Fastify + Drizzle（api，測試用 PGlite）、React 19 LIFF（vitest + testing-library）、Python FastAPI bot（pytest）。

**Spec:** `docs/superpowers/specs/2026-12-01-coach-application-design.md`

## Global Constraints

- 在從 `main` 開的獨立 worktree 實作，分支 `pr15-coach-application`。主 checkout 可能有別的 session 在用，不要在那裡切分支。spec 和本計畫目前是未追蹤檔案，先複製進 worktree 並當第一個 commit。
- 長度上限：姓名 30、任教場館 50、簡介 500、退回原因 200；先 trim 再檢查，以 code point 計。
- 管理權限只看 `users.is_admin`，每次請求查資料庫。不用 `role = 'admin'`。
- 不升 `CONSENT_VERSION`。不上傳照片。不推播給管理員。
- log 不得含姓名、場館、簡介、退回原因、LINE userId。
- 畫面與訊息文字用繁體中文，照本計畫給的字串。
- 部署順序：migration → bot → api → LIFF。
- 每個 task 結束跑 `npm run typecheck && npm run lint`（bot task 跑 `cd apps/bot && uv run pytest && uv run ruff check .`）。

## Review Focus

1. 管理員看著舊清單時，申請已被退回又重送：按通過不得核准沒看過的內容，要回 409（Task 1、2）。
2. 申請人送出後刪除帳號：清單不顯示，通過回 409，`role` 不變（Task 1）。
3. 只有空白的欄位：回 400，不存空字串（Task 2）。
4. 手動設定的教練（沒有 `coach_profiles` 列）打開 `/apply`：顯示已是教練，不出現表單（Task 1、6）。
5. 送出失敗或 409 時，使用者打好的簡介不能消失（Task 6）。

## 檔案

| 檔案 | 責任 |
|---|---|
| `packages/shared/src/coachApplication.ts`（新） | 型別與長度上限 |
| `apps/api/src/coach-application/{repo,routes,notify}.ts`（新） | 狀態機、路由、推播 |
| `apps/bot/app/{internal,messages}.py` | 推播端點與卡片 |
| `apps/liff/src/applicationApi.ts`、`pages/Apply.tsx`、`pages/AdminApplications.tsx`（新） | 畫面 |

---

### Task 1: Schema、共用型別、repo

**Files:**
- Modify: `apps/api/src/db/schema.ts`、`packages/shared/src/{index,auth}.ts`
- Create: `packages/shared/src/coachApplication.ts`、`apps/api/src/coach-application/repo.ts`、`db/migrations/0019_*.sql`（`npm run db:generate -w @gac/api` 產生）
- Test: `apps/api/test/coach-application-repo.test.ts`

**Interfaces — Produces:**

```ts
// packages/shared/src/coachApplication.ts
export type CoachApplicationStatus = "none" | "pending" | "approved" | "rejected";
export const COACH_APPLICATION_LIMITS = { fullName: 30, gym: 50, intro: 500, rejectReason: 200 } as const;
export interface CoachApplicationInput { fullName: string; gym: string; intro: string }
export interface CoachApplicationResponse {
  status: CoachApplicationStatus;
  application: CoachApplicationInput | null;
  rejectReason: string | null;
}
export interface AdminCoachApplication extends CoachApplicationInput {
  userId: string; displayName: string; submittedAt: string;
}
export interface AdminCoachApplicationsResponse { applications: AdminCoachApplication[] }
// auth.ts: MeResponse 加 isAdmin: boolean
```

```ts
// repo.ts
getApplication(db: Db, userId: string): Promise<CoachApplicationResponse>
submitApplication(db, userId, input: CoachApplicationInput, now: Date): Promise<boolean>   // false = 409
listPending(db): Promise<AdminCoachApplication[]>
reviewApplication(db, args: {
  userId: string; reviewerId: string; submittedAt: Date;
  decision: "approved" | "rejected"; reason: string | null; now: Date;
}): Promise<boolean>   // false = 409
isAdmin(db, userId): Promise<boolean>
```

Schema：`users.isAdmin`（`is_admin` boolean not null default false）；`coachProfiles` 欄位照 spec §4，`user_id` cascade、`reviewed_by` set null、`status` check 限 `pending/approved/rejected`。

規則：
- `getApplication`：`role = 'coach'` 一律 `approved`（有列就帶欄位）；列是 `approved` 但 role 已不是 coach 時回 `none`。
- `submitApplication`：role 是 coach 回 false。upsert，`onConflictDoUpdate` 的條件是 `status <> 'pending'`，沒寫到列回 false。重送清掉 `rejectReason`、`reviewedAt`、`reviewedBy`。
- `listPending`：`pending`、使用者 `status <> 'deleted'`、`submitted_at` 由舊到新；`displayName` 為 null 時用 `LINE 使用者`。
- `reviewApplication`：一個 transaction。更新條件：同 userId、`pending`、`submitted_at = submittedAt`、使用者未刪除。通過時同時 `users.role = 'coach'`。

- [ ] **Step 1: 寫失敗測試**（`createTestDb()` + `syncUser`，寫法同 `test/coach-repo.test.ts`）。案例與斷言：
  - `no row`：`{status:"none", application:null, rejectReason:null}`
  - `manual coach without row`：`status "approved"`、`application null`；`submitApplication` 回 `false`
  - `submit then resubmit while pending`：第一次 `true`、第二次 `false`，內容仍是第一次的
  - `reject then resubmit`：拒絕原因讀得到；重送回 `true`，`status "pending"`、`rejectReason null`
  - `approve`：回 `true`，`users.role === "coach"`；再審一次回 `false`
  - `reject keeps role`：`users.role === "user"`
  - `stale submittedAt`：拒絕、以新時間重送後，用舊 `submittedAt` 通過回 `false`，role 仍 `user`
  - `deleted applicant`：`requestAccountDeletion` 後 `listPending` 不含，通過回 `false`
  - `demoted coach`：通過後手動把 role 改回 `user`，`getApplication` 回 `none`，可重新送出
  - `order`：兩筆待審，舊的在前
  - `isAdmin`：預設 `false`，更新 `is_admin` 後 `true`
- [ ] **Step 2:** `npm test -w @gac/api -- coach-application-repo`，預期 FAIL（找不到模組）。
- [ ] **Step 3:** 改 schema、產生 migration、寫型別與 repo。檢查產生的 SQL 只新增表和欄位。
- [ ] **Step 4:** 同一指令預期 PASS；`npm test -w @gac/api -- coach-schema` 也要 PASS。
- [ ] **Step 5:** commit `feat(api): coach application schema and repo`

---

### Task 2: API 路由

**Files:**
- Create: `apps/api/src/coach-application/routes.ts`
- Modify: `apps/api/src/app.ts`、`apps/api/src/auth/routes.ts`（`GET /me`）、`apps/api/src/users/repo.ts`（`findById` 多回 `isAdmin`）
- Test: `apps/api/test/coach-application-routes.test.ts`

**Interfaces:**
- Consumes: Task 1 的 repo 與型別。
- Produces: `coachApplicationRoutes(deps: AppDeps): FastifyPluginAsync`
  - `GET /coach-application` → 200 `CoachApplicationResponse`
  - `PUT /coach-application` body `CoachApplicationInput` → 200 同上 / 400 / 409 `conflict`
  - `GET /admin/coach-applications` → 200 `AdminCoachApplicationsResponse`
  - `POST /admin/coach-applications/:userId/approve` body `{submittedAt}` → 204 / 409
  - `POST /admin/coach-applications/:userId/reject` body `{submittedAt, reason?}` → 204 / 409
  - 非管理員打 `/admin/*` → 403 `not_allowed`

**我的決定（比 spec 嚴）：** 審核 body 必帶 `submittedAt`，防止核准到沒看過的重送內容。

驗證與路由寫法照 `coach/routes.ts`（JSON schema + `apiErrorHandler`，錯誤用 `coach/guards.ts` 的 `err`，認證用 `bearerAuth` + `verifyActiveSession`）。`userId` 要 `format: "uuid"`，`submittedAt` 要 `format: "date-time"`。字串 trim 後檢查長度；`reason` trim 後空字串存 `null`。

- [ ] **Step 1: 寫失敗測試**（deps 組法同 `test/coach-routes.test.ts`）：
  - 無 token：五個端點都 401
  - 一般使用者、教練打三個 admin 端點：403
  - `PUT` 合法 → 200、`status "pending"`、前後空白已去掉；再 `PUT` → 409
  - `PUT` 400：缺欄位、`"   "`、`fullName` 31 字、`gym` 51 字、`intro` 501 字；剛好上限 → 200
  - admin 清單含 `userId, displayName, fullName, gym, intro, submittedAt`
  - approve → 204，申請人 `GET /me` 的 `role "coach"`，`GET /coach/settings` 200；再 approve → 409
  - reject `reason` 201 字 → 400；合法 → 204，`GET` 讀得到原因
  - 舊 `submittedAt` → 409
  - `GET /me` 回 `isAdmin` true / false
- [ ] **Step 2:** `npm test -w @gac/api -- coach-application-routes`，預期 FAIL（404）。
- [ ] **Step 3:** 實作並在 `buildApp` 註冊。
- [ ] **Step 4:** `npm test -w @gac/api`，預期全部 PASS。
- [ ] **Step 5:** commit `feat(api): coach application and admin review routes`

---

### Task 3: Bot 推播端點

**Files:**
- Modify: `apps/bot/app/internal.py`、`apps/bot/app/messages.py`
- Test: `apps/bot/tests/test_internal.py`、`apps/bot/tests/test_messages.py`

**Interfaces — Produces:**
- `POST /internal/notify/coach-application` body `{lineUserId, result: "approved"|"rejected", reason: string|null}` → 204 / 401 / 400 / 502
- `coach_application_notice(result: str, reason: str | None, liff_id: str) -> Message`
- `_booking_card` 加參數 `path: str = "bookings"`

| result | 標題 / altText | 內文 | 按鈕 | path |
|---|---|---|---|---|
| approved | 你的教練申請通過了 | 現在可以設定時段、邀請學員 | 打開教練頁 | `coach` |
| rejected | 你的教練申請沒有通過 | 原因：{reason}（無原因：可以修改後重新送出） | 修改後重送 | `apply` |

- [ ] **Step 1: 寫失敗測試**：`test_notify_coach_application_401_400_204_502`（仿 `test_notify_booking_endpoint_401_400_204_502`，400 案例含 `result: "other"`、缺 `reason`、`reason` 201 字；502 時 caplog 不含 USER 和原因）；`test_coach_application_notice`（三種情況的標題、內文、URI 結尾 `/coach`、`/apply`）；既有 booking 卡片的 URI 仍結尾 `/bookings`。
- [ ] **Step 2:** `cd apps/bot && uv run pytest tests/test_internal.py tests/test_messages.py`，預期 FAIL。
- [ ] **Step 3:** 實作。端點寫法同 `/notify/booking`。
- [ ] **Step 4:** `uv run pytest && uv run ruff check .`，預期 PASS。
- [ ] **Step 5:** commit `feat(bot): coach application result push`

---

### Task 4: API 審核後推播

**Files:**
- Create: `apps/api/src/coach-application/notify.ts`
- Modify: `apps/api/src/{deps,server}.ts`、`apps/api/src/notify/bot.ts`、`apps/api/src/loadtest/fakes.ts`、`coach-application/routes.ts`，以及所有組 `AppDeps` 的測試（`grep -rl notifyBooking apps/api/src apps/api/test`）
- Test: `apps/api/test/coach-application-routes.test.ts`

**Interfaces:**
- Consumes: Task 3 的端點。
- Produces:
  - `deps.ts`: `type NotifyCoachApplication = (lineUserId: string, notice: { result: "approved" | "rejected"; reason: string | null }) => Promise<void>`；`AppDeps.notifyCoachApplication`
  - `notify/bot.ts`: `createCoachApplicationNotifier(botUrl, audience, opts?)`
  - `coach-application/notify.ts`: `sendCoachApplicationNotice(deps, userId, notice, log): Promise<void>`，永不 throw

逾時用 `notify/deadline.ts`，預設值同 `bookings/notify.ts`（`notifyTimeoutMs ?? 5000`）。失敗只 `log.warn` 錯誤名稱與 `result`。

- [ ] **Step 1: 寫失敗測試**：approve 呼叫一次 `(申請人 lineUserId, {result:"approved", reason:null})`；reject 帶原因；409 時不呼叫；notifier throw 時仍 204 且狀態已寫入；notifier 永不 resolve、`notifyTimeoutMs: 20` 時仍 204。
- [ ] **Step 2:** 跑該測試檔，預期 FAIL。
- [ ] **Step 3:** 實作；只在 `reviewApplication` 回 `true` 後呼叫。
- [ ] **Step 4:** `npm test -w @gac/api && npm run typecheck`，預期 PASS。
- [ ] **Step 5:** commit `feat(api): push coach application result`

---

### Task 5: 匯出、清除、隱私權政策

**Files:**
- Modify: `apps/api/src/users/export.ts`、`packages/shared/src/export.ts`、`apps/liff/public/privacy.html`
- Test: `apps/api/test/export.test.ts`、`apps/api/test/jobs.test.ts`

**Interfaces — Produces:** `DataExport.coachApplication: { status, fullName, gym, intro, rejectReason, submittedAt, reviewedAt } | null`（不含 `reviewedBy`）。

隱私權政策第 2 節清單新增：`教練申請：你填的姓名、任教場館與簡介，僅供管理員審核；刪除帳號時一併刪除。`「最後更新」日期若有就一併改。

- [ ] **Step 1: 寫失敗測試**：匯出含上述七欄且沒有 `reviewedBy`；沒申請時是 `null`；purge 後申請人的 `coach_profiles` 列不在；purge 審核者後，別人的列還在且 `reviewed_by` 為 null。
- [ ] **Step 2:** `npm test -w @gac/api -- export jobs`，預期匯出案例 FAIL。
- [ ] **Step 3:** 實作匯出與政策文字（purge 靠 cascade，不改 `purge.ts`）。
- [ ] **Step 4:** `npm test -w @gac/api && npm test -w @gac/liff`，預期 PASS。
- [ ] **Step 5:** commit `feat: export coach application and note it in privacy policy`

---

### Task 6: LIFF `/apply`

**Files:**
- Create: `apps/liff/src/applicationApi.ts`、`apps/liff/src/pages/Apply.tsx`
- Modify: `apps/liff/src/{router.ts,App.tsx,theme.ts}`（`.field textarea` 比照 `.field input`）
- Test: `apps/liff/src/pages/Apply.test.tsx`、`router.test.ts`

**Interfaces:**
- Consumes: Task 2 端點、Task 1 型別。
- Produces:
  - `getApplication()`、`submitApplication(input)`、`getAdminApplications()`、`approveApplication(userId, submittedAt)`、`rejectApplication(userId, submittedAt, reason)`
  - `<Apply onFatal={(err?: unknown) => void} />`；route `apply`

畫面（spec §6）：載入用 `Skeleton layout="rows"`；標題「申請成為教練」。
- `none` / `rejected`：欄位「姓名」「任教場館」「簡介」（`maxLength` 用共用上限）、說明「這些資料只給管理員審核用，刪除帳號時一併刪除」、按鈕「送出申請」/「重新送出」；任一欄 trim 後為空時停用。`rejected` 上方顯示「申請沒有通過」與原因。
- `pending`：「審核中」＋唯讀內容。
- `approved`：「你已經是教練」＋連到 `/coach` 的「打開教練頁」。
- 送出失敗：保留輸入，顯示 `failureMessage(err, "沒有成功，請稍後再試。")`。409：重新讀取狀態。
- 讀取失敗與 `AuthExpiredError`：`onFatal`。

- [ ] **Step 1: 寫失敗測試**（mock `../applicationApi`，寫法同 `Join.test.tsx`）：四種狀態各顯示什麼；`approved` 且 `application null` 沒有表單；空白欄位時按鈕停用；送出後顯示「審核中」；rejected 帶入舊內容；送出失敗後輸入值不變；409 後呼叫 `getApplication` 兩次；`route("/x/apply") === "apply"`。
- [ ] **Step 2:** `npm test -w @gac/liff -- Apply router`，預期 FAIL。
- [ ] **Step 3:** 實作。
- [ ] **Step 4:** `npm test -w @gac/liff && npm run typecheck`，預期 PASS。
- [ ] **Step 5:** commit `feat(liff): coach application page`

---

### Task 7: LIFF `/admin` 與設定頁入口

**Files:**
- Create: `apps/liff/src/pages/AdminApplications.tsx`
- Modify: `apps/liff/src/{router.ts,App.tsx}`、`pages/Settings.tsx`
- Test: `pages/AdminApplications.test.tsx`、`pages/Settings.test.tsx`、`router.test.ts`

**Interfaces:**
- Consumes: Task 6 的 `applicationApi`、`coachApi.getMe()`。
- Produces: `<AdminApplications onFatal />`；route `admin`

`/admin` 畫面：
- 先 `getMe()`，`isAdmin` 為 false 顯示「沒有權限」，不打 admin 端點。
- 標題「待審核 (N)」；每筆一張 `card`：姓名（LINE：displayName）、場館、簡介（保留換行）、「通過」「退回」。空清單顯示「目前沒有待審核的申請」。
- 按通過：卡內確認「確定通過 {姓名}？」＋「確認通過」「取消」。按退回：「原因（可不填）」輸入框＋「確認退回」「取消」。沿用 `confirm-actions`，不用 `window.confirm`。
- 成功後重新讀清單。409：顯示「這筆已經處理過了」並重讀。其他錯誤：`failureMessage`，卡片保留。送出中停用按鈕。

設定頁：`getMe()` 成功後，在「更多」區塊加列「申請成為教練」（`/apply`，`role !== "coach"`）和「教練審核」（`/admin`，`isAdmin`）。讀取失敗就不顯示，其他列照常。

- [ ] **Step 1: 寫失敗測試**：非管理員看到「沒有權限」且 `getAdminApplications` 沒被呼叫；清單與空狀態；通過要兩次點擊才呼叫 `approveApplication(userId, submittedAt)`；退回帶原因；409 訊息與重讀；一般使用者 / 教練 / 管理員各看到哪些列；`getMe` 失敗時兩列都沒有而「約課」還在；`route("/x/admin") === "admin"`。`Settings.test.tsx` 既有案例要 mock `../coachApi`。
- [ ] **Step 2:** `npm test -w @gac/liff -- AdminApplications Settings router`，預期 FAIL。
- [ ] **Step 3:** 實作。
- [ ] **Step 4:** `npm test && npm run typecheck && npm run lint && npm run build`，預期 PASS。
- [ ] **Step 5:** 在瀏覽器預覽檢查兩個頁面的手機寬度與深色模式；commit `feat(liff): admin review page and settings entries`

---

## 上線後的一次性步驟（由使用者執行）

正式資料庫 migration 完成後，把自己設為管理員：

```sql
UPDATE users SET is_admin = true WHERE id = '<你的 user id>';
```

---

## 狀態

- 已合併：[PR #44](https://github.com/papa-Zhao/gym-assistant-coach/pull/44)，merge commit `e418425`（2026-12-01，GitHub 時間 UTC）。以下是合併前的紀錄。

實作完成（分支 `pr15-coach-application`，7 個 task 加 1 個審查修正），尚未 push、未開 PR。已在瀏覽器以 mock 資料檢查 `/apply`、`/admin`、設定頁（手機寬度、深色與淺色）。尚待：PR、部署（migration → bot → api → LIFF）、設定 `is_admin`、手機實測（申請、通過、退回、兩種推播）。

## 交接備註

- 審核 body 多帶 `submittedAt`，比 spec 嚴。舊清單按通過時，若申請人已重送，回 409。
- `users_role_check` 仍允許 `admin`，但沒有任何地方使用。
- `privacy.html` 新增教練申請一條，但版本日期仍是 2026-10-30：`legal.test.ts` 把它綁在 `CONSENT_VERSION`，而 spec 決定不升版。
- `/admin` 卡片的 React key 是 `userId:submittedAt`，重送後不會沿用舊的確認狀態。
- 已知不穩定的既有測試：`WeeklyRulesEditor` 的「超過 30 段」在 LIFF 全套負載下偶爾超過 5 秒逾時，單獨跑會過；本 PR 未改動它。
- 延後的小問題（審查提出，未修）：
  - 手動設成教練但仍有 pending 申請的人，仍會出現在 `/admin`。
  - 審核成功後重讀清單失敗時，整頁顯示錯誤畫面。
  - `submitted_at` 若被 SQL `now()` 寫入（微秒精度），該申請永遠無法審核。
  - 只有零寬字元的欄位能通過檢查。
  - 非管理員送格式錯誤的 body 時回 400，而不是 403。

## 下一個 PR 需要知道的事

- 管理權限看 `users.is_admin`（`coach-application/repo.ts` 的 `isAdmin`）。`GET /me` 回 `isAdmin`。
- `AppDeps.notifyCoachApplication` 是必填；新增組 `AppDeps` 的測試要帶上。
- bot 的 `_booking_card` 多了 `path` 參數（預設 `bookings`），可重用於其他單按鈕卡片。
- `coach_profiles` 是之後教練公開頁（簡介、專長、地點）的延伸點。現有手動設定的教練沒有列。
