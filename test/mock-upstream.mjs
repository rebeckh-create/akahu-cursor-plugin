// Local fake of the Akahu API for offline shaping tests. Fake data only.
import http from "node:http";
export function startMock() {
  const seen = [];
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    seen.push({ method: req.method, path: u.pathname, query: Object.fromEntries(u.searchParams), xAkahuId: req.headers["x-akahu-id"], auth: req.headers.authorization });
    const send = (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    if (req.headers["x-akahu-id"] !== "app_token_FAKE_TEST_NOT_A_REAL_SECRET" || req.headers.authorization !== "Bearer user_token_FAKE_TEST_NOT_A_REAL_SECRET") return send(401, { success: false, message: "Permission Denied" });
    const acct = { _id: "acc_111", _authorisation: "authorisation_1", connection: { _id: "conn_1", name: "Westpac", logo: "x", connection_type: "official" }, name: "Business Account", status: "ACTIVE", formatted_account: "03-0000-0000000-00", type: "CHECKING", attributes: ["TRANSACTIONS"], balance: { currency: "NZD", current: 1234.56, available: 1200 }, refreshed: { balance: "2026-12-03T20:00:00.000Z", transactions: "2026-12-03T20:00:00.000Z" }, meta: { holder: "REDACTED" } };
    if (u.pathname === "/v1/accounts") return send(200, { success: true, items: [acct] });
    if (u.pathname === "/v1/accounts/acc_111") return send(200, { success: true, item: acct });
    if (u.pathname === "/v1/transactions" || u.pathname === "/v1/accounts/acc_111/transactions") {
      const page2 = u.searchParams.get("cursor") === "CUR2";
      return send(200, { success: true, items: [{ _id: page2 ? "trans_2" : "trans_1", _account: "acc_111", _connection: "conn_1", _user: "user_1", date: "2026-12-01T22:30:00.000Z", description: "EFTPOS COUNTDOWN", amount: -85.2, balance: 1149.36, type: "EFTPOS", merchant: { _id: "m1", name: "Woolworths" }, category: { _id: "c1", name: "Supermarkets", groups: {} }, meta: { reference: "INV-9" } }], cursor: page2 ? { next: null } : { next: "CUR2" } });
    }
    if (u.pathname === "/v1/transactions/pending" || u.pathname === "/v1/accounts/acc_111/transactions/pending") return send(200, { success: true, items: [{ _account: "acc_111", date: "2026-12-03T01:00:00.000Z", description: "PENDING CAFE", amount: -6.5, type: "EFTPOS" }] });
    return send(404, { success: false, message: "Not found" });
  });
  return new Promise((r) => srv.listen(0, "127.0.0.1", () => r({ srv, port: srv.address().port, seen })));
}
