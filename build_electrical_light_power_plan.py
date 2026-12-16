#!/usr/bin/env python3
"""Engineer Electrical Plan's electrical layer (plan version id "light-power-plan", the Light and Power Plan until 24 Nov
2026) -> electrical-light-power-plan.json (that version only).

    python3 build_electrical_light_power_plan.py [--qa FILE]    # writes the JSON; --qa logs every placement (registered -> placed)

Source: ONLY the site engineer's latest drawings (Level Up): Power Plan S07 R01, Lighting Plan S08 R01 and the switches
sheet S09 (no revision number): every symbol he drew is one point, at his dimensions and heights, even where they differ
from Main; nothing of Main's electrical plan is carried over. The symbols of his first sheets, read off the PDFs room by
room, are POINTS in light_power_plan_points.py (positions registered onto Main's plan with reg = x_m = (px - a) / s,
y_m = (b - py) / s); R01_DROP / R01_CHANGE / R01_ADD there bring them to R01, and CIRCUIT / PLATES carry S09's switch
codes (each load's `circuit`, each plate's `codes` and gangs; plates sharing a code are two-way). Each point is placed:
  - along its wall / in the ceiling at his written dimension from Main's face of the wall he measured from, else where he
    drew it (registered);
  - wall points snapped onto Main's nearest face of the wall he drew them on, 3 mm proud (model-light-power-plan.js);
  - at the height in his box beside the symbol or his H.L= leader note.
Every point has status "engineer", src L / P / S or combos (light, power, switches sheet; the first letter placed it), pdf
(the symbol's registered centre on that R01 / S09 sheet, display points; pdf_light on S08 R01 when both), dim (what placed
it) and note (anything doubtful, and "R01: ..." for what his revision changed).
"""
import json, math, subprocess, sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from light_power_plan_points import (POINTS, REG, SHEET_M, SHEET_DPI, R01_DROP, R01_CHANGE, R01_ADD,  # noqa: E402
                                     CODES, CIRCUIT, MOTOR, NO_CODE, PLATES, DEC_DROP, DEC_CHANGE, DEC_ADD)

MAIN = "--main" in sys.argv  # Main (kareems-changes): the engineer's layer at R02 + Karim's comments, on Main's walls
# Main: points whose registered spot falls inside a thicker wall of Main's but whose dimensions already land right from
# there (main_electrical_points.py)
MAIN_KEEP = __import__("main_electrical_points").INSIDE_WALL_KEEP if MAIN else set()
OUT = ROOT / ("electrical-kareems-changes.json" if MAIN else "electrical-light-power-plan.json")
MODEL = "model-kareems-changes.js" if MAIN else "model-light-power-plan.js"
M = json.loads(subprocess.run(["node", "-e", f'global.window={{}};require("./{MODEL}");'
                               'process.stdout.write(JSON.stringify(window.MODEL))'], cwd=ROOT,
                              capture_output=True, text=True, check=True).stdout)
CEIL = M["ceiling"]
QA = sys.argv[sys.argv.index("--qa") + 1] if "--qa" in sys.argv else None  # file for the per-point placement log
qa = []

# Main's wall faces (copied from build_electrical.py's face(), which runs its build when imported)
EDGES = []
for w in M["walls"]:
    for ring in [w["outer"], *w.get("holes", [])]:
        for i in range(len(ring)):
            EDGES.append((ring[i - 1], ring[i]))
DIRS = {"N": (0, 1), "S": (0, -1), "E": (1, 0), "W": (-1, 0)}
OPP = {"N": "S", "S": "N", "E": "W", "W": "E"}


def hit(x, y, wall, reach=6.0):
    """Distance from (x, y) to the first wall face towards `wall` (N/E/S/W), or None."""
    dx, dy = DIRS[wall]
    best = None
    for (ax, ay), (bx, by) in EDGES:
        ex, ey = bx - ax, by - ay
        den = dx * ey - dy * ex
        if abs(den) < 1e-12:
            continue
        t = ((ax - x) * ey - (ay - y) * ex) / den
        u = ((ax - x) * dy - (ay - y) * dx) / den
        if 1e-6 < t < reach and -1e-9 <= u <= 1 + 1e-9 and (best is None or t < best):
            best = t
    return best


