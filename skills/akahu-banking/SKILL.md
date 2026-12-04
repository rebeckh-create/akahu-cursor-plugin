---
name: akahu-banking
description: Use when Rebeckh's NZ bank data is needed through Akahu (Westpac and other connected banks) - checking balances, reviewing recent spending, finding a specific payment or deposit, or doing cash-flow checks. Read-only; never invent or estimate figures the tools did not return.
---

# Akahu banking (read-only)

Use the `akahu` MCP tools. They return a fixed shape, not raw Akahu JSON:

- `BankAccount = { id, name, bank, type, status, account_number, balance{current,available,currency}, refreshed{balance,transactions} }`
- `Txn = { id, account, date (UTC), date_nz (Pacific/Auckland), amount, description, merchant, category, type, pending, balance_after?, meta? }`

## Which tool

| Need | Tool |
| --- | --- |
| Balances across all accounts | `list_accounts` |
| One account's balance | `get_account` (account_id from `list_accounts`) |
| Recent spending, finding a payment, cash-flow over a period | `list_transactions` (optional `account_id`, `start`, `end`; follow `next_cursor` with `cursor`) |
| Transactions not yet settled | `list_pending_transactions` |

## Rules

- Amounts: negative = money out, positive = money in. Currency is NZD unless `balance.currency` says otherwise.
- `start`/`end` as `YYYY-MM-DD` are whole Pacific/Auckland days (both inclusive). Date-times are sent as given.
- Check `refreshed`: personal apps refresh about daily, so balances can be up to ~24h old. Say so if it matters.
- Pending transactions are unstable and have no id; don't reconcile on them.
- Never invent, round-guess or fill in balances or transactions. If a tool returns an error (for example missing Akahu tokens), report the error as-is.
- There are no payment, transfer or refresh tools. This plugin cannot move money.
