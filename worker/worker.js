var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// worker.mjs
var MAX_BODY_BYTES = 65536;
var MAX_TEXT_CHARS = 5e3;
var REPLY_BUDGET_MS = 4e4;
var MAX_ATTEMPTS = 3;
var RETRY_DELAYS_S = [2, 5];
var GAS_TIMEOUT_MS = 25e3;
var LINE_TIMEOUT_MS = 8e3;
var LINE_REPLY_URL = "https://api.line.me/v2/bot/message/reply";
var NOTICE_PREFIX = "v2-";
var encoder = new TextEncoder();
function toBase64(bytes) {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s);
}
__name(toBase64, "toBase64");
async function hmacBase64(secret, data) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = typeof data === "string" ? encoder.encode(data) : data;
  return toBase64(await crypto.subtle.sign("HMAC", key, bytes));
}
__name(hmacBase64, "hmacBase64");
function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}
__name(safeEqual, "safeEqual");
async function verifyLineSignature(rawBytes, signature, channelSecret) {
  if (!signature || !channelSecret) return false;
  return safeEqual(await hmacBase64(channelSecret, rawBytes), signature);
}
__name(verifyLineSignature, "verifyLineSignature");
function jstShort(ms) {
  return new Date(ms + 9 * 3600 * 1e3).toISOString().slice(5, 16).replace("T", " ");
}
__name(jstShort, "jstShort");
function formatSuccess(tx) {
  if (tx.type === "transfer") {
    return `\u2705 \u8F49\u5E33\u8A18\u9304\u6210\u529F\uFF01
\u{1F4B0} \u91D1\u984D\uFF1A${tx.amount} ${tx.currency}
\u{1F501} ${tx.account} \u2192 ${tx.merchant_or_counterparty}
\u{1F4C5} \u6642\u9593\uFF1A${tx.timestamp}`;
  }
  return `\u2705 \u8A18\u5E33\u6210\u529F\uFF01
\u{1F4B0} \u91D1\u984D\uFF1A${tx.amount} ${tx.currency}
\u{1F3F7}\uFE0F \u5206\u985E\uFF1A${tx.category} - ${tx.subcategory}
\u{1F4B3} \u652F\u4ED8\uFF1A${tx.payment_method || "\u672A\u6307\u5B9A"}
\u{1F3E6} \u5E33\u6236\uFF1A${tx.account || "\u672A\u6307\u5B9A"}
\u{1F3EA} \u5C0D\u8C61\uFF1A${tx.merchant_or_counterparty || "\u672A\u6307\u5B9A"}
\u{1F4C5} \u6642\u9593\uFF1A${tx.timestamp}`;
}
__name(formatSuccess, "formatSuccess");
function successSummary(tx, receivedAt) {
  const t = jstShort(receivedAt);
  return tx.type === "transfer" ? `${t} \u8F49\u5E33\u6210\u529F\uFF1A${tx.amount} ${tx.currency}\uFF08${tx.account}\u2192${tx.merchant_or_counterparty}\uFF09` : `${t} \u8A18\u5E33\u6210\u529F\uFF1A${tx.amount} ${tx.currency}\uFF08${tx.category}\uFF09`;
}
__name(successSummary, "successSummary");
function parseWebhook(rawText, allowedIds, now) {
  const body = JSON.parse(rawText);
  if (!body || !Array.isArray(body.events)) return [];
  const jobs = [];
  for (const ev of body.events) {
    if (!ev || ev.type !== "message" || !ev.message || ev.message.type !== "text") continue;
    if (!ev.source || ev.source.type !== "user" || !allowedIds.includes(ev.source.userId)) continue;
    if (typeof ev.webhookEventId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(ev.webhookEventId)) continue;
    if (typeof ev.message.text !== "string" || !ev.message.text.trim() || ev.message.text.length > MAX_TEXT_CHARS) continue;
    if (!Number.isSafeInteger(ev.timestamp) || typeof ev.replyToken !== "string") continue;
    jobs.push({
      v: 2,
      eventId: ev.webhookEventId,
      userId: ev.source.userId,
      text: ev.message.text,
      timestamp: ev.timestamp,
      replyToken: ev.replyToken,
      receivedAt: now
    });
  }
  return jobs;
}
__name(parseWebhook, "parseWebhook");
function isJob(j) {
  return j && j.v === 2 && typeof j.eventId === "string" && typeof j.text === "string" && typeof j.userId === "string" && Number.isSafeInteger(j.timestamp) && Number.isSafeInteger(j.receivedAt);
}
__name(isJob, "isJob");
function allowedIdsOf(env) {
  return [env.LINE_ALLOWED_USER_ID, env.LINE_SECONDARY_USER_ID].filter(Boolean);
}
__name(allowedIdsOf, "allowedIdsOf");
async function fetchWithTimeout(fetchImpl, url, init, ms) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetchImpl(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}
__name(fetchWithTimeout, "fetchWithTimeout");
async function lineReply(token, text, env, fetchImpl = fetch) {
  try {
    const res = await fetchWithTimeout(fetchImpl, LINE_REPLY_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}` },
      body: JSON.stringify({ replyToken: token, messages: [{ type: "text", text: text.slice(0, MAX_TEXT_CHARS) }] })
    }, LINE_TIMEOUT_MS);
    if (res.ok) return "ok";
    return res.status >= 400 && res.status < 500 ? "rejected" : "error";
  } catch (_) {
    return "error";
  }
}
__name(lineReply, "lineReply");
async function callGas(job, env, fetchImpl = fetch) {
  const transportError = { ok: false, retry: true, code: "GAS_TRANSPORT" };
  try {
    const url = new URL(env.GAS_WEB_APP_URL);
    if (url.protocol !== "https:" || url.hostname !== "script.google.com") return { ok: false, retry: false, code: "GAS_URL" };
    const body = JSON.stringify({
      op: "process",
      event: { eventId: job.eventId, userId: job.userId, text: job.text, timestamp: job.timestamp }
    });
    const ts = Date.now();
    const sig = await hmacBase64(env.INTERNAL_AUTH_SECRET, `${ts}.${body}`);
    let res = await fetchWithTimeout(fetchImpl, url.toString(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ts, body, sig }),
      redirect: "manual"
    }, GAS_TIMEOUT_MS);
    if (res.status >= 300 && res.status < 400) {
      const loc = new URL(res.headers.get("location") || "", url);
      if (loc.protocol !== "https:" || !loc.hostname.endsWith("googleusercontent.com")) return transportError;
      res = await fetchWithTimeout(fetchImpl, loc.toString(), { method: "GET", redirect: "manual" }, GAS_TIMEOUT_MS);
    }
    if (!res.ok) return transportError;
    const parsed = JSON.parse(await res.text());
    return parsed && typeof parsed === "object" ? parsed : transportError;
  } catch (_) {
    return transportError;
  }
}
__name(callGas, "callGas");
function createD1Notices(db) {
  return {
    async add(n) {
      const now = n.now;
      await db.prepare(
        `INSERT INTO failures (event_key, state, code, reason, attempts, from_dlq, first_at, received_at,
           queue_expires_at, updated_at, resolved, receipt, encrypted_event)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?7, 0, ?10, NULL)
         ON CONFLICT(event_key) DO UPDATE SET state = excluded.state, code = excluded.code,
           reason = excluded.reason, attempts = excluded.attempts, from_dlq = excluded.from_dlq,
           updated_at = excluded.updated_at,
           resolved = 0, receipt = excluded.receipt`
      ).bind(
        n.key,
        n.state,
        n.code,
        n.text.slice(0, 300),
        n.attempts,
        n.fromDlq ? 1 : 0,
        now,
        n.receivedAt,
        n.receivedAt + 864e5,
        NOTICE_PREFIX + crypto.randomUUID()
      ).run();
    },
    async pending(limit) {
      const r = await db.prepare(
        `SELECT event_key, reason FROM failures WHERE resolved = 0 AND receipt LIKE ?1 ORDER BY first_at LIMIT ?2`
      ).bind(NOTICE_PREFIX + "%", limit).all();
      return r.results || [];
    },
    async resolve(keys, now) {
      for (const key of keys) {
        await db.prepare(`UPDATE failures SET resolved = 1, updated_at = ?1 WHERE event_key = ?2`).bind(now, key).run();
      }
    }
  };
}
__name(createD1Notices, "createD1Notices");
function pendingPrefix(shown, hasMore) {
  const lines = shown.map((p) => `\u2022 ${p.reason}`).join("\n");
  return `\u26A0\uFE0F \u5148\u524D\u6709 ${hasMore ? "\u591A\u7B46" : shown.length + " \u7B46"}\u7D50\u679C\u672A\u80FD\u5373\u6642\u901A\u77E5\uFF1A
${lines}${hasMore ? "\n\u2022 \uFF08\u9084\u6709\u66F4\u591A\uFF0C\u8ACB\u67E5\u770B Sheet \u7684 Events \u8868\uFF09" : ""}
\u2014\u2014\u2014\u2014
`;
}
__name(pendingPrefix, "pendingPrefix");
async function deliver(item, deps) {
  const canReply = item.job.replyToken && deps.now() - item.job.receivedAt < REPLY_BUDGET_MS;
  if (canReply) {
    let pending = [];
    try {
      pending = await deps.notices.pending(4);
    } catch (_) {
    }
    const shown = pending.slice(0, 3);
    const text = shown.length ? pendingPrefix(shown, pending.length > 3) + item.replyText : item.replyText;
    if (await deps.reply(item.job.replyToken, text) === "ok") {
      if (shown.length) {
        try {
          await deps.notices.resolve(shown.map((p) => p.event_key), deps.now());
        } catch (_) {
        }
      }
      return "replied";
    }
  }
  try {
    await deps.notices.add({
      key: `line:${item.job.eventId}`,
      state: item.state,
      code: item.code,
      text: item.summary,
      attempts: item.attempts,
      receivedAt: item.job.receivedAt,
      now: deps.now(),
      fromDlq: item.fromDlq
    });
    return "saved";
  } catch (_) {
    console.error("NOTICE_SAVE_FAILED");
    return "lost";
  }
}
__name(deliver, "deliver");
function interpret(result) {
  if (result && result.ok === true) {
    if ((result.status === "committed" || result.status === "already") && result.transaction) {
      return { kind: "success", tx: result.transaction };
    }
    if (result.status === "rejected" || result.status === "failed") {
      return { kind: "final", code: result.code || "REJECTED", message: result.message || "\u8ACB\u78BA\u8A8D\u5167\u5BB9\u5F8C\u91CD\u65B0\u8F38\u5165\u3002" };
    }
  }
  if (result && result.ok === false && result.retry === false) {
    return { kind: "final", code: result.code || "SYSTEM", message: `\u7CFB\u7D71\u8A2D\u5B9A\u7570\u5E38\uFF08${result.code || "SYSTEM"}\uFF09\uFF0C\u8ACB\u6AA2\u67E5\u8A2D\u5B9A\u3002` };
  }
  return { kind: "retry", code: result && result.code || "UNKNOWN" };
}
__name(interpret, "interpret");
async function handleJob(message, deps) {
  const job = message.body;
  if (!isJob(job)) {
    message.ack();
    return "invalid";
  }
  let outcome;
  try {
    outcome = interpret(await deps.callGas(job));
  } catch (_) {
    outcome = { kind: "retry", code: "WORKER_ERROR" };
  }
  if (outcome.kind === "retry" && message.attempts < MAX_ATTEMPTS) {
    message.retry({ delaySeconds: RETRY_DELAYS_S[Math.min(message.attempts - 1, RETRY_DELAYS_S.length - 1)] });
    return "retry";
  }
  if (outcome.kind === "retry") {
    outcome = { kind: "final", code: outcome.code, message: `\u7CFB\u7D71\u66AB\u6642\u7121\u6CD5\u8655\u7406\uFF08${outcome.code}\uFF09\uFF0C\u8ACB\u7A0D\u5F8C\u91CD\u65B0\u8F38\u5165\u3002`, exhausted: true };
  }
  const item = outcome.kind === "success" ? { job, state: "succeeded", code: "COMMITTED", replyText: formatSuccess(outcome.tx), summary: successSummary(outcome.tx, job.receivedAt) } : {
    job,
    state: "failed",
    code: outcome.code,
    replyText: `\u274C \u672A\u8A18\u5E33\uFF1A${outcome.message}`,
    summary: `${jstShort(job.receivedAt)} \u672A\u8A18\u5E33\uFF1A${outcome.message}`
  };
  item.attempts = message.attempts;
  let result = "lost";
  try {
    result = await deliver(item, deps);
  } catch (_) {
    console.error("DELIVER_FAILED");
  }
  message.ack();
  return outcome.kind === "success" ? `success:${result}` : `final:${result}`;
}
__name(handleJob, "handleJob");
async function handleDlq(message, deps) {
  const job = message.body;
  try {
    if (isJob(job)) {
      await deps.notices.add({
        key: `line:${job.eventId}`,
        state: "dlq",
        code: "DLQ",
        text: `${jstShort(job.receivedAt)} \u7684\u4E00\u5247\u8A0A\u606F\u672A\u80FD\u8655\u7406\uFF0C\u8ACB\u78BA\u8A8D\u662F\u5426\u5DF2\u8A18\u5E33\uFF0C\u5FC5\u8981\u6642\u91CD\u65B0\u8F38\u5165`,
        attempts: message.attempts,
        receivedAt: job.receivedAt,
        now: deps.now(),
        fromDlq: true
      });
    }
  } catch (_) {
    console.error("DLQ_SAVE_FAILED");
  }
  message.ack();
}
__name(handleDlq, "handleDlq");
function makeDeps(env) {
  return {
    now: /* @__PURE__ */ __name(() => Date.now(), "now"),
    callGas: /* @__PURE__ */ __name((job) => callGas(job, env), "callGas"),
    reply: /* @__PURE__ */ __name((token, text) => lineReply(token, text, env), "reply"),
    notices: createD1Notices(env.FAILURES_DB)
  };
}
__name(makeDeps, "makeDeps");
var worker_default = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method !== "POST" || url.pathname !== "/webhook") return new Response("Not found", { status: 404 });
    const declared = Number(request.headers.get("content-length") || 0);
    if (declared > MAX_BODY_BYTES) return new Response("Too large", { status: 413 });
    const raw = new Uint8Array(await request.arrayBuffer());
    if (raw.byteLength > MAX_BODY_BYTES) return new Response("Too large", { status: 413 });
    if (!await verifyLineSignature(raw, request.headers.get("x-line-signature"), env.LINE_CHANNEL_SECRET)) {
      return new Response("Unauthorized", { status: 401 });
    }
    let jobs;
    try {
      jobs = parseWebhook(new TextDecoder().decode(raw), allowedIdsOf(env), Date.now());
    } catch (_) {
      return new Response("Bad request", { status: 400 });
    }
    for (const job of jobs) {
      try {
        await env.ACCOUNTING_QUEUE.send(job);
      } catch (_) {
        ctx.waitUntil(lineReply(job.replyToken, "\u274C \u672A\u8A18\u5E33\uFF1A\u7CFB\u7D71\u66AB\u6642\u7570\u5E38\uFF0C\u8ACB\u7A0D\u5F8C\u91CD\u65B0\u8F38\u5165\u3002", env));
      }
    }
    return new Response("OK", { status: 200 });
  },
  async queue(batch, env) {
    const deps = makeDeps(env);
    if (batch.queue === env.DLQ_QUEUE_NAME) {
      for (const message of batch.messages) await handleDlq(message, deps);
      return;
    }
    for (const message of batch.messages) await handleJob(message, deps);
  }
};
export {
  callGas,
  createD1Notices,
  worker_default as default,
  deliver,
  formatSuccess,
  handleJob,
  hmacBase64,
  interpret,
  jstShort,
  lineReply,
  parseWebhook,
  safeEqual,
  verifyLineSignature
};
