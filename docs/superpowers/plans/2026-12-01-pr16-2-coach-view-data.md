# PR 16.2：教練看學員數據 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 學員開啟分享後，教練在 LIFF `/coach` 的「學員」分頁點進單一學員，唯讀看到概況、訓練歷史、已確認的飲食。每次讀取寫一筆 `data_access_log`。

**Architecture:**
- api 新增 `coach/student-data-repo.ts`（存取判斷、存取紀錄、教練版的一日飲食）與 `coach/student-data-routes.ts`（三條 `GET /coach/students/:studentId/...`）。資料讀取沿用學員端的 repo 函式（`getProfile`、`listMetrics`、`weekStats`、`listFinishedSessions`），不共用學員端路由。
- `GET /coach/students` 每列多一個 `dataShared`。
- LIFF：`CoachHome` 的學員分頁加「學員詳細」畫面，分「概況／訓練／飲食」三個子分頁（課表、備註在 16.3、16.4 再加）。訓練紀錄卡片從 `WorkoutHistory.tsx` 抽出共用。

**Tech Stack:** Fastify 5、Drizzle 0.45、PGlite（測試）、React LIFF、vitest。沒有 migration。

**Spec:** [docs/superpowers/specs/2026-12-01-coach-data-program-comments-design.md](../specs/2026-12-01-coach-data-program-comments-design.md)（§2 反目標、§7.1、§7.2、§8、§10、§11 第 2 項、§12）。前一個 PR：[2026-12-01-pr16-1-data-share-consent.md](2026-12-01-pr16-1-data-share-consent.md)。

## Global Constraints

- 授權判斷只用 `hasActiveGrant`（`coach/data-share-repo.ts`）的同一套條件；不要另寫 SQL 條件。
- 路由順序：`coachOnly`（不是教練 → 403 `not_allowed`）→ 不是自己目前的學員（沒有 `unlinked_at is null` 的綁定，或學員 `status = 'deleted'`）→ 404 `not_found` → 綁定但沒有有效授權 → 403 `not_allowed` → 讀資料 → 寫存取紀錄 → 200。
- 存取紀錄：每個成功（200）的請求寫一筆（spec §12：不合併）。404、403、400 不寫。`coach_name` 存教練當下的 `display_name`，null 時用 `FALLBACK_NAME`。`resource` 值固定為：`overview`、`workouts`、`meals:YYYY-MM-DD`。存取紀錄寫入失敗 → 讓請求失敗（500），不能讀了不記。
- 飲食只回 `status = 'confirmed'`，草稿一律不回（政策寫「已確認的飲食紀錄」）。照片只簽 `meal_photos.expires_at > now` 的，簽名失敗回 `photoUrl: null` 並 `req.log.warn`（沿用 `meal_photo_sign_failed` 事件名，不記內容）。
- 年齡用 `ageOn(birthYear, today)`（`packages/shared/src/targets.ts`，目前未 export，改成 export）。教練端不回 `birthYear`。
- 不寫任何會改學員資料的路由；教練端路由只有 `GET`。
- Log 不記學員健康數據或飲食內容。
- 錯誤代碼只用 `ApiError` 已有的：`not_found`、`not_allowed`、`bad_request`。
- 學員端 `workout_sessions.note` 沒有任何寫入路徑（全 repo 都沒用到），所以 spec §7.2 的「備註」這一版不做，交接備註寫明。（我的決定）

## Review Focus

1. **學員在教練看畫面時關掉分享**：下一次請求回 403，LIFF 要切到「學員尚未開啟分享」畫面，不能白畫面或跳錯誤頁。測試放 Task 4。
2. **學員已申請刪除帳號（`status = 'deleted'`，綁定已解除）**：三條路由都回 404，不寫存取紀錄。測試放 Task 2。
3. **飲食日期是未來或很久以前**：回 200 和空陣列，仍寫存取紀錄；格式錯（`2026-13-40`、`abc`）回 400 不寫紀錄。測試放 Task 2。
4. **照片簽名服務掛掉**：該餐 `photoUrl: null`，其餘照常回 200。測試放 Task 2。
5. **改綁後的前任教練**：學員改綁 c2 後，c1 打三條路由都 404（不是 403），而且 `GET /coach/students` 不再列出。測試放 Task 1（repo 層矩陣）與 Task 2。

