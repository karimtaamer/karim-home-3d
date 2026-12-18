#!/usr/bin/env python3
"""Local test server for the handover app with its whole cloud chain: api/handover.py -> the Pages worker -> D1.

    python3 tests/handover_dev.py [port]     # http://127.0.0.1:8765/handover/

The site and /api/handover (the real api/handover.py) are served from the repo root, like Vercel. The function forwards
to the real cloudflare/_worker.js, run in node by tests/handover_worker_dev.mjs with a fake D1 (in-memory SQLite) bound
as HANDOVER, so the real urllib and worker code run; nothing leaves the machine. Needs node 22.5+ (node:sqlite).
Test controls (local only), passed on to the worker process:
    GET /__test/cloud?on=0|1   D1 unbound (the worker answers 503, the API 502: the app goes offline) / back
    GET /__test/fail?n=K       the next K D1 calls fail
    GET /__test/delay?ms=N     every D1 call waits 0..N ms (concurrent saves interleave)
    GET /__test/ops            D1 call counts + the stored row
    GET /__test/reset          a new, empty database
    GET /__test/state          the same + the state as GET /api/handover answers it
"""
import atexit, json, os, subprocess, sys, threading, urllib.parse, urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "api"))
import handover  # noqa: E402

WORKER = {"proc": None, "base": None}


def start_worker():
    """Start the worker in node (once) and point api/handover.py at it. Returns its base URL."""
    if WORKER["proc"] and WORKER["proc"].poll() is None:
        return WORKER["base"]
    proc = subprocess.Popen([os.environ.get("NODE", "node"), str(ROOT / "tests/handover_worker_dev.mjs"), "0"],
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, cwd=str(ROOT))
    line = proc.stdout.readline().strip()
    if not line.startswith("READY "):
        proc.kill()
        raise RuntimeError(f"worker did not start: {line} {proc.stdout.read()[:2000]}")
    atexit.register(proc.kill)

    def drain():  # the worker's logs ([handover] ... lines), so its pipe never fills
        for ln in proc.stdout:
            if os.environ.get("HANDOVER_DEV_QUIET") != "1":
                print("  worker:", ln.rstrip()[:300], flush=True)
    threading.Thread(target=drain, daemon=True).start()
    WORKER.update(proc=proc, base=f"http://127.0.0.1:{line.split()[1]}")
    handover.UPSTREAM = WORKER["base"] + "/api/handover"
    os.environ.pop("HANDOVER_UPSTREAM", None)
    return WORKER["base"]


def control(path):
    """A /__test/... control of the worker process (its JSON answer)."""
    with urllib.request.urlopen(WORKER["base"] + path, timeout=10) as r:
        return json.loads(r.read())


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
        out = control(("/__test/ops" if u.path == "/__test/state" else u.path) + (f"?{u.query}" if u.query else ""))
        if u.path == "/__test/state":
            try:
                out["state"] = handover.forward("GET")[1]
            except Exception as e:  # noqa: BLE001
                out["state"] = None
                out["error"] = str(e)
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
    start_worker()
    ThreadingHTTPServer.request_queue_size = 128
    print(f"Serving http://127.0.0.1:{port}/handover/  ·  /api/handover -> Pages worker {WORKER['base']} on a fake D1", flush=True)
    ThreadingHTTPServer(("127.0.0.1", port), Dev).serve_forever()
