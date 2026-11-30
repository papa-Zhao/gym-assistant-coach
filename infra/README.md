# 部署手冊

GCP（Cloud Run、Artifact Registry、GCS、Secret Manager）以 Terraform 管理，LIFF 放在 Firebase Hosting，資料庫為 Neon（`aws-ap-southeast-1`）。CI 只透過 Workload Identity Federation（WIF）取得 GCP 權限，不存放長期金鑰。

標示 **【使用者自行操作】** 的步驟涉及密碼或金鑰，請自己執行，不要交給 agent 或貼到對話中。

## 1. 前置作業

**【使用者自行操作】** 登入 Application Default Credentials（Terraform 使用）：

```sh
gcloud auth login
gcloud auth application-default login
```

## 2. Bootstrap

建立 GCP 專案、連結帳單、啟用必要 API，並建立 Terraform state bucket（可重複執行）：

```sh
./infra/bootstrap.sh <project-id>
```

腳本會用實際的 project id 改寫三個檔案：`infra/terraform.tfvars`、`infra/backend.hcl`、`.firebaserc`。**第一次部署前請先 commit 這三個檔案**，因為 CI 的 `deploy-liff` 需要真正的 `.firebaserc`：

```sh
git add infra/terraform.tfvars infra/backend.hcl .firebaserc
git commit -m "chore(infra): set real project id"
```

## 3. Terraform

```sh
cd infra
terraform init -backend-config=backend.hcl
terraform apply \
  -target=google_secret_manager_secret.database_url \
  -target=google_secret_manager_secret_iam_member.api_database_url \
  -target=google_secret_manager_secret.line_channel_secret \
  -target=google_secret_manager_secret.line_channel_access_token \
  -target=google_secret_manager_secret_iam_member.bot_line_channel_secret \
  -target=google_secret_manager_secret_iam_member.bot_line_channel_access_token \
  -target=random_password.api_session_secret \
  -target=google_secret_manager_secret.api_session_secret \
  -target=google_secret_manager_secret_version.api_session_secret \
  -target=google_secret_manager_secret_iam_member.api_session_secret \
  -target=google_secret_manager_secret.anthropic_api_key \
  -target=google_secret_manager_secret_iam_member.api_anthropic_api_key
```

上面先只建立 secret 與存取權限：`api` 以 `latest` 掛載 `database-url`、`bot` 掛載 LINE secret，這些 secret 沒有版本時 Cloud Run revision 會啟動失敗。接著依第 4 節寫入 `database-url`、依 [LINE 設定手冊](../docs/line-setup.md) 寫入 LINE secret，然後才做完整套用：

```sh
terraform apply
```

會建立 Cloud Run（`api`、`bot`）、Artifact Registry、私有照片 bucket（90 天後自動刪除）、Secret Manager、WIF、Firebase Hosting site，以及帳單預算。

預算為 NT$1,000（帳單帳戶幣別為 TWD），通知門檻：30%、100%、預測 100%。

## 4. Neon 與 `database-url`

**【使用者自行操作】**

1. 在 Neon 建立專案：region 選 `aws-ap-southeast-1`，資料庫名稱 `gac`。
2. 把連線字串寫入 Secret Manager。migration 請使用直連（非 pooled）連線字串。先用 `read -rs` 把連線字串讀進 `URL` 變數（輸入不會顯示，也不會進入 shell 歷史），不要 commit：

```sh
read -rs URL
printf %s "$URL" | gcloud secrets versions add database-url --project <project-id> --data-file=-
```

### Anthropic API key（`anthropic-api-key`，legacy）

> **Legacy**：PR 13.2 起 AI 改用 Gemini，新程式不再讀 `ANTHROPIC_API_KEY`。此 secret 與 Cloud Run 變數暫時保留，清理 PR 會移除，本節屆時一併刪除。

**【使用者自行操作】** 只有 PR 13.2 之前的 api image 需要 `ANTHROPIC_API_KEY`（以 `latest` 掛載 `anthropic-api-key`）：13.2 上線過程中，舊 revision 仍在服務時 secret 必須有版本，否則 revision 無法啟動。**新環境（直接從 13.2 以後開始）不需要 Anthropic 金鑰，也可跳過第 4 步**；但清理 PR 之前 `infra/run.tf` 仍掛載這個變數，secret 沒有版本 revision 一樣無法啟動，所以第 1–3 步仍要做，第 2 步填任意佔位值即可。順序：

