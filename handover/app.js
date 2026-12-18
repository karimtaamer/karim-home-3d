/* Handover checklist – electrical + plumbing first fix – «المطلوب» v2 (data: data.js, generated from the v2 elevations).
   One status (تمام / غلط / ناقص) + one note per box. Saved in the cloud (/api/handover: Cloudflare D1 through the Pages
   worker); localStorage is the offline copy and the upload queue. */
'use strict';
(function () {
const D = window.HD;
const KEY = 'handover.v2';          // {v:2, items:{no:{status,note,updated}}, pending:{no:1}, f}
const OLDKEY = 'handover.v1';       // v1 (statuses, measures, notes, photos): read once, status + note kept
const OLDPH = 'handover.v1.photo.'; // v1 photos: no longer used
const API = '/api/handover';
const NOTE_MAX = 1000;
const ST = { ok: { ar: 'تمام', c: '#2e7d32', ic: '✓' }, bad: { ar: 'غلط', c: '#c62828', ic: '✗' }, miss: { ar: 'ناقص', c: '#b26a00', ic: '!' } };
const FILTERS = [['all', 'الكل'], ['flag', 'راجع بس'], ['open', 'اللي لسه'], ['prob', 'المشاكل بس']];
const OPN = { door: 'باب', window: 'شباك', slider: 'سلايدر' };

const ROOM = {}, WALL = {}, ITEM = {};
D.rooms.forEach(r => { ROOM[r.key] = r; });
D.walls.forEach(w => { WALL[w.key] = w; });
D.items.forEach(i => { ITEM[i.no] = i; });
const WALLSEQ = D.walls.filter(w => !w.empty).map(w => w.key);   // prev / next order (room order, wall order)
const SEQ = WALLSEQ.flatMap(wk => WALL[wk].items);                 // the apartment walk = item numbers 1..221

// ---------------------------------------------------------------- state (local copy + upload queue)
let S = load();
function fromRec(r) {   // a v2 record, or a v1 one ({s, note, t, mu, mh, ph}: measures and photo are ignored)
  if (!r || typeof r !== 'object') return null;
  const status = ST[r.status] ? r.status : ST[r.s] ? r.s : null;
  const note = typeof r.note === 'string' ? r.note.slice(0, NOTE_MAX) : '';
  const updated = Math.round(+r.updated || +r.t || Date.now());
  return { status, note, updated };
}
function load() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { /* ignore */ }
  if (s && s.v === 2 && s.items) { s.pending = s.pending || {}; s.f = s.f || 'all'; return s; }
  s = { v: 2, items: {}, pending: {}, f: 'all' };
  try {   // first start of this version: take the v1 statuses + notes and queue them for the cloud (once)
    const o = JSON.parse(localStorage.getItem(OLDKEY) || 'null');
    if (o && o.items) {
      if (o.f) s.f = o.f;
      Object.keys(o.items).forEach(n => { const r = fromRec(o.items[n]); if (ITEM[n] && r && (r.status || r.note)) { s.items[n] = r; s.pending[n] = 1; } });
      s.migrated = Object.keys(s.items).length;
    }
  } catch (e) { /* ignore */ }
  return s;
}
function save() {
  const txt = JSON.stringify(S);
  try { localStorage.setItem(KEY, txt); return true; } catch (e) { /* full: drop the old v1 photos (unused now) and retry */ }
  try { Object.keys(localStorage).filter(k => k.startsWith(OLDPH)).forEach(k => localStorage.removeItem(k)); localStorage.setItem(KEY, txt); return true; }
  catch (e) { toast('ذاكرة الموبايل مليانة – الحفظ على السحابة بس', 5000); return false; }
}
function rec(no) { return S.items[no] || {}; }
function setRec(no, patch) {
  const old = S.items[no] || { status: null, note: '', updated: 0 };
  S.items[no] = { status: 'status' in patch ? patch.status : old.status, note: 'note' in patch ? String(patch.note).slice(0, NOTE_MAX) : old.note,
    updated: Math.max(Date.now(), old.updated + 1) };
  S.pending[no] = 1;
  save();
}
function stOf(no) { return rec(no).status || null; }
const noteOf = no => (rec(no).note || '').trim();

// ---------------------------------------------------------------- cloud sync: POST pending boxes, GET + merge (last write wins per box)
const SY = { state: 'init', busy: null, again: false, t: 0, retry: 0, lastOk: 0, lastPull: 0, err: '' };
function api(method, body, keepalive) {
  const ac = keepalive ? null : new AbortController();
  const tm = ac && setTimeout(() => ac.abort(), 15000);
  return fetch(API, { method, cache: 'no-store', credentials: 'same-origin', keepalive: !!keepalive, signal: ac ? ac.signal : undefined,
    headers: Object.assign({ 'X-Handover': '1' }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined })
    .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(doc => { if (!doc || typeof doc.items !== 'object') throw new Error('bad answer'); return doc; })
    .finally(() => { if (tm) clearTimeout(tm); });
}
const same = (a, b) => a && b && (a.status || null) === (b.status || null) && (a.note || '') === (b.note || '');
function fromCloud(doc, sent) {
  // sent: the records this POST carried (null for a GET). Returns true if something on screen may have changed.
  let changed = false;
  Object.keys(doc.items).forEach(n => {
    if (!ITEM[n]) return;
    const c = fromRec(doc.items[n]), l = S.items[n];
    if (S.pending[n]) {
      // still ours to upload, unless this answer acknowledged exactly what we sent and nothing was typed since
      if (!(sent && sent[n] && l && l.updated === sent[n].updated)) return;
      delete S.pending[n];
    } else if (l && l.updated > c.updated && !same(l, c)) { S.pending[n] = 1; return; }
    if (!same(l, c)) changed = true;
    S.items[n] = c;
  });
  if (!sent) Object.keys(S.items).forEach(n => { if (!(n in doc.items) && !S.pending[n]) S.pending[n] = 1; });   // the cloud lost it: upload again
  save();
  return changed;
}
function syncDone(doc, sent) {
  const ch = fromCloud(doc, sent);
  SY.lastOk = Date.now(); SY.retry = 0; SY.err = '';
  SY.state = Object.keys(S.pending).length ? 'busy' : 'ok';
  if (ch) cloudChanged();
}
function syncFail(e) {
  SY.state = 'off'; SY.err = String(e && e.message || e);
  clearTimeout(SY.t);
  SY.t = setTimeout(flush, [4, 8, 15, 30, 60][Math.min(SY.retry++, 4)] * 1000);
}
function flush(opt) {
  clearTimeout(SY.t);
  if (SY.busy) { SY.again = true; return SY.busy; }
  const nos = Object.keys(S.pending).filter(n => ITEM[n] && S.items[n]);
  Object.keys(S.pending).forEach(n => { if (!nos.includes(n)) delete S.pending[n]; });
  if (!nos.length) { if (SY.state === 'busy') SY.state = SY.lastOk ? 'ok' : 'init'; pill(); return Promise.resolve(); }
  const sent = {};
  nos.forEach(n => { sent[n] = Object.assign({}, S.items[n]); });
  if (SY.state !== 'off') SY.state = 'busy';
  pill();
  SY.busy = api('POST', { items: sent }, opt && opt.keepalive).then(doc => syncDone(doc, sent), syncFail)
    .finally(() => { SY.busy = null; pill(); if (SY.again) { SY.again = false; flush(); } });
  return SY.busy;
}
function queueSync(now) {   // status / clear / prev / next: now; typing a note: about 1 s after the last key
  clearTimeout(SY.t);
  if (SY.state !== 'off') SY.state = 'busy';
  pill();
  if (now) flush(); else SY.t = setTimeout(flush, 1000);
}
function pull() {
  if (SY.pulling) return SY.pulling;
  SY.lastPull = Date.now();
  SY.pulling = api('GET').then(doc => { syncDone(doc, null); if (Object.keys(S.pending).length) flush(); }, e => { syncFail(e); })
    .finally(() => { SY.pulling = null; pill(); });
  return SY.pulling;
}
function pillHtml() {
  const n = Object.keys(S.pending).length;
  const k = SY.state === 'init' ? (n ? 'busy' : 'init') : SY.state === 'ok' && n ? 'busy' : SY.state;
  const t = { ok: 'محفوظ في السحابة', busy: 'جاري الحفظ...', off: 'أوفلاين - هيتزامن تلقائي', init: 'جاري التحميل...' }[k];
  return `<button class="sync s-${k}" data-sync="1" aria-live="polite"><i></i>${t}</button>`;
}
function pill() { document.querySelectorAll('.sync').forEach(p => { p.outerHTML = pillHtml(); }); }
function cloudChanged() {
  // another device changed something: redraw, but never under the fingers (a note being typed keeps its text)
  const ta = document.activeElement && document.activeElement.id === 'nt';
  if (ta) { markStatus(); return; }
  refresh();
}

// ---------------------------------------------------------------- helpers
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// messages: a small banner over the header title (not over the back button, the sync pill, the drawing or any button), auto-hides
const TOAST = { msg: '', until: 0 };
function toast(msg, ms) { TOAST.msg = msg; TOAST.until = Date.now() + (ms || 2200); showToast(); clearTimeout(toast.h); toast.h = setTimeout(showToast, (ms || 2200) + 30); }
function showToast() {
  const h1 = $('header.top h1');
  document.querySelectorAll('.tmsg').forEach(e => { if (e.parentNode !== h1) e.remove(); });
  let el = h1 && h1.querySelector('.tmsg');
  if (!h1 || !TOAST.msg || Date.now() >= TOAST.until) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement('div'); el.className = 'tmsg'; el.setAttribute('role', 'status'); h1.appendChild(el); }
  el.textContent = TOAST.msg;
}
function catCol(it) { return it.kind === 'plumb' ? D.pcol[it.pk] : D.col[it.cat][0]; }
function hTxt(it) { return it.h_cm == null ? '—' : String(it.h_cm); }
function matches(it, f) {
  const s = stOf(it.no);
  if (f === 'flag') return it.flags.length > 0;
  if (f === 'open') return !s;
  if (f === 'prob') return s === 'bad' || s === 'miss';
  return true;
}
function stats(items) {
  const o = { n: items.length, done: 0, ok: 0, bad: 0, miss: 0, flag: 0, flagOpen: 0 };
  items.forEach(it => {
    const s = stOf(it.no);
    if (s) { o.done++; o[s]++; }
    if (it.flags.length) { o.flag++; if (!s) o.flagOpen++; }
  });
  return o;
}
const roomItems = rk => D.items.filter(i => i.room === rk);
const wallItems = wk => WALL[wk].items.map(n => ITEM[n]);
function progBar(o) {
  const p = k => (o.n ? (100 * o[k] / o.n) : 0).toFixed(1) + '%';
  return `<div class="bar"><i style="width:${p('ok')};background:var(--ok)"></i><i style="width:${p('miss')};background:var(--miss)"></i><i style="width:${p('bad')};background:var(--bad)"></i></div>`;
}
function chipsFor(o, withDone) {
  let h = '';
  if (withDone !== false) h += `<span class="chip ${o.done === o.n && o.n ? 'ok' : ''}">${o.done}/${o.n} متشيك</span>`;
  if (o.bad) h += `<span class="chip bad">غلط ${o.bad}</span>`;
  if (o.miss) h += `<span class="chip miss">ناقص ${o.miss}</span>`;
  if (o.flagOpen) h += `<span class="chip flag">⚑ راجع ${o.flagOpen}</span>`;
  return `<div class="chips">${h}</div>`;
}
function topbar(title, sub, back) {
  return `<header class="top">${back ? `<button class="bk" data-go="${esc(back)}" aria-label="رجوع">→</button>` : ''}<h1>${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ''}</h1>${pillHtml()}</header>`;
}
function filterBar() {
  return `<div class="filters" role="tablist">${FILTERS.map(([k, t]) => `<button data-filter="${k}" class="${S.f === k ? 'on' : ''}">${t}</button>`).join('')}</div>`;
}

// ---------------------------------------------------------------- key plans (inline SVG from the model floor outlines + wall faces)
function planBox(pts, pad) {
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  pts.forEach(p => { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); });
  return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
}
function polyPath(pts, T) { return 'M' + pts.map(p => T(p).map(v => v.toFixed(1)).join(',')).join('L') + 'Z'; }
function keyPlan(opt) {
  // opt: {room, wall, whole, W, H, tags:true}
  const floors = D.plan.floors;
  const mr = opt.room ? ROOM[opt.room].model_rooms : [];
  let pts = opt.whole ? floors.flatMap(f => f.pts) : floors.filter(f => mr.includes(f.room)).flatMap(f => f.pts);
  if (opt.wall) pts = pts.concat([WALL[opt.wall].A, WALL[opt.wall].B]);
  const [mx0, my0, mx1, my1] = planBox(pts, opt.whole ? 0.3 : 0.6);
  const W = opt.W, H = opt.H;
  const sc = Math.min(W / (mx1 - mx0), H / (my1 - my0));
  const ox = (W - (mx1 - mx0) * sc) / 2, oy = (H - (my1 - my0) * sc) / 2;
  const T = p => [ox + (p[0] - mx0) * sc, H - (oy + (p[1] - my0) * sc)];
  let s = `<svg class="kp" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="مسقط مفتاح">`;
  floors.forEach(f => {
    const rk = D.rooms.find(r => r.model_rooms.includes(f.room));
    const hl = opt.room && mr.includes(f.room);
    s += `<path d="${polyPath(f.pts, T)}" fill="${hl ? '#fff3c4' : '#eceff1'}" stroke="#455a64" stroke-width="0.8"${opt.whole && rk ? ` data-room="${rk.key}"` : ''}/>`;
  });
  if (opt.whole) {
    D.rooms.forEach(r => {
      // label at the centroid of the room's biggest outline, sized to fit its width (small rooms get small text)
      const area = pts => { let A = 0, cx = 0, cy = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length], k = p[0] * q[1] - q[0] * p[1]; A += k; cx += (p[0] + q[0]) * k; cy += (p[1] + q[1]) * k; } return [A / 2, cx / (3 * A), cy / (3 * A)]; };
      const big = floors.filter(f => r.model_rooms.includes(f.room)).map(f => [area(f.pts), f.pts]).sort((x, y) => Math.abs(y[0][0]) - Math.abs(x[0][0]))[0];
      const [, gx, gy] = big[0];
      const [a, , c] = planBox(big[1], 0);
      const words = r.name.split(' '), lines = words.length > 2 ? [words.slice(0, 2).join(' '), words.slice(2).join(' ')] : [r.name];
      const fs = Math.max(6.5, Math.min(11, (c - a) * sc / (Math.max(...lines.map(l => l.length)) * 0.55)));
      const [cx, cy] = T([gx, gy]);
      lines.forEach((ln, i) => {
        s += `<text x="${cx.toFixed(1)}" y="${(cy + (i - (lines.length - 1) / 2) * fs * 1.15 + fs * 0.35).toFixed(1)}" font-size="${fs.toFixed(1)}" font-weight="700" text-anchor="middle" fill="#263238" pointer-events="none" direction="rtl">${esc(ln)}</text>`;
      });
    });
  }
  if (opt.tags && opt.room) {
    ROOM[opt.room].walls.forEach((wk, i) => {
      const w = WALL[wk], a = T(w.A), b = T(w.B);
      s += `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${w.empty ? '#9e9e9e' : '#d50000'}" stroke-width="${w.empty ? 2 : 3.5}"${w.virtual ? ' stroke-dasharray="5 4"' : ''}/>`;
      if (!w.empty) {
        const m = [(w.A[0] + w.B[0]) / 2 + w.n[0] * (w.outside ? -0.35 : 0.35), (w.A[1] + w.B[1]) / 2 + w.n[1] * (w.outside ? -0.35 : 0.35)];
        const [px, py] = T(m);
        s += `<g data-go="#/wall/${wk}"><line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="transparent" stroke-width="22"/><circle cx="${px}" cy="${py}" r="11" fill="#d50000"/><text x="${px}" y="${py + 4.5}" font-size="13" font-weight="800" fill="#fff" text-anchor="middle">${i + 1}</text></g>`;
      }
    });
  }
  if (opt.wall) {
    const w = WALL[opt.wall], a = T(w.A), b = T(w.B);
    s += `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="#d50000" stroke-width="5" stroke-linecap="round"/>`;
    const mid = [(w.A[0] + w.B[0]) / 2, (w.A[1] + w.B[1]) / 2];
    const d = Math.min(0.9, Math.max(0.35, 30 / sc));
    const k0 = w.outside ? 1.0 : d + 0.5;
    const p0 = T([mid[0] + w.n[0] * k0, mid[1] + w.n[1] * k0]), p1 = T([mid[0] + w.n[0] * 0.14, mid[1] + w.n[1] * 0.14]);
    s += arrowSvg(p0, p1, '#d50000', 2.4, 10);
    s += `<circle cx="${a[0]}" cy="${a[1]}" r="6" fill="#d50000"/><text x="${a[0]}" y="${a[1] + 4}" font-size="10" font-weight="800" fill="#fff" text-anchor="middle">0</text>`;
  }
  if (!opt.noN) s += arrowSvg([14, H - 8], [14, H - 30], '#37474f', 1.3, 6) + `<text x="14" y="${H - 33}" font-size="10" font-weight="700" text-anchor="middle" fill="#37474f">N</text>`;
  return s + '</svg>';
}
function arrowSvg(p0, p1, col, w, head) {
  const a = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
  const q1 = [p1[0] - head * Math.cos(a - 0.45), p1[1] - head * Math.sin(a - 0.45)], q2 = [p1[0] - head * Math.cos(a + 0.45), p1[1] - head * Math.sin(a + 0.45)];
  return `<line x1="${p0[0].toFixed(1)}" y1="${p0[1].toFixed(1)}" x2="${p1[0].toFixed(1)}" y2="${p1[1].toFixed(1)}" stroke="${col}" stroke-width="${w}"/>` +
    `<path d="M${p1[0].toFixed(1)},${p1[1].toFixed(1)}L${q1[0].toFixed(1)},${q1[1].toFixed(1)}L${q2[0].toFixed(1)},${q2[1].toFixed(1)}Z" fill="${col}"/>`;
}

