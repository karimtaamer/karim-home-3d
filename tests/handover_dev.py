#!/usr/bin/env python3
"""Local test server for the handover app with its cloud API on a fake, in-memory Vercel Blob.

    python3 tests/handover_dev.py [port]     # http://127.0.0.1:8765/handover/

The fake Blob speaks the REST calls api/handover.py makes (list, put, delete on /api/blob, public reads), so the real
urllib code runs; nothing leaves the machine and no token is needed. Test controls (local only):
    GET /__test/cloud?on=0|1   cloud off (= no token: the API answers 503) / on
    GET /__test/fail?n=K       the next K Blob calls fail with 500
    GET /__test/ops            Blob call counts + stored revisions
    GET /__test/reset          empty the store
"""
import json, os, sys, threading, urllib.parse
from http.server import SimpleHTTPRequestHandler, BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "api"))
import handover  # noqa: E402

FAKE_TOKEN = "vercel_blob_rw_fakestore_localsecret"


class FakeBlob:
    def __init__(self):
        self.files, self.ops, self.fail, self.lock = {}, {"list": 0, "put": 0, "delete": 0, "get": 0}, 0, threading.Lock()


BLOB = FakeBlob()


class BlobHandler(BaseHTTPRequestHandler):
    """The Blob REST API as api/handover.py uses it (vercel.com/api/blob + the public store host)."""

    def log_message(self, *a):
        pass

    def reply(self, code, obj=None, raw=None, ctype="application/json"):
        body = raw if raw is not None else json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def authed(self):
        if self.headers.get("authorization") != f"Bearer {FAKE_TOKEN}" or not self.headers.get("x-api-version"):
            self.reply(403, {"error": {"code": "forbidden"}})
            return False
        with BLOB.lock:
            if BLOB.fail > 0:
                BLOB.fail -= 1
                self.reply(500, {"error": {"code": "internal"}})
                return False
        return True

    def url_of(self, path):
        return f"http://127.0.0.1:{self.server.server_port}/pub/{urllib.parse.quote(path)}"

    def do_GET(self):
        u = urllib.parse.urlsplit(self.path)
        if u.path.startswith("/pub/"):
            BLOB.ops["get"] += 1
            data = BLOB.files.get(urllib.parse.unquote(u.path[5:]))
            return self.reply(200, raw=data) if data is not None else self.reply(404, {"error": "not found"})
        if u.path.rstrip("/") != "/api/blob" or not self.authed():
            return None if u.path.rstrip("/") == "/api/blob" else self.reply(404, {})
        BLOB.ops["list"] += 1
        q = urllib.parse.parse_qs(u.query)
        pre, lim, cur = q.get("prefix", [""])[0], int(q.get("limit", ["1000"])[0]), int(q.get("cursor", ["0"])[0])
        names = sorted(n for n in BLOB.files if n.startswith(pre))
        page = names[cur:cur + lim]
        more = cur + lim < len(names)
        self.reply(200, {"blobs": [{"pathname": n, "url": self.url_of(n), "size": len(BLOB.files[n])} for n in page],
                         "hasMore": more, **({"cursor": str(cur + lim)} if more else {})})

    def do_PUT(self):
        u = urllib.parse.urlsplit(self.path)
        if u.path.rstrip("/") != "/api/blob" or not self.authed():
            return None if u.path.rstrip("/") == "/api/blob" else self.reply(404, {})
        BLOB.ops["put"] += 1
        path = urllib.parse.parse_qs(u.query)["pathname"][0]
        data = self.rfile.read(int(self.headers.get("content-length") or 0))
        assert self.headers.get("x-vercel-blob-access") == "public" and self.headers.get("x-add-random-suffix") == "0"
        with BLOB.lock:
            if path in BLOB.files and self.headers.get("x-allow-overwrite") != "1":
                return self.reply(400, {"error": {"code": "bad_request", "message": "This blob already exists"}})
            BLOB.files[path] = data
        self.reply(200, {"url": self.url_of(path), "pathname": path})

    def do_POST(self):
        u = urllib.parse.urlsplit(self.path)
        if u.path != "/api/blob/delete" or not self.authed():
            return None if u.path == "/api/blob/delete" else self.reply(404, {})
        BLOB.ops["delete"] += 1
        urls = json.loads(self.rfile.read(int(self.headers.get("content-length") or 0)))["urls"]
        with BLOB.lock:
            for x in urls:
                BLOB.files.pop(urllib.parse.unquote(urllib.parse.urlsplit(x).path[5:]), None)
        self.reply(200, raw=b"")


def start_blob():
    srv = ThreadingHTTPServer(("127.0.0.1", 0), BlobHandler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    handover.API = f"http://127.0.0.1:{srv.server_port}/api/blob"
    os.environ["BLOB_READ_WRITE_TOKEN"] = FAKE_TOKEN
    return srv


class Dev(handover.handler, SimpleHTTPRequestHandler):
    """The site from the repo root (no-cache, like Vercel's static files) + /api/handover (api/handover.py)."""

    def __init__(self, *a, **k):
        SimpleHTTPRequestHandler.__init__(self, *a, directory=str(ROOT), **k)

    def log_message(self, *a):
        pass

    def end_headers(self):
        if not urllib.parse.urlsplit(self.path).path.startswith("/api/"):
            self.send_header("Cache-Control", "public, max-age=0, must-revalidate")
        SimpleHTTPRequestHandler.end_headers(self)

    def is_api(self):
        return urllib.parse.urlsplit(self.path).path.startswith("/api/")

    def control(self):
        u = urllib.parse.urlsplit(self.path)
        q = urllib.parse.parse_qs(u.query)
        if u.path == "/__test/cloud":
            if q.get("on", ["1"])[0] == "1":
                os.environ["BLOB_READ_WRITE_TOKEN"] = FAKE_TOKEN
            else:
                os.environ.pop("BLOB_READ_WRITE_TOKEN", None)
        elif u.path == "/__test/fail":
            BLOB.fail = int(q.get("n", ["1"])[0])
        elif u.path == "/__test/reset":
            BLOB.files.clear()
            handover._revs.clear()
        out = {"ops": BLOB.ops, "revisions": sorted(n for n in BLOB.files if n.startswith(handover.PREFIX)),
               "cloud": bool(os.environ.get("BLOB_READ_WRITE_TOKEN"))}
        if u.path == "/__test/state":
            out["state"] = handover.load() if out["cloud"] else None
        return self._reply(200, out)

    def do_GET(self):
        if self.path.startswith("/__test/"):
            return self.control()
        if self.is_api():
            return handover.handler.do_GET(self)
        return SimpleHTTPRequestHandler.do_GET(self)

    def do_POST(self):
        if self.is_api():
            return handover.handler.do_POST(self)
        self.send_error(405)

    def do_OPTIONS(self):
        return handover.handler.do_OPTIONS(self)


if __name__ == "__main__":
    port = next((int(a) for a in sys.argv[1:] if a.isdigit()), 8765)
    start_blob()
    ThreadingHTTPServer.request_queue_size = 128
    print(f"Serving http://127.0.0.1:{port}/handover/  ·  /api/handover on a fake in-memory Blob", flush=True)
    ThreadingHTTPServer(("127.0.0.1", port), Dev).serve_forever()
