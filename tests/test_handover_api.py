#!/usr/bin/env python3
"""api/handover.py against the fake Blob of tests/handover_dev.py (real urllib calls, nothing leaves the machine).

    python3 tests/test_handover_api.py
"""
import http.client, json, os, sys, threading, time
from http.server import ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import handover_dev as dev  # noqa: E402

H = dev.handover
fails = []


def check(cond, msg):
    print(("PASS " if cond else "FAIL ") + msg)
    if not cond:
        fails.append(msg)


def reset():
    dev.BLOB.files.clear()
    H._revs.clear()
    os.environ["BLOB_READ_WRITE_TOKEN"] = dev.FAKE_TOKEN


now = int(time.time() * 1000)
dev.start_blob()

# ---------------- clean(): only known fields, valid values
reset()
c = H.clean({"5": {"status": "bad", "note": "x", "updated": now, "photo": "data:...", "mu": 90}})
check(c == {"5": {"status": "bad", "note": "x", "updated": now}}, "clean keeps status/note/updated only")
for bad in [{"0": {"status": "ok", "updated": now}}, {"abc": {"status": "ok", "updated": now}}, {"5": {"status": "good", "updated": now}},
            {"5": {"status": "ok", "updated": 5}}, {"5": {"status": "ok", "updated": True}}, {"5": {"status": "ok", "note": "x" * 1001, "updated": now}},
            {"5": "ok"}, []]:
    try:
        H.clean(bad)
        check(False, f"clean refuses {str(bad)[:50]}")
    except ValueError:
        check(True, f"clean refuses {str(bad)[:50]}")
check(H.clean({"5": {"status": None, "note": None, "updated": now}})["5"] == {"status": None, "note": "", "updated": now}, "cleared record accepted")
check(H.clean({"5": {"status": "ok", "updated": now + 10 ** 10}}, now=now)["5"]["updated"] == now + H.SKEW, "far-future time clamped")

# ---------------- save / load: last write wins per box, cleared propagates, revisions written once
reset()
d1 = H.save({"1": {"status": "ok", "note": "", "updated": now}, "2": {"status": "bad", "note": "ارتفاعها 110", "updated": now}})
check(d1["items"]["2"]["note"] == "ارتفاعها 110" and len(dev.BLOB.files) == 1, "first save -> one revision")
name = next(iter(dev.BLOB.files))
check(name.startswith("handover/state/") and name.endswith(".json") and len(name.split("/")[-1].split("-")[0]) == 13, f"revision name {name}")
d2 = H.save({"2": {"status": "ok", "note": "", "updated": now - 1000}})  # older: loses
check(d2["items"]["2"]["status"] == "bad" and len(dev.BLOB.files) == 1, "older write loses, no new revision when nothing changes")
d3 = H.save({"2": {"status": None, "note": "", "updated": now + 1000}})  # cleared, newer
check(d3["items"]["2"] == {"status": None, "note": "", "updated": now + 1000} and len(dev.BLOB.files) == 2, "cleared status stored as a record")
H._revs.clear()  # a cold function
g = H.load()
check(g["items"]["2"]["status"] is None and g["items"]["1"]["status"] == "ok", "cold read merges the revisions")
check(H.save({"1": {"status": "ok", "note": "", "updated": now}})["rev"] == g["rev"] and len(dev.BLOB.files) == 2, "retry of a stored record writes nothing")

# ---------------- two saves at the same moment both survive (each read+merge newest few)
reset()
have = H.blob_list(H.PREFIX)
errs = []


def racer(k):
    try:
        H.save({str(k): {"status": "ok", "note": f"r{k}", "updated": now + k}})
    except Exception as e:  # noqa: BLE001
        errs.append(e)


ts = [threading.Thread(target=racer, args=(k,)) for k in range(1, 5)]
[t.start() for t in ts]
[t.join() for t in ts]
H._revs.clear()
g = H.load()
check(not errs and all(str(k) in g["items"] for k in range(1, 5)), f"4 concurrent saves all kept ({sorted(g['items'])}, errors {errs})")