---

### Task 1: 共用型別、學員清單的分享狀態、存取判斷與紀錄

**Files:**
- Modify: `packages/shared/src/coach.ts`、`packages/shared/src/targets.ts`（export `ageOn`）
- Modify: `apps/api/src/coach/repo.ts`（`listStudents`）、`apps/api/src/coach/routes.ts`（回傳 `dataShared`）
- Create: `apps/api/src/coach/student-data-repo.ts`
- Test: `apps/api/test/student-data-repo.test.ts`、`apps/api/test/coach-routes.test.ts`（加案例）

**Interfaces:**
- Consumes: `hasActiveGrant`、`activeGrant` 條件（`data-share-repo.ts`；若要共用 SQL 條件，從該檔 export `activeGrant`，不要複製）；`dataAccessLog` table；`FALLBACK_NAME`、`Tx`。
- Produces:
  - `packages/shared/src/coach.ts`：
    ```ts
    export interface CoachStudent {
      userId: string;
      displayName: string;
      linkedAt: string;
      /** The student has an active data share grant to this coach. */
      dataShared: boolean;
    }
    export interface CoachStudentOverview {
      displayName: string;
      /** null when the student has not filled in the profile. */
      profile: {
        sex: Sex;
        age: number;
        heightCm: number;
        weightKg: number;
        activityLevel: ActivityLevel;
        goal: Goal;
        goalNote: string | null;
      } | null;
      targets: Targets | null;
      metrics: BodyMetricsResponse;
      week: WeekStats;
    }
    export interface CoachStudentMealsDay {
      date: string;
      /** Confirmed meals only, same order as the student's own day view. */
      meals: MealDetail[];
      /** Sum of the confirmed meals. */
      consumed: Nutrition;
    }
    ```
  - `student-data-repo.ts`：
    - `studentAccess(db: Db, coachUserId: string, studentUserId: string): Promise<"none" | "linked" | "granted">`：`none` ＝沒有有效綁定或學員 `status = 'deleted'`。
    - `logAccess(db: Db, coachUserId: string, studentUserId: string, resource: string, now: Date): Promise<void>`
    - `listConfirmedMeals(db: Db, studentUserId: string, date: string, now: Date): Promise<{ meals: (Meal & { photoKey: string | null })[]; consumed: Nutrition }>`：只取 confirmed，排序與 `listDayMeals` 相同，`photoKey` 是最新一張 `expires_at > now` 的照片，沒有則 null。照片 key 用一個查詢批次取，不要每餐一查。
  - `listStudents` 每列多 `dataShared: boolean`（同一個查詢算出來，不要逐列呼叫 `hasActiveGrant`）。

- [ ] **Step 1: 寫失敗的測試 `student-data-repo.test.ts`**（PGlite，用 `syncUser`、`joinCoach`、`setDataShare`、`unlinkStudent`、`requestAccountDeletion` 建狀態）
  - `access matrix`：逐一斷言 `studentAccess(c1, s)`：
    - 未綁定 → `"none"`
    - 綁定未授權 → `"linked"`
    - 已授權 → `"granted"`
    - 已撤回 → `"linked"`
    - 教練移除學員 → `"none"`
    - 學員改綁 c2 → c1 `"none"`、c2 `"linked"`
    - 別的教練 c3（從未綁定）→ `"none"`
    - 學員 `requestAccountDeletion` → `"none"`
  - `logAccess snapshots the coach name`：寫一筆後，`data_access_log` 的 `coach_name = "Coach"`、`resource = "overview"`、`accessed_at = NOW`；教練 `display_name` 為 null 時存 `"LINE 使用者"`。
  - `confirmed meals only`：同一天一筆 confirmed、一筆 draft → 只回 confirmed 那筆；`consumed` 只算它。
  - `expired photo is left out`：一餐有一張 `expires_at` 已過的照片 → `photoKey: null`；另一餐有未過期照片 → 回該 key；同一餐兩張未過期 → 回較新的。
