// Spawns the server over stdio and exchanges JSON-RPC messages.
import { spawn } from "node:child_process";
import readline from "node:readline";
export function client(env = {}, cwd = process.cwd(), serverPath = "server/index.js") {
  const p = spawn("node", [serverPath], { cwd, env: { PATH: process.env.PATH, ...env }, stdio: ["pipe", "pipe", "inherit"] });
  const rl = readline.createInterface({ input: p.stdout });
  const waiting = new Map();
  rl.on("line", (l) => { const m = JSON.parse(l); const w = waiting.get(m.id); if (w) { waiting.delete(m.id); w(m); } });
  let id = 0;
  const request = (method, params) => new Promise((res) => { const i = ++id; waiting.set(i, res); p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: i, method, params }) + "\n"); });
  const notify = (method, params) => p.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  const close = () => new Promise((res) => { p.on("exit", (c) => res(c)); p.stdin.end(); });
  return { request, notify, close };
}
