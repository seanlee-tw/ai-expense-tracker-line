[繁體中文](README.zh-TW.md)

# AI-Assisted Personal Expense Tracker — LINE Edition

Send a natural-language message to a LINE bot to record an expense, income, or transfer. Gemini extracts one transaction per message, Google Sheets holds the ledger, and a separate mobile-friendly Viewer shows balances and transaction history.

This project follows my [Telegram-based expense tracker](https://github.com/seanlee-tw/ai-expense-tracker) and uses Cloudflare Queues for asynchronous processing. It is intended for a personal ledger. Review parsed transactions in the LINE reply or ledger when needed.

## Architecture

```mermaid
flowchart LR
    L[LINE Messaging API] --> W[Worker webhook]
    W --> Q[Main queue]
    Q --> C[Same Worker as consumer]
    Q -. Delivery retries exhausted .-> D[Dead-letter queue]
    D --> C
    C --> G[Accounting Apps Script]
    G <--> M[Gemini API]
    G <--> S[Ledger spreadsheet]
    C -->|Reply| L
    C <--> F[D1 notices]
    S --> V[Viewer Apps Script]
    V <--> T[Separate Viewer state spreadsheet]
```

- **Worker** verifies the LINE signature and accepts allowlisted one-to-one text messages at `POST /webhook`. The same Worker consumes both queues and signs requests to the accounting script. It retries transient processing errors and uses the LINE reply token to deliver results. If a result cannot be delivered, the Worker attempts to save a short notice in D1 for a later LINE reply. It also saves notices for valid messages that the platform sends to the dead-letter queue (DLQ).
- **Accounting Apps Script** verifies the signed request and the LINE user ID before calling Gemini. Under a script lock, it checks the most recent 1,000 ledger rows for the event ID, then verifies a new row after writing. The transaction row determines whether a write succeeded, and `Events` holds auxiliary records.
- **Viewer Apps Script** reads the ledger and displays balances, searchable transactions, and transfers for JPY and TWD. It reads balance checkpoints and saved transfer confirmations from a separate spreadsheet.

## Project layout

| Path | Contents |
| --- | --- |
| [`worker/`](worker/) | Worker deployment bundle, Wrangler example, and D1 migration |
| [`gas/`](gas/) | Accounting Apps Script, manifest, and Script Properties example |
| [`viewer/`](viewer/) | Separate Viewer Apps Script, HTML, manifest, and Script Properties example |

## Set up a new instance

Use your own LINE Messaging API channel, Cloudflare account, Google account, and Gemini API key. In each Apps Script project, enable display of `appsscript.json` in **Project Settings** and copy the corresponding project files from this repository. Enter property values manually in **Script Properties**, using the example JSON files as references. [Apps Script properties](https://developers.google.com/apps-script/guides/properties)

### 1. Create the ledger and accounting web app

Create one spreadsheet with `Transactions` and `Events` tabs. Set its time zone to `Asia/Tokyo` to match the scripts. Paste the following tab-separated headers into cell A1 of each tab. The script requires both tabs and expects the headers in this order.

`Transactions` (A1:M1)

```text
timestamp	amount	currency	type	category	subcategory	payment_method	account	merchant_or_counterparty	tags	note	source_event_id	bot_metadata_json
```

`Events` (A1:B1)

```text
event_key	record_json
```

Set the accounting project's properties using [`gas/script-properties.example.json`](gas/script-properties.example.json).

| Property | Value |
| --- | --- |
| `SHEET_ID` | Ledger spreadsheet ID |
| `EVENT_SHEET_NAME` | Event tab name, `Events` in the example |
| `INTERNAL_AUTH_SECRET` | Random secret of at least 32 characters, shared with the Worker |
| `LINE_ALLOWED_USER_ID` | Primary LINE user ID, shared with the Worker |
| `GEMINI_API_KEY` | Gemini API key |
| `GEMINI_MODEL` | `gemini-3.1-flash-lite`, the model used by the source deployment |
| `SHEET_NAME` | Optional ledger tab name, defaults to `Transactions` |
| `LINE_SECONDARY_USER_ID` | Optional second LINE user ID. Use the same value in the Worker or leave it unset in both. |
| `USER_CONTEXT` | Optional prompt text to replace the built-in account, payment, and tag examples |
| `CASH_ACCOUNTS` | Optional JSON object stored as a string. Defaults to `{"JPY":"Cash-JPY","TWD":"Cash-TWD","DEFAULT":"Cash"}`. |

Run `checkSetup()` in the editor and authorize spreadsheet access. It checks required properties, secret length, tab presence, and the transaction headers. Use the `Events` headers above for auxiliary writes. Deploy as a web app that executes as the deployer with anonymous access enabled so the Worker can call it. The script verifies a timestamped HMAC and the LINE user ID on each request. Save the `https://script.google.com/macros/s/.../exec` URL for the Worker. [Apps Script web apps](https://developers.google.com/apps-script/guides/web) · [Gemini model](https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite)

### 2. Configure Cloudflare and LINE

From `worker/`, copy [`wrangler.toml.example`](worker/wrangler.toml.example) to `wrangler.toml`. With Wrangler authenticated to your Cloudflare account, create the example resources or update the configuration with your own names.

```sh
npx wrangler queues create expense-tracker-line
npx wrangler queues create expense-tracker-line-dlq
npx wrangler d1 create expense-tracker-failures
```

Replace the example D1 ID with the ID from `d1 create`. Set `GAS_WEB_APP_URL` to the accounting `/exec` URL and `LINE_ALLOWED_USER_ID` to the primary user ID. Fill in `LINE_SECONDARY_USER_ID` if used. Keep `ACCOUNTING_QUEUE` bound as the producer for the main queue and `FAILURES_DB` bound to D1. The Worker consumes both queues, and `DLQ_QUEUE_NAME` must match the DLQ consumer's queue name. Apply [`0001_create_failures.sql`](worker/migrations/0001_create_failures.sql) to the new database. [Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/) · [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/)

```sh
npx wrangler d1 migrations apply expense-tracker-failures --remote
```

Create a local `.env.production` containing `INTERNAL_AUTH_SECRET`, `LINE_CHANNEL_ACCESS_TOKEN`, and `LINE_CHANNEL_SECRET`. Use the shared secret from step 1 and the credentials from your LINE channel. From `worker/`, deploy the bundle with the three Worker secrets. [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

```sh
npx wrangler deploy --secrets-file .env.production
```

In the LINE Developers Console, set the webhook to `https://<worker-host>/webhook`, verify it, and enable **Use webhook**. Send a one-to-one text from the allowed account to check that parsing, ledger writing, and the LINE reply work together. [LINE webhook setup](https://developers.line.biz/en/docs/messaging-api/receiving-messages/)

The Wrangler example enables Workers Logs and disables tracing, matching the known source settings. The compatibility date and two main queue platform retries are examples. Unspecified batching and DLQ retry settings use platform defaults. The source deployment's queue retry, batch, and retention settings were unavailable. In code, the Worker requests retry delays of 2 and 5 seconds for transient processing errors, with up to three total processing attempts. [Queue batching and retries](https://developers.cloudflare.com/queues/configuration/batching-retries/)

### 3. Set up the Viewer

Use a separate Apps Script project. In [`viewer/script-properties.example.json`](viewer/script-properties.example.json), `SOURCE_SPREADSHEET_ID` refers to the ledger and `STATE_SPREADSHEET_ID` to a second spreadsheet. `TRANSACTIONS_SHEET` defaults to `Transactions` and must match the ledger tab name.

Run `setupStateSheets()` once in the Viewer project. It creates missing state tabs with headers. For tabs that already exist, set the headers manually.

| State tab | Headers in A1:D1 |
| --- | --- |
| `Checkpoints` | `account_id`, `currency`, `at`, `balance` |
| `Confirmations` | `transaction_id`, `from_account_id`, `to_account_id`, `updated_at` |

Add a starting balance to `Checkpoints` for each account, for example `bank-jpy`, `JPY`, `2025-01-01 00:00:00`, `10000`. Use the IDs in `ACCOUNTS_` and align its account names and aliases with the accounting prompt and cash settings. The Viewer applies eligible transactions strictly after each account's latest checkpoint. Current bot records encode transfers from column H to column I. Older records can use `transfer_direction` metadata or a saved confirmation. Unresolved transfers and account/currency mismatches are excluded from balances, and JPY and TWD totals are shown separately. [Viewer account configuration](viewer/Code.gs)

Deploy the Viewer as a web app that runs as the deployer and is accessible only to the deploying account (`MYSELF`). The Viewer loads saved rows from `Confirmations`. The browser buttons for confirming and undoing a transfer update the current view, and those edits disappear on reload. For a standalone preview with synthetic data, open [`viewer/Index.html`](viewer/Index.html) in a browser. [Apps Script web app access settings](https://developers.google.com/apps-script/manifest/web-app-api-executable)

## Data handling

LINE text travels through Cloudflare Queues and is sent to Gemini with the prompt. Google Sheets stores the original text in `note`, and successful `Events` records can contain transaction details. Pending D1 notices can contain transaction summaries and are shared across the allowlisted accounts. Use a secondary account only when both accounts may see notices for the same ledger. Keep populated configuration files, keys, tokens, deployment URLs, IDs, and ledger or state data out of Git.