- [ ] **Step 2:** `coach-routes.test.ts` 加：`GET /coach/students` 授權後該列 `dataShared: true`，撤回後 `false`。
- [ ] **Step 3:** `npm test -w @gac/api -- student-data-repo coach-routes` → FAIL。
- [ ] **Step 4:** 實作上述介面；export `ageOn`。
- [ ] **Step 5:** 同指令 PASS；`npm run typecheck` 通過（LIFF 端 `CoachStudent` 新欄位造成的測試資料型別錯誤一併補 `dataShared`）。
- [ ] **Step 6:** commit `feat(api): coach access check, access log and share status on the student list`

### Task 2: 教練讀取路由

**Files:**
- Create: `apps/api/src/coach/student-data-routes.ts`，在 `apps/api/src/app.ts` 註冊（同 `coachRoutes` 的方式）
- Modify: `apps/api/src/metrics/routes.ts`（export `querySchema` 的 `days` 定義以共用）、`apps/api/src/workouts/session-routes.ts`（export `historySchema` 的 `before` 定義以共用）
- Test: `apps/api/test/student-data-routes.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `studentAccess`、`logAccess`、`listConfirmedMeals`、型別；`coachGuards`、`err`；`getProfile`、`listMetrics`、`weekStats`、`weekRange`、`listFinishedSessions`、`WORKOUT_HISTORY_PAGE_SIZE`；`deps.photoStore.signedUrl`。
- Produces:
  - `GET /coach/students/:studentId/overview?days=7|30|90`（預設 30）→ `CoachStudentOverview`；`resource = "overview"`
  - `GET /coach/students/:studentId/workouts?before=<ISO>` → `WorkoutHistoryPage`；`resource = "workouts"`
  - `GET /coach/students/:studentId/meals?date=YYYY-MM-DD`（預設台北今天）→ `CoachStudentMealsDay`；`resource = "meals:<date>"`
  - `CoachStudentOverview`（`packages/shared/src/coach.ts`）加兩個欄位（使用者 2026-12-01 決定採用設計稿建議第 5 點）：
    ```ts
    /** performed_on of the newest finished session; null when none. */
    lastWorkoutOn: string | null;
    /** eaten_on of the newest confirmed meal; null when none. Drafts never count. */
    lastMealOn: string | null;
    ```
  - `studentId` 用 `format: "uuid"`，querystring `additionalProperties: false`。
  - 共用一個 preHandler（或 helper）做 404／403 判斷，三條路由不各自重寫。

- [ ] **Step 1: 寫失敗的測試 `student-data-routes.test.ts`**（deps 寫法照 `data-share-routes.test.ts`；`photoStore` 用可控制的假物件：`signedUrl(key)` 回 `https://signed/${key}`，可切換成丟錯）
  - **權限矩陣**（三條路由都跑，用 `it.each`）：
    - 學員本人打 → 403（不是教練）
    - 教練打未綁定學員 → 404
    - 綁定未授權 → 403 `{ error: "not_allowed" }`
    - 已授權 → 200
    - 已撤回 → 403
    - 移除後 → 404
    - 改綁 c2 後 c1 → 404
    - 學員已申請刪除帳號 → 404
    - 每種非 200 的情況，`data_access_log` 沒有新增列。
  - `writes one access row per request`：已授權時三條各打一次 → 3 列，`resource` 依序 `overview`、`workouts`、`meals:2026-12-01`，`coach_name = "Coach"`。
  - `overview`：學員有個人檔案（`birthYear: 1996`、`goalNote: "三個月深蹲 100kg"`）、兩筆體重、本週一次完成的訓練 → `profile.age = 30`、沒有 `birthYear` 欄位、`goalNote` 正確、`metrics.points.length = 2`、`week.sessions = 1`；沒填個人檔案 → `profile: null`、`targets: null`。`days=14` → 400。`lastWorkoutOn` 等於最新一次完成訓練的 `performed_on`（進行中的不算）；`lastMealOn` 等於最新一筆 confirmed 餐點的 `eaten_on`（較新的 draft 不算）；都沒有時兩者為 null。
  - `workouts`：回該學員已完成的訓練（不含進行中的），不含別的學員的；`before` 分頁同學員端行為。
  - `meals`：draft 不出現；有照片的餐 `photoUrl = "https://signed/<key>"`；`signedUrl` 丟錯時該餐 `photoUrl: null` 且回 200；`date=2027-06-01` → 200 空陣列並寫紀錄；`date=abc` → 400 不寫紀錄。
  - `no write routes`：`PUT`、`POST`、`DELETE` 打 `/coach/students/:id/meals` → 404（Fastify 沒有路由）。
