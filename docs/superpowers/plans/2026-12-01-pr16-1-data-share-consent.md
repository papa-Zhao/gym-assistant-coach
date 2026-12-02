# PR 16.1：數據分享授權與訓練目標 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 學員可以開關「分享資料給教練」，並填寫自由文字的訓練目標。隱私權政策與同意版本同步更新。這個 PR 不讓教練讀到任何資料，教練端的讀取在 16.2。

**Architecture:**
- 一個 migration：`coach_students` 加兩個授權時間欄位，新增 `data_share_events`、`data_access_log` 兩張表，`user_profiles` 加 `goal_note`。
- api 新增 `coach/data-share-repo.ts` 和學員端路由 `GET/PUT /my-coach/data-share`。解除綁定（`unlinkInTx`）會撤回授權，重新綁定（`joinCoach`）會清掉授權。
- LIFF「設定」頁新增「分享資料給教練」區塊；個人檔案頁新增「訓練目標」文字欄。

**Tech Stack:** Fastify 5、Drizzle 0.45 + drizzle-kit、PGlite（測試）、React LIFF、vitest；bot 只改常數（Python、pytest）。

**Spec:** [docs/superpowers/specs/2026-12-01-coach-data-program-comments-design.md](../specs/2026-12-01-coach-data-program-comments-design.md)（§6、§7.1、§8、§9、§11 第 1 項）

## Global Constraints

- 「有效授權」＝綁定未解除（`unlinked_at is null`）且 `data_share_granted_at is not null` 且 `data_share_revoked_at is null`。
- 授權預設關閉，只有學員本人能開關。
- 解除綁定時，在同一個 transaction 填 `data_share_revoked_at`，並寫一筆 `revoked` 事件（只在原本是有效授權時寫）。
- 重新綁定同一位教練：`joinCoach` 的 upsert 要把 `data_share_granted_at`、`data_share_revoked_at` 都設成 null。
- `data_share_events`、`data_access_log` 的 `coach_user_id` 用 `on delete set null`，加 `coach_name` 快照（not null）；`student_user_id` 用 `on delete cascade`。
- `goal_note`：最多 200 字，前後空白先去掉；空字串存成 null。
- `CONSENT_VERSION` 升為 PR 合併當天的日期（`YYYY-MM-DD`）。三處必須一致：`packages/shared/src/auth.ts`、`apps/bot/app/settings.py`、`privacy.html` 與 `terms.html` 的「版本」。若 PR 15（教練申請）尚未上線，兩邊用同一個新版本。
- 錯誤代碼只用 `ApiError` 已有的：`not_found`、`bad_request`。
- Migration 編號取當下下一號（目前 `0019`；PR 15 先合併就是 `0020`）。產生後檢查 SQL，不能有刪除 `bookings` exclusion constraint 的語句。
- 不要寫教練端讀取 API，那是 16.2。

## Review Focus

1. **改綁別的教練**：舊教練的授權要撤回並寫 `revoked` 事件；新教練預設沒有授權。測試放 Task 2。
2. **重新綁定同一位教練**：之前開過的授權不能自動恢復。測試放 Task 2。
3. **沒有綁定教練就打 `PUT /my-coach/data-share`**：回 404，不能寫出孤兒事件。測試放 Task 3。
4. **重複開啟（已開又按開）**：不重寫 `data_share_granted_at`，不新增事件。測試放 Task 2。
5. **舊版同意的使用者打開 LIFF**：走現有的重新同意流程，不能白畫面。用現有的 `consent_required` 測試加上新版本驗證，放 Task 5。

---

### Task 1: Migration 與 schema

**Files:**
- Modify: `apps/api/src/db/schema.ts`
- Create: `db/migrations/00NN_data_share.sql`、`db/migrations/meta/00NN_snapshot.json`、更新 `meta/_journal.json`（`npm run db:generate -w @gac/api`）
- Test: `apps/api/test/coach-schema.test.ts`（加案例）

**Interfaces:**
- Produces（從 `schema.ts` export）：
  - `coachStudents` 新欄位 `dataShareGrantedAt`、`dataShareRevokedAt`：`timestamp(..., { withTimezone: true })`，可為 null。
  - `dataShareEvents`：`id` uuid PK、`coachUserId` uuid null → users set null、`coachName` text not null、`studentUserId` uuid not null → users cascade、`event` text check in (`granted`,`revoked`)、`privacyVersion` text not null、`at` timestamptz not null default now。index `(student_user_id, at)`。
  - `dataAccessLog`：`id`、`coachUserId` null → set null、`coachName` not null、`studentUserId` not null → cascade、`resource` text not null、`accessedAt` timestamptz not null default now。index `(student_user_id, accessed_at)`。
  - `userProfiles.goalNote`：text null，check `char_length(goal_note) <= 200`。