// ---------------------------------------------------------------- elevation (SVG, px units; positions to scale, boxes enlarged to stay visible)
function spread(vals, gap) {
  const order = vals.map((v, i) => i).sort((a, b) => vals[a] - vals[b]);
  const pos = order.map(i => vals[i]);
  for (let it = 0; it < 60; it++) {
    let moved = false;
    for (let k = 1; k < pos.length; k++) if (pos[k] - pos[k - 1] < gap - 1e-6) { const d = (gap - (pos[k] - pos[k - 1])) / 2; pos[k - 1] -= d; pos[k] += d; moved = true; }
    if (!moved) break;
  }
  const out = new Array(vals.length); order.forEach((i, k) => { out[i] = pos[k]; }); return out;
}
function spreadExact(vals, gap) {
  const order = vals.map((v, i) => i).sort((a, b) => vals[a] - vals[b]);
  let groups = order.map(i => [vals[i], 1, vals[i]]);
  let merged = true;
  while (merged) {
    merged = false;
    for (let k = 1; k < groups.length; k++) {
      const g0 = groups[k - 1], g1 = groups[k];
      if (g0[0] + g0[1] * gap > g1[0] + 1e-6) { const n = g0[1] + g1[1], sm = g0[2] + g1[2]; groups[k - 1] = [sm / n - (n - 1) * gap / 2, n, sm]; groups.splice(k, 1); merged = true; break; }
    }
  }
  const pos = []; groups.forEach(([st, n]) => { for (let j = 0; j < n; j++) pos.push(st + j * gap); });
  const out = new Array(vals.length); order.forEach((i, k) => { out[i] = pos[k]; }); return out;
}
function unitStatus(nos) {
  const ss = nos.map(stOf);
  if (ss.includes('bad')) return 'bad';
  if (ss.includes('miss')) return 'miss';
  if (ss.every(s => s === 'ok')) return 'ok';
  return null;
}
function elevSVG(wk, o) {
  // o: {W: target width px, H: optional max height px (fullscreen fit), zoom, minScale}
  const w = WALL[wk];
  const L = w.L * 100, CEIL = w.ceil_cm;
  let padL = 44, padR = 44;
  const padT = 44;
  const items = wallItems(wk);
  const plumb = items.filter(i => i.kind === 'plumb');
  const hasJam = w.openings.length || w.features.length;
  const padB = hasJam ? 84 : 56;
  let s = (o.W - padL - padR) / L;
  if (o.H) s = Math.min(s, (o.H - padT - padB) / CEIL);
  s = Math.max(s, o.minScale || 0) * (o.zoom || 1);
  if (o.H && padL + padR + L * s < o.W) { const ex = (o.W - (padL + padR + L * s)) / 2; padL += ex; padR += ex; }  // fullscreen: use the whole width for labels
  const Wd = Math.ceil(padL + padR + L * s), Hd = Math.ceil(padT + CEIL * s + padB);
  const X = u => padL + u * s, Y = h => padT + (CEIL - h) * s;    // u, h in cm
  const floorY = Y(0);
  const f = o.filter || 'all';
  let g = `<svg xmlns="http://www.w3.org/2000/svg" width="${Wd}" height="${Hd}" viewBox="0 0 ${Wd} ${Hd}" font-family="-apple-system,'SF Arabic','Geeza Pro','Noto Sans Arabic',Tahoma,sans-serif">`;
  g += `<rect x="${X(0)}" y="${Y(CEIL)}" width="${L * s}" height="${CEIL * s}" fill="#fbfbf8" stroke="#263238" stroke-width="1.6"${w.virtual ? ' stroke-dasharray="6 5"' : ''}/>`;
  g += `<line x1="${X(0) - 10}" y1="${floorY}" x2="${X(L) + 10}" y2="${floorY}" stroke="#263238" stroke-width="2.6"/>`;
  for (let x = X(0) - 10; x + 6 < X(L) + 10; x += 8) g += `<line x1="${x.toFixed(1)}" y1="${floorY}" x2="${(x + 6).toFixed(1)}" y2="${floorY + 6}" stroke="#263238" stroke-width="0.5"/>`;
  g += `<text x="${X(L / 2)}" y="15" font-size="12.5" font-weight="700" text-anchor="middle" fill="#263238" direction="rtl">طول الحيطة ${w.L_cm} سم – الارتفاع للسقف ${CEIL} سم</text>`;
  g += `<text x="${X(0)}" y="${Y(CEIL) - 4}" font-size="11" fill="#455a64" direction="rtl" text-anchor="end">السقف ${CEIL}</text>`;
  const ceilRect = [X(0) - 2, Y(CEIL) - 16, X(0) + 62, Y(CEIL)];
  if (w.virtual) g += `<text x="${X(L / 2)}" y="${Y(CEIL / 2)}" font-size="12" font-weight="700" fill="#78909c" text-anchor="middle" direction="rtl">مفيش حيطة (فتحة)</text>`;
  const placed = [ceilRect];   // obstacle rects [x0,y0,x1,y1]
  // openings
  w.openings.forEach(op => {
    const x0 = X(op.u0 * 100), x1 = X(op.u1 * 100), yt = Y(op.head * 100), yb = Y(op.sill * 100);
    g += `<rect x="${x0}" y="${yt}" width="${x1 - x0}" height="${yb - yt}" fill="${op.kind === 'door' ? '#efebe9' : '#e3f2fd'}" stroke="#546e7a"/>`;
    if (op.kind !== 'door') g += `<path d="M${x0},${yb}L${x1},${yt}M${x0},${yt}L${x1},${yb}" stroke="#90a4ae" stroke-width="0.5"/>`;
    const lab = `${OPN[op.kind]} ${op.w_cm} سم`, sub = op.kind === 'window' ? `جلسة ${op.sill_cm} / راس ${op.head_cm}` : `ارتفاع ${op.head_cm}`;
    const fs = (x1 - x0) > 70 ? 11 : 9.5, cx = (x0 + x1) / 2, cy = yt + 14;
    const tw = Math.max(lab.length, sub.length) * fs * 0.52 + 6;
    g += `<rect x="${cx - tw / 2}" y="${cy - fs}" width="${tw}" height="${2 * fs + 6}" fill="#fff" opacity="0.92"/>`;
    g += `<text x="${cx}" y="${cy}" font-size="${fs}" font-weight="700" text-anchor="middle" fill="#37474f" direction="rtl">${lab}</text>`;
    g += `<text x="${cx}" y="${cy + fs + 2}" font-size="${fs - 1}" text-anchor="middle" fill="#37474f" direction="rtl">${sub}</text>`;
    placed.push([cx - tw / 2, cy - fs, cx + tw / 2, cy + fs + 6]);
  });
  w.features.forEach(ft => {
    if (ft.kind === 'column') {
      const x0 = X(ft.u0 * 100), x1 = X(ft.u1 * 100);
      g += `<rect x="${x0}" y="${Y(CEIL)}" width="${x1 - x0}" height="${CEIL * s}" fill="#cfd8dc" stroke="#455a64" stroke-width="0.8"/>`;
      g += `<text transform="translate(${(x0 + x1) / 2 + 4},${Y(CEIL * 0.55)}) rotate(-90)" font-size="10.5" font-weight="700" text-anchor="middle" fill="#263238" direction="rtl">${esc(ft.label)}</text>`;
    } else if (ft.kind === 'step') {
      const x = X(ft.u0 * 100);
      g += `<line x1="${x}" y1="${Y(CEIL)}" x2="${x}" y2="${floorY}" stroke="#455a64" stroke-width="1.2" stroke-dasharray="4 2"/>`;
      g += `<text transform="translate(${x - 4},${Y(CEIL * 0.8)}) rotate(-90)" font-size="10.5" font-weight="700" text-anchor="middle" fill="#263238" direction="rtl">${esc(ft.label)}</text>`;
    }
  });
  // columns of elements -> dashed height line + ordinate tick
  const cols = {};
  w.boxes.forEach(b => { const k = Math.round(b.u * 100); (cols[k] = cols[k] || []).push(b.h * 100); });
  plumb.forEach(q => { const k = Math.round(q.u * 100); (cols[k] = cols[k] || []); if (q.h != null) cols[k].push(q.h * 100); });
  Object.keys(cols).forEach(k => { const hs = cols[k]; if (hs.length) g += `<line x1="${X(+k)}" y1="${floorY}" x2="${X(+k)}" y2="${Y(Math.max(...hs))}" stroke="#78909c" stroke-width="0.7" stroke-dasharray="2 2"/>`; });
  // boxes
  const units = [];
  w.boxes.forEach(b => {
    const it = ITEM[b.nos[0]];
    const bw = Math.max(b.w * 100 * s, b.panel ? 18 : 9 + 5 * (b.modules - 1)), bh = Math.max(b.bh * 100 * s, b.panel ? 12 : 9);
    const cx = X(b.u * 100), cy = Y(b.h * 100);
    placed.push([cx - bw / 2 - 1, cy - bh / 2 - 1, cx + bw / 2 + 1, cy + bh / 2 + 1]);
    units.push({ nos: b.nos, tx: cx, ty: cy, w: bw, h: b.h * 100, col: D.col[b.cat][0], bg: D.col[b.cat][1], plumb: false, floor: false, bw, bh, modules: b.modules, panel: b.panel,
      flag: b.nos.some(n => ITEM[n].flags.length), dim: !b.nos.some(n => matches(ITEM[n], f)) });
    void it;
  });
  const prad = {};
  plumb.forEach(q => {
    if (q.h == null) return;
    const others = plumb.filter(p => p !== q && p.h != null).map(p => Math.hypot(X(q.u * 100) - X(p.u * 100), Y(q.h * 100) - Y(p.h * 100)));
    const dmin = others.length ? Math.min(...others) : 99;
    prad[q.no] = Math.max(3, Math.min(Math.max(5, 3.5 * s), dmin / 2 - 1));
    placed.push([X(q.u * 100) - prad[q.no], Y(q.h * 100) - prad[q.no], X(q.u * 100) + prad[q.no], Y(q.h * 100) + prad[q.no]]);
  });
  plumb.forEach(q => {
    const fl = q.h == null, r = fl ? 5 : prad[q.no];
    units.push({ nos: [q.no], tx: X(q.u * 100), ty: fl ? floorY : Y(q.h * 100), w: 2 * r, h: fl ? null : q.h * 100, col: D.pcol[q.pk], plumb: true, floor: fl, r,
      flag: q.flags.length > 0, dim: !matches(q, f) });
  });
  // draw elements
  units.forEach(un => {
    const st = unitStatus(un.nos), op = un.dim ? 0.28 : 1;
    const sel = o.sel && un.nos.includes(o.sel);
    if (!un.plumb) {
      g += `<g data-no="${un.nos[0]}" opacity="${op}"><rect x="${(un.tx - un.bw / 2).toFixed(1)}" y="${(un.ty - un.bh / 2).toFixed(1)}" width="${un.bw.toFixed(1)}" height="${un.bh.toFixed(1)}" fill="${un.bg}" stroke="${st ? ST[st].c : un.col}" stroke-width="${st || sel ? 2.6 : 1.3}"/>`;
      if (un.modules > 1 && !un.panel) for (let k = 1; k < un.modules; k++) { const xx = un.tx - un.bw / 2 + un.bw * k / un.modules; g += `<line x1="${xx.toFixed(1)}" y1="${(un.ty - un.bh / 2).toFixed(1)}" x2="${xx.toFixed(1)}" y2="${(un.ty + un.bh / 2).toFixed(1)}" stroke="${un.col}" stroke-width="0.5"/>`; }
      g += `<rect x="${(un.tx - 14).toFixed(1)}" y="${(un.ty - 14).toFixed(1)}" width="28" height="28" fill="transparent"/></g>`;
    } else if (!un.floor) {
      g += `<g data-no="${un.nos[0]}" opacity="${op}"><circle cx="${un.tx.toFixed(1)}" cy="${un.ty.toFixed(1)}" r="${un.r.toFixed(1)}" fill="${un.col}" stroke="${st ? ST[st].c : '#000'}" stroke-width="${st || sel ? 2.4 : 0.7}"/><circle cx="${un.tx.toFixed(1)}" cy="${un.ty.toFixed(1)}" r="14" fill="transparent"/></g>`;
    } else {
      g += `<g data-no="${un.nos[0]}" opacity="${op}"><rect x="${(un.tx - 5).toFixed(1)}" y="${(floorY - 5).toFixed(1)}" width="10" height="10" fill="${un.col}" stroke="${st ? ST[st].c : '#000'}" stroke-width="${st || sel ? 2.4 : 0.8}"/><rect x="${(un.tx - 14).toFixed(1)}" y="${(floorY - 14).toFixed(1)}" width="28" height="28" fill="transparent"/></g>`;
      placed.push([un.tx - 5, floorY - 5, un.tx + 5, floorY + 5]);
    }
  });
  // labels: one row per element = height + number tag (+ flag), a cluster stacks in a column beside it, leaders to the elements
  const FSH = 12.5, FSN = 12.5, PITCH = 19, RH = 8.5, CLR = 2;
  const cw = (t, fs) => t.length * fs * 0.6 + 2;
  units.forEach(un => {
    un.hv = un.h == null ? null : String(Math.round(un.h));
    // printed height = the item's cm value (same rounding as the PDF)
    if (un.h != null) un.hv = hTxt(ITEM[un.nos[0]]);
    un.num = un.nos.join('+');
    un.wh = un.hv ? cw(un.hv, FSH) + 4 : 0;
    un.wn = cw(un.num, FSN) + 20;   // room for the status mark inside the tag (fixed, so a status change never moves labels)
    un.W = un.wh + (un.wh ? 2 : 0) + un.wn + (un.flag ? 14 : 0);
  });
  const xmin = 2, xmax = Wd - 2, ymin = 22, ymax = floorY - 2;
  let fallbacks = 0;
  const clear = r => r[0] >= xmin && r[2] <= xmax && r[1] >= ymin && r[3] <= ymax &&
    !placed.some(p => r[0] - CLR < p[2] && r[2] + CLR > p[0] && r[1] - CLR < p[3] && r[3] + CLR > p[1]);
  const layout = (cl, side, xe, ys) => cl.map((un, i) => {
    const y = ys[i];
    const r = side > 0 ? [xe, y - RH, xe + un.W, y + RH] : [xe - un.W, y - RH, xe, y + RH];
    return { un, r, seg: [xe, y, un.tx + side * un.w / 2, un.ty], side };
  });
  function* cands(cl) {
    const minX = Math.min(...cl.map(u => u.tx - u.w / 2)), maxX = Math.max(...cl.map(u => u.tx + u.w / 2));
    const base = spreadExact(cl.map(u => u.ty - (u.floor ? 12 : 0)), PITCH);
    const pref = (xmax - maxX) >= (minX - xmin) ? 1 : -1;
    const list = [];
    [4, 9, 16, 26, 38, 52, 70, 92, 118, 150].forEach(dx => [pref, -pref].forEach(side =>
      [0, 9, -9, 18, -18, 28, -28, 42, -42, 60, -60, 84, -84, 112, -112].forEach(dy => list.push([dx + 0.8 * Math.abs(dy) + (side === pref ? 0 : 6), side, dx, dy]))));
    list.sort((a, b) => a[0] - b[0]);
    for (const [, side, dx, dy] of list) yield layout(cl, side, side > 0 ? maxX + dx : minX - dx, base.map(y => y + dy));
  }
  const sorted = units.slice().sort((a, b) => a.tx - b.tx);
  const clusters = [];
  sorted.forEach(un => { const c = clusters[clusters.length - 1]; if (c && un.tx - c[c.length - 1].tx < 20) c.push(un); else clusters.push([un]); });
  clusters.sort((a, b) => b.length - a.length);
  const labels = [];
  const take = lay => { lay.forEach(l => { placed.push(l.r); labels.push(l); }); };
  clusters.forEach(cl => {
    cl.sort((a, b) => a.ty - b.ty || a.tx - b.tx);
    for (const lay of cands(cl)) if (lay.every(l => clear(l.r))) { take(lay); return; }
    cl.forEach(un => {
      let got = null;
      for (const lay of cands([un])) if (clear(lay[0].r)) { got = lay; break; }
      if (!got) fallbacks++;
      take(got || cands([un]).next().value);
    });
  });
  labels.forEach(({ un, r, seg, side }) => {
    const st = unitStatus(un.nos), op = un.dim ? 0.3 : 1;
    const sel = o.sel && un.nos.includes(o.sel);
    let x = side > 0 ? r[0] : r[2];
    const y = (r[1] + r[3]) / 2;
    let h = `<g data-no="${un.nos[0]}" opacity="${op}">`;
    if (Math.abs(seg[0] - seg[2]) > 5 || Math.abs(seg[1] - seg[3]) > 1) h += `<line x1="${seg[0].toFixed(1)}" y1="${seg[1].toFixed(1)}" x2="${seg[2].toFixed(1)}" y2="${seg[3].toFixed(1)}" stroke="${un.col}" stroke-width="0.9"/>`;
    h += `<rect x="${(r[0] - 3).toFixed(1)}" y="${(r[1] - 6).toFixed(1)}" width="${(r[2] - r[0] + 6).toFixed(1)}" height="${(r[3] - r[1] + 12).toFixed(1)}" fill="transparent"/>`;
    const parts = (un.hv ? [['h', un.wh]] : []).concat([['t', un.wn]], un.flag ? [['f', 14]] : []);
    parts.forEach(([k, wd]) => {
      const x0 = side > 0 ? x : x - wd;
      if (k === 'h') h += `<rect x="${x0.toFixed(1)}" y="${(y - 8).toFixed(1)}" width="${wd.toFixed(1)}" height="16" fill="#fff"/><text x="${(x0 + wd / 2).toFixed(1)}" y="${(y + 4.5).toFixed(1)}" font-size="${FSH}" font-weight="800" text-anchor="middle" fill="#000">${un.hv}</text>`;
      else if (k === 't') {
        h += `<rect x="${x0.toFixed(1)}" y="${(y - RH).toFixed(1)}" width="${wd.toFixed(1)}" height="${2 * RH}" rx="${un.plumb ? RH : 3}" fill="${un.col}"${st ? ` stroke="${ST[st].c}" stroke-width="3"` : sel ? ' stroke="#000" stroke-width="2.5"' : ''}/>`;
        h += `<text x="${(x0 + wd / 2 + 5).toFixed(1)}" y="${(y + 4.4).toFixed(1)}" font-size="${FSN}" font-weight="800" text-anchor="middle" fill="#fff">${un.num}</text>`;
        if (st) h += `<circle cx="${(x0 + 9).toFixed(1)}" cy="${y.toFixed(1)}" r="6" fill="#fff"/><text x="${(x0 + 9).toFixed(1)}" y="${(y + 4).toFixed(1)}" font-size="10.5" font-weight="900" fill="${ST[st].c}" text-anchor="middle">${ST[st].ic}</text>`;
      } else h += `<path d="M${x0 + 3},${y + 7}L${x0 + 3},${y - 8}L${x0 + 13},${y - 4}L${x0 + 3},${y}" fill="${D.flag}" stroke="${D.flag}" stroke-width="1.2"/>`;
      x += (wd + 2) * side;
    });
    g += h + '</g>';
  });
  // ordinate ticks below the floor (distance of each column from 0)
  const us = Object.keys(cols).map(Number).sort((a, b) => a - b);
  const baseY = floorY + 14;
  if (us.length) {
    g += `<line x1="${X(0)}" y1="${baseY}" x2="${X(Math.max(L, us[us.length - 1]))}" y2="${baseY}" stroke="#263238" stroke-width="0.8"/>`;
    const got = spread(us.map(X), 15);
    us.forEach((u, i) => {
      const wx = X(u), gx = got[i];
      g += `<path d="M${wx.toFixed(1)},${floorY}L${wx.toFixed(1)},${baseY + 3}L${gx.toFixed(1)},${baseY + 9}" stroke="#263238" stroke-width="0.7" fill="none"/>`;
      g += `<text transform="translate(${(gx + 4.5).toFixed(1)},${baseY + 11}) rotate(-90)" font-size="12.5" font-weight="800" text-anchor="end" fill="#000">${u}</text>`;
    });
  }
  // jambs / columns on a second line
  let jam = [];
  w.openings.forEach(op => { jam.push(op.u0 * 100, op.u1 * 100); });
  w.features.forEach(ft => { if (ft.kind === 'column') jam.push(ft.u0 * 100, ft.u1 * 100); if (ft.kind === 'step') jam.push(ft.u0 * 100); });
  jam = [...new Set(jam.map(j => Math.round(j * 10) / 10))].filter(j => j > 0.5 && j < L - 0.5).sort((a, b) => a - b);
  if (jam.length) {
    const jy = floorY + 58;
    g += `<line x1="${X(0)}" y1="${jy}" x2="${X(L)}" y2="${jy}" stroke="#90a4ae" stroke-width="0.6"/>`;
    const got = spread(jam.map(X), 13);
    jam.forEach((j, i) => {
      g += `<line x1="${X(j)}" y1="${jy - 3}" x2="${X(j)}" y2="${jy + 3}" stroke="#90a4ae"/>`;
      g += `<text transform="translate(${(got[i] + 4).toFixed(1)},${jy + 5}) rotate(-90)" font-size="10.5" text-anchor="end" fill="#607d8b">${Math.floor(j + 0.5)}</text>`;
    });
    g += `<text x="${X(0) - 4}" y="${jy + 4}" font-size="9.5" text-anchor="start" fill="#607d8b" direction="rtl">حلوق</text>`;
  }
  // reference 0
  g += `<line x1="${X(0)}" y1="${floorY + 3}" x2="${X(0)}" y2="${floorY + 46}" stroke="#d50000" stroke-width="1.6"/>`;
  g += arrowSvg([X(0), floorY + 42], [X(0) + 30, floorY + 42], '#d50000', 1.6, 7);
  g += `<text x="${X(0) - 5}" y="${floorY + 48}" font-size="17" font-weight="900" text-anchor="end" fill="#d50000">0</text>`;
  return { svg: g + '</svg>', W: Wd, H: Hd, fallbacks };
}