def face(x, y, wall, proud=0.003):
    t = hit(x, y, wall)
    if t is None:
        raise SystemExit(f"no wall {wall} of ({x}, {y})")
    dx, dy = DIRS[wall]
    return round(x + dx * (t - proud), 4), round(y + dy * (t - proud), 4), t


def inside_wall(x, y):
    """(x, y) inside one of Main's wall solids (outer ring, not in a hole)"""
    def inring(ring):
        c = False
        for i in range(len(ring)):
            (ax, ay), (bx, by) = ring[i - 1], ring[i]
            if (ay > y) != (by > y) and x < ax + (y - ay) * (bx - ax) / (by - ay):
                c = not c
        return c
    return any(inring(w["outer"]) and not any(inring(h) for h in w.get("holes", [])) for w in M["walls"])


def dimmed(x, y, r, log, shift=(0, 0)):
    """Apply the engineer's written dimensions r = [(wall, metres[, '@x..' / '@y..'])] from Main's faces.
    shift: how far the point was brought out of a thicker wall of Main's (the '@' lines move with it)."""
    for spec in r:
        wall, d = spec[0], spec[1]
        ox, oy = x, y
        if len(spec) > 2:
            k, v = spec[2][1], float(spec[2][2:])
            ox, oy = (v + shift[0], y) if k == "x" else (x, v + shift[1])
        t = hit(ox, oy, wall)
        if t is None:
            raise SystemExit(f"dimension: no wall {wall} of ({ox}, {oy})")
        fx, fy = ox + DIRS[wall][0] * t, oy + DIRS[wall][1] * t
        if wall in "WE":
            nx = fx + d if wall == "W" else fx - d
            log.append(f"x {x:.3f} -> {nx:.3f} ({nx - x:+.3f}) {wall} face {fx:.3f} + {d}")
            x = nx
        else:
            ny = fy + d if wall == "S" else fy - d
            log.append(f"y {y:.3f} -> {ny:.3f} ({ny - y:+.3f}) {wall} face {fy:.3f} + {d}")
            y = ny
    return x, y


NAMES = {  # default label head per type
    "spot": "Ceiling spot", "wpspot": "Waterproof ceiling spot", "pendant": "Pendant outlet", "sensor": "Motion sensor (MS)",
    "fan": "Ceiling exhaust fan", "ap": "Wi-Fi access point", "socket": "Socket", "wp": "Waterproof socket",
}
def sheet_pt(sheet, x, y):
    """metres -> the point on his R01 / S09 sheet (L: S08 R01, same frame as REG; P: S07 R01; S: S09; display points)"""
    lx, ly = x * REG["s"] + REG["a"], REG["b"] - y * REG["s"]
    if sheet == "L":
        return [round(lx, 1), round(ly, 1)]
    (a, b, c), (d, e, f) = SHEET_M[sheet]
    px, py = lx * 300 / 72, ly * 300 / 72
    k = 72 / SHEET_DPI
    return [round((a * px + b * py + c) * k, 1), round((d * px + e * py + f) * k, 1)]


