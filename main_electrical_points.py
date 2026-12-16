"""Main's electrical layer = the site engineer's (light_power_plan_points.py, his sheets up to the 1 Dec 2026 re-issue)
brought to his 2 Dec 2026 R02 sheets (Power Plan S07 R02, Switches Plan S09 R02), then to his 16 Dec 2026 sheets (Power
Plan S07 R04, Switches Plan S09 R04, Lighting Plan S08 R02), plus Karim's two comments of 3 Dec 2026. Used only by
`python3 build_electrical_light_power_plan.py --main` (-> electrical-kareems-changes.json). Order: R02, then R04, then
Karim's (so Karim's decisions win over the sheets).

Where the two R02 sheets still disagree, the Power Plan is followed for the points both draw (dresser-side plate at 120,
the terrace-door stack); points only the Switches Plan draws (the guest WC and corridor motion sensors, the dining /
reception divider curtain box G6) are kept.

R04 (16 Dec 2026; found by a vector + text diff of S07 R02 -> R04, S09 R02 -> R04, S08 R01 -> R02, each change checked on
the new sheet; trail in /workspace/apartment-architect/claude-runs/main-r04-2026-12-16/out/REPORT.md): R04_DROP / R04_CHANGE
/ R04_ADD. 'reg' [x, y] + 'wall': placed at that registered / dimensioned spot and snapped 3 mm proud of Main's face of
that wall; 'move' [dx, dy]; 'r' his written dimensions from Main's faces; 'r04': note. Highlights: kitchen worktop sockets
120 -> 130 and the south-wall TV point gone; the bedroom wardrobe LED (A6) now at the north end on the power sheet too;
the reception TV wall re-laid (sockets 130 / 84 soundbar / 40 / 100, TV + HDMI in a 130 box, no data or 50 cm points) with its light switch moved
to the dining side of the divider; master bath plate split 130 (B3,B4) / 120 (B1,B2) with a new curtain-box LED B4; the
terrace-door stack gets a 130 / 120 pair (H1-H3 / H4-H6) and two "0cm GOLA" wall lights H4, H5 by the reception opening.
The living-room door shutter switch Karim dropped on 3 Dec is now gone from R04 too.
"""

R02_DROP = {}

# id -> fields to set. 'at': take x, y, facing from that (already placed) point; 'r02' / 'karim': note added.
R02_CHANGE = {
    "switch-6": {"at": "acsw-2", "h": 1.2,
                 "label": "3-gang light switch — master bedroom, dresser-niche side wall, 120 cm (A3,A4,A5)",
                 "r02": "moved from the door stack to the dresser-niche side wall, beside the AC switch (110) and the 45 "
                        "socket, at 120 (Power Plan R02); the Switches Plan R02 writes 112 here: Power Plan followed"},
    "switch-13": {"h": 1.2, "label_sub": ("110 cm", "120 cm"), "r02": "110 -> 120 (both R02 sheets)"},
    "shutter-3": {"h": 1.1, "r02": "the terrace-door stack is now 120 / 110 / 45: three shutter switches in the 110 box (Power Plan R02)"},
    "shutter-4": {"h": 1.1, "r02": "in the 110 box with the other two shutter switches (Power Plan R02)"},
    "shutter-5": {"h": 1.1, "r02": "120 -> 110, in the 110 box with the other two shutter switches (Power Plan R02)"},
    "socket-61": {"h": 0.45, "label_sub": ("120 cm", "45 cm"), "r02": "120 -> 45, the stack's 45 box (Power Plan R02)"},
}

