"""Handover checklist (handover/) in the cloud: one status + note per box, the same on every phone and browser.

    GET  /api/handover             -> {"items": {"<no>": {"status", "note", "updated"}}, "saved": ms, "rev": n}
    POST /api/handover {"items"}   -> merged with the store, saved, the merged state (same shape)

status is "ok" | "bad" | "miss" | null (null = cleared; a cleared box is kept as a record so the clear reaches the
other devices), note is text (<= 1000 chars), updated is the device's time in ms. Last write wins per box by updated.

Stored in Cloudflare D1 (database karim-handover, table handover_state: the whole state as one JSON doc in row 1)
through the Cloudflare Pages worker: cloudflare/_worker.js answers /api/handover on karim-home-3d.pages.dev, with the
database bound as HANDOVER. This function checks the request (same origin, shape, the same clean() as the worker) and
forwards it there server to server with X-Handover: 1 and X-Handover-Proxy: <PROXY_SECRET>; the worker checks the
boxes again, merges them with the stored state (last write wins per box; optimistic concurrency, so two saves at the
same moment both survive), stores it and answers the merged state, which is relayed as is. If the worker can't be
reached or fails, the answer is 502 and the app stays in offline mode (its localStorage copy + upload queue) and
retries by itself. Standard library only. (Until Dec 2026 this lived in Vercel Blob; that store is suspended.)

Same-origin only: requests need the X-Handover: 1 header (a cross-site page can't send it without a CORS preflight,
which is never granted) and a matching Origin / Sec-Fetch-Site when the browser sends them. Answers are no-store.
"""
import json, os, re, time, urllib.error, urllib.parse, urllib.request
from http.server import BaseHTTPRequestHandler

PATH = "/api/handover"
UPSTREAM = "https://karim-home-3d.pages.dev/api/handover"  # env HANDOVER_UPSTREAM overrides
# A light guard so the public pages.dev URL is not an open write endpoint; in the repo on purpose. The same value is
# in cloudflare/_worker.js (env HANDOVER_PROXY_SECRET overrides it on both sides).
PROXY_SECRET = "930fcca7b2f88c36ef6748dd69cce043c509a7a18e7fae4b"
TIMEOUT = 12  # s for the worker's answer: the app gives up after 15 s and retries; the function may run 30 s
RELAY = (400, 413, 415)  # the worker's answers about the request itself; any other non-2xx is an upstream failure
MAX_BODY = 200_000  # bytes; 221 boxes with long notes stay far below
MAX_ITEMS = 1000
MAX_NOTE = 1000
MAX_NO = 9999
MIN_T = 1_600_000_000_000  # Sep 2020: anything older is not a real edit time
SKEW = 24 * 3600 * 1000  # a device clock this far ahead is clamped to the server's time
STATUSES = ("ok", "bad", "miss", None)


# ---------------------------------------------------------------- state (the worker runs the same checks, hoClean())
def clean(items, now=None):
    """The records a request may store: {"<no>": {status, note, updated}}; anything else is refused (ValueError)."""
    now = int(time.time() * 1000) if now is None else now
    if not isinstance(items, dict) or len(items) > MAX_ITEMS:
        raise ValueError(f"items must be an object of at most {MAX_ITEMS} boxes")
    out = {}
    for k, e in items.items():
        if not isinstance(k, str) or not re.fullmatch(r"[1-9][0-9]{0,3}", k) or int(k) > MAX_NO or not isinstance(e, dict):
            raise ValueError(f"bad box {str(k)[:20]!r}")
        st, note, upd = e.get("status"), e.get("note", ""), e.get("updated")
        if st not in STATUSES:
            raise ValueError(f"{k}: status must be ok, bad, miss or null")
        note = "" if note is None else note
        if not isinstance(note, str) or len(note) > MAX_NOTE:
            raise ValueError(f"{k}: note must be text of at most {MAX_NOTE} characters")
        if isinstance(upd, bool) or not isinstance(upd, (int, float)) or upd != upd or upd < MIN_T:
            raise ValueError(f"{k}: updated must be a time in ms")
        out[k] = {"status": st, "note": note, "updated": int(min(upd, now + SKEW))}
    return out


