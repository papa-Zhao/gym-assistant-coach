# PR 13.1: 餐點品項「份數 × 單位」與新修改頁 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 餐點品項改成「份數 × 單位」，修改頁可以直接改名稱、份數、單位、每單位熱量與營養素，也能新增手動品項。

**Architecture:** `meal_items` 加 `quantity`、`unit`，`grams` 改可為 null，營養仍存這一列的總量。修改 API 改成前端送完整品項，伺服器只驗證範圍、不再從 `foods` 重算。AI 解析器輸出格式這個 PR 不動，草稿暫時轉成 `quantity = grams, unit = 'g'`（PR 13.3 再改）。

**Tech Stack:** Fastify + Drizzle（Postgres / Neon）、React（LIFF）、Python（LINE bot）、vitest、pytest。

**Spec:** [2026-11-30-meal-input-refactor-design.md](../specs/2026-11-30-meal-input-refactor-design.md)（第 1–4、8 節）

**前一份計畫：** [PR 12.2](2026-11-24-pr12-2-ux-polish.md)（[PR #33](https://github.com/papa-Zhao/gym-assistant-coach/pull/33)）。PR 11.2（把手）仍未實作。

## Global Constraints

- 單位清單（順序固定）：`份 個 顆 片 碗 杯 盒 包 瓶 條 塊 匙 g ml`。
- `quantity`：0.25–2000，最多 2 位小數。
- 每列總量：`kcal` 整數 0–20000；`proteinG`、`carbG`、`fatG` 0–2000，最多 1 位小數。
- 名稱：trim 後 1–100 字（以 code point 計）。
- `g`、`ml` 的「每單位」以每 100 g / 100 ml 計（basis 100）；其他單位 basis 1。
- 份數步進：`g`、`ml` ±10；其他 ±0.5。
- 遷移不得改變任何舊紀錄的總營養；舊列 `quantity = grams`、`unit = 'g'`。
- 換單位時不換算數值。
- AI 名稱仍截到 30 字（`MAX_NAME_CHARS`，在 `meals/text.ts`，不動）。
- 所有新 UI 文字為繁體中文。

## Review Focus

1. **AI 草稿未修改直接儲存**：數值、`aiConfidence` 都要原封不動（不能因為浮點誤差被判定為「改過」而清掉 AI 標籤）。→ Task 3 測試 `keeps aiConfidence when only quantity changes or nothing changes`。
2. **份數 0.5 的品項在 LIFF 顯示每單位熱量**：總量 ÷ 0.5 要正確顯示，不出現 `NaN` 或很長的小數。→ Task 4 測試 `shows per-unit kcal for half portions`。
3. **輸入框清空或打一半（「1.」、「」）**：不能讓合計變 `NaN`，「儲存並確認」要停用並顯示錯誤。→ Task 4 測試 `disables save while a field is empty`。
4. **舊的 `g` 品項打開不改直接儲存**：總量不變（每 100 g 顯示與回寫的四捨五入不能漂移）。→ Task 4 測試 `round-trips a legacy gram item unchanged`。
5. **bot 收到 `grams: null` 的品項**：不崩潰，顯示「名稱 2 顆」。→ Task 5 測試 `meal item without grams renders quantity and unit`。

---

### Task 1: shared 單位、份數與每單位計算

**Files:**
- Modify: `packages/shared/src/meals.ts`
- Test: `packages/shared/src/meals.test.ts`

**Interfaces:**
- Produces:
  - `MEAL_UNITS`（as const 陣列，順序同 Global Constraints）、`type MealUnit`
  - `QUANTITY_LIMITS = { min: 0.25, max: 2000 } as const`
  - `ITEM_LIMITS = { kcalMax: 20000, macroMax: 2000, nameMax: 100 } as const`
  - `isValidQuantity(n: number): boolean`（範圍內且最多 2 位小數，float 安全：比照 `isValidGrams` 的寫法）
  - `unitBasis(unit: MealUnit): 1 | 100`
  - `perUnit(total: Nutrition, quantity: number, unit: MealUnit): Nutrition`：總量 ÷ quantity × basis，kcal 四捨五入到整數、營養素 1 位小數
  - `totalFor(per: Nutrition, quantity: number, unit: MealUnit): Nutrition`：per × quantity ÷ basis，同樣的四捨五入
  - `quantityStep(unit: MealUnit): 10 | 0.5`
  - `MealItem` 改為：`grams: number | null`，新增 `quantity: number`、`unit: MealUnit`
  - `MealItemInput` 改為 spec 第 3 節的形狀：`{ id?, foodId?, name, quantity, unit, kcal, proteinG, carbG, fatG }`（營養是總量）
- `isValidGrams`、`GRAMS_LIMITS` 保留（TFDA 搜尋加入時 quantity 預設 100 g 仍用得到 `nutritionFor`）。

- [ ] **Step 1: 寫失敗測試**

```ts
describe("isValidQuantity", () => {
  it.each([0.25, 0.5, 2, 2000, 1.25])("%s is valid", (q) =>
    expect(isValidQuantity(q)).toBe(true));
  it.each([0, 0.2, 2000.5, 1.255, NaN])("%s is invalid", (q) =>
    expect(isValidQuantity(q)).toBe(false));
});
describe("perUnit / totalFor", () => {
  it("per egg", () =>
    expect(perUnit({ kcal: 150, proteinG: 14, carbG: 2, fatG: 10 }, 2, "顆"))
      .toEqual({ kcal: 75, proteinG: 7, carbG: 1, fatG: 5 }));
  it("g uses per 100 g", () =>
    expect(perUnit({ kcal: 248, proteinG: 46.5, carbG: 0, fatG: 5.4 }, 150, "g"))
      .toEqual({ kcal: 165, proteinG: 31, carbG: 0, fatG: 3.6 }));
  it("half portion", () =>
    expect(totalFor({ kcal: 280, proteinG: 5, carbG: 62, fatG: 0.5 }, 0.5, "碗"))
      .toEqual({ kcal: 140, proteinG: 2.5, carbG: 31, fatG: 0.3 }));
  it("unitBasis", () => {
    expect(unitBasis("ml")).toBe(100);
    expect(unitBasis("份")).toBe(1);
  });
});
```

- [ ] **Step 2: 跑測試確認失敗** — `npm test -w @gac/shared` → FAIL（函式未定義）
- [ ] **Step 3: 實作上述 Interfaces**（四捨五入沿用檔案裡既有的 `round1` 與 `EPS`）
- [ ] **Step 4: 跑測試確認通過** — `npm test -w @gac/shared` → PASS
- [ ] **Step 5: Commit** — `feat(shared): meal units, quantity and per-unit nutrition`

> 這一步之後 api / liff 的 typecheck 會壞，Task 2–5 修好。若用 subagent，Task 1–3 交同一個 subagent 連續做。

---

### Task 2: 資料庫遷移與讀取端

**Files:**
- Modify: `apps/api/src/db/schema.ts`（`mealItems`）
- Create: `db/migrations/00NN_meal_item_quantity.sql`（`npm run db:generate -w @gac/api` 產生後手改；NN 用當下下一個空號，PR 11.2 若還沒合併就用 0015，並在交接備註註明 PR 11.2 要改號）
- Modify: `apps/api/src/meals/repo.ts`（`toItem`、`itemValues`、`DraftItem`、`createDraftMeal`）
- Modify: `apps/api/src/meals/text.ts`（`sanitizeItem` 輸出加 `quantity`、`unit`）
- Modify: `apps/api/src/users/export.ts`（匯出品項加 `quantity`、`unit`，`grams` 可為 null）
- Modify: `apps/api/src/loadtest/fakes.ts`
- Test: `apps/api/test/meals-repo.test.ts`、`apps/api/test/meal-text.test.ts`、`apps/api/test/export.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `MealUnit`、`MEAL_UNITS`、`MealItem`。
- Produces:
  - `mealItems.quantity`（`numeric(7,2)` not null）、`mealItems.unit`（text not null，check 在 `MEAL_UNITS` 內）、`mealItems.grams` 可為 null。
  - `DraftItem` = `Nutrition & { name; quantity; unit: MealUnit; grams: number | null; aiConfidence: number }`
  - `sanitizeItem` 暫時輸出 `quantity = grams`、`unit = "g"`、`grams = grams`。

遷移 SQL 順序（手改 generate 的結果）：
1. `add column quantity numeric(7,2)`、`add column unit text`（先可為 null）
2. `update meal_items set quantity = grams, unit = 'g'`
3. `set not null` 兩欄；加 `meal_items_unit_check`（unit in 清單）與 `meal_items_quantity_check`（0.25–2000）
4. `alter column grams drop not null`

- [ ] **Step 1: 寫失敗測試**
  - `meals-repo.test.ts`：`createDraftMeal stores quantity and unit` — 建一筆 `{ quantity: 150, unit: "g", grams: 150, kcal: 248, ... }`，讀回 `items[0]` 的 `quantity === 150`、`unit === "g"`、`grams === 150`。
  - 遷移的回填（`quantity = grams`）用 Task 6 的 prod 前檢查與本機 `db:migrate` 對有資料的 DB 跑一次確認，不寫自動測試。
  - `meal-text.test.ts`：`sanitizeItems maps grams to quantity in g` — `grams: 550` 的 AI 品項 → `quantity: 550, unit: "g"`。
  - `export.test.ts`：匯出品項含 `quantity`、`unit`。
- [ ] **Step 2: 跑測試確認失敗** — `npm test -w @gac/api -- meals-repo meal-text export` → FAIL
- [ ] **Step 3: 改 schema、產生並手改遷移、改 repo / text / export / fakes**
- [ ] **Step 4: 跑測試確認通過** — 同上指令 → PASS；`npm run typecheck -w @gac/api` 只剩 Task 3 範圍（routes、`buildItems`）的錯誤
- [ ] **Step 5: Commit** — `feat(api): meal item quantity and unit columns`

---

### Task 3: 修改 API（完整品項、手動品項、AI 標籤保留規則）

**Files:**
- Modify: `apps/api/src/meals/routes.ts`（`itemsSchema`、POST / PUT 驗證）
- Modify: `apps/api/src/meals/repo.ts`（`buildItems`、`NewItem`）
- Test: `apps/api/test/meal-routes.test.ts`、`apps/api/test/meals-repo.test.ts`

**Interfaces:**
- Consumes: Task 1 `MealItemInput`、`isValidQuantity`、`ITEM_LIMITS`、`perUnit`；Task 2 欄位。
- Produces:
  - `itemEdited(old: MealItem, input: MealItemInput): boolean`（export，放 `meals/repo.ts`；PR 13.4 會重用）：名稱（trim 後）不同，或 `perUnit(old)` 與 `perUnit(input)` 的 kcal 差 > 1、任一營養素差 > 0.1，或單位不同 → true。只改份數 → false。
  - 新錯誤碼：`MealInputErrorCode` 加 `"invalid_item"`；route 回 400 `{ error: "invalid_item" }`，取代 `invalid_grams`。

規則：
- JSON schema：`required: ["name","quantity","unit","kcal","proteinG","carbG","fatG"]`；`id`、`foodId` 都可省略，但不能同時出現（`not: { required: ["id","foodId"] }`）。`unit` 用 `enum: MEAL_UNITS`；數值的 min / max 用 Global Constraints。
- Handler 額外檢查：`isValidQuantity`、kcal 為整數、營養素最多 1 位小數、名稱 trim 後 1–100 字。失敗回 `invalid_item`。
- `buildItems`：
  - 有 `id`：必須屬於這一餐（否則 `unknown_item`）；`foodId` 沿用舊值；`aiConfidence` = `itemEdited(old, input) ? null : old.aiConfidence`。
  - 有 `foodId`：必須存在（否則 `unknown_food`）；數值用 input 的。
  - 兩者皆無：手動品項，`foodId = null`、`aiConfidence = null`。
  - `grams`：unit 是 `g` 時 = quantity；是 `ml` 或其他單位時沿用舊值乘上份數比例（`old.grams * input.quantity / old.quantity`，舊值 null 就 null）；新品項非 g 一律 null。
  - 名稱存 trim 後的值。

- [ ] **Step 1: 寫失敗測試**
  - `meal-routes.test.ts`：
    - `PUT renames and sets kcal` — 改名「茶葉蛋」、quantity 2、unit「顆」、kcal 140 → 200，回傳品項 `name === "茶葉蛋"`、`kcal === 140`、`aiConfidence === null`。
    - `keeps aiConfidence when only quantity changes or nothing changes` — AI 草稿品項（quantity 1、份、kcal 205、aiConfidence 0.7）原樣送回 → `aiConfidence === 0.7`；quantity 改 2、總量照比例加倍 → 仍 0.7。
    - `POST accepts a manual item` — 無 id 無 foodId → 201，`foodId === null`。
    - `rejects invalid items` — `quantity: 0.2`、`quantity: 1.255`、`kcal: 10.5`、`name: "  "`、`name` 101 字、`unit: "斤"`、同時帶 `id` 與 `foodId` → 各自 400。
  - `meals-repo.test.ts`：`itemEdited` 的表格測試（改名 true、改每單位 kcal 2 true、kcal 誤差 1 false、只改份數 false、改單位 true）。
- [ ] **Step 2: 跑測試確認失敗** — `npm test -w @gac/api -- meal-routes meals-repo` → FAIL
- [ ] **Step 3: 實作 routes 與 `buildItems`、`itemEdited`**
- [ ] **Step 4: 跑測試確認通過** — `npm test -w @gac/api` 全部 PASS；`npm run typecheck -w @gac/api` 通過
- [ ] **Step 5: Commit** — `feat(api): accept full meal items with name, quantity and nutrition`

---

### Task 4: LIFF 修改頁

**Files:**
- Modify: `apps/liff/src/pages/meal/MealEdit.tsx`
- Create: `apps/liff/src/pages/meal/MealItemCard.tsx`（單一品項卡片，從 `MealEdit` 抽出）
- Modify: `apps/liff/src/pages/meal/FoodSearch.tsx`（加「找不到？自己輸入」按鈕，呼叫新 prop `onManual(): void`）
- Modify: `apps/liff/src/theme.ts`（新卡片版面所需樣式）
- Test: `apps/liff/src/pages/meal/MealEdit.test.tsx`、`apps/liff/src/pages/meal/FoodSearch.test.tsx`

**Interfaces:**
- Consumes: Task 1 全部；Task 3 的 API 形狀與 `invalid_item` 錯誤碼。
- Produces（`MealEdit` 內部）：
  - `Line = { key; id?; foodId?; aiConfidence: number | null; name: string; unit: MealUnit; quantity: string; per: { kcal: string; proteinG: string; carbG: string; fatG: string } }`：輸入中的字串狀態；送出時用 `totalFor(per, quantity, unit)` 算總量。
  - 從 `MealItem` 建立：`per = perUnit(item, item.quantity, item.unit)`。
  - 從 TFDA `Food` 建立：`unit "g"`、`quantity "100"`、`per = food.per100g`（null 營養素當 0）。
  - 手動：`name ""`、`unit "份"`、`quantity "1"`、`per` 全 `"0"`，名稱框自動 focus。
  - `MealItemCard` props：`{ line: Line; onChange(next: Line): void; onRemove(): void }`

卡片版面（spec 第 4 節）：
```
[ 名稱輸入框            ] (AI 估計)          [🗑]
  [−] [ 2 ] [+]  [顆 ▾]                小計 150 kcal
  每顆 75 kcal · 蛋白質 7 g  ▸ 修改
  └ 展開：每顆 熱量 / 蛋白質 / 碳水 / 脂肪 四個輸入框
```
- 「每顆」文字：basis 1 時「每{unit}」，g / ml 時「每 100 {unit}」。
- 「AI 估計」標籤：`aiConfidence !== null` 且名稱與 per 都沒被改過（前端用和 `itemEdited` 相同的門檻判斷，僅影響顯示）。
- 份數 − / +：用 `quantityStep(unit)`，夾在 `QUANTITY_LIMITS` 內。
- 驗證錯誤文字：份數「份數要在 0.25–2000 之間，最多小數 2 位」；熱量「熱量要是 0–20000 的整數」；名稱「請輸入名稱」。任一錯誤時「儲存並確認」停用。
- 合計列沿用現有樣式。

- [ ] **Step 1: 寫失敗測試**（`MealEdit.test.tsx`，沿用檔案內既有的 fetch mock 方式）
  - `renames an item and edits per-unit kcal` — 改名、展開修改每單位 kcal 為 70、份數 2 → PUT body 品項 `{ name: "茶葉蛋", quantity: 2, unit: "顆", kcal: 140 }`。
  - `shows per-unit kcal for half portions` — 品項 `quantity 0.5、unit 碗、kcal 140` → 顯示「每碗 280 kcal」。
  - `round-trips a legacy gram item unchanged` — `quantity 150、unit g、kcal 248、proteinG 46.5` 不改直接儲存 → body 的 kcal 248、proteinG 46.5。
  - `disables save while a field is empty` — 清空份數 → 按鈕 disabled、顯示份數錯誤、合計不含 `NaN`。
  - `adds a manual item` — 按「找不到？自己輸入」→ 出現名稱為空的新卡片，名稱框取得 focus。
  - `steps g items by 10 and others by 0.5`。
- [ ] **Step 2: 跑測試確認失敗** — `npm test -w @gac/liff -- MealEdit FoodSearch` → FAIL
- [ ] **Step 3: 實作 `MealItemCard`、改 `MealEdit`、`FoodSearch`、樣式**
- [ ] **Step 4: 跑測試確認通過** — `npm test -w @gac/liff` 全部 PASS；`npm run typecheck` 通過
- [ ] **Step 5: Commit** — `feat(liff): edit meal item name, quantity, unit and nutrition`

---

### Task 5: bot 顯示份數

**Files:**
- Modify: `apps/bot/app/api_client.py`（`MealItem` 加 `quantity: float`、`unit: str`，`grams: float | None`；解析時 `grams` 可能是 null）
- Modify: `apps/bot/app/messages.py`（`_meal_item_row(name, quantity, unit, kcal)`）
- Test: `apps/bot/tests/test_messages.py`、`apps/bot/tests/test_internal.py`（或解析 API 回應的那個測試檔）

**Interfaces:**
- Consumes: API 回應品項的 `quantity`、`unit`、`grams`（可為 null）。
- 顯示規則：`g` / `ml` →「名稱 150 g」；其他 →「名稱 2 顆」（數字用既有 `_num`）。

- [ ] **Step 1: 寫失敗測試** — `test_meal_item_without_grams_renders_quantity_and_unit`（`quantity=2, unit="顆", grams=None` → 文字「茶葉蛋 2 顆」）；`test_gram_item_renders_g`（`quantity=150, unit="g"` →「白飯 150 g」）；API 解析測試：`grams: null` 不丟例外。
- [ ] **Step 2: 跑測試確認失敗** — `cd apps/bot && uv run pytest tests/test_messages.py -q` → FAIL
- [ ] **Step 3: 實作**
- [ ] **Step 4: 跑測試確認通過** — `cd apps/bot && uv run pytest -q` → PASS；`uv run ruff check .`
- [ ] **Step 5: Commit** — `feat(bot): show meal item quantity and unit`

---

### Task 6: 驗證

- [ ] `npm run typecheck`、eslint、prettier、`npm test`（全部 workspace）、bot `uv run pytest -q`。
- [ ] **prod 遷移前檢查（唯讀，先問使用者）**：對 Neon Singapore 跑
  `select count(*) filter (where grams < 0.25 or grams > 2000) as out_of_range, count(*) filter (where char_length(name) > 100) as long_names from meal_items;`
  兩者都是 0 才部署；不是 0 就在遷移裡先修正並更新本計畫。
- [ ] 瀏覽器窗格 390 px：開 AI 草稿（淺色）改名、改熱量、改份數、加手動品項、儲存；開舊的 g 品項（深色）確認每 100 g 顯示正確。
- [ ] 部署順序寫進交接備註：CI `migrate` job 先跑，再 `deploy-api`；`deploy-liff` 等 `deploy-api`；`deploy-bot` 可任意順序（兩種回應都吃）。遷移在新 api 上線前執行，舊 api 靠 unit 預設 `'g'` 與 trigger 仍可寫入。

## 狀態

- 已合併：[PR #36](https://github.com/papa-Zhao/gym-assistant-coach/pull/36)，merge commit `c7e3b5e`（2026-11-30，GitHub 時間 UTC）。以下是合併前的紀錄。

- 已開 [PR #36](https://github.com/papa-Zhao/gym-assistant-coach/pull/36)（分支 `pr13-1-meal-quantity`，2026-11-30），尚未合併。
- 測試：shared 80、api 508、liff 279、bot 233，全部通過；typecheck、eslint、prettier 乾淨；`db:generate` 無 schema 變更。
- 已驗證：遷移回填（PGlite 舊資料，總量不變）、舊 api 插入形狀（只有 grams）仍可寫入、390 px 淺色／深色瀏覽器檢查。
- prod 唯讀前檢查（2026-11-30，Neon `long-darkness-88670332`，read only 交易）：`meal_items` 共 31 列，`grams` 超出 0.25–2000 的 0 列（範圍 15–600），名稱超過 100 字的 0 列（最長 30 字）。可以部署。
- 待辦：實體手機看一次。

## 交接備註

- 偏離計畫的決定：
  - `itemEdited` 改成比對總量（舊總量 × 份數比例，kcal ±1、營養素 ±0.1），不是每單位。
  - LIFF 未改每單位欄位時，總量 = 原始總量 × 份數比例。
  - bot 份數用新的 `_quantity`（保留 2 位小數），不用 `_num`。
  - `gramsFor` 超過 99999.9 或換單位時存 null。
  - ApiError `invalid_grams` 改名 `invalid_item`。
- 部署：migration 先跑；`unit` 預設 `'g'` 加上 trigger（`meal_items_quantity_from_grams`）讓舊 api 在部署空窗仍可寫入。`deploy-liff` 改成等 `deploy-api`；bot 可任意順序（兩種回應都吃）。
- 回滾：0015 之後只回滾 api image，會讓 grams 為 null 的品項在舊程式讀成 0 g；要回滾請還原 Neon 備份。
- 已知小問題（延後）：
  - `lineFromFood` 未四捨五入 `per100g.kcal`。
  - 總量超限沿用 `KCAL_ERROR` 文字。
  - 手動品項一出現就顯示「請輸入名稱」。
  - 還原欄位後 AI 標籤仍隱藏。
  - bot `_meal_item` 對只有單一鍵或 null 的回應會丟例外。
  - client 與 server 在 ≤1 kcal 修改時 AI 標籤可能不一致。

## 下一個 PR 需要知道的事

- PR 13.2（全部 AI 改 Gemini）不依賴本 PR 的資料模型，可以和 13.1 平行，但 13.3 依賴兩者。
- 草稿品項目前由 `sanitizeItem` 轉成 `unit "g"`；PR 13.3 改成 AI 直接輸出 `quantity` / `unit` / 每單位營養，記得把這段臨時轉換刪掉。
- `itemEdited(old, input)` 在 `apps/api/src/meals/repo.ts`；PR 13.4 判斷「要不要記成我的食物」直接用它。注意它是總量比對，不是每單位。
- 已有評測腳本 `apps/api/scripts/meal-photo-eval.ts`（`npm run eval:meal-photo`，照片放本機資料夾、`cases.json` 給 kcal 範圍）。PR 13.3 擴充它，不要另寫一支。
- migration 編號：本 PR 用 0015；PR 11.2 要改號（0016 以後）。
- PR 13.2 要刪掉 0015 的 trigger 與 function（`meal_items_quantity_from_grams`）並移除 `unit` 預設（schema 與新 migration）。
- PR 13.4 之前要讓 `lineFromFood` 四捨五入 kcal（若新增自訂食物）。
