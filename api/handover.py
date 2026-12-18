"""Handover checklist (handover/) in the cloud: one status + note per box, the same on every phone and browser.

    GET  /api/handover             -> {"items": {"<no>": {"status", "note", "updated"}}, "saved": ms, "rev": name}
    POST /api/handover {"items"}   -> merged with the store, saved, the merged state (same shape)

status is "ok" | "bad" | "miss" | null (null = cleared; a cleared box is kept as a record so the clear reaches the
other devices), note is text (<= 1000 chars), updated is the device's time in ms. Last write wins per box by updated.

Stored in Vercel Blob (BLOB_READ_WRITE_TOKEN, the store the project already has) the way site_measurements.py did:
every save writes the whole merged state once, under its own name handover/state/<ms>-<hash>.json, so a read can never
be served stale by the Blob CDN; a read merges the newest READ revisions, so two saves at the same moment both survive;
the newest KEEP revisions are kept, older ones are pruned. Without a token the API answers 503 and the app stays in
offline mode (its localStorage copy + upload queue). Standard library only: the Blob REST calls @vercel/blob makes.

Same-origin only: requests need the X-Handover: 1 header (a cross-site page can't send it without a CORS preflight,
which is never granted) and a matching Origin / Sec-Fetch-Site when the browser sends them. Answers are no-store.
"""
import hashlib, json, os, re, time, urllib.parse, urllib.request
from http.server import BaseHTTPRequestHandler

API = "https://vercel.com/api/blob"
API_VERSION = "13"  # @vercel/blob's BLOB_API_VERSION, as photogen_blob.py used it
PREFIX = "handover/state/"
PATH = "/api/handover"
READ = 5  # revisions merged on a read
KEEP = 60  # revisions kept after pruning
PRUNE_SLACK = 15  # prune only when this many extra revisions piled up (fewer Blob calls)
MAX_BODY = 200_000  # bytes; 221 boxes with long notes stay far below
MAX_ITEMS = 1000
MAX_NOTE = 1000
MAX_NO = 9999
MIN_T = 1_600_000_000_000  # Sep 2020: anything older is not a real edit time
SKEW = 24 * 3600 * 1000  # a device clock this far ahead is clamped to the server's time
STATUSES = ("ok", "bad", "miss", None)
TIMEOUT = 8
_revs = {}  # pathname -> items; revisions are written once, so a warm function may keep them


# ---------------------------------------------------------------- Vercel Blob (REST, no packages)
def token():
    return os.environ.get("BLOB_READ_WRITE_TOKEN") or ""


def _call(query, method="GET", body=None, headers=None, route="/"):
    req = urllib.request.Request(f"{API}{route}?{urllib.parse.urlencode(query)}", data=body, method=method, headers={
        "authorization": f"Bearer {token()}", "x-api-version": API_VERSION, **(headers or {})})
    with urllib.request.urlopen(req, timeout=TIMEOUT) as res:
        data = res.read()
        return json.loads(data) if data.strip() else {}


def blob_list(prefix):
    """[(pathname, url)] of every revision, oldest first (the names start with the time)."""
    out, cursor = [], None
    while True:
        page = _call({"prefix": prefix, "limit": "1000", **({"cursor": cursor} if cursor else {})})
        out += [(b["pathname"], b["url"]) for b in page.get("blobs", [])]
        cursor = page.get("cursor")
        if not page.get("hasMore") or not cursor:
            return sorted(p for p in out if p[0].endswith(".json"))


def blob_get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"cache-control": "no-cache"}), timeout=TIMEOUT) as res:
        return res.read()


def blob_put(path, data):
    return _call({"pathname": path}, "PUT", data, {
        "x-vercel-blob-access": "public", "x-content-type": "application/json", "x-add-random-suffix": "0",
        "x-allow-overwrite": "0", "x-content-length": str(len(data)), "x-cache-control-max-age": "31536000"})


def blob_delete(urls):
    if urls:
        _call({}, "POST", json.dumps({"urls": urls}).encode(), {"content-type": "application/json"}, "/delete")


# ---------------------------------------------------------------- state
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


def newer(b, a):
    """True if record b beats record a (last write wins; a tie is broken by content so every reader agrees)."""
    if a is None:
        return True
    if b["updated"] != a["updated"]:
        return b["updated"] > a["updated"]
    return (b["status"] or "", b["note"]) > (a["status"] or "", a["note"])


def merge(a, b):
    out = dict(a)
    for k, e in b.items():
        if newer(e, out.get(k)):
            out[k] = e
    return out


def read_rev(path, url):
    if path not in _revs:
        doc = json.loads(blob_get(url))
        items = doc.get("items") if isinstance(doc, dict) else None
        if not isinstance(items, dict):
            raise ValueError("not a handover revision")
        if len(_revs) > 40:
            _revs.clear()
        _revs[path] = clean(items, now=1 << 62)  # stored data passed clean() once; re-check, never clamp
    return _revs[path]


def load(have=None):
    have = blob_list(PREFIX) if have is None else have
    items, used = {}, None
    for path, url in have[-READ:]:
        try:
            items = merge(items, read_rev(path, url))
            used = path
        except Exception as e:  # noqa: BLE001 - one unreadable revision doesn't lose the rest
            print(f"[handover] read {path}: {e}", flush=True)
    saved = int(used.rsplit("/", 1)[1].split("-")[0]) if used else 0
    return {"items": items, "saved": saved, "rev": used}


def save(incoming):
    incoming = clean(incoming)
    have = blob_list(PREFIX)
    doc = load(have)
    merged = merge(doc["items"], incoming)
    if merged == doc["items"]:
        return doc  # nothing new (a retry of something already stored): no new revision
    last = int(have[-1][0].rsplit("/", 1)[1].split("-")[0]) if have else 0
    saved = max(int(time.time() * 1000), last + 1)  # names sort by time, strictly after the newest
    data = json.dumps({"app": "handover", "v": 2, "saved": saved, "items": merged}, ensure_ascii=False,
                      separators=(",", ":"), sort_keys=True).encode()
    path = f"{PREFIX}{saved:013d}-{hashlib.sha256(data).hexdigest()[:10]}.json"
    url = blob_put(path, data).get("url", "")
    _revs[path] = merged
    names = have + [(path, url)]
    if len(names) > KEEP + PRUNE_SLACK:
        try:
            blob_delete([u for _, u in names[:-KEEP] if u])
        except Exception as e:  # noqa: BLE001 - pruning can wait for the next save
            print(f"[handover] prune: {e}", flush=True)
    return {"items": merged, "saved": saved, "rev": path}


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
        if not token():
            return 503, "cloud store not configured"
        return None

    def do_GET(self):
        bad = self._check()
        if bad:
            return self._reply(bad[0], {"error": bad[1]})
        try:
            self._reply(200, load())
        except Exception as e:  # noqa: BLE001
            print(f"[handover] GET: {e}", flush=True)
            self._reply(502, {"error": "cloud store unavailable"})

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
            doc = save(body["items"])
        except ValueError as e:  # bad JSON included
            return self._reply(400, {"error": str(e)[:200]})
        except Exception as e:  # noqa: BLE001
            print(f"[handover] POST: {e}", flush=True)
            return self._reply(502, {"error": "cloud store unavailable"})
        self._reply(200, doc)

    def do_OPTIONS(self):  # no CORS: cross-site pages never get a preflight approval
        self.send_response(405)
        self.send_header("Allow", "GET, POST")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", "0")
        self.end_headers()

    do_PUT = do_DELETE = do_PATCH = do_OPTIONS
