# 教練申請與審核 — 設計

日期：2026-12-01　狀態：已核准

## 1. 目的與背景

要開放新教練自行申請。目前教練是管理員直接在資料庫改 `users.role = 'coach'`。

這是規格書第 2 期的「教練申請」（`docs/specs/2026-10-15-gym-assistant-coach-design.md` §11）。約課那版（`2026-11-30-coach-booking-design.md`）把它列為非目標。

**成功的樣子**：想當教練的人在 LIFF 填表送出；管理員在手機上審核；通過後申請人立刻能用教練功能，全程不用碰資料庫。

## 2. 目標、非目標、反目標

**目標**
- 使用者送出申請、查看狀態，被退回後可修改重送。
- 管理員在 LIFF 看待審清單，通過或退回。
- 審核結果用 LINE 推播通知申請人。

**非目標**
- 上傳證照照片。管理員自行確認本人身分與資格（與規格書 §11 不同，使用者已決定）。
- 停權或撤銷教練資格、審核紀錄查詢、已通過／已退回清單、檢舉處理。
- 教練公開頁面（簡介、專長、地點）、教練搜尋。學員仍只能用邀請連結綁定。
- 有新申請時通知管理員。
- 用申請姓名取代 LINE 顯示名稱。
- Rich menu 入口。

**反目標**
- 非管理員能讀到申請內容，或能審核。
- 未經通過就拿到教練功能。
- 審核通過讓管理員失去管理權限。
- 帳號刪除後申請資料還留著。

## 3. 做法比較

審核位置：

| 做法 | 取捨 |
|---|---|
| **A. LIFF 審核頁（採用）** | 多一個頁面和一組 admin API。手機可操作，有待審清單。 |
| B. LINE 訊息按鈕 | 不用頁面，但要改 bot postback；耗推播額度；訊息滑掉後難找。 |
| C. 指令腳本 | 工作量最小，但要自己想到去查，還要連正式資料庫。 |

審核依據：使用者選「只填文字」，不選證照照片（要處理敏感個資），也不選邀請碼（陌生人無法自行申請）。

## 4. 資料模型

新增一個 migration（編號取實作當下的下一號，目前是 `0019`）。

**`coach_profiles`**（沿用規格書的表名，每位使用者最多一列）

| 欄位 | 說明 |
|---|---|
| `user_id` uuid PK → users，`on delete cascade` | |
| `status` text | `pending` / `approved` / `rejected` |
| `full_name` text | 1–30 字 |
| `gym` text | 任教場館，1–50 字 |
| `intro` text | 簡介，1–500 字 |
| `reject_reason` text null | 最多 200 字 |
| `submitted_at` timestamptz | 重送時更新 |
| `reviewed_at` timestamptz null | |
| `reviewed_by` uuid null → users，`on delete set null` | |

重送直接覆蓋同一列，不保留舊版本。字串先去頭尾空白再檢查長度。

**`users.is_admin`** boolean，預設 `false`。

**我的決定（和對話中說的不同）**：不用 `role = 'admin'`。`role` 只能有一個值，管理員若同時是教練會互相蓋掉。管理員一次性設定：

```sql
UPDATE users SET is_admin = true WHERE id = '<你的 user id>';
```

`role` 的 check 允許值不動。

現有三位教練沒有 `coach_profiles` 列，行為不變，不回填。

## 5. API

全部需要登入 session。型別放 `packages/shared`。

| 端點 | 行為 |
|---|---|
| `GET /coach-application` | 回自己的狀態（`none` / `pending` / `approved` / `rejected`）、填過的欄位、退回原因 |
| `PUT /coach-application` | 送出或重送。只允許沒有申請或狀態 `rejected`；`pending` 或已是教練回 409。驗證失敗回 400 |
| `GET /admin/coach-applications` | 待審清單，舊的在前；含申請欄位、LINE 顯示名稱、送出時間；排除已刪除帳號 |
| `POST /admin/coach-applications/:userId/approve` | 通過 |
| `POST /admin/coach-applications/:userId/reject` | 退回，body 可帶 `reason` |
| `GET /me` | 增加 `isAdmin` |

- `/admin/*` 每次都查資料庫的 `is_admin`，不是就回 403。
- 通過與退回都以 `status = 'pending'` 為更新條件，已處理過回 409。連按兩次或兩邊同時操作只會生效一次。
- 通過在同一個 transaction 內：申請改 `approved`、`users.role = 'coach'`。帳號已刪除回 409。
- `coach_settings` 和邀請碼沿用現有的 `getOrCreateCoachSettings`，第一次開教練頁時建立。
- 狀態 `none` 但 `role = 'coach'`（手動設定的教練）時，`GET` 回 `approved`。

## 6. 畫面（LIFF）

**設定頁**多兩列。設定頁需要讀 `/me`；讀取失敗就不顯示這兩列，其他功能照常。
- 「申請成為教練」：`role` 不是 `coach` 時顯示。
- 「教練審核」：`isAdmin` 時顯示。

**`/apply`**
- 沒申請過：表單（姓名、任教場館、簡介），表單下方說明「這些資料只給管理員審核用，刪除帳號時一併刪除」。
- 審核中：顯示「審核中」和送出的內容，唯讀。
- 被退回：顯示原因，表單帶入舊內容，可重送。
- 已是教練：顯示說明和前往 `/coach` 的連結。

**`/admin`**
```
待審核 (1)
王小明（LINE：Ming）· World Gym 中山店
5 年重訓指導經驗…
[通過]  [退回]
```
- 通過和退回都要再確認一次；退回時可填原因。
- 沒有待審時顯示「目前沒有待審核的申請」。
- 非管理員打開顯示「沒有權限」。
- 409 時顯示「這筆已經處理過了」並重新讀清單。

## 7. 通知

bot 新增 `POST /internal/notify/coach-application`，驗證方式和現有 internal 端點相同。

| 結果 | 訊息 | 按鈕 |
|---|---|---|
| 通過 | 你的教練申請通過了 | 開 `/coach` |
| 退回 | 你的教練申請沒有通過（有原因就附上） | 開 `/apply` |

審核寫入成功後才推播。推播失敗只記 log，不回滾；申請人打開 `/apply` 仍看得到結果。log 不記申請內容和退回原因。

## 8. 個資

- `/me/export` 匯出自己的申請（不含 `reviewed_by`）。
- 帳號 purge 時靠 cascade 刪除。
- `privacy.html` 第 2 節加上「教練申請：姓名、任教場館、簡介，僅管理員審核使用」。
- **我的決定**：不升 `CONSENT_VERSION`。升版會要求所有使用者重新同意，但只有主動申請的人會提供這些資料，而且表單上已告知。如果你希望升版，請改這點。

## 9. 測試

- api：權限（一般使用者、教練、管理員）、各狀態下的送出、重複審核、帳號已刪除、欄位驗證、匯出、推播失敗不影響結果。
- LIFF：`/apply` 四種狀態、`/admin` 清單與 409、設定頁兩列的顯示條件。
- bot：新端點的驗證與兩種訊息。

## 10. 留給實作者

檔案切分、元件樣式（沿用現有 `card` / `row`）、分幾個 PR。部署順序：migration → bot → api → LIFF。