# ---------------- pruning keeps the newest KEEP revisions
reset()
for k in range(H.KEEP + H.PRUNE_SLACK + 3):
    H.save({str(k % 200 + 1): {"status": "ok", "note": str(k), "updated": now + k}})
n = len(dev.BLOB.files)
check(H.KEEP <= n <= H.KEEP + H.PRUNE_SLACK + 1, f"pruned to {n} revisions (keep {H.KEEP})")
H._revs.clear()
g = H.load()
check(g["items"][str((H.KEEP + H.PRUNE_SLACK + 2) % 200 + 1)]["note"] == str(H.KEEP + H.PRUNE_SLACK + 2), "newest data intact after pruning")
check(len(g["items"]) >= 60, f"history merged: {len(g['items'])} boxes still known")

# ---------------- HTTP: same-origin, no-store, 503 without a token, size / shape limits
reset()
srv = ThreadingHTTPServer(("127.0.0.1", 0), dev.Dev)
threading.Thread(target=srv.serve_forever, daemon=True).start()
P = srv.server_port


def req(method, body=None, headers=None, path="/api/handover"):
    c = http.client.HTTPConnection("127.0.0.1", P, timeout=10)
    h = {"X-Handover": "1", "Origin": f"http://127.0.0.1:{P}", "Sec-Fetch-Site": "same-origin"}
    if body is not None:
        h["Content-Type"] = "application/json"
    h.update(headers or {})
    h = {k: v for k, v in h.items() if v is not None}
    c.request(method, path, body=body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode(), headers=h)
    r = c.getresponse()
    data = r.read()
    return r.status, dict((k.lower(), v) for k, v in r.getheaders()), data


s, hd, b = req("POST", {"items": {"7": {"status": "miss", "note": "مش موجودة", "updated": now}}})
check(s == 200 and json.loads(b)["items"]["7"]["status"] == "miss", "POST saves")
check(hd.get("cache-control", "").startswith("no-store"), "POST answer is no-store")
s, hd, b = req("GET")
check(s == 200 and json.loads(b)["items"]["7"]["note"] == "مش موجودة" and hd.get("cache-control", "").startswith("no-store"), "GET returns it, no-store")
check(req("GET", headers={"X-Handover": None})[0] == 403, "GET without X-Handover -> 403")
check(req("GET", headers={"Origin": "https://evil.example"})[0] == 403, "cross-origin Origin -> 403")
check(req("GET", headers={"Sec-Fetch-Site": "cross-site", "Origin": None})[0] == 403, "Sec-Fetch-Site cross-site -> 403")
check(req("POST", b"x" * (H.MAX_BODY + 1))[0] == 413, "oversized body -> 413")
check(req("POST", {"items": {"7": {"status": "maybe", "updated": now}}})[0] == 400, "invalid status -> 400")
check(req("POST", b"{not json")[0] == 400, "bad JSON -> 400")
check(req("POST", {"items": {"7": {"status": "ok", "updated": now}}}, headers={"Content-Type": "text/plain"})[0] == 415, "text/plain -> 415")
check(req("OPTIONS")[0] == 405, "OPTIONS (CORS preflight) refused")
check(req("GET", path="/api/handover/x")[0] == 404, "other paths -> 404")
os.environ.pop("BLOB_READ_WRITE_TOKEN")
s, hd, b = req("GET")
check(s == 503 and hd.get("cache-control", "").startswith("no-store"), "no Blob token -> 503 (client stays offline)")
check(req("POST", {"items": {}})[0] == 503, "POST without token -> 503")
os.environ["BLOB_READ_WRITE_TOKEN"] = dev.FAKE_TOKEN
dev.BLOB.fail = 1
check(req("GET")[0] == 502, "Blob error -> 502")
srv.shutdown()

print()
print("FAIL – %d" % len(fails) if fails else "PASS – all API checks")
sys.exit(1 if fails else 0)
