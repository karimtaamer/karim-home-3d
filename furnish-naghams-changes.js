// Nagham's version (plan version "naghams-changes") only: a copy of Main's furnish-kareems-changes.js (synced 8 Dec 2026, Main 29d6912).
// Every version has its own furnish-<version>.js, so nothing here reaches another version. Her previous furnish is in git
// tag backup/naghams-changes-pre-sync-2026-12-08. The `version === "..."` checks are left from when all versions shared one
// file: furnish() runs this file as "kareems-changes" (see its first line), so only the branches that run for it matter.
// Furniture, joinery and fittings, room by room. Positions are plan metres in model.js's frame
// (x east, y north, origin at the DWG plan's corner): taken from the DWG furniture layer where
// it has the piece, otherwise standard sizes fitted to the room as the Notion renders show it.
// Heights are metres above the floor.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

// Fixtures modelled from the renders (image-to-3D with Meshy, in models/). Single-material pieces
// are pre-scaled to real size and take a library material (so the render's baked lighting doesn't
// come along); mixed-material pieces keep their own textures and are fitted to size on load.
const gltf = new GLTFLoader();
const scenes = new Map();
function loadScene(url) {
  if (!scenes.has(url)) scenes.set(url, gltf.loadAsync(url).then(g => {
    g.scene.traverse(o => o.isMesh && !o.geometry.attributes.normal && o.geometry.computeVertexNormals());
    return g.scene;
  }));
  return scenes.get(url);
}

// UVs in metres, projected along each face's main axis, so textures keep their real scale.
function metreUVs(g) {
  const p = g.attributes.position, n = g.attributes.normal, uv = [];
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    if (ax >= ay && ax >= az) uv.push(p.getZ(i), p.getY(i));
    else if (ay >= az) uv.push(p.getX(i), p.getZ(i));
    else uv.push(p.getX(i), p.getY(i));
  }
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

