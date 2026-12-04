# akahu: read-only NZ bank data for agents (Agent Plugin)

A portable [Agent Plugin](https://agent-plugins.org) that lets agents **read** New Zealand bank accounts and transactions through the [Akahu API](https://developers.akahu.nz). It is intended for personal Akahu apps.

**This plugin is read-only. It cannot make payments, transfers, refreshes or deletions.** Only `GET` requests to Akahu read endpoints are implemented.

## Data shape

- `BankAccount = { id, name, bank, type, status, account_number, balance{current, available, currency, limit?, overdrawn?}, refreshed{balance, transactions} }`
- `Txn = { id, account, date (UTC), date_nz (Pacific/Auckland), amount, description, merchant, category, type, pending, balance_after?, meta?{particulars, code, reference, other_account, card_suffix, conversion} }`

## Tools (MCP server `akahu`, stdio, Node 18+, zero runtime dependencies)

| Tool | Akahu endpoint(s) | Inputs |
| --- | --- | --- |
| `list_accounts` | `GET /accounts` | none |
| `get_account` | `GET /accounts/{id}` | `account_id` (acc_...) |
| `list_transactions` | `GET /transactions`, or `GET /accounts/{id}/transactions` when `account_id` is given | `account_id?`, `start?`, `end?` (ISO 8601), `cursor?` |
| `list_pending_transactions` | `GET /transactions/pending`, or `GET /accounts/{id}/transactions/pending` | `account_id?` |

Notes from the Akahu docs: base URL `https://api.akahu.io/v1`; transaction timestamps are UTC; Akahu treats `start` as exclusive and `end` as inclusive; pages hold up to 100 items and `cursor.next` points to the next page; pending transactions have no stable id. In this plugin, a date-only `start`/`end` (`YYYY-MM-DD`) means the whole Pacific/Auckland calendar day (converted to UTC, with daylight saving handled).

`refresh_accounts` is not included. Akahu's `POST /refresh` is not a read, and personal apps already refresh daily.

## Setup: get the two tokens (personal app)

Per https://developers.akahu.nz/docs/personal-apps:

1. Create an Akahu profile at https://my.akahu.nz and connect your bank accounts.
2. Sign in to Akahu and open the **Developers** page at **https://my.akahu.nz/developers**. If you have not created a personal app yet, agree to the Developer Terms and set up multi-factor authentication. Your personal app is then created.
3. Copy the two tokens shown there. **Tokens come only from https://my.akahu.nz/developers.** Do not commit them, paste them into the repo, or share them.
   - **App ID Token**, which goes in the `X-Akahu-Id` header
   - **User Access Token**, which goes in the `Authorization: Bearer` header
4. Store them as the plugin variables **`AKAHU_APP_TOKEN`** and **`AKAHU_USER_TOKEN`**. In Cursor, set them under Plugins → Configure after installing the plugin.

`mcp.json` contains only the placeholders `${AKAHU_APP_TOKEN}` and `${AKAHU_USER_TOKEN}`. If those variables are missing, the tools return a clear error and fetch no data.

Personal apps are free, limited to your own Akahu account, refresh about daily, and cannot make payments.

## Layout

This is a **single Agent Plugin** at the repository root (the layout cursor.directory / Open Plugins detection looks for, and the format Cursor loads for portable skills and MCP servers):

```
akahu-cursor-plugin/
├── plugin.json                 # Agent Plugins 1.0.0 manifest (required at repo root)
├── mcp.json                    # Agent Plugins MCP config: stdio, node server/index.js
├── .cursor-plugin/plugin.json  # Cursor-only: declares secret variables (see below)
├── server/index.js             # zero-dep MCP stdio server (JSON-RPC 2.0, global fetch)
├── skills/akahu-banking/SKILL.md
├── test/                       # local proof harness + fake Akahu upstream (no real data)
├── LICENSE                     # MIT, Rebeckh Burns
└── README.md
```

`variables` cannot live in root `plugin.json` — the [Agent Plugins 1.0.0 schema](https://agent-plugins.org/schemas/1.0.0/plugin.schema.json) is closed and has no credentials field. Cursor documents `variables` on a [Cursor Plugin manifest](https://cursor.com/docs/plugins) (`.cursor-plugin/plugin.json`), which is why that file exists. It is not a second plugin, and there is no marketplace.json (that is only for multi-plugin repos; see the [Cursor plugin template](https://github.com/cursor/plugin-template)).

`mcp.json` omits `cwd`. The Agent Plugins spec defaults `cwd` to the plugin root when it is omitted. Cursor does not expand the standard `${PLUGIN_ROOT}` placeholder, and `${CURSOR_PLUGIN_ROOT}` is not valid in the Agent Plugins `cwd` schema, so dropping `cwd` is the layout that satisfies both.

## Local checks

Requires Node 18+.

```
node --check server/index.js
node test/run-proofs.mjs        # stdio initialize/tools/list, missing-token error, shaping via a fake local Akahu
```

To try it in the Cursor editor (not in Grok Bot, which only loads dashboard/marketplace plugins): copy this directory to `~/.cursor/plugins/local/akahu`, reload the window, and set the two variables under Plugins → Configure.

## License

MIT © Rebeckh Burns