- [ ] **Step 1: 寫失敗的測試**（在 `coach-schema.test.ts`）
  - `data_share_events rejects an unknown event`：插入 `event = 'paused'` 會丟錯。
  - `data share rows survive the coach purge`：建立教練、學員，各插一筆事件和存取紀錄，刪除教練的 `users` 列後，兩筆都還在，`coach_user_id` 是 null，`coach_name` 不變。
  - `data share rows go with the student`：刪除學員的 `users` 列後兩筆都消失。
  - `goal_note longer than 200 chars is rejected`。
- [ ] **Step 2:** `npm test -w @gac/api -- coach-schema` → FAIL（欄位或表不存在）。
- [ ] **Step 3:** 改 `schema.ts`，執行 `npm run db:generate -w @gac/api`，檔名改成 `00NN_data_share.sql`（同步 journal 的 tag）。檢查 SQL 只有新增。
- [ ] **Step 4:** `npm test -w @gac/api -- coach-schema` → PASS；`npm run typecheck` 通過。
- [ ] **Step 5:** commit `feat(db): data share consent, access log and goal note`

### Task 2: 授權 repo 與綁定生命週期

**Files:**
- Create: `apps/api/src/coach/data-share-repo.ts`
- Modify: `apps/api/src/coach/repo.ts`（`unlinkInTx`、`joinCoach`）
- Modify: `packages/shared/src/coach.ts`
- Test: `apps/api/test/data-share-repo.test.ts`

**Interfaces:**
- Consumes: Task 1 的 table；`Tx`、`Db` 型別（`coach/repo.ts`、`users/repo.ts`）；`CONSENT_VERSION`。
- Produces:
  - `packages/shared/src/coach.ts`：
    ```ts
    export interface DataShareStatus {
      /** null when the student has no active coach. */
      coach: { name: string } | null;
      granted: boolean;
      /** ISO; null unless granted. */
      grantedAt: string | null;
    }
    export interface DataShareInput { granted: boolean }
    ```
  - `data-share-repo.ts`：
    - `getDataShare(db: Db, studentUserId: string): Promise<DataShareStatus>`
    - `setDataShare(db: Db, studentUserId: string, granted: boolean, now: Date): Promise<DataShareStatus | null>`，沒有有效綁定時回 null。
    - `hasActiveGrant(db: Db | Tx, coachUserId: string, studentUserId: string): Promise<boolean>`（16.2 用）
    - `revokeInTx(tx: Tx, coachUserId: string, studentUserId: string, now: Date): Promise<void>`：只在有效授權時填 `revoked_at` 並寫 `revoked` 事件。

規則：
- 開啟：`granted_at = now`、`revoked_at = null`，寫 `granted` 事件（`privacy_version = CONSENT_VERSION`，`coach_name` 取教練目前的 `display_name`，null 時用 `"LINE 使用者"`）。已是有效授權則什麼都不做。
- 關閉：呼叫 `revokeInTx`。本來就沒開則什麼都不做。
- 整個 `setDataShare` 在一個 transaction 裡，鎖住該綁定列（`for update`），避免連點產生兩筆事件。
- `unlinkInTx` 在更新 `unlinked_at` 之前呼叫 `revokeInTx`。`joinCoach` 的 `onConflictDoUpdate.set` 加上兩個授權欄位設 null。

- [ ] **Step 1: 寫失敗的測試 `data-share-repo.test.ts`**
  - `defaults to not granted`：綁定後 `getDataShare` → `{ coach: { name: "Coach" }, granted: false, grantedAt: null }`。
  - `no coach`：沒綁定 → `{ coach: null, granted: false, grantedAt: null }`；`setDataShare` 回 null，`data_share_events` 沒有列。
  - `grant then revoke writes two events`：事件依序是 `granted`、`revoked`，`privacy_version` 都等於 `CONSENT_VERSION`；`hasActiveGrant` 依序 true、false。
  - `granting twice is a no-op`：第二次不改 `grantedAt`，事件仍只有 1 筆。
  - `coach removing the student revokes`：`unlinkStudent` 後 `hasActiveGrant` false，最後一筆事件是 `revoked`。
  - `switching coach revokes the old one`：`joinCoach(..., replace: true)` 換到 c2 後，舊教練最後事件 `revoked`；`getDataShare` 顯示 c2 且 `granted: false`。
  - `relinking the same coach starts unshared`：授權 → 移除 → 用同一邀請碼重新加入 → `granted: false`、`hasActiveGrant` false。
  - `account deletion revokes`：`requestAccountDeletion(student)` 後 `hasActiveGrant` false。
  - `unlink without a grant writes no event`。