P, issues, keyed = [], [], {}
count = Counter()
FIRST = {id(e) for e in POINTS}
for e in POINTS + R01_ADD + DEC_ADD:
    t = e["type"]
    cx, cy = e["reg"]
    regs = [(m[0], m[1]) for m in e["members"]] if e.get("members") else [(cx, cy)]
    for (rx, ry) in regs:
        pdf = sheet_pt(e["src"][0], rx, ry)
        log = []
        shift = (0, 0)
        if MAIN and e.get("wall") and inside_wall(cx, cy) and (e.get("id") or f"{t}-{count[t] + 1}") not in MAIN_KEEP:
            # Main's wall is thicker here (e.g. the dining north wall's build-out): his point falls inside it, so bring it
            # out to Main's face on the room side first; his dimensions and the snap then run from there
            w0 = e["wall"].partition("@")[0]
            tin = hit(cx, cy, OPP[w0])
            if tin is not None:
                dx, dy = DIRS[OPP[w0]]
                ox, oy = dx * (tin + 0.01), dy * (tin + 0.01)
                cx, cy, rx, ry = cx + ox, cy + oy, rx + ox, ry + oy
                shift = (ox, oy)
                log.append(f"inside Main's wall: moved {tin + 0.01:.3f} m {OPP[w0]}")
        # the dimension fixes the cluster's (pair's) centre; each spot keeps its offset from it
        x, y = dimmed(cx, cy, e.get("r") or [], log, shift)
        x, y = x + (rx - cx), y + (ry - cy)
        facing, snap = None, 0
        if e.get("wall"):
            wall, _, at = e["wall"].partition("@")  # "N@x7.4": the face found from x 7.4 (the point is under a window)
            if at:
                ox, oy = (float(at[1:]), y) if at[0] == "x" else (x, float(at[1:]))
                fx, fy, snap = face(ox, oy, wall)
                x, y = (x, fy) if wall in "NS" else (fx, y)
            else:
                x, y, snap = face(x, y, wall)
            facing = OPP[wall]
        elif e.get("facing"):  # on a wall Main's model doesn't have (the terrace parapets): as drawn
            facing = e["facing"]
            if snap > 0.25:
                issues.append(f"{e['room']} {t} {e.get('label', '')}: snap {snap:.2f} m to the {e['wall']} wall")
        count[t] += 1
        pid = f"{t}-{count[t]}"
        room = e["room"]
        lab = e.get("label") or f"{NAMES.get(t, t)} — {room.lower()}"
        h = e.get("h", CEIL)
        d = {"id": e.get("id", pid), "type": t, "room": room, "x": round(x, 4), "y": round(y, 4), "h": round(h, 3),
             "facing": facing, "label": lab, "status": "engineer", "src": e["src"],
             "pdf": [round(pdf[0], 1), round(pdf[1], 1)], "dim": e.get("dim", "registered")}
        if "L" in e["src"][1:]:
            d["pdf_light"] = sheet_pt("L", rx, ry)
        if t == "switch":
            n = e.get("gangs", 0)  # R01_ADD switches: their gangs come from PLATES below
            d["gangs"] = e.get("gang_text") or [f"Lights — {room.lower()} (gang {i + 1}; circuit not marked on the engineer's plan)" for i in range(n)]
            if e.get("two_way"):
                d["two_way"] = e["two_way"]  # the partner's key, turned into its id below
        if e.get("key"):
            keyed[e["key"]] = d["id"]
        if t in ("socket", "wp") and e.get("gang"):
            d["gang"] = e["gang"]
        for k in ("w", "hh"):  # panel sizes as drawn (DB, L.C)
            if e.get(k):
                d[k] = e[k]
        if e.get("unreadable_h"):
            d["h_unreadable"] = True
        if e.get("note"):
            d["note"] = e["note"]
        if e.get("r01"):
            d["note"] = "; ".join(filter(None, [d.get("note"), f"R01: {e['r01']}"]))
        if e.get("dec"):
            d["note"] = "; ".join(filter(None, [d.get("note"), f"1 Dec 2026 sheets: {e['dec']}"]))
        d["_first"] = id(e) in FIRST  # from his first sheets (R01_DROP applies to these only)
        P.append(d)
        if QA:
            qa.append(f"{d['id']:13s} {room[:14]:14s} reg ({rx:.3f},{ry:.3f}) -> ({d['x']:.3f},{d['y']:.3f}) snap {snap:.3f}  {'; '.join(log)}")

for d in P:  # two-way partners (switches marked ديفاتير, linked where his drawing makes the pair obvious)
    if d.get("two_way"):
        d["two_way"] = ",".join(keyed[k] for k in d["two_way"].split(","))  # one or more partners

