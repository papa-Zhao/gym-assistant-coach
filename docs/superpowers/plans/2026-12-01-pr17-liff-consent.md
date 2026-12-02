# PR 17: 在 LIFF 內同意條款（修邀請連結卡在同意流程）

## 問題

新學員點教練的邀請連結 `/join?code=…` 時，如果還沒加官方帳號好友、也沒同意條款，`POST /auth/liff` 會回 `consent_required`。LIFF 只顯示「請回到 LINE 聊天室按『我已滿 18 歲，同意並開始』」，但這個人沒有加好友，聊天室裡根本沒有那張卡片，流程就斷在這裡。就算他繞回去完成同意，邀請碼也已經不見了。

PR 16.1 把 `CONSENT_VERSION` 升到 `2026-12-01` 之後，所有舊使用者也會被擋在這一頁。舊歡迎卡的 postback 帶的是舊版本，按了會被 bot 忽略，使用者要先傳一則訊息，才會收到新的歡迎卡。

## 做法

- api 新增 `POST /auth/liff/consent`，body 是 `{ idToken, version }`：
  - 驗證 LINE ID token，失敗回 401。
  - `version` 不是目前的 `CONSENT_VERSION` 時回 409 `conflict`，避免舊版頁面記下舊版本。
  - `consentFromLiff`：沒看過的 LINE 使用者建立為 `active`；已存在的使用者不改 `status`，因為在 LIFF 同意不等於加好友，`unfollowed` 仍維持 `unfollowed`。接著記錄三份同意（terms、privacy、age_18_plus），然後發 session，回傳格式和 `/auth/liff` 相同。
- LIFF：
  - `consent_required` 時改顯示 `Consent` 頁，內容和 bot 的歡迎卡相同：說明文字、服務條款與隱私權政策兩列、「我已滿 18 歲，同意並開始」按鈕。
  - 成功後直接切成 `ready`。網址沒有變，所以原本打開的頁面（包含 `?code=`）會接著顯示。
  - 失敗時顯示可重試的錯誤；409 時顯示「條款剛更新」和「重新整理」按鈕。
  - `liff.login()` 改帶 `redirectUri: location.href`，在外部瀏覽器登入後不會遺失路徑和 query。

## 狀態

- 已合併：[PR #46](https://github.com/papa-Zhao/gym-assistant-coach/pull/46)，merge commit `b2460e9`（2026-12-01，GitHub 時間 UTC）。以下是合併前的紀錄。

- 已實作，分支 `pr17-liff-consent`（從 `origin/main` `f2640f4` 開出），尚未 commit、未開 PR。
- 測試：api 736、liff 427 全數通過；typecheck、eslint、prettier、LIFF build 皆乾淨。
- 已在瀏覽器預覽 `/preview/?page=join&code=abc&state=consent` 確認同意頁，尺寸 375px，淺色與深色都看過。

## 交接備註

- 在 LIFF 同意的人不會收到 bot 的 `consent_done` 卡。這是預期行為，他會直接回到原本打開的頁面。
- 部署順序：先部署 api，再部署 LIFF。順序反過來的話，LIFF 會打到不存在的端點並顯示「沒有成功」，但不會壞掉其他功能。
- bot 不用改。

## 下一個 PR 需要知道的事

- **LINE Developers 後台設定（程式碼做不到）**：LIFF app 的「加入好友選項」（bot link feature）請設成 `Aggressive`，讓使用者登入 LIFF 時一併被詢問是否加官方帳號好友。沒加好友的學員收不到約課推播。2026-12-02 使用者確認已設定完成。
- 之後可以考慮在 `/join` 成功頁用 `liff.getFriendship()` 檢查，沒加好友時顯示「加入官方帳號」提示。
- `docs/superpowers/specs/2026-12-01-follow-role-choice-design.md` 只改 bot 的 `consent_done`，和這個 PR 不衝突。
