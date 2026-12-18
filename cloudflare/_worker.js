// Cloudflare Pages project karim-home-3d (advanced mode _worker.js). Since 5 Dec 2026 its main job is serving
// /renders/* to the Vercel site (config.js RENDERS_BASE), from the private R2 bucket; the pages themselves are the
// Cloudflare preview of the viewer. The static files are the Pages assets
// (env.ASSETS); this answers only what vercel.json sent elsewhere on Vercel:
//   /renders/*            the renders, photos and photo spots, from the R2 bucket bound as RENDERS (same keys as Blob)
//   /api/photospot[/...]  photogen.py's status, spots, upload and delete, on R2 instead of Vercel Blob
//   /api/handover         the handover checklist's cloud store (handover/), in the D1 database bound as HANDOVER; only
//                         api/handover.py on Vercel calls it, server to server (see the section at the end)
// Generate a render (OpenAI), Edit AI, Move and Resize and Site measurements are not part of this preview: status says
// generate: false, and the page (KH3D_STATIC, which cloudflare/deploy.py writes into the deployed HTML) leaves out the rest.
// _routes.json sends only those paths here, so the static files never count against the Workers free requests.
const SPOTS_FILES = __SPOTS_FILES__;  // every spots*.json deployed, filled in by cloudflare/deploy.py
const SPOTS_FILE = /^spots(-[a-z0-9-]+)?\.json$/;
const MAX_UPLOAD_BODY = 4_500_000, MAX_UPLOAD_BYTES = 3_300_000, MAX_CAPTION = 80;

const json = (code, obj) => new Response(JSON.stringify(obj), {
  status: code, headers: { "content-type": "application/json", "cache-control": "no-store" } });
class Bad extends Error {}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const p = url.pathname;
    try {
      if (p.startsWith("/renders/")) return await render(request, env, decodeURIComponent(p.slice(1)));
      if (p === "/api/photospot" || p.startsWith("/api/photospot/")) return await photospot(request, env, url);
      if (p === "/api/handover" || p === "/api/handover/") return await handover(request, env);
      if (p.startsWith("/api/") || p.startsWith("/edit-ai-live/")) return json(404, { error: "not in the Cloudflare preview" });
    } catch (e) {
      return json(e instanceof Bad ? 400 : 502, { error: String(e.message || e) });
    }
    return env.ASSETS.fetch(request);
  },
};

// The Vercel site (karim-home-3d.vercel.app) loads these pictures from here, cross-origin: open to any page, so the
// viewer can draw them on a canvas (Make an edit's marks) and check them with fetch HEAD.
const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, HEAD, OPTIONS",
  "access-control-allow-headers": "range, if-none-match, if-modified-since", "access-control-expose-headers": "content-length, content-range, etag",
  "access-control-max-age": "86400" };

async function render(request, env, key) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (!["GET", "HEAD"].includes(request.method)) return new Response("method not allowed", { status: 405, headers: CORS });
  const obj = request.method === "HEAD" ? await env.RENDERS.head(key) : await env.RENDERS.get(key, { range: request.headers, onlyIf: request.headers });
  if (!obj) return new Response("not found", { status: 404, headers: { ...CORS, "cache-control": "no-store" } });
  const h = new Headers(CORS);
  obj.writeHttpMetadata(h);
  h.set("etag", obj.httpEtag);
  h.set("accept-ranges", "bytes");
  // Spot entries and deletion markers change; images are written once under new names.
  h.set("cache-control", /\.json$/.test(key) ? "no-store" : "public, max-age=86400");
  if (request.method === "HEAD") { h.set("content-length", String(obj.size)); return new Response(null, { headers: h }); }
  if (!("body" in obj)) return new Response(null, { status: 304, headers: h });  // onlyIf not met
  let status = 200;
  if (obj.range && request.headers.has("range")) {
    const { offset = 0, length = obj.size - offset } = obj.range;
    h.set("content-range", `bytes ${offset}-${offset + length - 1}/${obj.size}`);
    status = 206;
  }
  return new Response(obj.body, { status, headers: h });
}

