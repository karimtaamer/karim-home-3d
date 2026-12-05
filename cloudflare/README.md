# Cloudflare Pages preview (free plan)

`https://karim-home-3d.pages.dev`, the Pages project `karim-home-3d`, with the R2 bucket `karim-3d-renders` bound as `RENDERS`.

- Static app: what git tracks, less the Python, tests, docs and tools (`deploy.py`). Pages serves these for free, with no request limit.
- `_worker.js` handles only `/renders/*` (from R2, using the same keys as the Vercel Blob store) and `/api/photospot` (status, spots, upload, delete). `_routes.json` sends only those paths to the Worker.
- Not on this host: Generate a render (OpenAI), Edit AI, Move and Resize, and Site measurements. `deploy.py` writes `globalThis.KH3D_STATIC = true` into the HTML, and the page leaves those parts out.

How it was deployed (Cloudflare MCP, no wrangler token):

1. `python3 cloudflare/deploy.py <out> --stage` builds `<out>/site`, `manifest.json`, `_worker.js` and `_routes.json`. It puts each file in R2 under `_cf-deploy-staging/<hash>`.
2. Through the MCP's `execute`, get the project's upload token, read each staged object from the R2 API, `POST /pages/assets/upload` it, then `upsert-hashes`.
3. `POST /accounts/:id/pages/projects/karim-home-3d/deployments` with `manifest`, `_worker.js` and `_routes.json`.
4. Delete `_cf-deploy-staging/` from R2.