// A room lining (index.html's extruded skin, x plan x, z -plan y, y up from base y0) re-cut into two material groups:
// 0 for faces where blue(x, y, nx, ny) (plan metres, face centre and normal) is false, 1 where it's true. Wall faces get
// UVs in metres along the wall and up from the floor, so tile joints run level from it.
function splitLining(geo, y0, blue) {
  const pos = geo.attributes.position, nrm = geo.attributes.normal, sets = [[], []];
  for (let i = 0; i < pos.count; i += 3) {
    const x = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3, y = -(pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    sets[Math.abs(nrm.getY(i)) < 0.5 && blue(x, y, nrm.getX(i), -nrm.getZ(i)) ? 1 : 0].push(i);
  }
  const P = [], N = [], U = [];
  for (const set of sets) for (const i of set) for (let k = i; k < i + 3; k++) {
    P.push(pos.getX(k), pos.getY(k), pos.getZ(k));
    N.push(nrm.getX(k), nrm.getY(k), nrm.getZ(k));
    const ax = Math.abs(nrm.getX(k)), ay = Math.abs(nrm.getY(k)), az = Math.abs(nrm.getZ(k));
    if (ay > ax && ay > az) U.push(pos.getX(k), -pos.getZ(k));
    else U.push(ax > az ? -pos.getZ(k) : pos.getX(k), pos.getY(k) + y0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2));
  g.addGroup(0, sets[0].length * 3, 0);
  g.addGroup(sets[0].length * 3, sets[1].length * 3, 1);
  geo.dispose();
  return g;
}

const FACING = { S: 0, E: Math.PI / 2, N: Math.PI, W: -Math.PI / 2 };

export function furnish(scene, M, mat, version = "main") {
  const OWN = version === "naghams-changes";  // true only for Nagham's own view (read before the alias below): her own fixes live behind it
  if (version === "naghams-changes") version = "kareems-changes";  // a copy of Main: run Main's branches
  const root = new THREE.Group();
  const ceilingBits = new THREE.Group();  // shown only with the ceiling (downlights, grilles)
  // Curtain pockets (Karim 7 Nov 2026), sized to the opening below (not wall to wall), as the dining render: the slot runs
  // past each side of the glass by the curtain's stack-back (0.35 for openings under 1.5 m, 0.40 over; the reception
  // window 0.363 to stop at the dining boundary), 0.15 wide (double track: curtain + sheer) and 0.15 deep, a warm LED
  // strip at its top on the room side. Curtains are 0.45 stacks that sit inside the run and overlap the glass ~0.1.
  // index.html cuts each rect out of the plasterboard ceiling. rect [x0, y0, x1, y1], along: long axis, wall: "-"/"+".
  const POCKET = 0.15, CT = 2.74, CH = CT - 0.01, CY = 0.01 + CH / 2, CZ = 0.10, SZ = 0.04;  // depth; curtain top/height/centre; curtain / sheer off the wall
  const pockets = [
    { rect: [2.945, 1.54, 3.095, 3.45], along: "y", wall: "-", depth: POCKET },     // living-room window 1.89-3.10 (+0.35 each side)
    { rect: [3.118, 8.865, 5.078, 9.015], along: "x", wall: "+", depth: POCKET },   // bedroom window 3.468-4.728 (+0.35)
    // East wall (Karim 11 Nov 2026): one continuous slot from the reception window (3.135-5.195, +0.363) to the dining
    // slider (6.24-7.979, +0.40); the ceiling block between them is gone. The divider slot opens into it (open).
    { rect: [21.062, 2.772, 21.212, 8.379], along: "y", wall: "+", depth: POCKET, open: [{ at: "x0", from: 5.591, to: 5.711 }] },
    { rect: [16.025, 9.124, 17.884, 9.274], along: "x", wall: "+", depth: POCKET }, // dining window 16.375-17.534 (+0.35); 29 Nov 2026: on the straightened north wall (y 9.2905, hall 7.22)
    // Reception / dining divider (Karim 11 Nov 2026): column face (x 17.542) into the east wall slot (21.062), flush with
    // the column's north face (y 5.711). 0.12 wide x 0.12 deep: one track (the window slots hold two). LED on the reception side.
    { rect: [17.542, 5.591, 21.062, 5.711], along: "x", wall: "+", depth: 0.12, open: [{ at: "x1", from: 5.591, to: 5.711 }] },
  ];
  scene.add(root, ceilingBits);
  // Karim's version (karims-version) split from Main (kareems-changes) on 26 Oct 2026 as a copy of it: it runs every
  // ["kareems-changes", "karims-version"].includes(version) branch, but not Main's 26 Oct laundry/WC partition (version === "kareems-changes" alone).
  // Make plan doors interactive without changing their openings: each entry finds its swing by the hinge (plan m).
  // Guest WC: hinged on the west jamb (Karim 25 Oct, opens toward the shower, not the vanity; was the east jamb 13.965).
  // Main, Karim 26 Oct (Karim's version keeps the old numbers): the laundry/WC partition is 0.202 west (laundry 1.06 clear, WC bath zone 0.95, entrance 1.00 to the
  // vanity); the WC door's west jamb follows the bath edge 0.154 west (leaf 0.84, 83 cm clear), the laundry door the wall.
  // Main, site measurements (20 Nov 2026): the WC door is 84 brick to brick, east jamb kept, so the west jamb and hinge
  // sit 0.114 east (13.235) and the leaf is 0.73.
  // Passage door = the laundry door, opening inwards into the laundry (doorsAsDrawn).
  // Corridor -> dining (batch 25 Oct): the new door on the guest WC's south-east corner, opening into the dining area.
  if (["kareems-changes", "karims-version"].includes(version)) for (const [dId, dLabel, dx0, dy0, dTol] of [["guest-wc-door", "Guest toilet door", version === "kareems-changes" ? 13.235 : 13.275, 6.893, 0.05], ["passage-door", "Passage door", version === "kareems-changes" ? 11.845 : 12.0976, 6.7958, 0.25], ["dining-door", "Dining door", 14.755, 6.743, 0.05]]) {
    const swing = (M.swings || []).find(s => Math.hypot(s.hinge[0] - dx0, s.hinge[1] - dy0) < dTol);
    if (swing) {
      const [hx, hy] = swing.hinge;
      const leaf = scene.children.find(o => o.isMesh && o.geometry?.type === "BoxGeometry" &&
        Math.abs(o.geometry.parameters.width - (swing.r - 0.02)) < 0.001 &&
        Math.hypot(o.position.x - hx, o.position.z + hy) < swing.r * 0.6);
      if (leaf) {
        const closed = Math.atan2(swing.closed[1] - hy, swing.closed[0] - hx);
        const openAngle = leaf.rotation.y;
        const cabinet = new THREE.Group(), hinge = new THREE.Group();
        cabinet.position.set(hx, 0, -hy);
        cabinet.rotation.y = closed;
        scene.add(cabinet); cabinet.add(hinge); hinge.add(leaf);
        leaf.position.set(swing.r / 2, ((swing.head ?? M.doorHead) - 0.01) / 2, 0);
        leaf.rotation.set(0, 0, 0);
        const turn = Math.atan2(Math.sin(openAngle - closed), Math.cos(openAngle - closed));
        cabinet.userData.openable = { id: dId, label: dLabel, leaves: [{ obj: hinge, axis: "y", open: turn }],
          anchor: new THREE.Vector3(swing.r * 0.75, 1.05, 0.06), reach: 2, duration: 0.6 };
      }
    }
  }
  if (version === "as-built") return { root, ceilingBits, setReveal() {} };  // the empty flat as it stands today

  // Make the existing master-bedroom entry leaf interactive without altering its opening.
  if (["kareems-changes", "karims-version"].includes(version)) {
    const s = (M.swings || []).find(s => Math.hypot(s.hinge[0] - 5.5724, s.hinge[1] - 5.6626) < 0.15);
    if (s) {
      const [hx, hy] = s.hinge;
      const leaf = scene.children.find(o => o.isMesh && o.geometry?.type === "BoxGeometry" &&
        Math.abs(o.geometry.parameters.width - (s.r - 0.02)) < 0.001 &&
        Math.abs(o.geometry.parameters.height - ((s.head ?? M.doorHead) - 0.01)) < 0.001 &&
        Math.abs(Math.hypot(o.position.x - hx, o.position.z + hy) - s.r / 2) < 0.03);
      if (leaf) {
        const a0 = Math.atan2(s.closed[1] - hy, s.closed[0] - hx);
        const current = leaf.rotation.y;
        const swing = Math.atan2(Math.sin(current - a0), Math.cos(current - a0));
        const c = new THREE.Group(), hinge = new THREE.Group();
        root.add(c); c.add(hinge);
        hinge.position.set(hx, 0, -hy);
        hinge.rotation.y = a0;
        hinge.add(leaf);
        leaf.position.set(s.r / 2, ((s.head ?? M.doorHead) - 0.01) / 2, 0);
        leaf.rotation.set(0, 0, 0);
        c.userData.openable = {
          id: "master-bedroom-entry-door", label: "Bedroom door",
          leaves: [{ obj: hinge, axis: "y", open: Math.abs(swing) > 0.1 ? swing : -Math.PI / 2 }],
          anchor: new THREE.Vector3(hx + (s.closed[0] - hx) * 0.75, 1.05, -hy - (s.closed[1] - hy) * 0.75),
          reach: 2.2, duration: 0.7
        };
      }
    }
  }

  function mesh(geo, material, parent, uv = true) {
    if (uv) metreUVs(geo);
    const m = new THREE.Mesh(geo, material);
    m.castShadow = !material.transparent;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  // Move and Resize deletes: "x,y,facing" keys, one version-guarded line each.
  const REMOVED = new Set();
  // Move and Resize (move_tool.py) for pieces a loop or shared code places, which have no line of their own to change:
  // "x,y,facing" as the code places them -> [x, y, across, out(, up, lift)] where they go instead (up: height scale,
  // lift: metres raised), one version-guarded line each.
  const MOVED = {};
  if (version === "karims-version") MOVED["21.47,5,E"] = [21.635, 5.63, 1, 1];  // Move and Resize: wall sconce
  if (version === "kareems-changes") MOVED["21.47,5,E"] = [21.51, 5.775, 1, 1];  // Move and Resize: wall sconce
   if (version === "kareems-changes") MOVED["21.8,5,E"] = [21.8, 5.695, 1, 1];  // Centre terrace wall sconce between windows
  // An item is built in its own frame (x across, y up, z out from the wall it backs onto, back
  // at z = 0), then placed with its back-centre on a plan point, facing N/E/S/W into the room.
  // A room raised or sunk (Edit AI: the tour's rooms spec "floorLevel", e.g. a sleeping platform): what stands in it
  // stands on that floor.
  const LEVELS = Object.entries(M.rooms || {}).filter(([, v]) => v && v.floorLevel).map(([n, v]) => [n, v.floorLevel]);
  function levelAt(x, y) {
    if (!LEVELS.length) return 0;
    const inside = ring => {
      let c = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i], [xj, yj] = ring[j];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
      }
      return c;
    };
    const f = (M.floor || []).find(f => inside(f.outer));
    const hit = f && LEVELS.find(([n]) => n === f.room || n === f.room.replace(/ \d+$/, ""));
    return hit ? hit[1] : 0;
  }
  // A real light (Edit AI), not just a lit fitting: a lamp's glow (point) or a spot's beam (beam = cone degrees,
  // aimed at target [x, y, h]). Capped at 12: every light costs every frame. It fades in with the furniture.
  const lamps = [];
  function lamp(x, y, h, { color = 0xffd2a0, power = 1, beam = null, target = null } = {}) {
    if (lamps.length >= 12) return null;
    const L = beam ? new THREE.SpotLight(color, 0, 6, THREE.MathUtils.degToRad(beam), 0.5, 1.5) : new THREE.PointLight(color, 0, 5, 1.6);
    L.position.set(x, h + levelAt(x, y), -y);
    if (beam) {
      L.target.position.set(target?.[0] ?? x, target?.[2] ?? 0, -(target?.[1] ?? y));
      root.add(L.target);
    }
    L.userData.power = power;
    root.add(L);
    lamps.push(L);
    return L;
  }

  function item(x, y, facing, build, parent = root) {
    const g = new THREE.Group();
    build(part(g));
    g.position.set(x, levelAt(x, y), -y);
    g.rotation.y = typeof facing === "number" ? facing : FACING[facing];
    // For Move and Resize (move.js / move_tool.py): where this item( call sits in furnish.js and what it was given.
    g.userData.piece = { x, y, facing, lines: callLines() };
    const key = `${+x.toFixed(4)},${+y.toFixed(4)},${facing}`, moved = MOVED[key];
    if (moved) {
      g.position.set(moved[0], levelAt(moved[0], moved[1]) + (moved[5] ?? 0), -moved[1]);
      g.scale.set(moved[2], moved[4] ?? 1, moved[3]);
      g.userData.piece.moved = true;
    }
    if (REMOVED.has(key)) { g.userData.piece.removed = true; return g; }  // built, never added to the scene
    parent.add(g);
    return g;
  }
  // Move tool resizes: sized(item(...), across, out[, up, lift]) scales an item in its own frame (up: its height,
  // from its base) and raises it by lift metres.
  const sized = (g, sx, sz, sy = 1, lift = 0) => (g.scale.set(sx, sy, sz), g.position.y += lift, g);
  // furnish.js line numbers on the call stack (item()'s own frame left out), e.g. a helper's line and its caller's.
  const ME = import.meta.url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  function callLines() {
    const rx = new RegExp(ME + ":(\\d+):\\d+", "g");
    const out = [];
    for (const m of String(new Error().stack || "").matchAll(rx)) out.push(+m[1]);
    return out.slice(2);  // [0] callLines, [1] item
  }
  // Materials that arrive with loaded models join the shared cut plane and the fade-in.
  const late = [];
  let revealT = 1;
  function adopt(m) {
    if (m.userData.adopted) return;
    m.userData.adopted = true;
    m.clippingPlanes = mat.ceramic.clippingPlanes;
    m.userData.baseOpacity = m.opacity;
    late.push(m);
    fade(m, revealT);
  }
  function fade(m, t) {
    const want = t < 0.999 || m.userData.baseOpacity < 1;
    if (m.transparent !== want) { m.transparent = want; m.needsUpdate = true; }
    m.opacity = m.userData.baseOpacity * t;
  }

  function part(g) {
    const api = {
      g,
      box(x0, x1, y0, y1, z0, z1, material, r = 0) {
        const w = x1 - x0, h = y1 - y0, d = z1 - z0;
        const geo = r > 0 ? new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2, h / 2, d / 2) * 0.999) : new THREE.BoxGeometry(w, h, d);
        const m = mesh(geo, material, g);
        m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
        return m;
      },
      cyl(x, z, r, y0, y1, material, seg = 32, r2 = r) {
        const m = mesh(new THREE.CylinderGeometry(r, r2, y1 - y0, seg), material, g);
        m.position.set(x, (y0 + y1) / 2, z);
        return m;
      },
      // A flat panel on the item's front plane (z), e.g. art, mirrors, screens.
      face(x0, x1, y0, y1, z, material, uv = false) {
        const m = mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), material, g, uv);
        m.position.set((x0 + x1) / 2, (y0 + y1) / 2, z);
        return m;
      },
      // Arch-topped panel (doors, niches, shower opening), extruded `d` deep from z0.
      arch(x0, x1, y0, y1, z0, d, material) {
        const w = x1 - x0, r = w / 2, s = new THREE.Shape();
        s.moveTo(x0, y0); s.lineTo(x1, y0); s.lineTo(x1, y1 - r);
        s.absarc(x0 + r, y1 - r, r, 0, Math.PI, false);
        s.lineTo(x0, y0);
        const m = mesh(new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: 24 }), material, g);
        m.position.z = z0;
        return m;
      },
      // Panel with only its top corners rounded (doors, as the renders draw them), `d` deep from z0.
      roundTop(x0, x1, y0, y1, r, z0, d, material) {
        const s = new THREE.Shape();
        s.moveTo(x0, y0); s.lineTo(x1, y0); s.lineTo(x1, y1 - r); s.absarc(x1 - r, y1 - r, r, 0, Math.PI / 2, false);
        s.lineTo(x0 + r, y1); s.absarc(x0 + r, y1 - r, r, Math.PI / 2, Math.PI, false); s.lineTo(x0, y0);
        const m = mesh(new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: 16 }), material, g);
        m.position.z = z0;
        return m;
      },
      // Pebble-shaped mirror w x h centred on (x, y), optionally glowing round its edge.
      pebble(x, y, w, h, z, material, halo) {
        const pts = [[-1, -0.15], [-0.75, -0.85], [0.05, -1], [0.85, -0.75], [1, 0.05], [0.7, 0.8], [-0.1, 1], [-0.8, 0.72]]
          .map(([u, v]) => new THREE.Vector3(u * w / 2, v * h / 2, 0));
        const outline = new THREE.CatmullRomCurve3(pts, true).getPoints(64).map(v => new THREE.Vector2(v.x, v.y));
        const add = (k, m, dz) => {
          const o = mesh(new THREE.ShapeGeometry(new THREE.Shape(outline)), m, g, false);
          o.scale.set(k, k, 1); o.position.set(x, y, z + dz);
        };
        if (halo) add(1 + 0.07 / Math.min(w, h), mat.ledStrip, -0.004);
        add(1, material, 0);
      },
      // A modelled fixture from models/, back at z, base at height y. material: library material,
      // or null to keep the model's own textures. fit: { size: [w, h, d] } or { width } / { height }
      // (uniform) to scale it on load; cross: also a copy turned 90 degrees (flat foliage cut-outs).
      model(url, material, x, y, z, { size, width, height, cross = false } = {}) {
        const holder = new THREE.Group();
        holder.position.set(x, y, z);
        g.add(holder);
        loadScene(url).then(src => {
          const o = src.clone(true);
          o.traverse(m => {
            if (!m.isMesh) return;
            if (material) m.material = material;
            else adopt(m.material);
            m.castShadow = m.receiveShadow = true;
          });
          if (size || width || height) {
            const s = new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3());
            if (size) o.scale.set(size[0] / s.x, size[1] / s.y, size[2] / s.z);
            else o.scale.setScalar(width ? width / s.x : height / s.y);
          }
          if (!size && !width && !height && !cross) return void holder.add(o);  // pre-fitted (parts keep their alignment)
          const copies = cross ? [0, Math.PI / 2] : [0];
          for (const turn of copies) {
            const c = turn ? o.clone(true) : o, wrap = new THREE.Group();
            wrap.add(c);
            wrap.rotation.y = turn;
            wrap.updateMatrixWorld(true);
            const b = new THREE.Box3().setFromObject(c);
            c.position.set(-(b.min.x + b.max.x) / 2, -b.min.y, cross ? -(b.min.z + b.max.z) / 2 : -b.min.z);
            holder.add(wrap);
          }
        });
        return holder;
      },
      // Oval or organic mirror: a flat ellipse, optionally glowing round its edge.
      oval(x, y, rx, ry, z, material, halo) {
        if (halo) {
          const h = mesh(new THREE.CircleGeometry(1, 48), mat.ledStrip, g, false);
          h.scale.set(rx + 0.035, ry + 0.035, 1);
          h.position.set(x, y, z - 0.004);
        }
        const m = mesh(new THREE.CircleGeometry(1, 48), material, g, false);
        m.scale.set(rx, ry, 1);
        m.position.set(x, y, z);
        return m;
      },
      // A named part, built by build(p) in a child group at the item's origin: Generate Photo Spot lists what the
      // view shows by these names (and by spotnames.js words), so the image model knows what each grey shape is.
      // param (Move and Resize): the part is drawn from numbers in the item's code, e.g. a niche cut from `tall`:
      // { src: "tall", at: [0], x: [0, 1] } = across from tall[0][0] to tall[0][1]; resizing it changes those numbers.
      label(text, build, param) {
        const c = new THREE.Group();
        c.userData.label = text;
        c.userData.part = true;  // Move and Resize can pick it on its own
        if (param) c.userData.param = param;
        g.add(c);
        build(part(c));
        return c;
      },
    };
    return api;
  }
  // The same for a whole item (the helpers below): its name in Generate Photo Spot's list.
  const named = (g, text) => ((g.userData.label = text), g);

  // --- Reusable pieces ----------------------------------------------------------------------
  // Warm grey veined stone (kitchen splashback, guest vanity top) and soft shadow gaps between fronts.
  const greyStone = mat.marbleTop.clone();
  greyStone.color.setRGB(0.72, 0.67, 0.62);
  greyStone.clippingPlanes = mat.marbleTop.clippingPlanes;
  const shadowGap = mat.greyLacquer.clone();
  shadowGap.color.setRGB(0.12, 0.11, 0.1);
  shadowGap.clippingPlanes = mat.greyLacquer.clippingPlanes;
  // Paler honey oak for lit niche linings: the renders' niches glow light against the plaster.
  const honeyOak = mat.oakVeneer.clone();
  honeyOak.color.setRGB(1.55, 1.3, 1.0);
  honeyOak.clippingPlanes = mat.oakVeneer.clippingPlanes;
  // Potted olive-style tree: a few branches, each carrying a spray of small leaves (one merged mesh).
  // base: height the pot stands on (set after item(), which places items on the floor).
  const plant = (x, y, h = 1.4, pot = 0.22, base = 0) => { const g = item(x, y, "S", p => {
    p.cyl(0, 0, pot, 0, pot * 1.6, mat.planter, 24, pot * 0.8);
    let s = Math.abs(Math.round(x * 97 + y * 13)) + 1;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const leaves = [], spread = 0.28 * (h / 1.4);
    for (let b = 0; b < 5; b++) {
      const a = rnd() * Math.PI * 2, top = new THREE.Vector3(Math.cos(a) * spread * 0.5, h * (0.7 + rnd() * 0.3), Math.sin(a) * spread * 0.5);
      const stem = new THREE.Vector3(0, pot * 1.6, 0);
      const twig = mesh(new THREE.CylinderGeometry(0.008, 0.014, top.distanceTo(stem), 5), mat.walnut, p.g);
      twig.position.copy(stem).lerp(top, 0.5);
      twig.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), top.clone().sub(stem).normalize());
      const size = Math.min(1, 0.55 + h / 4);
      for (let k = 0; k < 110; k++) {
        const l = new THREE.SphereGeometry(1, 5, 3);
        l.scale(0.05 * size, 0.012 * size, 0.02 * size);
        l.rotateY(rnd() * Math.PI * 2); l.rotateZ((rnd() - 0.5) * 1.6);
        const r = spread * Math.cbrt(rnd()), u = rnd() * Math.PI * 2, v = Math.acos(2 * rnd() - 1);
        l.translate(top.x + r * Math.sin(v) * Math.cos(u), top.y - 0.12 + r * 0.8 * Math.cos(v), top.z + r * Math.sin(v) * Math.sin(u));
        leaves.push(l);
      }
    }
    mesh(mergeGeometries(leaves), mat.leaf, p.g, false);
  }); g.position.y += base; return named(g, base > 0.3 ? "small potted plant" : "potted plant"); };
  const rug = (x0, y0, x1, y1, m = mat.rug) => named(item((x0 + x1) / 2, (y0 + y1) / 2, "S", p => p.box(-(x1 - x0) / 2, (x1 - x0) / 2, 0.003, 0.016, -(y1 - y0) / 2, (y1 - y0) / 2, m, 0.006)), "rug");
  const art = (x, y, facing, w, h, zc, k, light = true, lightW = null, lightAboveFrame = null) => named(item(x, y, facing, p => {
    p.box(-w / 2 - 0.025, w / 2 + 0.025, zc - h / 2 - 0.025, zc + h / 2 + 0.025, 0, 0.03, mat.walnut);
    p.face(-w / 2, w / 2, zc - h / 2, zc + h / 2, 0.031, mat.art[k % mat.art.length]);
    if (light) {
      const lw = lightW ?? (w * 0.5);
      if (lightAboveFrame != null) {
        const barC = zc + h / 2 + 0.025 + lightAboveFrame;
        p.box(-0.015, 0.015, barC - 0.02, barC + 0.06, 0, 0.1, mat.brass);
        p.box(-lw / 2, lw / 2, barC - 0.02, barC + 0.02, 0.06, 0.13, mat.brass, 0.015);
      } else {
        p.box(-0.015, 0.015, zc + h / 2 + 0.06, zc + h / 2 + 0.14, 0, 0.1, mat.brass);
        p.box(-lw / 2, lw / 2, zc + h / 2 + 0.04, zc + h / 2 + 0.08, 0.06, 0.13, mat.brass, 0.015);
      }
    }
  }), light ? "framed artwork with a picture light" : "framed artwork");
  // Wall-mounted split AC: w wide, h tall, d deep, top at `top`; `vane` adds the louvre slot along the underside front.
  const ac = (x, y, facing, top = 2.5, w = 0.9, h = 0.3, d = 0.22, vane = false) => named(item(x, y, facing, p => {
    p.box(-w / 2, w / 2, top - h, top, 0, d, mat.applianceWhite, 0.04);
    if (vane) p.box(-w / 2 + 0.06, w / 2 - 0.06, top - h + 0.025, top - h + 0.06, d - 0.004, d + 0.002, mat.grille);
  }), "wall-mounted split AC unit");
  const sconce = (x, y, facing, z = 1.8) => named(item(x, y, facing, p => {
    p.box(-0.04, 0.04, z - 0.14, z + 0.14, 0, 0.03, mat.brass);
    p.cyl(0, 0.08, 0.05, z - 0.1, z + 0.12, mat.lampShade, 20);
  }), "wall sconce");
  const pendant = (x, y, drop, shape = "globe") => named(item(x, y, "S", p => {
    p.cyl(0, 0, 0.004, drop, M.ceiling, shape === "globe" ? mat.brass : mat.blackSteel, 6);
    if (shape === "globe") {
      const s = mesh(new THREE.SphereGeometry(0.1, 24, 16), mat.lampShade, p.g);
      s.position.y = drop - 0.08;
    } else {
      p.cyl(0, 0, 0.14, drop - 0.24, drop, mat.lampShade, 10, 0.14);
    }
  }), "pendant light");
  function sofa(p, w, depth, fabric, cushions = [], plinth = mat.walnut) {
    p.box(-w / 2 + 0.04, w / 2 - 0.04, 0.04, 0.2, 0.02, depth - 0.04, plinth, 0.02);
    p.box(-w / 2 + 0.16, w / 2 - 0.16, 0.2, 0.44, 0.2, depth, fabric, 0.06);
    p.box(-w / 2, w / 2, 0.2, 0.86, 0, 0.24, fabric, 0.08);
    for (const s of [-1, 1]) p.box(s * w / 2 - (s > 0 ? 0.18 : 0), s * w / 2 + (s < 0 ? 0.18 : 0), 0.2, 0.62, 0, depth, fabric, 0.07);
    cushions.forEach((c, k) => {
      const cx = -w / 2 + 0.45 + k * ((w - 0.9) / Math.max(1, cushions.length - 1));
      const m = p.box(cx - 0.22, cx + 0.22, 0.45, 0.88, 0.24, 0.38, c, 0.08);
      m.rotation.x = -0.18;
    });
  }
  function chair(p, fabric = mat.oatmeal, legs = mat.walnut) {  // tub chair: curved shell back, splayed walnut legs
    for (const [lx, lz] of [[-0.18, 0.1], [0.18, 0.1], [-0.18, 0.42], [0.18, 0.42]]) p.cyl(lx, lz, 0.017, 0, 0.45, legs, 8, 0.012).rotation.set((lz - 0.26) * 0.5, 0, -lx * 0.6);
    const seat = p.cyl(0, 0.27, 0.24, 0.42, 0.52, fabric, 28); seat.scale.z = 0.92;
    const a = 1.6, shell = new THREE.Shape();  // shape v = -z, so the arc wraps the back of the seat
    shell.absarc(0, -0.27, 0.26, Math.PI / 2 - a, Math.PI / 2 + a, false);
    shell.absarc(0, -0.27, 0.205, Math.PI / 2 + a, Math.PI / 2 - a, true);
    const geo = new THREE.ExtrudeGeometry(shell, { depth: 0.3, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 3, curveSegments: 24 });
    geo.rotateX(-Math.PI / 2);
    mesh(geo, fabric, p.g).position.y = 0.52;
  }
  // Groove lines between door fronts on a run of joinery (front face at z).
  function fronts(p, x0, x1, y0, y1, z, width = 0.6) {
    const n = Math.max(1, Math.round((x1 - x0) / width));
    for (let k = 1; k < n; k++) p.box(x0 + k * (x1 - x0) / n - 0.002, x0 + k * (x1 - x0) / n + 0.002, y0 + 0.01, y1 - 0.01, z, z + 0.003, mat.grille);
  }
  function vanityDrawers(p, x0, x1, y0, y1, depth, wood = mat.walnut) {
    p.box(x0, x1, y0, y1, 0, depth, wood);
    const n = Math.max(1, Math.round((x1 - x0) / 0.6));
    for (let k = 1; k < n; k++) p.box(x0 + k * (x1 - x0) / n - 0.002, x0 + k * (x1 - x0) / n + 0.002, y0 + 0.02, y1 - 0.02, depth, depth + 0.003, mat.darkTop);
  }

  // --- Living room (TV room), per the living-room renders: one L corner sofa backing onto the west
  // window wall, its return (chaise) along the south wall on the left as you face it, the TV wall
  // opposite, framed art on both side walls, the split AC high on the north (door) wall by the window.
  item(0, 0, "S", p => {  // DWG corner sofa: west run x 2.95-3.98, y 0.58-4.22; return x 3.98-4.80, y 0.58-1.61
    const B = (x0, x1, y0, y1, h0, h1, m, r = 0) => p.box(x0, x1, h0, h1, -y1, -y0, m, r);
    const X0 = 2.95, X1 = 3.98, XC = 4.80, Y0 = 0.58, YC = 1.606, Y1 = 4.219, fab = mat.greige;
    B(X0 + 0.03, X1 - 0.03, Y0 + 0.03, Y1 - 0.03, 0, 0.08, shadowGap);  // recessed plinth
    B(X1 - 0.03, XC - 0.03, Y0 + 0.03, YC - 0.03, 0, 0.08, shadowGap);
    for (const [a, b] of [[Y0, YC], [1.602, 2.428], [2.424, 3.249], [3.245, 4.045]])  // seat modules
      B(X0 + 0.15, X1, a + (a === Y0 ? 0.15 : 0.005), b - 0.005, 0.08, 0.44, fab, 0.07);
    B(X1, XC, Y0 + 0.15, YC, 0.08, 0.44, fab, 0.07);  // the return (chaise) seat, open end
    B(X0, X0 + 0.16, Y0, Y1, 0.08, 0.72, fab, 0.06);  // low backs along both walls
    B(X0, XC, Y0, Y0 + 0.16, 0.08, 0.72, fab, 0.06);
    B(X0, X1, 4.045, Y1, 0.08, 0.6, fab, 0.07);  // arm at the north end
    for (const [a, b] of [[Y0 + 0.16, YC], [1.606, 2.428], [2.428, 3.249], [3.249, 4.045]])  // back cushions
      B(X0 + 0.14, X0 + 0.36, a + 0.01, b - 0.01, 0.42, 0.84, fab, 0.09).rotation.z = 0.12;
    B(X1 + 0.01, XC - 0.01, Y0 + 0.14, Y0 + 0.36, 0.42, 0.84, fab, 0.09).rotation.x = 0.12;
    // Scatter cushions as rendered: blush and sage in the corner, sage, slate and mustard along the run.
    const cushion = (x, y, m, along) => B(x - (along ? 0.07 : 0.21), x + (along ? 0.07 : 0.21), y - (along ? 0.21 : 0.07), y + (along ? 0.21 : 0.07), 0.44, 0.84, m, 0.08);
    cushion(3.55, Y0 + 0.42, mat.linenBlush, false); cushion(X0 + 0.42, 1.25, mat.linenSage, true);
    cushion(X0 + 0.42, 2.45, mat.linenSage, true); cushion(X0 + 0.42, 3.05, mat.linenSlate, true); cushion(X0 + 0.42, 3.6, mat.cushionMustard, true);
    B(X1 + 0.05, X1 + 0.55, Y0 + 0.4, YC - 0.05, 0.44, 0.47, mat.linenSage, 0.012);  // sage throw over the chaise
    B(2.937, X1, 4.219, 4.442, 0, 0.55, mat.walnut, 0.02);  // DWG end table between the arm and the north wall
  });
  rug(3.75, 0.95, 5.55, 3.95, mat.rug);  // cream shaggy rug
  // (Main: the window-wall cove bar is now the curtain pocket's LED, 7 Nov 2026.)
  item(4.645, 2.529, "S", p => {  // DWG coffee table 0.72 x 1.23: light stone top on two round walnut pedestals
    p.box(-0.36, 0.36, 0.36, 0.42, -0.617, 0.617, mat.stoneTable, 0.03);
    for (const z of [-0.33, 0.33]) p.cyl(0, z, 0.13, 0, 0.36, mat.walnut, 24);
    p.cyl(-0.05, -0.15, 0.1, 0.42, 0.47, mat.walnut, 20, 0.06);  // fruit bowl, vase, books, candle
    p.cyl(0.05, 0.12, 0.05, 0.42, 0.6, mat.planter, 16, 0.04);
    p.box(0.02, 0.22, 0.42, 0.48, 0.3, 0.48, mat.oatmeal);
  });
  // Kareem's (Karim t288): the TV wall's face is on the column's (plan x 6.1379, 2 cm west), coplanar with it, so the
  // limewash panel and the console move back onto it.
  const LKC = ["kareems-changes", "karims-version"].includes(version);
  item(LKC ? 6.1379 : 6.15, 2.25, "W", p => p.box(-1.75, 1.75, 0, M.ceiling, 0, 0.012, mat.limewashTaupe));
  item(LKC ? 6.1396 : 6.16, 2.25, "W", p => {  // DWG TV unit on the east wall: floating walnut console, 3 drawers, light top
    p.box(-0.87, 0.87, 0.45, 0.72, 0, 0.4, mat.walnut);
    fronts(p, -0.87, 0.87, 0.45, 0.72, 0.4, 0.58);
    p.box(-0.87, 0.87, 0.72, 0.75, 0, 0.42, mat.stoneTable);
    p.box(-0.87, 0.87, 0.43, 0.45, 0.05, 0.36, mat.ledStrip);
    p.box(-0.8, 0.8, 1.1, 1.95, 0, 0.05, mat.screen);
    for (const s of [-1, 1]) {  // thin vertical sconces either side of the TV
      p.box(s * 1.15 - 0.012, s * 1.15 + 0.012, 1.15, 1.9, 0, 0.03, mat.brass);
      p.box(s * 1.15 - 0.01, s * 1.15 + 0.01, 1.17, 1.88, 0.03, 0.04, mat.ledStrip);
      p.cyl(s * 1.15, 0.035, 0.035, 1.5, 1.52, mat.brass, 16);
    }
    p.cyl(0.62, 0.2, 0.06, 0.75, 0.93, mat.planter, 16, 0.045);  // vases on the console
    p.cyl(-0.62, 0.2, 0.05, 0.75, 0.88, mat.planter, 16, 0.04);
  });
  if (!["kareems-changes", "karims-version"].includes(version)) plant(5.12, 0.84, 1.8, 0.24);  // tall olive by the end of the chaise (removed on Kareem's via Edit AI)
  plant(5.9, 1.08, 1.35, 0.2);   // beside the TV console
  // Both living-room walls: identical 90×120 vertical, centre 150 AFF.
  // Narrower clear wall is the north (door) wall, 214 cm; 2/3 ≈ 143 cm snaps to 90×120
  // (100×150 would put the frame bottom at 75 cm, into the south-wall sofa back at 72–84).
  // 40 cm picture light (≈ 4/9 of art width) mounted 12 cm above the walnut frame top.
  // North piece shifted 10 cm west (4.35 → 4.25) so the 90 cm canvas sits between the
  // 90 cm reading-lamp socket at x=3.75 and the AC controller at x=4.75.
  art(3.62, 0.548, "N", 0.90, 1.20, 1.50, 0, true, 0.40, 0.12);
  art(4.25, 4.443, "S", 0.90, 1.20, 1.50, 1, true, 0.40, 0.12);
  ac(2.945, 1.2, "E", 2.38);  // split AC high on the window wall, between the south wall and the left curtain, under the cove
  for (const y of [1.765, 3.225]) item(2.94, y, "E", p => { const m = mesh(curtainGeometry(0.45, CH), mat.curtain, p.g); m.position.set(0, CY, CZ); });
  item(2.94, 2.495, "E", p => { const m = mesh(curtainGeometry(1.41, CH - 0.01), mat.sheer, p.g); m.position.set(0, CY, SZ); });  // sheer behind, in the pocket

  // --- Master bedroom and bathroom: the same pieces in both plan versions, placed per version -----
  // King bed, built against its headboard wall: w wide, l long from the wall (headboard included),
  // headboard panels head wide in all (wider than the bed in Main and v9, inside the outline in v12).
  const bed = (w = 1.9, l = 2.15, head = 2.76) => p => {
    const h = w / 2, pitch = head / 3;
    for (const k of [-1, 0, 1]) p.box(k * pitch - pitch / 2 + 0.01, k * pitch + pitch / 2 - 0.01, 0.25, 1.25, 0, 0.1, mat.boucle, 0.04);
    p.box(-h, h, 0.06, 0.32, 0.08, l, mat.oakVeneer, 0.02);
    p.box(-h + 0.03, h - 0.03, 0.32, 0.56, 0.12, l - 0.05, mat.sheet, 0.06);
    p.box(-h + 0.01, h - 0.01, 0.5, 0.6, 0.85, l - 0.02, mat.linenSage, 0.04);
    p.box(-h, h, 0.54, 0.62, l - 0.6, l - 0.25, mat.boucle, 0.03);
    for (const [x, c, z, w] of [[-0.48, mat.sheet, 0.14, 0.3], [0.48, mat.sheet, 0.14, 0.3], [-0.45, mat.linenBlush, 0.3, 0.27], [0.45, mat.linenBlush, 0.3, 0.27], [0, mat.boucle, 0.42, 0.22]]) {
      const m = p.box(x - w, x + w, 0.56, 0.86 - (z > 0.4 ? 0.1 : 0), z, z + 0.16, c, 0.07);
      m.rotation.x = -0.25;
    }
    p.box(-h, h, 0.6, 0.63, l - 0.85, l - 0.5, mat.boucle, 0.01);
  };
  const nightstand = (w = 0.48, d = 0.42) => p => {  // w across, d deep
    p.box(-w / 2, w / 2, 0.22, 0.55, 0, d, mat.walnut);
    p.box(-w / 2 + 0.02, w / 2 - 0.02, 0.37, 0.374, d, d + 0.003, mat.grille);
    for (const [lx, lz] of [[-w / 2 + 0.04, 0.05], [w / 2 - 0.04, 0.05], [-w / 2 + 0.04, d - 0.05], [w / 2 - 0.04, d - 0.05]]) p.cyl(lx, lz, 0.014, 0, 0.22, mat.walnut, 6);
  };
  // Main's master bathroom (Karim, Dec 2026, designer's renders): blue and light grey tiles, blue vanity, brushed steel.
  const mb = version === "kareems-changes";
  // Item-local metre UVs (heights from the floor) for a tiled box, so its joints run level from the floor.
  const tiled = m => {
    const pos = m.geometry.attributes.position, nrm = m.geometry.attributes.normal, o = m.position, uv = [];
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i) + o.x, y = pos.getY(i) + o.y, z = pos.getZ(i) + o.z;
      const ax = Math.abs(nrm.getX(i)), ay = Math.abs(nrm.getY(i)), az = Math.abs(nrm.getZ(i));
      if (ax >= ay && ax >= az) uv.push(z, y);
      else if (ay >= az) uv.push(x, z);
      else uv.push(x, y);
    }
    m.geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    return m;
  };
  // centred: trough, mixer and mirror on the vanity's centreline (Nagham's Changes); otherwise 6 cm off it, as in the renders.
  // d: depth from the wall face; above: what hangs over the basin in place of the backlit mirror (Kareem's cabinet);
  // body: builds the floating body in place of the modelled one (Kareem's openable under-sink cabinet).
  const vanity = (w = 1.4, centred = false, d = 0.52, above = null, body = null) => p => {  // DWG vanity 0.51 deep, w long (1.40 in Main and v9), round basin
    const h = w / 2, c = centred ? 0 : 0.06, t = centred ? 0.2365 : h - 0.34, r = h - 0.14;
    if (mb) tiled(p.box(-h, h, 0, M.ceiling, 0, 0.02, mat.bathGrayTile));  // Main: grey tile, no oak battens (renders)
    else p.box(-h, h, 0, M.ceiling, 0, 0.02, mat.oakSlats);
    if (body) body(p, w, d);
    else p.model("models/mbath-vanity.glb", null, 0, 0.3, 0.02, { size: [w - 0.02, 0.56, d - 0.02] });  // from the renders
    p.box(-h + 0.02, h - 0.02, 0.27, 0.29, 0.05, d - 0.08, mat.ledStrip);
    p.box(c - t, c + t, 0.855, 0.862, 0.12, 0.42, mat.ceramic, 0.003);  // integrated trough
    p.box(c - 0.04, c + 0.04, 1.0, 1.06, 0.02, 0.06, mat.chrome);               // wall mixer
    p.box(centred ? -0.015 : 0.04, centred ? 0.015 : 0.07, 1.02, 1.04, 0.06, 0.2, mat.chrome);  // spout
    p.model("models/plant-vase.glb", null, centred ? -h + 0.16 : -h + 0.2, 0.86, 0.12, { height: 0.38, cross: true });
    if (above) return above(p);
    p.box(c - r, c + r, 1.15, 2.0, 0.02, 0.05, mat.ledStrip, 0.12);
    p.box(c - r + 0.03, c + r - 0.03, 1.18, 1.97, 0.03, 0.06, mat.mirror, 0.12);
  };
  // Mirrored medicine cabinet (Kareem's Changes), w wide from y0 to y1, hung on the 2 cm battens and 0.30 out from
  // them: an oak carcass with 25 cm clear inside, `shelves` glass shelves evenly spaced, and two mirrored leaves
  // hinged at the outer edges, meeting in the middle (opened `open` degrees; 0 = closed). A soft LED halo round the
  // edge on the battens and a strip under the front, onto the basin. Its own group, marked openable (interact.js):
  // the leaves swing out 105 degrees, clear of the side walls, to show the shelves.
  const medCabinet = (w = 0.8, y0 = 1.32, y1 = 2.07, shelves = 3, open = 0) => vanityPart => {
    const c = new THREE.Group(), p = part(c), leaves = [];
    vanityPart.g.add(c);
    const h = w / 2, t = 0.018;  // back on the battens, carcass front edge, board
    // Nagham (8 Dec 2026): her medicine cabinet is 15 cm from the finished tile face (2 cm off the wall line, z 0.02) to the door front (z 0.17):
    // 0.6 cm back panel + 12.5 cm inside to the carcass front + 1 mm gap + 1.4 cm door board + 0.4 cm mirror (doors 1.8 cm)
    const b = 0.02;  // back on the finished tile face
    const bt = OWN ? 0.006 : 0.012;  // back panel
    const f = OWN ? 0.151 : version === "karims-version" ? 0.185 : 0.285;
    const dg = OWN ? 0.001 : 0.003, d1 = OWN ? 0.014 : 0.026, d2 = OWN ? 0.018 : 0.032;  // leaf gap, board front, mirror front
    // Main (Dec 2026): a light cabinet, white inside and out, its leaves a clear silver mirror in a brushed steel edge.
    const carcass = mb ? mat.bathWhiteTop : mat.oakVeneer, edge = mb ? mat.brushedNickel : mat.oakVeneer, glass = mb ? mat.bathMirror : mat.mirror;
    p.box(-h - 0.02, h + 0.02, y0 - 0.02, y1 + 0.02, b, b + 0.006, mat.ledStrip, 0.02);  // halo
    p.box(-h, h, y0, y1, b, b + bt, mb ? mat.bathWhiteTop : honeyOak);                // back
    for (const s of [-1, 1]) p.box(s < 0 ? -h : h - t, s < 0 ? -h + t : h, y0, y1, b, f, carcass);  // sides
    for (const y of [y0, y1 - t]) p.box(-h, h, y, y + t, b, f, carcass);                    // bottom and top
    const bay = (y1 - y0 - 2 * t) / (shelves + 1);
    for (let k = 0; k <= shelves; k++) {
      const y = y0 + t + k * bay;  // the bottom, then each 8 mm glass shelf
      if (k) p.box(-h + t, h - t, y - 0.008, y, b + bt, f - 0.01, mat.clearGlass);
      p.model("models/mbath-bottles.glb", null, k % 2 ? 0.1 : -0.1, y, b + 0.05, { width: 0.3 });
    }
    p.box(-h + 0.03, h - 0.03, y0 - 0.006, y0, f - 0.05, f - 0.02, mat.ledStrip);           // under-cabinet strip
    for (const s of [-1, 1]) {  // leaves: 26 mm oak-edged board with a 6 mm mirror, 3 mm clear of the carcass
      const g = new THREE.Group(), q = part(g);
      g.position.set(s * h, 0, f + dg);
      g.rotation.y = s * open * Math.PI / 180;
      p.g.add(g);
      q.box(s < 0 ? 0 : -h + 0.0015, s < 0 ? h - 0.0015 : 0, y0, y1, 0, d1, edge);
      q.box(s < 0 ? 0.003 : -h + 0.0045, s < 0 ? h - 0.0045 : -0.003, y0 + 0.003, y1 - 0.003, d1, d2, glass);
      leaves.push({ obj: g, axis: "y", open: s * 105 * Math.PI / 180 });  // the same sign as `open`: free edges swing out (+z)
    }
    c.userData.openable = { id: "medicine-cabinet", label: "Medicine cabinet", leaves, anchor: new THREE.Vector3(0, (y0 + y1) / 2, f + 0.06),
      reach: 1.8, duration: 0.6 };
  };
  // Kareem's floating vanity body, w x d, 0.30 to the 0.86 counter, in place of the modelled one: a mid-oak carcass under a
  // pale oak counter, two handle-less doors hinged at the outer ends on their front corners (they meet the side walls
  // 1 cm off, so they stop at 88 degrees), marked openable (interact.js). Inside: an instant electric water heater flat on
  // the back panel left of the trap (as you face it: local -x), its hoses to angle valves and a socket beside it, and the trough's trap.
  const heaterVanity = (p0, w, d) => {
    const c = new THREE.Group(), p = part(c), leaves = [];
    p0.g.add(c);
    const H = w / 2 - 0.01, t = 0.018, F = d - 0.02, y0 = 0.3, y1 = 0.8;  // half width, board, carcass front, body
    let body = mat.oakVeneer.clone(); body.color.setRGB(0.78, 0.55, 0.36); body.clippingPlanes = mat.oakVeneer.clippingPlanes;
    if (mb) body = mat.bathVanityBlue;  // Main (Dec 2026, renders): deep blue lacquer under a porcelain-white top
    const white = mat.applianceWhite.clone(); white.roughness = 0.75; white.clippingPlanes = mat.applianceWhite.clippingPlanes;
    const top = mb ? mat.bathWhiteTop : mat.marbleTop;
    p.box(-H, H, y1, 0.86, 0.02, d, top);                                             // porcelain countertop (Edit AI)
    for (const s of [-1, 1]) p.box(s < 0 ? -H : H - t, s < 0 ? -H + t : H, y0, y1, 0.02, F, body);  // sides
    p.box(-H, H, y0, y0 + t, 0.02, F, body);                                          // bottom
    p.box(-H, H, y1 - t, y1, 0.02, F, body);                                          // top under the counter
    p.box(-H + t, H - t, y0 + t, y1 - t, 0.02, 0.032, honeyOak);                      // back, pale so the inside reads
    const B = 0.032;  // back panel face
    for (const s of [-1, 1]) {  // doors: 20 mm, meeting with a 3 mm gap
      const g = new THREE.Group(), q = part(g);
      g.position.set(s * H, 0, d);
      p.g.add(g);
      q.box(s < 0 ? 0 : -H + 0.0015, s < 0 ? H - 0.0015 : 0, y0, y1, -0.02, 0, body);
      leaves.push({ obj: g, axis: "y", open: s * 88 * Math.PI / 180 });  // the same sign as medCabinet's: free edges swing out (+z)
    }
    // An axis-aligned run of pipe or hose from a to b ([x, y, z]).
    const run = (a, b, r, m) => {
      const k = [0, 1, 2].find(i => a[i] !== b[i]), L = Math.abs(b[k] - a[k]);
      const o = p.cyl(0, 0, r, -L / 2, L / 2, m, 12);
      o.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
      if (k === 0) o.rotation.z = Math.PI / 2;
      if (k === 2) o.rotation.x = Math.PI / 2;
    };
    const path = (pts, r, m) => pts.slice(1).forEach((b, i) => run(pts[i], b, r, m));
    // Instant water heater (Purity / Cemsan SPEED 7.5 kW: 37 x 24 x 10.5 cm), back on the back panel left of the trap,
    // its face to the doors.
    const hx = -0.38, hy0 = 0.37, hy1 = 0.74, z1 = B + 0.105;
    p.box(hx - 0.12, hx + 0.12, hy0, hy1, B, z1, white, 0.012);
    p.box(hx - 0.06, hx + 0.06, 0.53, 0.66, z1, z1 + 0.004, mat.greyLacquer, 0.003);  // control panel
    const dial = p.cyl(0, 0, 0.022, -0.006, 0.006, mat.grille, 24);                   // temperature dial on the panel
    dial.position.set(hx, 0.6, z1 + 0.01);
    dial.rotation.x = Math.PI / 2;
    p.box(hx + 0.035, hx + 0.041, 0.548, 0.554, z1 + 0.004, z1 + 0.007, mat.downlight);  // power LED
    // Hoses from its bottom (cold in, hot out) to two angle valves on the back panel, to its right; nested, not crossing.
    for (const [hxx, vx, hy] of [[hx - 0.04, -0.12, 0.33], [hx + 0.04, -0.19, 0.35]]) {
      path([[hxx, hy0, 0.075], [hxx, hy, 0.075], [vx, hy, 0.075], [vx, 0.4, 0.075]], 0.006, mat.brushedNickel);
      run([vx, 0.42, B], [vx, 0.42, 0.075], 0.012, mat.chrome);                       // valve body
      p.cyl(vx, B + 0.003, 0.022, 0.417, 0.423, mat.chrome, 24).rotation.x = Math.PI / 2;  // rosette
      p.box(vx - 0.006, vx + 0.006, 0.432, 0.46, 0.05, 0.062, mat.chrome, 0.003);     // quarter-turn handle
      run([vx, 0.4, 0.075], [vx, 0.42, 0.075], 0.008, mat.chrome);
    }
    // White socket on the back panel right of the heater, its cable up off the top and across to it.
    p.box(-0.2, -0.12, 0.62, 0.7, B, B + 0.01, white, 0.004);
    for (const x of [-0.172, -0.148]) p.box(x - 0.003, x + 0.003, 0.655, 0.665, B + 0.01, B + 0.011, shadowGap);
    path([[hx + 0.08, hy1, 0.06], [hx + 0.08, 0.765, 0.06], [-0.16, 0.765, 0.06], [-0.16, 0.68, 0.06], [-0.16, 0.68, B + 0.012]],
      0.004, white);
    // Trough waste: tail down from the counter, a chrome bottle trap, and the arm back into the wall.
    run([0, y1 - t, 0.27], [0, 0.6, 0.27], 0.016, mat.chrome);
    p.cyl(0, 0.27, 0.032, 0.48, 0.62, mat.chrome, 24, 0.032);
    run([0, 0.57, 0.27], [0, 0.57, B], 0.016, mat.chrome);
    p.cyl(0, B + 0.003, 0.03, 0.564, 0.576, mat.chrome, 24).rotation.x = Math.PI / 2;
    // Under the 0.86 counter the inside can't be seen from standing eye height: opening it crouches you to 0.95, turned
    // a little towards the heater on the back.
    c.userData.openable = { id: "vanity-cabinet", label: "Vanity cabinet", leaves, anchor: new THREE.Vector3(0, (y0 + y1) / 2, d + 0.06),
      reach: 1.8, duration: 0.6, peek: 0.95, peekAt: new THREE.Vector3(-0.22, 0.5, 0.1) };
  };
  // DWG wardrobe w long. Default: smoked-glass sliding doors in a gypsum frame. `white`: plain white lacquer
  // leaves with a recessed vertical finger-pull between them (hidden handle), no walnut mullions.
  const wardrobe = (w, door = 1.04, white = false, tinted = false) => p => {
    const h = w / 2, n = Math.max(1, Math.round((w - 0.16) / door));
    p.box(-h, h, 0, M.ceiling, 0, 0.6, mat.whiteLacquer);
    if (tinted) {
      p.box(-h, h, 0, M.ceiling, 0.6, 0.625, mat.masterBronzeFrame);
      const span = (w - 0.08) / n;
      for (let k = 0; k < n; k++) {
        const x0 = -h + 0.04 + k * span;
        p.box(x0 + 0.012, x0 + span - 0.012, 0.045, M.ceiling - 0.045, 0.625, 0.645, mat.masterBronzeReflective);
      }
    } else if (white) {
      const span = (w - 0.16) / n, z0 = 0.6, z1 = 0.62;
      for (let k = 0; k < n; k++) {
        const x0 = -h + 0.08 + k * span, x1 = x0 + span;
        p.box(x0 + 0.002, x1 - 0.002, 0.08, 2.5, z0, z1, mat.whiteLacquer);  // leaf
      }
      for (let k = 1; k < n; k++) {  // recessed pull between leaves: a shallow dark groove, no protruding handle
        const x = -h + 0.08 + k * span;
        p.box(x - 0.007, x + 0.007, 0.35, 1.85, z1 - 0.014, z1, mat.walnut);
      }
    } else {
      p.box(-h + 0.08, h - 0.08, 0.08, 2.5, 0.6, 0.62, mat.bronzeGlass);
      for (let k = 0; k <= n; k++) {
        const x = -h + 0.08 + k * (w - 0.16) / n;
        p.box(x - 0.015, x + 0.015, 0.08, 2.5, 0.62, 0.635, mat.walnut);
      }
    }
  };
  // Plain wall-mounted bidet mixer (no hose or spray gun): round body out from the wall, lever on top, short spout
  // down. Body centre at height y, x across, mounted on the face at z.
  const bidetMixer = (p, x, y, z, metal) => {
    p.cyl(x, z + 0.005, 0.03, y - 0.005, y + 0.005, metal, 32).rotation.x = Math.PI / 2;  // rosette
    p.cyl(x, z + 0.045, 0.025, y - 0.035, y + 0.035, metal, 32).rotation.x = Math.PI / 2;  // body, 7 cm out
    p.box(x - 0.005, x + 0.005, y + 0.022, y + 0.032, z + 0.03, z + 0.1, metal, 0.004);   // lever, pointing out
    p.cyl(x, z + 0.06, 0.007, y - 0.13, y - 0.02, metal, 16);                              // spout, 11 cm down
  };
  const wc = (x0, x1, cabinet, o = {}) => p => {  // wall-hung WC on a slatted wall and ledge running x0..x1, cabinet above
    const d = o.box ?? 0.2, b1 = o.boxTo ?? x1;  // flush-box (ledge) depth from the wall; the box and cabinet end at b1
    p.box(x0, x1, 0, M.ceiling, 0, 0.02, mat.oakSlats);
    p.box(x0, b1, 0, 1.1, 0.02, d, mat.oakSlats);
    p.model("models/wc-wallhung.glb", mat.ceramic, 0, 0.1, d, o.pan ? { size: o.pan } : {});
    bidetMixer(p, -0.3, 0.55, d, mat.chrome);  // on the ledge front, shower side (where the spray gun was), chrome like the master taps
    p.box(-0.12, 0.12, 1.0, 1.08, d, d + 0.01, mat.brass);
    if (cabinet) {
      const c = o.box ? d : 0.32;  // a deep flush box takes a cabinet flush with its front
      const [c0, c1] = o.cab ?? [1.65, 2.45];  // cabinet bottom and top
      if (version !== "shifted-bedroom") {
        p.box(x0, b1, c0, c1, 0, c, mat.oakVeneer);
        p.box(x0 + 0.02, b1 - 0.02, c0 - 0.03, c0 - 0.01, 0.02, c - 0.02, mat.ledStrip);
      }
    }
  };
  const towelRail = p => {  // Main: unheated towel rail with a hanging towel, clear of the vanity top
    p.model("models/mbath-towel-rail.glb", mat.brushedNickel, 0, 0.95, 0.0);
    p.model("models/mbath-towel.glb", mat.sheet, 0, 0.95, 0.0);
  };
  const showerWall = p => {  // lit niche shelves and a fold-down teak seat
    for (const y of [1.05, 1.45]) {
      p.box(-0.38, 0.38, y - 0.02, y, 0, 0.16, mat.stoneWall);
      p.box(-0.38, 0.38, y + 0.3, y + 0.31, 0, 0.12, mat.ledStrip);
      p.model("models/mbath-bottles.glb", null, 0, y, 0.02, { width: 0.7 });
    }
    p.model("models/mbath-seat-teak.glb", mat.oakVeneer, 0, 0.42, 0.0);
    p.model("models/mbath-seat-brackets.glb", mat.brushedNickel, 0, 0.42, 0.0);
  };
  const rainHead = p => {
    p.cyl(0, 0.38, 0.12, 2.18, 2.2, mat.chrome, 24);
    p.box(-0.01, 0.01, 2.2, M.ceiling, 0.37, 0.39, mat.chrome);
  };

  if (version === "bigger-bedroom") {
    // Bigger Master Bedroom (master-bed-v9.dwg): the bathroom wall moves 0.8 m east, the bed turns to
    // the window wall, and the suite lobby becomes the bathroom's vanity end, entered from the bedroom.
    item(3.185, 9.015, "S", bed());  // DWG bed outline, headboard on the north wall
    for (const x of [2.02, 4.35]) {  // DWG bedside tables
      item(x, 9.015, "S", nightstand());
      pendant(x, 8.83, 1.15);
    }
    rug(1.905, 6.453, 4.465, 8.503);  // DWG rug
    item(2.395, 9.02, "S", p => {  // sheer in the reveal of the window over the bed (as rendered)
      const m = mesh(curtainGeometry(1.1, 1.15), mat.sheer, p.g); m.position.set(0, 1.5, -0.06);
    });
    item(6.245, 6.363, "W", vanity());                // DWG vanity on the east wall, by the door
    item(6.245, 7.3, "W", wc(-0.69, 0.23, false));    // WC between the vanity and the shower
    item(5.015, 7.35, "E", towelRail);                // on the bedroom wall, opposite the WC
    item(6.245, 8.62, "W", showerWall);
    item(5.25, 9.02, "S", rainHead);                  // the shower opening stays open to the ceiling, as rendered
  } else if (version === "shifted-bedroom" || version === "naghams-changes" || ["kareems-changes", "karims-version"].includes(version)) {  // Nagham's Changes: a copy of it for now
    // Shifted Bedroom (master-v12.dwg): the bathroom moves to the west end, the bed's headboard goes on
    // its partition, the wardrobe runs along the kitchen wall and a desk sits on the south wall.
    // Nagham's Changes: the bathroom partition (the headboard wall) sits 14 cm further east, so the bed and
    // bedside tables do too (bed foot 1.40 from the wardrobe).
    const NC = version === "naghams-changes" || ["kareems-changes", "karims-version"].includes(version), hb = version === "kareems-changes" ? 2.349 : NC ? 2.299 : 2.159;
    item(hb, 7.51, "E", bed(2.0, 1.991, 2.0));  // Main 29 Nov 2026 (Karim): bed 2.00 wide (was 2.10) x 1.99 long, centred on the 3.02 wall
    for (const y of [6.2498, 8.7701]) {  // bedside tables 0.50 wide (was 0.47) x 0.52 deep, in the corners either side of the bed
      item(hb, y, "E", nightstand(0.50, 0.516));
      pendant(hb + 0.181, y, 1.15);
    }
    if (version !== "kareems-changes") art(hb + 0.003, 7.511, "E", 1.6, 0.95, 1.85, 0);  // Main: no artwork or picture light above the bed.
    for (const x of [3.343, 4.853]) item(x, 9.02, "S", p => {  // curtains either side of the window, up into the pocket
      const m = mesh(curtainGeometry(0.45, CH), mat.curtain, p.g); m.position.set(0, CY, CZ);
    });
    item(4.098, 9.02, "S", p => { const m = mesh(curtainGeometry(1.46, CH - 0.01), mat.sheer, p.g); m.position.set(0, CY, SZ); });  // sheer behind
    // Main's bedroom-door and vanity switches are modelled from electrical-kareems-changes.json.
    // Kareem's Changes: white lacquer sliding doors with recessed hidden pulls (other versions keep smoked glass).
    item(6.367, 7.336, "W", wardrobe(3.36, 1.04, ["kareems-changes", "karims-version"].includes(version), ["kareems-changes", "karims-version"].includes(version)));  // DWG wardrobe on the kitchen wall
    item(1.564, 4.55, "N", wardrobe(1.895, 0.45, ["kareems-changes", "karims-version"].includes(version)));  // DWG wardrobe on the south wall, 20 cm shorter for the dresser: four ~43 cm sliding doors
    item(0.556, 5.561, "E", wardrobe(0.872, 1.04, ["kareems-changes", "karims-version"].includes(version)));  // DWG cupboard by the bathroom door (0.87 long, its end overlaps the south wardrobe front as drawn)
    // DWG dresser 2.00 x 0.45 x 0.75, east end on the lobby wall. Facing it (local -x = east = your left): three
    // drawers under a lit open shelf column, knee space with one shallow drawer and a pouf, fluted cabinet with a
    // glass-topped jewellery tray. Walnut body, pale oak top; backlit pebble mirror over the knee space.
    item(3.517, 4.55, "N", p => {
      const front = (x0, x1, y0, y1) => {  // drawer front with a slim brass pull
        p.box(x0 + 0.002, x1 - 0.002, y0 + 0.002, y1 - 0.002, 0.43, 0.45, mat.walnut);
        p.box((x0 + x1) / 2 - 0.06, (x0 + x1) / 2 + 0.06, y1 - 0.03, y1 - 0.02, 0.45, 0.46, mat.brass);
      };
      for (const [x0, x1] of [[-0.98, -0.52], [0.42, 0.98]]) p.box(x0, x1, 0, 0.05, 0.02, 0.4, shadowGap);  // recessed plinths
      p.box(-1, -0.5, 0.05, 0.72, 0, 0.43, mat.walnut);              // drawer stack carcass
      for (let k = 0; k < 3; k++) front(-1, -0.5, 0.05 + k * 0.2233, 0.05 + (k + 1) * 0.2233);
      p.box(-0.5, 0.4, 0, 0.62, 0, 0.02, mat.walnut);                // knee space back panel
      p.box(-0.5, 0.4, 0.62, 0.72, 0, 0.43, mat.walnut);             // shallow drawer over the knee space
      front(-0.5, 0.4, 0.62, 0.72);
      p.box(0.4, 1, 0.05, 0.6, 0, 0.43, mat.walnut);                 // fluted cabinet
      for (let x = 0.42; x < 0.975; x += 0.025) p.box(x, x + 0.02, 0.07, 0.58, 0.43, 0.45, mat.walnut, 0.008);
      p.box(0.4, 1, 0.6, 0.72, 0, 0.02, mat.walnut);                 // jewellery tray: walnut sides, oak lining, glass front
      for (const x of [0.4, 0.98]) p.box(x, x + 0.02, 0.6, 0.72, 0, 0.45, mat.walnut);
      p.box(0.42, 0.98, 0.6, 0.62, 0.02, 0.45, honeyOak);
      p.box(0.43, 0.97, 0.705, 0.715, 0.03, 0.05, mat.ledStrip);
      for (let x = 0.47; x < 0.95; x += 0.08) p.box(x, x + 0.04, 0.62, 0.635, 0.12, 0.3, mat.brass, 0.005);  // jewellery
      p.box(0.42, 0.98, 0.6, 0.72, 0.44, 0.45, mat.clearGlass);
      p.box(-1, 0.45, 0.72, 0.75, 0, 0.45, mat.oakVeneer);            // pale oak top, glass over the tray
      p.box(0.95, 1, 0.72, 0.75, 0, 0.45, mat.oakVeneer);
      p.box(0.45, 0.95, 0.72, 0.75, 0, 0.05, mat.oakVeneer);
      p.box(0.45, 0.95, 0.72, 0.75, 0.4, 0.45, mat.oakVeneer);
      p.box(0.45, 0.95, 0.735, 0.745, 0.05, 0.4, mat.clearGlass);
      // Open shelf column on the drawer stack, 0.32 wide x 0.30 deep, counter to 2.45: walnut frame, oak lining, lit shelves
      p.box(-1, -0.68, 0.75, 2.45, 0, 0.01, honeyOak);
      for (const x of [-1, -0.7]) p.box(x, x + 0.02, 0.75, 2.45, 0, 0.3, mat.walnut);
      p.box(-1, -0.68, 2.43, 2.45, 0, 0.3, mat.walnut);
      for (const y of [1.09, 1.43, 1.77, 2.11]) p.box(-0.98, -0.7, y - 0.02, y, 0.01, 0.3, mat.walnut);
      for (const y of [1.07, 1.41, 1.75, 2.09, 2.43]) p.box(-0.97, -0.71, y - 0.012, y - 0.002, 0.24, 0.26, mat.ledStrip);
      p.model("models/mbath-bottles.glb", null, -0.84, 0.75, 0.04, { width: 0.24 });
      p.model("models/mbath-bottles.glb", null, -0.84, 1.43, 0.04, { width: 0.22 });
      p.model("models/plant-vase.glb", null, -0.84, 1.77, 0.08, { height: 0.3, cross: true });
      p.model("models/plant-vase.glb", null, -0.58, 0.75, 0.1, { height: 0.4, cross: true });  // on the top, by the column
      p.model("models/mbath-bottles.glb", null, 0.62, 0.75, 0.06, { width: 0.28 });
      p.pebble(["kareems-changes", "karims-version"].includes(version) || version === "naghams-changes" ? 0.16265 : -0.05, 1.35, 1.1, 0.75, 0.012, mat.mirror, true);   // 1.10 wide x 0.75 tall, 0.98 to 1.73; centred between wardrobe edge and shelf column edge
      p.cyl(-0.05, 0.25, 0.225, 0, 0.43, mat.boucle, 32);           // pouf 45 x 45, pushed in to 2.5 cm off the back panel
      p.cyl(-0.05, 0.25, 0.215, 0.43, 0.45, mat.boucle, 32, 0.225);
    });
    ac(["kareems-changes", "karims-version"].includes(version) ? 3.35435 : 3.332, 4.475, "N");  // aligned with mirror between wardrobe and shelf column
    if (NC) {
    const champagne = mat.brass.clone(); champagne.color.setRGB(0.78, 0.67, 0.51); champagne.roughness = 0.5;  // brushed champagne bronze
    champagne.clippingPlanes = mat.brass.clippingPlanes;
    const steel = mb ? mat.brushedNickel : mat.chrome;  // Main (Dec 2026, renders): brushed steel shower set and screen frame
    const glassEdge = mat.clearGlass.clone(); glassEdge.color.setHex(0x8fc9ae); glassEdge.opacity = 0.7;
    const shelfGlass = mat.clearGlass.clone(); shelfGlass.opacity = 0.32;  // Nagham's glass shelves
    // Main, Dec 2026 (Karim, designer's renders): his own tiles. Blue behind the WC and all round the shower, light grey
    // marble on the vanity, door and east walls and the whole floor. index.html lines every bathroom in the shared stone
    // and floors every wet room in it (guest bath, laundry too), so this room's own lining and floor are swapped here: the
    // lining's faces are split, blue in the shower (west of x 1.45, north of the niche partition's middle, bar its east
    // end, which faces the WC) and on a north wall face, grey elsewhere.
    if (mb) {
      const rings = M.floor.filter(f => f.room === "TOILET 1").map(f => f.outer);
      const xs = rings.flat().map(q => q[0]), ys = rings.flat().map(q => q[1]);
      const inBath = o => {
        const b = new THREE.Box3().setFromObject(o);
        return b.min.x > Math.min(...xs) - 0.03 && b.max.x < Math.max(...xs) + 0.03 && -b.max.z > Math.min(...ys) - 0.03 && -b.min.z < Math.max(...ys) + 0.03;
      };
      const blue = (x, y, nx, ny) => (x < 1.45 && y > 7.33 && !(nx > 0.5 && y < 7.53)) || (ny < -0.5 && y > 8.85);
      for (const o of rings.length ? [...scene.children] : []) {
        if (!o.isMesh || !inBath(o)) continue;
        if (o.material === mat.stoneWall && o.geometry.type === "ExtrudeGeometry") {
          o.geometry = splitLining(o.geometry, o.position.y, blue);
          o.material = [mat.bathGrayTile, mat.bathBlueTile];
        } else if (o.geometry.type === "ShapeGeometry" && o.material.map && o.material.map === mat.stone.map) {
          const fm = mat.bathGrayTile.clone();  // fades in with the room, as index.html's own floors
          Object.assign(fm, { clippingPlanes: null, transparent: true, opacity: o.material.opacity });
          o.material.dispose();
          o.material = fm;
        }
      }
    }
    // Main, 31 Oct 2026 (Karim): shower 1.35 deep (build-out face to partition) x 0.785 clear, partition 0.225 (the
    // leftover 2.5 cm of the 2.675 run went into it, so the vanity zone is exactly 1.10), vanity 1.10, WC bay 0.83.
    // The notes below give the older sizes (shower 0.84 x 1.29, partition 0.20, vanity 1.185, WC bay 0.776).
    // Nagham's Changes en-suite (DWG): shower in the north-west corner, 0.84 wide x 1.29 deep in front of a 0.21
    // solid build-out on the north wall (burying the column) that carries the concealed mixer, rain arm and hand
    // shower; a 20 cm solid partition (stone-lined, with one wide shelf niche) between it and the basin, and a 2 cm
    // clear glass panel (with its channel) 0.69 long from the build-out face to 0.90 from the north wall, leaving a
    // 0.60 walk-in gap. Fold-up teak seat on the west wall by the partition. WC bay 0.776 wide on the north wall: a
    // concealed-cistern build-out 0.30 deep across the bay, 1.12 high under the 0.60 x 0.60 frosted window (sill 1.50, head 2.10,
    // build --window),
    // porcelain-clad with a porcelain top ledge and a flush plate; wall-hung pan 0.54 long, centred.
    // Vanity 1.153 on the west wall, from its old south end to the partition, bowl centred.
    // Kareem's Changes: the bathroom door sits 0.16 further east, so the vanity runs the whole wall (1.185, south wall
    // to the partition) and is 0.60 deep; the backlit mirror becomes a 0.80 x 0.75 mirrored medicine cabinet, 0.30
    // out from the battens, bottom 1.32 (0.46 over the counter), three glass shelves, all centred on the bowl.
    if (OWN) item(0.5856, 6.6876, "E", vanity(1.105, true, 0.6, medCabinet(), heaterVanity));  // Nagham (8 Dec 2026): niche partition 0.38 -> 0.28 (vanity-side face y 7.1401 -> 7.2401), vanity 1.005 -> 1.105 into it; basin and medicine cabinet are centred on the vanity, so they move 5 cm north with it
    else if (version === "kareems-changes") item(0.5856, 6.6376, "E", vanity(1.005, true, 0.6, medCabinet(), heaterVanity));  // Main 29 Nov 2026 (engineer): bath 160.6 x 280.5, vanity 1.005, south wall to the partition: centre DWG y -114.9756
    else if (version === "karims-version") item(0.556, 6.6851, "E", vanity(1.1, true, 0.6, medCabinet(), heaterVanity));  // 1.10, south wall to the partition: centre DWG y -114.9281
    else item(0.556, 6.7435, "E", vanity(1.153, true));  // centre DWG y -114.8697, bowl, mixer and mirror on it
    item(1.7762, version === "kareems-changes" ? 8.9401 : 9.0201, "S", p => {  // Main 29 Nov 2026: north wall 8 cm in (bath 280.5 long). WC bay 1.3615..2.1915 = 0.83; Main: east edge +5 cm with the partition (1.3615..2.2415 = 0.88). Pan, plate and window stay (o).
      // Main 16 Nov (Nagham): the partition is back at Karim's 9 Nov x 2.2415-2.3515 (now in the DXF too, so a rebuild keeps it);
      // the concealed-cistern ledge ends exactly on its west face.
      const h = 0.4153, d = 0.3, top = 1.12, o = 0.0275;
      const east = version === "kareems-changes" ? h + 0.05 : h;                   // to the partition face (x 2.2415)
      const tile = mb ? mat.bathBlueTile : mat.stoneWall, wall = (...a) => (mb ? tiled(p.box(...a, tile)) : p.box(...a, tile));
      wall(-h, east, 0, top - 0.02, 0, d - 0.01);                                   // framed build-out, tiled
      p.box(-h, east, top - 0.02, top, 0, d, mb ? mat.bathWhiteTop : mat.stoneWall, 0.004);  // porcelain top ledge (Main: white)
      p.box(o - 0.12, o + 0.12, 0.92, 1.08, d - 0.01, d, mb ? mat.brushedNickel : mat.brass, 0.005);  // flush plate on the face
      p.model("models/wc-wallhung.glb", mat.ceramic, o, 0.1, d, { size: [0.36, 0.33, 0.54] });  // pan 0.54 long, as the DWG block, under the window
      bidetMixer(p, o - 0.3, 0.55, d, mat.chrome);
      wall(o - 0.335, o + 0.335, top, 1.5, 0, 0.01);                               // porcelain under the window (0.60 + 3 cm reveals), ledge to sill
      if (mb) {  // Main: the blue on up the wall either side of the window and over it to the ceiling (the reveal stays plain)
        for (const [x0, x1] of [[-h, o - 0.335], [o + 0.335, east]]) wall(x0, x1, top, 2.1, 0, 0.01);
        wall(-h, east, 2.1, M.ceiling, 0, 0.01);
      }
    });
    item(1.3509, 8.8101, "S", p => {  // DWG glass: 2 cm with its channel, from the shower build-out face to 0.90 from the north wall, 2.00 tall
      p.box(-0.005, 0.005, 0.01, 2.0, 0, 0.69, mat.clearGlass);
      p.box(-0.01, 0.01, 0, 2.0, 0, 0.02, steel);
      p.box(-0.01, 0.01, 0, 0.01, 0, 0.69, steel);
    });
    if (OWN) {  // Nagham (8 Dec 2026): shower north build-out ends at the glass divider (east glass face x 1.3559, model jog moved there);
      // tiled returns on the untiled plaster beside the window: east-wall north end (grey, continuing the east wall),
      // the two window jambs in the reveal and the pier faces beside the window (blue, continuing the WC-bay wall).
      const prof = steel.clone(); prof.color.setRGB(0.86, 0.87, 0.88); prof.metalness = 1; prof.roughness = 0.28;
      item(0, 0, "S", q => {
        // new east end face of the shower build-out, x 1.3549-1.3569, from its south face back to the WC-bay wall face
        tiled(q.box(1.3549, 1.3569, 0, M.ceiling, -8.9311, -8.8051, mat.bathBlueTile));
        // east wall: the north end of the grey lining (skin stops at y 8.8201), on the lining face x 2.1765
        tiled(q.box(2.1745, 2.1763, 0, M.ceiling, -8.9361, -8.6401, mat.bathGrayTile));
        // window jambs in the reveal (west x 1.4737, east x 2.1337), full height, blue
        tiled(q.box(1.4739, 1.4757, 0, M.ceiling, -9.2704, -8.9381, mat.bathBlueTile));
        tiled(q.box(2.1317, 2.1335, 0, M.ceiling, -9.2704, -8.9381, mat.bathBlueTile));
        // north-wall pier faces beside the window (y 8.9401), west x 1.4159-1.4697 and east x 2.1377-2.1765, blue
        tiled(q.box(1.4159, 1.4697, 0, M.ceiling, -8.9399, -8.9381, mat.bathBlueTile));
        tiled(q.box(2.1377, 2.1765, 0, M.ceiling, -8.9399, -8.9381, mat.bathBlueTile));
        // stainless tile-edge profile on the outside corner of the new build-out end (south-east corner)
        q.box(1.3449, 1.3569, 0, M.ceiling, -8.8051, -8.8031, prof);
        q.box(1.3549, 1.3569, 0, M.ceiling, -8.8171, -8.8051, prof);
      });
    }
    // Towel rail on the east wall, 0.29 south of the pan front (DWG y -113.725..-114.175), and three
    // champagne-bronze towel hooks at 1.30 on the 0.61 of plain wall between it and the open door leaf.
    // Main 16 Nov (Nagham): on the partition's west face, x 2.2415 (wall 2.2415-2.3515, Karim's 9 Nov position, restored in the DXF).
    // Nagham (8 Dec 2026): in her version the rail and hooks sit on the east wall face x 2.1915 (they were 5 cm inside the wall, on x 2.2415).
    const partitionW = OWN ? 2.1915 : version === "kareems-changes" ? 2.2415 : 2.192;  // west face of the bedroom partition
    if (version === "kareems-changes") named(item(partitionW, 7.6632, "W", towelRail), "electric heated towel rail")  // Karim 17 Nov 2026: heated; power-towel-rail behind it;
    else item(2.192, 7.6632, "W", towelRail);
    // Kareem's (Nagham call, 25 Oct): hooks raised 15 cm, to 1.45.
    const hk = ["kareems-changes", "karims-version"].includes(version) ? 0.15 : 0;
    for (const y of [-114.33, -114.48, -114.63]) item(partitionW, y + 121.6132, "W", p => {
      p.cyl(0, 0.014, 0.018, 1.296 + hk, 1.304 + hk, champagne, 32).rotation.x = Math.PI / 2;  // rosette on the lining
      p.cyl(0, 0.045, 0.006, 1.27 + hk, 1.33 + hk, champagne, 16).rotation.x = Math.PI / 2;    // arm, 6 cm out
      p.cyl(0, 0.075, 0.009, 1.3 + hk, 1.325 + hk, champagne, 16);                              // upturned tip
    });
    // Niche in the shower face of the 0.20 solid partition (DWG dashed), centred on the 0.84 width: cut 0.70 wide x
    // 0.15 deep rough (0.05 of wall left behind it on the vanity side), finished 0.67 x 0.135 in porcelain. Three
    // 4 cm porcelain slab shelves with 25.5 cm clear: finished floors 0.895 / 1.19 / 1.485, niche top 1.74, a warm
    // LED under each top. The model carves the rough slot full height (build --cut); the 1 cm stone lining plus
    // 5 mm porcelain here finish it, and porcelain fills it below, between and above (5 mm into the lining).
    item(OWN ? 1.00545 : version === "kareems-changes" ? 0.96325 : 0.9485, 7.4601, "N", p => {  // Main 29 Nov 2026: west wall 2.96 cm in, niche stays centred. Main 31 Oct: centred on the 0.785 shower, partition face 6 cm south
      const floors = [0.895, 1.19, 1.485], top = 1.74, t = 0.04, w = 0.335, d = 0.135, D = 0.155;
      // Main (Dec 2026, renders): its face on the shower wall blue, inside (floors, shelves, sides, back) light grey.
      const inner = mb ? mat.bathGrayTile : mat.stoneWall, face = mb ? [inner, inner, inner, inner, mat.bathBlueTile, inner] : inner;
      const box = (...a) => (mb ? tiled(p.box(...a)) : p.box(...a));
      const LI = OWN ? 0.002 : 0;  // Nagham (8 Dec 2026): her side and back linings sit 2 mm into the niche, in front of the wall skin's own niche faces
      // (west inner x 0.6704 and back y 7.3251 grey, east inner x 1.3404 BLUE): no coplanar pair, and both sides light grey.
      const ZF = OWN ? 0.075 : 0;  // 7.5351: the finished shower face of the partition (the wall skin sits 1 cm in front of the DXF face 7.5201)  // Nagham (8 Dec 2026): the slot is carved full height, so fill it out to the partition's shower face (y 7.525) above and below the niche: wall flush, only the opening recessed
      box(-w - 0.02, w + 0.02, 0, floors[0], -D, ZF, face);                                   // solid below the first floor
      if (OWN) {  // Nagham (8 Dec 2026): the two shelf dividers are 1 cm clear glass (slight green tint, greener edge), top faces kept at 1.19 / 1.485
        for (const y of floors.slice(1)) {
          p.box(-w + LI, w - LI, y - 0.01, y, -d + 0.005, 0.058, shelfGlass);
          p.box(-w + LI, w - LI, y - 0.01, y, 0.05, 0.058, glassEdge);                                   // green-tinted front edge
        }
      } else for (const y of floors.slice(1)) box(-w - 0.02, w + 0.02, y - t, y, -D, 0, inner);  // slab shelves
      box(-w - 0.02, w + 0.02, top, M.ceiling, -D, ZF, face);                                 // above the top
      for (const x of [-1, 1]) box(x < 0 ? -w - 0.02 : w - LI, x < 0 ? -w + LI : w + 0.02, floors[0], top, -D, ZF, face);  // side linings to 0.67 (Nagham: out to the shower face, so the frame sits on a flush wall)
      box(-w + LI, w - LI, floors[0], top, -D, -d + LI, inner);                               // back lining to 0.135
      for (const y of [...floors.slice(1).map(y => y - (OWN ? 0.01 : t)), top]) p.box(-w + 0.03, w - 0.03, y - 0.015, y - 0.005, -d + 0.02, -d + 0.04, mat.ledStrip);
      if (OWN) {  // Nagham (8 Dec 2026): warm LED down both inside sides, a 1.2 cm brushed-steel frame round the opening, and full-height steel corner profiles
        for (const x of [-1, 1]) {  // side strips, just inside the side linings, near the back
          const a = x < 0 ? -w + LI : w - LI - 0.008, b = x < 0 ? -w + LI + 0.008 : w - LI;  // on the (2 mm proud) side lining
          p.box(a, b, floors[0] + 0.02, top - 0.02, -d + 0.012, -d + 0.022, mat.ledStrip);
        }
        const F0 = 0.075, F1 = 0.0765, fw = 0.015;  // finished shower face y 7.5351, frame 1.5 mm proud, 1.5 cm face
        // Nagham (8 Dec 2026): the frame reads as a light silver brushed-stainless picture frame, continuous mitred rectangle tight round the opening
        const frameSteel = steel.clone(); frameSteel.color.setRGB(0.86, 0.87, 0.88); frameSteel.metalness = 1; frameSteel.roughness = 0.28;
        const yb = floors[0], yt = top;
        // Nagham (8 Dec 2026): flat picture frame on the shower face only, 1.5 mm proud. Its earlier 2 cm return into the recess
        // put steel faces coplanar with the side linings and the sill / head (z-fighting flicker), so the return is gone.
        p.box(-w - fw, -w, yb - fw, yt + fw, F0, F1, frameSteel);          // left jamb
        p.box(w, w + fw, yb - fw, yt + fw, F0, F1, frameSteel);            // right jamb
        p.box(-w - fw, w + fw, yt, yt + fw, F0, F1, frameSteel);           // head
        p.box(-w - fw, w + fw, yb - fw, yb, F0, F1, frameSteel);           // sill
        // Corner profiles at the two ends of this partition's shower face: west x 0.590 (meets the west wall), east x 1.421
        // (local +x of this north-facing item points west, so local x = centre 1.00545 - plan x)
        const cx = 1.00545, wl = cx - 0.5897, er = cx - 1.4209, cw = 0.012;
        // Nagham (8 Dec 2026): full-height stainless tile-edge profiles, 1.2 cm legs, 2 mm proud, in the light silver of the niche frame
        const cp = 0.002;
        p.box(wl - cw, wl, 0, M.ceiling, F0, F0 + cp, frameSteel);               // west x 0.590: leg on the shower face
        p.box(wl - cp, wl, 0, M.ceiling, F0, F0 + cw, frameSteel);               // west: leg on the west-wall return (runs north into the shower)
        p.box(er, er + cw, 0, M.ceiling, F0, F0 + cp, frameSteel);               // east x 1.421: leg on the shower face
        p.box(er, er + cp, 0, M.ceiling, F0 - cw, F0, frameSteel);               // east: leg on the east end return (runs south, the partition's end face)
      }
      for (const [x, y] of [[-0.18, floors[0]], [0.16, floors[1]], [-0.1, floors[2]]]) p.model("models/mbath-bottles.glb", null, x, y, -d + 0.03, { width: 0.2 });
    });
    // Shower set on the 0.21 north build-out face: concealed thermostatic mixer and diverter on the shower's
    // centreline (east of the column, where the build-out is a full 0.21 deep), rain arm 0.42 out, and the
    // hand-shower outlet and holder at the west end, in front of the buried column.
    item(version === "kareems-changes" ? 0.96325 : 0.9485, 8.8101, "S", p => {
      p.cyl(0, 0.03, 0.075, 1.0, 1.02, steel, 32).rotation.x = Math.PI / 2;  // thermostatic mixer
      p.cyl(0, 0.045, 0.03, 1.0, 1.07, steel, 24).rotation.x = Math.PI / 2;
      p.cyl(0, 0.03, 0.06, 1.2, 1.22, steel, 32).rotation.x = Math.PI / 2;    // 3-way diverter
      p.cyl(0, 0.045, 0.025, 1.2, 1.26, steel, 24).rotation.x = Math.PI / 2;
      p.box(-0.02, 0.02, 2.1, 2.14, 0, 0.42, steel);                            // concealed riser, wall arm 0.42 out
      p.cyl(0, 0.42, 0.13, 2.08, 2.1, steel, 32);                                // rain head
      const hx = -0.28;                                                          // hand shower, west end (column zone)
      p.cyl(hx, 0.01, 0.022, 0.91, 0.93, steel, 24).rotation.x = Math.PI / 2;
      p.box(hx - 0.008, hx + 0.008, 0.905, 0.935, 0.01, 0.043, steel);
      p.cyl(hx, 0.035, 0.008, 0.87, 0.92, steel, 12);
      p.cyl(hx, 0.01, 0.025, 1.07, 1.09, steel, 24).rotation.x = Math.PI / 2;
      p.box(hx - 0.008, hx + 0.008, 1.07, 1.09, 0.01, 0.045, steel);
      p.cyl(hx, 0.045, 0.016, 1.06, 1.1, steel, 16);
      p.cyl(hx, 0.045, 0.011, 0.97, 1.25, steel, 16);
      p.cyl(hx, 0.045, 0.015, 1.22, 1.27, steel, 24);
    });
    // Fold-up shower seat on the west wall (DWG dashed), shown open: 0.45 along the wall from 0.05 off the
    // partition face, 0.35 deep, top 0.45; teak-tone slats on brushed champagne-bronze brackets.
    item(version === "kareems-changes" ? 0.5856 : 0.556, 7.7351, "E", p => {
      const teak = mat.oakVeneer.clone(); teak.color.setRGB(0.85, 0.58, 0.36); teak.clippingPlanes = mat.oakVeneer.clippingPlanes;
      for (let k = 0; k < 5; k++) { const z0 = 0.01 + k * 0.068; p.box(-0.225, 0.225, 0.42, 0.45, z0, z0 + 0.058, teak, 0.004); }  // slats
      const bracket = mb ? steel : champagne;  // Main (Dec 2026): brushed steel, as the renders
      for (const x of [-0.19, 0.19]) {
        p.box(x - 0.012, x + 0.012, 0.25, 0.42, 0, 0.012, bracket);                  // wall plate
        p.box(x - 0.012, x + 0.012, 0.405, 0.42, 0, 0.33, bracket);                  // arm under the slats
        p.box(x - 0.008, x + 0.008, 0.33, 0.345, 0.15 - 0.165, 0.15 + 0.165, bracket).rotation.x = -Math.atan2(0.135, 0.3);  // stay, wall 0.27 to arm end 0.405
      }
    });
    } else {
    // Master bathroom: vanity and WC on the west wall, shower at the north end behind a glass screen
    item(0.556, 6.68, "E", vanity(1.03));             // DWG vanity 0.52 x 1.03
    item(0.556, 7.58, "E", wc(-0.387, 0.416, true, { box: 0.34, pan: [0.36, 0.33, 0.47], cab: [1.4, 2.2] }));  // flush box 34 deep to 1.10; cabinet 1.40-2.20 flush above (30 cm inside, shelves 1.67 and 1.93), vanity to partition; pan 36 x 47 as the DWG block
    item(2.052, 7.113, "W", towelRail);               // east wall south of the WC, clear of the open door leaf and the shower entry
    // Shower (DWG): 1.22 wide x 0.92 deep behind a 10 cm partition on the west, open 0.61 entry on the east. The back
    // (west) wall is built out 28 cm, flush with the column's inner face, from the column to the partition: the 3-way
    // set on the wall centreline (rain arm, thermostatic mixer and diverter), a hand shower on a fixed holder 11 cm
    // clear of the mixer on the partition side, and a stack of lit niches 10 cm clear of the mixer on the column side.
    item(0.836, 8.5033, "E", p => {
      p.cyl(0, 0.03, 0.075, 1.0, 1.02, mat.chrome, 32).rotation.x = Math.PI / 2;  // thermostatic mixer
      p.cyl(0, 0.045, 0.03, 1.0, 1.07, mat.chrome, 24).rotation.x = Math.PI / 2;
      p.cyl(0, 0.03, 0.06, 1.2, 1.22, mat.chrome, 32).rotation.x = Math.PI / 2;    // 3-way diverter
      p.cyl(0, 0.045, 0.025, 1.2, 1.26, mat.chrome, 24).rotation.x = Math.PI / 2;
      p.box(-0.012, 0.012, 1.3, 2.12, 0.04, 0.06, mat.chrome);                      // riser to the arm
      p.box(-0.02, 0.02, 2.1, 2.14, 0, 0.42, mat.chrome);                            // wall arm, 0.42 out
      p.cyl(0, 0.42, 0.13, 2.08, 2.1, mat.chrome, 32);                                // rain head
      const hx = -0.21;                                                               // hand shower, partition side
      p.cyl(hx, 0.01, 0.022, 0.91, 0.93, mat.chrome, 24).rotation.x = Math.PI / 2;   // wall outlet, elbow down
      p.box(hx - 0.008, hx + 0.008, 0.905, 0.935, 0.01, 0.043, mat.chrome);
      p.cyl(hx, 0.035, 0.008, 0.87, 0.92, mat.chrome, 12);
      p.cyl(hx, 0.01, 0.025, 1.07, 1.09, mat.chrome, 24).rotation.x = Math.PI / 2;   // fixed holder
      p.box(hx - 0.008, hx + 0.008, 1.07, 1.09, 0.01, 0.045, mat.chrome);
      p.cyl(hx, 0.045, 0.016, 1.06, 1.1, mat.chrome, 16);
      p.cyl(hx, 0.045, 0.011, 0.97, 1.25, mat.chrome, 16);                           // slim handset
      p.cyl(hx, 0.045, 0.015, 1.22, 1.27, mat.chrome, 24);
      // Hose hanging in a loop: a U at the bottom, one side up to the outlet, the other to the handset
      const r = 0.045, yU = 0.62;
      const u = mesh(new THREE.TorusGeometry(r, 0.006, 8, 24, Math.PI), mat.chrome, p.g);
      u.position.set(hx, yU, 0.035); u.rotation.z = Math.PI;
      for (const [x0, y1] of [[-r, 0.87], [r, 0.97]]) {
        const L = Math.hypot(x0, y1 - yU);
        p.cyl(hx + x0 / 2, 0.035, 0.006, (yU + y1 - L) / 2, (yU + y1 + L) / 2, mat.chrome, 8).rotation.z = Math.atan2(x0, y1 - yU);
      }
    });
    item(2.041, 8.745, "W", p => {  // teak fold-down seat on the east wall at the back, shown open: 0.45 wide x 0.35 deep, top 0.45 (DWG dashed)
      p.model("models/mbath-seat-teak.glb", mat.oakVeneer, 0, 0.35, 0, { size: [0.45, 0.1, 0.35] });
      p.model("models/mbath-seat-brackets.glb", mat.brushedNickel, 0, 0.35, 0, { size: [0.45, 0.1, 0.35] });
    });
    // Niche stack in the back-wall build-out (DWG dashed), column side, 3 cm tile return to the column: four
    // niches 0.20 wide x 0.15 deep x 0.25 clear, floors 0.95 / 1.28 / 1.61 / 1.94 with 8 cm stone bands, a warm LED
    // under each top (sills laid with a slight fall inward). The model carves a slot 1 cm oversize full height (build
    // --cut) so the stone lining finishes it at 20 x 15; stone fills it below, between and above.
    item(0.836, 8.7792, "E", p => {
      const floors = [0.95, 1.28, 1.61, 1.94], c = 0.25;
      p.box(-0.105, 0.105, 0, floors[0], -0.155, 0, mat.stoneWall);  // 5 mm into the lining: no shared faces
      for (const y of floors.slice(1)) p.box(-0.105, 0.105, y - 0.08, y, -0.155, 0, mat.stoneWall);
      p.box(-0.105, 0.105, floors[3] + c, M.ceiling, -0.155, 0, mat.stoneWall);
      for (const y of floors) {
        p.box(-0.08, 0.08, y + c - 0.015, y + c - 0.005, -0.14, -0.12, mat.ledStrip);
        p.model("models/mbath-bottles.glb", null, 0, y, -0.14, { width: 0.16 });
      }
    });
    }
  } else {
    item(4.13, 7.62, "W", bed());  // headboard on the bathroom wall (DWG bed outline)
    for (const y of [8.8, 6.45]) {
      item(4.13, y, "W", nightstand());
      pendant(3.95, y, 1.15);
    }
    art(4.13, 7.62, "W", 1.6, 0.95, 1.85, 0);
    rug(1.56, 6.22, 3.9, 9.0);
    for (const x of [1.72, 3.2]) item(x, 9.02, "S", p => {
      const m = mesh(curtainGeometry(0.55, 2.45), mat.curtain, p.g); m.position.set(0, 1.27, 0.12);
    });
    // Master suite lobby: tall lit shoe cabinet (DWG 0.41 x 0.80)
    item(6.37, 6.06, "W", p => {
      p.box(-0.4, 0.4, 0, 2.4, 0, 0.41, mat.walnut);
      for (let k = 0; k < 7; k++) p.box(-0.37, 0.37, 0.3 + k * 0.3, 0.31 + k * 0.3, 0.05, 0.38, mat.ledStrip);
      p.box(-0.37, 0.37, 0.1, 2.32, 0.39, 0.41, mat.smokedGlass);
    });
    // Master bathroom: vanity west, WC east, arched shower opening to the north
    item(4.22, 7.3, "E", vanity());
    item(6.24, 7.3, "W", wc(-0.55, 0.55, true));
    item(4.52, 8.0, "S", towelRail);  // on the shower partition
    item(6.24, 8.62, "W", showerWall);
    item(5.25, 9.02, "S", rainHead);
    item(5.25, 8.06, "N", p => {  // arch over the shower opening (dashed in the DWG)
      const s = new THREE.Shape();
      s.moveTo(-0.43, 1.85); s.absarc(0, 1.85, 0.43, Math.PI, 0, true); s.lineTo(0.43, M.ceiling); s.lineTo(-0.43, M.ceiling); s.lineTo(-0.43, 1.85);
      const m = mesh(new THREE.ExtrudeGeometry(s, { depth: 0.1, bevelEnabled: false, curveSegments: 24 }), mat.stoneWall, p.g);
      m.position.z = -0.05;
    });
  }
  // The wardrobe, dressing table and shoe display stay on the west and south walls in Main and v9.
  if (version !== "shifted-bedroom" && version !== "naghams-changes" && !["kareems-changes", "karims-version"].includes(version)) {
    item(0.56, 6.75, "E", wardrobe(4.32));
    item(2.36, 4.55, "N", p => {  // dressing table with the backlit oval mirror
      p.box(-0.53, 0.53, 0.72, 0.76, 0, 0.5, mat.walnut);
      p.box(-0.53, -0.18, 0, 0.72, 0, 0.48, mat.walnut);
      for (const y of [0.24, 0.48]) p.box(-0.52, -0.19, y - 0.002, y + 0.002, 0.48, 0.483, mat.grille);
      p.box(0.2, 0.53, 0, 0.72, 0, 0.48, mat.walnut);
      for (let k = 0; k < 8; k++) p.cyl(0.22 + k * 0.042, 0.48, 0.012, 0.03, 0.7, mat.walnut, 6);
      p.pebble(0, 1.42, 1.04, 0.78, 0.012, mat.mirror, true);
      p.cyl(0, 0.75, 0.2, 0, 0.45, mat.boucle, 24);
    });
    item(3.36, 4.55, "N", p => {  // two lit shoe-display towers
      for (const s of [-1, 1]) {
        const x0 = s < 0 ? -0.47 : 0.01, x1 = s < 0 ? -0.01 : 0.47;
        p.box(x0, x1, 0, 0.12, 0, 0.4, mat.walnut);
        p.box(x0, x1, 2.32, 2.4, 0, 0.4, mat.walnut);
        p.box(x0, x0 + 0.03, 0, 2.4, 0, 0.4, mat.walnut); p.box(x1 - 0.03, x1, 0, 2.4, 0, 0.4, mat.walnut);
        p.box(x0, x1, 0, 2.4, 0, 0.02, mat.walnut);
        for (let k = 0; k < 7; k++) {
          const y = 0.3 + k * 0.29;
          p.box(x0 + 0.03, x1 - 0.03, y - 0.015, y, 0.02, 0.38, mat.walnut);
          p.box(x0 + 0.03, x1 - 0.03, y + 0.24, y + 0.25, 0.3, 0.32, mat.ledStrip);
          for (const sx of [-0.1, 0.1]) p.box((x0 + x1) / 2 + sx - 0.05, (x0 + x1) / 2 + sx + 0.05, y, y + 0.09, 0.08, 0.34, k % 2 ? mat.sheet : mat.oatmeal, 0.03);
        }
        p.box(x0 + 0.03, x1 - 0.03, 0.12, 2.32, 0.38, 0.4, mat.displayGlass);
      }
    });
    ac(1.6, 4.55, "N");
  }

  // --- Guest bathroom: bath-shower west, vanity east, WC under the window (renders 08, 09) -----
  // Outside the master suite every version follows master-v12.dwg (bath 0.90 m deep, wall to end wall).
  const travertine = mat.stoneTable.clone();
  travertine.color.setRGB(0.8, 0.77, 0.73);
  travertine.clippingPlanes = mat.stoneTable.clippingPlanes;
  const charcoal = mat.greige.clone();
  charcoal.color.setRGB(0.24, 0.23, 0.22);
  charcoal.clippingPlanes = mat.greige.clippingPlanes;
  // Light grout matching stoneTileTexture() (#c6b096) so joints stay subtle, not dark charcoal.
  const grout = mat.ceramic.clone();
  grout.color.setHex(0xc6b096);
  grout.roughness = 0.55;
  grout.clippingPlanes = mat.ceramic.clippingPlanes;
  // stoneTileTexture is a 2.4 m sheet: 60 cm along U, 120 cm along V. metreUVs() uses
  // centred box coords, which put a baked grout through the middle of every mesh.
  // creamTile writes item-local metre UVs so those grouts sit on the planned joints
  // (80 / 200 height, centre x, 60 cm along the east front, 120 cm along the long ledges).
  const tileY0 = 0.8, tileZ0 = 7.4612 - 6.8906;
  function creamTile(p, x0, x1, y0, y1, z0, z1) {
    const m = p.box(x0, x1, y0, y1, z0, z1, mat.stoneWall);
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, cz = (z0 + z1) / 2;
    const pos = m.geometry.attributes.position, nrm = m.geometry.attributes.normal, uv = [];
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i) + cx, y = pos.getY(i) + cy, z = pos.getZ(i) + cz;
      const ax = Math.abs(nrm.getX(i)), ay = Math.abs(nrm.getY(i)), az = Math.abs(nrm.getZ(i));
      if (ax >= ay && ax >= az) uv.push(z, y - tileY0);
      else if (ay >= az) uv.push(x, z - tileZ0);
      else uv.push(x, y - tileY0);
    }
    m.geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    return m;
  }
  // Local +x is north. The door is at the south end, so the opening is there (0.80) and the fixed screen covers the
  // north end by the WC. Rain shower over the screen end; the grooved plank wall and the niche end leave no clean
  // run for a hand-shower rail, so a low brass mixer with a bath spout sits mid-wall, in reach from the opening.
  // Kareem's (Nagham call, 25 Oct): the south build-out is gone (plank wall to the south wall face, plan y 6.883),
  // the glass is back over the door end, south of the WC, so the opening is by the WC; mixer and rain head are
  // concealed (flush trim plate, rain head flush in the ceiling), with a hand spray on a wall outlet and a low spout.
  // Batch 25 Oct (Karim t301): the glass runs to the south wall (plan y 6.883) over a stone deck that now runs wall to
  // wall (DWG 2furni deck south of the bath block, which already reached the north wall); mixer, spout and hand spray
  // move left (south) behind the glass, under the rain head; the niches are recessed flush in the north wall (below).
  // Karim (25 Oct, red-boxed wall): every fitting moves onto the shower's SOUTH wall (the door-end wall, plan y 6.891,
  // flush with the WC's south wall, nothing built out): concealed mixer, spout, hand spray and a wall-arm shower head
  // (DWG 2furni circle). The plank wall is bare; the glass still starts at that wall. Niches: 12 cm build-out (below).
  // Karim t327 (25 Oct, swapped): the fittings go on the NORTH wall (the WC's wall, plan y 9.1862, flush, no build-out)
  // and the 12 cm niche build-out on the SOUTH (door-end) wall. The glass now starts at the north wall and keeps its
  // 1.209 length, so the 0.967 opening is at the south end, to the build-out face (DWG 2furni 1847 / 1848 / 26BE).
  const GKC = ["kareems-changes", "karims-version"].includes(version);
  const bath = item(version === "kareems-changes" ? 12.1719 : 12.324, 8.05, "E", p => {  // wood-look plank wall, stone-clad bath, framed screen at the WC end
    p.box(GKC ? -1.167 : -1.08, GKC ? 1.12 : 1.08, 0, M.ceiling, 0, 0.02, mat.woodTile);
    if (version === "kareems-changes") {
      // Main 29 Nov 2026 (engineer's guest WC, 2.45 wide): deck wall to screen 0.93 (plan x 12.1649–13.0949), 55 cm high,
      // with a hole for the Duravit Slim 170×75 drop-in centred 0.47 off the west wall (x 12.2599–13.0099, y 7.4612–9.1612).
      // Was 95 cm (x 12.115–13.065). A 1 mm gap around the hole avoids z-fighting. Scaled in z by 0.93/0.812.
      const SZ = 0.93 / 0.812, lz = px => (px - 12.1719) / SZ, lx = py => py - 8.05;
      const zW = lz(12.1649), zE = lz(13.0949), xS = lx(6.8906), xN = lx(9.1862);
      const tzW = lz(12.2589), tzE = lz(13.0109), txS = lx(7.4602), txN = lx(9.1622);
      p.box(xS, txS, 0, 0.55, zW, zE, grout);     // south ledge ~57.1 cm (light grout under the tiles)
      p.box(txN, xN, 0, 0.55, zW, zE, grout);     // north ledge ~2.5 cm
      p.box(txS, txN, 0, 0.55, zW, tzW, grout);   // back (west) 10 cm
      p.box(txS, txN, 0, 0.55, tzE, zE, grout);   // front (east) 10 cm
    } else {
      p.box(GKC ? -1.167 : -0.85, GKC ? 1.12 : 0.85, 0, 0.55, 0.02, 0.75, mat.stoneWall);
      p.box(-0.78, 0.78, 0.52, 0.56, 0.08, 0.7, mat.ceramic);
    }
    if (GKC) {
      // fixed screen on the deck from the north (WC) wall, black frame all round; Main: on the deck's front edge (0.93 from the wall)
      const g0 = -0.072, g1 = 1.142, z = version === "kareems-changes" ? 0.7824 : 0.73;
      p.box(g0, g1, 0.56, 2.3, z, z + 0.01, mat.clearGlass);
      for (const [a, b, c, d] of [[g0, g1, 2.28, 2.31], [g0, g1, 0.55, 0.58], [g0, g0 + 0.025, 0.55, 2.31], [g1 - 0.025, g1, 0.55, 2.31]])
        p.box(a, b, c, d, z - 0.012, z + 0.022, mat.blackSteel);
      for (const x of [0.16, 0.96]) {  // towels hung on the screen (WC side)
        p.box(x - 0.1, x + 0.1, 1.2, 1.85, z + 0.025, z + 0.05, mat.boucle, 0.01);
        p.box(x - 0.012, x + 0.012, 1.84, 1.9, z + 0.02, z + 0.05, mat.blackSteel);
      }
      return;
    }
    const g0 = -0.05, g1 = 0.85, z = 0.73;  // fixed screen on the rim, black frame all round
    p.box(g0, g1, 0.56, 2.3, z, z + 0.01, mat.clearGlass);
    for (const [a, b, c, d] of [[g0, g1, 2.28, 2.31], [g0, g1, 0.55, 0.58], [g0, g0 + 0.025, 0.55, 2.31], [g1 - 0.025, g1, 0.55, 2.31]])
      p.box(a, b, c, d, z - 0.012, z + 0.022, mat.blackSteel);
    p.cyl(0.45, 0.38, 0.008, 2.44, M.ceiling, mat.chrome, 8);  // ceiling rain head, 30 cm round, inside the screen
    p.cyl(0.45, 0.38, 0.15, 2.425, 2.44, mat.chrome, 32);
    const mx = 0.118;  // low thermostatic mixer and bath spout, on the DWG tap symbol
    p.cyl(mx, 0.02, 0.055, 0.8, 0.82, mat.brass, 32).rotation.x = Math.PI / 2;
    const knob = p.cyl(mx, 0.04, 0.025, 0.79, 0.83, mat.brass, 16); knob.rotation.x = Math.PI / 2; knob.position.y = 0.81;
    p.box(mx - 0.02, mx + 0.02, 0.66, 0.69, 0.02, 0.17, mat.brass, 0.008);
    for (const x of [0.2, 0.5]) {  // towels hung on the screen
      p.box(x - 0.1, x + 0.1, 1.2, 1.85, z + 0.025, z + 0.05, mat.boucle, 0.01);
      p.box(x - 0.012, x + 0.012, 1.84, 1.9, z + 0.02, z + 0.05, mat.blackSteel);
    }
  });
  bath.scale.z = (version === "kareems-changes" ? 0.93 : 0.9) / 0.812;  // modelled 0.81 m deep; the DWG bath is 0.90 (Main's 0.95 since 26 Oct)
  if (version === "kareems-changes") {
    // Duravit Slim 170×75 acrylic drop-in, pushed north (2.5 cm tile/sealant at the mixer wall).
    // Unscaled plan metres: x 12.2599–13.0099 (Main 29 Nov 2026, centred 0.47 off the west wall), y 7.4612–9.1612, rim 55 cm.
    // Inner basin rounded, drain at the north (foot) end 26 cm from the rim.
    item(12.2599, 7.4612, "E", p => {
      const L = 1.70, D = 0.75, H = 0.55, rim = 0.07, fl = 0.09, rr = 0.06;
      const i0 = rim, i1 = L - rim, j0 = rim, j1 = D - rim;
      p.box(0, i0, 0, H, 0, D, mat.ceramic, 0.02);            // south wall
      p.box(i1, L, 0, H, 0, D, mat.ceramic, 0.02);            // north wall
      p.box(i0, i1, 0, H, 0, j0, mat.ceramic, 0.02);          // west wall
      p.box(i0, i1, 0, H, j1, D, mat.ceramic, 0.02);          // east wall
      p.box(i0, i1, 0, fl, j0, j1, mat.ceramic, rr);          // basin floor
      p.cyl(L - 0.26, D / 2, 0.026, fl - 0.004, fl + 0.01, mat.chrome, 24);
      p.cyl(L - 0.26, D / 2, 0.012, fl + 0.008, fl + 0.012, mat.blackSteel, 16);
    });
  }
  if (GKC) item(version === "kareems-changes" ? 12.586 : 12.725, 9.1716, "S", p => {  // Karim t327: all the shower fittings on the north (WC) wall's tile face, centred between plank wall and glass
    // Local +x is east (toward the glass), z south out of the wall. Brass, as before.
    // Concealed thermostatic mixer: only its square trim plate and two knobs, at 1.05 (0.5 over the deck)
    p.box(-0.09, 0.09, 0.96, 1.14, 0, 0.008, mat.brass, 0.004);
    for (const y of [1.0, 1.1]) { const k = p.cyl(0, 0.02, 0.024, y - 0.015, y + 0.015, mat.brass, 20); k.rotation.x = Math.PI / 2; k.position.y = y; }
    // Bottom tap (حنفيه): a short concealed spout over the deck, under the mixer
    p.box(-0.02, 0.02, 0.66, 0.69, 0, 0.15, mat.brass, 0.008);
    // Hand spray west of the mixer (toward the plank wall): wall outlet elbow and holder, the spray parked in it, its hose looping down
    const hx = -0.25;
    p.cyl(hx, 0.01, 0.02, 1.1, 1.13, mat.brass, 16).rotation.x = Math.PI / 2;
    p.box(hx - 0.02, hx + 0.02, 1.16, 1.2, 0, 0.05, mat.brass, 0.006);
    p.cyl(hx, 0.05, 0.016, 1.02, 1.24, mat.brass, 16, 0.012);
    p.cyl(hx, 0.05, 0.03, 1.24, 1.27, mat.brass, 20, 0.022);
    p.cyl(hx, 0.05, 0.007, 0.75, 1.02, mat.chrome, 8);
    // Shower head on a wall arm over the mixer: round flange, 35 cm arm at 2.25, a 25 cm head (DWG circle)
    p.cyl(0, 0.012, 0.035, 2.235, 2.265, mat.brass, 24).rotation.x = Math.PI / 2;
    p.box(-0.011, 0.011, 2.24, 2.262, 0, 0.35, mat.brass, 0.01);
    p.cyl(0, 0.35, 0.02, 2.2, 2.25, mat.brass, 16);
    p.cyl(0, 0.35, 0.125, 2.185, 2.2, mat.brass, 48, 0.006);
  });
  item(14.6081, 7.75, "W", p => {  // battened oak wall, stone slab, open shelf over walnut drawers, rounded mirror
    // Main 29 Nov 2026 (engineer's guest WC, 2.45 wide): vanity 0.56 deep x 0.75 long (was the 0.60 wall-to-wall
    // counter), centred on the basin (plan y 7.75); the oak battens still run face to face of the walls.
    const WN = -1.425, WS = 0.855;  // the walls (plan y 9.175 to 6.895)
    const n = -0.375, s = 0.375, D = 0.5532;  // front 0.56 off the wall face (the item sits 0.68 cm off it, on the lining)
    p.box(WN - 0.01, WS + 0.01, 0, M.ceiling, 0, 0.03, mat.oakBattens);  // battens face to face of the walls
    p.box(n, s, 0.2, 0.5, 0.03, D - 0.05, mat.walnut);  // floating drawer unit, its top an open shelf
    for (let k = 1; k < 3; k++) { const x = n + k * (s - n) / 3; p.box(x - 0.003, x + 0.003, 0.215, 0.44, D - 0.05, D - 0.047, shadowGap); }
    p.box(n + 0.02, s - 0.02, 0.44, 0.445, D - 0.05, D - 0.047, shadowGap);
    p.box(n + 0.04, s - 0.04, 0.18, 0.2, 0.06, D - 0.09, mat.ledStrip);
    p.box(n, s, 0.72, 0.85, 0, D, travertine, 0.01);
    p.box(n + 0.04, s - 0.04, 0.705, 0.72, 0.05, 0.1, mat.ledStrip);
    p.box(-0.33, -0.08, 0.5, 0.6, 0.1, 0.36, charcoal, 0.02);
    for (const x of [0.1, 0.19, 0.28]) { const r = p.cyl(x, 0.24, 0.04, 0.46, 0.7, mat.oatmeal, 16); r.rotation.x = Math.PI / 2; r.position.y = 0.545; }
    const basin = p.cyl(0, 0.28, 0.2, 0.85, 0.96, mat.ceramic, 48, 0.15); basin.scale.x = 1.25;  // low vessel, 0.50 wide
    p.box(-0.02, 0.02, 1.02, 1.05, 0.03, 0.18, mat.brass, 0.008);  // wall spout and two handles
    for (const x of [-0.11, 0.11]) { const k = p.cyl(x, 0.07, 0.022, 1.0, 1.06, mat.brass, 16); k.rotation.x = Math.PI / 2; k.position.y = 1.035; }
    const rr = (x0, x1, y0, y1, r, z0, d, m) => {
      const o = mesh(new THREE.ExtrudeGeometry(roundRect(new THREE.Shape(), x0, x1, y0, y1, r), { depth: d, bevelEnabled: false, curveSegments: 16 }), m, p.g);
      o.position.z = z0;
    };
    rr(-0.34, 0.34, 1.12, 2.0, 0.14, 0.03, 0.025, mat.bronze);  // rounded mirror, thin dark frame
    rr(-0.32, 0.32, 1.14, 1.98, 0.12, 0.04, 0.02, mat.mirror);
    p.cyl(0.29, 0.3, 0.04, 0.85, 1.03, mat.planter, 16, 0.035);  // styling: vase, bottles
    for (const [x, h] of [[-0.25, 0.16], [-0.3, 0.12]]) p.cyl(x, 0.3, 0.025, 0.85, 0.85 + h, mat.ceramic, 12);
  });
  item(version === "kareems-changes" ? 13.575 : 13.642, version === "kareems-changes" ? 9.18 : 9.18, "S", p => {  // wall-hung WC (DWG), 42.5 cm from the vanity front (and from the bath ledge, except in Main: 57.7 since 26 Oct); brass bidet mixer left, roll holder right
    p.model("models/wc-wallhung.glb", mat.ceramic, 0, 0.1, 0.02);
    bidetMixer(p, -0.3, 0.55, 0, mat.brass);
    p.box(0.22, 0.36, 0.6, 0.72, 0, 0.1, mat.brass, 0.03);
    p.cyl(0.29, 0.07, 0.055, 0.58, 0.7, mat.whiteLacquer, 20).rotation.z = Math.PI / 2;
    // Walnut flush panel with a brass plate on the WC centreline, under the 0.90 window sill (low under-window cistern frame)
    p.box(-0.12, 0.12, 0.68, 0.84, 0, 0.015, mat.walnut, 0.005);
    p.box(-0.06, 0.06, 0.74, 0.78, 0.015, 0.025, mat.brass, 0.005);
  });
  if (GKC) { sized(item(version === "kareems-changes" ? 12.6299 : ["kareems-changes", "karims-version"].includes(version) ? 12.737 : 12.767, ["kareems-changes", "karims-version"].includes(version) ? 6.8906 : 6.8906, "N", p => {  // Karim: 30 cm stone build-out on the south (door-end) wall, two wood-lined niches
    // Face flush with the tub deck (x 12.115–13.065, 95 cm). Depth 30 cm from the south wall (y 6.8906→7.1906):
    // 1.5 cm masonry behind each niche, walnut lining 1.2 cm, 27.3 cm clear inside. Does not cut into the wall.
    // It stands on the deck (0.55); local +x is west, z north out of the wall.
    const H = M.ceiling, D = version === "kareems-changes" ? 0.30 : 0.12, R = version === "kareems-changes" ? 0.285 : 0.105, niches = [[-0.31, -0.06], [0.06, 0.31]];
    const W = version === "kareems-changes" ? 0.465 : 0.45;
    const y0 = version === "kareems-changes" ? 0.8 : 0.9;
    const y1 = version === "kareems-changes" ? 2.0 : 2.1;
    const face = new THREE.Shape([new THREE.Vector2(-W, 0.55), new THREE.Vector2(W, 0.55), new THREE.Vector2(W, H), new THREE.Vector2(-W, H)]);
    for (const [a, b] of niches) face.holes.push(new THREE.Path([new THREE.Vector2(a, y0), new THREE.Vector2(b, y0), new THREE.Vector2(b, y1), new THREE.Vector2(a, y1)]));
    mesh(new THREE.ExtrudeGeometry(face, { depth: D, bevelEnabled: false }), version === "kareems-changes" ? grout : mat.stoneWall, p.g);
    if (version === "kareems-changes") {
      // 120×60 porcelain laid vertically. Joint at local x=0 (plan 12.590) so the two 25 cm niches
      // sit either side of it (no grout crossing a niche); each face half is a 47.5 cm cut (no sliver).
      // Courses shift with the niches: cut deck→80, full 80→200, cut 200→ceiling.
      const gw = 0.007, th = 0.004, z0 = D, z1 = D + th;
      const cols = [[-W, -gw / 2], [gw / 2, W]];
      const rows = [[0.55, 0.8 - gw / 2], [0.8 + gw / 2, 2.0 - gw / 2], [2.0 + gw / 2, H]];
      for (const [cx0, cx1] of cols) {
        creamTile(p, cx0, cx1, rows[0][0], rows[0][1], z0, z1);   // cut strip above the deck
        creamTile(p, cx0, cx1, rows[2][0], rows[2][1], z0, z1);   // cut row to the ceiling
        // Full-height course split around the niche that lives in this column
        const hole = niches.find(([a, b]) => a < cx1 && b > cx0);
        if (hole) {
          creamTile(p, cx0, hole[0], rows[1][0], rows[1][1], z0, z1);
          creamTile(p, hole[1], cx1, rows[1][0], rows[1][1], z0, z1);
        } else {
          creamTile(p, cx0, cx1, rows[1][0], rows[1][1], z0, z1);
        }
      }
      // Every exposed face of the build-out and the tub deck: same cream stoneWall as the other guest-bath walls.
      const tubS = 7.4612 - 6.8906, tubN = 9.1612 - 6.8906, deckN = 9.1862 - 6.8906;
      const tubEl = 12.6299 - 13.0099, tubWl = 12.6299 - 12.2599;  // local x of the tub hole (east / west)
      // East return (next to the door): 30 cm = half a 60 cm tile, no vertical joint.
      // 0–80 is one course from the floor (deck 0–55 + return 55–80) so grout continues around the corner.
      creamTile(p, -W - th, -W, 0, 0.8 - gw / 2, 0, D);
      creamTile(p, -W - th, -W, rows[1][0], rows[1][1], 0, D);
      creamTile(p, -W - th, -W, rows[2][0], rows[2][1], 0, D);
      // West return, same courses above the deck (0–55 hides in the plank / deck).
      creamTile(p, W, W + th, rows[0][0], rows[0][1], 0, D);
      creamTile(p, W, W + th, rows[1][0], rows[1][1], 0, D);
      creamTile(p, W, W + th, rows[2][0], rows[2][1], 0, D);
      // East deck front beyond the return (0–55 = bottom of the 0–80 course). 60 cm module
      // from the south wall: the return (z 0–30) is the first half of the first tile, which
      // wraps onto z 30–60; then joints at 60 / 120 / 180 (last cut 49.6 cm, no sliver).
      const vJ = [0.60, 1.20, 1.80];
      creamTile(p, -W - th, -W, 0, 0.55, D, vJ[0] - gw / 2);
      for (let i = 0; i < vJ.length; i++) {
        const a = vJ[i] + gw / 2, b = i + 1 < vJ.length ? vJ[i + 1] - gw / 2 : deckN;
        creamTile(p, -W - th, -W, 0, 0.55, a, b);
      }
      // Deck tops: centre joint continues the face grout; 120 cm module along the long ledges.
      creamTile(p, -W, -gw / 2, 0.55, 0.55 + th, D, tubS);
      creamTile(p, gw / 2, W, 0.55, 0.55 + th, D, tubS);
      creamTile(p, -W, tubEl, 0.55, 0.55 + th, tubS + gw / 2, tubS + 1.20 - gw / 2);
      creamTile(p, -W, tubEl, 0.55, 0.55 + th, tubS + 1.20 + gw / 2, tubN);
      creamTile(p, tubWl, W, 0.55, 0.55 + th, tubS + gw / 2, tubS + 1.20 - gw / 2);
      creamTile(p, tubWl, W, 0.55, 0.55 + th, tubS + 1.20 + gw / 2, tubN);
      creamTile(p, -W, -gw / 2, 0.55, 0.55 + th, tubN + gw / 2, deckN);
      creamTile(p, gw / 2, W, 0.55, 0.55 + th, tubN + gw / 2, deckN);
    }
    for (const [a, b] of niches) {
      const t = 0.012, l = a + 0.001, r = b - 0.001, lo = y0 + 0.001, hi = y1 - 0.001, back = D - R, inner = back + t;
      p.box(a, b, y0, y1, 0, back, mat.stoneWall);  // build-out behind the niche
      p.box(l, r, lo, hi, back, inner, mat.walnut);  // wood back
      for (const sx of [l, r - t]) p.box(sx, sx + t, lo, hi, inner, D, mat.walnut);
      p.box(l + t, r - t, lo, lo + t, inner, D, mat.walnut); p.box(l + t, r - t, hi - t, hi, inner, D, mat.walnut);
      if (version === "kareems-changes") {
        const shelfT = 0.012;  // 1.2 cm shelves, centres at 105 / 130 / 155 / 180 (4×25 + top 20)
        for (const yc of [1.05, 1.30, 1.55, 1.80]) p.box(l + t, r - t, yc - shelfT / 2, yc + shelfT / 2, inner, D - 0.005, mat.walnut);
      } else {
        for (let k = 1; k < 6; k++) p.box(l + t, r - t, y0 + k * 0.2, y0 + k * 0.2 + 0.015, inner, D - 0.005, mat.walnut);  // shelves
      }
      p.box(l + t + 0.008, r - t - 0.008, hi - t - 0.01, hi - t, inner + 0.01, D - 0.01, mat.ledStrip);  // soft LED under the top
    }
  }), version === "kareems-changes" ? 1 : ["kareems-changes", "karims-version"].includes(version) ? 0.9333 : 1, 1);
    if (version === "kareems-changes") {
      // Same 120×60 vertical porcelain on the north (mixer) tile face, joint lined up with the niche-wall joint at x 12.590.
      // Courses match the niche wall: cut 0→80, full 80→200, cut 200→ceiling. Mixer / spout / head stay as their own items.
      item(12.6299, 9.184, "S", p => {
        const H = M.ceiling, gw = 0.007;
        const xW = 12.1649 - 12.6299, xE = 13.0949 - 12.6299;
        const cols = [[xW, -gw / 2], [gw / 2, xE]];
        const rows = [[0, 0.8 - gw / 2], [0.8 + gw / 2, 2.0 - gw / 2], [2.0 + gw / 2, H]];
        p.box(xW, xE, 0, H, 0, 0.002, grout);
        for (const [a, b] of cols) for (const [c, d] of rows) creamTile(p, a, b, c, d, 0.002, 0.006);
      });
    }
  } else item(12.767, 9.18, "S", p => {  // stone build-out at the bath end with two recessed walnut-lined niches
    const H = M.ceiling, D = 0.28, niches = [[-0.18, 0.02], [0.1, 0.3]], y0 = 0.9, y1 = 2.1;
    const face = new THREE.Shape([new THREE.Vector2(-0.42, 0), new THREE.Vector2(0.42, 0), new THREE.Vector2(0.42, H), new THREE.Vector2(-0.42, H)]);
    for (const [a, b] of niches) face.holes.push(new THREE.Path([new THREE.Vector2(a, y0), new THREE.Vector2(b, y0), new THREE.Vector2(b, y1), new THREE.Vector2(a, y1)]));
    mesh(new THREE.ExtrudeGeometry(face, { depth: D, bevelEnabled: false }), mat.stoneWall, p.g);
    for (const [a, b] of niches) {  // liner centred in its hole, 1 mm shy all round (no face on the stone jambs), 20 cm deep
      const t = 0.012, l = a + 0.001, r = b - 0.001, lo = y0 + 0.001, hi = y1 - 0.001, back = D - 0.2;
      p.box(l, r, lo, hi, 0, back, mat.walnut);
      for (const s of [l, r - t]) p.box(s, s + t, lo, hi, back, D, mat.walnut);
      p.box(l + t, r - t, lo, lo + t, back, D, mat.walnut); p.box(l + t, r - t, hi - t, hi, back, D, mat.walnut);
      for (let k = 1; k < 6; k++) p.box(l + t, r - t, y0 + k * 0.2, y0 + k * 0.2 + 0.015, back, D - 0.01, mat.walnut);  // shelves between the sides
      p.box(l + t + 0.008, r - t - 0.008, hi - t - 0.01, hi - t, back + 0.02, D - 0.03, mat.ledStrip);
    }
  });

  // --- Nagham's real appliances (bought at Al Morshedy, 29 Oct 2026), real maker sizes ------------------
  // Local frame of a run / item: x along the run, y up from the floor, z out from the wall (0 = wall face).
  // Hob: Purity HPT911 MAT-BL, 87 W x 52 D x 5 H cm, cut-out 84 x 49. Per Nagham's store photo (10 Nov 2026): matte
  // dark charcoal-grey glass, five burners (two on the left, back and front; a big wok in the middle; two on the
  // right) each under its own black cast-iron cross support, and the five black knobs with chrome rims and white
  // marks in a row along the front edge (Nagham, 10 Nov 2026: the photo's display had it turned round), right of
  // centre, a small white burner icon in front of each; Purity logo front right. Local frame: x along the run (+x = the viewer's right), z out from the wall (0.04 back edge, 0.56 front).
  function realHob(p, cx) {
    const top = 0.92, g0 = top + 0.006, z0 = 0.04, z1 = 0.56, hw = 0.435;
    p.box(cx - 0.42, cx + 0.42, top - 0.045, top, z0 + 0.015, z1 - 0.015, mat.blackSteel);   // body in the 84 x 49 cut-out
    p.box(cx + 0.3, cx + 0.33, top - 0.06, top - 0.045, 0.1, 0.45, mat.brass);              // gas inlet (right) and its pipe
    p.box(cx - hw, cx + hw, top, g0, z0, z1, mat.hobGreyGlass, 0.004);                      // 87 x 52 matte charcoal glass
    const gT = g0 + 0.03, bar = 0.012, F = z => z0 + z1 - z;  // F: the store photo's layout turned to face the room (knobs front)
    const burner = (x, zp, r, wok) => {
      const z = F(zp);
      p.cyl(cx + x, z, r + 0.01, g0, g0 + 0.005, mat.blackSteel, 28);                       // base
      p.cyl(cx + x, z, r, g0 + 0.005, g0 + 0.016, wok ? mat.stainless : mat.blackSteel, 28);  // crown (chrome on the wok)
      p.cyl(cx + x, z, r * 0.78, g0 + 0.016, g0 + 0.021, mat.castIron, 28);                 // enamelled cap
      if (wok) p.cyl(cx + x, z, r * 0.4, g0 + 0.021, g0 + 0.026, mat.castIron, 24);
      const R = r + 0.06;                                                                  // its own cast-iron cross support
      p.box(cx + x - R, cx + x + R, gT - bar, gT, z - bar / 2, z + bar / 2, mat.castIron);
      p.box(cx + x - bar / 2, cx + x + bar / 2, gT - bar, gT, z - R, z + R, mat.castIron);
      for (const [dx, dz, w, d] of [[-R, 0, bar, 0.06], [R, 0, bar, 0.06], [0, -R, 0.06, bar], [0, R, 0.06, bar]]) {
        p.box(cx + x + dx - w / 2, cx + x + dx + w / 2, g0, gT, z + dz - d / 2, z + dz + d / 2, mat.castIron);  // feet / end pads
      }
    };
    burner(-0.25, 0.24, 0.045); burner(-0.23, 0.452, 0.036);                                // left: back, front
    burner(0.02, 0.36, 0.065, true);                                                        // wok, middle
    burner(0.27, 0.26, 0.04); burner(0.24, 0.44, 0.032);                                    // right: back, front
    for (let k = 0; k < 5; k++) {                                                           // knobs along the back edge
      const x = cx + 0.05 + (k - 2) * 0.065, kz = F(0.115);
      p.cyl(x, kz, 0.021, g0, g0 + 0.008, mat.stainless, 24);                               // chrome rim
      p.cyl(x, kz, 0.017, g0 + 0.008, g0 + 0.03, mat.blackSteel, 24);                       // black knob
      p.box(x - 0.002, x + 0.002, g0 + 0.03, g0 + 0.031, kz - 0.016, kz - 0.004, mat.printWhite);  // white mark
      p.box(x + 0.012, x + 0.024, g0, g0 + 0.0005, F(0.078), F(0.068), mat.printWhite);     // burner icon in front of it
    }
    p.box(cx + 0.35, cx + 0.4, g0, g0 + 0.0005, F(0.08), F(0.065), mat.printWhite);         // Purity logo, front right
  }
  // Hood: Ecomatic 90 cm T-shape (H910B per the store tag), brushed stainless, full-width black-glass front with touch icons,
  // LED lights. Ecomatic publishes no depth / heights: canopy 50 D x 7 H and a 26 x 23 chimney are typical
  // T-shape sizes (assumed). Bottom 65 cm over the hob glass (the usual gas-hob minimum), 1.576, canopy top 1.646.
  // A 90 cm oak lift-up cabinet sits on it (run(), HOODCAB0, 10 Nov 2026): its bottom 1 mm over the canopy top, so
  // no chimney shows (Nagham asked); the duct runs up inside the cabinet.
  const HOODCAB0 = 0.926 + 0.65 + 0.07 + 0.001;     // 1.647: on the canopy (top 1.646), 1 mm clear (no z-fighting)
  function realHood(p, cx) {
    // Per Nagham's store photo (price tag H910B, 90 cm stainless): brushed stainless canopy, a glossy black-glass
    // strip over the canopy's whole front face (6 of its 7 cm), 4 small white touch icons on it a little left of
    // centre, aluminium mesh grease filters underneath. Underside 1.576, top 1.646 (the oak cabinet sits on it).
    const y0 = 0.926 + 0.65, y1 = y0 + 0.07, D = 0.5, hw = 0.45;
    p.box(cx - hw, cx + hw, y0 + 0.012, y1, 0, D, mat.stainless);                            // canopy body / top
    p.box(cx - hw + 0.005, cx + hw - 0.005, y0, y0 + 0.012, 0.005, D - 0.005, mat.stainless);  // underside rim
    for (const s of [-1, 1]) p.box(cx + s * 0.2 - 0.17, cx + s * 0.2 + 0.17, y0 - 0.001, y0, 0.06, 0.4, mat.aluMesh);  // mesh grease filters
    for (const s of [-1, 1]) for (let k = 1; k < 8; k++) p.box(cx + s * 0.2 - 0.17 + k * 0.0425 - 0.001, cx + s * 0.2 - 0.17 + k * 0.0425 + 0.001, y0 - 0.0015, y0 - 0.001, 0.06, 0.4, mat.grille);  // their frame bars
    for (const x of [-0.3, 0.3]) p.cyl(cx + x, 0.44, 0.022, y0 - 0.002, y0, mat.downlight, 20);  // LED spots
    p.box(cx - hw, cx + hw, y0 + 0.005, y1 - 0.005, D, D + 0.004, mat.hoodGlass);             // black-glass front, full width
    for (const x of [-0.16, -0.12, -0.08, -0.04]) p.box(cx + x - 0.005, cx + x + 0.005, y0 + 0.03, y0 + 0.04, D + 0.004, D + 0.0045, mat.touchIcon);  // touch icons
  }

  // --- Kitchen: U of white flat-panel units, oak uppers, wide black fridge ---------------------
  const K = { x0: 6.5499, x1: 10.1844, y0: 5.67, y1: 9.09, front: 0.6 };  // Main 29 Nov 2026: the engineer's 3.64 x 3.43 (west wall 6.99 cm east, east wall 2.56 cm west; was x0 6.48, x1 10.21)
  // sink / hob: centre along the run (null = none), sinkW / hobW: their widths (the hood matches the hob).
  // up / splash: [start, end] extensions of the uppers and the stone splash past the run's ends (corner units).
  function run(x, y, facing, len, { sink = null, sinkW = 0.7, hob = null, hobW = 0.9, uppers = true, window, up = [0, 0], splash = [0, 0] } = {}) {
    item(x, y, facing, p => {
      p.box(-len / 2, len / 2, 0, 0.1, 0.06, K.front - 0.06, mat.darkTop);
      p.box(-len / 2, len / 2, 0.02, 0.04, K.front - 0.08, K.front - 0.06, mat.ledStrip);
      p.box(-len / 2, len / 2, 0.1, 0.88, 0, K.front, mat.greyLacquer);
      for (const y of [0.4, 0.62]) p.box(-len / 2, len / 2, y - 0.002, y + 0.002, K.front, K.front + 0.003, shadowGap);
      const n = Math.max(1, Math.round(len / 0.6));
      for (let k = 1; k < n; k++) p.box(-len / 2 + k * len / n - 0.002, -len / 2 + k * len / n + 0.002, 0.12, 0.86, K.front, K.front + 0.003, shadowGap);
      p.box(-len / 2, len / 2, 0.88, 0.92, 0, K.front + 0.01, mat.marbleTop);
      p.box(-len / 2, len / 2, 0.88, 0.92, K.front + 0.01, K.front + 0.02, mat.darkTop);
      if (window) for (let k = 0; k < 24; k++) p.box(window[0] + 0.05, window[1] - 0.05, 1.0 + k * 0.045, 1.012 + k * 0.045, -0.06, -0.03, mat.planter);
      const spans = window ? [[-len / 2, window[0]], [window[1], len / 2]] : [[-len / 2, len / 2]];
      const ext = ([a, b], [s0, s1]) => [a === -len / 2 ? a - s0 : a, b === len / 2 ? b + s1 : b];
      for (const sp of spans) { const [a, b] = ext(sp, splash); if (b - a > 0.05) p.box(a, b, 0.92, 1.58, 0, 0.015, greyStone); }
      if (sink !== null) {
        p.box(sink - sinkW / 2, sink + sinkW / 2, 0.921, 0.925, 0.09, 0.55, mat.blackSteel);
        p.cyl(sink, 0.06, 0.015, 0.92, 1.25, mat.chrome, 8);
      }
      if (hob !== null) { realHob(p, hob); realHood(p, hob); }  // Nagham's real Purity hob + Ecomatic hood (10 Nov 2026)
      // Under the hob the top front (0.62-0.88) is a fixed false front: the hob body (4.5 below the top, to 0.875)
      // and its gas pipe sit behind it; the drawers below start at 0.62. No other change to the run.
      if (uppers) {
        // Over the hob the 90 cm of upper (the hood's width) is an oak lift-up cabinet 1.647-2.25 (60.3 cm) sitting on
        // the canopy (top 1.646), so canopy and cabinet read as one block: the canopy's underside (1.576) lines up with
        // the neighbours' LED strip (1.58) under their 1.60 bottoms, and the canopy stands 15 proud of the 35 fronts.
        // The duct passes up through the cabinet. Same top line and white to the ceiling as the rest; no LED strip.
        const cut = hob !== null ? [hob - 0.45, hob + 0.45] : null;
        const upSpans = cut ? spans.flatMap(([a, b]) => b <= cut[0] || a >= cut[1] ? [[a, b]] : [[a, cut[0]], [cut[1], b]].filter(([u, v]) => v - u > 0.001)) : spans;
        for (const sp of upSpans) {
          const [a, b] = ext(sp, up);
          if (b - a < 0.05) continue;
          p.box(a, b, 1.6, 2.25, 0, 0.35, mat.oakVeneer);
          p.box(a, b + (b > len / 2 ? 0.05 : 0), 1.58, 1.6, 0.05, 0.3, mat.ledStrip);  // into a corner: on to the next run's strip
          p.box(a, b, 2.25, M.ceiling, 0, 0.35, mat.whiteLacquer);
        }
        if (cut) {
          p.box(cut[0], cut[1], HOODCAB0, 2.25, 0, 0.35, mat.oakVeneer);                     // lift-up cabinet over the hood
          for (const x of cut) p.box(x - 0.002, x + 0.002, HOODCAB0, 2.25, 0.35, 0.353, shadowGap);  // its joints
          p.box(cut[0], cut[1], 2.25, M.ceiling, 0, 0.35, mat.whiteLacquer);
        }
      }
    });
  }
  // West run, hob: DWG hob block 0.924 wide centred at y 7.376. North run, sink: DWG sink block 0.877 wide at x 8.193.
  // Nagham's Changes closes the upper corners: the west uppers (oak, LED, white to the ceiling) run on 0.25 to the
  // north uppers' front (y 8.74) and start at the pantry front (y 6.2604); the north uppers run on 0.26 past x 9.6
  // to the east run's upper front (x 9.86). The stone splash wraps both corners to the adjoining run's splash.
  const KNC = version === "naghams-changes" || ["kareems-changes", "karims-version"].includes(version), UD = 0.35;
  run(K.x0, (6.27 + K.y1 - K.front) / 2, "E", K.y1 - K.front - 6.27, { hob: 7.376 - (6.27 + K.y1 - K.front) / 2, hobW: 0.924,
    ...(KNC && { up: [6.27 - 6.2604, K.front - UD], splash: [0, K.front - 0.015] }) });
  // Main 29 Nov 2026: the sink sits exactly under the window centre (x 8.1029); the run ends at the east run's front (x 9.5744).
  const NE = 9.5744, SK = 8.1029;
  run((K.x0 + NE) / 2, K.y1, "S", NE - K.x0, { sink: SK - (K.x0 + NE) / 2, sinkW: 0.877, window: [7.45 - (K.x0 + NE) / 2, 8.75 - (K.x0 + NE) / 2],
    ...(KNC && { up: [0, K.x1 - UD - NE], splash: [0, K.x1 - 0.015 - NE] }) });
  if (version === "naghams-changes" || ["kareems-changes", "karims-version"].includes(version)) {
    // Nagham's Changes: the whole south run (DWG x 196.8797 west wall face to 198.9716) becomes floor-to-ceiling
    // joinery, 0.60 deep off the DWG wall face (y 5.6604): a 1.192 pantry from the west wall, then a 0.90
    // appliance tower (microwave over oven) at the east end. The hob run ends against the pantry's front.
    const fin = mat.whiteLacquer;  // cream-white finish for the tower and pantry
    const XW = 6.5446, XJ = 7.1475, XT = 7.7365, XE = 8.6365, WY = 5.6604, D = 0.6, f = 0.018, H = M.ceiling;  // Main 29 Nov 2026: +6.99 cm with the west wall
    const tall = (hw, build) => p => {               // carcass, recessed plinth, then the fronts from build
      for (const s of [-1, 1]) p.box(s > 0 ? hw - f : -hw, s > 0 ? hw : -hw + f, 0, H, 0, D, fin);
      p.box(-hw + f, hw - f, 0.1, H, 0, 0.02, fin);
      p.box(-hw + f, hw - f, 0, 0.1, 0.06, D - 0.06, mat.darkTop);
      p.box(-hw + f, hw - f, 0.02, 0.04, D - 0.08, D - 0.06, mat.ledStrip);
      build(p, hw - f);
    };
    const doors = (p, a, b, y0, y1, n) => {          // flat white handleless fronts, n across, shadow gaps between
      p.box(a, b, y0, y1, D - f, D, fin);
      p.box(a, b, y1 - 0.002, y1 + 0.002, D, D + 0.003, shadowGap);
      for (let k = 1; k < n; k++) { const x = a + k * (b - a) / n; p.box(x - 0.002, x + 0.002, y0, y1, D, D + 0.003, shadowGap); }
    };
    item((XT + XE) / 2, WY, "N", tall(0.45, (p, w) => {
      // Owner's stack (cm from the floor): plinth 0-10, 90 pan drawer 10-66.5, oven 66.5-122.5, trim
      // frame 122.5-172 (rail under a 66 x 43 niche, 129-172) holding a countertop microwave 129-161.6
      // (turntable ~132), lift-up flaps 172-225 and 225-260. Single full-width fronts (no centre split), so the
      // only vertical joints are at the tower's edges.
      const O0 = 0.665, O1 = 1.225, N0 = 1.29, N1 = 1.72, MH = 0.326;
      doors(p, -w, w, 0.1, O0, 1);                    // 90 pan drawer under the oven
      // Oven: Purity OPRQG90ST gas oven, 89.5 W x 59.5 H x 54.7 D (fascia): brushed stainless control panel with
      // two stainless knobs and a black digital display in the middle, a large smoked black-glass drop-down door in
      // a stainless frame, a full-width stainless bar handle. Bottom kept at 66.5 (raised over the pan drawer), top
      // 126.0; the microwave shelf is raised 2 cm (board 127.2-129) so the oven clears it by 1.2 (10 Nov 2026).
      const ow = 0.4475, OT = O0 + 0.595, fz = D + 0.022, CP = OT - 0.095;
      p.box(-0.43, 0.43, O0 + 0.005, OT - 0.005, D - 0.525, D, mat.blackSteel);             // body in the carcass (86.4 clear)
      p.box(-ow, ow, CP, OT, D, fz, mat.stainless, 0.003);                                   // control panel
      // Per the product photo (kaufenegypt.com): Purity logo on the left of the strip, the knobs about 17 cm either
      // side of a black display with red digits, the door black glass edge to edge (no steel frame) with a long
      // stainless bar handle near its top and a small logo low in the middle (10 Nov 2026).
      p.box(-0.115, 0.115, CP + 0.02, CP + 0.078, fz, fz + 0.002, mat.blackGlass);            // black display
      p.box(-0.03, 0.03, CP + 0.044, CP + 0.056, fz + 0.002, fz + 0.003, mat.redDigits);      // its red digits
      for (const x of [-0.08, -0.04, 0.04, 0.08]) p.box(x - 0.006, x + 0.006, CP + 0.026, CP + 0.032, fz + 0.002, fz + 0.003, mat.printWhite);  // touch keys
      p.box(-0.42, -0.34, CP + 0.035, CP + 0.06, fz, fz + 0.0015, mat.blackSteel);           // Purity logo, left
      for (const x of [-0.17, 0.17]) {                                                       // the two stainless knobs
        p.cyl(x, fz + 0.012, 0.024, CP + 0.0475 - 0.012, CP + 0.0475 + 0.012, mat.stainless, 28).rotation.x = Math.PI / 2;
        p.box(x - 0.003, x + 0.003, CP + 0.05, CP + 0.068, fz + 0.024, fz + 0.025, mat.blackSteel);  // its pointer
      }
      p.box(-ow, ow, O0, CP - 0.003, D, fz, mat.blackGlass, 0.003);                          // door: black glass all over
      p.box(-ow + 0.09, ow - 0.09, O0 + 0.1, CP - 0.08, fz, fz + 0.001, mat.smokedGlass);     // window
      p.box(-0.012, 0.012, O0 + 0.04, O0 + 0.065, fz, fz + 0.0015, mat.printWhite);           // small logo, low centre
      p.box(-0.41, 0.41, CP - 0.03, CP - 0.015, fz + 0.03, fz + 0.042, mat.stainless);        // full-width bar handle
      for (const x of [-0.395, 0.395]) p.box(x - 0.008, x + 0.008, CP - 0.03, CP - 0.015, fz, fz + 0.03, mat.stainless);
      // Trim frame: one front panel 122.5-172 with the niche cut out (rail below it, the oven clear of the
      // microwave), a lined niche to the carcass back. Nagham's FRESH FMW-42KCG-BW (55.3 W x 32.6 H x 44 D) needs
      // ~10 above / ~5 each side, so the niche is 66 W x 43 H x 56.2 D (was 59.5 x 35): 5.35 each side, 10.4 above,
      // ~10 behind (10 Nov 2026); the lift-up flap over it is 172-225.
      // "Looks built in without being built in" (Nagham, 10 Nov 2026): the fixed frame is now one side-hinged door
      // in the tower finish over the whole niche, 86.1 W x 45.6 H (126.2-171.8, 2 mm joints, flap above kept),
      // with a 56.3 x 33.6 window cut out round the microwave's front (5 mm reveal); the microwave stands 2 cm
      // behind it, so closed it reads like a built-in. Hinged on the left (east, away from the controls on the
      // right), it opens out to 95 degrees into the open floor east of the tower, clear of the fridge and walls.
      // Ventilation: 5.35 each side, 10.4 above, ~10 behind; the niche back is cut out behind a vent grille and the
      // niche top stops 5 short of the back, so warm air rises into the cupboard over it (vent its back too); the
      // cut-out and the door's joints let air in at the front. The microwave plugs in behind, at the back grille.
      const nw = 0.33;
      for (const s of [-1, 1]) p.box(s > 0 ? nw : -nw - f, s > 0 ? nw + f : -nw, N0, N1, 0.02, D - f, fin);  // niche sides
      p.box(-nw, nw, N0 - f, N0, 0.02, D - f, fin);                    // niche shelf, raised 2 cm: board 127.2-129
      p.box(-nw, nw, N1, N1 + f, 0.07, D - f, fin);                    // niche top, a 5 cm vent slot behind it
      p.box(-0.25, 0.25, N0 + 0.04, N1 - 0.04, 0.02, 0.023, mat.grille);  // vent grille in the cut-out niche back
      {
        const dg = new THREE.Group(), dq = part(dg), dy0 = O1 + 0.037, dy1 = N1 - 0.002, cw = 0.2815, cy0 = N0 + 0.005, cy1 = N0 + MH + 0.005;
        dg.position.set(-w, 0, D - f);                                 // hinge line: the door's left (east) edge
        p.g.add(dg);
        const W2 = 2 * w;
        dq.box(0.0015, w - cw, dy0, dy1, 0, f, fin);                   // left stile
        dq.box(w + cw, W2 - 0.0015, dy0, dy1, 0, f, fin);              // right stile
        dq.box(w - cw, w + cw, dy0, cy0, 0, f, fin);                   // bottom rail
        dq.box(w - cw, w + cw, cy1, dy1, 0, f, fin);                   // top rail
        dq.box(0.0015, W2 - 0.0015, dy0 - 0.002, dy0, f, f + 0.003, shadowGap);
        dg.userData.openable = { id: "microwave-cabinet", label: "Microwave cabinet", leaves: [{ obj: dg, axis: "y", open: -95 * Math.PI / 180 }],
          anchor: new THREE.Vector3(w, (dy0 + dy1) / 2, f + 0.06), reach: 1.8, duration: 0.6 };
      }
      // FRESH FMW-42KCG-BW, 42 L, black, 1000 W microwave / 1500 W grill: 55.3 W x 32.6 H x 44 D (fresh.com.eg),
      // countertop, on the shelf, centred, its front 2 cm behind the cabinet door. Black body, black-glass door with a
      // tinted window and a vertical bar handle at its right edge, and a black-glass control panel on the right
      // (LED display at the top, touch buttons below). Local x: + is the viewer's right.
      const mw = 0.2765, mz = D - f - 0.02, cp = mw - 0.12, b0 = N0 + 0.01, b1 = N0 + MH;
      p.label("countertop microwave", p => {  // a part of its own: Move and Resize picks it (e2e J055 / J169)
        p.box(-mw, mw, b0, b1, mz - 0.44, mz - 0.022, mat.blackSteel, 0.006);         // cabinet
        for (const x of [-mw + 0.04, mw - 0.04]) for (const z of [mz - 0.4, mz - 0.06]) p.cyl(x, z, 0.012, N0, b0, mat.blackSteel, 12);  // feet
        p.box(-mw, cp - 0.002, b0, b1, mz - 0.022, mz, mat.blackGlass, 0.004);         // door
        // Per the product image (fresh.com.eg): a dotted black window, a black vertical bar handle the door's full
        // height at its right edge, the white FRESH logo low on the door, and on the black panel a display at the
        // top over 3 columns of white-printed keys (8 function, a 3 x 4 keypad, stop / 0 / start).
        p.box(-mw + 0.04, cp - 0.07, b0 + 0.045, b1 - 0.045, mz, mz + 0.002, mat.smokedGlass);  // dotted window
        p.box(cp - 0.04, cp - 0.022, b0 + 0.006, b1 - 0.006, mz, mz + 0.022, mat.blackSteel, 0.004);  // full-height bar handle (right)
        p.box(cp - 0.04, cp - 0.036, b0 + 0.006, b1 - 0.006, mz + 0.022, mz + 0.023, mat.printWhite);  // its fine white edge line
        p.box(-0.08, -0.02, b0 + 0.016, b0 + 0.026, mz, mz + 0.0025, mat.printWhite);   // FRESH logo
        p.box(cp, mw, b0, b1, mz - 0.022, mz, mat.blackGlass, 0.004);                  // control panel
        p.box(cp + 0.02, mw - 0.02, b1 - 0.06, b1 - 0.025, mz, mz + 0.001, mat.blackSteel);  // display window
        p.box(cp + 0.035, mw - 0.035, b1 - 0.048, b1 - 0.037, mz + 0.001, mz + 0.002, mat.redDigits);  // its digits
        for (let r = 0; r < 8; r++) for (let c = 0; c < 3; c++) {                      // white-printed keys, 3 across
          const x = cp + 0.025 + c * 0.035, y = b1 - 0.085 - r * 0.026;
          p.box(x - 0.011, x + 0.011, y - 0.005, y + 0.005, mz, mz + 0.001, mat.printWhite);
        }
      });
      for (const y of [O0, N1]) p.box(-w, w, y - 0.002, y + 0.002, D, D + 0.003, shadowGap);
      doors(p, -w, w, N1, 2.25, 1);                   // lift-up flaps to the ceiling,
      doors(p, -w, w, 2.25, H, 1);                    // jointed in line with the oak uppers
      for (const s of [-1, 1]) p.box(s * 0.45 - 0.003, s * 0.45 + 0.003, 0.1, H, D - 0.004, D + 0.003, shadowGap);  // the joints at its edges
    }));
    // Pantry: its west 0.603 (to XJ, the hob run's front line) sits behind the hob run's end, so that part is a
    // fixed flush panel (blind corner, reached through the door, e.g. a corner pull-out); the east 0.589 opens:
    // a tall door 0.10-2.25 and a top door 2.25-2.60. Local x runs opposite to plan x (facing N).
    item((XW + XT) / 2, WY, "N", tall((XT - XW) / 2, (p, w) => {
      const j = (XW + XT) / 2 - XJ;                   // the joint, in local x
      p.box(j, w, 0.1, H, D - f, D, fin); // blind panel
      p.box(j - 0.002, j + 0.002, 0.1, H, D, D + 0.003, shadowGap);
      if (!["kareems-changes", "karims-version"].includes(version)) {
        doors(p, -w, j, 0.1, 2.25, 1);
        doors(p, -w, j, 2.25, H, 1);
        return;
      }
      // Kareem's: the pantry opens (interact.js). Both doors hinge on the joint side (plan x 7.0776, the hob run's
      // front line), so open (85 degrees) they stand by the hob run's end, clear of the tower. Inside: four shelves and some jars.
      const c = new THREE.Group(), q = part(c), leaves = [];
      p.g.add(c);
      for (const y of [0.55, 1.0, 1.45, 1.9, 2.25]) q.box(-w, j, y, y + f, 0.02, D - f - 0.01, fin);  // shelves (2.25: under the top door)
      for (const [x, y, r, h, m] of [[-0.45, 1.0, 0.05, 0.2, mat.clearGlass], [-0.3, 1.0, 0.045, 0.16, mat.clearGlass], [-0.15, 1.45, 0.06, 0.22, mat.clearGlass],
        [-0.4, 1.45, 0.05, 0.18, mat.planter], [-0.25, 0.55, 0.09, 0.3, mat.oatmeal], [-0.42, 1.9, 0.05, 0.2, mat.clearGlass]])
        q.cyl(x, 0.3, r, y + f, y + f + h, m, 20);
      for (const [y0, y1] of [[0.1, 2.25], [2.25, H]]) {
        const g = new THREE.Group(), dq = part(g);
        g.position.set(j, 0, D - f);
        c.add(g);
        dq.box(-w - j + 0.0015, -0.002, y0, y1 - 0.002, 0, f, fin);
        dq.box(-w - j + 0.0015, -0.002, y1 - 0.002, y1 + 0.002, f, f + 0.003, shadowGap);
        leaves.push({ obj: g, axis: "y", open: 85 * Math.PI / 180 });  // hinge on the leaf's +x edge: positive turns the free edge out (+z); 85 keeps it off the counter's end
      }
      c.userData.openable = { id: "pantry", label: "Pantry", leaves, anchor: new THREE.Vector3((j - w) / 2, 1.2, D + 0.06), reach: 1.8, duration: 0.6 };
    }));
  } else {
    run((K.x0 + 8.6) / 2, K.y0, "N", 8.6 - K.x0, { uppers: false });                 // south run
  }
  // Tall column for the dishwasher, floor to ceiling, as in the designer's render: recessed plinth, base front to
  // 0.6, raised dishwasher 0.6-1.45, open dish-rack niche, flush cupboards to the ceiling. Nagham's, 10 Nov 2026:
  // widened to 0.66 (y 7.778 to 8.438, DWG block dfs resized) for the freestanding Beko BDFN15420B (59.8 W x 85 H x
  // 60 D, black, top not removable): 62.4 clear, 1.3 each side; 0.73 deep (flush with the fridge surround) so 11
  // stays behind it for hoses; niche floor raised 4 (board 1.46-1.478), 1 over the dishwasher's top.
  const dishwasher = p => {
    const H = M.ceiling, F = 0.73, hw = 0.33, t = 0.018, w = hw - t;  // w: inside the carcass sides
    for (const s of [-1, 1]) p.box(s > 0 ? w : -hw, s > 0 ? hw : -w, 0, H, 0, F, mat.whiteLacquer);  // carcass sides
    p.box(-w, w, 0.1, H, 0, 0.02, mat.whiteLacquer);                              // back (seen in the niche)
    p.box(-w, w, 0, 0.1, 0.06, F - 0.06, mat.darkTop);                             // recessed plinth
    p.box(-w, w, 0.02, 0.04, F - 0.08, F - 0.06, mat.ledStrip);
    p.box(-w, w, 0.1, 0.6, 0.02, F, mat.whiteLacquer);                             // base cupboard
    const dw = 0.299, d0 = 0.6, d1 = d0 + 0.85, z1 = F - 0.002, z0 = z1 - 0.6;     // dishwasher, front 2 mm behind the face
    p.box(-dw, dw, d0, d1 - 0.004, z0, z1 - 0.025, mat.blackInox);                  // cabinet
    p.box(-dw, dw, d1 - 0.004, d1, z0, z1, mat.blackInox);                          // worktop lid
    p.box(-dw, dw, d0, d0 + 0.09, z1 - 0.035, z1 - 0.025, mat.darkTop);             // toe kick on its feet
    // Per the product image (abdulaziz-stores.com): a plain black door, a centred recessed handle panel at its top
    // (chrome pull edge over a black-glass panel with red digits and white key labels), the small beko logo above.
    p.box(-dw + 0.001, dw - 0.001, d0 + 0.09, d1 - 0.004, z1 - 0.025, z1, mat.blackInox, 0.003);  // door
    p.box(-0.12, 0.12, d1 - 0.1, d1 - 0.035, z1 - 0.012, z1 + 0.0005, mat.blackGlass);  // recessed handle / control panel
    p.box(-0.12, 0.12, d1 - 0.04, d1 - 0.035, z1 - 0.012, z1 + 0.004, mat.chrome);      // chrome pull edge along its top
    for (const x of [-0.05, -0.025, 0]) p.box(x - 0.005, x + 0.005, d1 - 0.062, d1 - 0.054, z1 + 0.0005, z1 + 0.0015, mat.redDigits);  // red indicators
    for (let k = 0; k < 6; k++) p.box(-0.1 + k * 0.04, -0.085 + k * 0.04, d1 - 0.082, d1 - 0.078, z1 + 0.0005, z1 + 0.0015, mat.printWhite);  // key labels
    p.box(-0.02, 0.02, d1 - 0.03, d1 - 0.02, z1, z1 + 0.001, mat.printWhite);       // beko logo
    const nf = 1.478;                                                              // niche floor top (was 1.438)
    p.box(-w, w, nf - 0.018, nf, 0.02, F, mat.whiteLacquer);                       // niche floor
    p.box(-w + 0.03, w - 0.03, nf + 0.002, nf + 0.012, 0.08, F - 0.06, mat.chrome);  // wire rack: tray and rails
    for (const [y, z] of [[nf + 0.082, 0.1], [nf + 0.082, F - 0.08], [nf + 0.162, 0.1]]) p.box(-w + 0.03, w - 0.03, y, y + 0.008, z, z + 0.008, mat.chrome);
    for (let k = 0; k < 7; k++) p.cyl(-0.18 + k * 0.035, 0.35, 0.11, nf + 0.116, nf + 0.128, mat.ceramic, 20).rotation.z = Math.PI / 2;  // plates on edge
    for (const x of [0.12, 0.2]) p.cyl(x, 0.5, 0.04, nf + 0.012, nf + 0.112, mat.ceramic, 12);  // cups
    p.box(-w, w, 1.82, H, 0.02, F, mat.whiteLacquer);                              // cupboards to the ceiling
    p.box(-w, w, 2.248, 2.252, F, F + 0.003, shadowGap);                          // joint in line with the oak uppers
  };
  // East run per the DWG: the fridge fills the 0.991 m fridge block (y 6.828 to 7.819), then the
  // dishwasher column (0.623), then the counter only from the column to the corner: past the north
  // run's front (y 8.49) just a 0.05 m filler shows, closed by the column's side panel.
  run(K.x1, (8.438 + K.y1) / 2, "W", K.y1 - 8.438);
  item(K.x1, 8.108, "W", dishwasher);
  if (["kareems-changes", "karims-version"].includes(version)) item(9.9044, 8.80, "W", p => {
    // Countertop dispenser: nominal 31.5 W x 42.5 D x 54 H cm; sits on the 92 cm counter.
    const b = 0.92;
    p.box(-0.1575, 0.1575, b, b + 0.54, 0, 0.34, mat.whiteLacquer);
    p.box(-0.1575, 0.1575, b + 0.31, b + 0.54, 0.34, 0.425, mat.blackSteel);
    p.box(-0.1575, -0.13, b + 0.04, b + 0.31, 0.34, 0.425, mat.whiteLacquer);
    p.box(0.13, 0.1575, b + 0.04, b + 0.31, 0.34, 0.425, mat.whiteLacquer);
    p.box(-0.13, 0.13, b + 0.04, b + 0.31, 0.339, 0.345, mat.blackSteel);
    p.box(-0.1575, 0.1575, b, b + 0.04, 0.34, 0.425, mat.blackSteel);
    for (const x of [-0.065, 0.065]) {
      p.box(x - 0.018, x + 0.018, b + 0.285, b + 0.315, 0.35, 0.395, mat.chrome);
      p.cyl(x, 0.385, 0.009, b + 0.26, b + 0.29, mat.chrome, 12);
    }
    for (let i = 0; i < 7; i++) p.box(-0.11, 0.11, b + 0.041, b + 0.044, 0.35 + i * 0.01, 0.354 + i * 0.01, mat.chrome);
  });
  item(K.x1, 7.338, "W", p => {
    // Beko RCNE590E35ZXP3 (Nagham's, 10 Nov 2026): freestanding bottom freezer, 78 W x 187.7 H x 76 D, NeoFrost,
    // HarvestFresh, matte black. Bay per the Beko manual (5 cm to the sides, ceiling and back wall in an alcove):
    // y 6.878 to 7.778 (DWG block wgsfd at y 6.948 to 7.728): 5 cm vent gap to the dishwasher column's 1.8 side
    // panel (north), the fridge, a 5 cm vent gap, then a 2 cm tall end panel (y 6.878 to 6.898) ending the run.
    // The gaps are lined in charcoal at the wall and a charcoal vent grille sits 4 cm back in the 5.3 cm gap over
    // it (the cupboards start at 1.93), so they read as deliberate shadow reveals round the black fridge. 5 cm off
    // the back wall; surround 73 deep, so the doors stand 8 proud; hinged on the south, the door swings past 90
    // (115+) into the 5 cm gap, clear of the end panel. Local x: +x = south.
    const fw = 0.39, fH = 1.877, fz0 = 0.05, fz1 = 0.81, dz = fz1 - 0.06, split = 0.735, S = 0.73, o = 0.44, G = 0.05;
    p.box(-fw, fw, 0.02, fH, fz0, dz, mat.anthraciteInox, 0.01);                          // cabinet
    p.box(-fw + 0.02, fw - 0.02, 0, 0.02, fz0 + 0.05, dz - 0.06, mat.darkTop);            // feet / base grille
    p.box(-fw, fw, split + 0.022, fH, dz, fz1, mat.anthraciteInox, 0.008);                // fridge door
    p.box(-fw, fw, 0.02, split - 0.022, dz, fz1, mat.anthraciteInox, 0.008);              // freezer door
    p.box(-fw + 0.004, fw - 0.004, split - 0.022, split + 0.022, dz + 0.004, fz1 - 0.012, mat.blackSteel);  // recessed handle line at the split
    p.box(-0.055, 0.055, 1.6, 1.66, fz1, fz1 + 0.002, mat.blackGlass);                    // touch display, top centre
    for (const x of [-0.036, -0.012, 0.012, 0.036]) p.box(x - 0.005, x + 0.005, 1.625, 1.635, fz1 + 0.002, fz1 + 0.003, mat.ledStrip);
    p.box(-0.05, 0.05, 1.78, 1.795, fz1, fz1 + 0.002, mat.stainless);                     // silver Beko logo
    p.box(o, o + 0.02, 0, M.ceiling, 0, S, mat.whiteLacquer);                             // tall end panel, south
    for (const s of [-1, 1]) p.box(s > 0 ? fw : -fw - G, s > 0 ? fw + G : -fw, 0, 1.93, 0, 0.004, mat.grille);  // charcoal lining, vent gaps
    p.box(-o, o, 1.93 - 0.006, 1.93, 0.04, S - 0.04, mat.grille);                         // vent grille over the fridge, 4 back
    for (let k = 0; k < 14; k++) p.box(-o + 0.03 + k * 0.06, -o + 0.05 + k * 0.06, 1.923, 1.924, 0.06, S - 0.06, mat.darkTop);  // its slots
    p.box(-o, o, 1.93, M.ceiling, 0, S, mat.whiteLacquer);                                // cupboards over it
    p.box(-0.002, 0.002, 1.95, M.ceiling - 0.02, S, S + 0.003, shadowGap);                // between the two doors
  });

  // --- Laundry: full-height oak joinery on the left, counter and stacked machines ahead ---------
  // Main, site measurements (20 Nov 2026): the column at the window end sits in the laundry (12 deep x 29 long from the
  // window wall, plan y 8.897 to 9.187), not in the kitchen, so the joinery stops at it: 2.010 long (y 6.887 to 8.897).
  const LJ = version === "kareems-changes" ? [7.892, 1.005] : [7.9215, 1.0345];
  item(10.32, LJ[0], "E", p => {  // DWG joinery 2.069 long x 0.617 deep (y 6.887 to 8.956); Main 2.010 (y 6.887 to 8.897)
    p.box(-LJ[1], LJ[1], 0, M.ceiling - 0.05, 0, 0.617, mat.oakVeneer);
    fronts(p, -LJ[1], LJ[1], 0.05, 2.5, 0.617, 0.55);
    for (const x of [-0.6, -0.05, 0.5]) {
      p.box(x - 0.24, x + 0.24, 0.08, 0.45, 0.78, 0.8, mat.oakVeneer);
      p.box(x - 0.2, x + 0.2, 0.12, 0.42, 0.6, 0.78, mat.applianceWhite, 0.02);
    }
  });
  // Counter between the joinery and the machines (half-width): x 10.937 to 11.535; Main (26 Oct, the WC
  // partition 0.202 west) x 10.937 to 11.375. Main's upper houses an Ariston Aures Slim Multi 9.5 kW instant heater.
  const cw = version === "kareems-changes" ? 0.219 : 0.299;
  item(10.937 + cw, 9.18, "S", p => {
    p.box(-cw, cw, 0.1, 0.88, 0, 0.6, mat.oakVeneer);
    for (const y of [0.36, 0.62]) p.box(-cw + 0.01, cw - 0.01, y - 0.002, y + 0.002, 0.6, 0.603, mat.walnut);
    p.box(-cw, cw, 0.88, 0.92, 0, 0.62, mat.marbleTop);
    if (!["kareems-changes", "karims-version"].includes(version)) {
      p.box(-cw, cw, 1.6, 2.5, 0, 0.35, mat.oakVeneer);
      p.box(-cw, cw, 1.58, 1.6, 0.05, 0.3, mat.ledStrip);
      return;
    }
    // The upper cabinet keeps its oak carcass and openable door. Main houses an Ariston instant heater in it, with
    // storage left round it; Karim's version still has its original compact water heater and pipework.
    const c = new THREE.Group(), q = part(c), D = 0.45, t = 0.018, y0 = 1.6, y1 = 2.5;
    p.g.add(c);
    for (const s of [-1, 1]) q.box(s < 0 ? -cw : cw - t, s < 0 ? -cw + t : cw, y0, y1, 0, D - 0.02, mat.oakVeneer);  // sides
    for (const y of [y0, y1 - t]) q.box(-cw, cw, y, y + t, 0, D - 0.02, mat.oakVeneer);                            // bottom, top
    q.box(-cw + t, cw - t, y0 + t, y1 - t, 0, 0.01, honeyOak);                                                     // back
    q.box(-cw, cw, y0 - 0.02, y0, 0.05, D - 0.05, mat.ledStrip);                                                   // strip onto the counter
    if (version !== "kareems-changes") {
      const hz = 0.01 + 0.03 + 0.18;  // heater centre: 3 cm of pipes behind it, its front 3 cm inside the door
      const heaterH = 0.40, heaterW = 0.22, heaterD = 0.09;
      q.box(-heaterW / 2, heaterW / 2, y0 + 0.2, y0 + 0.2 + heaterH, hz, hz + heaterD, mat.applianceWhite, 0.025);
      q.box(-0.025, 0.025, y0 + 0.2 + heaterH * 0.48, y0 + 0.2 + heaterH * 0.52, hz + heaterD, hz + heaterD + 0.004, mat.grille, 0.02);  // thermostat detail
      for (const [x, m] of [[-0.07, mat.chrome], [0.07, mat.brass]]) {  // cold in, hot out: down from its base to valves
        q.cyl(x, hz + heaterD / 2, 0.009, y0 + t, y0 + 0.2, m, 12);
        q.box(x - 0.02, x + 0.02, y0 + 0.08, y0 + 0.11, hz - 0.02, hz + heaterD / 2 + 0.02, mat.chrome, 0.005);
        q.cyl(x, 0.02, 0.009, y0 + t, y0 + 0.06, m, 12);
      }
      q.cyl(0.1, 0.02, 0.006, y0 + 0.3, y0 + 0.86, mat.applianceWhite, 8);  // supply cable down the back corner
    } else {
      // Ariston Aures Slim Multi 9.5 kW instant heater (22 W x 30.4 H x 11 D cm), centred, flat on the back panel with
      // its face to the door; bottom at 1.80 (outlet ~1.90). The cabinet's other ~78% stays storage round it.
      const white = mat.applianceWhite.clone(); white.roughness = 0.75; white.clippingPlanes = mat.applianceWhite.clippingPlanes;
      const hy0 = 1.8, hy1 = hy0 + 0.304, z0 = 0.01, z1 = z0 + 0.11;
      q.box(-0.11, 0.11, hy0, hy1, z0, z1, white, 0.012);
      q.box(-0.05, 0.05, hy0 + 0.07, hy0 + 0.15, z1, z1 + 0.004, mat.greyLacquer, 0.003);  // control panel
      const dial = q.cyl(0, 0, 0.018, -0.006, 0.006, mat.grille, 24);                         // temperature dial on the panel
      dial.position.set(-0.015, hy0 + 0.11, z1 + 0.01);
      dial.rotation.x = Math.PI / 2;
      q.box(0.025, 0.031, hy0 + 0.107, hy0 + 0.113, z1 + 0.004, z1 + 0.007, mat.downlight);  // power LED
      if (typeof document !== "undefined") {  // "ARISTON" on its face (canvas: browser only, not check_furnish's node run)
        const cv = document.createElement("canvas");
        cv.width = 512; cv.height = 128;
        const g2 = cv.getContext("2d");
        g2.fillStyle = "#1b1d22"; g2.font = "bold 92px Helvetica, Arial, sans-serif"; g2.textAlign = "center"; g2.textBaseline = "middle";
        g2.fillText("ARISTON", 256, 64);
        const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
        const label = new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.6 });
        adopt(label);
        q.face(-0.08, 0.08, hy1 - 0.075, hy1 - 0.035, z1 + 0.001, label, false);
      }
      for (const [x, m] of [[-0.05, mat.chrome], [0.05, mat.brass]]) {  // cold in, hot out: down from its base to angle valves
        q.cyl(x, 0.05, 0.008, y0 + 0.07, hy0, m, 12);
        q.box(x - 0.018, x + 0.018, y0 + 0.04, y0 + 0.07, z0, 0.065, mat.chrome, 0.004);
      }
      q.cyl(0.08, 0.03, 0.007, hy1, y1 - t, white, 8);  // 10 mm² supply up off its top, out through the cabinet top
    }
    const door = new THREE.Group(), dq = part(door);
    door.position.set(-cw, 0, D - 0.02);
    c.add(door);
    dq.box(0.0015, 2 * cw - 0.0015, y0, y1, 0, 0.02, mat.oakVeneer);
    dq.box(2 * cw - 0.04, 2 * cw - 0.025, y0 + 0.02, y0 + 0.18, 0.02, 0.035, mat.walnut, 0.004);  // finger pull, low on the free edge
    c.userData.openable = { id: version === "kareems-changes" ? "laundry-upper" : "laundry-heater",
      label: version === "kareems-changes" ? "Laundry upper cupboard" : "Water heater cupboard",
      leaves: [{ obj: door, axis: "y", open: -88 * Math.PI / 180 }],  // stops short of the tall joinery's face
      anchor: new THREE.Vector3(0, 2.0, D + 0.06), reach: 1.8, duration: 0.6 };
  });
  item(version === "kareems-changes" ? 11.675 : 11.835, 9.18, "S", p => {  // DWG stacked washer and dryer 0.60 x 0.60 (x 11.535 to 12.135; Main's 11.375 to 11.975 since 26 Oct)
    if (["kareems-changes", "karims-version"].includes(version)) {
      // Oak side panels frame the machine (left one standing on the counter top's end, right one filling the 2 cm to the
      // east wall, plan x 11.995 in Main since 26 Oct; 6 cm to 12.197 elsewhere). The window behind it is gone from the DXF, so the wall is solid.
      // Main (kareems-changes): Karim 9 Nov: 35 cm base, one drawer. Karim's version keeps the taller 0.76 base.
      const y0 = version === "kareems-changes" ? 0.35 : 0.76;
      const machineH = version === "kareems-changes" ? 0.85 : 0.84;  // LG washer-dryer on Main (top at 1.20)
      p.box(-0.3, 0.3, 0, 0.1, 0.04, 0.58, mat.darkTop);                                  // recessed plinth
      if (version === "kareems-changes") {
        p.box(-0.3, 0.3, 0.1, 0.33, 0, 0.6, mat.oakVeneer);                               // one pull-out drawer box, front flush
        p.box(-0.29, 0.29, 0.328, 0.332, 0.6, 0.603, mat.walnut);                         // shadow line under the washer shelf
        p.box(-0.1, 0.1, 0.26, 0.275, 0.6, 0.615, mat.walnut, 0.005);                     // finger pull
        p.box(-0.3, 0.3, 0.33, y0, 0, 0.6, mat.oakVeneer);                                // washer shelf (0.33–0.35)
      } else {
        // Batch 25 Oct (Karim t305, reference photo): taller oak base (0.76, a pull-out laundry basket shelf over a
        // plinth drawer) lifts the 0.84 machine so its top meets the upper's underside at 1.60, no gap.
        p.box(-0.3, 0.3, 0.1, 0.4, 0, 0.6, mat.oakVeneer);                                // drawer box, front flush
        p.box(-0.29, 0.29, 0.398, 0.402, 0.6, 0.603, mat.walnut);                         // shadow line under the basket shelf
        p.box(-0.1, 0.1, 0.33, 0.345, 0.6, 0.615, mat.walnut, 0.005);                     // finger pull
        p.box(-0.3, 0.3, 0.4, 0.42, 0, 0.6, mat.oakVeneer);                               // basket shelf
        p.box(-0.3, 0.3, y0 - 0.02, y0, 0, 0.6, mat.oakVeneer);                           // washer shelf
        p.box(-0.3, 0.3, 0.42, y0 - 0.02, 0, 0.01, honeyOak);                             // back of the basket bay
        p.box(-0.24, 0.24, 0.43, 0.7, 0.08, 0.56, mat.applianceWhite, 0.02);              // laundry basket
      }
      p.box(-0.318, -0.3, 0.92, 1.6, 0, 0.6, mat.oakVeneer);                              // left frame panel, on the counter top
      p.box(0.3, version === "kareems-changes" ? 0.32 : 0.362, 0, M.ceiling - 0.1, 0, 0.6, mat.oakVeneer);  // right frame / filler to the wall
      p.box(-0.3, 0.3, y0, y0 + machineH, 0.02, 0.6, mat.applianceWhite, 0.02);
      const ring = mesh(new THREE.TorusGeometry(0.17, 0.025, 10, 40), mat.chrome, p.g);
      ring.position.set(0, y0 + 0.4, 0.615);
      const door = mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.02, 32), mat.smokedGlass, p.g);
      door.rotation.x = Math.PI / 2; door.position.set(0, y0 + 0.4, 0.61);
      p.box(-0.3, 0.3, 1.6, 2.5, 0, 0.6, mat.oakVeneer);
      return;
    }
    p.box(-0.3, 0.3, 0, 0.42, 0, 0.6, mat.oakVeneer);
    p.box(-0.25, 0.25, 0.1, 0.36, 0.45, 0.62, mat.applianceWhite, 0.02);
    for (const y0 of [0.45]) {
      p.box(-0.3, 0.3, y0, y0 + 0.84, 0.02, 0.6, mat.applianceWhite, 0.02);
      const ring = mesh(new THREE.TorusGeometry(0.17, 0.025, 10, 40), mat.chrome, p.g);
      ring.position.set(0, y0 + 0.4, 0.615);
      const door = mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.02, 32), mat.smokedGlass, p.g);
      door.rotation.x = Math.PI / 2; door.position.set(0, y0 + 0.4, 0.61);
    }
    p.box(-0.3, 0.3, 1.6, 2.5, 0, 0.6, mat.oakVeneer);
  });

  // --- Entrance: built-in console beside the front door, bench and pebble mirror facing it, gallery --------
  // DWG L (2furni): a shallow piece on the column's face (x 9.819 to 10.2585, 0.26 deep) and the console beside it
  // (x 10.2585 to 11.3486, wall to side wall, 0.42 deep), both fronts on y 4.0201. As the entrance render: the column
  // piece is a low cream cabinet with a vase and books on it, walnut fluting above, a downlight in its oak header;
  // the console is an oak frame with an LED cove round its inside, a cream seat on a drawer, a lit open shoe shelf
  // under it, brass hooks and a tall backlit rounded mirror on the wall.
  const cream = mat.whiteLacquer.clone();
  cream.color.setRGB(0.93, 0.87, 0.78);
  cream.clippingPlanes = mat.whiteLacquer.clippingPlanes;
  const rust = mat.linenBlush.clone();
  rust.color.setRGB(0.72, 0.38, 0.27);
  rust.clippingPlanes = mat.linenBlush.clippingPlanes;
  const coveWall = mat.limewash.clone();  // the wall inside the frame, warmed by the cove
  coveWall.emissive = new THREE.Color(0xff9d55);
  coveWall.emissiveIntensity = 0.3;
  coveWall.clippingPlanes = mat.limewash.clippingPlanes;
  item(0, 3.6001, "N", p => {  // local x = -plan x, z = plan y - 3.6001 (the wall face)
    const W = 3.6001, C = 3.7597, F = 4.0201, XA = 9.819, XB = 10.2585, XE = 11.3486, H = 2.35, HB = 2.17, T = 0.045;
    const B = (x0, x1, y0, y1, h0, h1, m, r = 0) => p.box(-x1, -x0, h0, h1, y0 - W, y1 - W, m, r);
    const rounded = (x0, x1, h0, h1, r) => {  // rectangle with all four corners rounded, in local x
      const s = new THREE.Shape(), a = -x1, b = -x0;
      s.moveTo(a + r, h0); s.lineTo(b - r, h0); s.absarc(b - r, h0 + r, r, -Math.PI / 2, 0, false);
      s.lineTo(b, h1 - r); s.absarc(b - r, h1 - r, r, 0, Math.PI / 2, false);
      s.lineTo(a + r, h1); s.absarc(a + r, h1 - r, r, Math.PI / 2, Math.PI, false);
      s.lineTo(a, h0 + r); s.absarc(a + r, h0 + r, r, Math.PI, Math.PI * 1.5, false);
      return s;
    };
    // Column piece, 0.44 wide: oak post on the door side, cream cabinet to 0.90 under an oak top, walnut fluting
    // up to the oak header, downlight and LED strip in the header washing the fluting.
    B(XA, XA + 0.035, C, F, 0, H, mat.oakVeneer);
    B(XA + 0.035, XB, C + 0.02, F - 0.03, 0, 0.05, shadowGap);  // recessed plinth
    B(XA + 0.035, XB, C, F, 0.05, 0.865, cream);
    B(XA + 0.035, XB, F, F + 0.003, 0.83, 0.834, shadowGap);  // finger pull under the top
    B(XA + 0.035, XB, C, F, 0.865, 0.9, mat.oakVeneer);
    B(XA + 0.035, XB, C, C + 0.012, 0.9, HB, mat.walnut);
    for (let x = XA + 0.045; x + 0.018 <= XB; x += 0.03) B(x, x + 0.018, C + 0.012, C + 0.03, 0.9, HB, mat.oakVeneer);
    B(XA + 0.035, XB, C, F, HB, H, mat.oakVeneer);
    B(XA + 0.045, XB - 0.01, C + 0.035, C + 0.05, HB - 0.008, HB, mat.ledStrip);
    p.cyl(-(XA + XB) / 2, F - 0.08 - W, 0.03, HB - 0.004, HB, mat.downlight, 16);
    B(9.87, 10.03, C + 0.04, C + 0.2, 0.9, 0.92, mat.sheet, 0.003);  // small books
    B(9.88, 10.02, C + 0.05, C + 0.19, 0.92, 0.94, mat.oatmeal, 0.003);
    // Console, 1.09 wide, wall to side wall: oak posts and header 4.5 cm thick, the full 0.42 deep.
    B(XB, XB + T, W, F, 0, H, mat.oakVeneer);
    B(XE - T, XE, W, F, 0, H, mat.oakVeneer);
    B(XB + T, XE - T, W, F, HB, H, mat.oakVeneer);
    B(XB + T, XE - T, W, F, 0, 0.05, mat.oakVeneer);  // shoe shelf base
    B(XB + T, XE - T, W, W + 0.015, 0.05, 0.28, honeyOak);  // and its lit back lining
    B(XB + T, XE - T, W + 0.015, W + 0.03, 0.268, 0.28, mat.ledStrip);  // LED strips along the back and under the drawer
    B(XB + T, XE - T, F - 0.06, F - 0.04, 0.27, 0.278, mat.ledStrip);
    const shoes = [[10.42, mat.walnut], [10.66, mat.sheet], [10.9, mat.walnut], [11.14, mat.linenBlush]];
    for (const [x, m] of shoes) for (const dx of [-0.055, 0.055]) {  // pairs, toes out: sole, low toe, higher heel
      B(x + dx - 0.042, x + dx + 0.042, W + 0.08, W + 0.34, 0.05, 0.065, m === mat.sheet ? mat.oatmeal : shadowGap, 0.006);
      B(x + dx - 0.04, x + dx + 0.04, W + 0.22, W + 0.34, 0.06, 0.1, m, 0.035);
      B(x + dx - 0.04, x + dx + 0.04, W + 0.08, W + 0.23, 0.06, 0.14, m, 0.035);
    }
    B(XB + T, XE - T, W, F, 0.28, 0.39, cream);  // drawer, two fronts
    B((XB + XE) / 2 - 0.002, (XB + XE) / 2 + 0.002, F, F + 0.003, 0.29, 0.38, shadowGap);
    B(XB + T + 0.005, XE - T - 0.005, W + 0.005, F, 0.39, 0.46, mat.boucle, 0.03);  // upholstered seat, top at 0.46
    B(10.33, 10.72, W + 0.05, W + 0.17, 0.46, 0.82, rust, 0.06).rotation.x = -0.22;  // terracotta cushion
    // LED cove round the inside, set back against the wall, and the wall it lights.
    p.face(-(XE - T), -(XB + T), 0.46, HB, 0.002, coveWall, true);
    B(XB + T, XE - T, W + 0.005, W + 0.03, HB - 0.006, HB, mat.ledStrip);
    for (const x of [XB + T, XE - T - 0.006]) B(x, x + 0.006, W + 0.005, W + 0.03, 0.46, HB, mat.ledStrip);
    // Tall mirror with rounded corners (0.46 x 1.20, 0.75 to 1.95) on the door side, glowing round its edge.
    const mx0 = 10.36, mx1 = 10.82;
    mesh(new THREE.ShapeGeometry(rounded(mx0 - 0.025, mx1 + 0.025, 0.725, 1.975, 0.105)), mat.ledStrip, p.g, false).position.z = 0.008;
    const glass = mesh(new THREE.ExtrudeGeometry(rounded(mx0, mx1, 0.75, 1.95, 0.08), { depth: 0.01, bevelEnabled: false, curveSegments: 12 }), mat.mirror, p.g, false);
    glass.position.z = 0.012;
    // Three brass hooks beside it, a linen scarf on the first and a bag on the third.
    for (const x of [10.95, 11.07, 11.19]) {
      B(x - 0.007, x + 0.007, W, W + 0.06, 1.6, 1.614, mat.brass);
      B(x - 0.007, x + 0.007, W + 0.05, W + 0.064, 1.6, 1.64, mat.brass, 0.005);
    }
    B(10.89, 11.01, W + 0.03, W + 0.06, 1.0, 1.61, mat.oatmeal, 0.015);
    B(11.08, 11.3, W + 0.03, W + 0.11, 1.2, 1.4, mat.walnut, 0.02);  // leather bag on the third
    for (const x of [11.12, 11.26]) B(x - 0.006, x + 0.006, W + 0.065, W + 0.075, 1.4, 1.6, mat.walnut);
  });
  plant(10.13, 3.89, 0.5, 0.07, 0.9);  // cream vase of olive branches on the column piece
  // Facing the front door, as the entrance render: tall pebble mirror (0.78 x 1.55, thin oak frame, warm LED glow
  // behind) just above a cream boucle bench (DWG 1.20 x 0.40, 0.45 high) on two rounded block legs, a dusty-pink throw
  // over its right end; one brass and opal pill sconce right of the mirror over a rounded oak shelf (DWG 0.40 x 0.18).
  const dustyPink = mat.linenBlush.clone();
  dustyPink.color.setRGB(0.74, 0.5, 0.45);
  dustyPink.clippingPlanes = mat.linenBlush.clippingPlanes;
  sized(item(["kareems-changes", "karims-version"].includes(version) ? 8.607 : 8.512, ["kareems-changes", "karims-version"].includes(version) ? 5.525 : 5.55, "S", p => {
    const w = 0.78, h = 1.55, yc = 0.5 + h / 2;  // bottom 5 cm above the bench
    // Pebble outline grown (dz > 0) or shrunk by about dz all round: narrower top leaning left, fuller lower right
    const outline = dz => new THREE.CatmullRomCurve3([[-0.5, 0.95], [0.1, 1], [0.6, 0.85], [0.92, 0.35], [1, -0.3], [0.9, -0.86],
      [0.5, -1], [-0.5, -1], [-0.9, -0.86], [-0.98, -0.3], [-0.88, 0.45]]
      .map(([u, v]) => new THREE.Vector3(u * (w / 2 + dz), v * (h / 2 + dz), 0)), true).getPoints(80).map(v => new THREE.Vector2(v.x, v.y));
    mesh(new THREE.ShapeGeometry(new THREE.Shape(outline(0.05))), mat.ledStrip, p.g, false).position.set(0, yc, 0.004);  // glow on the wall
    const ring = new THREE.Shape(outline(0));
    ring.holes.push(new THREE.Path(outline(-0.022)));
    mesh(new THREE.ExtrudeGeometry(ring, { depth: 0.03, bevelEnabled: false, curveSegments: 4 }), mat.oakVeneer, p.g).position.set(0, yc, 0.012);
    mesh(new THREE.ShapeGeometry(new THREE.Shape(outline(-0.02))), mat.mirror, p.g, false).position.set(0, yc, 0.03);
    p.box(-0.6, 0.6, 0.26, 0.45, 0, 0.4, mat.boucle, 0.09);  // seat slab
    for (const s of [-1, 1]) {  // block legs, open between
      p.box(s > 0 ? 0.38 : -0.6, s > 0 ? 0.6 : -0.38, 0.025, 0.3, 0, 0.4, mat.boucle, 0.09);
      p.box(s > 0 ? 0.39 : -0.59, s > 0 ? 0.59 : -0.39, 0, 0.025, 0.01, 0.39, mat.oakVeneer, 0.01);
    }
    p.box(0.08, 0.42, 0.45, 0.462, 0.02, 0.41, dustyPink, 0.004);   // throw over the seat
    p.box(0.08, 0.42, 0.07, 0.462, 0.41, 0.422, dustyPink, 0.004);  // hanging down the front
    for (let x = 0.095; x < 0.42; x += 0.02) p.box(x - 0.003, x + 0.003, 0.02, 0.07, 0.414, 0.418, dustyPink);  // fringe
  }), ["kareems-changes", "karims-version"].includes(version) ? 1.025 : 1, 1);  // Main / Karim's: 123 wide as on the plan (26 Oct; Edit AI had 134)
  item(9.365, 5.55, "S", p => {  // DWG shelf 0.40 x 0.18, rounded front corners, top at 1.02; books, reed diffuser
    const s = new THREE.Shape(), r = 0.08;
    s.moveTo(-0.2, 0); s.lineTo(0.2, 0); s.lineTo(0.2, 0.18 - r); s.absarc(0.2 - r, 0.18 - r, r, 0, Math.PI / 2, false);
    s.lineTo(-0.2 + r, 0.18); s.absarc(-0.2 + r, 0.18 - r, r, Math.PI / 2, Math.PI, false); s.lineTo(-0.2, 0);
    const geo = new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: false, curveSegments: 12 });
    geo.rotateX(Math.PI / 2);
    mesh(geo, mat.oakVeneer, p.g).position.y = 1.02;
    p.box(-0.17, -0.02, 1.02, 1.04, 0.03, 0.14, mat.sheet, 0.003);  // small books
    p.box(-0.16, -0.03, 1.04, 1.06, 0.035, 0.135, mat.oatmeal, 0.003);
    p.cyl(-0.095, 0.085, 0.025, 1.06, 1.15, mat.bronzeGlass, 16);  // reed diffuser
    for (const a of [-0.25, -0.1, 0.05, 0.2]) p.cyl(-0.095 + Math.sin(a) * 0.06, 0.085, 0.002, 1.12, 1.36, mat.walnut, 4).rotation.z = -a;  // reeds fanning out
  });
  plant(9.465, 5.46, 0.5, 0.065, 1.02);  // cream vase of olive branches on the shelf
  item(9.28, 5.55, "S", p => {  // brass and opal pill sconce, right of the mirror
    p.box(-0.025, 0.025, 1.42, 1.64, 0, 0.012, mat.brass, 0.012);
    p.box(-0.008, 0.008, 1.5, 1.516, 0.012, 0.07, mat.brass);
    p.cyl(0, 0.07, 0.034, 1.51, 1.57, mat.brass, 24);
    mesh(new THREE.CapsuleGeometry(0.042, 0.2, 8, 20), mat.lampShade, p.g, false).position.set(0, 1.71, 0.07);
  });
  sconce(9.33, 3.6, "N", 1.75);  // Karim 17 Nov 2026: the west sconce (7.63) is gone; the breaker panel takes that wall
  item(8.48, 3.72, "N", p => {  // front door per render 29: walnut leaf with rounded top corners, deep surround, long brass pull
    p.roundTop(-0.56, 0.56, 0, 2.25, 0.3, -0.02, 0.06, mat.walnut);
    p.roundTop(-0.46, 0.46, 0, 2.14, 0.22, 0.04, 0.02, mat.oakVeneer);
    // Pull on the latch side: Main's door hinges on the west jamb since dad's review (Karim 11 Nov 2026), so the pull is east.
    p.box(-0.33, -0.3, 0.7, 1.5, 0.06, 0.09, mat.brass);
  });
  plant(11.1, 4.72, 1.6, 0.24); plant(7.64, 5.3, 1.75, 0.2);  // olives on the side wall clear of the console seat, and left of the bench
  // Karim 23 Nov 2026: the paintings stay; the four picture lights (south-wall 208, west-wall 173 and stacked 209/145)
  // become one light at 210, centred on the west gallery wall (y 3.60–4.55).
  art(7.0, 3.6, "N", 0.75, 1.05, 1.45, 0, false); art(6.72, 3.62, "N", 0.5, 0.5, 1.3, 1, false);
  [[3.85, 0.36, 0.48, 1.75], [4.3, 0.36, 0.36, 1.45], [3.95, 0.3, 0.3, 1.2]].forEach(([y, w, h, z], k) => art(6.51, y, "E", w, h, z, k, false));
  named(item(6.51, 4.075, "E", p => {
    const barC = 2.10, lw = 0.40;
    p.box(-0.015, 0.015, barC - 0.02, barC + 0.06, 0, 0.1, mat.brass);
    p.box(-lw / 2, lw / 2, barC - 0.02, barC + 0.02, 0.06, 0.13, mat.brass, 0.015);
  }), "picture light over the entrance gallery");
  rug(7.1, 4.3, 10.9, 5.1, mat.art[1]);

  // --- Reception: TV wall with lit oak niches, two sofas, armchair -----------------------------
  named(item(17.25, 3.67, "E", p => {  // per render 10: a plaster TV box standing proud of a built-out run
    // holding two tall rounded oak-lined niches (south), and a lit rounded oak recess under the TV.
    // North end (local x 1.72) meets the reception column at plan y 5.3914 — keep that edge flat/flush.
    const KC = ["kareems-changes", "karims-version"].includes(version);
    // Kareem's: the TV box face is flush with the reception column's face as the DXF and survey draw it (plan x
    // 17.542, DWG 207.9471), one continuous surface. Main (Karim, 3 Dec 2026, v8: the engineer draws the column 32
    // deep): TV box 0.32 and the recessed run 0.18 off the DWG back line (x 17.2622), so the run front is x 17.4422,
    // 0.14 behind the box (the box face is x 17.5822, 4 cm proud of the model's 0.28 column). The run is 0.80 from the
    // south wall face (plan y 2.0705, local -1.5995) to -0.7995: 10 / 25 niche / 10 / 25 niche / 10. The box is 2.073
    // from the column seam (edge local -0.353, plan y 3.317): TV 167.3 with 20 each side. A straight diagonal cut joins
    // them over the 0.4465 between (the DWG wall is 3.321, so the diagonal takes the 2.95 cm over the 3.29 design).
    const H = M.ceiling, edge = KC ? -0.353 : -0.46, D0 = KC ? 0.1922 : 0.28, D1 = KC ? 0.3322 : 0.36;  // run depth, TV box depth
    const dz0 = D0 - 0.28, dz1 = D1 - 0.36;  // shelf styling keeps its distance from the fronts
    // Kareem's: Hisense 75Q7N, 167.3 x 96 x 7.9 cm, in a flat rectangular opening centred over the niche (render).
    const TW = KC ? 1.673 : 1.50, TH = KC ? 0.96 : 0.85, TD = KC ? 0.079 : 0.03;
    const slab = (x0, x1, d, holes) => {
      const s = new THREE.Shape([new THREE.Vector2(x0, 0), new THREE.Vector2(x1, 0), new THREE.Vector2(x1, H), new THREE.Vector2(x0, H)]);
      for (const h of holes) s.holes.push(roundRect(new THREE.Path(), ...h));
      mesh(new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: 12 }), mat.limewash, p.g);
    };
    const lined = (q, x0, x1, y0, y1, r, d) => {  // oak lining and back for a rounded opening d deep
      const ring = roundRect(new THREE.Shape(), x0, x1, y0, y1, r);
      ring.holes.push(roundRect(new THREE.Path(), x0 + 0.018, x1 - 0.018, y0 + 0.018, y1 - 0.018, r - 0.018));
      mesh(new THREE.ExtrudeGeometry(ring, { depth: d, bevelEnabled: false, curveSegments: 12 }), honeyOak, q.g);
      mesh(new THREE.ExtrudeGeometry(roundRect(new THREE.Shape(), x0, x1, y0, y1, r), { depth: 0.01, bevelEnabled: false, curveSegments: 12 }), honeyOak, q.g);
    };
    // Kareem's (Karim t315, 25 Oct 2026): the TV and its low niche are centred on the ELEVATED panel — the proud D1
    // box face from the diagonal cut (local edge -0.353) to the column seam (local 1.72, plan y 5.3914): centre
    // local 0.6835 (plan y 4.3535), 0.1475 clear each side of the 178 low oak niche (0.30-0.69). Nothing goes on the
    // column. The run behind holds the two 25 cm tall niches (r 0.09): 0.10 / 0.25 / 0.10 / 0.25 / 0.10 from the south wall face.
    const tall = KC ? [[-1.4995, -1.2495], [-1.1495, -0.8995]] : [[-1.59, -1.25], [-1.11, -0.77]];
    const low = KC ? [-0.2065, 1.5735, 0.33, 0.69, 0.1] : [-0.4, 1.38, 0.33, 0.69, 0.1];
    const TR = KC ? 0.09 : 0.13;  // tall-niche corner radius
    // Main (26 Oct): the HW-B450F sub (34.3 high) can't stand in the 32.4 clear inside the 18 mm oak lining, so the
    // niche floor drops 3 cm to 0.30 (35.4 clear); styling on the floor follows it by fl.
    const SB = version === "kareems-changes";
    if (SB) low[2] = 0.30;
    const fl = low[2] - 0.33;
    const tcx = (low[0] + low[1]) / 2;
    const n0 = (tall[0][0] + tall[0][1]) / 2 + 1.42, n1 = (tall[1][0] + tall[1][1]) / 2 + 0.94, nl = tcx - 0.49;  // styling follows its niche
    const tvX0 = tcx - TW / 2, tvX1 = tcx + TW / 2;
    const tvY0 = KC ? 0.83 : 0.92, tvY1 = tvY0 + TH;
    // Opening slightly larger than the TV so the set sits in a flat plaster pocket (render).
    const open = KC ? [tvX0 - 0.025, tvX1 + 0.025, tvY0 - 0.025, tvY1 + 0.025, 0.02] : null;
    // Main: Samsung HW-B450F bar (85.88 x 5.9 x 7.5) centred under the TV in a plaster slot 7.5 deep, midway between
    // the niche top (0.69) and the TV opening (0.805), 1.5 cm clear each end and 0.8 cm above and below the bar.
    const bar = [tcx - 0.4294, tcx + 0.4294, 0.7180, 0.7770], slot = SB ? [bar[0] - 0.015, bar[1] + 0.015, bar[2] - 0.008, bar[3] + 0.008, 0.01] : null;
    slab(-1.72, edge, D0, tall.map(([x0, x1]) => [x0, x1, 0.42, 2.2, TR]));
    slab(edge, 1.72, D1, [low, ...(open ? [open] : []), ...(slot ? [slot] : [])]);
    // A straight diagonal cut instead of a square step between the run and the TV box: 0.14 m out over 0.4465 m (Main), else 0.08 over 0.2.
    const splay = KC ? 0.4465 : 0.2, L = Math.hypot(splay, D1 - D0), a = Math.atan2(D1 - D0, splay);
    const wedge = new THREE.Shape([new THREE.Vector2(edge - splay, -D0), new THREE.Vector2(edge, -D0), new THREE.Vector2(edge, -D1)]);
    const wedgeGeo = new THREE.ExtrudeGeometry(wedge, { depth: H, bevelEnabled: false });
    wedgeGeo.rotateX(-Math.PI / 2);  // shape v = -z, extruded up the wall
    mesh(wedgeGeo, mat.limewash, p.g);
    // Each niche is a named part, so Move and Resize can drill into it; resizing one changes its numbers in low / tall.
    p.label("TV niche", q => {
      lined(q, ...low, D1);
      q.box(low[0] + 0.1, low[1] - 0.1, 0.665, 0.675, 0.05, D1 - 0.03, mat.ledStrip);
    }, { src: "low", x: [0, 1] });
    tall.forEach(([x0, x1], k) => p.label(k ? "north tall niche" : "south tall niche", q => {
      lined(q, x0, x1, 0.42, 2.2, TR, D0);
      for (const y of [0.86, 1.3, 1.74]) {
        q.box(x0 + 0.015, x1 - 0.015, y, y + 0.025, 0.01, D0, honeyOak);
        q.box(x0 + 0.03, x1 - 0.03, y - 0.012, y, 0.04, D0 - 0.03, mat.ledStrip);
      }
      q.box(x0 + 0.06, x1 - 0.06, 2.1, 2.112, 0.04, D0 - 0.03, mat.ledStrip);
    }, { src: "tall", at: [k], x: [0, 1] }));
    // Shelf styling as rendered: vases, books, a bowl.
    p.cyl(-1.42 + n0, 0.15 + dz0, 0.045, 1.765, 1.97, mat.linenSage, 16, 0.065); p.cyl(-0.94 + n1, 0.15 + dz0, 0.035, 1.765, 1.99, mat.linenSlate, 16, 0.06);
    for (const [x, y] of [[-1.47 + n0, 1.325], [-0.99 + n1, 0.885], [-1.0 + n1, 1.325]]) for (let k = 0; k < 4; k++) p.box(x + k * 0.03, x + k * 0.03 + 0.025, y, y + 0.2 - (k % 2) * 0.03, Math.max(0.06 + dz0, 0.015), 0.24 + dz0, k % 2 ? mat.linenBlush : mat.walnut);
    p.cyl(-1.42 + n0, 0.15 + dz0, 0.05, 0.445, 0.6, mat.planter, 16);
    p.box(0.95 + nl, 1.15 + nl, 0.345 + fl, 0.4 + fl, 0.08 + dz1, 0.26 + dz1, mat.whiteLacquer);
    p.cyl(0.2 + nl, 0.15 + dz1, 0.05, 0.345 + fl, 0.52 + fl, mat.clearGlass, 16);
    if (SB) {
      p.label("soundbar", q => {
        q.box(slot[0], slot[1], slot[2], slot[3], 0, D1 - 0.075, mat.limewash);  // back of the slot
        q.box(...bar, D1 - 0.075, D1, mat.blackSteel, 0.01);
      });
      // Sub 18.4 x 34.3 x 29.5 at the niche's left end, clear of the corner curve, on the oak floor. It is deeper than
      // the box (29.22), so it stands through a cut-out in the 1 cm oak back and sits 3 mm proud of the face.
      p.label("subwoofer", q => {
        const x0 = low[0] + 0.105;
        q.box(x0, x0 + 0.184, low[2] + 0.018, low[2] + 0.018 + 0.343, 0, 0.295, mat.blackSteel, 0.008);
      });
    }
    // TV centred over the niche; on Kareem's it sits in the opening so the face reads flat with the plaster.
    const z0 = KC ? D1 - TD : D1, z1 = KC ? D1 : D1 + TD;
    p.box(tvX0, tvX1, tvY0, tvY1, z0, z1, mat.blackSteel);
    p.face(tvX0 + 0.01, tvX1 - 0.01, tvY0 + 0.01, tvY1 - 0.01, z1 + 0.001, mat.screen);
    p.box(-1.72, edge - splay, 0, 0.08, D0, D0 + 0.012, mat.oakVeneer);
    p.box(edge, 1.72, 0, 0.08, D1, D1 + 0.012, mat.oakVeneer);
    const skirt = p.box(-L / 2, L / 2, 0, 0.08, -0.006, 0.006, mat.oakVeneer);
    skirt.position.set(edge - splay / 2 - Math.sin(a) * 0.006, 0.04, (D0 + D1) / 2 + Math.cos(a) * 0.006);
    skirt.rotation.y = -a;
  }), "TV library wall");
  // Kareem's Changes: sofa, prints and split AC centred on the south wall's visible face, x 17.462 (TV-wall run,
  // 0.08 behind the column-flush TV box) to 21.222 (east wall), so x 19.342; side table and plant each mid-way in
  // the 0.855 m left either side (1.4525 from the centre). Main (Karim t355): 19.338, mid-way between the DWG's
  // run front (17.4545) and east wall (21.2222), where its AC, sofa and side table now sit too.
  const KC = ["kareems-changes", "karims-version"].includes(version), SC = version === "kareems-changes" ? 19.338 : 19.342, SO = 1.4525;
  item(KC ? SC : 18.86, 2.103, "N", p => sofa(p, 2.05, 1.02, mat.boucle, [mat.linenSlate, mat.linenBlush, mat.linenSlate]));  // DWG, clear of the pier
  item(21.027, 4.165, "W", p => sofa(p, 2.0, 0.92, mat.boucle, [mat.linenSlate, mat.linenBlush]));  // centred on the DWG sofa, back on its back line, clear of the curtains
  // Main 11 Nov 2026: slid 0.40 south (was y 5.95) so its back (y 5.56) clears the divider curtain; its front is ~4 cm off the coffee table.
  item(version === "karims-version" ? 18.33 : 19.1, version === "karims-version" ? 4.59 : 5.55, "S", p => {  // DWG armchair, as rendered: open walnut lounge frame, slate cushions, blush pillow
    const cw = mat.walnut, cf = mat.linenSlate;  // frame, upholstery (the black in e9f8dba undone, 26 Oct)
    for (const s of [-1, 1]) {
      const x = s * 0.36;
      p.box(x - 0.025, x + 0.025, 0.56, 0.6, 0.04, 0.8, cw, 0.012);  // arm
      p.box(x - 0.025, x + 0.025, 0, 0.58, 0.68, 0.73, cw, 0.012).rotation.x = -0.1;  // front leg
      p.box(x - 0.025, x + 0.025, 0, 0.66, 0.06, 0.11, cw, 0.012).rotation.x = 0.15;  // back leg
      p.box(x - 0.02, x + 0.02, 0.2, 0.25, 0.1, 0.74, cw, 0.01);  // seat rail
    }
    p.box(-0.33, 0.33, 0.25, 0.39, 0.14, 0.74, cf, 0.05).rotation.x = -0.08;
    p.box(-0.33, 0.33, 0.36, 0.88, 0.07, 0.21, cf, 0.05).rotation.x = -0.32;
    p.box(-0.06, 0.24, 0.46, 0.74, 0.2, 0.33, mat.linenBlush, 0.07).rotation.set(-0.3, 0, 0.2);
  });
  rug(17.9, 2.906, 20.5, 5.506);  // centred on the coffee table
  item(19.008, 4.206, "W", p => {  // DWG coffee table 1.03 x 0.62, long side along the sofa: oval marble top on two walnut drums
    const top = p.cyl(0, 0, 0.515, 0.36, 0.42, mat.marbleTop, 40); top.scale.z = 0.6;
    for (const x of [-0.25, 0.25]) p.cyl(x, 0, 0.15, 0, 0.36, mat.walnut, 24);
  });
  // DWG side table (Kareem's: in the east corner, 0.10 clear of the curtain stack at y 2.76)
  item(...(KC ? [SC + SO, 2.45] : [20.341, 2.687]), "S", p => { p.cyl(0, 0, 0.205, 0.52, 0.56, mat.marbleTop, 32); p.cyl(0, 0, 0.11, 0, 0.52, mat.walnut, 24); });
  if (KC) plant(SC - SO, 2.45, 1.6, 0.24);  // clear of the TV-wall run (x 17.462)
  else plant(17.6, 2.33, 1.6, 0.24);
  // Two 1.05 x 1.30 m framed prints as in render 11, 0.30 m apart and centred over the sofa, on the south
  // wall's built-out face (y 2.0705, flush with the pier: the recesses either side are filled to it).
  // Kareem's: under the centred AC (bottom 2.21) 1.25 m tall prints can't clear both it and the sofa back
  // (0.86), so 1.00 x 0.90: frame 1.02 to 1.97, picture lights to 2.085, 0.125 under the AC.
  if (KC) for (const x of [SC - 0.665, SC + 0.665]) art(x, 2.0705, "N", 1.0, 0.9, 1.495, x < SC ? 0 : 1);
  else for (const x of [18.195, 19.525]) art(x, 2.0705, "N", 1.0, 1.25, 1.62, x < 19 ? 0 : 1);
  // Curtains either side of each slider (the sofa one 2.00 m, centred on the sofa): sheer on the track nearest
  // the glass, curtains stacked in front, both clear of the sofa back (x 21.027).
  for (const [y0, y1, e] of [[3.135, 5.195, 0.363], [6.24, 7.979, 0.40]]) {  // Main 7 Nov 2026: stacks inside each opening's pocket
    for (const y of [y0 - e + 0.225, y1 + e - 0.225]) item(21.22, y, "W", p => {
      const m = mesh(curtainGeometry(0.45, CH), mat.curtain, p.g); m.position.set(0, CY, CZ);
    });
    item(21.22, (y0 + y1) / 2, "W", p => { const m = mesh(curtainGeometry(y1 - y0 + 0.1, CH - 0.01), mat.sheer, p.g); m.position.set(0, CY, SZ); });
  }
  // Reception / dining divider curtain (Karim 11 Nov 2026), on the divider slot's centre line (y 5.651). One wave-fold panel
  // (~2.2x fullness, ~8 m of fabric on ~60 gliders at 6 cm, 0.12 wave pitch): drawn back it stacks 0.65 wide x ~0.09 deep
  // at the window end, its top up in the east wall slot (x 21.212), and draws west all the way to the column face
  // (17.542); nothing stacks at the column. Built drawn back (open). Walk: stand near it and tap / click / E to draw
  // it closed, again to open it (interact.js gathers the panel about its stack end: scale, not slide).
  {
    const DX = (17.542 + 21.222) / 2, east = 21.212 - DX, w = 21.212 - 17.552, stack = 0.65;
    const leaves = [];
    const cg = item(DX, 5.651, "S", p => {
      const panel = new THREE.Group(); panel.position.set(east, 0, 0); p.g.add(panel);
      const geo = curtainGeometry(w, CH - 0.03); geo.translate(-w / 2, CY - 0.015, 0);  // from the window end west to the column; top 0.03 lower (0.12-deep slot)
      mesh(geo, mat.curtain, panel);
      panel.scale.set(stack / w, 1, 1.3);  // drawn back: gathered to the 0.65 stack, folds ~0.09 deep (fits the 0.12 slot)
      leaves.push({ obj: panel, scale: new THREE.Vector3(1, 1, 1) });
    });
    cg.userData.openable = { id: "reception-divider-curtain", label: "Curtain", verbs: ["Close", "Open"], leaves,
      anchor: new THREE.Vector3(0, 1.3, 0), reach: 2.2, duration: 1.4 };
  }
  const NCAC = version === "naghams-changes" || ["kareems-changes", "karims-version"].includes(version);  // Nagham's Changes: wall-mounted splits, no ducted AC
  if (NCAC) {
    // Slim ceiling-fixed double track over each slider (sheer and curtain runs), as long as the curtain stacks.
    // (Main, 7 Nov 2026: no surface tracks; the curtains run in the ceiling pocket.)
    // 1.5 hp split on the south wall's built-out face, east of the right-hand print (frame edge x 20.05),
    // 0.20 short of the east wall and clear of the curtain stack (y 2.76): 0.85 W x 0.29 H x 0.22 D, top 2.40.
    // Kareem's: centred on the wall over the sofa and prints, top raised to 2.50 (0.10 under the ceiling).
    if (KC) ac(SC, 2.0705, "N", 2.5, 0.85, 0.29, 0.22, true);
    else ac(20.6, 2.0705, "N", 2.4, 0.85, 0.29, 0.22, true);
  } else {
    // One plaster curtain box along the whole east wall. The ACs are concealed (ducted) units in metal
    // boxes on the terrace over each slider (see Terrace), each feeding a linear grille in the box face.
    item(21.222, (1.94 + 9.2905) / 2, "W", p => p.box(-3.67525, 3.67525, 2.1, M.ceiling, 0, 0.3, mat.limewash));  // to the dining north wall (straight at y 9.2905 since 29 Nov 2026: hall 7.22)
    for (const [y0, y1] of [[3.165, 5.165], [6.34, 8.08]]) item(21.222, (y0 + y1) / 2, "W", p => {
      p.box(-(y1 - y0) / 2 + 0.1, (y1 - y0) / 2 - 0.1, 2.3, 2.36, 0.3, 0.302, mat.grille);
      for (let k = 1; k < 3; k++) p.box(-(y1 - y0) / 2 + 0.1, (y1 - y0) / 2 - 0.1, 2.3 + k * 0.02 - 0.002, 2.3 + k * 0.02, 0.302, 0.304, mat.applianceWhite);
    });
  }

  // --- Dining: walnut table for six, tub chairs, lantern pendants; buffet wall and coffee bar ----
  // Karim 7 Nov 2026: the whole set (table, chairs, lantern pendants, rug) centred on the DWG table (2furni, x 16.069-18.941,
  // y 7.282-8.409, centre 17.505 / 7.846); it sat 0.90 m east and 0.25 m south of it, so the pendants read off-centre in 2D.
  const DTX = 17.505, DTY = 7.846;
  item(DTX, DTY, "S", p => {
    p.box(-1.2, 1.2, 0.72, 0.76, -0.5, 0.5, mat.walnut, 0.01);
    for (const x of [-0.75, 0.75]) p.box(x - 0.05, x + 0.05, 0, 0.72, -0.3, 0.3, mat.walnut);
  });
  for (const x of [DTX - 0.8, DTX, DTX + 0.8]) {
    item(x, DTY - 1.05, "N", p => chair(p));
    item(x, DTY + 1.05, "S", p => chair(p));
    pendant(x, DTY, 1.75, "lantern");
  }
  item(DTX - 1.45, DTY, "E", p => chair(p)); item(DTX + 1.45, DTY, "W", p => chair(p));
  rug(DTX - 1.8, DTY - 1.3, DTX + 1.8, DTY + 1.3);
  for (const y of [9.286]) {  // Main 29 Nov 2026: dining north wall straight at hall 7.22 (y 9.2905, was 9.5045); column restored on it
    for (const x of [16.25, 17.659]) item(x, y, "S", p => { const m = mesh(curtainGeometry(0.45, CH), mat.curtain, p.g); m.position.set(0, CY, CZ); });
    item(16.955, y, "S", p => { const m = mesh(curtainGeometry(1.26, CH - 0.01), mat.sheer, p.g); m.position.set(0, CY, SZ); });
  }
  // Buffet wall per the DWG and the dining render (15): a plaster mass with a tall lit oak niche (south),
  // then a walnut sideboard under a backlit pebble mirror.
  // Main (10 Nov 2026): Karim's-version 50 cm block (front x 15.2768) and 70 cm run (y 6.787–7.487),
  // with one 10×10 cm 45° chamfer at the south/corridor front corner (40 cm straight south face;
  // flat front 60 cm, y 6.887–7.487). North end is a square cut at y 7.487; the sideboard continues
  // at 50 cm flush against it. Niche unchanged (0.34 × 0.25, y 7.007–7.347, 0.42–2.2, r 0.13,
  // shelves 0.86 / 1.3 / 1.74). The rounded south corner and the S-curve splay are removed.
  named(item(14.79, 8.0, "E", p => {  // local x = plan y - 8, z = plan x - 14.79
    const BK = true;  // lock reader kc-buffet-niche-matches-tv still matches `BK ? [...]`
    const H = M.ceiling, F = 0.4868, F40 = 0.3868, P = 0.182, W0 = -0.0132, TOP = 0.83;
    const B = F, dz = B - 0.462;
    const S = -1.213, N = 1.263;  // plan y 6.787, 9.263 (Main 29 Nov 2026: hall 7.22, buffet wall -> 2.504, sideboard shorter; was N 1.477)
    const Cut = S + 0.70;         // -0.513 → plan y 7.487
    const Bs = S + 0.10;          // -1.113 → plan y 6.887 (south end of the 60 cm flat)
    // Niche 34 centred in the 70 block (Karim 2 Dec 2026): 18 / 34 / 18, y 6.967-7.307, 25 deep.
    const niche = BK ? [-1.033, -0.693, 0.42, 2.2, 0.13] : [-1.033, -0.693, 0.42, 2.2, 0.13], deep = 0.25;
    const dn = (niche[0] + niche[1]) / 2 + 0.6785;
    const face = new THREE.Shape([new THREE.Vector2(Bs, 0), new THREE.Vector2(Cut, 0), new THREE.Vector2(Cut, H), new THREE.Vector2(Bs, H)]);
    face.holes.push(roundRect(new THREE.Path(), ...niche));
    mesh(new THREE.ExtrudeGeometry(face, { depth: F, bevelEnabled: false, curveSegments: 12 }), mat.limewash, p.g);
    // 40 cm-deep south shoulder plus a 10×10 cm 45° corridor chamfer (same extrude-up as the TV-wall diagonal).
    p.box(S, Bs, 0, H, 0, F40, mat.limewash);
    const wedge = (pts) => {
      const sh = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
      const geo = new THREE.ExtrudeGeometry(sh, { depth: H, bevelEnabled: false });
      geo.rotateX(-Math.PI / 2);
      mesh(geo, mat.limewash, p.g);
    };
    wedge([[S, F40], [Bs, F40], [Bs, F]]);                        // south / corridor chamfer
    p.box(S - 0.002, S + 0.002, 0, H, W0, F40, mat.limewash);     // south end face (40 cm straight)
    p.box(Cut - 0.002, Cut + 0.002, 0, TOP, W0, F, mat.limewash); // square north cut below the buffet top
    p.box(Cut - 0.002, Cut + 0.002, TOP, H, P, F, mat.limewash);  // above it, back to the 0.18 panel
    p.box(Cut, N, TOP, H, 0, P, mat.limewash);                    // panel above the sideboard
    const [x0, x1, y0, y1, r] = niche;
    const ly = 2.1, sy = [0.885, 1.325, 1.765];
    p.label("tall niche", p => {
      const ring = roundRect(new THREE.Shape(), x0, x1, y0, y1, r);
      ring.holes.push(roundRect(new THREE.Path(), x0 + 0.018, x1 - 0.018, y0 + 0.018, y1 - 0.018, r - 0.018));
      mesh(new THREE.ExtrudeGeometry(ring, { depth: F, bevelEnabled: false, curveSegments: 12 }), honeyOak, p.g);
      mesh(new THREE.ExtrudeGeometry(roundRect(new THREE.Shape(), x0, x1, y0, y1, r), { depth: F - deep, bevelEnabled: false, curveSegments: 12 }), honeyOak, p.g);
      for (const y of BK ? [0.86, 1.3, 1.74] : [0.86, 1.3, 1.74]) {
        p.box(x0 + 0.015, x1 - 0.015, y, y + 0.025, F - deep, F - 0.01, honeyOak);
        p.box(x0 + 0.03, x1 - 0.03, y - 0.012, y, F - deep + 0.03, F - 0.03, mat.ledStrip);
      }
      p.box(x0 + 0.06, x1 - 0.06, ly, ly + 0.012, F - deep + 0.03, F - 0.03, mat.ledStrip);
    }, { src: "niche", x: [0, 1] });
    p.cyl(-0.76 + dn, F - 0.12, 0.05, sy[0], sy[0] + 0.205, mat.linenSage, 16, 0.065); p.cyl(-0.6 + dn, F - 0.12, 0.04, sy[1], sy[1] + 0.145, mat.planter, 16);
    for (let k = 0; k < 4; k++) p.box(-0.8 + dn + k * 0.03, -0.775 + dn + k * 0.03, sy[2], sy[2] + 0.185 - (k % 2) * 0.03, F - 0.2, F - 0.04, k % 2 ? mat.linenBlush : mat.walnut);
    // Walnut sideboard: Main's finish (two-part carcass, same fronts), square against the cut, 50 cm deep.
    p.label("walnut sideboard", p => {
      p.box(Cut, N - 0.02, 0.12, 0.8, W0, B, mat.walnut);
      p.box(Cut, N - 0.02, 0.8, 0.83, W0, B, mat.walnut);
      fronts(p, Cut, N - 0.02, 0.12, 0.8, B, 0.45);
      p.box(Cut + 0.02, N - 0.05, 0, 0.12, W0, B - 0.06, mat.darkTop);
    });
    p.pebble(0.38875, 1.6, 0.92, 0.8, P + 0.012, mat.mirror, true);  // centred on the wall between the niche-mass cut (y 7.487) and the north wall (y 9.2905)
    p.cyl(0.15, 0.3 + dz, 0.07, 0.83, 1.02, mat.planter, 16, 0.05); p.cyl(1.3, 0.28 + dz, 0.06, 0.83, 1.0, mat.stoneTable, 16, 0.045);
    p.cyl(1.05, 0.3 + dz, 0.045, 0.83, 0.88, mat.blackSteel, 16);
  }), "buffet wall");
  plant(version === "kareems-changes" ? 15.124 : version === "karims-version" ? 15.16 : 15.04, 8.15, 0.5, 0.06, 0.83);
  // 2.25 hp split on the buffet wall panel (x 14.852; Kareem's 14.972), centred on the pebble mirror.
  // Main (10 Nov 2026): mirror + AC centred on the wall from the niche-mass cut (y 7.487) to the north
  // wall (y 9.5045), centre y 8.49575 (moved 20.13 cm south from the old panel centre 8.697).
  // 1.05 W x 0.30 H x 0.23 D, top 2.42, underside 0.12 over the mirror top (2.00) and 0.18 under the ceiling.
  // Main (Karim 2 Dec 2026): Carrier 3 HP indoor unit, 108.2 W x 33.8 H x 22.5 D, centred over the sideboard and mirror,
  // underside 2.112, top 2.45, 15 cm under the 2.60 ceiling.
  if (version === "kareems-changes") ac(14.972, 8.38875, "E", 2.45, 1.082, 0.338, 0.225, true);  // centred cut (7.487) to the straightened north wall (9.2905, hall 7.22)
  else if (version === "karims-version") ac(14.972, 8.697, "E", 2.42, 1.05, 0.3, 0.23, true);
  else if (NCAC) ac(14.852, 8.79, "E", 2.42, 1.05, 0.3, 0.23, true);
  item(20.474, 9.286, "S", p => {  // Main 29 Nov 2026: on the straightened north wall (y 9.2905), east of the restored column. coffee corner (DWG 0.60 deep; 0.66 here for the flip desk), column to wall: walnut base, marble top, lit shelves
    // Two bays: left = a pair of doors (درفة) over Karim's flip desk, stowed on its casters on the floor (water
    // dispenser sits on the top above it); right = drawer stack top to bottom. Opens with a tap / E in Walk.
    // رخامة top 1.00 AFF (was 0.92), 3 cm thick; the desk bay is 1.055 W x 0.625 D x 0.95 H clear for the closed
    // desk's 1.00 x 0.60 x 0.84 (Karim, 27 Oct 2026: bay >= 100 x 62 x 82).
    const c = new THREE.Group(), q = part(c), leaves = []; p.g.add(c);
    const F = 0.64, T = 1.0, X = 0.305;  // door plane (back of the doors); top of the marble; desk bay | drawers divider
    q.box(-0.75, 0.75, 0, T - 0.03, 0, 0.015, mat.walnut);  // carcass back only, interior visible when opened
    q.box(-0.75, 0.75, T - 0.05, T - 0.03, 0.015, F, mat.walnut);  // top panel under the marble
    q.box(X + 0.015, 0.75, 0.1, 0.12, 0, F, mat.walnut);  // plinth shelf (drawer bay; the desk bay is open to the floor)
    q.box(X, X + 0.03, 0, T - 0.05, 0.015, F, mat.walnut);  // divider
    // Desk bay: two doors hinged at the column and at the divider, meeting in the middle.
    const xm = (-0.75 + X + 0.015) / 2;
    const dL = new THREE.Group(); dL.position.set(-0.75, 0, F); c.add(dL);
    part(dL).box(0, xm + 0.75 - 0.002, 0.01, T - 0.035, 0, 0.02, mat.walnut);
    leaves.push({ obj: dL, axis: "y", open: -100 * Math.PI / 180 });
    const dR = new THREE.Group(); dR.position.set(X + 0.015, 0, F); c.add(dR);
    part(dR).box(xm - X - 0.015 + 0.002, 0, 0.01, T - 0.035, 0, 0.02, mat.walnut);
    leaves.push({ obj: dR, axis: "y", open: 100 * Math.PI / 180 });
    // Right bay: three drawers, top to bottom.
    const rh = [[0.12, 0.40], [0.40, 0.68], [0.68, T - 0.035]];
    rh.forEach(([y0, y1], k) => {
      const d = new THREE.Group(); d.position.set(X + 0.015, 0, F); c.add(d);
      part(d).box(0.002, 0.735 - X, y0, y1, 0, 0.02, mat.walnut);
      part(d).box(0.12, 0.31, (y0 + y1) / 2 - 0.01, (y0 + y1) / 2 + 0.01, 0.02, 0.025, mat.blackSteel);  // pull
      leaves.push({ obj: d, slide: new THREE.Vector3(0, 0, 0.35) });
    });
    c.userData.openable = { id: "coffee-corner", label: "Coffee corner", leaves,
      anchor: new THREE.Vector3(0, 0.5, F + 0.08), reach: 1.8, duration: 0.6 };
    // Karim's flip desk (Savouring-style clamshell, custom for a Xiaomi 34" UW): 1.00 L x 0.60 D x 0.84 H closed on
    // 5 cm lockable casters, leg clear 0.68, 16 cm well. Rear-hinged lid 0.55 deep with the monitor bolted (VESA
    // 100) to its underside, screen 15.5-52 cm from the hinge, so lid up at 90 deg = top of screen 0.84 + 0.52 =
    // 1.36 AFF. Two openables, used in turn (the engine runs one motion per tap, and the lid must clear the marble):
    // open the coffee corner (doors), "flip desk" rolls it 0.80 out, "flip desk lid" lifts the lid and monitor.
    const xd = (-0.75 + X) / 2, out = 0.8;
    const desk = new THREE.Group(), r = part(desk); desk.position.set(xd, 0, 0.02); c.add(desk);
    for (const x of [-0.46, 0.46]) for (const z of [0.04, 0.56]) {
      r.cyl(x, z, 0.022, 0.005, 0.045, mat.blackSteel, 16);  // caster wheel
      r.box(x - 0.02, x + 0.02, 0.045, 0.05, z - 0.02, z + 0.02, mat.blackSteel);  // caster plate
      r.box(x - 0.02, x + 0.02, 0.05, 0.84, z - 0.02, z + 0.02, mat.walnut);  // leg
    }
    r.box(-0.48, 0.48, 0.68, 0.70, 0.02, 0.58, mat.oakVeneer);  // well floor, underside 0.68
    for (const x of [-0.5, 0.48]) r.box(x, x + 0.02, 0.68, 0.82, 0.02, 0.58, mat.walnut);  // side aprons
    for (const z of [0, 0.58]) r.box(-0.5, 0.5, 0.68, 0.82, z, z + 0.02, mat.walnut);  // back / front aprons
    r.box(-0.5, 0.5, 0.82, 0.84, 0.55, 0.6, mat.walnut);  // fixed front leaf
    r.cyl(0, 0, 0.006, 0.84 - 0.45, 0.84 + 0.45, mat.chrome, 8).rotation.z = Math.PI / 2;  // rear piano hinge
    const lid = new THREE.Group(), l = part(lid); lid.position.set(0, 0.84, 0); desk.add(lid);
    l.box(-0.5, 0.5, -0.02, 0, 0, 0.55, mat.walnut);
    l.box(-0.06, 0.06, -0.045, -0.02, 0.278, 0.398, mat.blackSteel);  // VESA 100 plate
    // Curved 1500R panel, 81 cm wide, 36.5 cm along the lid, face down (toward the user once the lid is up).
    const band = (r0, r1, w, z0, h, m) => {
      const cy = -0.075 - 1.5, a = Math.asin(w / 2 / r1), s = new THREE.Shape();
      s.moveTo(r1 * Math.cos(Math.PI / 2 - a), cy + r1 * Math.sin(Math.PI / 2 - a));
      s.absarc(0, cy, r1, Math.PI / 2 - a, Math.PI / 2 + a, false);
      s.absarc(0, cy, r0, Math.PI / 2 + a, Math.PI / 2 - a, true);
      mesh(new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 24 }), m, lid).position.z = z0;
    };
    band(1.502, 1.53, 0.81, 0.155, 0.365, mat.blackSteel);
    band(1.5, 1.502, 0.79, 0.165, 0.345, mat.screen);
    for (const x of [-0.46, 0.46]) l.cyl(x, 0.155, 0.007, -0.201, 0.061, mat.blackSteel, 8).rotation.x = Math.atan2(0.25, 0.08);  // gas struts
    desk.userData.openable = { id: "coffee-flip-desk", label: "Flip desk", leaves: [{ obj: desk, slide: new THREE.Vector3(0, 0, out) }],
      anchor: new THREE.Vector3(0, 0.6, 0.98), reach: 1.8, duration: 0.9 };
    // The lid's cue is set where the lid sits once the desk is rolled out (cues stay where they were built).
    lid.userData.openable = { id: "coffee-flip-desk-lid", label: "Flip desk lid", leaves: [{ obj: lid, axis: "x", open: -Math.PI / 2 }],
      anchor: new THREE.Vector3(0, 0.05, out + 0.45), reach: 1.8, duration: 0.8 };
    p.box(-0.75, 0.75, T - 0.03, T, 0, F + 0.02, mat.marbleTop);
    p.label("two lit floating shelves", p => {
      for (const y of [1.63, 1.88]) { p.box(-0.75, 0.75, y, y + 0.035, 0, 0.28, mat.oakVeneer); p.box(-0.73, 0.73, y - 0.012, y, 0.03, 0.26, mat.ledStrip); }
    });
    // Espresso machine: steel body over a recessed brew bay, group head, portafilter, steam wand, cup
    // (drawn on the old 0.92 top, lifted to the 1.00 رخامة with the dispenser).
    p.label("espresso machine", p => {
      p.box(0.2, 0.5, 0.92, 0.95, 0.06, 0.42, mat.blackSteel, 0.008);
      p.box(0.2, 0.5, 0.95, 1.12, 0.06, 0.2, mat.chrome, 0.015);
      p.box(0.2, 0.5, 1.12, 1.34, 0.06, 0.4, mat.chrome, 0.02);
      p.face(0.24, 0.3, 1.2, 1.28, 0.401, mat.blackGlass);
      for (const x of [0.38, 0.42, 0.46]) p.box(x - 0.012, x + 0.012, 1.22, 1.25, 0.4, 0.41, mat.blackSteel, 0.004);
      p.cyl(0.35, 0.3, 0.035, 1.07, 1.12, mat.chrome, 20);
      p.box(0.335, 0.365, 1.05, 1.075, 0.3, 0.5, mat.blackSteel, 0.012);
      p.cyl(0.46, 0.34, 0.005, 0.99, 1.12, mat.chrome, 8);
      p.cyl(0.35, 0.3, 0.032, 0.95, 1.01, mat.whiteLacquer, 16, 0.026);
    }).position.y = T - 0.92;
    // Fresh 2-tap countertop water dispenser, 31.5 W x 54 H x 42.5 D cm, at the column end (over the left bay)
    p.label("two-tap countertop water dispenser", p => {
      p.box(-0.694, -0.379, 0.92, 1.46, 0, 0.425, mat.blackSteel, 0.03);
      p.box(-0.6, -0.47, 1.32, 1.38, 0.425, 0.43, mat.blackGlass);
      for (const x of [-0.6, -0.48]) p.box(x - 0.02, x + 0.02, 1.13, 1.2, 0.41, 0.45, mat.chrome);
      p.box(-0.68, -0.39, 0.93, 0.95, 0.3, 0.44, mat.chrome);
    }).position.y = T - 0.92;
  });
  // (Main, 7 Nov 2026: the dining window's LED bar is now the curtain pocket's LED.)
  // Main (dad's review, Karim 11 Nov 2026): the old fold-down monitor desk is gone (the flip desk in the coffee corner
  // replaced it); its 45 cm socket stays. Karim's version keeps it.
  if (version === "karims-version") item(18.55, 9.502, "S", p => {
    const c = new THREE.Group(), q = part(c), leaves = []; p.g.add(c);
    // Shallow wall-mounted box: clear monitor cavity and bottom-hinged worktop.
    q.box(-0.42, 0.42, 0.75, 1.425, 0, 0.025, mat.limewash);
    for (const x of [-0.42, 0.395]) q.box(x, x + 0.025, 0.75, 1.425, 0.025, 0.23, mat.limewash);
    q.box(-0.42, 0.42, 1.4, 1.425, 0.025, 0.23, mat.limewash);
    q.box(-0.42, 0.42, 0.725, 0.75, 0, 0.23, mat.limewash);
    q.box(-0.39, 0.39, 0.775, 1.4, 0.025, 0.04, mat.oakVeneer);
    q.box(-0.32, 0.32, 0.98, 1.355, 0.055, 0.095, mat.blackSteel);
    q.box(-0.30, 0.30, 1.0, 1.335, 0.095, 0.099, mat.screen);
    const d = new THREE.Group(); d.position.set(0, 0.75, 0.23); c.add(d);
    part(d).box(-0.42, 0.42, 0, 0.65, 0, 0.025, mat.limewash);
    part(d).box(-0.395, 0.395, 0.025, 0.625, -0.008, 0, mat.oakVeneer);
    leaves.push({ obj: d, axis: "x", open: Math.PI / 2 });
    c.userData.openable = { id: "dining-window-fold-desk", label: "Fold-down monitor desk", leaves, anchor: new THREE.Vector3(0, 1.08, 0.3), reach: 1.8, duration: 0.7 };
  });
  if (["kareems-changes", "karims-version"].includes(version)) item(32.33, 6.912, "S", p => {
    const w = 0.42, h = 0.62, back = 0.015, front = 0.23;
    const c = new THREE.Group(), q = part(c), leaves = []; p.g.add(c);
    q.box(-w, w, 1.05, 1.05 + h, back, front - 0.035, mat.limewash);
    q.box(-w + 0.025, w - 0.025, 1.075, 1.075 + h - 0.05, back + 0.01, back + 0.025, mat.whiteLacquer);
    q.box(-w + 0.025, w - 0.025, 1.075, 1.075 + h - 0.05, front - 0.06, front - 0.035, mat.limewash);
    q.box(-w + 0.025, -w + 0.05, 1.075, 1.075 + h - 0.05, back + 0.025, front - 0.06, mat.limewash);
    q.box(w - 0.05, w - 0.025, 1.075, 1.075 + h - 0.05, back + 0.025, front - 0.06, mat.limewash);
    q.box(-w + 0.05, w - 0.05, 1.075, 1.09, back + 0.025, front - 0.06, mat.limewash);
    q.box(-w + 0.05, w - 0.05, 1.075 + h - 0.065, 1.075 + h - 0.05, back + 0.025, front - 0.06, mat.limewash);
    q.box(-0.3, 0.3, 1.3, 1.32, 0.12, 0.17, mat.blackSteel);
    q.box(-0.285, 0.285, 1.32, 1.59, 0.12, 0.14, mat.blackGlass);
    q.box(-w, w, 1.05, 1.075, front - 0.025, front, mat.limewash);
    const door = new THREE.Group(); door.position.set(0, 1.05, front - 0.025); c.add(door);
    part(door).box(-w, w, 0, 0.025, 0, 0.025, mat.limewash);
    leaves.push({ obj: door, axis: "x", open: -105 * Math.PI / 180 });
    c.userData.openable = { id: "dining-fold-down-desk", label: "Fold-down desk", leaves, anchor: new THREE.Vector3(0, 1.38, front + 0.06), reach: 1.8, duration: 0.6 };
  });
  plant(20.75, 6.25, 1.5, 0.25);  // in the pier between the sofa window and the slider, north of the divider curtain's stack (Main 11 Nov 2026: was 5.77, h 1.7)

  // --- Terrace: decking, L bench, lounge set, BBQ counter ----------
  const T = { x0: 21.47, x1: 24.76, y0: 1.78, y1: 9.4 };  // no pergola, per the client
  // Concealed AC in a 60 x 60 cm louvred box over each slider, finished in the wall colour: its bottom
  // 30 cm over the door head (doors read 2.10 m), its top 30 cm above it (2.70 m), as wide as the opening.
  if (!NCAC) for (const [y0, y1] of [[2.81, 4.214], [6.34, 8.08]]) item(T.x0, (y0 + y1) / 2, "E", p => {
    const w = (y1 - y0) / 2, b0 = 2.1, b1 = 2.7, D = 0.6;
    p.box(-w, w, b0, b1, 0, D - 0.04, mat.limewash);
    for (const [y, t] of [[b0, 0.025], [b1 - 0.025, 0.025]]) p.box(-w, w, y, y + t, 0, D, mat.limewash);
    for (const s of [-1, 1]) p.box(s * w - (s > 0 ? 0.025 : 0), s * w + (s < 0 ? 0.025 : 0), b0, b1, 0, D, mat.limewash);
    for (let y = b0 + 0.045; y < b1 - 0.04; y += 0.05) p.box(-w + 0.025, w - 0.025, y, y + 0.03, D - 0.04, D - 0.005, mat.limewash).rotation.x = -0.5;
  });
  // L built-in seat on the east and south parapets (Main, 31 Oct 2026, Karim; DWG 2furni L): from the parapet face a
  // 0.28 brick planter (top 0.61, pots on it; not on the parapet top), a 0.10 masonry back rising 0.50 above the seat
  // (top 0.95), then a 0.80 seat (Karim 2 Dec 2026, was 0.60): hollow storage under lift-up teak lids (top 0.40, 5 cm
  // cushion to 0.45).
  // Planter 0.28 (Karim 15 Nov 2026, was 0.20): wide enough that the back's seat face lines up with the east pier's
  // face (x 24.7634, 0.38 from the parapet), so the east leg runs on to the pier (y 5.5, was 5.443) and the pier closes
  // the planter: no return, no step. 0.98 from the parapet in all; the seat moved 8 cm out on both legs. The south leg
  // starts on the house wall face (x 21.4723, was 21.489). A fixed seat in the corner.
  // Front (Karim's section, 12 Nov 2026): the WPC cladding over the brick front comes down flush with the
  // lid and turns back under itself as a 6 cm lip, 6 cm off the floor; the brick under it is recessed 6 cm; the LED
  // strip sits under that lip and washes the floor (no strip up at the lid any more).
  // A soft warm glow on the floor in front of a toe-kick LED (browser only: check_furnish's node run has no canvas).
  // Plan rectangle [X0, X1] x [Y0, Y1] at floor level; `bright` names the edge under the LED ("N", "S", "E" or "W" side).
  let glowTex = null;
  const floorGlow = (X0, X1, Y0, Y1, bright) => {
    if (typeof document === "undefined") return;
    if (!glowTex) {
      const cv = document.createElement("canvas"); cv.width = 4; cv.height = 128;
      const g2 = cv.getContext("2d"), gr = g2.createLinearGradient(0, 0, 0, 128);
      gr.addColorStop(0, "rgba(255,179,97,1)"); gr.addColorStop(0.25, "rgba(255,170,90,0.55)"); gr.addColorStop(1, "rgba(255,160,80,0)");
      g2.fillStyle = gr; g2.fillRect(0, 0, 4, 128);
      glowTex = new THREE.CanvasTexture(cv); glowTex.colorSpace = THREE.SRGBColorSpace;
    }
    const m = new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false });
    adopt(m);
    const W = X1 - X0, H = Y1 - Y0, g = mesh(new THREE.PlaneGeometry(1, 1), m, root, false);
    g.castShadow = g.receiveShadow = false;
    g.rotation.order = "YXZ";
    g.rotation.x = -Math.PI / 2;  // lie flat; texture v=1 (top of the canvas, brightest) points to plan +y
    g.rotation.y = { N: 0, S: Math.PI, E: -Math.PI / 2, W: Math.PI / 2 }[bright];
    const across = bright === "N" || bright === "S";
    g.scale.set(across ? W : H, across ? H : W, 1);
    const cx = (X0 + X1) / 2, cy = (Y0 + Y1) / 2;
    g.position.set(cx, levelAt(cx, cy) + 0.003, -cy);
    g.renderOrder = 2;
  };
  {
    const PX = 25.143, PY = 1.78, WX = 21.4723, EY = 5.5;                       // parapet faces, house wall, pier face (DWG)
    // Main (Karim 2 Dec 2026): 1.18 from the parapet = planter 0.28 + back 0.10 + seat 0.80. The planter is solid brick to
    // 0.61 with the plant pots on it (0.61-0.95, the parapet 1.10); the back's seat face is on the east pier face again.
    const PIER = 24.7634, PW = 0.28, SD = 0.80, PLT = 0.61;
    const p1x = PX - PW, p1y = PY + PW, b1x = p1x - 0.1, b1y = p1y + 0.1;        // planter strip, back wall (Main: b1x = PIER + 0.03)
    const s1x = b1x - SD, s1y = b1y + SD;                                        // seat front
    const IX = 23.3, IY = 3.0, SEAT = 0.36, LID = 0.04, CUSH = 0.05, BACK = 0.95;
    const CL = 0.02, RC = 0.06, FW = 0.12;  // WPC cladding, the toe recess (6 deep, 6 high), front wall depth (brick + WPC)
    item(IX, IY, "S", p => {
      // a plan rectangle [X0, X1] x [Y0, Y1] from height y0 to y1 (this item faces S: local x = plan x, z = -plan y)
      const pb = (q, X0, X1, Y0, Y1, y0, y1, m, r = 0) => q.box(X0 - IX, X1 - IX, y0, y1, IY - Y1, IY - Y0, m, r);
      // planter: brick 0.28 against the parapets to 0.61, run on to the house wall and the east pier (they close its ends)
      pb(p, WX, PX, PY, p1y, 0, PLT - 0.02, mat.render);
      pb(p, p1x, PX, p1y, EY, 0, PLT - 0.02, mat.render);
      pb(p, WX, PX, PY, p1y, PLT - 0.02, PLT, mat.darkTop);
      pb(p, p1x, PX, p1y, EY, PLT - 0.02, PLT, mat.darkTop);
      // masonry back, rendered, with a stone coping
      pb(p, WX, p1x, p1y, b1y, 0, BACK - 0.02, mat.render);
      pb(p, b1x, p1x, b1y, EY, 0, BACK - 0.02, mat.render);
      pb(p, WX, p1x, p1y, b1y, BACK - 0.02, BACK, mat.stoneTable, 0.004);
      pb(p, b1x, p1x, b1y, EY, BACK - 0.02, BACK, mat.stoneTable, 0.004);
      // storage boxes: floor, the front (brick + WPC, toe recess + LED), end walls and module dividers
      pb(p, WX, s1x, b1y, s1y - FW, 0, 0.05, mat.concrete);
      pb(p, s1x + FW, b1x, s1y, EY, 0, 0.05, mat.concrete);
      pb(p, WX, s1x + FW, s1y - FW, s1y - CL, RC + CL, SEAT, mat.render);           // south front: brick above the lip
      pb(p, s1x + CL, s1x + FW, s1y - FW, EY, RC + CL, SEAT, mat.render);           // east front: brick above the lip
      pb(p, WX, s1x + FW, s1y - FW, s1y - RC, 0, RC, mat.render);                   // south brick base, recessed 6 cm
      pb(p, s1x + RC, s1x + FW, s1y - FW, EY, 0, RC, mat.render);                   // east brick base, recessed 6 cm
      pb(p, WX, s1x + CL, s1y - CL, s1y, RC, SEAT, mat.walnut);                     // south WPC cladding, flush with the lid
      pb(p, s1x, s1x + CL, s1y - CL, EY, RC, SEAT, mat.walnut);                     // east WPC cladding
      pb(p, WX, s1x + RC, s1y - RC, s1y - CL, RC, RC + CL, mat.walnut);             // south WPC lip, turned back under
      pb(p, s1x + CL, s1x + RC, s1y - RC, EY, RC, RC + CL, mat.walnut);             // east WPC lip
      pb(p, WX + 0.02, s1x + 0.0375, s1y - 0.045, s1y - 0.03, RC - 0.008, RC, mat.ledStrip);  // LED under the south lip
      pb(p, s1x + 0.03, s1x + 0.045, s1y - 0.0375, EY - 0.02, RC - 0.008, RC, mat.ledStrip);  // LED under the east lip
      pb(p, s1x + FW, b1x, b1y, s1y - FW, 0, SEAT, mat.render);                     // corner: solid, fixed top
      pb(p, WX, WX + 0.05, b1y, s1y - FW, 0, SEAT, mat.render);                     // west end
      pb(p, s1x + FW, b1x, EY - 0.05, EY, 0, SEAT, mat.render);                     // north end
      pb(p, s1x, b1x, b1y, s1y, SEAT, SEAT + LID, mat.walnut, 0.005);              // corner top
      pb(p, s1x + 0.02, b1x - 0.02, b1y + 0.02, s1y - 0.02, SEAT + LID, SEAT + LID + CUSH, mat.boucle, 0.025);
      const sx = (s1x - WX) / 4, sy = (EY - s1y) / 4;
      for (let k = 1; k < 4; k++) {                                                // dividers under the lid joints
        pb(p, WX + k * sx - 0.025, WX + k * sx + 0.025, b1y, s1y - FW, 0.05, SEAT, mat.render);
        pb(p, s1x + FW, b1x, s1y + k * sy - 0.025, s1y + k * sy + 0.025, 0.05, SEAT, mat.render);
      }
      // hinged lids, one openable each: teak boards and cushion (the LED is down at the floor now)
      const lid = (k, south) => {
        const c = new THREE.Group(), b = new THREE.Group(), h = new THREE.Group(), q = part(h);
        p.g.add(c); c.add(b); b.add(h);
        const w = (south ? sx : sy) / 2 - 0.004;
        // b: on the hinge line at the back wall face, its -z pointing to the seat front; h: the leaf, turning about x
        if (south) b.position.set(WX + (k + 0.5) * sx - IX, SEAT, IY - b1y);
        else { b.position.set(b1x - IX, SEAT, IY - (s1y + (k + 0.5) * sy)); b.rotation.y = Math.PI / 2; }
        q.box(-w, w, 0, LID, -SD, -0.004, mat.walnut, 0.005);                                   // teak lid, 0.80 to the lip
        q.box(-w + 0.02, w - 0.02, LID, LID + CUSH, -SD + 0.02, -0.03, mat.boucle, 0.025);           // seat cushion
        const ax = b.position.x - (south ? 0 : SD / 2), az = b.position.z + (south ? SD / 2 : 0) * -1;
        c.userData.openable = { id: `terrace-seat-${south ? "s" : "e"}${k + 1}`, label: "Seat storage", leaves: [{ obj: h, axis: "x", open: 78 * Math.PI / 180 }],
          anchor: new THREE.Vector3(ax, SEAT + 0.12, az), reach: 1.8, duration: 0.7 };
      };
      for (let k = 0; k < 4; k++) { lid(k, true); lid(k, false); }
      // back cushions on the masonry back
      [mat.linenSage, mat.linenBlush, mat.linenSlate, mat.cushionMustard].forEach((m, k) => {
        const c = pb(p, WX + 0.2 + k * 0.68, WX + 0.64 + k * 0.68, b1y + 0.04, b1y + 0.18, SEAT + LID + CUSH, 0.85, m, 0.06); c.rotation.x = 0.15;
      });
      [mat.linenSlate, mat.linenSage, mat.linenBlush, mat.cushionMustard].forEach((m, k) => {
        const c = pb(p, b1x - 0.18, b1x - 0.04, s1y + 0.15 + k * 0.68, s1y + 0.59 + k * 0.68, SEAT + LID + CUSH, 0.85, m, 0.06); c.rotation.z = -0.15;
      });
    });
    floorGlow(WX, s1x, s1y - RC, s1y + 0.35, "S");                                 // the LED's wash on the deck
    floorGlow(s1x - 0.35, s1x + RC, s1y, EY, "E");
    // pots on the planter top (not on the parapet top): grasses along both legs, a taller one at the west end
    // (pots on the parapet side of the 0.28 planter, the spike lights in front of them on the seat side)
    for (let x = 21.75; x < PX - 0.1; x += 0.45) plant(x, PY + 0.11, 0.6, 0.08, PLT);
    for (let y = p1y + 0.3; y < EY - 0.2; y += 0.45) plant(PX - 0.11, y, 0.6, 0.08, PLT);
    plant(21.62, PY + 0.11, 1.3, 0.09, PLT);
    // Plant spike lights (dad's review, Karim 11 Nov 2026): low-voltage uplights staked in the soil strip, washing the
    // plants and parapet: the spotlights above the L-seat, hard-wired from the lighting outlet at the planter corner
    // (Karim 12 Nov 2026: no socket any more; terrace plate, key 3).
    const SOIL = PLT;
    const LS = p1y - 0.07, LE = p1x + 0.07;                                         // light line, 7 cm off the back
    for (const [x, y] of [[22.2, LS], [23.15, LS], [24.1, LS], [LE, LS], [LE, 2.95], [LE, 3.95], [LE, 4.95]])
      named(item(x, y, "S", q => {
        q.cyl(0, 0, 0.007, SOIL, SOIL + 0.14, mat.blackSteel, 8);           // stake
        q.cyl(0, 0, 0.026, SOIL + 0.14, SOIL + 0.21, mat.blackSteel, 16);   // head, aimed up
        q.cyl(0, 0, 0.02, SOIL + 0.21, SOIL + 0.215, mat.ledStrip, 16);     // lens
      }), "plant spike light");
  }
  item(22.826, 3.998, "S", p => p.cyl(0, 0, 0.45, 0, 0.38, mat.stoneTable, 40));  // table, on the DWG table's centre
  item(T.x1, 7.1, "W", p => sofa(p, 2.1, 0.9, mat.boucle, [mat.linenSage, mat.linenBlush, mat.linenSlate]));
  for (const y of [6.3, 7.9]) item(22.1, y, "E", p => {
    p.box(-0.4, 0.4, 0.05, 0.6, 0, 0.8, mat.walnut, 0.02);
    p.box(-0.3, 0.3, 0.3, 0.45, 0.15, 0.78, mat.boucle, 0.05);
    p.box(-0.3, 0.3, 0.45, 0.8, 0.12, 0.3, mat.linenSage, 0.06);
  });
  item(23.35, 7.1, "S", p => p.box(-0.35, 0.35, 0, 0.4, -0.45, 0.45, mat.walnut, 0.02));
  item((T.x0 + T.x1) / 2, 9.27, "S", p => {  // DWG BBQ counter, front at y 8.80 (no sink, per the client)
    // Base as the L-seat (Karim 12 Nov 2026): the front comes down to 6 cm and turns back under as a 6 cm lip, the
    // brick base under it is recessed 6 cm, and the LED strip under the lip washes the floor (the strip along the top
    // of the splashback is gone).
    const len = T.x1 - T.x0, RC = 0.06, CL = 0.02;
    p.box(-len / 2, len / 2, RC + CL, 0.9, 0, 0.47, mat.walnut);
    p.box(-len / 2, len / 2, RC, RC + CL, 0.47 - RC, 0.47, mat.walnut);                 // the lip, turned back under
    p.box(-len / 2, len / 2, 0, RC, 0, 0.47 - RC, mat.render);                          // brick base, recessed 6 cm
    p.box(-len / 2 + 0.03, len / 2 - 0.03, RC - 0.008, RC, 0.47 - 0.045, 0.47 - 0.03, mat.ledStrip);  // LED under the lip
    fronts(p, -len / 2, len / 2, RC, 0.9, 0.47, 0.55);
    p.box(-len / 2, len / 2, 0.9, 0.94, 0, 0.49, mat.stoneTable);
    p.box(-len / 2, len / 2, 0.94, 1.3, 0, 0.02, mat.stoneTable);
    p.box(-0.9, -0.1, 0.94, 1.12, 0.05, 0.45, mat.chrome, 0.02);
    p.box(-0.9, -0.1, 1.12, 1.18, 0.05, 0.4, mat.blackSteel, 0.02);
  });
  floorGlow(T.x0, T.x1, 9.27 - 0.47 - 0.35, 9.27 - 0.47 + 0.06, "N");                // the BBQ counter LED's wash on the deck
  for (const [x, y, h] of [[21.8, 4.75, 1.9], [24.48, 5.81, 1.8], [24.45, 8.45, 1.7]]) plant(x, y, h, 0.28);
  for (const y of [5.0, 8.6]) sconce(T.x0, y, "E", 2.0);
  if (version === "kareems-changes") sconce(21.47, 2.45, "E", 2.2);  // Wall light south of the terrace window, shown on the electrical plan.

  // --- Ceilings: downlights in every indoor room, linear AC grilles in the living spaces ---------
  // Main (4 Nov 2026): its spots are the electrical plan's (electrical-kareems-changes.json, electrical.js), not this grid.
  const rooms = {};
  if (version !== "kareems-changes") for (const f of M.floor) if (f.kind !== "outdoor") (rooms[f.room] ??= []).push(f.outer);
  for (const [name, rings] of Object.entries(rooms)) {
    for (const ring of rings) {
      const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const nx = Math.max(1, Math.round((x1 - x0) / 1.4)), ny = Math.max(1, Math.round((y1 - y0) / 1.4));
      for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
        const x = x0 + (i + 0.5) * (x1 - x0) / nx, y = y0 + (j + 0.5) * (y1 - y0) / ny;
        if (!inRing([x, y], ring) || nearEdge([x, y], ring, 0.35)) continue;
        const d = mesh(new THREE.CircleGeometry(0.045, 20), mat.downlight, ceilingBits, false);
        d.rotation.x = Math.PI / 2;
        d.position.set(x, M.ceiling - 0.002, -y);
      }
    }
  }
  if (!NCAC) for (const [x0, x1, y] of [[17.9, 20.4, 4.9], [16.6, 19.2, 6.2], [16.6, 19.2, 9.0]]) {
    const g = mesh(new THREE.BoxGeometry(x1 - x0, 0.01, 0.08), mat.grille, ceilingBits);
    g.position.set((x0 + x1) / 2, M.ceiling - 0.006, -y);
  }

  // Fade in with the finished rooms (materials are shared, so this is global).
  const mats = [...new Set([...collect(root), ...collect(ceilingBits)])];
  for (const m of mats) m.userData.baseOpacity ??= m.opacity;
  function setReveal(t) {
    revealT = t;
    root.visible = t > 0.01;
    for (const m of mats) fade(m, t);
    for (const m of late) fade(m, t);
    for (const L of lamps) L.intensity = 1.5 * L.userData.power * t;
  }
  return { root, ceilingBits, setReveal, pockets };
}

