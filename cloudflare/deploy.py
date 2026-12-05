#!/usr/bin/env python3
"""Build the Cloudflare Pages preview from the files git tracks, and stage it for upload.

    python3 cloudflare/deploy.py <out dir>

Writes <out>/site/ (the static app, with KH3D_STATIC set in its HTML), <out>/manifest.json (path -> content hash, as Pages
direct upload wants), <out>/_worker.js (the R2 + photo spot endpoints, with the deployed spots files filled in) and
<out>/_routes.json (only /renders/*, /api/* and /edit-ai-live/* run the Worker; everything else is a free static file).
With --stage it also puts each file in the R2 bucket under _cf-deploy-staging/<hash> (R2_ACCESS_KEY_ID /
R2_SECRET_ACCESS_KEY), so the Cloudflare API can copy them into the Pages asset store; delete that prefix afterwards.
"""
import base64, hashlib, json, mimetypes, pathlib, shutil, subprocess, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SKIP_DIRS = ("api/", "tests/", "tools/", "notes/", "docs/", "cloudflare/", "karim-home-3d/", ".github/", ".githooks/", ".claude/")
SKIP_EXT = (".py", ".md", ".sh", ".txt", ".yaml", ".yml", ".mjs", ".example")
SKIP_NAMES = {"vercel.json", ".gitignore", ".vercelignore"}
MAX_ASSET = 25 * 1024 * 1024  # Pages: 25 MiB per file
FLAG = "<script>globalThis.KH3D_STATIC = true;</script>"
TYPES = {".js": "text/javascript", ".json": "application/json", ".glb": "model/gltf-binary", ".dxf": "image/vnd.dxf",
         ".html": "text/html", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png"}


def files():
    out = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.split("\n")
    return [f for f in out if f and not f.startswith(SKIP_DIRS) and not f.endswith(SKIP_EXT) and f not in SKIP_NAMES]


def main(out, stage):
    site = out / "site"
    shutil.rmtree(site, ignore_errors=True)
    manifest, types = {}, {}
    for f in files():
        data = (ROOT / f).read_bytes()
        if f.endswith(".html"):
            data = data.replace(b"<head>", b"<head>\n" + FLAG.encode(), 1)
            assert FLAG.encode() in data, f
        if len(data) > MAX_ASSET:
            sys.exit(f"{f} is over the 25 MiB Pages limit")
        (site / f).parent.mkdir(parents=True, exist_ok=True)
        (site / f).write_bytes(data)
        ext = pathlib.Path(f).suffix.lower()
        # Pages keys an asset by a 32-hex content hash (wrangler: blake3 of base64 + extension); any stable one works.
        h = hashlib.sha256(base64.b64encode(data) + ext[1:].encode()).hexdigest()[:32]
        manifest["/" + f] = h
        types[h] = TYPES.get(ext) or mimetypes.guess_type(f)[0] or "application/octet-stream"
    spots = sorted(p[1:] for p in manifest if p.count("/") == 1 and p[1:].startswith("spots") and p.endswith(".json"))
    (out / "manifest.json").write_text(json.dumps(manifest, indent=1))
    (out / "types.json").write_text(json.dumps(types, indent=1))
    worker = (ROOT / "cloudflare/_worker.js").read_text().replace("__SPOTS_FILES__", json.dumps(spots))
    (out / "_worker.js").write_text(worker)
    (out / "_routes.json").write_text(json.dumps({"version": 1, "include": ["/renders/*", "/api/*", "/edit-ai-live/*"], "exclude": []}))
    print(f"{len(manifest)} files, {sum((site / p[1:]).stat().st_size for p in manifest)} bytes, spots files: {spots}")
    if stage:
        sys.path.append("/workspace/r2-copy-karim-3d-renders")
        import r2lib
        for p, h in manifest.items():
            s, hd, _ = r2lib.req("HEAD", f"_cf-deploy-staging/{h}")
            if s == 200:
                continue
            s, _, body = r2lib.req("PUT", f"_cf-deploy-staging/{h}", body=(site / p[1:]).read_bytes(), extra={"content-type": "application/octet-stream"})  # bytes back from the API, not parsed JSON or text
            assert s == 200, (p, s, body[:200])
        print("staged in R2 under _cf-deploy-staging/")


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    main(pathlib.Path(args[0]).resolve() if args else ROOT / "cloudflare-out", "--stage" in sys.argv)
