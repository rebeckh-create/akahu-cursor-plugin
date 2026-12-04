#!/usr/bin/env node
// Akahu read-only MCP server (stdio, zero dependencies, JSON-RPC 2.0).
// Wraps the Akahu Enduring API: https://developers.akahu.nz
// Auth (personal app): Authorization: Bearer <User Access Token>, X-Akahu-Id: <App ID Token>
// Only GET requests to read endpoints are implemented. No payments, transfers, refresh or deletes.

import { pathToFileURL } from "node:url";

export const BASE_URL = (process.env.AKAHU_BASE_URL || "https://api.akahu.io/v1").replace(/\/+$/, "");
const SERVER_INFO = { name: "akahu", version: "0.1.0" };
const SUPPORTED_PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const NZ_TZ = "Pacific/Auckland";

// ---------------------------------------------------------------------------
// Credentials
// ---------------------------------------------------------------------------

function cleanEnv(v) {
  if (typeof v !== "string") return "";
  const t = v.trim();
  // An unexpanded ${VAR} placeholder means the plugin variable was never configured.
  if (/^\$\{[A-Z0-9_]+\}$/.test(t)) return "";
  return t;
}

export function getCredentials(env = process.env) {
  const appToken = cleanEnv(env.AKAHU_APP_TOKEN);
  const userToken = cleanEnv(env.AKAHU_USER_TOKEN);
  const missing = [];
  if (!appToken) missing.push("AKAHU_APP_TOKEN (Akahu App ID Token, sent as X-Akahu-Id)");
  if (!userToken) missing.push("AKAHU_USER_TOKEN (Akahu User Access Token, sent as Authorization: Bearer)");
  return { appToken, userToken, missing };
}

class ToolError extends Error {
  constructor(message, extra = {}) {
    super(message);
    this.extra = extra;
  }
}

// ---------------------------------------------------------------------------
// Dates: Akahu timestamps are UTC. Date-only inputs are read as NZ calendar days.
// start is EXCLUSIVE, end is INCLUSIVE (per Akahu docs).
// ---------------------------------------------------------------------------

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

function tzOffsetMs(utcMs, tz) {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  const p = Object.fromEntries(dtf.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

// UTC instant of 00:00:00.000 NZ time on y-m-d.
function nzMidnightUtc(y, m, d) {
  const guess = Date.UTC(y, m - 1, d);
  let t = guess - tzOffsetMs(guess, NZ_TZ);
  t = guess - tzOffsetMs(t, NZ_TZ); // second pass handles DST transitions
  return t;
}

export function toNzLocal(iso) {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const off = tzOffsetMs(ms, NZ_TZ);
  const local = new Date(ms + off).toISOString().replace("Z", "");
  const sign = off >= 0 ? "+" : "-";
  const abs = Math.abs(off) / 60000;
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `${local}${sign}${hh}:${mm}`;
}

// boundary: "start" -> date-only means just before 00:00 NZ that day (so the day is included despite exclusive start)
//           "end"   -> date-only means 23:59:59.999 NZ that day
export function normaliseBound(value, boundary, name) {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new ToolError(`\`${name}\` must be an ISO 8601 date (YYYY-MM-DD) or date-time string.`);
  const v = value.trim();
  const m = DATE_ONLY.exec(v);
  if (m) {
    const midnight = nzMidnightUtc(+m[1], +m[2], +m[3]);
    const ms = boundary === "start" ? midnight - 1 : midnight + 24 * 3600 * 1000 - 1;
    // For "end", midnight+24h is not exactly next NZ midnight across DST, so compute next day properly.
    if (boundary === "end") {
      const next = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + 1));
      return new Date(nzMidnightUtc(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate()) - 1).toISOString();
    }
    return new Date(ms).toISOString();
  }
  const parsed = Date.parse(v);
  if (Number.isNaN(parsed)) throw new ToolError(`\`${name}\` is not a valid ISO 8601 date or date-time: ${JSON.stringify(value)}`);
  return new Date(parsed).toISOString();
}

// ---------------------------------------------------------------------------
// Upstream HTTP
// ---------------------------------------------------------------------------