# R01: what his revised sheets removed / changed (R01_ADD went through the loop above)
P = [d for d in P if not (d["id"] in R01_DROP and d.pop("_first"))]
for d in P:
    d.pop("_first", None)
byid = {d["id"]: d for d in P}
assert len(byid) == len(P), "duplicate ids"
for pid, ch in R01_CHANGE.items():
    d = byid[pid]
    for k, v in ch.items():
        if k == "r":
            log = []
            d["x"], d["y"] = (round(v_, 4) for v_ in dimmed(d["x"], d["y"], v, log))
        elif k == "r01":
            d["note"] = "; ".join(filter(None, [d.get("note"), f"R01: {v}"]))
        else:
            d[k] = v

# 1 Dec 2026: his re-issued sheets (DEC_ADD went through the loop above)
P = [d for d in P if d["id"] not in DEC_DROP]
byid = {d["id"]: d for d in P}
assert len(byid) == len(P), "duplicate ids"
for pid, ch in DEC_CHANGE.items():
    d, log = byid[pid], []
    if "reg" in ch:  # re-placed from his new symbol, snapped to the wall it's drawn on
        rx, ry = ch["reg"]
        if "facing" in ch:  # on a wall Main's model doesn't have (the terrace seat): as drawn
            fx, fy, snap = rx, ry, 0
        else:
            wall = ch.get("wall") or OPP[d["facing"]]
            if MAIN and inside_wall(rx, ry):  # inside a thicker wall of Main's: out to its room-side face first
                tin = hit(rx, ry, OPP[wall])
                if tin is not None:
                    rx, ry = rx + DIRS[OPP[wall]][0] * (tin + 0.01), ry + DIRS[OPP[wall]][1] * (tin + 0.01)
            fx, fy, snap = face(rx, ry, wall)
            d["facing"] = OPP[wall]
        d["x"], d["y"] = fx, fy
        d["pdf_dec"] = [round(rx, 3), round(ry, 3)]
        if snap > 0.25:
            issues.append(f"{pid}: snap {snap:.2f} m to the {wall} wall")
    if "move" in ch:
        d["x"], d["y"] = round(d["x"] + ch["move"][0], 4), round(d["y"] + ch["move"][1], 4)
    if "r" in ch:
        d["x"], d["y"] = (round(v_, 4) for v_ in dimmed(d["x"], d["y"], ch["r"], log))
    for k, v in ch.items():
        if k in ("reg", "wall", "move", "r"):
            continue
        if k == "dec":
            d["note"] = "; ".join(filter(None, [d.get("note"), f"1 Dec 2026 sheets: {v}"]))
        elif k == "note" and not v:
            d.pop("note", None)
        elif k == "unreadable_h":
            d.pop("h_unreadable", None) if not v else d.update(h_unreadable=True)
        else:
            d[k] = v
    if QA:
        qa.append(f"DEC {pid:13s} -> ({d['x']:.3f},{d['y']:.3f}) h {d['h']}  {'; '.join(log)}")

# S09: each load's switch code, each plate's codes (gangs), two-way where a code is on several plates
LOADS = {"spot", "wpspot", "pendant", "walllight", "ledfeed", "curtainled", "fan"}
code_plates = {}
for sid, (codes, _) in PLATES.items():
    for c in codes:
        code_plates.setdefault(c, []).append(sid)