1. 只建立 secret 與存取權限（targeted apply）：

   ```sh
   terraform -chdir=infra apply \
     -target=google_secret_manager_secret.anthropic_api_key \
     -target=google_secret_manager_secret_iam_member.api_anthropic_api_key
   ```

2. 寫入金鑰。腳本會用 `read -rs` 提示輸入（不顯示、不進 shell 歷史），並經 stdin 傳給 Secret Manager，金鑰不會出現在參數、環境變數或檔案：

   ```sh
   infra/scripts/set-anthropic-key.sh <project-id>
   ```

3. 完整 apply：

   ```sh
   terraform -chdir=infra apply
   ```

4. 到 Anthropic console 設定每月用量上限。
5. 合併使用它的 PR。

### Gemini API key（`gemini-api-key`）

**【使用者自行操作】** PR 13.2 起 `api` 以 `GEMINI_API_KEY`（以 `latest` 掛載 `gemini-api-key`）呼叫 Gemini。secret 沒有版本時 revision 無法啟動，所以必須依下列順序進行。

> **必須使用付費等級**：Gemini API 免費等級的資料可能被用於改進 Google 產品，本專案會送出使用者的餐點照片與對話，**不可使用免費等級**。API key 必須來自已開啟計費的 GCP 專案。

1. 在 Google AI Studio 用**已開啟計費**的 GCP 專案建立 API key（付費等級；免費等級的資料可能被用於改進產品，不可使用）。
   建議到 Cloud Console → **APIs & Services → Credentials** 編輯這把 key，在 **API restrictions** 選「Restrict key」，只勾 **Generative Language API**，萬一外洩也不能拿去呼叫其他 API。
2. 只建立 secret 與存取權限（targeted apply）：

   ```sh
   terraform -chdir=infra apply \
     -target=google_secret_manager_secret.gemini_api_key \
     -target=google_secret_manager_secret_iam_member.api_gemini_api_key \
     -target=google_secret_manager_secret_iam_member.deployer_gemini_api_key
   ```

   最後一個 target 讓 deployer 有此 secret 的 `roles/secretmanager.viewer`（只能看 metadata，讀不到金鑰）；deploy 的 `migrate` job 會用它確認 secret 已有啟用的版本，沒有就停止部署。

3. 寫入金鑰。腳本會用 `read -rs` 提示輸入（不顯示、不進 shell 歷史），並經 stdin 傳給 Secret Manager：

   ```sh
   infra/scripts/set-gemini-key.sh <project-id>
   ```

4. 完整 apply（Cloud Run 這時會同時有 `GEMINI_API_KEY` 與 `ANTHROPIC_API_KEY` 兩個變數）：

   ```sh
   terraform -chdir=infra apply
   ```

5. 之後才合併 PR 13.2，讓 deploy 跑。
6. 在 Cloud Billing 設預算警示（見第 11 節）。

## 5. GitHub secret

**【使用者自行操作】** 建立 Neon API key 後存成 Actions secret（指令會提示輸入值）：

```sh
gh secret set NEON_API_KEY
```

## 6. GitHub variables

`deploy.yml` 使用七個 `vars.*`。其中 `WIF_PROVIDER` 與 `DEPLOYER_SA` 來自 Terraform output（在 `infra/` 目錄下執行），其餘自行填入：

| 變數              | 來源                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------ |
| `GCP_PROJECT_ID`  | 你的 project id（同 bootstrap 參數）                                                       |
| `GCP_REGION`      | `asia-southeast1`                                                                          |
| `WIF_PROVIDER`    | `terraform output -raw wif_provider`                                                       |
| `DEPLOYER_SA`     | `terraform output -raw deployer_sa_email`                                                  |
| `NEON_PROJECT_ID` | Neon console 的專案設定（Project settings 中的 Project ID）                                |
| `LIFF_ID`         | LINE LIFF app 的 ID，見 [LINE 設定手冊](../docs/line-setup.md)                             |
| `API_URL`         | `https://api-<project number>.asia-southeast1.run.app`，或 `terraform output -raw api_url` |

