[繁體中文](README.zh-TW.md)

# AI-Assisted Personal Expense Tracker — LINE Edition

A personal expense-tracking system that turns natural-language LINE messages into structured transactions in Google Sheets using the Gemini API.

This project is the successor to my [Telegram-based expense tracker](https://github.com/seanlee-tw/ai-expense-tracker). It explores asynchronous event processing, service integration, and more reliable transaction handling while retaining a simple chat-based interface.

## Features

- Natural-language expense, income, and transfer recording
- AI-assisted extraction of transaction details
- Google Sheets as the transaction ledger
- Asynchronous webhook processing using Cloudflare Queues
- Duplicate-event handling and post-write verification
- Failure diagnostics using D1 and a dead-letter queue
- A separate mobile-friendly ledger viewer

## Architecture

```mermaid
flowchart TD
    U[LINE user] --> W[Cloudflare Worker]
    W --> Q[Cloudflare Queue]
    Q --> C[Worker consumer]
    C --> G[Google Apps Script]
    G <--> A[Gemini API]
    G <--> S[Google Sheets]
    G --> C
    C --> R[LINE reply]
    C -. Failure diagnostics .-> D[Cloudflare D1]
    Q -. Exhausted retries .-> L[Dead-letter queue]
    S --> V[Ledger viewer]
```

## Technologies

LINE Messaging API, Cloudflare Workers, Queues and D1, Google Apps Script, Google Sheets, Gemini API, JavaScript.

## Project background

The first version was a small Telegram bot built to simplify my daily expense recording. This edition is a separate project that develops the same idea with a more modular architecture, asynchronous processing, and improved reliability.

The project is intended for personal use rather than as a multi-user financial service. AI-assisted extraction can be incorrect, and transaction results should be reviewed as needed.

## Configuration and privacy

Use your own service credentials and resources. API keys, access tokens, secrets, private ledger data and deployment-specific identifiers must not be committed.

## Repository status

Initial documentation only. Source code, configuration examples and deployment instructions are pending import and review against the current working implementation.
