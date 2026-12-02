# PR 16.3：教練指派課表 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 教練在學員詳細頁的「課表」分頁，從內建重訓動作挑選、填組數與次數，建立訓練範本給學員；可編輯、刪除自己指派給目前學員的範本。學員的「我的範本」顯示「教練指派」標記，照常開始訓練或刪除。

**Architecture:**
- Migration `0021`：`workout_templates` 加 `assigned_by_coach_id`（→ users，set null）與 `assigned_by_coach_name`（名稱快照）。
- api 新增 `coach/program-repo.ts`、`coach/program-routes.ts`：`GET /coach/exercises`，以及 `/coach/students/:studentId/programs` 的 GET／POST／PUT／DELETE。只需要有效綁定（`studentAccess` 回 `linked` 或 `granted`）。
- 學員端 `Template` 多 `assignedBy`；`WorkoutHome` 顯示標記；資料匯出加指派教練名稱。
- LIFF：`StudentDetail` 加「課表」分頁（未分享時也顯示），新增 `StudentPrograms.tsx`（清單）與 `ProgramEditor.tsx`（編輯器＋動作挑選）。

**Tech Stack:** Fastify 5、Drizzle 0.45、PGlite（測試）、React LIFF、vitest。一個 migration。

**Spec:** [docs/superpowers/specs/2026-12-01-coach-data-program-comments-design.md](../specs/2026-12-01-coach-data-program-comments-design.md)（§2 反目標、§6、§7.3、§8、§9、§10、§11 第 3 項）。前一個 PR：[2026-12-01-pr16-2-coach-view-data.md](2026-12-01-pr16-2-coach-view-data.md)。

## Global Constraints

- 權限只看 `studentAccess(db, coachUserId, studentUserId)`：`"linked"` 或 `"granted"` 可以，`"none"` 回 404 `not_found`。不要用 16.2 的 `checkAccess`（它對 `"linked"` 回 403）。非教練由 `coachOnly` 回 403。
- 寫入路由（POST／PUT／DELETE）在同一個 transaction 裡先 `select ... for update` 鎖住該筆 `coach_students` 列再判斷存取並寫入，避免和解除綁定、上限計數賽跑。
- 教練只能讀寫 `user_id = studentId and assigned_by_coach_id = 自己` 的範本；其他範本（學員自己的、別的教練指派的、別的學員的）一律 404，不洩漏存在與否。
- 動作只能是內建（`is_custom = false`）、未封存、`kind = 'strength'`。否則 400 `bad_request`。同一份範本重複同一個動作 → 400（`template_items` 主鍵）。
- 上限（`packages/shared` 的 `PROGRAM_LIMITS`）：名稱 trim 後 1–30 字（沿用 `MAX_TEMPLATE_NAME`）；動作 1–20 個；組數 1–20；次數沿用 `SET_LIMITS.reps`（1–100）。每位教練對同一位學員最多 20 份（只算這位教練指派、仍存在的範本）→ 超過回 409 `program_limit`（新錯誤代碼）。（我的決定：上限按「教練 × 學員」計，改綁後新教練不受前任佔用影響）
- 編輯是原地更新：範本 id 不變，`template_items` 整批替換，`assigned_by_coach_name` 更新成教練當下名稱。已做過的訓練不受影響。
- `assigned_by_coach_name` 存教練當下的 `display_name`，null 時用 `FALLBACK_NAME`。「是否為教練指派」以 `assigned_by_coach_name is not null` 判斷（教練帳號 purge 後 id 變 null，名稱仍在）。
- 讀自己指派的範本不寫 `data_access_log`（不是學員的資料）。（我的決定）
- 寫入套用既有的全域 `@fastify/rate-limit`，不另設。
- Log 不記範本內容。
- 學員端路由行為不變：學員可刪除教練指派的範本（既有 `DELETE /templates/:id`），刪除後教練端也看不到。
- 隱私權政策「教練綁定」段加一句指派範本的說明；不升 `CONSENT_VERSION`（不是新的資料分享，只是教練寫入一份學員可刪的範本）。（我的決定，設計稿確認時請使用者一起看）

