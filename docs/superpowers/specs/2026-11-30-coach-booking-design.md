# 教練約課 — 設計

日期：2026-11-30　狀態：草稿，待核准

## 1. 目的與背景

World Gym 有三位真實的教練要帶自己的學員使用。現在約課都在 LINE 上一來一往地喊時間，很麻煩。

這一版的目標是取代這種來回。學員可以自己看空檔、按一下就約好；教練也可以主動排課，由學員按接受。

這是規格書第 2 期「教練與約課」（`docs/specs/2026-10-15-gym-assistant-coach-design.md` §11）的第一刀，只做約課。

**成功的樣子**：三位教練和他們的學員不再用聊天訊息約時間，所有課都在 LIFF 裡排定，雙方都看得到同一份行程。

## 2. 目標、非目標、反目標

**目標**
- 教練設定每週固定時段和例外日。
- 學員看自己教練的空檔，自己預約，前提是教練允許。
- 教練替學員排課，學員接受後才成立。
- 教練排課邀請和取消，用 LINE 推播通知對方。其他狀態變化只在 LIFF 顯示（見 §7.3）。
- 雙方都能在 LIFF 看到即將到來的課和歷史紀錄。

**非目標（這一版不做）**
- 教練申請與審核。三位教練由管理員直接在資料庫設定 `users.role = 'coach'`。
- 學員數據授權（教練看訓練與飲食數據）、指派課表、留言。
- 上課前提醒、管理後台、檢舉、金流、堂數或課程包。
- 重複排課，例如「每週三固定 19:00」。教練只能一堂一堂排。
- 多種課程長度。一律 60 分鐘。

**反目標（就算功能能用，出現這些也算失敗）**
- 同一位教練同一時間出現兩堂課，包括「待接受」和「已成立」重疊。
- 學員看到或約到其他教練的空檔。
- 約課流程仍然需要雙方在聊天裡確認時間。

## 3. 限制

- 時區一律 `Asia/Taipei`，台灣沒有日光節約時間。資料庫存 `timestamptz`，每週規則存星期加當地時間。
- 沿用現有技術：Fastify + Drizzle（api）、React LIFF、Python bot 負責推播、Cloud Scheduler 呼叫 `/jobs/*`。
- **LINE 推播額度**：目前是免費方案，每月 200 則，而且和訓練完成通知共用（`docs/launch/cost-estimate.md`）。因此只推重要事件，見 §7.3。
- 所有 api 查詢都限制在目前使用者的範圍內，教練權限也在 api 統一檢查（規格書 §5）。

## 4. 做法比較

| 做法 | 內容 | 取捨 |
|---|---|---|
| **A. 即時計算空檔 + exclusion constraint（採用）** | 存每週規則、例外日、預約。查詢時把規則減去例外和已有的預約算出空檔。`bookings` 用 `btree_gist` + `tstzrange` 的 exclusion constraint，防止同一教練有效的預約重疊。 | 改規則立即生效；臨時加開只是一筆預約；同時搶同一格時由資料庫保證只有一筆成功。查詢稍微複雜一點。 |
| B. 預先產生時段格子 | 每天依規則產生未來 14 天的時段資料，預約就是佔用其中一格。 | 查詢簡單，但規則一改就要重算，還要處理已被佔用的格子；臨時加開要另外補格子，兩份資料容易對不上。 |
| C. 串接教練的 Google 日曆 | 用教練的日曆當作空檔來源。 | 三位教練都要做 OAuth 授權和同步，成本高，對減少來回沒有額外幫助。 |

使用者選擇 A。這也和規格書原本的規劃一致。

## 5. 使用者已決定的事

1. 教練每週時段大致固定，偶爾有例外；每堂 60 分鐘。
2. 兩種方向都要：學員自己預約，以及教練替學員排課。
3. 教練排課要學員按「接受」才成立。
4. 教練可以設定學員能不能自己預約，設定是**以教練為單位**，一個開關套用到他所有學員，不是每個學員分開設定。關閉時，學員只能被教練排課。
5. 用做法 A。

## 6. 資料模型

新增 migration `0016_coach_booking.sql`（原訂 `0015`，因 PR #36 先用掉而改號），並執行 `CREATE EXTENSION IF NOT EXISTS btree_gist`。Neon 支援這個擴充套件。

