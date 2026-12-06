[English](README.md)

# AI 個人記帳系統 — LINE 版

透過 LINE 傳送自然語言訊息，使用 Gemini API 解析交易內容，再將結構化資料記錄至 Google Sheets 的個人記帳系統。

本專案源自先前的 [Telegram 記帳機器人](https://github.com/seanlee-tw/ai-expense-tracker)，保留簡單的聊天記帳方式，並探索非同步事件處理、跨服務整合及更可靠的交易處理。

## 主要功能

- 自然語言記錄支出、收入與轉帳
- AI 輔助解析交易資訊
- 使用 Google Sheets 儲存交易帳本
- 使用 Cloudflare Queues 非同步處理 Webhook 事件
- 重複事件處理與寫入後確認
- 使用 D1 與失敗佇列輔助錯誤追蹤
- 獨立的手機友善帳本 Viewer

## 系統架構

```mermaid
flowchart TD
    U[LINE 使用者] --> W[Cloudflare Worker]
    W --> Q[Cloudflare Queue]
    Q --> C[Worker Consumer]
    C --> G[Google Apps Script]
    G <--> A[Gemini API]
    G <--> S[Google Sheets]
    G --> C
    C --> R[LINE 回覆]
    C -. 錯誤診斷 .-> D[Cloudflare D1]
    Q -. 重試耗盡 .-> L[失敗佇列 DLQ]
    S --> V[帳本 Viewer]
```

## 使用技術

LINE Messaging API、Cloudflare Workers、Queues、D1、Google Apps Script、Google Sheets、Gemini API、JavaScript。

## 專案背景

第一代 Telegram 機器人是為了簡化自己的日常記帳流程而開發的小工具。LINE 版延續相同的需求，並透過較模組化的架構、非同步處理與可靠性改善，累積系統整合與維護經驗。

本專案以個人使用為目的，而非多使用者金融服務。AI 解析可能出現錯誤，必要時仍須確認交易結果。

## 設定與隱私

請使用自己的服務憑證與資源。API Key、Access Token、Secret、私人帳本資料及部署專用識別碼均不得提交至 Repository。

## Repository 狀態

目前為初始文件版本。原始碼、設定範例與部署說明尚待匯入並依現有運作版本核對。