## Review Focus

1. **教練編輯時學員剛好刪掉範本**：PUT 回 404，LIFF 顯示「這份課表已被學員刪除」並回到清單、重新讀取。測試放 Task 2、Task 4。
2. **教練在編輯器時被學員解除綁定**：存檔回 404 `not_found` → 照 16.2 的 `onGone` 流程回到學員清單。測試放 Task 4。
3. **重新綁定同一位教練**：舊的指派範本（學員沒刪的）重新出現在教練的課表分頁，可再編輯；改綁 c2 後 c1 看不到、改不到。測試放 Task 1。
4. **教練帳號 purge**：學員的範本仍在，`assignedBy` 顯示快照名稱，學員能照常開始訓練。測試放 Task 1。
5. **併發新增第 21 份**：兩個 POST 同時送出只會成功一個到上限。測試放 Task 1（用 `Promise.all`）。

---

### Task 1: Migration、共用型別、repo

**Files:**
- Create: `db/migrations/0021_assigned_programs.sql`（`npm run db:generate` 產生，檔名照工具輸出）
- Modify: `apps/api/src/db/schema.ts`、`packages/shared/src/workouts.ts`、`packages/shared/src/coach.ts`、`packages/shared/src/auth.ts`（`ApiError` 加 `program_limit`）
- Modify: `apps/api/src/workouts/repo.ts`（`loadTemplates` 回 `assignedBy`；export 給 program-repo 用的內部 helper）
- Create: `apps/api/src/coach/program-repo.ts`
- Test: `apps/api/test/program-repo.test.ts`

**Interfaces:**
- Schema：
  ```ts
  assignedByCoachId: uuid("assigned_by_coach_id").references(() => users.id, { onDelete: "set null" }),
  assignedByCoachName: text("assigned_by_coach_name"),
  // index ("workout_templates_assigned_idx") on (user_id, assigned_by_coach_id)
  ```
- `packages/shared/src/workouts.ts`：
  ```ts
  export interface Template {
    id: string;
    name: string;
    items: { exercise: Exercise; targetSets: number; targetReps: number }[];
    /** Name of the coach who assigned it; null for the user's own templates. */
    assignedBy: string | null;
  }
  ```
- `packages/shared/src/coach.ts`：
  ```ts
  export const PROGRAM_LIMITS = {
    perStudent: 20,
    items: 20,
    sets: { min: 1, max: 20 },
    nameMax: 30,
  } as const;
  export interface ProgramInput {
    name: string;
    items: { exerciseId: string; sets: number; reps: number }[];
  }
  export interface CoachProgramsResponse {
    programs: Template[];
  }
  ```
- `program-repo.ts`：
  - `listBuiltinStrength(db): Promise<Exercise[]>`（依 `muscle_group`、`name_zh` 排序）
  - `listAssigned(db, coachUserId, studentUserId): Promise<Template[]>`
  - `createAssigned(db, coachUserId, studentUserId, input: ProgramInput): Promise<Template | "not_found" | "limit" | "bad_exercise">`
  - `updateAssigned(db, coachUserId, studentUserId, templateId, input): Promise<Template | "not_found" | "bad_exercise">`
  - `deleteAssigned(db, coachUserId, studentUserId, templateId): Promise<"deleted" | "not_found">`
  - 三個寫入都在 transaction 內鎖 `coach_students` 列並呼叫存取判斷（`studentAccess` 改成接受 `Db | Tx`，或抽出共用條件；不要複製 SQL 條件）。