- [ ] **Step 2:** `npm test -w @gac/api -- data-share-repo` → FAIL。
- [ ] **Step 3:** 實作上述介面與 `unlinkInTx`、`joinCoach` 修改。
- [ ] **Step 4:** `npm test -w @gac/api` 全部 PASS（`coach-repo`、`users-repo` 的既有測試不能壞）。
- [ ] **Step 5:** commit `feat(api): student data share consent with revoke on unlink`

### Task 3: 學員端路由與訓練目標 API

**Files:**
- Create: `apps/api/src/coach/data-share-routes.ts`，在 `apps/api/src/app.ts` 註冊
- Modify: `apps/api/src/profile/routes.ts`、`apps/api/src/profile/repo.ts`
- Modify: `packages/shared/src/targets.ts` 或 `profile.ts`（`ProfileResponse.profile` 加 `goalNote: string | null`）
- Test: `apps/api/test/data-share-routes.test.ts`、`apps/api/test/profile-routes.test.ts`（加案例）

**Interfaces:**
- Consumes: Task 2 的 `getDataShare`、`setDataShare`、`DataShareStatus`、`DataShareInput`。
- Produces:
  - `GET /my-coach/data-share` → 200 `DataShareStatus`
  - `PUT /my-coach/data-share` body `DataShareInput`（`required: ["granted"]`、`maxProperties: 1`、`additionalProperties: false`）→ 200 `DataShareStatus`；沒有有效綁定 → 404 `not_found`
  - 驗證沿用 `verifyActiveSession` 的 `bearerAuth`，不需要教練身分。CORS 已允許 `PUT`。
  - `PUT /profile` body 新增可選欄位 `goalNote: string | null`（`maxLength: 200`）。沒帶這個欄位時保留原值（不要清掉）。`saveProfile(db, userId, input, today)` 的 `input` 型別加 `goalNote?: string | null`。
  - `GET /profile` 的 `profile.goalNote` 回傳字串或 null。

- [ ] **Step 1: 寫失敗的測試**
  - `data-share-routes.test.ts`：未登入 401；沒綁定時 GET 回 `coach: null`、PUT 回 404；綁定後 PUT `{ granted: true }` 回 `granted: true` 且 `grantedAt` 是 ISO；多帶欄位 `{ granted: true, x: 1 }` 回 400；`granted: "yes"` 回 400。
  - `profile-routes.test.ts`：PUT 帶 `goalNote: "  三個月深蹲 100kg  "` → GET 得 `"三個月深蹲 100kg"`；帶 `""` → null；201 字 → 400；之後 PUT 不帶 `goalNote` → 原值保留。
- [ ] **Step 2:** `npm test -w @gac/api -- data-share-routes profile-routes` → FAIL。
- [ ] **Step 3:** 實作。
- [ ] **Step 4:** 同指令 PASS；`npm run typecheck` 通過。
- [ ] **Step 5:** commit `feat(api): data share routes and goal note on profile`

### Task 4: LIFF 畫面

**Files:**
- Create: `apps/liff/src/pages/DataShareCard.tsx`、`apps/liff/src/pages/DataShareCard.test.tsx`
- Modify: `apps/liff/src/pages/Settings.tsx`、`apps/liff/src/coachApi.ts`、`apps/liff/src/pages/Profile.tsx`、`apps/liff/src/pages/Profile.test.tsx`

**Interfaces:**
- Consumes: Task 3 的路由與型別。
- Produces: `coachApi.ts` 新增 `getDataShare(): Promise<DataShareStatus>`、`setDataShare(granted: boolean): Promise<DataShareStatus>`。