// ---------------------------------------------------------------- cards
function itemDetails(it, big) {
  // gangs / controls / shared plate / notes / «راجع» / plumbing labels – the same texts as the v2 PDF
  let h = '';
  if (it.kind === 'plumb') {
    const tags = [];
    if (it.floor) tags.push(`في الأرضية – ${it.off_wall_cm} سم من الحيطة`);
    if (it.h_typical) tags.push('ارتفاع قياسي');
    if (it.pos_typical) tags.push('المكان قياسي');
    if (tags.length) h += `<div class="chips">${tags.map(t => `<span class="chip">${esc(t)}</span>`).join('')}</div>`;
  }
  if (big && it.kind === 'elec' && it.modules > 1) h += `<div class="ctl">${it.modules} جانج</div>`;
  if (it.shared) h += `<div class="ctl">علبة واحدة مع رقم ${it.shared.filter(n => n !== it.no).join(' و ')}</div>`;
  (it.controls || []).forEach(c => { h += `<div class="ctl">${esc(c)}</div>`; });
  if (it.two_way) h += `<div class="ctl">${esc(it.two_way)}</div>`;
  const rest = it.kind === 'elec' ? it.note_rest : (it.note ? [it.note] : []);
  rest.forEach(t => { h += `<div class="muted">${esc(t)}</div>`; });
  it.flags.forEach(t => { h += `<div class="flagtxt">${esc(t)}</div>`; });
  return h;
}
function boxCard(it) {
  const st = stOf(it.no), nt = noteOf(it.no);
  const no = `<span class="no${it.kind === 'plumb' ? ' pl' : ''}" style="background:${catCol(it)}">${it.no}</span>`;
  let h = `<button class="bx${st ? ' s-' + st : ''}${it.flags.length ? ' flagged' : ''}" data-box="${it.no}">${no}<div class="grow">`;
  h += `<div class="typ">${esc(it.type)}${st ? `<span class="st ${st}">${ST[st].ar}</span>` : ''}</div>`;
  h += `<div class="kv"><span>المسافة <b>${it.u_cm}</b></span><span>الارتفاع <b>${hTxt(it)}</b></span>${it.kind === 'elec' && it.modules > 1 ? `<span class="muted">${it.modules} جانج</span>` : ''}</div>`;
  h += itemDetails(it, false);
  if (nt) h += `<div class="ntl">ملاحظة: ${esc(nt)}</div>`;
  return h + '</div></button>';
}

