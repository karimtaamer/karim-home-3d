# Cloudflare: renders host for the Vercel site (free plan)

The site stays on Vercel (`https://karim-home-3d.vercel.app`, deployed from `main`). Only the photos and renders come
from Cloudflare.

- **R2 bucket `karim-3d-renders`** (private) holds `renders/...`, with the same keys the Vercel Blob store used.
  On Vercel, `photogen.py` reads and writes it through `r2_store.py`, using the env vars `R2_ACCESS_KEY_ID` and
  `R2_SECRET_ACCESS_KEY`. That covers uploads, photo spots, deletes and Generate a render.
- **Pages project `karim-home-3d`** (`https://karim-home-3d.pages.dev`) binds the bucket as `RENDERS`. Its
  `_worker.js` serves `/renders/*` with CORS open to the Vercel page, so the page loads pictures straight from here.
  `config.js` sets `RENDERS_BASE`, and `media()` builds each picture's URL from it. Spot JSON is sent `no-store`, so
  new spots show at once. Images are cached for a day; they are written once under new names.
- The project's pages are the Cloudflare preview of the viewer (branch `cloudflare-preview`). Its `/api/photospot`
  supports uploads and deletes only.

Deploying (Cloudflare MCP `execute`, no wrangler token):

1. On the `cloudflare-preview` branch, run `python3 cloudflare/deploy.py <out> --stage`. This builds the pages,
   writes `manifest.json`, `_worker.js` (from this folder) and `_routes.json`, and stages the files in R2 under
   `_cf-deploy-staging/<hash>`.
2. Get the project's upload token. Read each staged object through the R2 API, then call `POST /pages/assets/upload`
   and `upsert-hashes`.
3. Call `POST /accounts/:id/pages/projects/karim-home-3d/deployments` with `manifest`, `_worker.js` and
   `_routes.json`. If only the worker changed, reuse the last manifest and skip steps 1 and 2.
4. Delete `_cf-deploy-staging/` from R2.