### `coach_settings`
| 欄位 | 說明 |
|---|---|
| `coach_user_id` uuid PK → users | 必須是 `role = 'coach'`，由 api 檢查 |
| `self_booking_enabled` boolean，預設 `true` | 學員能否自己預約 |
| `invite_code` text unique | 邀請連結用的隨機碼，可重新產生，重新產生後舊碼失效 |
| `updated_at` timestamptz | |

### `coach_students`
| 欄位 | 說明 |
|---|---|
| `coach_user_id`, `student_user_id` → users，PK 為兩者組合 | |
| `linked_at` timestamptz | |
| `unlinked_at` timestamptz null | 解除綁定時填入，保留歷史 |

**我的決定**：一位學員同一時間只能綁定一位教練，用 partial unique index `(student_user_id) where unlinked_at is null` 實作。這符合 World Gym 一位學員跟一位教練的情況。學員點了另一位教練的邀請連結時，畫面會提示「要改綁到 X 教練嗎？」，確認後解除舊的綁定；原本的有效預約保留不動。

教練不能綁定自己。教練帳號本身也可以被別的教練綁定成學員，沒有理由禁止。

**解除綁定之後（我的決定）**：解除綁定有兩種情況：教練移除學員，或學員改綁別的教練。兩種處理方式相同：
- 雙方之間的 `pending` 邀請自動改成 `cancelled`（`cancelled_by = coach`），並通知學員。
- `confirmed` 的課保留。預約相關權限看的是「這筆預約的參與者」，不是「目前是否綁定」，所以雙方仍然能看到、也能依 §7.2 的規則取消這些課。
- 解除綁定後，教練不能再排新課給他，學員也看不到他的空檔。

### `availability_rules`
| 欄位 | 說明 |
|---|---|
| `id` uuid PK | |
| `coach_user_id` → users | |
| `weekday` smallint 0–6（0 = 週日） | |
| `start_time`, `end_time` time | 當地時間，`end_time > start_time`，不跨過午夜 |

同一位教練同一天可以有多段，例如早上和晚上。api 拒絕同一天內時段重疊的規則。

**改規則或新增例外時，已經約好的課怎麼辦（我的決定）**：已成立的課和待接受的邀請一律保留，不自動取消，也不擋下修改。存檔後回傳和新設定衝突的課程清單，畫面提示「以下 N 堂課不在新時段內」，由教練決定要不要逐堂取消。

### `availability_exceptions`
| 欄位 | 說明 |
|---|---|
| `id` uuid PK | |
| `coach_user_id` → users | |
| `date` date | 當地日期 |
| `start_time`, `end_time` time null | 兩個都是 null 代表整天不行；有值代表那天只有這段不行 |

**我的決定**：例外只用來「關閉」時段。要臨時加開，教練直接排課給學員就好，不需要「加開空檔」功能。

### `bookings`
| 欄位 | 說明 |
|---|---|
| `id` uuid PK | |
| `coach_user_id`, `student_user_id` → users，可為 null，`on delete set null` | 一方帳號被 purge 時，另一方的紀錄保留（我的決定） |
| `coach_name`, `student_name` text | 建立當下的顯示名稱快照，對方帳號刪除後仍能顯示 |
| `during` tstzrange | `[start, start + 60 min)` |
| `status` text | `pending` / `confirmed` / `declined` / `expired` / `cancelled` |
| `created_by` text | `student` / `coach` |
| `expires_at` timestamptz null | 只有 `pending` 才有 |
| `cancelled_by` text null | `student` / `coach` |
| `created_at`, `updated_at`, `responded_at`, `cancelled_at` timestamptz | |

約束：
```sql
EXCLUDE USING gist (coach_user_id WITH =, during WITH &&)
  WHERE (status IN ('pending', 'confirmed'))
```

**我的決定**：學員也不能同一時間有兩堂課，加上一條同樣形式、以 `student_user_id` 為鍵的 exclusion constraint。

一般學員會換教練，但一堂課的資料不因此改變；解除綁定後，原本的預約仍屬於那位教練。

## 7. 行為

### 7.1 空檔計算（學員端）

`GET /coach/availability?from=YYYY-MM-DD&to=YYYY-MM-DD`，範圍最多 14 天，從今天開始算。