// ---------------------------------------------------------------- screens
let cur = { name: 'home' }, prevHash = '';
function navBar(active) {
  const open = D.items.filter(i => { const s = stOf(i.no); return s === 'bad' || s === 'miss'; }).length;
  const L = [['#/', '🏠', 'الأوض', 'home'], ['#/issues', '⚠️', 'المشاكل', 'issues'], ['#/legend', '🔑', 'مفتاح الرسم', 'legend'], ['#/export', '📤', 'تصدير', 'export']];
  $('#nav').innerHTML = L.map(([h, ic, t, k]) => `<a href="${h}" class="${active === k ? 'on' : ''}"><span class="ic">${ic}</span>${t}${k === 'issues' && open ? `<span class="badge">${open}</span>` : ''}</a>`).join('');
}
function home() {
  const all = stats(D.items);
  let h = topbar('استلام تأسيس الكهربا والسباكة', 'المطلوب – ' + D.version);
  h += `<main><div class="card"><div class="row"><div class="grow"><div class="big">${all.done} / ${all.n} متشيك</div>
    <div class="muted">تمام ${all.ok} • غلط ${all.bad} • ناقص ${all.miss} • ⚑ راجع لسه ${all.flagOpen} من ${all.flag}</div></div></div>${progBar(all)}</div>`;
  const nx = SEQ.find(n => !stOf(n));
  if (nx) { const it = ITEM[nx]; h += `<a class="btn pri" href="#/item/${nx}">${all.done ? 'كمّل' : 'ابدأ'} الاستلام – رقم ${nx} (${esc(ROOM[it.room].name)}) ←</a>`; }
  h += `<div class="card" style="padding:6px">${keyPlan({ whole: true, W: 360, H: 170 })}<div class="hint">دوس على أوضة في المسقط أو من القايمة</div></div>`;
  h += `<div class="list">` + D.rooms.map(r => {
    const o = stats(roomItems(r.key));
    return `<a class="item" href="#/room/${r.key}"><div class="row"><div class="grow"><div class="big" style="font-size:18px">${esc(r.name)}</div>
      <div class="muted">${r.n_elec} كهربا • ${r.n_plumb} سباكة</div></div><span style="font-size:22px;color:#90a4ae">‹</span></div>${chipsFor(o)}${progBar(o)}</a>`;
  }).join('') + `</div>`;
  h += `<p class="muted" style="text-align:center">${esc(D.source)} • ${D.items.length} بند: ${D.check.n_wall} علبة كهربا على الحيطان + ${D.items.length - D.check.n_wall} نقطة سباكة. نقط السقف (${D.check.n_ceiling}) مش في القايمة – عددها في صفحة كل أوضة.</p></main>`;
  return h;
}
function room(rk) {
  const r = ROOM[rk];
  if (!r) return notFound();
  const its = roomItems(rk), o = stats(its);
  let h = topbar(r.name, `${r.n_elec} بند كهربا في ${r.n_boxes} علبة • ${r.n_plumb} نقطة سباكة`, '#/');
  h += `<main><div class="card">${chipsFor(o)}${progBar(o)}</div>`;
  const first = its.length ? Math.min(...its.map(i => i.no)) : null, open1 = its.map(i => i.no).sort((a, b) => a - b).find(n => !stOf(n));
  if (first) h += `<a class="btn pri" href="#/item/${first}">ابدأ الأوضة من أول علبة – رقم ${first} ←</a>`;
  if (open1 && open1 !== first) h += `<a class="btn" href="#/item/${open1}">كمّل من أول واحدة لسه – رقم ${open1} ←</a>`;
  h += `<div class="card" style="padding:6px">${keyPlan({ room: rk, tags: true, W: 360, H: 240 })}<div class="hint">الخط الأحمر = حيطة عليها بنود (الرقم = ترتيبها في القايمة)، الرمادي = حيطة فاضية</div></div>`;
  h += filterBar();
  if (S.f !== 'all') {
    const m = its.filter(i => matches(i, S.f));
    h += `<h2>${FILTERS.find(x => x[0] === S.f)[1]} (${m.length})</h2>`;
    h += m.length ? r.walls.map(wk => { const ws = m.filter(i => i.wall === wk); return ws.length ? `<div class="muted" style="margin:8px 2px 4px;font-weight:700">${esc(WALL[wk].name)}</div>` + ws.map(boxCard).join('') : ''; }).join('') : `<div class="empty">مفيش بنود</div>`;
  }
  h += `<h2>الحيطان</h2><div class="list">`;
  r.walls.forEach((wk, i) => {
    const w = WALL[wk];
    if (w.empty) return;
    const wo = stats(wallItems(wk));
    const ne = wallItems(wk).filter(x => x.kind === 'elec').length;
    h += `<a class="item" href="#/wall/${wk}"><div class="row"><span class="no" style="background:#d50000;min-width:34px;border-radius:17px">${i + 1}</span><div class="grow"><div style="font-weight:700">${esc(w.name)}</div>
      <div class="muted">${ne} كهربا • ${wo.n - ne} سباكة • ص ${w.page} في الـ PDF</div></div><span style="font-size:22px;color:#90a4ae">‹</span></div>${chipsFor(wo)}${progBar(wo)}</a>`;
  });
  h += `</div><div class="card"><div class="muted" style="font-weight:700">${esc(r.empty_text)}</div><div class="muted" style="margin-top:6px">${esc(r.ceiling_text)}</div></div>`;
  h += `<div class="card"><div style="font-weight:700;margin-bottom:4px">السباكة</div>${r.plumb_text.map(t => `<div class="muted" style="margin:3px 0">${esc(t)}</div>`).join('')}</div>`;
  h += `<p class="muted" style="text-align:center">الارتفاعات من منسوب التشطيب النهائي (البلاط) • السقف ${D.ceil_cm} سم</p></main>`;
  return h;
}
function wall(wk, sel) {
  const w = WALL[wk];
  if (!w || w.empty) return notFound();
  const r = ROOM[w.room], its = wallItems(wk), o = stats(its);
  let h = topbar(w.name, `${r.name} • ص ${w.page} في الـ PDF`, '#/room/' + r.key);
  h += `<main><div class="card" style="padding:8px"><div class="row" style="align-items:flex-start">
    <div style="flex:0 0 42%">${keyPlan({ room: r.key, wall: wk, W: 160, H: 140 })}</div>
    <div class="grow"><div class="ref">${esc(w.ref1)}</div><div class="ref2">${esc(w.ref2)}</div></div></div>`;
  if (w.note) h += `<div class="note">ملحوظة: ${esc(w.note)}</div>`;
  if (w.virtual) h += `<div class="note">${esc(w.virtual)}</div>`;
  h += `${chipsFor(o)}${progBar(o)}</div>`;
  const open1 = w.items.find(n => !stOf(n));
  h += `<a class="btn pri" href="#/item/${w.items[0]}">ابدأ من أول علبة – رقم ${w.items[0]} ←</a>`;
  if (open1 && open1 !== w.items[0]) h += `<a class="btn" href="#/item/${open1}">كمّل من أول واحدة لسه – رقم ${open1} ←</a>`;
  h += filterBar();   // above the drawing: the filter dims the drawing too, and it stays near the top of the screen
  h += `<div class="elevwrap"><div class="elevscroll" id="elevscroll"></div><div class="hint" id="elevhint"></div>
    <div class="elevtools"><button data-full="${wk}">⤢ تكبير الرسم</button></div></div>`;
  const m = its.filter(i => matches(i, S.f));
  h += `<div id="cards">${m.length ? m.map(boxCard).join('') : '<div class="empty">مفيش بنود بالفلتر ده</div>'}</div></main>`;
  return h;
}
function drawInlineElev(wk) {
  const box = $('#elevscroll');
  if (!box) return;
  const W = Math.max(300, box.clientWidth || (window.innerWidth - 22));
  const e = elevSVG(wk, { W, minScale: 0.7, filter: S.f, sel: cur.box });   // 0.7 px/cm: every label finds a clear spot (probe.cjs)
  box.innerHTML = e.svg;
  $('#elevhint').textContent = e.W > W + 4 ? 'الحيطة طويلة: اسحب الرسم يمين وشمال • دوس على أي علبة' : 'دوس على أي علبة أو رقم علشان تسجّل حالتها';
}
function issues() {
  const bad = D.items.filter(i => stOf(i.no) === 'bad'), miss = D.items.filter(i => stOf(i.no) === 'miss');
  const fo = D.items.filter(i => i.flags.length && !stOf(i.no)), fd = D.items.filter(i => i.flags.length && stOf(i.no) === 'ok');
  const row = it => {
    const w = WALL[it.wall], st = stOf(it.no), nt = noteOf(it.no);
    return `<a class="item" href="#/item/${it.no}"><div class="row"><span class="no${it.kind === 'plumb' ? ' pl' : ''}" style="background:${catCol(it)}">${it.no}</span><div class="grow">
      <div style="font-weight:700">${esc(it.type)}${st ? `<span class="st ${st}">${ST[st].ar}</span>` : ''}</div>
      <div class="muted">${esc(ROOM[it.room].name)} • ${esc(w.name)}</div>
      <div style="font-size:14.5px">المطلوب: المسافة <b>${it.u_cm}</b> • الارتفاع <b>${hTxt(it)}</b></div>
      ${nt ? `<div class="ntl">ملاحظة: ${esc(nt)}</div>` : ''}${it.flags.map(t => `<div class="flagtxt">${esc(t)}</div>`).join('')}</div></div></a>`;
  };
  const sec = (t, arr, cls) => `<div class="sec-hd"><h2>${t}</h2><span class="chip ${cls}">${arr.length}</span></div>` + (arr.length ? `<div class="list">${arr.map(row).join('')}</div>` : '<div class="empty">مفيش</div>');
  return topbar('المشاكل و«راجع»', 'كل الشقة', '#/') + `<main>${sec('غلط', bad, 'bad')}${sec('ناقص', miss, 'miss')}${sec('⚑ راجع – لسه ما اتشيكش', fo, 'flag')}${sec('⚑ راجع – متعلّم تمام', fd, 'ok')}</main>`;
}
function legend() {
  const L = D.legend;
  let h = topbar('مفتاح الرسم', 'نفس مفتاح الـ PDF', '#/') + '<main class="legend"><div class="card"><ul style="list-style:none;padding:0">';
  ['switch', 'power', 'net', 'light', 'other'].forEach(k => { h += `<li><span class="sw" style="background:${D.col[k][1]};border-color:${D.col[k][0]}"></span>${esc(D.cat_ar[k])}</li>`; });
  [['cold', 6], ['hot', 7], ['mix', 8], ['drain', 9], ['other', 10]].forEach(([k, i]) => { h += `<li><span class="ci" style="background:${D.pcol[k]}"></span>${esc(L[i])}</li>`; });
  h += `<li><span class="sw" style="background:${D.pcol.drain};border-color:#000;width:16px;height:16px;border-width:1px"></span>${esc(L[11])}</li>`;
  h += `<li><b style="color:${D.flag}">⚑</b> ${esc(L[12])}</li></ul></div>`;
  h += `<div class="card"><b>حالة الاستلام (في الرسم والكروت)</b><ul style="list-style:none;padding:0">
    <li><span class="st ok">✓ تمام</span> العلبة مكانها وارتفاعها زي المطلوب</li><li><span class="st bad">✗ غلط</span> موجودة بس المكان أو الارتفاع أو النوع غلط (اكتب السبب أو المقاس الفعلي في الملاحظة)</li>
    <li><span class="st miss">! ناقص</span> مش موجودة / ما اتعملتش</li></ul>
    <div class="muted">في الرسم: حلقة بلون الحالة حوالين رقم البند والعلبة. الرقم في مستطيل = علبة كهربا؛ في كبسولة = نقطة سباكة.</div></div>`;
  h += `<div class="card"><b>علامات السباكة</b><ul><li>«ارتفاع قياسي – يتأكد في الموقع»: الارتفاع مش من أي مصدر، قياسي.</li><li>«المكان قياسي – يتأكد في الموقع»: المكان تقريبي.</li><li>«في الأرضية – N سم من الحيطة»: نقطة في الأرضية (مربع على خط الأرضية، من غير ارتفاع).</li></ul></div>`;
  h += `<div class="card"><ul>${L.slice(13).map(t => `<li>${esc(t)}</li>`).join('')}</ul></div>`;
  h += `<div class="card muted">الرسم في الأبلكيشن: المراكز بالمقياس، والعلب مرسومة أكبر شوية من مقاسها علشان تبان على الموبايل. الأرقام تحت خط الأرضية = مسافة كل عمود علب من علامة 0. الأرقام جنب العلب = الارتفاع لمركز العلبة.</div></main>`;
  return h;
}
function syncInfo(short) {
  const n = Object.keys(S.items).filter(k => S.items[k].status || S.items[k].note).length, p = Object.keys(S.pending).length;
  const t = SY.lastOk ? new Date(SY.lastOk).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
  if (short) return `${n} متسجّل • ${p ? `${p} مستني الرفع` : 'كله على السحابة'}${t ? ` • ${t}` : ''}`;
  return `${n} بند متسجّل • ${p ? `${p} لسه ما اترفعوش للسحابة` : 'كله مترفع على السحابة'}${t ? ` • آخر مزامنة ${t}` : ''}`;
}
function exportScreen() {
  return topbar('تصدير / استيراد', 'محفوظ في السحابة + نسخة على الموبايل', '#/') + `<main>
    <div class="card"><div class="muted" id="syncInfo">${syncInfo()}</div><button class="btn" id="syncNow">⟳ مزامنة دلوقتي</button>
    <div class="muted">أي موبايل أو كمبيوتر يفتح اللينك ده بيشوف نفس التسجيلات.</div></div>
    <h2>ملخص للواتساب</h2>
    <button class="btn pri" id="copySum">📋 نسخ الملخص</button>
    <button class="btn" id="shareSum">↗︎ مشاركة الملخص</button>
    <pre class="sum" id="sum">${esc(summary())}</pre>
    <h2>ملف الشغل (JSON)</h2>
    <button class="btn" id="shareJson">↗︎ مشاركة / حفظ الملف</button>
    <button class="btn" id="dlJson">⬇︎ تحميل الملف</button>
    <button class="btn" id="impJson">⬆︎ استيراد ملف</button>
    <h2>مسح</h2>
    <button class="btn dng" id="reset">🗑 مسح كل التسجيلات</button></main>`;
}
function notFound() { return topbar('مش موجود', '', '#/') + '<main><div class="empty">الصفحة دي مش موجودة. <a href="#/">الرئيسية</a></div></main>'; }

