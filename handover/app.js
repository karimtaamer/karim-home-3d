/* Handover checklist – electrical + plumbing first fix – «المطلوب» v2 (data: data.js, generated from the v2 elevations). */
'use strict';
(function () {
const D = window.HD;
const KEY = 'handover.v1';          // state (statuses, measures, notes)
const PKEY = 'handover.v1.photo.';  // + item no -> JPEG data URL
const ST = { ok: { ar: 'تمام', c: '#2e7d32', ic: '✓' }, bad: { ar: 'غلط', c: '#c62828', ic: '✗' }, miss: { ar: 'ناقص', c: '#b26a00', ic: '!' } };
const FILTERS = [['all', 'الكل'], ['flag', 'راجع بس'], ['open', 'اللي لسه'], ['prob', 'المشاكل بس']];
const OPN = { door: 'باب', window: 'شباك', slider: 'سلايدر' };

const ROOM = {}, WALL = {}, ITEM = {};
D.rooms.forEach(r => { ROOM[r.key] = r; });
D.walls.forEach(w => { WALL[w.key] = w; });
D.items.forEach(i => { ITEM[i.no] = i; });
const WALLSEQ = D.walls.filter(w => !w.empty).map(w => w.key);   // prev / next order (room order, wall order)

// ---------------------------------------------------------------- state
let S = load();
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s && s.v === 1 && s.items) return s;
  } catch (e) { /* ignore */ }
  return { v: 1, items: {}, f: 'all' };
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); return true; }
  catch (e) { toast('المساحة على الموبايل خلصت – الحفظ ما تمّش. صدّر الملف وامسح صور.', 5000); return false; }
}
function rec(no) { return S.items[no] || {}; }
function setRec(no, patch) {
  const r = Object.assign({}, rec(no), patch, { t: Date.now() });
  Object.keys(r).forEach(k => { if (r[k] === '' || r[k] == null) delete r[k]; });
  if (Object.keys(r).length <= 1) delete S.items[no]; else S.items[no] = r;
  save();
}
function stOf(no) { return rec(no).s || null; }
function storageUsed() {
  let n = 0;
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); n += k.length + (localStorage.getItem(k) || '').length; }
  return n * 2; // UTF-16 bytes
}
const LIMIT = 5 * 1024 * 1024;   // iOS Safari: about 5 MB per site