function collect(obj) {
  const out = [];
  obj.traverse(o => o.material && out.push(...[o.material].flat()));  // a box may carry one material per face
  return out;
}

function inRing([x, y], ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

function nearEdge([x, y], ring, d) {
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[j], [bx, by] = ring[i];
    const L = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = L ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / L)) : 0;
    if (Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)) < d) return true;
  }
  return false;
}

// A rectangle with every corner rounded to r, traced into a THREE.Shape or THREE.Path.
function roundRect(s, x0, x1, y0, y1, r) {
  s.moveTo(x0 + r, y0); s.lineTo(x1 - r, y0); s.absarc(x1 - r, y0 + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x1, y1 - r); s.absarc(x1 - r, y1 - r, r, 0, Math.PI / 2, false);
  s.lineTo(x0 + r, y1); s.absarc(x0 + r, y1 - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(x0, y0 + r); s.absarc(x0 + r, y0 + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

// A gathered curtain: a vertical sheet with soft folds, `w` wide and `h` tall, centred at 0.
function curtainGeometry(w, h, folds = Math.max(3, Math.round(w / 0.12))) {
  const g = new THREE.PlaneGeometry(w, h, folds * 6, 1);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin((p.getX(i) / w) * folds * Math.PI * 2) * 0.035);
  g.computeVertexNormals();
  return g;
}