// ---------------------------------------------------------------- summary text (WhatsApp)
function summary() {
  const all = stats(D.items);
  const d = new Date(), ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const L = [`*استلام تأسيس الكهربا والسباكة – المطلوب (${D.version})*`, `التاريخ: ${ds}`,
    `المتشيك: ${all.done} من ${all.n} • تمام ${all.ok} • غلط ${all.bad} • ناقص ${all.miss}`,
    'المسافة من علامة 0 لمركز العلبة • الارتفاع من منسوب التشطيب النهائي لمركز العلبة • بالسنتيمتر', ''];
  const line = it => {
    const w = WALL[it.wall], nt = noteOf(it.no);
    const out = [`- ${ROOM[it.room].name} / ${w.name} / رقم ${it.no} / ${it.type}`, `  المطلوب: المسافة ${it.u_cm} • الارتفاع ${hTxt(it)}`];
    if (nt) out.push(`  ملاحظة: ${nt.replace(/\s*\n\s*/g, ' – ')}`);
    return out.join('\n');
  };
  ['bad', 'miss'].forEach(k => {
    const arr = D.items.filter(i => stOf(i.no) === k);
    L.push(`*${ST[k].ar} (${arr.length})*`); arr.forEach(i => L.push(line(i))); if (!arr.length) L.push('- مفيش'); L.push('');
  });
  const fo = D.items.filter(i => i.flags.length && !stOf(i.no));
  L.push(`*⚑ راجع – لسه ما اتشيكش (${fo.length})*`);
  fo.forEach(it => { L.push(line(it)); it.flags.forEach(t => L.push(`  راجع – ${t}`)); });
  if (!fo.length) L.push('- مفيش');
  const nn = D.items.filter(i => noteOf(i.no) && stOf(i.no) !== 'bad' && stOf(i.no) !== 'miss' && !(i.flags.length && !stOf(i.no)));
  if (nn.length) { L.push('', `*ملاحظات على بنود تانية (${nn.length})*`); nn.forEach(it => L.push(line(it))); }
  return L.join('\n');
}