```sh
gh variable set GCP_PROJECT_ID --body "<project-id>"
gh variable set GCP_REGION --body "asia-southeast1"
gh variable set WIF_PROVIDER --body "$(terraform output -raw wif_provider)"
gh variable set DEPLOYER_SA --body "$(terraform output -raw deployer_sa_email)"
gh variable set NEON_PROJECT_ID --body "<neon-project-id>"
gh variable set LIFF_ID --body "<liff-id>"
gh variable set API_URL --body "$(terraform output -raw api_url)"
```

`LIFF_ID` 與 `API_URL` 會在 deploy 時以 `VITE_LIFF_ID`、`VITE_API_URL` 傳給 LIFF 建置。

其他輸出（`api_url`、`bot_url`、`liff_url`、`registry`）可用 `terraform output` 查看。

## 7. LINE 設定

建立 LINE 官方帳號、LINE Login channel、LIFF app，並把 channel secret 與 access token 寫入 Secret Manager，請照 [LINE 設定手冊](../docs/line-setup.md)。注意順序：`database-url`、`line-channel-secret` 與 `line-channel-access-token` 沒有版本時，新 revision 無法啟動，所以先只建立 secret（第 3 節的 targeted apply），寫入值之後才做完整 `terraform apply`；並且要在 `pr3-line-auth` 分支、合併 PR 3 之前完成。`api-session-secret` 由 Terraform 自動產生（`random_password`，48 字元），不需手動處理。

## 8. 部署

push 到 `main` 且 CI 成功後，Deploy workflow 會自動執行：備份 Neon（建立 `pre-migrate-<sha>` branch）、執行 migration，再部署 api、bot 與 liff。也可手動觸發 `workflow_dispatch`。只有本 repo 的 `main` 能使用 deployer 服務帳號。

### PR 8.1 部署順序（照片記餐）

順序很重要，請依序執行：

1. **【使用者自行操作】** 先在本機執行 `terraform -chdir=infra apply`。plan 應該只有兩項變更：api Cloud Run 新增 `MEAL_PHOTOS_BUCKET` 環境變數，以及新增一個 IAM member（api 服務帳號對自己的 `roles/iam.serviceAccountTokenCreator`，供簽署照片網址）。舊版 api 會忽略這個環境變數，所以先 apply 不影響現有服務。
2. 再合併 PR。部署時會先備份資料庫，再套用 migration 0009。

反過來（先合併）會讓新版 api 因為缺少 `MEAL_PHOTOS_BUCKET` 而啟動失敗。

### 每日排程（PR 10.1）

Cloud Scheduler 的 `daily` 工作每天台北時間 04:00 以 `scheduler-invoker` 服務帳號簽 OIDC token（audience `gac-api-internal`）呼叫 api 的 `POST /jobs/daily`：刪除已申請刪除滿 6 天的帳號（含照片物件，每次最多 100 個），並清理超過 90 天的 AI 對話與課表。api 只接受 `SCHEDULER_SA_EMAIL` 這個帳號的 token。失敗會重試 1 次。

部署順序：

1. **【使用者自行操作】** 先在本機執行 `terraform -chdir=infra apply`。plan 會啟用 Cloud Scheduler API、新增 `scheduler-invoker` 服務帳號與 `daily` 排程，並在 api Cloud Run 新增 `SCHEDULER_SA_EMAIL` 環境變數。舊版 api 會忽略這個環境變數。
2. 再合併 PR。部署時會先備份資料庫，再套用 migration 0012。

反過來（先合併）會讓新版 api 因為缺少 `SCHEDULER_SA_EMAIL` 而啟動失敗。

手動觸發一次（例如部署後確認可以執行）：

```sh
gcloud scheduler jobs run daily --location=asia-southeast1
```

到 Cloud Logging 搜尋 `daily_job`，會看到刪除的帳號數與耗時。

## 9. 回滾：migration 出錯時

每次 migration 前會建立 Neon branch `pre-migrate-<sha>`，只保留最新 3 個。

1. 決定還原時間點：取 GitHub Actions 該次 Deploy 的 migrate job 開始時間，或 `pre-migrate-<sha>` branch 在 Neon **Branches** 頁顯示的建立時間，並取稍早於此的時間。
2. 在 Neon console 選取預設分支（`main` 或 `production`），進入 **Postgres database** > **Backup & Restore** > **Restore from history**。
3. 確認選在 **From history** 分頁，輸入上述時間（或切換為 LSN）。
4. 按 **Next**，檢視確認視窗後按 **Restore**。
5. 修正問題後 push 新 commit，或將 Cloud Run 回到前一個 revision。