- [ ] **Step 1: 寫失敗的測試 `program-repo.test.ts`**（PGlite，用 `syncUser`、`joinCoach`、`setDataShare`、`unlinkStudent`、`requestAccountDeletion` 建狀態）
  - `create`：綁定未授權即可建立；回傳 `assignedBy = "Coach"`、動作順序同輸入；學員 `listTemplates` 看得到且 `assignedBy` 一樣。
  - `access matrix`：未綁定、教練移除、改綁後前任、別的教練、學員申請刪除 → create／update／delete／list 全部 `"not_found"`（list 由路由擋，repo 測 create／update／delete）。
  - `only own assignments`：c1 不能改學員自己的範本、不能改 c2 指派給同一學員的範本 → `"not_found"`；`listAssigned` 只回 c1 指派的。
  - `bad exercise`：自訂動作、有氧動作、封存動作、不存在的 id → `"bad_exercise"`，沒有寫入任何列。
  - `limit`：建立 20 份後第 21 份 → `"limit"`；刪掉 1 份後可再建立；`Promise.all` 兩個同時建立第 20、21 份 → 剛好一個 `"limit"`。（Review Focus 5）
  - `update in place`：id 不變、名稱與動作替換、`template_items` 沒有殘留；用這份範本做過的已完成訓練的 `template_id` 與組數不變。
  - `relink same coach`：解除後重新 `joinCoach` 同一位 → `listAssigned` 又看得到，可以 update。（Review Focus 3）
  - `coach purge`：教練帳號 purge（照 `jobs/purge.ts` 的方式）→ 學員 `listTemplates` 仍有，`assignedBy = "Coach"`。（Review Focus 4）
  - `student delete`：學員 `deleteTemplate` 後 `listAssigned` 不再有。
- [ ] **Step 2:** `npm test -w @gac/api -- program-repo` → FAIL。
- [ ] **Step 3:** schema、`db:generate`、型別、repo。既有用到 `Template` 的測試資料補 `assignedBy: null`。
- [ ] **Step 4:** 同指令 PASS；`npm test -w @gac/api`；`npm run typecheck`。
- [ ] **Step 5:** commit `feat(db): coach-assigned templates with a coach name snapshot`

### Task 2: 教練課表路由、匯出、隱私權政策

**Files:**
- Create: `apps/api/src/coach/program-routes.ts`，在 `apps/api/src/app.ts` 註冊（同 `studentDataRoutes`）
- Modify: `apps/api/src/users/export.ts`（範本列加 `assignedByCoachName`）、`apps/liff/public/privacy.html`
- Test: `apps/api/test/program-routes.test.ts`、`apps/api/test/export.test.ts`（加案例）

**Interfaces:**
- `GET /coach/exercises` → `Exercise[]`（內建重訓）
- `GET /coach/students/:studentId/programs` → `CoachProgramsResponse`
- `POST /coach/students/:studentId/programs`（body `ProgramInput`）→ 201 `Template`
- `PUT /coach/students/:studentId/programs/:programId`（body `ProgramInput`）→ 200 `Template`
- `DELETE /coach/students/:studentId/programs/:programId` → 204
- 錯誤：非教練 403 `not_allowed`；無綁定或範本不屬於這對教練學員 404 `not_found`；schema 錯、名稱 trim 後為空、重複動作、不合法動作 400 `bad_request`；超過上限 409 `program_limit`。
- JSON schema：`additionalProperties: false`；`items` `minItems: 1`、`maxItems: 20`；`sets`、`reps` integer 範圍；uuid 格式。

- [ ] **Step 1: 寫失敗的測試 `program-routes.test.ts`**（deps 寫法照 `student-data-routes.test.ts`）
  - 權限矩陣（`it.each` 跑五條路由）：學員本人 → 403；未綁定 → 404；綁定未授權 → 200/201/204；已授權 → 同；移除後 → 404；改綁後前任 → 404；學員申請刪除 → 404。
  - `GET /coach/exercises`：只有內建重訓；不含教練自己的自訂動作。
  - POST：名稱 `"  "` → 400；`items: []` → 400；21 個動作 → 400；`sets: 21` → 400；重複 `exerciseId` → 400；有氧動作 → 400；第 21 份 → 409 `{ error: "program_limit" }`。
  - PUT：學員已刪除該範本 → 404（Review Focus 1）；別的教練的 → 404。
  - 讀取與寫入都不新增 `data_access_log` 列。