// ---------------------------------------------------------------- one item: the whole wall, this box ringed, dims from 0 and from the floor
const FONT = '-apple-system,"SF Arabic","Geeza Pro","Noto Sans Arabic",Tahoma,sans-serif';
const DIMU = '#1565c0', DIMH = '#6a1b9a', REF0 = '#d50000';
let mctx = null;
function met(parts) {   // parts [[text, px, weight, colour]] -> width + font box (what the SVG text box will be)
  if (!mctx) mctx = document.createElement('canvas').getContext('2d');
  let w = 0, a = 0, d = 0;
  parts.forEach(([t, fs, wt]) => {
    mctx.font = `${wt} ${fs}px ${FONT}`;
    const m = mctx.measureText(t);   // ink extents (Arabic font boxes are far taller than the glyphs)
    w += m.width; a = Math.max(a, m.actualBoundingBoxAscent || fs * 0.75); d = Math.max(d, m.actualBoundingBoxDescent || fs * 0.25);
  });
  return { w: Math.ceil(w) + 4, a: a + 2.5, d: d + 2.5 };   // + the white halo
}
function itemGeom(it) {
  const w = WALL[it.wall];
  if (it.kind === 'elec') { const b = w.boxes.find(x => x.nos.includes(it.no)); return { u: b.u * 100, h: b.h * 100, b }; }
  return { u: it.u * 100, h: it.h == null ? null : it.h * 100, b: null };
}
function dimLine(x1, y1, x2, y2, col, dash) {
  const f = v => v.toFixed(1), A = Math.atan2(y2 - y1, x2 - x1), hd = 8, sp = 0.4;
  const head = (x, y, a) => `M${f(x)},${f(y)}L${f(x - hd * Math.cos(a - sp))},${f(y - hd * Math.sin(a - sp))}L${f(x - hd * Math.cos(a + sp))},${f(y - hd * Math.sin(a + sp))}Z`;
  return `<g data-k="l"><line x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}" stroke="${col}" stroke-width="2.2"${dash ? ' stroke-dasharray="6 4"' : ''}/><path d="${head(x2, y2, A)}${head(x1, y1, A + Math.PI)}" fill="${col}"/></g>`;
}
function itemSVG(no, Wpx, tagPick) {   // tagPick: undefined = labels first; k = the tag first, at its k-th clear spot
  const tagFirst = tagPick != null;
  const it = ITEM[no], w = WALL[it.wall], G = itemGeom(it), floor = G.h == null;
  const CEIL = w.ceil_cm, L = w.L * 100;
  const Lx = Math.max(L, ...w.boxes.map(b => b.u * 100), ...w.items.map(n => ITEM[n].u * 100));
  const padT = 44, padB = floor ? 70 : 50, HMAX = 170;   // compact: the note box must fit on the first screen
  let padL = 36, padR = 46;
  const s = Math.min((Wpx - padL - padR) / Lx, HMAX / CEIL);
  const ex = (Wpx - padL - padR - Lx * s) / 2; padL += ex; padR += ex;
  const X = u => padL + u * s, Y = h => padT + (CEIL - h) * s, fy = Y(0);
  const Wd = Math.floor(Wpx), Hd = Math.ceil(fy + padB);
  const f1 = v => v.toFixed(1);
  const obst = [], soft = [], miss = [];   // soft: ghost boxes / openings – avoided when possible, never required
  let bg = '', fg = '', tx = '', fallbacks = 0, noTag = false;
  const over = (r, list, gap) => list.some(p => r[0] < p[2] + gap && r[2] + gap > p[0] && r[1] < p[3] + gap && r[3] + gap > p[1]);
  let ring0 = null;   // [cx, cy, R] of the highlight ring: a circle, so boxes may sit in its corners
  const inRing = (r, gap) => ring0 && Math.hypot(Math.max(r[0] - ring0[0], 0, ring0[0] - r[2]), Math.max(r[1] - ring0[1], 0, ring0[1] - r[3])) < ring0[2] + gap;
  const hit = (r, sf) => r[0] < 1 || r[1] < 1 || r[2] > Wd - 1 || r[3] > Hd - 1 || over(r, obst, 2) || inRing(r, 2) || (sf && over(r, soft, 1));
  const text = (parts, cx, y, extra) => `<text data-k="t" x="${f1(cx)}" y="${f1(y)}" text-anchor="middle" direction="rtl" paint-order="stroke" stroke="#fff" stroke-width="4" stroke-linejoin="round"${extra || ''}>` +
    parts.map(([t, fs, wt, col]) => `<tspan font-size="${fs}" font-weight="${wt}" fill="${col}">${esc(t)}</tspan>`).join('') + '</text>';
  // labels are placed by the centre of their box; the text baseline sits at centre + (a - d) / 2
  function spot(bw_, bh_, cands, extra, hardOnly) {
    // the first clear centre; one clear of ghosts / wall edges too is preferred if it is at most 30 px further away
    let fb = null, fbd = 0;
    const c0 = cands[0];
    for (const c of cands) {
      const r = [c[0] - bw_ / 2, c[1] - bh_ / 2, c[0] + bw_ / 2, c[1] + bh_ / 2];
      if (c[3] === 'far' && fb) break;   // a spot next to its line wins over one clear of ghosts
      if (hit(r, false) || (extra && !extra(c))) continue;
      if (hardOnly) return c;
      const d = Math.hypot(c[0] - c0[0], c[1] - c0[1]);
      if (fb && d > fbd + 30) break;
      if (!fb) { fb = c; fbd = d; }
      if (!over(r, soft, 1)) return c;
    }
    return fb;
  }
  const near = (px, py) => {   // a dense fan of centres around the preferred one, nearest first
    const out = [];
    for (let dy = -96; dy <= 96; dy += 6) for (let dx = -160; dx <= 160; dx += 8) out.push([px + dx, py + dy, dx * dx + 2 * dy * dy]);
    return out.sort((a, b) => a[2] - b[2]);
  };
  function place(parts, cands, need, attr) {   // `need`: a label that must be shown next to its line (a miss is counted, the test wants 0)
    const m = met(parts), hh = m.a + m.d, cs = cands(m, hh);
    let c = spot(m.w, hh, cs);
    if (!c) { if (!need || !cs.length) return ''; fallbacks++; miss.push(need); c = cs[0]; }
    else if (need && c[3] === 'far') { fallbacks++; miss.push(need + ' away from its line'); }
    obst.push([c[0] - m.w / 2, c[1] - hh / 2, c[0] + m.w / 2, c[1] + hh / 2]);
    return text(parts, c[0], c[1] + (m.a - m.d) / 2, attr);
  }
  // wall, floor, openings, columns (faint), the other boxes as ghosts (no labels)
  bg += `<rect x="${f1(X(0))}" y="${f1(Y(CEIL))}" width="${f1(L * s)}" height="${f1(CEIL * s)}" fill="#fbfbf8" stroke="#455a64" stroke-width="1.4"${w.virtual ? ' stroke-dasharray="6 5"' : ''}/>`;
  w.openings.forEach(op => {
    const x0 = X(op.u0 * 100), x1 = X(op.u1 * 100), yt = Y(op.head * 100), yb = Y(op.sill * 100);
    bg += `<rect x="${f1(x0)}" y="${f1(yt)}" width="${f1(x1 - x0)}" height="${f1(yb - yt)}" fill="${op.kind === 'door' ? '#f4f0ed' : '#eef5fb'}" stroke="#c5cdd2"/>`;
    soft.push([x0 - 1, yt - 1, x0 + 1, yb + 1], [x1 - 1, yt - 1, x1 + 1, yb + 1], [x0, yt - 1, x1, yt + 1]);
    if (op.kind !== 'door') bg += `<path d="M${f1(x0)},${f1(yb)}L${f1(x1)},${f1(yt)}M${f1(x0)},${f1(yt)}L${f1(x1)},${f1(yb)}" stroke="#dde3e7" stroke-width="0.7"/>`;
  });
  w.features.forEach(ft => {
    if (ft.kind === 'column') bg += `<rect x="${f1(X(ft.u0 * 100))}" y="${f1(Y(CEIL))}" width="${f1((ft.u1 - ft.u0) * 100 * s)}" height="${f1(CEIL * s)}" fill="#eceff1" stroke="#cfd8dc"/>`;
    else if (ft.kind === 'step') bg += `<line x1="${f1(X(ft.u0 * 100))}" y1="${f1(Y(CEIL))}" x2="${f1(X(ft.u0 * 100))}" y2="${f1(fy)}" stroke="#b0bec5" stroke-dasharray="4 3"/>`;
  });
  bg += `<line x1="${f1(X(0) - 8)}" y1="${f1(fy)}" x2="${f1(X(Lx) + 8)}" y2="${f1(fy)}" stroke="#263238" stroke-width="2.4"/>`;
  for (let x = X(0) - 8; x + 6 < X(Lx) + 8; x += 8) bg += `<line x1="${f1(x)}" y1="${f1(fy)}" x2="${f1(x + 6)}" y2="${f1(fy + 6)}" stroke="#263238" stroke-width="0.5"/>`;
  w.boxes.forEach(b => {
    if (b.nos.includes(no)) return;
    const bw = Math.max(b.w * 100 * s, 6), bh = Math.max(b.bh * 100 * s, 6);
    soft.push([X(b.u * 100) - bw / 2, Y(b.h * 100) - bh / 2, X(b.u * 100) + bw / 2, Y(b.h * 100) + bh / 2]);
    bg += `<rect x="${f1(X(b.u * 100) - bw / 2)}" y="${f1(Y(b.h * 100) - bh / 2)}" width="${f1(bw)}" height="${f1(bh)}" fill="none" stroke="#b0bec5"/>`;
  });
  w.items.forEach(n => {
    const q = ITEM[n];
    if (q.kind !== 'plumb' || n === no) return;
    soft.push([X(q.u * 100) - 4, (q.h == null ? fy : Y(q.h * 100)) - 4, X(q.u * 100) + 4, (q.h == null ? fy : Y(q.h * 100)) + 4]);
    if (q.h == null) bg += `<rect x="${f1(X(q.u * 100) - 3.5)}" y="${f1(fy - 3.5)}" width="7" height="7" fill="none" stroke="#b0bec5"/>`;
    else bg += `<circle cx="${f1(X(q.u * 100))}" cy="${f1(Y(q.h * 100))}" r="3.5" fill="none" stroke="#b0bec5"/>`;
  });
  // this item: halo + box + ring (ring in the status colour once marked)
  const cx = X(G.u), cy = floor ? fy : Y(G.h);
  let bw = 12, bh = 12;
  if (G.b) { bw = Math.max(G.b.w * 100 * s, G.b.panel ? 20 : 12 + 4 * (G.b.modules - 1)); bh = Math.max(G.b.bh * 100 * s, G.b.panel ? 14 : 12); }
  const R = Math.max(16, Math.hypot(bw, bh) / 2 + 6), st = stOf(no);
  fg += `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(R)}" fill="#ffe082" fill-opacity="0.8"/>`;
  if (G.b) {
    fg += `<rect x="${f1(cx - bw / 2)}" y="${f1(cy - bh / 2)}" width="${f1(bw)}" height="${f1(bh)}" fill="${D.col[G.b.cat][1]}" stroke="${D.col[G.b.cat][0]}" stroke-width="2"/>`;
    if (G.b.modules > 1 && !G.b.panel) for (let k = 1; k < G.b.modules; k++) { const xx = cx - bw / 2 + bw * k / G.b.modules; fg += `<line x1="${f1(xx)}" y1="${f1(cy - bh / 2)}" x2="${f1(xx)}" y2="${f1(cy + bh / 2)}" stroke="${D.col[G.b.cat][0]}"/>`; }
  } else if (floor) fg += `<rect x="${f1(cx - 6)}" y="${f1(cy - 6)}" width="12" height="12" fill="${D.pcol[it.pk]}" stroke="#000"/>`;
  else fg += `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="7" fill="${D.pcol[it.pk]}" stroke="#000"/>`;
  fg += `<circle data-k="r" cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(R)}" fill="none" stroke="${st ? ST[st].c : '#263238'}" stroke-width="2.8"/>`;
  ring0 = [cx, cy, R];
  obst.push([X(0) - 8, fy - 2, X(Lx) + 8, fy + 7]);   // the floor line + hatch: no label on it
  soft.push([X(0) - 1, Y(CEIL), X(0) + 1, fy], [X(L) - 1, Y(CEIL), X(L) + 1, fy], [X(0), Y(CEIL) - 1, X(L), Y(CEIL) + 1]);
  // wall length (top) and ceiling height (right side)
  const ly = 27, lt = [[`طول الحيطة ${w.L_cm} سم`, 12.5, 700, '#37474f']], lm = met(lt);
  fg += `<g data-k="l"><line x1="${f1(X(0))}" y1="${ly}" x2="${f1(X(L))}" y2="${ly}" stroke="#546e7a" stroke-width="1.2"/><path d="M${f1(X(0))},${ly - 5}V${ly + 5}M${f1(X(L))},${ly - 5}V${ly + 5}" stroke="#546e7a" stroke-width="1.2"/></g>`;
  obst.push([X(0), ly - 5, X(L), ly + 5]);
  const lyT = ly - 7 - lm.d;
  obst.push([X(L / 2) - lm.w / 2, lyT - lm.a, X(L / 2) + lm.w / 2, lyT + lm.d]);
  tx += text(lt, X(L / 2), lyT);
  const lx = X(Lx) + 14, ct = [[`السقف ${CEIL}`, 12, 700, '#37474f']], cm_ = met(ct);
  fg += `<g data-k="l"><line x1="${f1(lx)}" y1="${f1(Y(CEIL))}" x2="${f1(lx)}" y2="${f1(fy)}" stroke="#546e7a" stroke-width="1.2"/><path d="M${f1(lx - 5)},${f1(Y(CEIL))}H${f1(lx + 5)}M${f1(lx - 5)},${f1(fy)}H${f1(lx + 5)}" stroke="#546e7a" stroke-width="1.2"/></g>`;
  obst.push([lx - 5, Y(CEIL), lx + 5, fy]);
  const ctx_ = lx + 8 + cm_.a, cty = (Y(CEIL) + fy) / 2;
  obst.push([ctx_ - cm_.a, cty - cm_.w / 2, ctx_ + cm_.d, cty + cm_.w / 2]);
  tx += text(ct, 0, 0, ` transform="translate(${f1(ctx_)},${f1(cty)}) rotate(-90)"`);
  // 0: the reference corner, red, at the left end (= the wall's measuring corner)
  const zt = [['0', 26, 900, REF0]], zm = met(zt), zy = fy + 9 + zm.a;
  fg += `<line data-k="l" x1="${f1(X(0))}" y1="${f1(fy + 2)}" x2="${f1(X(0))}" y2="${f1(fy + (floor ? 40 : 34))}" stroke="${REF0}" stroke-width="2.4"/>`;
  obst.push([X(0) - 2, fy + 2, X(0) + 2, fy + (floor ? 40 : 34)]);
  obst.push([X(0) - 5 - zm.w, zy - zm.a, X(0) - 5, zy + zm.d]);
  tx += text(zt, X(0) - 5 - zm.w / 2, zy);
  // distance from 0 (blue) and height from the floor (purple); each number sits right next to its own line
  const ut = [[String(it.u_cm), 23, 800, DIMU], [' سم', 13, 700, DIMU]].concat(it.pos_typical ? [[' تقريبي', 12, 700, DIMU]] : []);
  const ht = [[hTxt(it), 23, 800, DIMH], [' سم', 13, 700, DIMH]].concat(it.h_typical ? [[' قياسي', 12, 700, DIMH]] : []);
  let uy, ux0, ux1, uline = false;
  const tagDim = (g, k) => g.replace('<g data-k="l">', `<g data-k="l" data-dim="${k}">`);
  if (!floor) {
    uy = cy; ux0 = X(0); ux1 = cx - R - 2;
    if (ux1 - ux0 < 22) ux1 = cx - bw / 2 - 1;   // close to the corner: the arrow goes through the ring to the box
    if (ux1 - ux0 >= 10) {
      uline = true;
      fg += tagDim(dimLine(ux0 + 1, uy, ux1, uy, DIMU, it.pos_typical), 'u');
      fg += `<line data-k="l" x1="${f1(X(0))}" y1="${f1(uy - 7)}" x2="${f1(X(0))}" y2="${f1(uy + 7)}" stroke="${REF0}" stroke-width="2.4"/>`;
      obst.push([ux0, uy - 4.5, ux1, uy + 4.5], [X(0) - 2, uy - 7, X(0) + 2, uy + 7]);
    }
  } else {
    uy = fy + 26; ux0 = X(0); ux1 = cx;
    fg += `<line x1="${f1(cx)}" y1="${f1(fy + 8)}" x2="${f1(cx)}" y2="${f1(uy + 6)}" stroke="${DIMU}" stroke-width="1"/>`;
    if (ux1 - ux0 >= 14) { uline = true; fg += tagDim(dimLine(ux0 + 1, uy, ux1, uy, DIMU, it.pos_typical), 'u'); obst.push([ux0, uy - 4.5, ux1 + 1, uy + 4.5]); }
    obst.push([cx - 1, fy + 8, cx + 1, uy + 6]);
  }
  let vy0 = cy + R + 2;
  if (fy - 1 - vy0 < 22) vy0 = cy + bh / 2 + 1;   // close to the floor: the arrow goes through the ring to the box
  const vline = !floor && fy - 1 - vy0 >= 10;
  if (vline) { fg += tagDim(dimLine(cx, fy - 1, cx, vy0, DIMH, it.h_typical), 'h'); obst.push([cx - 4.5, vy0, cx + 4.5, fy]); }
  if (!uline) ut.unshift(['المسافة ', 13, 700, DIMU]);   // too short to draw: say which number it is
  if (!vline && !floor) ht.unshift(['الارتفاع ', 13, 700, DIMH]);
  // centres along a span [lo, hi] for a box of length len, from the middle outwards (10 px overhang allowed)
  // centres for a box of length len next to a line spanning [lo, hi], from the middle outwards; the box keeps at least
  // 16 px (or half the line) over the line, so it always reads as that line's number
  const along = (lo, hi, len, mid) => {
    const ov = Math.min(16, (hi - lo) / 2), a = Math.min(mid, lo - len / 2 + ov), b = Math.max(mid, hi + len / 2 - ov), out = [mid];
    for (let k = 3; mid - k >= a || mid + k <= b; k += 3) { if (mid - k >= a) out.push(mid - k); if (mid + k <= b) out.push(mid + k); }
    return out;
  };
  const ringSpots = (m, hh) => {   // touching the ring (labels of dims too short to draw)
    const out = [];
    const dys = [0, -6, 6, -12, 12, -18, 18].filter(d => Math.abs(d) <= R + hh / 2 - 8);
    const dxs = [0, -12, 12, -24, 24, -36, 36, -48, 48, -60, 60].filter(d => Math.abs(d) <= R + m.w / 2 - 12);
    [4, 9, 14].forEach(g => dys.forEach(dy => {
      out.push([cx + R + g + m.w / 2, cy + dy], [cx - R - g - m.w / 2, cy + dy]);
    }));
    [4, 9, 14].forEach(g => dxs.forEach(dx => { out.push([cx + dx, cy - R - g - hh / 2], [cx + dx, cy + R + g + hh / 2]); }));
    return out;
  };
  const far = (list) => list.map(c => [c[0], c[1], 0, 'far']);
  const placeTag = () => {
  // the number tag, touching the ring (or a little away with a leader that crosses nothing)
  const nt = [[String(no), 16, 800, '#fff']], nm = met(nt), tw = nm.w + 12, th = Math.max(24, nm.a + nm.d + 4);
  const angs = [-45, -135, -90, 0, 180, 45, 135, 90, -30, -60, -120, -150, 30, 60, 120, 150, -15, -75, -105, -165, 15, 75, 105, 165];
  const tc = [];
  [3, 12, 22, 34, 48, 64, 82].forEach(gp => angs.forEach(a => {
    const c = Math.cos(a * Math.PI / 180), sn = Math.sin(a * Math.PI / 180), ext = Math.abs(c) * tw / 2 + Math.abs(sn) * th / 2;
    tc.push([cx + c * (R + gp + ext), cy + sn * (R + gp + ext), c, sn, gp]);
  }));
  const leaderOk = t => {
    if (t[4] <= 3) return true;
    const x0 = cx + t[2] * (R + 2), y0 = cy + t[3] * (R + 2), n = Math.ceil(Math.hypot(t[0] - x0, t[1] - y0) / 2);
    for (let k = 0; k < n; k++) {
      const x = x0 + (t[0] - x0) * k / n, y = y0 + (t[1] - y0) * k / n;
      if (Math.abs(x - t[0]) <= tw / 2 && Math.abs(y - t[1]) <= th / 2) break;
      if (obst.some(p => x > p[0] && x < p[2] && y > p[1] && y < p[3])) return false;
    }
    return true;
  };
  let tag = null;
  if (tagFirst) { let k = tagPick; tag = tc.find(c => !hit([c[0] - tw / 2, c[1] - th / 2, c[0] + tw / 2, c[1] + th / 2], false) && leaderOk(c) && k-- === 0) || null; if (!tag) noTag = true; }
  else tag = spot(tw, th, tc, leaderOk, true);
  if (!tag) { fallbacks++; miss.push('tag'); tag = tc[0]; }
  obst.push([tag[0] - tw / 2, tag[1] - th / 2, tag[0] + tw / 2, tag[1] + th / 2]);
  if (tag[4] > 3) fg += `<line data-k="ld" x1="${f1(cx + tag[2] * R)}" y1="${f1(cy + tag[3] * R)}" x2="${f1(tag[0])}" y2="${f1(tag[1])}" stroke="#263238" stroke-width="1.4"/>`;
  tx += `<g data-k="t"><rect x="${f1(tag[0] - tw / 2)}" y="${f1(tag[1] - th / 2)}" width="${f1(tw)}" height="${f1(th)}" rx="${it.kind === 'plumb' ? f1(th / 2) : 4}" fill="${catCol(it)}" stroke="#263238" stroke-width="1"/>` +
    `<text x="${f1(tag[0])}" y="${f1(tag[1] + (nm.a - nm.d) / 2)}" text-anchor="middle" font-size="16" font-weight="800" fill="#fff">${no}</text></g>`;
  };
  if (tagFirst) placeTag();
  tx += place(ut, (m, hh) => {
    const out = [];
    if (uline) {
      const mid = (ux0 + ux1) / 2, xs = along(ux0, ux1, m.w, mid);
      [9, 13, 17, 21].forEach(g => (floor ? [1, -1] : [-1, 1]).forEach(sd => xs.forEach(x => out.push([x, uy + sd * (g + hh / 2)]))));
    } else out.push(...ringSpots(m, hh));
    return out.concat(far(near(out[0][0], out[0][1])));
  }, 'distance', ' data-d="u"');
  const foot = m => along(cx - 2, cx + 2, m.w, cx).map(x => [x, fy + 9 + (m.a + m.d) / 2]);   // under the floor, at the foot of the line
  if (!floor) {
    let hl = vline ? place(ht, (m, hh) => {   // beside the line
      const out = [], sx = cx + 9 + m.w < X(Lx) + 8 ? 1 : -1, ys = along(vy0, fy - 4, hh, (vy0 + fy) / 2);
      [7, 11, 15, 19].forEach(g => [sx, -sx].forEach(sd => ys.forEach(y => out.push([cx + sd * (g + m.w / 2), y]))));
      return out;
    }, false, ' data-d="h"') : '';
    if (!hl) {   // no room beside it: under its foot (named, so it is not read as a distance from 0) or touching the ring
      const hp = vline ? [['ارتفاع ', 13, 700, DIMH]].concat(ht) : ht;
      hl = place(hp, (m, hh) => { const out = vline ? foot(m) : ringSpots(m, hh).concat(foot(m)); return out.concat(far(near(out[0][0], out[0][1]))); }, 'height', ' data-d="h"');
    }
    tx += hl;
  }
  if (!tagFirst) placeTag();
  // optional, only where there is room: opening names, the floor-point offset
  w.openings.forEach(op => {
    const x0 = X(op.u0 * 100), x1 = X(op.u1 * 100), yt = Y(op.head * 100), yb = Y(op.sill * 100);
    tx += place([[OPN[op.kind], 11, 700, '#90a4ae']], (m, hh) => m.w + 6 > x1 - x0 ? [] : [[(x0 + x1) / 2, yt + 4 + hh / 2], [(x0 + x1) / 2, (yt + yb) / 2], [(x0 + x1) / 2, yb - 4 - hh / 2]], false);
  });
  if (floor) tx += place([[`في الأرضية – ${it.off_wall_cm} سم من الحيطة`, 12, 700, '#37474f']], (m, hh) => [[cx, cy - R - 6 - hh / 2], [cx + R + m.w / 2, cy - R - 4 - hh / 2], [cx - R - m.w / 2, cy - R - 4 - hh / 2], [X(L / 2), Y(CEIL / 2)]], false);
  if (w.virtual) tx += place([['مفيش حيطة (فتحة)', 12, 700, '#78909c']], () => [[X(L / 2), Y(CEIL * 0.75)], [X(L / 2), Y(CEIL * 0.25)], [X(L / 2), Y(CEIL * 0.5)]], false);
  const svg = `<svg class="idg" xmlns="http://www.w3.org/2000/svg" width="${Wd}" height="${Hd}" viewBox="0 0 ${Wd} ${Hd}" font-family='${FONT}' role="img" aria-label="${esc(`رقم ${no} على ${w.name}: المسافة من 0 ${it.u_cm} سم، الارتفاع ${hTxt(it)}`)}">${bg}${fg}${tx}</svg>`;
  if (fallbacks && !tagFirst) {   // crowded: put the tag first, trying its clear spots in turn until the numbers fit too
    let best = null;
    for (let k = 0; k < 80; k++) { const e = itemSVG(no, Wpx, k); if (e.noTag) break; if (!best || e.fallbacks < best.fallbacks) best = e; if (!e.fallbacks) break; }
    if (best && best.fallbacks < fallbacks) return best;
  }
  return { svg, W: Wd, H: Hd, fallbacks, miss, noTag };
}
function drawItem(no) {
  const box = $('#dg');
  if (!box) return;
  const e = itemSVG(no, Math.max(280, box.clientWidth || (window.innerWidth - 20)));
  box.innerHTML = e.svg;
}