1. 依規則展開每一天的時段，從每段的開始時間起每 60 分鐘切一格。不足 60 分鐘的尾巴捨去，例如 19:00–21:30 切成 19:00 和 20:00 兩格。
2. 移除和例外日重疊的格子。
3. 移除和該教練 `pending` 或 `confirmed` 預約重疊的格子，包括教練排在規則外、但時間壓到這格的課。
4. 移除開始時間早於「現在 + 2 小時」的格子。**我的決定**：避免學員臨時約課，教練來不及看到。

教練的 `self_booking_enabled = false` 時，這個 API 回傳空清單加上旗標，LIFF 顯示「目前由教練幫你排課」。

### 7.2 狀態轉換

| 動作 | 誰 | 條件 | 結果 |
|---|---|---|---|
| 學員預約 | 學員 | 已綁定、教練開啟自己預約、該格在 §7.1 的空檔中 | 直接成為 `confirmed`（不推播，教練在 `/coach` 看到） |
| 教練排課 | 教練 | 對象是自己目前的學員，開始時間在未來、對齊 :00 或 :30，**不受規則限制** | `pending`，`expires_at = min(建立時間 + 24h, 開始時間)`，**推播**學員 |
| 接受 | 學員 | `pending` 而且還沒過期 | `confirmed`（不推播） |
| 婉拒 | 學員 | `pending` | `declined`（不推播） |
| 撤回邀請 | 教練 | `pending` | `cancelled`（`cancelled_by = coach`），**推播**學員 |
| 取消 | 學員 | `confirmed`，而且開始時間在 24 小時之後 | `cancelled`，**推播**教練 |
| 取消 | 教練 | `confirmed`，開始時間在未來；**不受 24 小時限制** | `cancelled`，**推播**學員 |
| 失效 | 系統 | `pending` 並且 `expires_at <= now` | `expired`（不推播） |

- 重疊時資料庫會回 exclusion 錯誤，api 轉成 `409 slot_taken`，LIFF 顯示「這個時段剛被約走了」，並重新載入空檔。
- 取消的 24 小時門檻先寫成程式常數，不做成教練設定。

**失效處理**：
- 正確性不靠排程：每次寫入預約之前，在同一個 transaction 裡先把該教練已經過期的 `pending` 改成 `expired`。空檔查詢也把過期的 `pending` 視為無效。這樣即使排程還沒跑，過期的邀請也不會擋住時段。
- 不需要排程：失效不推播，所以不新增 `/jobs/bookings`。

### 7.3 通知

**只推重要事件（使用者決定）**：只推對方不知道就會出問題的事件，以節省 LINE 免費方案的額度（每月 200 則，和訓練完成通知共用）。

| 事件 | 推播給 |
|---|---|
| `invited`：教練排課邀請 | 學員 |
| `cancelled`：任一方取消已成立的課、教練撤回邀請、解除綁定時邀請自動撤回、帳號刪除時課程取消 | 另一方 |

其他事件不推播，只在 LIFF 顯示：學員自己預約、接受、婉拒、失效。
- 教練的 `/coach` 行程頁標出「新預約」，以及最近 7 天內被接受、婉拒或失效的邀請。用 `updated_at` 和「上次開啟行程頁的時間」比較，在 `coach_settings` 存 `schedule_seen_at`。
- 學員的 `/bookings` 最上面顯示待接受的邀請。

實作：
- 沿用 api → bot 的推播路徑（`apps/api/src/notify/bot.ts`）。在 bot 新增 `POST /internal/notify/booking`，payload 是 `{ lineUserId, event, booking: { coachName, studentName, startsAt } }`，`event` 只有 `invited` 和 `cancelled` 兩種。
- 訊息用繁體中文 Flex，採用設計稿的「Flex C 精簡文字」（使用者 2026-11-30 選定）：寬 260px 左右的小卡，內容是標題、日期時間、一行灰字說明，分隔線下方一個文字按鈕（邀請是「回覆邀請」，取消是「看我的課表」），按鈕開啟 LIFF `/bookings`。取消通知的標題用 danger 色 `#A8322D`。訊息裡沒有接受或婉拒按鈕，所以 bot 不需要處理 postback。
- 推播失敗只記 log，不讓預約失敗；額度用完後推播會失敗，這也算推播失敗，處理方式相同。這和訓練完成通知的做法一樣。
- 額度用完時不做計數或預先停推，靠 LIFF 的顯示補上。

## 8. LIFF 畫面