- [ ] **Step 2:** `export.test.ts`：教練指派的範本匯出 `assignedByCoachName: "Coach"`，自己的為 `null`。
- [ ] **Step 3:** `npm test -w @gac/api -- program-routes export` → FAIL。
- [ ] **Step 4:** 實作。`privacy.html`「教練綁定」段，在「但不能修改。」之後加：「教練也可以指派訓練範本給你，範本會出現在你的「我的範本」，你可以刪除；解除綁定後範本留給你，教練不能再修改。」`legal.test.ts` 若有比對文字一併更新。
- [ ] **Step 5:** `npm test -w @gac/api` PASS；`npm run typecheck`。
- [ ] **Step 6:** commit `feat(api): coach routes to assign, edit and delete a student's templates`

### Task 3: 設計稿（等使用者確認）

- [ ] **Step 1:** 用 Artifact 做手機畫面稿，沿用 `packages/shared/src/tokens.ts`、16.2 的 `detail-head`、`seg detail-tabs`、`.card`、`.row`：
  - (a) 學員詳細頁子分頁「概況／訓練／飲食／課表」。未分享時四個都顯示，前三個顯示鎖頭卡片，「課表」正常可用。
  - (b) 課表清單：每份顯示名稱、N 個動作、建立日期；「編輯」「刪除」（刪除走 `ConfirmRow`）；「新增課表」按鈕，達 20 份時 disabled 並說明；空狀態「還沒有指派課表」。
  - (c) 編輯器：名稱輸入（30 字計數）；動作列（名稱、組數、次數、上移／下移、移除）；「加入動作」；底部「儲存」「取消」；未儲存就離開時確認。
  - (d) 動作挑選：搜尋框＋肌群 chips，列出內建重訓動作，可多選；已在課表中的 disabled。
  - (e) 學員端「我的範本」：教練指派的列加「教練指派」標記與教練名稱。
- [ ] **Step 2:** **等使用者確認後才做 Task 4、5。** 確認時的修改記進交接備註。
  - 2026-12-01：設計稿 https://claude.ai/artifact/4g4ABsamNhe4GFkrM4EKjf 。使用者要求做 UX 檢查，採用 8 點調整，已改進稿（新增 (b2) 已達上限、(c2) 未儲存就離開），規則寫進 Task 4 的「設計稿確認的規則」。

### Task 4: LIFF 教練課表

**Files:**
- Modify: `apps/liff/src/coachApi.ts`、`apps/liff/src/pages/coach/StudentDetail.tsx`
- Create: `apps/liff/src/pages/coach/StudentPrograms.tsx`、`ProgramEditor.tsx`、`StudentPrograms.test.tsx`、`ProgramEditor.test.tsx`
- Modify: 樣式檔（依設計稿）

**Interfaces:**
- `coachApi.ts`：`getStrengthExercises()`、`getStudentPrograms(studentId)`、`createStudentProgram(studentId, input)`、`updateStudentProgram(studentId, programId, input)`、`deleteStudentProgram(studentId, programId)`。
- `StudentDetail`：`Tab` 加 `"programs"`；未分享（`shared === false`）時子分頁仍顯示，前三個面板顯示原本的鎖頭卡片，「課表」面板正常。403 只會出現在前三個，不影響「課表」。404 `not_found` 沿用 `report` → `onGone` + `onBack`。
- `ProgramEditor` props：`{ studentId; program: Template | null; exercises: Exercise[]; onSaved(t: Template); onCancel(); report: ReportError }`。409 `program_limit` 顯示「已達 20 份上限」；404 在編輯既有範本時顯示「這份課表已被學員刪除」並回清單重讀（但綁定已解除的 404 走 `report`：先 `GET programs` 確認，`GET` 也 404 才是解除綁定）。