- [ ] **Step 2:** `npm test -w @gac/api -- student-data-routes` → FAIL。
- [ ] **Step 3:** 實作。
- [ ] **Step 4:** `npm test -w @gac/api` 全部 PASS；`npm run typecheck`。
- [ ] **Step 5:** commit `feat(api): read-only coach routes for a sharing student's data`

### Task 3: 設計稿（等使用者確認）

- [ ] **Step 1:** 用 Artifact 做手機畫面稿，沿用 `packages/shared/src/tokens.ts`、`.card`、`.row`、`.tab-bar`：
  - (a) 學員清單：每列加分享標記（已分享／未分享），整列可點進詳細頁。
  - (b) 學員詳細頁頂部：返回、學員名稱、子分頁「概況／訓練／飲食」。
  - (c) 概況：訓練目標（目標＋`goalNote`）、基本資料（性別、年齡、身高、體重、活動量）、熱量與營養目標、體重／體脂／腰圍趨勢（沿用 `TrendChart`，7／30／90 天切換）、本週訓練統計。
  - (d) 訓練：沿用學員端訓練紀錄卡片與「載入更多」。
  - (e) 飲食：日期切換（前一天／後一天，不能超過今天）、當日合計對照目標、每餐卡片（餐別、品項與份量、營養、照片）。
  - (f) 未分享狀態：三個子分頁都顯示「學員尚未開啟分享」與一句說明（學員可在「設定」開啟）。
- [ ] **Step 2:** **等使用者確認後才做 Task 4。** 確認時的修改記進交接備註。
  - 2026-12-01：設計稿 https://claude.ai/artifact/NG3F9mXs4uCuP5S3vpm6Sn ；使用者採用全部 8 點建議，已寫進 Task 2（`lastWorkoutOn`、`lastMealOn`）與 Task 4 的 Interfaces。

### Task 4: LIFF 學員詳細頁

**Files:**
- Create: `apps/liff/src/pages/workout/HistoryEntryCard.tsx`（從 `WorkoutHistory.tsx` 搬出 `EntryCard`、`setLine`、`cardioLine`、`shortDate`，export `HistoryEntryCard`）
- Modify: `apps/liff/src/pages/WorkoutHistory.tsx`（改用 `HistoryEntryCard`，行為不變）
- Modify: `apps/liff/src/coachApi.ts`、`apps/liff/src/pages/coach/CoachHome.tsx`、`apps/liff/src/pages/coach/CoachStudents.tsx`
- Create: `apps/liff/src/pages/coach/StudentDetail.tsx`、`StudentOverview.tsx`、`StudentWorkouts.tsx`、`StudentMeals.tsx`，與 `StudentDetail.test.tsx`
- Modify: 樣式檔（依設計稿）