- [ ] **Step 1: 設計稿**：用 Artifact 做一頁手機畫面稿，內容是 (a) 設定頁的分享區塊（關閉、確認、開啟三種狀態），(b) 個人檔案頁的訓練目標欄。沿用 `packages/shared/src/tokens.ts`、`.card`、`.row`、`input[role=switch]`（同 `CoachSettings.tsx`）。**等使用者確認後才往下做。**
- [ ] **Step 2: 寫失敗的測試 `DataShareCard.test.tsx`**
  - 沒有教練：整個區塊不顯示。
  - 有教練、未開啟：顯示「分享資料給 {教練名}」，開關是關的。
  - 打開開關：先顯示說明與「確定分享」「取消」，按確定才呼叫 `setDataShare(true)`；按取消不呼叫。
  - 關閉開關：直接呼叫 `setDataShare(false)`，不需確認。
  - API 失敗：開關回到原狀態，顯示「沒有成功，請稍後再試。」
- [ ] **Step 3:** 實作 `DataShareCard`，放進 `Settings.tsx`「我的資料」卡片下方。確認說明文字（定稿）：

  > 開啟後，{教練名}可以看到你的個人檔案與訓練目標、身體數據、訓練紀錄、已確認的飲食紀錄與照片，包含開啟前的紀錄。教練不能修改你的資料。你可以隨時關閉；解除綁定或改綁其他教練時會自動關閉。

- [ ] **Step 4:** 個人檔案頁在「目標」選項下方加 `<textarea maxLength={200}>`，標籤「訓練目標（選填）」，placeholder「例如：三個月後深蹲 100 公斤」。`Profile.test.tsx` 加案例：輸入後送出的 body 含 `goalNote`。
- [ ] **Step 5:** `npm test -w @gac/liff` PASS；`npm run lint && npm run typecheck`。
- [ ] **Step 6:** 用 `apps/liff/preview/` 的假資料在瀏覽器預覽，截圖給使用者看三種狀態。
- [ ] **Step 7:** commit `feat(liff): data share toggle in settings and goal note on profile`

### Task 5: 隱私權政策、同意版本、資料匯出

**Files:**
- Modify: `apps/liff/public/privacy.html`、`apps/liff/public/terms.html`（只改版本）、`apps/liff/src/legal.test.ts`
- Modify: `packages/shared/src/auth.ts`、`apps/bot/app/settings.py`
- Modify: `packages/shared/src/export.ts`、`apps/api/src/users/export.ts`、`apps/api/test/export.test.ts`

**Interfaces:**
- Produces（`DataExport` 新增欄位）：
  ```ts
  /** As a student: every time sharing was turned on or off. */
  dataShareEvents: { coachName: string; event: "granted" | "revoked"; privacyVersion: string; at: string }[];
  /** As a student: each time a coach opened your data. Empty until coaches can read it. */
  dataAccessLog: { coachName: string; resource: string; accessedAt: string }[];
  ```
  `profile` 物件加 `goalNote`。

- [ ] **Step 1: 寫失敗的測試**
  - `legal.test.ts` 的 `privacy.html` 清單加 `"存取紀錄"`、`"隨時關閉"`；加一條 `not.toContain("不會分享給教練")`。
  - `export.test.ts`：授權再撤回後匯出，`dataShareEvents` 有 2 筆、`coachName` 正確；`profile.goalNote` 等於存入值；`dataAccessLog` 插一筆後出現在匯出。
- [ ] **Step 2:** `npm test -w @gac/liff -- legal` 與 `npm test -w @gac/api -- export` → FAIL。
- [ ] **Step 3: 改 `privacy.html`**（定稿文字）
  - 第 2 節「教練綁定」那一項改成：
    > 教練綁定：若你加入教練，該教練可看到你的 LINE 顯示名稱與約課紀錄。你另外開啟「分享資料給教練」後，該教練還可以看到你的個人檔案與訓練目標、身體數據、訓練紀錄、已確認的飲食紀錄與照片（包含開啟前的紀錄），但不能修改。你可以隨時關閉；解除綁定或改綁其他教練時會自動關閉。教練每次查看都會留下存取紀錄，會包含在資料匯出中。
  - 第 2 節「個人檔案」那一項加上「訓練目標說明」。
  - 第 4 節「利用對象」改成：
    > 利用對象：營運者、上述代為處理的服務供應商，以及你主動綁定並開啟分享的教練。我們不會出售你的資料，也不會提供給其他人，法律要求時除外。
