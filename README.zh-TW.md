[English](README.md)

# AI 個人記帳系統 — LINE 版

在 LINE 傳送自然語言訊息，即可記錄支出、收入或轉帳。Gemini 每次解析一筆交易，Google Sheets 保存帳本，獨立的 Viewer 可在手機上查看餘額與交易明細。

本專案沿用先前的 [Telegram 記帳機器人](https://github.com/seanlee-tw/ai-expense-tracker) 構想，加入 Cloudflare Queues 非同步處理，供個人記帳使用。可透過 LINE 回覆或交易帳本核對 AI 的解析結果。

## 系統架構

```mermaid
flowchart LR
    L[LINE Messaging API] --> W[Worker Webhook]
    W --> Q[主 Queue]
    Q --> C[同一個 Worker 消費訊息]
    Q -. 投遞重試耗盡 .-> D[失敗佇列 DLQ]
    D --> C
    C --> G[記帳 Apps Script]
    G <--> M[Gemini API]
    G <--> S[交易帳本試算表]
    C -->|回覆| L
    C <--> F[D1 通知摘要]
    S --> V[Viewer Apps Script]
    V <--> T[獨立 Viewer 狀態試算表]
```

- **Worker** 在 `POST /webhook` 驗證 LINE 簽章，只接收白名單的一對一文字訊息。同一個 Worker 消費主佇列及失敗佇列，並以簽章呼叫記帳端。暫時性錯誤可重試，處理結果透過 LINE 回覆權杖送出。無法回覆時，Worker 會嘗試將摘要存入 D1，隨後續 LINE 回覆送出。若平台將投遞失敗的有效訊息轉至 DLQ，Worker 也會記錄摘要。
- **記帳 Apps Script** 驗證請求簽章與 LINE 使用者 ID 後呼叫 Gemini。在專案鎖保護下，先從最近 1,000 列帳本查找相同事件，寫入後讀回驗證。交易列決定記帳是否成功，`Events` 表提供輔助紀錄。
- **Viewer Apps Script** 讀取帳本，依 JPY、TWD 顯示餘額、可搜尋的交易及轉帳明細。餘額基準與已儲存的轉帳確認資料來自獨立試算表。

## 專案目錄

| 路徑 | 內容 |
| --- | --- |
| [`worker/`](worker/) | 部署用 Worker Bundle、Wrangler 設定範例、D1 migration |
| [`gas/`](gas/) | 記帳 Apps Script、manifest、Script Properties 範例 |
| [`viewer/`](viewer/) | 獨立 Viewer Apps Script、網頁、manifest、Script Properties 範例 |

## 建立新環境

請使用自己的 LINE Messaging API 頻道、Cloudflare 帳戶、Google 帳戶及 Gemini API Key。在兩個 Apps Script 專案的「專案設定」中開啟 `appsscript.json` 顯示，再複製各自目錄中的程式檔。依範例 JSON，在各專案的 **指令碼屬性（Script Properties）** 手動填入各項值。 [Apps Script 指令碼屬性](https://developers.google.com/apps-script/guides/properties)

### 1. 建立交易帳本與記帳端 Web App

建立一份含 `Transactions` 與 `Events` 工作表的試算表，時區設為 `Asia/Tokyo`，與程式專案一致。將下列以 Tab 分隔的表頭貼到各工作表的 A1。記帳端需要這兩張工作表，且表頭名稱與順序須相符。

`Transactions`（A1:M1）

```text
timestamp	amount	currency	type	category	subcategory	payment_method	account	merchant_or_counterparty	tags	note	source_event_id	bot_metadata_json
```

`Events`（A1:B1）

```text
event_key	record_json
```

依 [`gas/script-properties.example.json`](gas/script-properties.example.json) 設定記帳專案的指令碼屬性。

| 屬性 | 設定值 |
| --- | --- |
| `SHEET_ID` | 交易帳本試算表 ID |
| `EVENT_SHEET_NAME` | 事件工作表名稱，範例為 `Events` |
| `INTERNAL_AUTH_SECRET` | 至少 32 字元的隨機共用密鑰，須與 Worker 相同 |
| `LINE_ALLOWED_USER_ID` | 主要 LINE 使用者 ID，須與 Worker 相同 |
| `GEMINI_API_KEY` | Gemini API Key |
| `GEMINI_MODEL` | `gemini-3.1-flash-lite`，原部署使用的模型 |
| `SHEET_NAME` | 選填。交易工作表名稱，預設為 `Transactions` |
| `LINE_SECONDARY_USER_ID` | 選填。第二個 LINE 使用者 ID，須與 Worker 一致，或兩端皆留空 |
| `USER_CONTEXT` | 選填。以自訂 Prompt 文字取代內建的帳戶、付款方式與標籤範例 |
| `CASH_ACCOUNTS` | 選填。以字串填入 JSON 物件，預設為 `{"JPY":"Cash-JPY","TWD":"Cash-TWD","DEFAULT":"Cash"}` |

在編輯器執行 `checkSetup()` 並授權存取試算表。它會檢查必填屬性、共用密鑰長度、工作表是否存在及交易表頭。`Events` 的表頭請依上方欄位建立，以便寫入輔助紀錄。部署 Web App 時，將執行身分設為部署者，並開放匿名存取以供 Worker 呼叫。記帳端會在每次請求驗證帶時間戳記的 HMAC 與 LINE 使用者 ID。留存 `https://script.google.com/macros/s/.../exec` 格式的網址供 Worker 設定。 [Apps Script Web App](https://developers.google.com/apps-script/guides/web) · [Gemini 模型](https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite)

### 2. 設定 Cloudflare 與 LINE

在 `worker/` 目錄將 [`wrangler.toml.example`](worker/wrangler.toml.example) 複製為 `wrangler.toml`。以 Wrangler 登入自己的 Cloudflare 帳戶後，建立下列範例資源，或將設定中的資源名稱統一換成自訂值。

```sh
npx wrangler queues create expense-tracker-line
npx wrangler queues create expense-tracker-line-dlq
npx wrangler d1 create expense-tracker-failures
```

將範例 D1 ID 換成 `d1 create` 回傳的 ID。填入記帳端 `/exec` 網址 `GAS_WEB_APP_URL` 及主要使用者 ID `LINE_ALLOWED_USER_ID`，如有第二個帳號則填 `LINE_SECONDARY_USER_ID`。保留主佇列的 Producer binding `ACCOUNTING_QUEUE` 及 D1 binding `FAILURES_DB`。同一個 Worker 消費兩個佇列，`DLQ_QUEUE_NAME` 須與 DLQ Consumer 的佇列名稱相同。將 [`0001_create_failures.sql`](worker/migrations/0001_create_failures.sql) 套用至新建的 D1。 [Wrangler 設定](https://developers.cloudflare.com/workers/wrangler/configuration/) · [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/)

```sh
npx wrangler d1 migrations apply expense-tracker-failures --remote
```

建立本機 `.env.production`，填入 `INTERNAL_AUTH_SECRET`、`LINE_CHANNEL_ACCESS_TOKEN`、`LINE_CHANNEL_SECRET`。共用密鑰使用步驟 1 的值，LINE 憑證取自自己的頻道。從 `worker/` 部署 Worker Bundle 與三項 Secrets。 [Workers Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

```sh
npx wrangler deploy --secrets-file .env.production
```

在 LINE Developers Console 將 Webhook 網址設為 `https://<worker-host>/webhook`，執行驗證並啟用 **Use webhook**。從白名單帳號傳送一對一文字訊息，確認交易解析、寫入帳本及 LINE 回覆均可運作。 [LINE Webhook 設定](https://developers.line.biz/en/docs/messaging-api/receiving-messages/)

Wrangler 範例開啟 Worker 日誌、關閉追蹤，與原部署的已知設定相同。相容性日期及主佇列兩次平台重試為範例值，未指定的批次設定及 DLQ 重試採平台預設。現役佇列的重試、批次及訊息保留設定未取得。Worker 程式本身針對暫時性處理錯誤，以 2 秒、5 秒延遲重試，最多處理三次。 [Queue 批次與重試](https://developers.cloudflare.com/queues/configuration/batching-retries/)

### 3. 設定 Viewer

Viewer 使用獨立的 Apps Script 專案。依 [`viewer/script-properties.example.json`](viewer/script-properties.example.json) 設定 `SOURCE_SPREADSHEET_ID` 為交易帳本、`STATE_SPREADSHEET_ID` 為另一份試算表。`TRANSACTIONS_SHEET` 預設為 `Transactions`，須與交易工作表名稱相符。

在 Viewer 專案執行一次 `setupStateSheets()`。它會在狀態試算表中建立缺少的工作表及表頭。如果工作表已存在，請自行核對並補齊表頭。

| 狀態工作表 | A1:D1 表頭 |
| --- | --- |
| `Checkpoints` | `account_id`、`currency`、`at`、`balance` |
| `Confirmations` | `transaction_id`、`from_account_id`、`to_account_id`、`updated_at` |

在 `Checkpoints` 輸入各帳戶的起始餘額，例如 `bank-jpy`、`JPY`、`2025-01-01 00:00:00`、`10000`。使用 `ACCOUNTS_` 中的帳戶 ID，並讓帳戶名稱與別名對應記帳端的 Prompt 及現金帳戶設定。Viewer 只計入晚於各帳戶最新餘額基準且可辨識的交易。本版機器人寫入的轉帳由 H 欄轉出至 I 欄，舊紀錄可依 `transfer_direction` 或已儲存的確認資料判斷。待確認轉帳及帳戶幣別不符的交易不計入，JPY 與 TWD 餘額分開顯示。 [Viewer 帳戶設定](viewer/Code.gs)

部署 Viewer Web App 時，將執行身分設為部署者，且僅部署者可存取（`MYSELF`）。Viewer 可讀取 `Confirmations` 中已保存的方向。網頁中的確認及取消按鈕只更新當前頁面，重新載入會清除這些編輯。也可直接在瀏覽器開啟 [`viewer/Index.html`](viewer/Index.html)，以合成資料預覽。 [Apps Script Web App 存取設定](https://developers.google.com/apps-script/manifest/web-app-api-executable)

## 資料處理

LINE 文字經 Cloudflare Queues 傳送，再與 Prompt 一同送至 Gemini。帳本的 `note` 欄保存原始文字，成功交易的 `Events` 紀錄可能包含交易明細。D1 的待送通知可能包含交易摘要，白名單帳號共用這些通知。請在兩個帳號皆可查看同一本帳本摘要的情況下，再設定第二個帳號。已填寫的設定檔、金鑰、Token、部署網址、ID 及帳本或狀態資料應留在 Git 之外。