# ---------------------------------------------------------------- the Pages worker (D1), server to server
class Upstream(Exception):
    """The worker could not be reached, timed out, or answered something other than a state or a request error."""


def upstream():
    return os.environ.get("HANDOVER_UPSTREAM") or UPSTREAM


def secret():
    return os.environ.get("HANDOVER_PROXY_SECRET") or PROXY_SECRET


def forward(method, items=None):
    """(status, doc) from the worker: a 2xx state, or one of RELAY with its error; anything else raises Upstream."""
    data = None if items is None else json.dumps({"items": items}, ensure_ascii=False, separators=(",", ":")).encode()
    headers = {"X-Handover": "1", "X-Handover-Proxy": secret(), "Accept": "application/json",
               "User-Agent": "karim-home-3d-handover/1 (Vercel function)"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(upstream(), data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as res:
            status, raw = res.status, res.read()
    except urllib.error.HTTPError as e:
        status = e.code
        try:
            raw = e.read()
        except Exception:  # noqa: BLE001 - the status is enough
            raw = b""
    except (urllib.error.URLError, OSError, ValueError) as e:  # unreachable, refused, timed out, bad URL
        raise Upstream(f"{upstream()}: {getattr(e, 'reason', None) or e}") from e
    try:
        doc = json.loads(raw)
    except ValueError:
        doc = None
    if 200 <= status < 300 and isinstance(doc, dict) and isinstance(doc.get("items"), dict):
        return status, doc
    if status in RELAY and isinstance(doc, dict) and isinstance(doc.get("error"), str):
        return status, {"error": doc["error"][:200]}
    raise Upstream(f"HTTP {status}: {raw[:300].decode('utf-8', 'replace')}")


# ---------------------------------------------------------------- HTTP (Vercel Python function: class handler)
class handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):  # quiet; errors are printed where they happen
        pass

    def _reply(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store, max-age=0")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _check(self):
        """None if the request may go on, else the refusal (code, message)."""
        if urllib.parse.urlsplit(self.path).path.rstrip("/") != PATH:
            return 404, "not found"
        host = (self.headers.get("x-forwarded-host") or self.headers.get("host") or "").split(",")[0].strip().lower()
        origin = self.headers.get("origin")
        if origin is not None and urllib.parse.urlsplit(origin).netloc.lower() != host:
            return 403, "same origin only"
        site = self.headers.get("sec-fetch-site")
        if site and site not in ("same-origin", "none"):
            return 403, "same origin only"
        if self.headers.get("x-handover") != "1":
            return 403, "same origin only"
        return None

    def _relay(self, method, items=None):
        try:
            code, doc = forward(method, items)
        except Exception as e:  # noqa: BLE001 - unreachable, timed out, 5xx, not configured, guard refused ...
            print(f"[handover] {method}: {e}", flush=True)
            return self._reply(502, {"error": "cloud store unavailable"})
        self._reply(code, doc)

    def do_GET(self):
        bad = self._check()
        if bad:
            return self._reply(bad[0], {"error": bad[1]})
        self._relay("GET")

    def do_POST(self):
        bad = self._check()
        if bad:
            return self._reply(bad[0], {"error": bad[1]})
        if (self.headers.get("content-type") or "").split(";")[0].strip().lower() != "application/json":
            return self._reply(415, {"error": "send JSON"})
        try:
            n = int(self.headers.get("content-length") or -1)
        except ValueError:
            n = -1
        if n < 0:
            return self._reply(411, {"error": "length required"})
        if n > MAX_BODY:
            return self._reply(413, {"error": "too much at once"})
        try:
            body = json.loads(self.rfile.read(n) or b"null")
            if not isinstance(body, dict) or not isinstance(body.get("items"), dict):
                raise ValueError("send {items: {...}}")
            items = clean(body["items"])
        except ValueError as e:  # bad JSON included
            return self._reply(400, {"error": str(e)[:200]})
        self._relay("POST", items)

    def do_OPTIONS(self):  # no CORS: cross-site pages never get a preflight approval
        self.send_response(405)
        self.send_header("Allow", "GET, POST")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", "0")
        self.end_headers()

    do_PUT = do_DELETE = do_PATCH = do_OPTIONS
