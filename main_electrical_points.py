"""Main's electrical layer = the site engineer's (light_power_plan_points.py, his sheets up to the 1 Dec 2026 re-issue)
brought to his 2 Dec 2026 R02 sheets (Power Plan S07 R02, Switches Plan S09 R02), plus Karim's two comments of
3 Dec 2026. Used only by `python3 build_electrical_light_power_plan.py --main` (-> electrical-kareems-changes.json).

Where the two R02 sheets still disagree, the Power Plan is followed for the points both draw (wardrobe LED A6 at the
south end, dresser-side plate at 120, the terrace-door stack); points only the Switches Plan draws (the guest WC and
corridor motion sensors, the dining / reception divider curtain box G6) are kept. No new lighting sheet came with R02,
so the lighting stays as his 1 Dec 2026 Lighting Plan.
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