- [ ] **Step 4:** `CONSENT_VERSION` 在 `auth.ts`、`settings.py`、兩個 html 的「版本」改成合併當天日期。
- [ ] **Step 5:** 改匯出。
- [ ] **Step 6:** 全部驗證：
  ```bash
  npm run lint && npm run typecheck && npm test && npm run build
  ```
  ```bash
  cd apps/bot && uv run ruff check . && uv run ruff format --check . && uv run pytest
  ```
  Expected：全部通過（`consent-version.test.ts` 驗證 bot 與 shared 一致）。
- [ ] **Step 7:** commit `feat: privacy policy and consent version for coach data sharing; export consent history`

### Task 6: 交接文件

- [ ] **Step 1:** 在這份計畫結尾填「狀態 / 交接備註 / 下一個 PR 需要知道的事」，commit。

## 部署

1. 先部署 migration，再部署 api 和 bot（`deploy.yml` 會一起部署）。api 和 bot 的 `CONSENT_VERSION` 不一致的那幾分鐘，使用者按舊同意卡片會被要求重新同意，不會壞資料。
2. LIFF 最後部署。
3. 上線後用測試帳號確認：開 LIFF 會被要求重新同意；設定頁開關能開能關；資料匯出有兩筆事件。

部署 api 與 LIFF 之間的幾分鐘，使用者會被要求同意新版本，但 LIFF 上的政策頁還是舊文字；建議在低流量時段部署。

## 狀態

- 已合併：[PR #45](https://github.com/papa-Zhao/gym-assistant-coach/pull/45)，merge commit `f2640f4`（2026-12-01，GitHub 時間 UTC）。以下是合併前的紀錄。

實作完成（分支 `pr16-1-data-share`），已合併 `origin/main`（含 PR 15 教練申請，PR #44），尚未開 PR、尚未部署。Migration 已改為 `0020_data_share`。

## 交接備註

與原計畫不同之處：

- 新增 `PUT /profile/goal-note`（body `{ goalNote: string | null }`）。原因：`PUT /profile` 會清掉手動熱量目標，「保留目前目標」和「儲存調整」無法只靠它存訓練目標。
- `goalNote` 含 U+0000 回 400。
- LIFF 畫面照使用者確認的設計稿調整：按「確定分享」成功前開關維持關；確認說明改條列；卡片標題「教練」；訓練目標欄移到儲存按鈕上方，加提示與字數。
- 授權狀態讀取失敗時，分享卡片仍顯示並提示「讀取失敗，請稍後再試。」。

合併前要確認：

- `CONSENT_VERSION` 目前是 `2026-12-01`，四處一致。合併日較晚就要改四處（`auth.ts`、`settings.py`、`privacy.html`、`terms.html`）。PR 15 沒有升版（`main` 仍是 `2026-10-30`），所以本 PR 升版後，使用者重新同意時會一併看到 PR 15 新增的「教練申請」條目。
- PR 15 已合併：它用了 migration `0019_coach_application`，本 PR 改為 `0020_data_share`（在 `main` 的 schema 上重新產生，SQL 與原本相同、只新增）。`privacy.html`、`users/export.ts`、匯出型別與測試已保留兩邊內容。
- 隱私權政策「使用目的」已加上分享給教練（使用者 2026-12-01 同意）；政策仍沒說教練刪帳號後，學員紀錄仍保留教練名稱。

已知但沒處理：

- 教練和學員同一瞬間刪帳號可能 deadlock（一方回 500，重試即可）。
- `data_share_events`、`data_access_log` 沒有 `coach_user_id` 索引。
- 已有檔案的使用者改了基本資料後按「儲存調整」，基本資料不會存（本 PR 之前就如此）。
- 分享卡片的提示訊息是連同文字一起掛載，部分螢幕閱讀器可能不朗讀。
- api 的 booking-notify 逾時測試在全套測試負載下偶爾失敗（本 PR 之前就有）。

## 下一個 PR 需要知道的事

- 16.2 用 `hasActiveGrant(db, coachUserId, studentUserId)` 檢查授權，每次讀取用 `data_access_log` 記一筆，`coach_name` 存當下顯示名稱。目前沒有任何程式寫入 `data_access_log`，而隱私權政策已承諾會記錄。
- 政策寫的是「已確認的飲食紀錄」，教練端不可顯示草稿。
- `data_share_events.privacy_version` 記的是開關當下的 `CONSENT_VERSION`。