// --- photogen.py's endpoints on R2 -----------------------------------------------------------------------------------
async function photospot(request, env, url) {
  const act = url.pathname === "/api/photospot" ? (url.searchParams.get("action") || "status") : url.pathname.split("/")[3];
  const ctx = { env, origin: url.origin, cache: new Map() };
  if (request.method === "GET") {
    if (act === "status") return json(200, { ok: true, generate: false, model: "uploads only on the Cloudflare preview", locked: !!env.PHOTOSPOT_PASSWORD });
    if (act === "spots") return json(200, await liveSpots(ctx, url.searchParams.get("file") || "spots.json"));
    return json(404, { error: "not found" });
  }
  if (request.method !== "POST") return json(405, { error: "method not allowed" });
  const routes = { upload, delete: remove };
  if (!routes[act]) return json(501, { error: "Generating and editing renders isn't available on the Cloudflare preview." });
  if (env.PHOTOSPOT_PASSWORD && request.headers.get("x-photospot-password") !== env.PHOTOSPOT_PASSWORD) return json(401, { error: "wrong password" });
  if (act === "upload" && Number(request.headers.get("content-length") || 0) > MAX_UPLOAD_BODY) return json(413, { error: "photo too large (at most 4.5 MB per upload)" });
  let req;
  try { req = await request.json(); } catch { throw new Bad("bad request body"); }
  return json(200, await routes[act](ctx, req));
}