// ---------------------------------------------------------------- screens: one item, wall finished
function stepTo(no, dir) {   // the hash after / before an item along the walk (a wall boundary goes through its «خلصت» card)
  const it = ITEM[no], w = WALL[it.wall], k = w.items.indexOf(no), wi = WALLSEQ.indexOf(w.key);
  if (dir > 0) return k < w.items.length - 1 ? '#/item/' + w.items[k + 1] : '#/done/' + w.key;
  if (k > 0) return '#/item/' + w.items[k - 1];
  return wi > 0 ? '#/done/' + WALLSEQ[wi - 1] : null;
}
function stepDone(wk, dir) {
  const wi = WALLSEQ.indexOf(wk);
  if (dir < 0) { const its = WALL[wk].items; return '#/item/' + its[its.length - 1]; }
  return wi < WALLSEQ.length - 1 ? '#/item/' + WALL[WALLSEQ[wi + 1]].items[0] : null;
}
function itemView(no) {
  const it = ITEM[no];
  if (!it) return notFound();
  const w = WALL[it.wall], r = ROOM[it.room], k = w.items.indexOf(no), st = stOf(no);
  let h = topbar(w.name, `${r.name} • ${k + 1} من ${w.items.length} في الحيطة`, '#/wall/' + w.key);
  h += `<main class="itemv"><div class="dg" id="dg"></div>`;
  h += `<div class="card icard${st ? ' s-' + st : ''}"><div class="row" style="align-items:flex-start"><span class="no${it.kind === 'plumb' ? ' pl' : ''}" style="background:${catCol(it)}">${no}</span><div class="grow">
    <div class="typ">${esc(it.type)}${st ? `<span class="st ${st}">${ST[st].ar}</span>` : ''}${it.flags.length ? '<span class="chip flag">⚑ راجع</span>' : ''}</div>
    <div class="kv2"><span class="du">المسافة من 0 <b>${it.u_cm}</b> سم</span><span class="dh">الارتفاع من الأرض <b>${hTxt(it)}</b>${it.h_cm == null ? '' : ' سم'}</span></div></div></div></div>`;
  h += `<div class="card ntc"><div class="ntrow"><label class="fld" for="nt">ملاحظة</label><button class="btn" id="stClear"${st ? '' : ' disabled'}>مسح الحالة</button></div>
    <textarea id="nt" maxlength="${NOTE_MAX}" placeholder="لو غلط أو ناقص اكتب السبب أو المقاس الفعلي...">${esc(rec(no).note || '')}</textarea></div>`;
  const det = itemDetails(it, true);
  if (det) h += `<div class="card idet">${det}</div>`;
  h += `<div class="refrow"><div class="kpm">${keyPlan({ room: r.key, wall: w.key, W: 100, H: 84, noN: true })}</div><div class="grow"><div class="ref">${esc(w.ref1)}</div><div class="ref2">${esc(w.ref2)}</div></div></div>`;
  if (w.note) h += `<div class="note">ملحوظة: ${esc(w.note)}</div>`;
  if (w.virtual) h += `<div class="note">${esc(w.virtual)}</div>`;
  h += `<div class="links"><a class="btn" href="#/wall/${w.key}">الحيطة كلها (الرسم والكروت)</a><a class="btn" href="#/room/${r.key}">الأوضة: ${esc(r.name)} – كل الحيطان</a></div></main>`;
  return h;
}
function doneView(wk) {
  const w = WALL[wk];
  if (!w || w.empty) return notFound();
  const r = ROOM[w.room], its = wallItems(wk), o = stats(its), wi = WALLSEQ.indexOf(wk), nk = WALLSEQ[wi + 1];
  const open = its.filter(i => !stOf(i.no)), prob = its.filter(i => stOf(i.no) === 'bad' || stOf(i.no) === 'miss');
  let h = topbar('خلصت الحيطة دي', `${r.name} • ${w.name}`, '#/wall/' + wk);
  h += `<main><div class="card donec"><div class="big">✓ خلصت الحيطة دي${nk ? ` – الحيطة الجاية: ${esc(WALL[nk].name)}` : ''}</div>
    <div style="font-weight:700;margin-top:6px">${esc(w.name)}</div><div class="muted">${esc(r.name)} • ${its.length} بند (رقم ${w.items[0]}–${w.items[w.items.length - 1]})</div>${chipsFor(o)}${progBar(o)}`;
  if (open.length) h += `<div class="warn">لسه من غير حالة: ${open.map(i => `<a class="chip" href="#/item/${i.no}">رقم ${i.no}</a>`).join(' ')}</div>`;
  if (prob.length) h += `<div class="muted" style="margin-top:6px">المشاكل هنا: ${prob.map(i => `<a class="chip ${stOf(i.no)}" href="#/item/${i.no}">رقم ${i.no} ${ST[stOf(i.no)].ar}</a>`).join(' ')}</div>`;
  h += '</div>';
  if (nk) {
    const nw = WALL[nk], nr = ROOM[nw.room];
    h += `<div class="card"><div class="muted" style="font-weight:700">الحيطة الجاية</div><div class="big" style="font-size:18px">${esc(nw.name)}</div>
      ${nw.room !== w.room ? `<div class="chip flag" style="margin:6px 0">أوضة جديدة: ${esc(nr.name)}</div>` : `<div class="muted">${esc(nr.name)}</div>`}
      <div class="row" style="align-items:flex-start;margin-top:6px"><div style="flex:0 0 40%">${keyPlan({ room: nr.key, wall: nk, W: 150, H: 120 })}</div>
      <div class="grow"><div class="ref">${esc(nw.ref1)}</div><div class="muted">${nw.items.length} بند – رقم ${nw.items[0]}${nw.items.length > 1 ? '–' + nw.items[nw.items.length - 1] : ''}</div></div></div></div>`;
  } else {
    const all = stats(D.items);
    h += `<div class="card"><div class="big">خلصت كل الحيطان</div><div class="muted">${all.done} / ${all.n} متشيك • تمام ${all.ok} • غلط ${all.bad} • ناقص ${all.miss}</div>${progBar(all)}
      <a class="btn pri" href="#/issues">⚠️ المشاكل</a><a class="btn" href="#/export">📤 تصدير الملخص</a></div>`;
  }
  h += `<a class="btn" href="#/wall/${wk}">ارجع للحيطة دي (الرسم والكروت)</a></main>`;
  return h;
}
function stepBar(r) {   // fixed at the bottom, one-handed: status buttons (item only) + previous / next
  const prev = r.name === 'item' ? stepTo(r.no, -1) : stepDone(r.key, -1), next = r.name === 'item' ? stepTo(r.no, 1) : stepDone(r.key, 1);
  let h = '';
  if (r.name === 'item') {
    const st = stOf(r.no);
    h += `<div class="stbtns">${['ok', 'bad', 'miss'].map(s => `<button class="${s}${st === s ? ' on' : ''}" data-st="${s}">${ST[s].ic} ${ST[s].ar}</button>`).join('')}</div>`;
  }
  const it = r.name === 'item' ? ITEM[r.no] : null, w = it ? WALL[it.wall] : WALL[r.key];
  // two lines: «3 / 9» (left to right, so the RTL page never shows «9/») and «رقم 3» small under it
  const ctr = it ? `<span class="pos" dir="ltr"><b>${w.items.indexOf(r.no) + 1}</b> / ${w.items.length}</span><small>رقم ${r.no}</small>` : `<b>✓</b><small>${esc(ROOM[w.room].name)}</small>`;
  h += `<div class="steprow"><button id="iPrev" data-step="${prev || ''}"${prev ? '' : ' disabled'}>→ اللي قبله</button><span class="ctr">${ctr}</span><button id="iNext" class="pri" data-step="${next || ''}"${next ? '' : ' disabled'}>اللي بعده ←</button></div>`;
  return h;
}
function markStatus() {
  const no = cur.no;
  if (cur.name !== 'item' || !no) return;
  const s = stOf(no);
  document.querySelectorAll('#wallnav [data-st]').forEach(b => b.classList.toggle('on', b.dataset.st === s));
  const c = $('#stClear'); if (c) c.disabled = !s;
  pill();
}
function setStatus(no, s) {
  setRec(no, { status: s });
  queueSync(true);
  refresh();
  if (s) toast(`رقم ${no}: ${ST[s].ar}`, 1400);
  if ((s === 'bad' || s === 'miss') && !noteOf(no) && $('#nt')) { $('#nt').focus(); noteInView(); }
}
function step(hash) {
  if (!hash) return;
  const t = $('#nt'); if (t && document.activeElement === t) t.blur();
  if (Object.keys(S.pending).length) flush();
  location.replace(hash);
}