// ---------------------------------------------------------------- helpers
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function toast(msg, ms) { const t = $('#toast'); t.textContent = msg; t.style.display = 'block'; clearTimeout(toast.h); toast.h = setTimeout(() => { t.style.display = 'none'; }, ms || 2200); }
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
  return `<header class="top">${back ? `<button class="bk" data-go="${esc(back)}" aria-label="رجوع">→</button>` : ''}<h1>${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ''}</h1></header>`;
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
  s += arrowSvg([14, H - 8], [14, H - 30], '#37474f', 1.3, 6) + `<text x="14" y="${H - 33}" font-size="10" font-weight="700" text-anchor="middle" fill="#37474f">N</text>`;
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
function boxCard(it) {
  const st = stOf(it.no), r = rec(it.no);
  const no = `<span class="no${it.kind === 'plumb' ? ' pl' : ''}" style="background:${catCol(it)}">${it.no}</span>`;
  let h = `<button class="bx${st ? ' s-' + st : ''}${it.flags.length ? ' flagged' : ''}" data-box="${it.no}">${no}<div class="grow">`;
  h += `<div class="typ">${esc(it.type)}${st ? `<span class="st ${st}">${ST[st].ar}</span>` : ''}</div>`;
  h += `<div class="kv"><span>المسافة <b>${it.u_cm}</b></span><span>الارتفاع <b>${hTxt(it)}</b></span>${it.kind === 'elec' && it.modules > 1 ? `<span class="muted">${it.modules} جانج</span>` : ''}</div>`;
  if (it.kind === 'plumb') {
    const tags = [];
    if (it.floor) tags.push(`في الأرضية – ${it.off_wall_cm} سم من الحيطة`);
    if (it.h_typical) tags.push('ارتفاع قياسي');
    if (it.pos_typical) tags.push('المكان قياسي');
    if (tags.length) h += `<div class="chips">${tags.map(t => `<span class="chip">${esc(t)}</span>`).join('')}</div>`;
  }
  if (it.shared) h += `<div class="ctl">علبة واحدة مع رقم ${it.shared.filter(n => n !== it.no).join(' و ')}</div>`;
  (it.controls || []).forEach(c => { h += `<div class="ctl">${esc(c)}</div>`; });
  if (it.two_way) h += `<div class="ctl">${esc(it.two_way)}</div>`;
  const rest = it.kind === 'elec' ? it.note_rest : (it.note ? [it.note] : []);
  rest.forEach(t => { h += `<div class="muted">${esc(t)}</div>`; });
  it.flags.forEach(t => { h += `<div class="flagtxt">${esc(t)}</div>`; });
  if (r.mu != null || r.mh != null) h += `<div class="meas">المتقاس: ${r.mu != null ? 'المسافة ' + r.mu : ''}${r.mu != null && r.mh != null ? ' • ' : ''}${r.mh != null ? 'الارتفاع ' + r.mh : ''}</div>`;
  if (r.note) h += `<div class="meas" style="color:#37474f">ملاحظة: ${esc(r.note)}</div>`;
  if (r.ph) h += `<div class="muted">📷 فيه صورة</div>`;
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
  h += `<div class="elevwrap"><div class="elevscroll" id="elevscroll"></div><div class="hint" id="elevhint"></div>
    <div class="elevtools"><button data-full="${wk}">⤢ تكبير الرسم</button></div></div>`;
  h += filterBar();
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
    const w = WALL[it.wall], st = stOf(it.no), r = rec(it.no);
    return `<a class="item" href="#/box/${it.no}"><div class="row"><span class="no${it.kind === 'plumb' ? ' pl' : ''}" style="background:${catCol(it)}">${it.no}</span><div class="grow">
      <div style="font-weight:700">${esc(it.type)}${st ? `<span class="st ${st}">${ST[st].ar}</span>` : ''}</div>
      <div class="muted">${esc(ROOM[it.room].name)} • ${esc(w.name)}</div>
      <div style="font-size:14.5px">المطلوب: المسافة <b>${it.u_cm}</b> • الارتفاع <b>${hTxt(it)}</b>${r.mu != null || r.mh != null ? ` <span class="meas">| المتقاس: ${r.mu != null ? r.mu : '–'} / ${r.mh != null ? r.mh : '–'}</span>` : ''}</div>
      ${r.note ? `<div class="muted">ملاحظة: ${esc(r.note)}</div>` : ''}${it.flags.map(t => `<div class="flagtxt">${esc(t)}</div>`).join('')}</div></div></a>`;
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
    <li><span class="st ok">✓ تمام</span> العلبة مكانها وارتفاعها زي المطلوب</li><li><span class="st bad">✗ غلط</span> موجودة بس المكان أو الارتفاع أو النوع غلط (اكتب المتقاس)</li>
    <li><span class="st miss">! ناقص</span> مش موجودة / ما اتعملتش</li></ul>
    <div class="muted">في الرسم: حلقة بلون الحالة حوالين رقم البند والعلبة. الرقم في مستطيل = علبة كهربا؛ في كبسولة = نقطة سباكة.</div></div>`;
  h += `<div class="card"><b>علامات السباكة</b><ul><li>«ارتفاع قياسي – يتأكد في الموقع»: الارتفاع مش من أي مصدر، قياسي.</li><li>«المكان قياسي – يتأكد في الموقع»: المكان تقريبي.</li><li>«في الأرضية – N سم من الحيطة»: نقطة في الأرضية (مربع على خط الأرضية، من غير ارتفاع).</li></ul></div>`;
  h += `<div class="card"><ul>${L.slice(13).map(t => `<li>${esc(t)}</li>`).join('')}</ul></div>`;
  h += `<div class="card muted">الرسم في الأبلكيشن: المراكز بالمقياس، والعلب مرسومة أكبر شوية من مقاسها علشان تبان على الموبايل. الأرقام تحت خط الأرضية = مسافة كل عمود علب من علامة 0. الأرقام جنب العلب = الارتفاع لمركز العلبة.</div></main>`;
  return h;
}
function exportScreen() {
  const used = storageUsed(), n = Object.keys(S.items).length;
  return topbar('تصدير / استيراد', 'الحفظ على الموبايل ده بس', '#/') + `<main>
    <div class="card"><div class="muted">${n} بند متسجّل • المساحة المستخدمة حوالي ${(used / 1048576).toFixed(2)} ميجا من حوالي 5${used > LIMIT * 0.7 ? ' – <b style="color:var(--bad)">المساحة قربت تخلص، صدّر وامسح صور</b>' : ''}</div></div>
    <h2>ملخص للواتساب</h2>
    <button class="btn pri" id="copySum">📋 نسخ الملخص</button>
    <button class="btn" id="shareSum">↗︎ مشاركة الملخص</button>
    <pre class="sum" id="sum">${esc(summary())}</pre>
    <h2>ملف الشغل (JSON)</h2>
    <button class="btn" id="shareJson">↗︎ مشاركة / حفظ الملف (بالصور)</button>
    <button class="btn" id="dlJson">⬇︎ تحميل الملف</button>
    <button class="btn" id="impJson">⬆︎ استيراد ملف</button>
    <h2>مسح</h2>
    <button class="btn dng" id="reset">🗑 مسح كل التسجيلات والصور</button></main>`;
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
    const r = rec(it.no), w = WALL[it.wall];
    const out = [`- ${ROOM[it.room].name} / ${w.name} / رقم ${it.no} / ${it.type}`,
      `  المطلوب: المسافة ${it.u_cm} • الارتفاع ${hTxt(it)}` + (r.mu != null || r.mh != null ? ` | المتقاس: المسافة ${r.mu != null ? r.mu : '–'} • الارتفاع ${r.mh != null ? r.mh : '–'}` : '')];
    if (r.note) out.push(`  ملاحظة: ${r.note}`);
    if (r.ph) out.push('  (فيه صورة في ملف الشغل)');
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
  return L.join('\n');
}

// ---------------------------------------------------------------- sheet (one box)
let sheetNo = null;
function openSheet(no) {
  const it = ITEM[no];
  if (!it) return;
  sheetNo = no;
  const w = WALL[it.wall], r = rec(no), seq = w.items, k = seq.indexOf(no);
  const st = r.s;
  let h = `<div class="sh-hd"><div class="grab"></div><div class="row"><span class="no${it.kind === 'plumb' ? ' pl' : ''}" style="background:${catCol(it)}">${it.no}</span>
    <div class="grow"><div class="typ" style="font-size:18px">${esc(it.type)}</div><div class="muted">${esc(ROOM[it.room].name)} • ${esc(w.name)}</div></div>
    <button class="bk" id="shClose" style="min-width:48px;min-height:44px;border:0;border-radius:10px;background:#eceff1;font-size:20px" aria-label="قفل">✕</button></div>
    <div class="kv" style="margin-top:6px"><span>المطلوب: المسافة <b>${it.u_cm}</b></span><span>الارتفاع <b>${hTxt(it)}</b></span></div></div><div class="sh-body">`;
  if (it.shared) h += `<div class="ctl">علبة واحدة مع رقم ${it.shared.filter(n => n !== it.no).join(' و ')}</div>`;
  (it.controls || []).forEach(c => { h += `<div class="ctl">${esc(c)}</div>`; });
  if (it.two_way) h += `<div class="ctl">${esc(it.two_way)}</div>`;
  if (it.kind === 'elec' && it.modules > 1) h += `<div class="ctl">${it.modules} جانج</div>`;
  (it.kind === 'elec' ? it.note_rest : (it.note ? [it.note] : [])).forEach(t => { h += `<div class="muted">${esc(t)}</div>`; });
  it.flags.forEach(t => { h += `<div class="flagtxt">${esc(t)}</div>`; });
  h += `<div class="two"><div><label class="fld" for="mu">المسافة المتقاسة (سم)</label><input class="num" id="mu" inputmode="decimal" enterkeyhint="done" value="${r.mu != null ? r.mu : ''}" placeholder="${it.u_cm}"></div>
    <div><label class="fld" for="mh">الارتفاع المتقاس (سم)</label><input class="num" id="mh" inputmode="decimal" enterkeyhint="done" value="${r.mh != null ? r.mh : ''}" placeholder="${hTxt(it)}"></div></div>
    <label class="fld" for="nt">ملاحظة</label><textarea id="nt" placeholder="اكتب أي ملاحظة">${esc(r.note || '')}</textarea>
    <div class="photo"><button class="btn" id="phAdd">📷 ${r.ph ? 'غيّر الصورة' : 'صورة'}</button><div id="phBox"></div></div></div>
    <div class="sh-ft"><div class="stbtns">${['ok', 'bad', 'miss'].map(s => `<button class="${s}${st === s ? ' on' : ''}" data-st="${s}">${ST[s].ic} ${ST[s].ar}</button>`).join('')}</div>
    <div class="sh-row2"><button id="shPrev" ${k <= 0 ? 'disabled' : ''}>→ اللي قبله</button><button id="shClear">مسح الحالة</button><button id="shNext" ${k >= seq.length - 1 ? 'disabled' : ''}>اللي بعده ←</button></div></div>`;
  const sh = $('#sheet');
  sh.innerHTML = h; sh.classList.add('open'); $('#scrim').classList.add('open');
  if (r.ph) showPhoto(no);
  const num = v => { v = String(v).trim().replace(/[٠-٩]/g, c => '٠١٢٣٤٥٦٧٨٩'.indexOf(c)).replace(',', '.'); return v === '' || isNaN(+v) ? null : +v; };
  $('#mu').onchange = e => { setRec(no, { mu: num(e.target.value) }); refresh(); };
  $('#mh').onchange = e => { setRec(no, { mh: num(e.target.value) }); refresh(); };
  $('#nt').onchange = e => { setRec(no, { note: e.target.value.trim() }); refresh(); };
  sh.querySelectorAll('[data-st]').forEach(b => { b.onclick = () => { setRec(no, { s: b.dataset.st }); markSheet(); refresh(); toast(`رقم ${no}: ${ST[b.dataset.st].ar}`); }; });
  $('#shClear').onclick = () => { setRec(no, { s: null }); markSheet(); refresh(); };
  $('#shPrev').onclick = () => { if (k > 0) location.replace('#/box/' + seq[k - 1]); };
  $('#shNext').onclick = () => { if (k < seq.length - 1) location.replace('#/box/' + seq[k + 1]); };
  $('#shClose').onclick = closeSheet;
  $('#phAdd').onclick = () => { $('#photoIn').value = ''; $('#photoIn').click(); };
}
function markSheet() { const s = rec(sheetNo).s; $('#sheet').querySelectorAll('[data-st]').forEach(b => b.classList.toggle('on', b.dataset.st === s)); }
function hideSheet() { $('#sheet').classList.remove('open'); $('#scrim').classList.remove('open'); sheetNo = null; }
function closeSheet() {
  const it = ITEM[sheetNo];
  hideSheet();
  if (!it) return;
  if (prevHash === '#/wall/' + it.wall) history.back(); else location.replace('#/wall/' + it.wall);
}
function showPhoto(no) {
  const src = localStorage.getItem(PKEY + no);
  $('#phBox').innerHTML = src ? `<img src="${src}" alt="صورة"><button class="btn dng" id="phDel">مسح الصورة</button>` : '';
  if (src) $('#phDel').onclick = () => { if (confirm('تمسح الصورة؟')) { localStorage.removeItem(PKEY + no); setRec(no, { ph: null }); showPhoto(no); refresh(); } };
}
$('#photoIn').addEventListener('change', e => {
  const f = e.target.files && e.target.files[0], no = sheetNo;
  if (!f || !no) return;
  const url = URL.createObjectURL(f), img = new Image();
  img.onload = () => {
    const k = Math.min(1, 800 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    let data = c.toDataURL('image/jpeg', 0.7);
    if (data.length > 400000) data = c.toDataURL('image/jpeg', 0.5);
    try { localStorage.setItem(PKEY + no, data); }
    catch (err) { toast('المساحة خلصت – الصورة ما اتحفظتش. صدّر الملف وامسح صور قديمة.', 5000); return; }
    setRec(no, { ph: 1 });
    if (sheetNo === no) { showPhoto(no); $('#phAdd').textContent = '📷 غيّر الصورة'; }
    const used = storageUsed();
    if (used > LIMIT * 0.75) toast(`المساحة قربت تخلص (${(used / 1048576).toFixed(1)} ميجا) – صدّر الملف`, 4500);
    else toast('الصورة اتحفظت');
    refresh();
  };
  img.onerror = () => { URL.revokeObjectURL(url); toast('الصورة ما اتقريتش'); };
  img.src = url;
});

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
  if (p[0] === 'box') { const it = ITEM[+p[1]]; return it ? { name: 'wall', key: it.wall, box: it.no } : { name: '404' }; }
  if (['issues', 'legend', 'export'].includes(p[0])) return { name: p[0] };
  return { name: '404' };
}
let lastKey = '';
function render(keepScroll) {
  const r = parse(location.hash);
  const key = r.name + ':' + (r.key || '');
  const same = keepScroll || key === lastKey;
  const y = window.scrollY, ex = $('#elevscroll') ? $('#elevscroll').scrollLeft : 0;
  cur = r;
  let html;
  if (r.name === 'home') html = home();
  else if (r.name === 'room') html = room(r.key);
  else if (r.name === 'wall') html = wall(r.key);
  else if (r.name === 'issues') html = issues();
  else if (r.name === 'legend') html = legend();
  else if (r.name === 'export') html = exportScreen();
  else html = notFound();
  $('#app').innerHTML = html;
  navBar(r.name === 'wall' || r.name === 'room' ? 'home' : r.name);
  const wn = $('#wallnav');
  if (r.name === 'wall' && WALL[r.key] && !WALL[r.key].empty) {
    const k = WALLSEQ.indexOf(r.key);
    wn.hidden = false;
    wn.innerHTML = `<button id="wPrev" ${k <= 0 ? 'disabled' : ''}>→ الحيطة اللي قبلها</button><button id="wNext" ${k >= WALLSEQ.length - 1 ? 'disabled' : ''}>الحيطة اللي بعدها ←</button>`;
    $('#wPrev').onclick = () => { if (k > 0) location.replace('#/wall/' + WALLSEQ[k - 1]); };
    $('#wNext').onclick = () => { if (k < WALLSEQ.length - 1) location.replace('#/wall/' + WALLSEQ[k + 1]); };
    drawInlineElev(r.key);
  } else { wn.hidden = true; wn.innerHTML = ''; }
  fixPad();
  if (same) { window.scrollTo(0, y); if ($('#elevscroll')) $('#elevscroll').scrollLeft = ex; } else window.scrollTo(0, 0);
  lastKey = key;
  if (r.name === 'export') bindExport();
  // open the sheet only when the box changes: a refresh after saving must not rebuild it (keeps focus + typed values)
  if (r.box) { if (sheetNo !== r.box || !$('#sheet').classList.contains('open')) openSheet(r.box); } else if (sheetNo) hideSheet();
  if (r.full && WALL[r.key]) { if (!fwk) openFull(r.key); } else if (fwk) closeFull();
}
function refresh() { render(true); if (fwk) drawFull(); }
// bottom padding / scroll padding = real height of the fixed bars (tab bar + wall nav), so nothing stays under them
function fixPad() {
  const nb = $('#nav').offsetHeight, wn = $('#wallnav'), wh = wn.hidden ? 0 : wn.offsetHeight;
  const st = document.documentElement.style;
  st.setProperty('--navb', nb + 'px');
  st.setProperty('--fixb', (nb + wh) + 'px');
}
window.addEventListener('hashchange', e => { prevHash = new URL(e.oldURL).hash; render(); });
window.addEventListener('resize', () => { clearTimeout(refresh.h); refresh.h = setTimeout(() => { fixPad(); if (cur.name === 'wall') drawInlineElev(cur.key); if (fwk) drawFull(); }, 150); });

// clicks (delegated)
document.addEventListener('click', e => {
  const t = e.target.closest('[data-box],[data-no],[data-go],[data-filter],[data-full],[data-room]');
  if (!t) return;
  if (t.dataset.box) location.hash = '#/box/' + t.dataset.box;
  else if (t.dataset.no) { if (fwk) { history.replaceState(null, '', '#/box/' + t.dataset.no); closeFull(); render(); } else location.hash = '#/box/' + t.dataset.no; }
  else if (t.dataset.go) location.hash = t.dataset.go;
  else if (t.dataset.filter) { S.f = t.dataset.filter; save(); render(true); }
  else if (t.dataset.full) location.hash = '#/wall/' + t.dataset.full + '/full';
  else if (t.dataset.room) location.hash = '#/room/' + t.dataset.room;
});
$('#scrim').addEventListener('click', closeSheet);

// ---------------------------------------------------------------- export / import / reset
function exportObj(withPhotos) {
  const o = { app: 'handover', v: 1, data: D.version, exported: new Date().toISOString(), items: S.items, photos: {} };
  if (withPhotos) Object.keys(S.items).forEach(n => { const p = localStorage.getItem(PKEY + n); if (p) o.photos[n] = p; });
  return o;
}
function fileName() { const d = new Date(); return `handover-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}.json`; }
function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); }
function bindExport() {
  $('#copySum').onclick = async () => {
    const t = summary();
    try { await navigator.clipboard.writeText(t); toast('الملخص اتنسخ – الصقه في الواتساب'); }
    catch (e) { const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); toast('الملخص اتنسخ'); } catch (e2) { toast('النسخ ما اشتغلش – علّم النص واعمله نسخ'); } ta.remove(); }
  };
  $('#shareSum').onclick = async () => { const t = summary(); if (navigator.share) { try { await navigator.share({ text: t }); } catch (e) { /* cancelled */ } } else { toast('المشاركة مش متاحة – استخدم النسخ'); } };
  $('#shareJson').onclick = async () => {
    const blob = new Blob([JSON.stringify(exportObj(true))], { type: 'application/json' }), name = fileName();
    const file = new File([blob], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: name }); } catch (e) { /* cancelled */ } }
    else download(blob, name);
  };
  $('#dlJson').onclick = () => download(new Blob([JSON.stringify(exportObj(true), null, 1)], { type: 'application/json' }), fileName());
  $('#impJson').onclick = () => { $('#importIn').value = ''; $('#importIn').click(); };
  $('#reset').onclick = () => {
    if (!confirm('تمسح كل الحالات والقياسات والملاحظات والصور من الموبايل ده؟')) return;
    if (!confirm('متأكد؟ مفيش رجوع (صدّر الملف الأول لو محتاجه).')) return;
    Object.keys(localStorage).filter(k => k.startsWith(PKEY)).forEach(k => localStorage.removeItem(k));
    S = { v: 1, items: {}, f: 'all' }; save(); toast('اتمسح'); render(true);
  };
}
$('#importIn').addEventListener('change', e => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  const rd = new FileReader();
  rd.onload = () => {
    let o;
    try { o = JSON.parse(rd.result); } catch (err) { toast('الملف مش JSON سليم'); return; }
    if (!o || o.app !== 'handover' || typeof o.items !== 'object') { toast('الملف ده مش ملف استلام'); return; }
    const bad = Object.keys(o.items).filter(n => !ITEM[n]);
    if (!confirm(`استيراد ${Object.keys(o.items).length} بند${o.photos ? ' و' + Object.keys(o.photos).length + ' صورة' : ''}؟ ده هيحل محل التسجيلات الحالية.`)) return;
    Object.keys(localStorage).filter(k => k.startsWith(PKEY)).forEach(k => localStorage.removeItem(k));
    S = { v: 1, items: {}, f: S.f };
    Object.keys(o.items).forEach(n => { if (ITEM[n]) S.items[n] = o.items[n]; });
    let lost = 0;
    Object.keys(o.photos || {}).forEach(n => { if (!ITEM[n]) return; try { localStorage.setItem(PKEY + n, o.photos[n]); } catch (err) { lost++; if (S.items[n]) delete S.items[n].ph; } });
    save();
    toast(`اتستورد${bad.length ? ` (${bad.length} رقم مش موجود اتساب)` : ''}${lost ? ` – ${lost} صورة ما اتحفظتش (المساحة)` : ''}`, 4000);
    render(true);
  };
  rd.readAsText(f);
});

// ---------------------------------------------------------------- start
render();
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('/handover/sw.js', { scope: '/handover/' }).catch(() => {});
window.__handover = { S: () => S, summary, elevSVG };
})();