for d in P:
    pid, note = d["id"], []
    if d["type"] in LOADS:
        if pid in CIRCUIT:
            d["circuit"] = CIRCUIT[pid]
            d["label"] += f", switch {CIRCUIT[pid]}"
            if pid in MOTOR:
                d["motor_circuit"] = MOTOR[pid]
                d["label"] += f" (curtain motor {MOTOR[pid]})"
        elif pid in NO_CODE:
            note.append(NO_CODE[pid])
        else:
            raise SystemExit(f"{pid}: a load with no S09 entry (CIRCUIT or NO_CODE)")
        d["src"] += "S"
    if d["type"] == "switch":
        codes, pnote = PLATES[pid]
        d["codes"] = codes
        d["gangs"] = [f"{c} — {CODES[c]}" for c in codes]
        mates = sorted({s for c in codes for s in code_plates[c] if s != pid}, key=lambda s: int(s.split("-")[1]))
        if mates:
            d["two_way"] = ",".join(mates)
        else:
            d.pop("two_way", None)
        if "light switch" in d["label"]:
            tail = d["label"].split(" — ", 1)[1]
            d["label"] = f"{'Two-way ' if mates else ''}{len(codes)}-gang light switch — {tail}"
        d["label"] += f" ({','.join(codes)})"
        note.append(pnote)
        if "S" not in d["src"]:
            d["src"] += "S"
    if any(note):
        d["note"] = "; ".join(filter(None, [d.get("note"), *note]))
for d in P:
    assert "stack" not in d

if MAIN:  # 2 Dec 2026 R02 sheets, 16 Dec 2026 R04 sheets, then Karim's 3 Dec 2026 comments (main_electrical_points.py)
    from main_electrical_points import (R02_DROP, R02_CHANGE, R04_DROP, R04_CHANGE, R04_ADD,  # noqa: E402
                                        KARIM_DROP, KARIM_CHANGE)
    P = [d for d in P if d["id"] not in R02_DROP and d["id"] not in R04_DROP and d["id"] not in KARIM_DROP]
    byid = {d["id"]: d for d in P}
    assert not set(R04_DROP) & set(R04_CHANGE), "R04: a point both dropped and changed"

    def r04_place(d, ch):
        """R04 'reg' [x, y] (+ 'wall'), 'move' [dx, dy], 'r' (his dimensions), in that order; then snap to 'wall'"""
        log = []
        if "reg" in ch:
            d["x"], d["y"] = ch["reg"]
        if "move" in ch:
            d["x"], d["y"] = d["x"] + ch["move"][0], d["y"] + ch["move"][1]
        if "r" in ch:
            d["x"], d["y"] = dimmed(d["x"], d["y"], ch["r"], log)
        if "wall" in ch:
            fx, fy, snap = face(d["x"], d["y"], ch["wall"])
            d["x"], d["y"] = (fx, d["y"]) if ch["wall"] in "WE" else (d["x"], fy)
            d["facing"] = OPP[ch["wall"]]
            if snap > 0.25:
                issues.append(f"{d['id']}: R04 snap {snap:.2f} m to the {ch['wall']} wall")
        d["x"], d["y"] = round(d["x"], 4), round(d["y"], 4)
        if QA:
            qa.append(f"R04 {d['id']:13s} -> ({d['x']:.3f},{d['y']:.3f}) h {d['h']}  {'; '.join(log)}")

    for table, tag in ((R02_CHANGE, "r02"), (R04_CHANGE, "r04"), (KARIM_CHANGE, "karim")):
        if tag == "r04":  # R02 is applied; now the R04 sheets' new points, then their moves (Karim's come after)
            for e in R04_ADD:
                assert e["id"] not in byid, e["id"]
                d = {"id": e["id"], "type": e["type"], "room": e["room"], "x": 0.0, "y": 0.0, "h": e["h"], "facing": None,
                     "label": e["label"], "status": "engineer", "src": e["src"], "dim": e.get("dim", "registered")}
                if "at" in e:  # in the same box stack as that point
                    d["x"], d["y"], d["facing"] = byid[e["at"]]["x"], byid[e["at"]]["y"], byid[e["at"]]["facing"]
                r04_place(d, e)
                for k in ("gang", "codes", "gangs", "circuit", "note"):
                    if k in e:
                        d[k] = e[k]
                if e.get("unreadable_h"):
                    d["h_unreadable"] = True
                d["note"] = "; ".join(filter(None, [d.get("note"), f"16 Dec 2026 R04 sheets: {e['r04']}"]))
                P.append(d)
                byid[d["id"]] = d
            for pid, ch in R04_CHANGE.items():
                r04_place(byid[pid], ch)
        for pid, ch in table.items():
            d = byid[pid]
            for k, v in ch.items():
                if tag == "r04" and k in ("reg", "wall", "move", "r"):
                    continue  # placed above
                if k == "at":
                    d["x"], d["y"], d["facing"] = byid[v]["x"], byid[v]["y"], byid[v]["facing"]
                elif k == "label_sub":
                    assert v[0] in d["label"], (pid, d["label"])
                    d["label"] = d["label"].replace(*v)
                elif k == "note_sub":
                    assert v[0] in d.get("note", ""), (pid, d.get("note"))
                    d["note"] = d["note"].replace(*v)
                elif k == "r02":
                    d["note"] = "; ".join(filter(None, [d.get("note"), f"2 Dec 2026 R02 sheets: {v}"]))
                elif k == "r04":
                    d["note"] = "; ".join(filter(None, [d.get("note"), f"16 Dec 2026 R04 sheets: {v}"]))
                elif k == "karim":
                    d["note"] = "; ".join(filter(None, [d.get("note"), f"Karim, 3 Dec 2026: {v}"]))
                    d["status"] = "requested"
                else:
                    d[k] = v