// ---------------------------------------------------------------- fullscreen drawing (landscape friendly, zoom buttons + pinch)
let fz = 1, fwk = null;
function openFull(wk) {
  fwk = wk; fz = 1;
  const w = WALL[wk];
  $('#full').innerHTML = `<div class="fhd"><button id="fClose" aria-label="قفل">✕</button><div class="t">${esc(w.name)}<br><span style="color:var(--acc)">${esc(w.ref1)}</span></div>
    <button id="fOut" aria-label="تصغير">−</button><button id="fIn" aria-label="تكبير">+</button></div><div class="fbody" id="fbody"></div>`;
  $('#full').classList.add('open');
  drawFull();
  $('#fClose').onclick = () => history.back();
  $('#fIn').onclick = () => { zoomFull(fz * 1.5); };
  $('#fOut').onclick = () => { zoomFull(Math.max(1, fz / 1.5)); };
  pinch($('#fbody'));
}
function zoomFull(z, cx, cy) {
  const b = $('#fbody'), oldW = b.scrollWidth, oldH = b.scrollHeight;
  const ax = cx != null ? cx : b.clientWidth / 2, ay = cy != null ? cy : b.clientHeight / 2;
  const fx = (b.scrollLeft + ax) / oldW, fy = (b.scrollTop + ay) / oldH;
  fz = Math.min(6, Math.max(1, z));
  drawFull();
  b.scrollLeft = fx * b.scrollWidth - ax; b.scrollTop = fy * b.scrollHeight - ay;
}
function drawFull() {
  const b = $('#fbody');
  if (!b || !fwk) return;
  const e = elevSVG(fwk, { W: b.clientWidth, H: b.clientHeight, zoom: fz, filter: S.f, sel: cur.box });
  b.innerHTML = e.svg;
}
function closeFull() { $('#full').classList.remove('open'); $('#full').innerHTML = ''; fwk = null; }
function pinch(el) {
  let d0 = 0, z0 = 1, mid = null;
  const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  el.addEventListener('touchstart', e => { if (e.touches.length === 2) { d0 = dist(e.touches); z0 = fz; const r = el.getBoundingClientRect(); mid = [(e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left, (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top]; } }, { passive: true });
  el.addEventListener('touchmove', e => {
    if (e.touches.length === 2 && d0) { e.preventDefault(); const k = dist(e.touches) / d0; const svg = el.querySelector('svg'); if (svg) { svg.style.transformOrigin = `${el.scrollLeft + mid[0]}px ${el.scrollTop + mid[1]}px`; svg.style.transform = `scale(${Math.min(6 / z0, Math.max(1 / z0, k))})`; } }
  }, { passive: false });
  el.addEventListener('touchend', e => {
    if (d0 && e.touches.length < 2) { const svg = el.querySelector('svg'); const m = svg && svg.style.transform.match(/scale\(([\d.]+)\)/); const k = m ? +m[1] : 1; d0 = 0; if (svg) svg.style.transform = ''; zoomFull(z0 * k, mid[0], mid[1]); }
  });
}

// ---------------------------------------------------------------- routing
function parse(hash) {
  const p = (hash || '#/').replace(/^#\/?/, '').split('/');
  if (!p[0]) return { name: 'home' };
  if (p[0] === 'room') return { name: 'room', key: decodeURIComponent(p[1] || '') };
  if (p[0] === 'wall') return { name: 'wall', key: decodeURIComponent(p[1] || ''), full: p[2] === 'full' };
  if (p[0] === 'item' || p[0] === 'box') { const it = ITEM[+p[1]]; return it ? { name: 'item', no: it.no, key: it.wall, old: p[0] === 'box' } : { name: '404' }; }
  if (p[0] === 'done') { const w = WALL[decodeURIComponent(p[1] || '')]; return w && !w.empty ? { name: 'done', key: w.key } : { name: '404' }; }
  if (['issues', 'legend', 'export'].includes(p[0])) return { name: p[0] };
  return { name: '404' };
}
let lastKey = '';
function render(keepScroll) {
  const r = parse(location.hash);
  if (r.old) { location.replace('#/item/' + r.no); return; }   // v2 links (#/box/<no>) open the item screen
  const key = r.name + ':' + (r.key || '') + ':' + (r.no || '');
  const same = keepScroll || key === lastKey;
  const y = window.scrollY, ex = $('#elevscroll') ? $('#elevscroll').scrollLeft : 0;
  cur = r;
  let html;
  if (r.name === 'home') html = home();
  else if (r.name === 'room') html = room(r.key);
  else if (r.name === 'wall') html = wall(r.key);
  else if (r.name === 'item') html = itemView(r.no);
  else if (r.name === 'done') html = doneView(r.key);
  else if (r.name === 'issues') html = issues();
  else if (r.name === 'legend') html = legend();
  else if (r.name === 'export') html = exportScreen();
  else html = notFound();
  $('#app').innerHTML = html;
  const focus = r.name === 'item' || r.name === 'done';   // stepping screens: no tab bar, the step bar instead
  document.body.classList.toggle('focusv', focus);
  navBar(r.name === 'wall' || r.name === 'room' || focus ? 'home' : r.name);
  const wn = $('#wallnav');
  wn.className = 'wallnav' + (focus ? ' step' : '');
  if (r.name === 'wall' && WALL[r.key] && !WALL[r.key].empty) {
    const k = WALLSEQ.indexOf(r.key);
    wn.hidden = false;
    wn.innerHTML = `<button id="wPrev" ${k <= 0 ? 'disabled' : ''}>→ الحيطة اللي قبلها</button><button class="mid" data-go="#/item/${WALL[r.key].items[0]}">ابدأ ▶</button><button id="wNext" ${k >= WALLSEQ.length - 1 ? 'disabled' : ''}>الحيطة اللي بعدها ←</button>`;
    $('#wPrev').onclick = () => { if (k > 0) location.replace('#/wall/' + WALLSEQ[k - 1]); };
    $('#wNext').onclick = () => { if (k < WALLSEQ.length - 1) location.replace('#/wall/' + WALLSEQ[k + 1]); };
    drawInlineElev(r.key);
  } else if (focus && (r.name === 'done' || ITEM[r.no])) {
    wn.hidden = false;
    wn.innerHTML = stepBar(r);
  } else { wn.hidden = true; wn.innerHTML = ''; }
  if (r.name === 'item') { drawItem(r.no); bindItem(r.no); }
  fixPad();
  if (same) { window.scrollTo(0, y); if ($('#elevscroll')) $('#elevscroll').scrollLeft = ex; } else window.scrollTo(0, 0);
  lastKey = key;
  if (r.name === 'export') bindExport();
  showToast();
  if (r.full && WALL[r.key]) { if (!fwk) openFull(r.key); } else if (fwk) closeFull();
}
// the note box stays between the sticky header and the keyboard (iOS / Android shrink the visual viewport)
function noteInView() {
  const t = $('#nt');
  if (!t || document.activeElement !== t) return;
  const vv = window.visualViewport, top = vv ? vv.offsetTop : 0, hgt = vv ? vv.height : window.innerHeight;
  const hd = $('header.top'), hb = hd ? hd.getBoundingClientRect().bottom : 0;
  const r = t.getBoundingClientRect(), lo = Math.max(top, hb) + 34, hi = top + hgt - 10;   // 34: the «ملاحظة» label stays in sight too
  if (r.bottom > hi) window.scrollBy(0, Math.min(r.bottom - hi, r.top - lo));
  else if (r.top < lo) window.scrollBy(0, r.top - lo);
}
if (window.visualViewport) visualViewport.addEventListener('resize', () => setTimeout(noteInView, 60));
function bindItem(no) {
  const t = $('#nt');
  t.addEventListener('input', () => { setRec(no, { note: t.value }); queueSync(false); });
  t.addEventListener('focus', () => { document.body.classList.add('typing'); fixPad(); setTimeout(noteInView, 350); });
  t.addEventListener('blur', () => {
    document.body.classList.remove('typing'); fixPad();
    if (S.items[no] && S.items[no].note !== S.items[no].note.trim()) { S.items[no].note = S.items[no].note.trim(); save(); }
    if (Object.keys(S.pending).length) flush();
  });
  $('#stClear').onclick = () => setStatus(no, null);
}
function refresh() { render(true); if (fwk) drawFull(); }
// bottom padding / scroll padding = real height of the fixed bars (tab bar + wall nav / step bar), so nothing stays under them
function fixPad() {
  const nb = $('#nav').offsetHeight, wn = $('#wallnav'), wh = wn.hidden ? 0 : wn.offsetHeight;
  const st = document.documentElement.style;
  st.setProperty('--navb', nb + 'px');
  st.setProperty('--fixb', (nb + wh) + 'px');
}
window.addEventListener('hashchange', e => { prevHash = new URL(e.oldURL).hash; render(); });
window.addEventListener('resize', () => { clearTimeout(refresh.h); refresh.h = setTimeout(() => { fixPad(); noteInView(); if (cur.name === 'wall') drawInlineElev(cur.key); if (cur.name === 'item') drawItem(cur.no); if (fwk) drawFull(); }, 150); });

// clicks (delegated)
document.addEventListener('click', e => {
  const t = e.target.closest('[data-box],[data-no],[data-go],[data-filter],[data-full],[data-room],[data-st],[data-step],[data-sync]');
  if (!t || t.disabled) return;
  if (t.dataset.box) location.hash = '#/item/' + t.dataset.box;
  else if (t.dataset.no) { if (fwk) { history.replaceState(null, '', '#/item/' + t.dataset.no); closeFull(); render(); } else location.hash = '#/item/' + t.dataset.no; }
  else if (t.dataset.st) { if (cur.name === 'item') setStatus(cur.no, t.dataset.st); }
  else if (t.dataset.step !== undefined) step(t.dataset.step);
  else if (t.dataset.sync) { toast(syncInfo(true), 3000); pull(); }
  else if (t.dataset.go) location.hash = t.dataset.go;
  else if (t.dataset.filter) { S.f = t.dataset.filter; save(); render(true); }
  else if (t.dataset.full) location.hash = '#/wall/' + t.dataset.full + '/full';
  else if (t.dataset.room) location.hash = '#/room/' + t.dataset.room;
});

// ---------------------------------------------------------------- export / import / reset
function exportObj() {
  const items = {};
  Object.keys(S.items).forEach(n => { const r = S.items[n]; if (r.status || r.note) items[n] = { status: r.status, note: r.note, updated: r.updated }; });
  return { app: 'handover', v: 2, data: D.version, exported: new Date().toISOString(), items };
}
function fileName() { const d = new Date(); return `handover-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}.json`; }
function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); }
function replaceAll(items) {   // import / reset: every box becomes what `items` says (absent = cleared), newest so it wins everywhere
  const nos = new Set(Object.keys(S.items).concat(Object.keys(items)));
  nos.forEach(n => {
    if (!ITEM[n]) return;
    const r = items[n] || { status: null, note: '' }, l = S.items[n];
    if (l && same(l, r)) return;
    if (!l && !r.status && !r.note) return;
    setRec(n, { status: r.status, note: r.note });
  });
  queueSync(true);
}
function bindExport() {
  $('#syncNow').onclick = () => {
    pull().then(() => flush()).then(() => {
      const i = $('#syncInfo'); if (i) i.textContent = syncInfo();
      toast(SY.state === 'off' ? 'مفيش اتصال بالسحابة دلوقتي – هيتزامن تلقائي' : 'اتزامن');
    });
  };
  $('#copySum').onclick = async () => {
    const t = summary();
    try { await navigator.clipboard.writeText(t); toast('الملخص اتنسخ – الصقه في الواتساب'); }
    catch (e) { const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); toast('الملخص اتنسخ'); } catch (e2) { toast('النسخ ما اشتغلش – علّم النص واعمله نسخ'); } ta.remove(); }
  };
  $('#shareSum').onclick = async () => { const t = summary(); if (navigator.share) { try { await navigator.share({ text: t }); } catch (e) { /* cancelled */ } } else { toast('المشاركة مش متاحة – استخدم النسخ'); } };
  $('#shareJson').onclick = async () => {
    const blob = new Blob([JSON.stringify(exportObj())], { type: 'application/json' }), name = fileName();
    const file = new File([blob], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: name }); } catch (e) { /* cancelled */ } }
    else download(blob, name);
  };
  $('#dlJson').onclick = () => download(new Blob([JSON.stringify(exportObj(), null, 1)], { type: 'application/json' }), fileName());
  $('#impJson').onclick = () => { $('#importIn').value = ''; $('#importIn').click(); };
  $('#reset').onclick = () => {
    if (!confirm('تمسح كل الحالات والملاحظات؟ هتتمسح من السحابة ومن كل الأجهزة.')) return;
    if (!confirm('متأكد؟ مفيش رجوع (صدّر الملف الأول لو محتاجه).')) return;
    replaceAll({});
    try { Object.keys(localStorage).filter(k => k === OLDKEY || k.startsWith(OLDPH)).forEach(k => localStorage.removeItem(k)); } catch (e) { /* ignore */ }
    toast('اتمسح'); render(true);
  };
}
$('#importIn').addEventListener('change', e => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  const rd = new FileReader();
  rd.onload = () => {
    let o;
    try { o = JSON.parse(rd.result); } catch (err) { toast('الملف مش JSON سليم'); return; }
    if (!o || o.app !== 'handover' || !o.items || typeof o.items !== 'object') { toast('الملف ده مش ملف استلام'); return; }
    // v2 files and old v1 files (their measures / photos are ignored: status + note only)
    const items = {};
    Object.keys(o.items).forEach(n => { const r = ITEM[n] && fromRec(o.items[n]); if (r && (r.status || r.note)) items[n] = r; });
    const bad = Object.keys(o.items).filter(n => !ITEM[n]);
    if (!confirm(`استيراد ${Object.keys(items).length} بند؟ ده هيحل محل التسجيلات الحالية (على السحابة كمان).`)) return;
    replaceAll(items);
    toast(`اتستورد${bad.length ? ` (${bad.length} رقم مش موجود اتساب)` : ''}`, 4000);
    render(true);
  };
  rd.readAsText(f);
});

// ---------------------------------------------------------------- start
render();
if (S.migrated) toast(`اتنقل ${S.migrated} تسجيل قديم – بيترفعوا على السحابة`, 3500);
delete S.migrated; save();
pull();
window.addEventListener('online', () => { pull(); });
window.addEventListener('offline', () => { SY.state = 'off'; pill(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { if (Object.keys(S.pending).length) flush({ keepalive: true }); }
  else if (Date.now() - SY.lastPull > 10000) pull();
});
window.addEventListener('pagehide', () => { if (Object.keys(S.pending).length) flush({ keepalive: true }); });
setInterval(() => {
  if (document.visibilityState !== 'visible') return;
  if (Object.keys(S.pending).length && !SY.busy) flush();
  else if (Date.now() - Math.max(SY.lastOk, SY.lastPull) > 120000) pull();   // other devices' changes, every 2 min
}, 30000);
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('/handover/sw.js', { scope: '/handover/' }).catch(() => {});
window.__handover = { S: () => S, SY, summary, elevSVG, itemSVG, flush, pull, SEQ, stepTo, stepDone };
})();