- 設計稿確認的規則（使用者 2026-12-01 採用 UX 檢查的 8 點）：
  1. 動作挑選可多選：點一下標「已選」並留在挑選畫面，再點取消；已在課表中的列不可點、標「已在課表中」；底部「完成（已選 N 個）」一次加入，每個預設 3 組 × 10 下，總數不超過 20（滿了其餘列 disabled 並說明）。
  2. 肌群 chips 換行顯示全部 10 個＋「全部」（沿用 `.chips`）。搜尋無結果顯示「找不到動作，換個關鍵字或肌群」。
  3. 編輯器「取消／儲存」固定在底部（沿用 `.bottom-bar`，含 `env(safe-area-inset-bottom)`），內容底部留出同高的 padding。
  4. 有未儲存的修改時，按畫面返回、「取消」或手機返回手勢（編輯器開啟時 `history.pushState`，`popstate` 時若 dirty 就重新 push 並顯示確認）→ 底部列換成「還沒儲存，確定離開？」與「繼續編輯／放棄修改」（`role="alertdialog"`）。沒改過直接離開。
  5. 每個動作：名稱旁只有上移／下移（第一個不能上移、最後一個不能下移）；「移除」是組數／次數那一行右側的文字按鈕。
  6. 欄位錯誤顯示在該欄位下方（`aria-invalid`、`aria-describedby`、圖示＋文字），例如「次數 1–100」「組數 1–20」「請輸入課表名稱」；按儲存時若有錯，焦點移到第一個錯誤欄位，不送出。
  7. 已達 20 份：「新增課表」disabled，下方粗體寫「已達 20 份上限，刪除舊的課表才能新增。」並用 `aria-describedby` 連到按鈕；數字標記改用主色。
  8. 儲存成功回到清單，清單頂部顯示 `role="status"` 提示「已儲存，學員的「我的範本」已更新」，數秒後消失。
  - 顏色一律用 `var(--color-*)`，深色模式另外檢查。

- [ ] **Step 1: 寫失敗的測試**（mock `coachApi`）
  - `StudentPrograms`：列出名稱與動作數；空狀態；20 份時「新增課表」disabled；刪除確認後呼叫 `deleteStudentProgram` 並從清單移除。
  - `ProgramEditor`：加入兩個動作、改組數次數、上移，存檔送出的 `items` 順序與數值正確；名稱空白時「儲存」disabled；已加入的動作在挑選清單 disabled；409 顯示上限訊息；PUT 404 而 `GET programs` 成功 → 顯示「這份課表已被學員刪除」並回清單；PUT 404 且 `GET programs` 也 404 → 呼叫 `report`（走 `onGone`）。（Review Focus 1、2）
  - 依上面 8 點各至少一個案例：多選後「完成」帶入正確順序與預設值、已在課表中的列 disabled、肌群 chips 有 11 個、dirty 時返回出現確認且 `popstate` 不離開、移除按鈕在組數列、錯誤訊息掛在欄位且儲存不送出、20 份時說明文字存在且被 `aria-describedby` 指到、儲存後出現 status 提示。
  - `StudentDetail`：未分享時有四個 `role="tab"`，「課表」可點且呼叫 `getStudentPrograms`；概況 403 後「課表」仍可用。
- [ ] **Step 2:** `npm test -w @gac/liff -- StudentPrograms ProgramEditor StudentDetail` → FAIL。
- [ ] **Step 3:** 實作。
- [ ] **Step 4:** `npm test -w @gac/liff` PASS；`npm run lint && npm run typecheck`。
- [ ] **Step 5:** commit `feat(liff): coach assigns, edits and deletes a student's programs`

### Task 5: LIFF 學員端標記

**Files:**
- Modify: `apps/liff/src/pages/workout/WorkoutHome.tsx`、`WorkoutHome.test.tsx`、樣式檔

- [ ] **Step 1:** 測試：`assignedBy: "王教練"` 的範本列顯示「教練指派」與「王教練」；`null` 的不顯示；刪除流程不變。
- [ ] **Step 2:** 實作；`npm test -w @gac/liff -- WorkoutHome` PASS。
- [ ] **Step 3:** 用 `apps/liff/preview/` 的假資料在瀏覽器手機尺寸預覽，截圖：課表清單、編輯器、動作挑選、未分享時的分頁、學員端標記。
- [ ] **Step 4:** commit `feat(liff): mark coach-assigned templates for the student`

### Task 6: 全部驗證與交接

- [ ] **Step 1:**
  ```bash
  npm run lint && npm run typecheck && npm test && npm run build
  ```
  Expected：全部通過。
