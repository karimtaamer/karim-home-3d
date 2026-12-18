#!/usr/bin/env python3
"""api/handover.py -> the Pages worker (cloudflare/_worker.js, in node) -> a fake D1 (tests/handover_dev.py).
Real urllib and worker code run; nothing leaves the machine. Needs node 22.5+ (node:sqlite).

    python3 tests/test_handover_api.py
"""
import http.client, json, os, re, sys, threading, time, urllib.error, urllib.parse, urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

os.environ.setdefault("HANDOVER_DEV_QUIET", "1")  # the worker's [handover] logs of the failure cases
sys.path.insert(0, str(Path(__file__).resolve().parent))
import handover_dev as dev  # noqa: E402

H = dev.handover
fails = []


def check(cond, msg):
    print(("PASS " if cond else "FAIL ") + msg)
    if not cond:
        fails.append(msg)


now = int(time.time() * 1000)
W = dev.start_worker()
ops = lambda: dev.control("/__test/ops")  # noqa: E731
reset = lambda: dev.control("/__test/reset")  # noqa: E731


def worker(method, body=None, headers=None, path="/api/handover", secret=H.PROXY_SECRET):
    """Straight to the worker (not through api/handover.py): (status, headers, parsed JSON or raw bytes)."""
    h = {"X-Handover": "1", "X-Handover-Proxy": secret}
    if body is not None:
        h["Content-Type"] = "application/json"
    h.update(headers or {})
    h = {k: v for k, v in h.items() if v is not None}
    data = body if isinstance(body, (bytes, type(None))) else json.dumps(body, ensure_ascii=False).encode()
    req = urllib.request.Request(W + path, data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            st, hd, raw = r.status, r.headers, r.read()
    except urllib.error.HTTPError as e:
        st, hd, raw = e.code, e.headers, e.read()
    try:
        return st, {k.lower(): v for k, v in hd.items()}, json.loads(raw)
    except ValueError:
        return st, {k.lower(): v for k, v in hd.items()}, raw


def post_items(items, **kw):
    return worker("POST", {"items": items}, **kw)


# ---------------- the secret is the same on both sides
src = (dev.ROOT / "cloudflare/_worker.js").read_text()
m = re.search(r'const HANDOVER_PROXY_SECRET = "([0-9a-f]+)"', src)
check(m and m.group(1) == H.PROXY_SECRET and len(H.PROXY_SECRET) >= 40, "proxy secret: same 40+ hex value in the worker and api/handover.py")
check("BLOB_READ_WRITE_TOKEN" not in (dev.ROOT / "api/handover.py").read_text(), "api/handover.py no longer needs a Blob token")

# ---------------- clean() in Python: only known fields, valid values
c = H.clean({"5": {"status": "bad", "note": "x", "updated": now, "photo": "data:...", "mu": 90}})
check(c == {"5": {"status": "bad", "note": "x", "updated": now}}, "clean keeps status/note/updated only")
BAD = [{"0": {"status": "ok", "updated": now}}, {"abc": {"status": "ok", "updated": now}}, {"5": {"status": "good", "updated": now}},
       {"5": {"status": "ok", "updated": 5}}, {"5": {"status": "ok", "updated": True}}, {"5": {"status": "ok", "note": "x" * 1001, "updated": now}},
       {"5": "ok"}, {"5": {"status": "ok", "updated": "1797000000000"}}, {"5": {"status": "ok", "note": 7, "updated": now}},
       {"10000": {"status": "ok", "updated": now}}, {"05": {"status": "ok", "updated": now}}, {"5": {"status": "ok"}},
       {"5": {"status": "OK", "updated": now}}, {"5": {"status": ["ok"], "updated": now}}, {"5": None},
       {str(k): {"status": "ok", "updated": now} for k in range(1, 1002)}]
for bad in BAD + [[]]:
    try:
        H.clean(bad)
        check(False, f"clean refuses {str(bad)[:50]}")
    except ValueError:
        check(True, f"clean refuses {str(bad)[:50]}")
check(H.clean({"5": {"status": None, "note": None, "updated": now}})["5"] == {"status": None, "note": "", "updated": now}, "cleared record accepted")
check(H.clean({"5": {"status": "ok", "updated": now + 10 ** 10}}, now=now)["5"]["updated"] == now + H.SKEW, "far-future time clamped")

# ---------------- the worker refuses exactly what clean() refuses, and stores what clean() keeps
reset()
for bad in BAD:
    s, _, b = post_items(bad)
    check(s == 400 and isinstance(b, dict) and b.get("error"), f"worker refuses {str(bad)[:50]} -> {s} {str(b)[:60]}")
GOOD = {"1": {"status": "ok", "updated": now}, "2": {"status": None, "note": None, "updated": now + 0.7},
        "3": {"status": "miss", "note": "ب" * 1000, "updated": now, "photo": "x"}, "4": {"status": "bad", "note": "😀" * 1000, "updated": now},
        "9999": {"note": "only a note", "updated": float(now)}}
s, _, b = post_items(GOOD)
check(s == 200 and b["items"] == H.clean(GOOD, now=now), f"worker keeps what clean() keeps (1000 emoji = 1000 characters) [{s}]")
s, _, b = post_items({"6": {"status": "ok", "updated": now + 10 ** 10}})
check(s == 200 and abs(b["items"]["6"]["updated"] - (int(time.time() * 1000) + H.SKEW)) < 60_000, "worker clamps a far-future time")
check(post_items({"5": {"status": "ok", "updated": now}}, headers={"Content-Type": "text/plain"})[0] == 415, "worker: text/plain -> 415")
check(worker("POST", b"{not json")[0] == 400, "worker: bad JSON -> 400")
check(worker("POST", b"\xff\xfe{}")[0] == 400, "worker: not UTF-8 -> 400")
check(worker("POST", {"items": []})[0] == 400 and worker("POST", [1])[0] == 400, "worker: wrong shape -> 400")
check(worker("POST", b" " * (H.MAX_BODY + 1))[0] == 413, "worker: oversized body -> 413")

# ---------------- the worker's guard, methods, 503 without D1, and the routes it had before
s, hd, b = worker("GET", secret=None)
check(s == 403 and hd.get("cache-control") == "no-store", "worker: no X-Handover-Proxy -> 403 (no-store)")
check(worker("GET", secret="0" * 48)[0] == 403, "worker: wrong secret -> 403")
check(worker("GET", secret=H.PROXY_SECRET[:-1])[0] == 403, "worker: shorter secret -> 403")
check(worker("GET", headers={"X-Handover": None})[0] == 403, "worker: no X-Handover -> 403")
check(worker("POST", {"items": {"5": {"status": "ok", "updated": now}}}, secret=None)[0] == 403, "worker: POST without the secret -> 403")
s, hd, _ = worker("OPTIONS")
check(s == 405 and "GET" in hd.get("allow", ""), "worker: OPTIONS -> 405")
check(worker("PUT", b"{}")[0] == 405 and worker("DELETE")[0] == 405, "worker: PUT / DELETE -> 405")
check(worker("GET", path="/api/handover/")[0] == 200 and worker("GET", path="/api/handover/x")[0] == 404, "worker: /api/handover/ answers, /api/handover/x -> 404")
dev.control("/__test/cloud?on=0")
s, hd, b = worker("GET")
check(s == 503 and isinstance(b, dict) and b.get("error") and hd.get("cache-control") == "no-store", "worker without the D1 binding -> 503 JSON")
dev.control("/__test/cloud?on=1")
dev.control("/__test/fail?n=1")
s, _, b = worker("GET")
check(s == 502 and b.get("error") == "cloud store unavailable", "worker: D1 error -> 502")
s, hd, b = worker("GET", path="/api/photospot?action=status", secret=None)
check(s == 200 and b.get("generate") is False, "worker: /api/photospot status unchanged")
check(worker("GET", path="/api/other", secret=None)[0] == 404, "worker: other /api/* -> 404")
s, hd, _ = worker("GET", path="/renders/nope.jpg", secret=None)
check(s == 404 and hd.get("access-control-allow-origin") == "*", "worker: /renders/* still served from R2 (404 + CORS for a missing key)")

# ---------------- store: table on first use, last write wins per box, cleared propagates, no write when nothing changes
reset()
s, _, b = worker("GET")
check(s == 200 and b == {"items": {}, "saved": 0, "rev": 0} and ops()["ops"]["create"] == 1, "empty database: table created on first use, empty state")
d1 = H.forward("POST", {"1": {"status": "ok", "note": "", "updated": now}, "2": {"status": "bad", "note": "ارتفاعها 110", "updated": now}})[1]
o = ops()
check(d1["items"]["2"]["note"] == "ارتفاعها 110" and d1["rev"] == 1 and o["rows"] == 1 and o["row"]["rev"] == 1, "first save -> one row, rev 1")
check(o["row"]["doc"]["items"] == d1["items"] and o["row"]["saved"] == d1["saved"], "the row holds the whole merged state as one JSON doc")
d2 = H.forward("POST", {"2": {"status": "ok", "note": "", "updated": now - 1000}})[1]
check(d2["items"]["2"]["status"] == "bad" and d2["rev"] == 1 and ops()["ops"]["update"] == 0, "older write loses, nothing written")
d3 = H.forward("POST", {"2": {"status": None, "note": "", "updated": now + 1000}})[1]
check(d3["items"]["2"] == {"status": None, "note": "", "updated": now + 1000} and d3["rev"] == 2, "cleared status stored as a record")
g = H.forward("GET")[1]
check(g["items"]["2"]["status"] is None and g["items"]["1"]["status"] == "ok" and g["rev"] == 2, "GET returns the merged state")
check(H.forward("POST", {"1": {"status": "ok", "note": "", "updated": now}})[1]["rev"] == 2, "retry of a stored record writes nothing")
check(H.forward("POST", {})[1]["rev"] == 2, "empty POST writes nothing, answers the state")

# tie on time: broken by content, the same whatever arrives first (Python's order: by code point, so 😀 > ！)
for pair in [("a", "b"), ("！", "😀"), ("", "x")]:
    got = []
    for order in (pair, pair[::-1]):
        reset()
        for note in order:
            H.forward("POST", {"7": {"status": "bad", "note": note, "updated": now}})
        got.append(H.forward("GET")[1]["items"]["7"]["note"])
    want = max(pair)  # Python str order
    check(got == [want, want], f"same-time tie {pair!r}: {want!r} wins whichever came first ({got!r})")
reset()
H.forward("POST", {"7": {"status": "ok", "note": "z", "updated": now}})
H.forward("POST", {"7": {"status": "bad", "note": "a", "updated": now}})
check(H.forward("GET")[1]["items"]["7"]["status"] == "ok", "same-time tie: status compared first (ok > bad)")

# ---------------- saves at the same moment: optimistic concurrency, every box kept, the newest edit of a box wins
reset()
H.forward("GET")
dev.control("/__test/delay?ms=40")
errs = []


def racer(k):
    try:
        st, doc = H.forward("POST", {str(k): {"status": "ok", "note": f"r{k}", "updated": now + k}, "50": {"status": "bad", "note": f"w{k}", "updated": now + k}})
        if st != 200:
            errs.append((k, st, doc))
    except Exception as e:  # noqa: BLE001
        errs.append((k, e))


ts = [threading.Thread(target=racer, args=(k,)) for k in range(1, 11)]
[t.start() for t in ts]
[t.join() for t in ts]
dev.control("/__test/delay?ms=0")
g = H.forward("GET")[1]
o = ops()
check(not errs and all(g["items"].get(str(k), {}).get("note") == f"r{k}" for k in range(1, 11)),
      f"10 concurrent saves all kept ({len(g['items'])} boxes, errors {errs})")
check(g["items"]["50"]["note"] == "w10", f"concurrent edits of one box: the newest wins ({g['items']['50']['note']})")
check(o["ops"]["conflicts"] >= 1 and o["row"]["rev"] == g["rev"] and o["rows"] == 1,
      f"conflicts were retried, not lost ({o['ops']['conflicts']} conflicting writes, rev {g['rev']})")

# ---------------- HTTP through api/handover.py: same-origin, no-store, relay, upstream failures -> 502
reset()
srv = ThreadingHTTPServer(("127.0.0.1", 0), dev.Dev)
threading.Thread(target=srv.serve_forever, daemon=True).start()
P = srv.server_port


def req(method, body=None, headers=None, path="/api/handover"):
    c = http.client.HTTPConnection("127.0.0.1", P, timeout=20)
    h = {"X-Handover": "1", "Origin": f"http://127.0.0.1:{P}", "Sec-Fetch-Site": "same-origin"}
    if body is not None:
        h["Content-Type"] = "application/json"
    h.update(headers or {})
    h = {k: v for k, v in h.items() if v is not None}
    c.request(method, path, body=body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode(), headers=h)
    r = c.getresponse()
    data = r.read()
    return r.status, dict((k.lower(), v) for k, v in r.getheaders()), data


os.environ.pop("BLOB_READ_WRITE_TOKEN", None)
s, hd, b = req("POST", {"items": {"7": {"status": "miss", "note": "مش موجودة", "updated": now}}})
check(s == 200 and json.loads(b)["items"]["7"]["status"] == "miss", "POST saves (no Blob token anywhere)")
check(hd.get("cache-control", "").startswith("no-store"), "POST answer is no-store")
check(ops()["row"]["doc"]["items"]["7"]["note"] == "مش موجودة", "the box reached D1")
s, hd, b = req("GET")
check(s == 200 and json.loads(b)["items"]["7"]["note"] == "مش موجودة" and hd.get("cache-control", "").startswith("no-store"), "GET returns it, no-store")
check(req("GET", headers={"X-Handover": None})[0] == 403, "GET without X-Handover -> 403")
check(req("GET", headers={"Origin": "https://evil.example"})[0] == 403, "cross-origin Origin -> 403")
check(req("GET", headers={"Sec-Fetch-Site": "cross-site", "Origin": None})[0] == 403, "Sec-Fetch-Site cross-site -> 403")
check(req("POST", b"x" * (H.MAX_BODY + 1))[0] == 413, "oversized body -> 413")
check(req("POST", {"items": {"7": {"status": "maybe", "updated": now}}})[0] == 400, "invalid status -> 400")
check(req("POST", b"{not json")[0] == 400, "bad JSON -> 400")
check(req("POST", {"items": "x"})[0] == 400, "wrong shape -> 400")
check(req("POST", {"items": {"7": {"status": "ok", "updated": now}}}, headers={"Content-Type": "text/plain"})[0] == 415, "text/plain -> 415")
check(req("OPTIONS")[0] == 405, "OPTIONS (CORS preflight) refused")
check(req("GET", path="/api/handover/x")[0] == 404, "other paths -> 404")
st, doc = H.forward("POST", {"5": {"status": "good", "updated": now}})  # past Python's clean(): the worker's own 400 is relayed
check(st == 400 and "status" in doc.get("error", ""), f"a 400 from the worker is relayed ({st} {doc})")
dev.control("/__test/cloud?on=0")
s, hd, b = req("GET")
check(s == 502 and json.loads(b) == {"error": "cloud store unavailable"} and hd.get("cache-control", "").startswith("no-store"),
      "worker without D1 (503) -> 502 (client stays offline)")
check(req("POST", {"items": {"7": {"status": "ok", "updated": now + 1}}})[0] == 502, "POST without D1 -> 502")
dev.control("/__test/cloud?on=1")
dev.control("/__test/fail?n=1")
check(req("GET")[0] == 502, "D1 error -> 502")
os.environ["HANDOVER_PROXY_SECRET"] = "f" * 48
check(req("GET")[0] == 502, "wrong proxy secret (worker 403) -> 502")
os.environ.pop("HANDOVER_PROXY_SECRET")
up = H.UPSTREAM
H.UPSTREAM = "http://127.0.0.1:9/api/handover"  # nothing listens there
t0 = time.time()
check(req("GET")[0] == 502 and time.time() - t0 < H.TIMEOUT + 2, "worker unreachable -> 502")
H.UPSTREAM = W + "/api/other"
check(req("GET")[0] == 502, "worker without the /api/handover route (old deploy: 404) -> 502")
H.UPSTREAM = up
check(req("GET")[0] == 200, "back to normal -> 200")
check(H.TIMEOUT < 15 and json.loads((dev.ROOT / "vercel.json").read_text())["functions"]["api/handover.py"]["maxDuration"] == 30,
      f"upstream timeout {H.TIMEOUT} s < the app's 15 s; function maxDuration 30")
srv.shutdown()

print()
print("FAIL – %d" % len(fails) if fails else "PASS – all API checks")
sys.exit(1 if fails else 0)