legend = {
    "spot": "Ceiling spot (engineer's single spot)", "wpspot": "Waterproof ceiling spot", "pendant": "Pendant outlet (دلايات)",
    "walllight": "Wall-light outlet", "ledfeed": "Wall LED outlet", "curtainled": "Curtain-box LED + socket outlet",
    "fan": "Ceiling exhaust fan", "sensor": "Motion sensor (MS)", "ap": "Wi-Fi access point",
    "switch": "Light switch (one gang per S09 code; two-way where a code is on several plates)",
    "shutterout": "Shutter outlet (feed for an electric roller shutter)",
    "shutter": "Shutter button switch", "acsw": "AC switch", "heatersw": "Instant water-heater switch", "boilersw": "Water-heater switch",
    "socket": "Socket (single / double / triple universal)", "wp": "Waterproof socket", "usb": "USB charger outlet",
    "woutlet": "\"W\" outlet (phone charger, per his legend)", "tv": "TV dish outlet", "phone": "Phone outlet (T)", "data": "Data outlet (D)",
    "hdmi": "HDMI cable outlet", "lcp": "Low-current panel (L.C)", "db": "Distribution board (DB)",
}
OUT.write_text(json.dumps({
    "version": "kareems-changes" if MAIN else "light-power-plan",
    "source": ("Site engineer's drawings (Level Up Construction Innovations): Power Plan S07 R04, Switches Plan S09 R04 and "
               "Lighting Plan S08 R02 (16 Dec 2026; built on his R02 / R01 sheets of 1-2 Dec 2026), on Main's walls, plus "
               "Karim's comments of 3 Dec 2026"
               if MAIN else
               "Site engineer's drawings only (Level Up Construction Innovations, Nov 2026): Power Plan S07 R01, Lighting Plan "
               "S08 R01, Switches Plan S09 R01 (sheets re-issued 1 Dec 2026)"),
    "built_by": ("build_electrical_light_power_plan.py --main (edit light_power_plan_points.py / main_electrical_points.py, then rerun)"
                 if MAIN else "build_electrical_light_power_plan.py (edit light_power_plan_points.py, then rerun)"),
    "heights": "metres; his boxed heights and H.L= notes (cm), as written",
    "lighting": "fixtures",
    "legend": legend, "points": P, "lines": [],
}, ensure_ascii=False, indent=1) + "\n")
print(f"{OUT.name}: {len(P)} points")
for k, v in sorted(Counter(p["type"] for p in P).items()):
    print(f"  {k:11s} {v}")
for i in issues:
    print("  CHECK:", i)
if QA:
    Path(QA).write_text("\n".join(qa) + "\n")