async function akahuGet(path, query = {}, fetchImpl = globalThis.fetch) {
  const { appToken, userToken, missing } = getCredentials();
  if (missing.length) {
    throw new ToolError(
      `Akahu is not configured: missing ${missing.join(" and ")}. ` +
        "Get both tokens from https://my.akahu.nz/developers (personal app) and set them as the plugin variables. No data was fetched.",
      { code: "MISSING_CREDENTIALS", missing: missing.map((s) => s.split(" ")[0]) }
    );
  }
  const url = new URL(BASE_URL + path);
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, v);

  let res;
  try {
    res = await fetchImpl(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${userToken}`,
        "X-Akahu-Id": appToken,
        Accept: "application/json",
      },
    });
  } catch (e) {
    throw new ToolError(`Could not reach the Akahu API: ${e && e.message ? e.message : String(e)}`, { code: "NETWORK_ERROR" });
  }

  let body = null;
  const text = await res.text();
  try { body = text ? JSON.parse(text) : null; } catch { body = { message: text.slice(0, 300) }; }
  if (!res.ok || (body && body.success === false)) {
    const msg = body && body.message ? body.message : res.statusText;
    const hint =
      res.status === 401 ? " Check the User Access Token (AKAHU_USER_TOKEN)."
      : res.status === 403 ? " Check the App ID Token (AKAHU_APP_TOKEN) / X-Akahu-Id header and app permissions."
      : res.status === 404 ? " Check the account id (it should start with acc_)."
      : "";
    throw new ToolError(`Akahu API error ${res.status}: ${msg}.${hint}`, { code: "AKAHU_HTTP_ERROR", status: res.status });
  }
  return body || {};
}

// ---------------------------------------------------------------------------
// Domain shapes (model the domain: return these, not raw upstream JSON)
// ---------------------------------------------------------------------------

export function shapeAccount(a = {}) {
  const b = a.balance || {};
  const r = a.refreshed || {};
  return {
    id: a._id ?? null,
    name: a.name ?? null,
    bank: a.connection && a.connection.name ? a.connection.name : null,
    type: a.type ?? null,
    status: a.status ?? null,
    account_number: a.formatted_account ?? null,
    balance: {
      current: b.current ?? null,
      available: b.available ?? null,
      currency: b.currency ?? null,
      ...(b.limit !== undefined ? { limit: b.limit } : {}),
      ...(b.overdrawn !== undefined ? { overdrawn: b.overdrawn } : {}),
    },
    refreshed: {
      balance: r.balance ?? null,
      transactions: r.transactions ?? null,
    },
  };
}

function shapeMeta(meta) {
  if (!meta || typeof meta !== "object") return undefined;
  const out = {};
  for (const k of ["particulars", "code", "reference", "other_account", "card_suffix"]) {
    if (meta[k] !== undefined && meta[k] !== null && meta[k] !== "") out[k] = meta[k];
  }
  if (meta.conversion) out.conversion = meta.conversion;
  return Object.keys(out).length ? out : undefined;
}

export function shapeTxn(t = {}, pending = false) {
  const out = {
    id: pending ? null : (t._id ?? null), // pending transactions have no stable id (Akahu docs)
    account: t._account ?? null,
    date: t.date ?? null, // UTC
    date_nz: toNzLocal(t.date), // same instant in Pacific/Auckland
    amount: t.amount ?? null, // negative = money out, positive = money in
    description: t.description ?? null,
    merchant: t.merchant && t.merchant.name ? t.merchant.name : null,
    category: t.category && t.category.name ? t.category.name : null,
    type: t.type ?? null,
    pending,
  };
  if (!pending && t.balance !== undefined) out.balance_after = t.balance;
  const meta = shapeMeta(t.meta);
  if (meta) out.meta = meta;
  return out;
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

const ACCOUNT_ID_PATTERN = "^acc_[A-Za-z0-9]+$";

function requireAccountId(id) {
  if (typeof id !== "string" || !/^acc_[A-Za-z0-9]+$/.test(id)) {
    throw new ToolError(`\`account_id\` must be an Akahu account id like "acc_..." (got ${JSON.stringify(id)}). Use list_accounts to find ids.`);
  }
  return encodeURIComponent(id);
}