function checkName(name) {
  if (!SPOTS_FILE.test(name || "")) throw new Bad("bad spots file");
  return name;
}
async function asset(ctx, path) {
  if (!ctx.cache.has(path)) ctx.cache.set(path, (async () => {
    const r = await ctx.env.ASSETS.fetch(new Request(new URL("/" + path, ctx.origin)));
    return r.ok ? r.json() : null;
  })());
  return ctx.cache.get(path);
}
const read = async (ctx, name) => (await asset(ctx, checkName(name))) ?? [];
const own = async (ctx, name) => { const d = await read(ctx, name); return Array.isArray(d) ? d : d.spots; };
async function chain(ctx, name) {
  const out = [name];
  let d = await read(ctx, name);
  while (d && !Array.isArray(d)) { out.push(d.extends); d = await read(ctx, d.extends); }
  return out;
}
async function spots(ctx, name) {  // the git spots file as one list (spots.js's reading)
  const d = await read(ctx, name);
  if (Array.isArray(d)) return d;
  const replaces = d.replaces || [];
  return [...(await spots(ctx, d.extends)).filter(s => !replaces.includes(s.room)), ...d.spots];
}
async function names(ctx, prefix) {
  const key = "list:" + prefix;
  if (!ctx.cache.has(key)) ctx.cache.set(key, (async () => {
    const out = [];
    let cursor;
    do {
      const page = await ctx.env.RENDERS.list({ prefix, cursor, limit: 1000 });
      out.push(...page.objects.map(o => o.key));
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return out.sort();
  })());
  return ctx.cache.get(key);
}
async function getJson(ctx, key) {
  const o = await ctx.env.RENDERS.get(key);
  return o ? o.json() : null;
}
const stem = k => k.split("/").pop().replace(/\.[^.]*$/, "");
async function deleted(ctx, name) {
  const out = new Set();
  for (const f of await chain(ctx, name)) for (const k of await names(ctx, `renders/ai-deleted/${f}/`)) out.add(stem(k));
  return out;
}
async function blobSpots(ctx, name) {
  const d = await read(ctx, name);
  const base = Array.isArray(d) ? [] : (await blobSpots(ctx, d.extends)).filter(s => !(d.replaces || []).includes(s.room));
  const mine = (await Promise.all((await names(ctx, `renders/ai-spots/${name}/`)).map(k => getJson(ctx, k)))).filter(Boolean);
  const gone = await deleted(ctx, name);
  return [...base, ...mine].filter(s => !gone.has(s.id));
}
async function liveSpots(ctx, name) {
  checkName(name);
  return [...await blobSpots(ctx, name), ...[...await deleted(ctx, name)].sort().map(id => ({ id, deleted: true }))];
}

async function knownRooms(ctx, name) {
  const rooms = new Set((await spots(ctx, name)).map(s => s.room));
  let tour = name.replace("spots", "tour");
  while (tour) {
    const d = await asset(ctx, tour);
    if (!d) break;
    for (const s of d.stops || []) if (s.room) rooms.add(s.room);
    tour = d.extends || null;
  }
  return rooms;
}
async function nextId(ctx, prefix) {
  const ids = new Set();
  for (const f of SPOTS_FILES) for (const s of await spots(ctx, f)) ids.add(s.id);
  for (const k of await names(ctx, `renders/${prefix}-`)) ids.add(k.split("/").pop().split("-").slice(0, 2).join("-"));
  for (const k of [...await names(ctx, "renders/ai-spots/"), ...await names(ctx, "renders/ai-deleted/")]) ids.add(stem(k));
  const re = new RegExp(`^${prefix}-(\\d+)$`);
  const n = 1 + Math.max(0, ...[...ids].map(i => re.exec(i)).filter(Boolean).map(m => Number(m[1])));
  return `${prefix}-${String(n).padStart(2, "0")}`;
}

function b64bytes(s) {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s)) throw new Bad("photo isn't valid base64");
  if (typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(s);
  const bin = atob(s), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const starts = (d, sig) => sig.every((b, i) => d[i] === b);

async function upload(ctx, req) {
  const name = checkName(req.spots || "spots.json");
  const room = String(req.room || "").split(/\s+/).filter(Boolean).join(" ").toUpperCase();
  if (!/^[A-Z0-9 ]{1,40}$/.test(room) || !(await knownRooms(ctx, name)).has(room)) throw new Bad("unknown room");
  const caption = String(req.caption || "").split(/\s+/).filter(Boolean).join(" ").replace(/[\x00-\x1f\x7f<>]/g, "").slice(0, MAX_CAPTION).trim() || "Photo";
  const image = String(req.image || ""), comma = image.indexOf(",");
  const head = comma < 0 ? image : image.slice(0, comma), body = comma < 0 ? "" : image.slice(comma + 1);
  if (!head.startsWith("data:image/") || !head.includes(";base64")) throw new Bad("send the photo as an image data URL");
  if (body.length > Math.floor(MAX_UPLOAD_BYTES * 4 / 3) + 4) throw new Bad("photo too large (at most 3.3 MB after shrinking)");
  const data = b64bytes(body);
  let kind = starts(data, [0xff, 0xd8, 0xff]) ? ["image/jpeg", "jpg"]
    : starts(data, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) ? ["image/png", "png"] : null;
  if (!kind && starts(data, [0x52, 0x49, 0x46, 0x46]) && String.fromCharCode(...data.slice(8, 12)) === "WEBP") kind = ["image/webp", "webp"];
  if (!kind) throw new Bad("only JPEG, PNG or WebP photos can be uploaded");
  const sid = await nextId(ctx, "up");
  const slug = caption.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "Photo";
  const photo = `renders/${sid}-${slug}.${kind[1]}`;
  await ctx.env.RENDERS.put(photo, data, { httpMetadata: { contentType: kind[0] } });
  const spot = { id: sid, room, caption, photo, user: true };
  await ctx.env.RENDERS.put(`renders/ai-spots/${name}/${sid}.json`, JSON.stringify(spot), { httpMetadata: { contentType: "application/json" } });
  return spot;
}

async function find(ctx, name, sid) {
  const gone = await deleted(ctx, name);
  for (const f of await chain(ctx, name)) {
    const extra = (await Promise.all((await names(ctx, `renders/ai-spots/${f}/${sid}.json`)).map(k => getJson(ctx, k)))).filter(Boolean);
    for (const s of [...await own(ctx, f), ...extra]) if (s.id === sid && !gone.has(sid)) return [s, f];
  }
  throw new Bad("no such render");
}
async function elsewhere(ctx, photo, home) {
  for (const f of SPOTS_FILES) {
    if (f === home) continue;
    if ([...await spots(ctx, f), ...await blobSpots(ctx, f)].some(s => s.photo === photo)) return true;
  }
  return false;
}
async function remove(ctx, req) {
  const name = checkName(req.spots || "spots.json");
  const [s, home] = await find(ctx, name, String(req.id || ""));
  const made = (s.ai || s.user) && !(await elsewhere(ctx, s.photo, home));
  await ctx.env.RENDERS.put(`renders/ai-deleted/${home}/${s.id}.json`, JSON.stringify(s), { httpMetadata: { contentType: "application/json" } });
  const drop = [...(made ? [s.photo] : []), ...await names(ctx, `renders/ai-spots/${home}/${s.id}.json`)];
  if (drop.length) await ctx.env.RENDERS.delete(drop);
  return { deleted: s.id };
}

// --- /api/handover: the handover checklist (handover/) on D1 ---------------------------------------------------------
// The app talks to api/handover.py on Vercel (same origin). That function forwards GET / POST here, server to server,
// with X-Handover: 1 and X-Handover-Proxy: <secret>. The secret is only a light guard so this public pages.dev URL is
// not an open write endpoint; it lives in the repo on purpose (env.HANDOVER_PROXY_SECRET overrides it). Same contract
// as api/handover.py:
//   GET                -> {"items": {"<no>": {"status", "note", "updated"}}, "saved": ms, "rev": n}
//   POST {"items"}     -> checked like handover.py's clean(), merged with the store (last write wins per box), saved,
//                         the merged state (same shape)
// The whole state is one JSON doc in row id = 1 of handover_state (created on first use). A save is
// UPDATE ... WHERE rev = <the rev it read>, so two saves at the same moment never overwrite each other: the one that
// loses reads again, merges again and retries. Data never goes to R2 (RENDERS).
const HANDOVER_PROXY_SECRET = "930fcca7b2f88c36ef6748dd69cce043c509a7a18e7fae4b";  // the same value is in api/handover.py
const HO = { MAX_BODY: 200_000, MAX_ITEMS: 1000, MAX_NOTE: 1000, MAX_NO: 9999, MIN_T: 1_600_000_000_000,
  SKEW: 24 * 3600 * 1000, TRIES: 12, MAX_DOC: 1_900_000 };  // MAX_DOC: bytes, under D1's 2 MB per row
const HO_STATUSES = ["ok", "bad", "miss", null];
const HO_TABLE = "CREATE TABLE IF NOT EXISTS handover_state (id INTEGER PRIMARY KEY CHECK (id = 1), doc TEXT NOT NULL, " +
  "rev INTEGER NOT NULL DEFAULT 0, saved INTEGER NOT NULL DEFAULT 0)";
const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);

