import { startMock } from "./mock-upstream.mjs";
import { client } from "./stdio-client.mjs";
const root = new URL("..", import.meta.url).pathname;
const out = (label, v) => console.log(`\n### ${label}\n` + JSON.stringify(v, null, 2));

// A. Live stdio: initialize + tools/list + missing-token tools/call (no tokens in env)
{
  const c = client({}, root);
  out("A1 initialize", await c.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "proof", version: "0" } }));
  c.notify("notifications/initialized");
  const tl = await c.request("tools/list");
  out("A2 tools/list (names)", tl.result.tools.map((t) => t.name));
  out("A3 tools/call list_accounts (no tokens)", await c.request("tools/call", { name: "list_accounts", arguments: {} }));
  out("A4 tools/call list_transactions (no tokens)", await c.request("tools/call", { name: "list_transactions", arguments: { start: "2026-12-01", end: "2026-12-03" } }));
  // unexpanded placeholder should also count as missing
  console.log("server exit code", await c.close());
}
{
  const c = client({ AKAHU_APP_TOKEN: "${AKAHU_APP_TOKEN}", AKAHU_USER_TOKEN: "${AKAHU_USER_TOKEN}" }, root);
  await c.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "proof", version: "0" } });
  out("A5 tools/call with literal ${VAR} placeholders (treated as missing)", await c.request("tools/call", { name: "list_accounts", arguments: {} }));
  await c.close();
}

// B. Offline shaping against a local fake Akahu (fake test tokens + fake data)
{
  const { srv, port, seen } = await startMock();
  const c = client({ AKAHU_APP_TOKEN: "app_token_FAKE_TEST_NOT_A_REAL_SECRET", AKAHU_USER_TOKEN: "user_token_FAKE_TEST_NOT_A_REAL_SECRET", AKAHU_BASE_URL: `http://127.0.0.1:${port}/v1` }, root);
  await c.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "proof", version: "0" } });
  const show = async (label, name, args) => { const r = await c.request("tools/call", { name, arguments: args }); out(label, JSON.parse(r.result.content[0].text)); };
  await show("B1 list_accounts (mock)", "list_accounts", {});
  await show("B2 get_account (mock)", "get_account", { account_id: "acc_111" });
  await show("B3 list_transactions NZ date range (mock)", "list_transactions", { start: "2026-12-01", end: "2026-12-03" });
  await show("B4 list_transactions page 2 by account (mock)", "list_transactions", { account_id: "acc_111", cursor: "CUR2" });
  await show("B5 list_pending_transactions (mock)", "list_pending_transactions", {});
  await show("B6 bad account_id", "get_account", { account_id: "../payments" });
  await show("B7 bad date", "list_transactions", { start: "yesterday" });
  out("B8 upstream requests seen by mock (headers show which auth headers were sent)", seen.map((s) => ({ ...s, auth: s.auth ? s.auth.replace(/user_token_FAKE_TEST_NOT_A_REAL_SECRET/, "user_token_FAKE_TEST_NOT_A_REAL_SECRET(ok)") : s.auth })));
  await c.close(); srv.close();
}
