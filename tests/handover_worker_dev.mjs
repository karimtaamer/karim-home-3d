// The Cloudflare Pages worker (cloudflare/_worker.js) run locally in node, with a fake D1 bound as HANDOVER: a real
// SQLite database in memory (node:sqlite), behind the D1 calls the worker makes (prepare / bind / first / run / all).
// tests/handover_dev.py starts it and points api/handover.py at it, so the whole chain runs and nothing leaves the
// machine. The worker is loaded the way cloudflare/deploy.py builds it (__SPOTS_FILES__ filled in).
//
//   node tests/handover_worker_dev.mjs [port]      # prints "READY <port>" (port 0 = any free port)
//
// Test controls (local only, GET):
//   /__test/reset          a new, empty database (no table: the worker creates it on first use), D1 bound
//   /__test/cloud?on=0|1   D1 binding removed (the worker answers 503) / back
//   /__test/fail?n=K       the next K D1 calls fail
//   /__test/delay?ms=N     every D1 call waits 0..N ms first (so concurrent saves interleave and conflict)
//   /__test/ops            D1 call counts (conflicts = a save's UPDATE / INSERT that changed no row) + the stored row
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = fs.readFileSync(path.join(ROOT, "cloudflare/_worker.js"), "utf8").replace("__SPOTS_FILES__", JSON.stringify(["spots.json"]));
const worker = (await import("data:text/javascript;base64," + Buffer.from(src).toString("base64"))).default;
const sleep = ms => new Promise(r => setTimeout(r, ms));

class FakeD1 {
  constructor() {
    this.db = new DatabaseSync(":memory:");
    this.ops = { select: 0, insert: 0, update: 0, create: 0, conflicts: 0, failed: 0 };
    this.fail = 0;
    this.delay = 0;
  }
  prepare(sql) { return new FakeStmt(this, sql, []); }
  async exec(sql) { return this.call(sql, [], "exec"); }
  async call(sql, args, how) {
    if (this.delay) await sleep(Math.random() * this.delay);
    if (this.fail > 0) { this.fail--; this.ops.failed++; throw new Error("D1_ERROR: fake failure (test)"); }
    const kind = (sql.trim().split(/\s+/)[0] || "").toLowerCase();
    if (this.ops[kind] !== undefined) this.ops[kind]++;
    try {
      if (how === "exec") { this.db.exec(sql); return { count: 1, duration: 0 }; }
      const st = this.db.prepare(sql);
      if (how === "first") return st.get(...args) ?? null;
      if (how === "all") return { success: true, results: st.all(...args), meta: {} };
      const r = st.run(...args);
      if ((kind === "update" || kind === "insert") && r.changes === 0) this.ops.conflicts++;
      return { success: true, results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
    } catch (e) {
      throw new Error(`D1_ERROR: ${e.message}: SQLITE_ERROR`);  // the shape D1 errors have
    }
  }
  row() {  // the stored row, read directly (no delay, no failure)
    try { return this.db.prepare("SELECT id, doc, rev, saved FROM handover_state").all(); } catch { return null; }
  }
}
class FakeStmt {
  constructor(d1, sql, args) { this.d1 = d1; this.sql = sql; this.args = args; }
  bind(...args) { return new FakeStmt(this.d1, this.sql, args); }
  first(col) { return this.d1.call(this.sql, this.args, "first").then(r => (col && r ? r[col] : r)); }
  run() { return this.d1.call(this.sql, this.args, "run"); }
  all() { return this.d1.call(this.sql, this.args, "all"); }
}
const RENDERS = {  // an empty R2 bucket: enough for /renders/* and /api/photospot to answer
  head: async () => null, get: async () => null, list: async () => ({ objects: [], truncated: false }),
  put: async () => { throw new Error("read-only in this test"); }, delete: async () => {},
};
const ASSETS = { fetch: async () => new Response("asset not here", { status: 404 }) };

let d1 = new FakeD1();
const env = { HANDOVER: d1, RENDERS, ASSETS };

function control(url) {
  const q = url.searchParams;
  if (url.pathname === "/__test/reset") { d1 = new FakeD1(); env.HANDOVER = d1; }
  else if (url.pathname === "/__test/cloud") { env.HANDOVER = q.get("on") === "0" ? undefined : d1; }
  else if (url.pathname === "/__test/fail") { d1.fail = Number(q.get("n") || 1); }
  else if (url.pathname === "/__test/delay") { d1.delay = Number(q.get("ms") || 0); }
  const rows = d1.row();
  return { ops: d1.ops, cloud: !!env.HANDOVER, delay: d1.delay, row: rows && rows[0] ? { ...rows[0], doc: JSON.parse(rows[0].doc) } : null, rows: rows ? rows.length : null };
}

const server = http.createServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const url = new URL(req.url, `http://127.0.0.1:${server.address().port}`);
    if (url.pathname.startsWith("/__test/")) {
      const body = Buffer.from(JSON.stringify(control(url)));
      res.writeHead(200, { "content-type": "application/json", "content-length": body.length });
      return res.end(body);
    }
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const body = ["GET", "HEAD"].includes(req.method) || !chunks.length ? undefined : Buffer.concat(chunks);
    const out = await worker.fetch(new Request(url, { method: req.method, headers, body }), env);
    const data = Buffer.from(await out.arrayBuffer());
    const h = Object.fromEntries(out.headers);
    h["content-length"] = data.length;
    res.writeHead(out.status, h);
    res.end(data);
  } catch (e) {
    console.error("[worker dev]", e);
    res.writeHead(500, { "content-type": "text/plain" });
    res.end(String(e && e.stack || e));
  }
});
server.listen(Number(process.argv[2] || 0), "127.0.0.1", () => console.log(`READY ${server.address().port}`));