async function handover(request, env) {
  if (request.method !== "GET" && request.method !== "POST") {
    const r = json(405, { error: "method not allowed" });
    r.headers.set("allow", "GET, POST");
    return r;
  }
  const secret = env.HANDOVER_PROXY_SECRET || HANDOVER_PROXY_SECRET;
  if (request.headers.get("x-handover") !== "1" || !sameText(request.headers.get("x-handover-proxy") || "", secret)) return json(403, { error: "forbidden" });
  const db = env.HANDOVER;
  if (!db) return json(503, { error: "cloud store not configured" });
  let incoming = null;
  if (request.method === "POST") {
    if ((request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase() !== "application/json") return json(415, { error: "send JSON" });
    if (Number(request.headers.get("content-length") || 0) > HO.MAX_BODY) return json(413, { error: "too much at once" });
    const raw = new Uint8Array(await request.arrayBuffer());
    if (raw.length > HO.MAX_BODY) return json(413, { error: "too much at once" });
    let body;
    try { body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw) || "null"); } catch { return json(400, { error: "bad JSON" }); }
    if (!isObj(body) || !isObj(body.items)) return json(400, { error: "send {items: {...}}" });
    try { incoming = hoClean(body.items, Date.now()); } catch (e) { return json(400, { error: String(e.message || e).slice(0, 200) }); }
  }
  try {
    return json(200, incoming ? await hoSave(db, incoming) : hoOut(await hoRead(db)));
  } catch (e) {
    console.log(`[handover] ${request.method}: ${e && e.stack || e}`);
    return json(502, { error: "cloud store unavailable", detail: String(e && e.message || e).slice(0, 300) });
  }
}
function sameText(a, b) {  // the guard's comparison, in constant time for equal lengths
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// handover.py's clean(): the records a request may store, {"<no>": {status, note, updated}}; anything else is refused.
function hoClean(items, now, max = HO.MAX_ITEMS) {
  if (!isObj(items) || Object.keys(items).length > max) throw new Bad(`items must be an object of at most ${max} boxes`);
  const out = {};
  for (const [k, e] of Object.entries(items)) {
    if (!/^[1-9][0-9]{0,3}$/.test(k) || Number(k) > HO.MAX_NO || !isObj(e)) throw new Bad(`bad box '${k.slice(0, 20)}'`);
    const st = e.status === undefined ? null : e.status, upd = e.updated;
    const note = e.note === undefined || e.note === null ? "" : e.note;
    if (!HO_STATUSES.includes(st)) throw new Bad(`${k}: status must be ok, bad, miss or null`);
    // Python counts characters (code points), JS strings count UTF-16 units: same limit as handover.py
    if (typeof note !== "string" || (note.length > HO.MAX_NOTE && [...note].length > HO.MAX_NOTE)) throw new Bad(`${k}: note must be text of at most ${HO.MAX_NOTE} characters`);
    if (typeof upd !== "number" || Number.isNaN(upd) || upd < HO.MIN_T) throw new Bad(`${k}: updated must be a time in ms`);
    out[k] = { status: st, note, updated: Math.trunc(Math.min(upd, now + HO.SKEW)) };  // a device clock far ahead is clamped
  }
  return out;
}
function pyCmp(a, b) {  // Python's str order (by code point; JS's < compares UTF-16 units), so the tie-break agrees
  if (a === b) return 0;
  const x = [...a], y = [...b];
  for (let i = 0; i < x.length && i < y.length; i++) if (x[i] !== y[i]) return x[i].codePointAt(0) - y[i].codePointAt(0);
  return x.length - y.length;
}
function hoNewer(b, a) {  // true if record b beats record a (last write wins; a tie is broken by content so every reader agrees)
  if (!a) return true;
  if (b.updated !== a.updated) return b.updated > a.updated;
  const c = pyCmp(b.status || "", a.status || "");
  return c ? c > 0 : pyCmp(b.note, a.note) > 0;
}
function hoMerge(a, b) {  // [merged, changed]
  const out = { ...a };
  let changed = false;
  for (const [k, e] of Object.entries(b)) if (hoNewer(e, out[k])) { out[k] = e; changed = true; }
  return [out, changed];
}
const hoOut = s => ({ items: s.items, saved: s.saved, rev: s.rev });

async function hoRead(db) {
  const q = () => db.prepare("SELECT doc, rev, saved FROM handover_state WHERE id = 1").first();
  let row;
  try { row = await q(); } catch (e) {
    if (!/no such table/i.test(String(e && e.message || e))) throw e;
    await db.prepare(HO_TABLE).run();  // first use of this database
    row = await q();
  }
  if (!row) return { items: {}, saved: 0, rev: 0, row: false };
  const doc = JSON.parse(row.doc);
  if (!isObj(doc) || !isObj(doc.items)) throw new Error("handover_state row 1 is not a handover state");
  // stored data passed hoClean() once; check it again, never clamp, no per-request box limit (the merged state may hold
  // more boxes than one request). A bad row is an error (502), never silently replaced.
  return { items: hoClean(doc.items, Infinity, HO.MAX_NO), saved: Number(row.saved) || 0, rev: Number(row.rev) || 0, row: true };
}
async function hoSave(db, incoming) {
  for (let i = 0; i < HO.TRIES; i++) {
    const cur = await hoRead(db);
    const [items, changed] = hoMerge(cur.items, incoming);
    if (!changed) return hoOut(cur);  // nothing new (a retry of something already stored): no write
    const saved = Math.max(Date.now(), cur.saved + 1), rev = cur.rev + 1;
    const doc = JSON.stringify({ app: "handover", v: 2, saved, items });
    if (new TextEncoder().encode(doc).length > HO.MAX_DOC) throw new Error("the handover state is too large for one D1 row");
    const res = await (cur.row
      ? db.prepare("UPDATE handover_state SET doc = ?1, rev = ?2, saved = ?3 WHERE id = 1 AND rev = ?4").bind(doc, rev, saved, cur.rev)
      : db.prepare("INSERT INTO handover_state (id, doc, rev, saved) VALUES (1, ?1, ?2, ?3) ON CONFLICT (id) DO NOTHING").bind(doc, rev, saved)).run();
    if (res && res.meta && res.meta.changes === 1) return { items, saved, rev };
    // another save got in between: read it, merge again, try again (a short random wait spreads the retries)
    await new Promise(r => setTimeout(r, 15 + Math.random() * 40 * (i + 1)));
  }
  throw new Error(`save still conflicting after ${HO.TRIES} tries`);
}
