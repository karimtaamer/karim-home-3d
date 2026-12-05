// Cloudflare Pages project karim-home-3d (advanced mode _worker.js). Since 5 Dec 2026 its main job is serving
// /renders/* to the Vercel site (config.js RENDERS_BASE), from the private R2 bucket; the pages themselves are the
// Cloudflare preview of the viewer. The static files are the Pages assets
// (env.ASSETS); this answers only what vercel.json sent elsewhere on Vercel:
//   /renders/*            the renders, photos and photo spots, from the R2 bucket bound as RENDERS (same keys as Blob)
//   /api/photospot[/...]  photogen.py's status, spots, upload and delete, on R2 instead of Vercel Blob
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