**Interfaces:**
- Consumes: Task 2 的路由與型別。
- Produces:
  - `coachApi.ts`：
    - `getStudentOverview(studentId: string, days: 7 | 30 | 90): Promise<CoachStudentOverview>`
    - `getStudentWorkouts(studentId: string, before?: string): Promise<WorkoutHistoryPage>`
    - `getStudentMeals(studentId: string, date: string): Promise<CoachStudentMealsDay>`
  - `CoachStudents` 新增 prop `onOpen: (userId: string) => void`，**拿掉**清單上的「移除」按鈕與 `onRemove` prop（使用者決定，設計稿建議第 3 點）。
  - `StudentDetail` props：`{ student: CoachStudent; onBack: () => void; onRemove: (userId: string) => Promise<void>; onFatal: (err?: unknown) => void }`。「移除學員」放在詳細頁最下方（分享與否都顯示），沿用 `ConfirmRow` 與原本的確認文字「移除後他的待接受邀請會一併取消」；成功後回到清單且該學員消失。`CoachHome` 原本的移除邏輯（含 404 視為已移除）搬過去用。
  - 403 處理：任一子分頁收到 `ApiHttpError` 403 → 整個詳細頁切到未分享狀態，**隱藏**子分頁，只顯示說明卡片與「移除學員」。404 → 呼叫 `onBack()` 並讓 `CoachHome` 從清單移除該學員（已被解除綁定）。其他錯誤沿用 `isAuthExpired` / `onFatal` 的現有寫法。
  - 返回：開詳細頁時 `history.pushState({ coachStudent: userId }, "")`；`popstate` 時關閉詳細頁。畫面上的「‹」按鈕呼叫 `history.back()`。重新整理不需要回到詳細頁。
  - 設計稿確認的其他規則（使用者 2026-12-01 採用建議 1、2、4、6、7、8）：
    - 子分頁、7／30／90 天按鈕、日期前後按鈕都至少 44px 高（`minTouchTarget`）。
    - 子分頁用 `role="tablist"`／`role="tab"`／`aria-selected`。
    - 概況頂部一行「最近訓練 M/D・最近記錄飲食 M/D」，null 顯示「—」。
    - 空狀態：訓練「還沒有訓練紀錄」；飲食「這天沒有已確認的餐點」；身體數據沒有點時「還沒有記錄」、不畫圖；`profile: null` 時基本資料與每日目標合成一張「學員還沒填個人檔案」。
    - 讀取中用 `Skeleton`；切換日期或天數時舊內容保留並加 `aria-busy`，新資料到再替換。
    - 趨勢圖標出範圍內最高、最低值；餐點照片可點開放大（新分頁或全螢幕 `<dialog>` 擇一，沿用現有元件若有）。
    - 顏色只用 `var(--color-*)`。

- [ ] **Step 1: 寫失敗的測試 `StudentDetail.test.tsx`**（mock `coachApi`）
  - 預設顯示「概況」：顯示 `goalNote`、`30 歲`、本週訓練次數。
  - 切到「訓練」：呼叫 `getStudentWorkouts(id, undefined)`，顯示卡片；有 `nextBefore` 時按「載入更多」帶 `before`。
  - 切到「飲食」：呼叫 `getStudentMeals(id, <台北今天>)`；按「前一天」帶前一天日期；今天時「後一天」是 disabled。
  - `getStudentOverview` 回 403 → 顯示「學員尚未開啟分享」，不呼叫 `onFatal`。
  - 先顯示概況，切到飲食時回 403（學員剛關掉分享）→ 切到未分享畫面。（Review Focus 1）
  - 回 404 → 呼叫 `onBack`。
  - 未分享狀態不顯示 `role="tab"`，但有「移除學員」。
  - 「移除學員」→ 確認 → 呼叫 `onRemove(id)`；取消不呼叫。
  - 概況 `lastWorkoutOn: null` 顯示「—」；訓練回空陣列顯示「還沒有訓練紀錄」；飲食回空陣列顯示「這天沒有已確認的餐點」。
- [ ] **Step 2:** `CoachHome.test.tsx`：列上顯示「已分享」／「未分享」，清單沒有「移除」按鈕；點學員進入詳細頁時呼叫 `history.pushState`；觸發 `popstate` 回到清單；在詳細頁移除成功後回到清單且該學員不在清單中。
- [ ] **Step 3:** `npm test -w @gac/liff -- StudentDetail CoachHome WorkoutHistory` → 新測試 FAIL、`WorkoutHistory` 既有測試 PASS。
- [ ] **Step 4:** 實作（先抽 `HistoryEntryCard` 並確認 `WorkoutHistory` 測試仍過，再做新畫面）。
- [ ] **Step 5:** `npm test -w @gac/liff` PASS；`npm run lint && npm run typecheck`。
- [ ] **Step 6:** 用 `apps/liff/preview/` 的假資料在瀏覽器預覽，截圖給使用者看：清單、概況、訓練、飲食、未分享。
- [ ] **Step 7:** commit `feat(liff): coach student detail with overview, workouts and meals`

### Task 5: 全部驗證與交接

- [ ] **Step 1:** 全部驗證：
  ```bash
  npm run lint && npm run typecheck && npm test && npm run build
  ```
  Expected：全部通過。
- [ ] **Step 2:** 在這份計畫結尾填「狀態 / 交接備註 / 下一個 PR 需要知道的事」，commit `docs: PR 16.2 handoff notes`。

## 部署