新增路由 `bookings`、`coach`、`join`，加進 `apps/liff/src/router.ts`。設計稿：<https://claude.ai/artifact/UiAoNNYwkwB3v2XD3w6AQr>。使用者 2026-11-30 選定「學員 B 依日清單」和「教練 B 行程卡片」，配色與字型沿用 `packages/shared/src/tokens.ts`。以下是內容大綱。

**學員：`/bookings`**（學員 B）：分成「我的課」和「找空檔」兩個分頁。
- 最上面：待接受的邀請，附「接受 / 婉拒」按鈕。
- 即將到來的課，可以取消；24 小時內的課顯示「已無法取消，請聯絡教練」。
- 教練開啟自己預約時，下方顯示未來 14 天的空檔，依日期分組，點一下確認後預約。
- 沒有綁定教練時，顯示「請向教練索取邀請連結」。

**學員：`/join?code=…`**
- 顯示教練名字，按「加入」後完成綁定。已經綁定其他教練時，提示改綁。

**教練：`/coach`**（教練 B；`role` 不是 `coach` 時顯示「沒有權限」）：底部有「行程 / 學員 / 設定」三個分頁，「排課」是浮動按鈕。行程頁最上面是「上次查看後有 N 個變化」摘要，下面依日期列出課程，每堂標出狀態（已確定 / 待接受）。
- 行程：未來的課，依日期分組，標出待接受和已成立；可撤回或取消。
- 排課：選學員 → 選日期 → 選時間，以 30 分鐘為單位，並標出和規則及現有課程衝突的時間。
- 學員：名單、邀請連結和 QR code，可重新產生，也可移除學員。
- 設定：每週時段、例外日、「學員可自行預約」開關。

**進入點（我的決定）**：沿用全體共用的 rich menu（`gac-main-v1`），只放一個「約課」按鈕，連到 `/bookings`。LIFF 依 `role` 判斷，教練自動轉到 `/coach`。不做 per-user rich menu，因為管理員直接改資料庫設定教練身分時，沒有觸發點可以切換選單。實際放哪一格，跟著設計稿決定。

## 9. 權限與隱私

- 所有 `/coach/*` 管理 API 都要求 `role = 'coach'`；教練只能讀寫自己的設定、自己的學員和自己的預約。
- 學員只能看到自己的教練、自己的預約，以及教練的空檔；空檔只回傳時間，不包含其他學員的資訊。
- 教練看得到學員的 LINE 顯示名稱，因為綁定就是學員主動加入。看不到學員的訓練或飲食數據，那是之後「數據授權」的範圍。
- 使用者刪除帳號時：他的 `pending` 和 `confirmed` 預約改成 `cancelled` 並通知對方，綁定解除。後續依現有的 purge 流程（`apps/api/src/jobs/purge.ts`）硬刪 `users` 時，`bookings` 的外鍵設為 null，另一方的紀錄靠名稱快照繼續顯示；被刪除那一方的 `coach_settings`、規則、例外和綁定則跟著 cascade 刪除。資料匯出（`apps/api/src/users/export.ts`）要加入預約紀錄。
- 隱私權政策要補一句「教練可看到你的顯示名稱與約課紀錄」。

## 10. 需要使用者決定的事

無。推播額度已決定為「只推重要事件」（§7.3）。

## 11. 拆分 PR（建議順序）

1. **13.1 綁定與教練設定**：migration（全部資料表）、邀請碼、`/join`、教練的學員名單、`self_booking_enabled`、權限檢查。
2. **13.2 時段**：每週規則、例外日、空檔計算 API（含單元測試：切格、例外、重疊、2 小時門檻、時區）。
3. **13.3 學員預約**：學員預約、取消、`/bookings` 畫面、`409 slot_taken`。
4. **13.4 教練排課**：邀請、接受、婉拒、撤回，教練行程畫面，失效處理（寫入前清理、空檔查詢忽略過期邀請）。
5. **13.5 通知**：bot 的 `/internal/notify/booking`、Flex 訊息、教練行程頁的「新」標記、約課入口。

每個 PR 結尾都要有「狀態 / 交接備註 / 下一個 PR 需要知道的事」。

## 12. 留給實作者決定

- API 路徑的細部命名、request 和 response 的 shape（放在 `packages/shared`）。
- 空檔計算放在 SQL（`generate_series`）還是 TypeScript。建議 TypeScript，比較好測，只要最後寫入時仍由 exclusion constraint 把關。
- 設計稿以外的畫面細節，例如學員名單、設定頁、`/join`，比照設計稿的元件風格自行處理。