export const TOOLS = [
  {
    name: "list_accounts",
    title: "List bank accounts",
    description:
      "List all NZ bank accounts connected to Akahu (e.g. Westpac) with current and available balances, currency, bank name and when each was last refreshed. Read-only.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: "get_account",
    title: "Get one bank account",
    description: "Get one connected bank account by its Akahu account id (acc_...), including balances and last-refreshed times. Read-only.",
    inputSchema: {
      type: "object",
      properties: { account_id: { type: "string", pattern: ACCOUNT_ID_PATTERN, description: "Akahu account id, e.g. acc_c0123..." } },
      required: ["account_id"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: "list_transactions",
    title: "List settled transactions",
    description:
      "List settled transactions across all accounts, or for one account if account_id is given. Optionally filter by start/end (ISO 8601 date YYYY-MM-DD, read as a Pacific/Auckland calendar day, or a full date-time). Returns up to 100 per page; pass next_cursor back as `cursor` for the next page. Amounts: negative = money out, positive = money in. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        account_id: { type: "string", pattern: ACCOUNT_ID_PATTERN, description: "Optional. Restrict to one account (acc_...)." },
        start: { type: "string", description: "Optional. Start of range, inclusive for date-only values (NZ day). ISO 8601." },
        end: { type: "string", description: "Optional. End of range, inclusive. Date-only = end of that NZ day. ISO 8601." },
        cursor: { type: "string", description: "Optional. next_cursor from a previous call to get the next page." },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: "list_pending_transactions",
    title: "List pending transactions",
    description:
      "List pending (not yet settled) transactions across all accounts, or for one account if account_id is given. Pending items are unstable, may change or disappear, and have no id. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        account_id: { type: "string", pattern: ACCOUNT_ID_PATTERN, description: "Optional. Restrict to one account (acc_...)." },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
];

export async function callTool(name, args = {}, fetchImpl = globalThis.fetch) {
  args = args && typeof args === "object" ? args : {};
  switch (name) {
    case "list_accounts": {
      const body = await akahuGet("/accounts", {}, fetchImpl);
      const accounts = (body.items || []).map(shapeAccount);
      return { count: accounts.length, accounts };
    }
    case "get_account": {
      const id = requireAccountId(args.account_id);
      const body = await akahuGet(`/accounts/${id}`, {}, fetchImpl);
      return { account: shapeAccount(body.item || {}) };
    }
    case "list_transactions": {
      const start = normaliseBound(args.start, "start", "start");
      const end = normaliseBound(args.end, "end", "end");
      const path = args.account_id ? `/accounts/${requireAccountId(args.account_id)}/transactions` : "/transactions";
      const body = await akahuGet(path, { start, end, cursor: args.cursor }, fetchImpl);
      const transactions = (body.items || []).map((t) => shapeTxn(t, false));
      const next = body.cursor && body.cursor.next ? body.cursor.next : null;
      return {
        count: transactions.length,
        range_sent_to_akahu_utc: { start: start ?? null, start_exclusive: true, end: end ?? null, end_inclusive: true },
        next_cursor: next,
        has_more: Boolean(next),
        transactions,
      };
    }
    case "list_pending_transactions": {
      const path = args.account_id ? `/accounts/${requireAccountId(args.account_id)}/transactions/pending` : "/transactions/pending";
      const body = await akahuGet(path, {}, fetchImpl);
      const transactions = (body.items || []).map((t) => shapeTxn(t, true));
      return {
        count: transactions.length,
        note: "Pending transactions are not stable and have no id; do not reconcile on them.",
        transactions,
      };
    }
    default:
      throw new ToolError(`Unknown tool: ${name}`, { code: "UNKNOWN_TOOL" });
  }
}

// ---------------------------------------------------------------------------
// MCP stdio transport (newline-delimited JSON-RPC 2.0)
// ---------------------------------------------------------------------------

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

function reply(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function replyError(id, code, message) {
  send({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
}

async function handle(msg) {
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    if (msg && msg.id !== undefined) replyError(msg.id, -32600, "Invalid Request");
    return;
  }
  const isNotification = msg.id === undefined || msg.id === null;
  switch (msg.method) {
    case "initialize": {
      const requested = msg.params && msg.params.protocolVersion;
      const protocolVersion = SUPPORTED_PROTOCOLS.includes(requested) ? requested : SUPPORTED_PROTOCOLS[1];
      reply(msg.id, {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions:
          "Read-only Akahu NZ open-banking data. Use list_accounts/get_account for balances and list_transactions/list_pending_transactions for spending and payment lookups. Never invent figures; report only what the tools return.",
      });
      return;
    }
    case "notifications/initialized":
    case "notifications/cancelled":
      return;
    case "ping":
      if (!isNotification) reply(msg.id, {});
      return;
    case "tools/list":
      reply(msg.id, { tools: TOOLS });
      return;
    case "tools/call": {
      const { name, arguments: args } = msg.params || {};
      try {
        const result = await callTool(name, args);
        reply(msg.id, { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], isError: false });
      } catch (e) {
        const payload = { error: e instanceof ToolError ? e.message : `Unexpected error: ${e && e.message ? e.message : String(e)}`, ...(e && e.extra ? e.extra : {}) };
        if (e instanceof ToolError && e.extra && e.extra.code === "UNKNOWN_TOOL") {
          replyError(msg.id, -32602, e.message);
          return;
        }
        reply(msg.id, { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }], isError: true });
      }
      return;
    }
    default:
      if (!isNotification) replyError(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

export function startStdio() {
  let buffer = "";
  let pending = 0;
  let stdinClosed = false;
  const maybeExit = () => { if (stdinClosed && pending === 0) process.exit(0); };
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, idx).replace(/\r$/, "").trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        replyError(null, -32700, "Parse error");
        continue;
      }
      const batch = Array.isArray(msg) ? msg : [msg];
      for (const m of batch) {
        pending++;
        handle(m).catch((e) => {
          if (m && m.id !== undefined) replyError(m.id, -32603, `Internal error: ${e && e.message ? e.message : String(e)}`);
        }).finally(() => { pending--; maybeExit(); });
      }
    }
  });
  process.stdin.on("end", () => { stdinClosed = true; maybeExit(); });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startStdio();
}