# --- 16 Dec 2026: Power Plan S07 R04, Switches Plan S09 R04, Lighting Plan S08 R02 ("R04" below for the set) ---------
_P4, _S4, _L2 = "Power Plan S07 R04", "Switches Plan S09 R04", "Lighting Plan S08 R02"
_130 = ("120 cm", "130 cm")
# Reception TV wall: his 0.88 / 1.28 / 1.68 / 1.95 run from the column's north (dining-side) face, y 5.711 in Main (the
# reception-side face is 0.32 further south, 5.391): checked against the registered symbols (within 2 cm)
_COL_N = 5.711
_FROM = "from the north (dining-side) face of the reception column / divider, y 5.711"
R04_DROP = {
    "tv-2": f"kitchen south wall: the TV point and its 180 double socket and HDMI are gone ({_P4})",
    "hdmi-2": f"kitchen south wall: gone with the TV point ({_P4})",
    "socket-28": f"kitchen south wall: the 180 double socket for the TV is gone ({_P4})",
    "socket-48": f"reception TV wall: the 50 cm row is gone; the wall is re-laid 130 / 84 / TV+HDMI 130 / 40 ({_P4})",
    "data-5": f"reception TV wall: both data (D) outlets are gone ({_P4})",
    "data-6": f"reception TV wall: both data (D) outlets are gone ({_P4})",
}
R04_CHANGE = {
    # Kitchen: every worktop socket 120 -> 130 (Power R04)
    **{k: {"h": 1.3, "label_sub": _130, "r04": f"120 -> 130 ({_P4})"}
       for k in ("socket-13", "socket-15", "socket-16", "socket-17", "socket-19", "socket-21", "socket-24")},
    "socket-26": {"h": 1.2, "label_sub": ("90 cm", "120 cm"), "r04": f"kitchen south-wall stack 140 / 90 -> 140 / 120 ({_P4})"},
    "socket-27": {"move": [0.5, 0], "dim": "0.50 east of the 140 / 120 stack (his 0.50, where the TV point was)",
                  "r04": f"moved 0.50 east out of the stack, to where the TV point was, with the W outlet ({_P4})"},
    "woutlet-2": {"move": [0.5, 0], "dim": "0.50 east of the 140 / 120 stack (his 0.50, in the 55 / 45 box with socket-27)",
                  "r04": f"moved 0.50 east with the 55 socket ({_P4})"},
    # Master bedroom: wardrobe LED A6 to the north end (Power R04 now agrees with the Switches sheet)
    "ledfeed-2": {"r": [("N", 0.25)], "dim": "0.25 from the north wall (power sheet R04)",
                  "label": "Wall LED outlet — master bedroom wardrobe, north end, below the ceiling",
                  "r04": f"moved from the south end to the north end, 0.25 from the north wall ({_P4}; {_S4} already drew it "
                         f"there; {_L2} still draws it at the south end: power + switches followed)"},
    # Master bathroom: the door plate splits into 130 (B3,B4) + 120 (B1,B2); the 110 socket stays
    "switch-7": {"codes": ["B1", "B2"], "gangs": ["B1 — master bathroom LED outlets (shower niche, vanity wall)",
                                                  "B2 — master bathroom exhaust fan"],
                 "label": "2-gang light switch — master bathroom, by the door, 120 cm (B1,B2)",
                 "r04": f"B1,B2,B3 -> B1,B2; B3 moves to the new 130 plate above it with B4 ({_S4}, {_P4} 130 / 120 / 110)"},
    # Dining niche (west wall, south of the split AC): LED now 0.40 from his wall line
    "ledfeed-24": {"move": [0, -0.07], "dim": "his 0.40 from the corridor wall line (Main has no wall there: his symbol's "
                                              "registered shift applied, -0.07)",
                   "r04": f"7 cm south, dimensioned 0.40 from the south wall line ({_P4})"},
    # Reception TV wall re-laid (Power R04); the light switch leaves it for the dining side of the divider
    "switch-20": {"reg": [16.842, 5.80], "wall": "S", "room": "Dining",
                  "dim": "0.70 west of the TV-wall face line (x 17.542, the same line his 1.20 to socket-43 runs from), "
                         "to the height box",
                  "label": "3-gang light switch — dining side of the dining / reception divider, 0.70 from the TV-wall line, "
                           "120 cm (G7,G8,G9)",
                  "r04": f"moved off the reception TV wall to the dining (north) face of the divider wall ({_P4}, {_S4})"},
    "socket-47": {"reg": [17.30, round(_COL_N - 0.88, 4)], "wall": "W", "h": 1.3, "gang": 1, "dim": "0.88 " + _FROM + " (to the 130 box)",
                  "label": "Single socket — reception TV wall, 130 cm",
                  "r04": f"double at 120 at the north end -> single at 130, 0.88 from the column's north face ({_P4})"},
    # TV + HDMI (triangle) share the 130 box under them at 0.88 + 0.80 = 1.68: on this wall every outlet is drawn symbol
    # first, its height box right under it (3 socket symbols -> 130 / 84 / 40 boxes; the TV pair -> the second 130 box)
    "tv-3": {"reg": [17.30, round(_COL_N - 1.68, 4)], "wall": "W", "h": 1.3, "label_sub": _130,
             "dim": "0.88 + 0.80 = 1.68 " + _FROM + " (his dimensions, to the 130 box the TV and HDMI share)",
             "r04": f"moved 1.02 m south and 120 -> 130: TV + HDMI share the 130 box at 1.68 from the column's dining-side "
                    f"face ({_P4})"},
    "hdmi-3": {"reg": [17.30, round(_COL_N - 1.68, 4)], "wall": "W", "h": 1.3, "label_sub": _130,
               "dim": "0.88 + 0.80 = 1.68 " + _FROM + " (his dimensions, to the 130 box the TV and HDMI share)",
               "r04": f"moved 0.92 m south and 120 -> 130: TV + HDMI share the 130 box at 1.68 from the column's dining-side "
                      f"face ({_P4})"},
    "ledfeed-25": {"h": 0.7, "dim": "0.20 + 0.75 + 0.80 from the south wall (his chain, unchanged on R04); L.L=+70cm",
                   "label_sub": ("80 cm", "70 cm"),
                   "r04": f"H.L=+80 -> L.L=+70 ({_P4}). He also draws the symbol about 0.23 m further south (under the new 40 "
                          f"socket; {_S4} too), but his 0.80 dimension still lands here: dimension followed"},
    # Dining / terrace-door stack: 130 / 120 / 110 / 45 (was 120 / 110 / 45)
    "switch-18": {"h": 1.3, "label_sub": _130,
                  "r04": f"120 -> 130; a second plate (H4,H5,H6, switch-25) goes in the 120 box ({_P4}, {_S4})"},
    # Entrance console socket: R04 writes 60 now (Karim's height); still a single symbol, so Karim's double stays
    "socket-60": {"r04": f"R04 writes 60 (Karim's 3 Dec height) but still draws a single socket: Karim's double kept ({_P4})"},
    # Living room: R04 drops the door-side shutter switch too
    "shutter-6": {"r04": f"the living-room shutter outlet is wired to this switch on R04 and the door-side one is gone, as "
                         f"Karim asked on 3 Dec ({_P4})"},
}
_GOLA = "0cm GOLA (his note): taken as an outlet at floor level in a gola / recessed profile"
R04_ADD = [
    {"id": "switch-24", "type": "switch", "room": "Master bathroom", "at": "switch-7", "h": 1.3, "src": "PS",
     "codes": ["B3", "B4"], "gangs": ["B3 — master bathroom spots", "B4 — master bathroom curtain-box LED (east wall)"],
     "label": "2-gang light switch — master bathroom, by the door, 130 cm (B3,B4)", "dim": "the 130 box of his 130 / 120 / 110 stack",
     "r04": f"new 130 plate above the 120 one ({_P4}; codes {_S4})"},
    {"id": "curtainled-7", "type": "curtainled", "room": "Master bathroom", "src": "LS", "reg": [2.119, 8.903], "wall": "E",
     "h": 2.5, "unreadable_h": True, "circuit": "B4", "dim": "registered (north end of his 10 cm box along the east wall)",
     "label": "Curtain-box LED + socket outlet — master bathroom, east (WC) wall, north end, switch B4",
     "note": "no height written; put just under the 2.60 ceiling, as his other curtain boxes. He draws a line 0.10 inside "
             "the east wall over the whole room (the box)",
     "r04": f"new ({_L2}, {_S4}; legend: مخرج ليد بيت ستارة + مخرج بريزة)"},
    {"id": "socket-64", "type": "socket", "room": "Reception", "src": "P", "reg": [17.30, round(_COL_N - 1.28, 4)], "wall": "W",
     "h": 0.84, "gang": 1, "dim": "1.28 " + _FROM + " (his dimension, to the 84 box)",
     "label": "Single socket — reception TV wall, outlet for the soundbar, 84 cm", "r04": f"new: OUTLET FOR SOUNDBAR ({_P4})"},
    {"id": "socket-65", "type": "socket", "room": "Reception", "src": "P", "reg": [17.30, round(_COL_N - 1.95, 4)], "wall": "W",
     "h": 0.4, "gang": 1, "dim": "1.95 " + _FROM + " (his dimension, to the 40 box)",
     "label": "Single socket — reception TV wall, 40 cm", "r04": f"new ({_P4})"},
    {"id": "socket-66", "type": "socket", "room": "Reception", "src": "P", "reg": [17.30, 3.0], "wall": "W", "r": [("S", 0.82)],
     "h": 1.0, "gang": 1, "dim": "0.82 from the window (south) wall (his dimension, to the 100 box)",
     "label": "Single socket — reception TV wall, south end (by the 200 LED), 100 cm", "r04": f"new ({_P4})"},
    {"id": "socket-67", "type": "socket", "room": "Dining", "src": "P", "reg": [14.967, 7.326], "wall": "W", "h": 1.0, "gang": 1,
     "dim": "registered (in the niche, above its LED)", "label": "Single socket — dining niche (west wall), 100 cm",
     "note": "his note on it reads HALF OF NICHE (taken as: halfway up the niche)", "r04": f"new ({_P4})"},
    {"id": "switch-25", "type": "switch", "room": "Dining", "at": "switch-18", "h": 1.2, "src": "PS",
     "codes": ["H4", "H5", "H6"], "gangs": ["H4 — terrace gola wall light, pier north of the reception opening",
                                            "H5 — terrace gola wall light, south of the reception opening",
                                            "H6 — on no load on S09 R04 (printed on the plate only)"],
     "label": "3-gang light switch — dining, by the terrace door, 120 cm (H4,H5,H6)",
     "dim": "the 120 box of his 130 / 120 / 110 / 45 stack", "r04": f"new plate ({_S4} codes; {_P4} box)"},
    {"id": "walllight-18", "type": "walllight", "room": "Terrace", "src": "PS", "reg": [21.6, 5.4], "wall": "W",
     "r": [("S", 0.20, "@x21.35")], "h": 0.0, "circuit": "H4",
     "dim": "0.20 north of the reception opening's north jamb (his 0.20); 0cm GOLA",
     "label": "Wall-light outlet — terrace, house wall, pier north of the reception opening, 0 cm (gola), switch H4",
     "note": _GOLA, "r04": f"new ({_P4}, {_S4})"},
    {"id": "walllight-19", "type": "walllight", "room": "Terrace", "src": "PS", "reg": [21.6, 2.93], "wall": "W",
     "r": [("N", 0.20, "@x21.35")], "h": 0.0, "circuit": "H5",
     "dim": "0.20 south of the reception opening's south jamb (his 0.20); 0cm GOLA",
     "label": "Wall-light outlet — terrace, house wall, south of the reception opening, 0 cm (gola), switch H5",
     "note": _GOLA, "r04": f"new ({_P4}, {_S4})"},
]

# Karim, 3 Dec 2026, on the Power Plan R02 (his only comments; everything else as the engineer drew).
KARIM_DROP = {
    "shutter-1": "living room: the shutter switch by the door (north wall) is removed; the shutter is on the south "
                 "(window) wall, shutter-6",
}
KARIM_CHANGE = {
    "socket-60": {"h": 0.6, "gang": 2, "label": "Double socket — entrance console wall, 60 cm, above the console seat",
                  "karim": "above the console seat (Main's seat top is 46 cm): 60 and double; the engineer's R02 draws a "
                           "single socket at 45"},
    "shutterout-1": {"note_sub": ("wired to shutter-1 by the door", "its switch is shutter-6 on the south wall (Karim, 3 Dec 2026)")},
}

# Registered inside a thicker wall of Main's, yet his dimensions from there already land on the same face as on his
# sheet (the reception TV-wall plate, 0.40 from the column): not brought out first.
INSIDE_WALL_KEEP = {"switch-20"}
