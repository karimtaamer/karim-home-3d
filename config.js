// What this deployment offers, and where its pictures come from.
// Edit AI (with Move and Resize, which saves through it) and Site measurements were switched off on the live site
// (5 Dec 2026, Karim): plans load only from git. They still run on a local server (edit_ai.py, site_measurements.py).
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
export const EDIT_AI = LOCAL;
export const SITE_MEASUREMENTS = LOCAL;
// Photos and renders (renders/...) load straight from Cloudflare: the Pages worker serves them from the private R2
// bucket karim-3d-renders, so the image traffic never goes through Vercel. A local server serves its own renders/.
export const RENDERS_BASE = LOCAL || location.hostname.endsWith(".pages.dev") ? "" : "https://karim-home-3d.pages.dev/";
export const media = p => (RENDERS_BASE && /^\/?renders\//.test(p || "") ? RENDERS_BASE + p.replace(/^\//, "") : p);