沒有 migration。api 先部署，LIFF 後部署。LIFF 先上的話，三條新路由會回 Fastify 的 404（body 不是 `{ error: "not_found" }`），詳細頁顯示「沒有成功，請稍後再試。」與「重試」，不會把學員當成已解除綁定。上線後用測試帳號確認：教練看得到已分享學員的三個分頁；學員關掉分享後教練端顯示未分享；學員資料匯出的 `dataAccessLog` 有對應紀錄。

## 狀態

- 已合併：[PR #49](https://github.com/papa-Zhao/gym-assistant-coach/pull/49)，merge commit `94682f7`（2026-12-01，GitHub 時間 UTC）。以下是合併前的紀錄。

實作完成（分支 `pr16-2-coach-view`，從 `origin/main` f2640f4 開出），全部 lint／typecheck／test／build 通過，已在瀏覽器手機尺寸預覽五個畫面。尚未開 PR、尚未部署。

## 交接備註

與原計畫不同之處：

- 設計稿（https://claude.ai/artifact/NG3F9mXs4uCuP5S3vpm6Sn）確認時使用者採用全部 8 點建議：「移除學員」從清單移到詳細頁最下方；概況頂部加「最近訓練／最近記錄飲食」（API 加 `lastWorkoutOn`、`lastMealOn`）；未分享時隱藏子分頁；返回鍵用 `history.pushState`／`popstate`；空狀態、Skeleton、44px、`role="tablist"`、趨勢圖最高／最低、照片可放大、只用色彩 token。
- 「移除學員」在三個子分頁下方都有（計畫寫「詳細頁最下方」），設計稿只畫在概況。
- 照片放大是用新分頁開啟簽名網址（`rel="noopener noreferrer"`），不是 `<dialog>`。
- 教練角色檢查放在 `preValidation`，非教練帶錯誤參數回 403 而不是 400。
- 抽出 `dayMealRows`（`meals/repo.ts`），學員端 `/meals` 與教練端共用同一個查詢與排序。
- `StudentDetail` 多了 `onGone`、`onUnshared` 兩個 prop，讓清單在 404／403 後同步。
- 只有 body 是 `{ error: "not_found" }` 的 404 才當成學員已解除綁定。
- 子分頁第一次顯示後保持掛載（隱藏），切回來不重讀、不多寫存取紀錄，飲食日期不會跳回今天。
- 子分頁載入失敗（非 401/403/404）顯示「沒有成功，請稍後再試。」與「重試」，不進整頁錯誤。
- spec §7.2 的訓練「備註」沒做：`workout_sessions.note` 沒有任何寫入路徑。

已知但沒處理：

- 「當日合計」只有熱量對照目標，蛋白質／碳水／脂肪只顯示數字。
- 存取檢查（preHandler）與讀取不在同一個 transaction：學員剛好在這幾毫秒撤回時，教練仍會拿到一次資料，該次讀取有存取紀錄。
- 照片簽名網址是短效的 bearer 連結，教練可在過期前轉給別人，轉出的檢視不會有存取紀錄。
- 飲食與訓練子分頁沒有亂序回應的測試（程式有 `live`／`mounted` 防護，概況有測試）。
- 在詳細頁點下方「學員」分頁不會回到清單（要按返回）。

## 下一個 PR 需要知道的事

- 16.3 指派課表只需要有效綁定：`studentAccess(db, coachUserId, studentUserId)` 回 `"linked"` 或 `"granted"` 就可以，`"none"` 回 404。不要用 `checkAccess`（它會對 `"linked"` 回 403）。
- 學員詳細頁的子分頁定義在 `apps/liff/src/pages/coach/StudentDetail.tsx`；「課表」「備註」加在這裡。注意未分享時目前整排子分頁隱藏，16.3/16.4 的課表與備註只需要綁定，未分享時也要顯示，所以要改成只隱藏「概況／訓練／飲食」。
- 存取紀錄的 `resource` 值：`overview`、`workouts`、`meals:YYYY-MM-DD`。單筆留言（16.4）若會讀到餐點或訓練內容，也要寫存取紀錄。
- 教練端讀取路由與 helper 在 `apps/api/src/coach/student-data-routes.ts`、`student-data-repo.ts`。