注意：

- 還原是整個覆蓋，不是合併。所選時間點之後寫入預設分支的資料都會遺失。Neon 會先把還原前的預設分支另存為 `<分支名>_old_<timestamp>` branch，必要時可救回。
- 可還原的歷史長度依 Neon 方案而異，Neon 文件未列出各方案的天數，請查 Neon 的 History window 說明；要還原的時間點必須在此範圍內。
- 以上標籤取自 Neon 官方文件（branch-restore）。
- `pre-migrate-<sha>` 是 migration 前的快照，用來檢視或複製當時的資料。Neon 的「從另一個 branch 還原」要求來源為 root branch，因此不要把它當作還原來源。它只保留最新 3 個。

## 10. 監控與警示

`infra/monitoring.tf` 建立 email 通知管道、api 與 bot 的 `/health` uptime check（每 15 分鐘、3 個區域）、錯誤警示（10 分鐘內 5 次以上 5xx 或 ERROR log）與 p95 延遲警示（api 20 秒、bot 45 秒，持續 15 分鐘）。

1. **【使用者自行操作】** 提供警示信箱（不進 git），擇一：
   - 在 `infra/alert.auto.tfvars` 寫入 `alert_email = "<你的警示信箱>"`。這個檔案已在 `.gitignore`。
   - 或在 shell 執行 `export TF_VAR_alert_email=<你的警示信箱>`。

   換電腦時要重新提供，否則 Terraform 會要求輸入 `alert_email`。

2. **【使用者自行操作】** 執行 `terraform -chdir=infra apply`。
3. 收到警示信時：
   - 信件標題寫著是哪個服務（`api` 或 `bot`）與哪一種警示（uptime、errors、p95 latency）。
   - 先到 Cloud Run → 該服務 → **Logs**，篩選 `severity>=ERROR`，看最近的錯誤。
   - 再用瀏覽器打開該服務的 `/health`，應該回 `{"status":"ok",...}`。
   - bot 的 webhook 處理失敗也回 200，所以 bot 的問題主要看 ERROR log。
   - 問題解決後警示會自動關閉（最晚 30 分鐘）。

## 11. Gemini 用量與預算警示

**【使用者自行操作】**

1. 確認 API key 所屬的 GCP 專案已開啟計費（付費等級）。免費等級的資料可能被用於改進 Google 產品，不可使用。
2. 登入 <https://console.cloud.google.com/billing>，選擇帳單帳戶，到 **預算與快訊（Budgets & alerts）**。
3. 建立預算，範圍限定 **Generative Language API**（Gemini API）的服務，金額依 [`docs/launch/cost-estimate.md`](../docs/launch/cost-estimate.md)：AI 每人每月約 US$0.82（暫定，推廣價），約每 100 人 US$82；上線檢查清單以 200 人計，設 **US$165**。人數或價格變了（2027-01-01 起恢復標準價）就重算；通知門檻設 50%、100%、預測 100%，收件人包含自己。
4. 預算只會發警示、不會自動停用 API。收到警示後，到 Google AI Studio 或 Cloud 主控台查看用量，必要時調降或停用 API key。
5. 每日次數限制在程式內（photo 10、text 20、chat 20），可限制單一使用者的用量。
6. 超過配額或 Gemini 暫時不可用時，api 會回「AI 暫時忙不過來」，使用者其他功能照常。
7. 實際選單名稱以 Console 畫面為準。設定完在 PR 留言回報「已設定」。

## 疑難排解

- **`deploy-liff` 回 403**：在 `infra/wif.tf` 為 deployer 服務帳號加上 `roles/serviceusage.serviceUsageConsumer`（或 `roles/firebase.viewer`），再 `terraform apply`。
- **migrate job 說讀不到 `database-url`**：該 secret 還沒有任何版本（重做第 4 步），或 deployer 服務帳號沒有存取權限（確認 `infra/wif.tf` 的 `roles/secretmanager.secretAccessor` 已套用）。
- **重跑同一個 commit 的部署**：備份步驟會偵測到已存在的 `pre-migrate-<sha>` 並沿用，不會失敗，仍會清理舊備份。若備份步驟仍失敗，請檢查 `NEON_API_KEY` 與 `NEON_PROJECT_ID`。
