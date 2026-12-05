#!/usr/bin/env python3
"""Copy the photo spots' renders to the Cloudflare R2 bucket karim-3d-renders, so the live site shows them and
Generate a render on Vercel can send them as references: each render, its reference copy at photogen.py's REF_PX
and the material board. Run again after adding a render or swatch; files already there at the same size are skipped.

    R2_ACCESS_KEY_ID=... R2_SECRET_ACCESS_KEY=... python3 publish_renders.py

(or put those two lines in .env.local, which git and Vercel ignore). Reference copies are made with macOS sips.
"""
import glob, json, mimetypes, os, subprocess
from pathlib import Path

os.chdir(Path(__file__).resolve().parent)
import photogen  # noqa: E402
photogen.R2 = False  # build the board and the reference copies from the files on disk
for line in Path(".env.local").read_text().splitlines() if Path(".env.local").exists() else []:
    k, _, v = line.partition("=")
    if k.strip() in ("R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY") and not os.environ.get(k.strip()):
        os.environ[k.strip()] = v.strip().strip("\"'")
import r2_store  # noqa: E402

if not r2_store.configured():
    raise SystemExit("No R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY in the environment or .env.local")
fails = 0


def up(path):
    global fails
    size = Path(path).stat().st_size
    s, h, _ = r2_store.call("HEAD", path)
    if s == 200 and int(h.get("Content-Length", -1)) == size:
        return print("already online", path)
    try:
        r2_store.put(path, Path(path).read_bytes(), mimetypes.guess_type(path)[0] or "application/octet-stream")
        print("uploaded", path)
    except Exception as e:
        print("FAILED", path, e)
        fails += 1


photos = sorted({s["photo"] for p in glob.glob("spots*.json")
                 for s in (lambda d: d if isinstance(d, list) else d.get("spots", []))(json.load(open(p)))})
Path("renders/drafts/refs").mkdir(parents=True, exist_ok=True)
for f in photos:
    if not Path(f).is_file():
        continue
    ref = f"renders/drafts/refs/{Path(f).stem}-{photogen.REF_PX}.jpg"
    if not Path(ref).exists():
        subprocess.run(["sips", "-Z", str(photogen.REF_PX), "-s", "format", "jpeg", f, "--out", ref], capture_output=True)
    up(f)
    if Path(ref).exists():
        up(ref)
board = photogen.board()
if board:
    up(str(board.relative_to(photogen.ROOT)))
print(f"done, {fails} failed")