- [ ] **Step 2:** 填寫下方「狀態 / 交接備註 / 下一個 PR 需要知道的事」。

## 部署

需要跑 migration `0021`（只加 nullable 欄位與 index，可先於程式部署）。

## 狀態

- 已合併：[PR #51](https://github.com/papa-Zhao/gym-assistant-coach/pull/51)，merge commit `0aa0840`（2026-12-02，GitHub 時間 UTC）。以下是合併前的紀錄。

Task 1–5 完成（分支 `pr16-3-assign-program`，從 `origin/main` 94682f7 開出）。lint（apps、packages）／typecheck／test（api 814、liff 484、shared 103）／build 全部通過，已在瀏覽器手機尺寸預覽課表清單、未分享、編輯器（錯誤提示、未儲存離開）、動作多選、學員端標記。尚未開 PR、尚未部署。

使用者 2026-12-01 決定：不升 `CONSENT_VERSION`；設計稿採用 UX 檢查的 8 點調整。

## 交接備註

與原計畫不同之處：

- `Template` 多了 `createdAt`（ISO），清單要顯示「M/D 指派」。學員端 `/templates` 也會回這個欄位。
- 動作挑選是獨立元件 `ProgramExercisePicker.tsx`（不是沿用學員端的 `ExercisePicker`，因為那個會打 `/exercises`、含自訂動作與有氧、單選）。內建重訓動作每次進學員詳細頁只抓一次（`StudentPrograms` 裡的 promise ref，失敗會清掉重抓）。
- 編輯器開啟時，`StudentDetail` 隱藏標題、子分頁和「移除學員」，整頁交給編輯器。
- 編輯器自己推一筆 history（`{ coachStudent, programEditor: true }`）。已是這個狀態就不再推（React StrictMode 會跑兩次 effect，預覽時抓到返回不會跳確認的 bug）。
- `CoachHome.closeStudent`：目前 history 是編輯器那筆時改用 `history.go(-2)`，否則學員在編輯中被解除綁定時，退一層會落回詳細頁那筆、又把學員打開。
- PUT 404 時先打一次 `GET programs`：成功＝學員刪了這份（顯示「這份課表已被學員刪除」並重讀）；也 404＝解除綁定（走 `report` → `onGone`）。清單上的刪除 404 一律重讀清單。
- 學員端「我的範本」：教練指派的列加「教練指派」標記與教練名稱，該列上下多一點 padding。
- 這個分支上另有一個不屬於本 PR 的 commit `dce2f6b feat(bot): welcome card with first steps for approved coaches`（別的 session 在同一個資料夾 commit 的）。使用者 2026-12-02 決定一起留在本 PR。
- `apps/liff/preview/mock.ts` 是本機未追蹤檔，這次為了預覽加了課表 mock，沒有 commit。

已知但沒處理：

- 編輯器在沒有經過 `leave()` 的情況下被卸載（例如未來有別的路徑直接關掉詳細頁），history 會多留一筆編輯器狀態；目前只有 `closeStudent` 這條路，已處理。
- 「已儲存」提示 4 秒後消失，沒有提供手動關閉。
- 教練在編輯器時學員剛好撤回分享：課表不需要分享，不受影響（符合 spec）。

## 下一個 PR 需要知道的事

- 16.4 留言的「備註」分頁加在 `StudentDetail.tsx` 的 `TABS`，`shared: false`（只需要綁定）就會在未分享時照常可用、不顯示鎖頭；單筆留言才需要授權。
- 子分頁要整頁接管畫面（像編輯器）時，用 `onEditing` 同樣的方式讓 `StudentDetail` 隱藏標題與子分頁；要推 history 時記得 `closeStudent` 目前只認得 `programEditor` 這一層。
- `ApiError` 已有 `program_limit`；16.4 若要新錯誤代碼，加在 `packages/shared/src/auth.ts`。
- 教練端寫入路由的寫法可參考 `coach/program-repo.ts` 的 `withLink`：transaction 內 `studentAccess(..., { lock: true })` 鎖住綁定列再寫。
