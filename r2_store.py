"""Cloudflare R2 for photogen.py on Vercel, where the files it keeps in renders/ can't be written.

The same paths as on disk (renders/drafts/..., renders/ai-...png, renders/refs/..., renders/ai-spots/...) are keys in
the private R2 bucket karim-3d-renders, reached with its S3 API keys (R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY, Vercel
env vars). The page loads the pictures from the Cloudflare Pages worker that serves the bucket (media.js,
https://karim-home-3d.pages.dev/renders/...), never through Vercel. Plain urllib and AWS SigV4, so the function
needs no packages.
"""
import datetime, hashlib, hmac, html, os, re, urllib.error, urllib.parse, urllib.request

ACCOUNT = os.environ.get("R2_ACCOUNT_ID", "292c8a923cb7cc3e268315b8bd25a040")
BUCKET = os.environ.get("R2_BUCKET", "karim-3d-renders")
HOST = f"{ACCOUNT}.r2.cloudflarestorage.com"


def configured():
    return bool(os.environ.get("R2_ACCESS_KEY_ID") and os.environ.get("R2_SECRET_ACCESS_KEY"))


def _sign(key, msg):
    return hmac.new(key, msg.encode(), hashlib.sha256).digest()


def call(method, key="", query=None, body=b"", headers=None, timeout=120):
    """One signed S3 request to the bucket -> (status, headers, body); an HTTP error status is returned, not raised."""
    path = f"/{BUCKET}" + (f"/{urllib.parse.quote(key, safe='/-_.~')}" if key else "")
    qs = "&".join(f"{urllib.parse.quote(k, safe='-_.~')}={urllib.parse.quote(v, safe='-_.~')}" for k, v in sorted((query or {}).items()))
    amz = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    sha = hashlib.sha256(body).hexdigest()
    h = {"host": HOST, "x-amz-content-sha256": sha, "x-amz-date": amz, **{k.lower(): v for k, v in (headers or {}).items()}}
    signed = ";".join(sorted(h))
    canonical = "\n".join([method, path, qs, "".join(f"{k}:{h[k]}\n" for k in sorted(h)), signed, sha])
    scope = f"{amz[:8]}/auto/s3/aws4_request"
    to_sign = "\n".join(["AWS4-HMAC-SHA256", amz, scope, hashlib.sha256(canonical.encode()).hexdigest()])
    k = _sign(_sign(_sign(_sign(("AWS4" + os.environ["R2_SECRET_ACCESS_KEY"]).encode(), amz[:8]), "auto"), "s3"), "aws4_request")
    h["authorization"] = (f"AWS4-HMAC-SHA256 Credential={os.environ['R2_ACCESS_KEY_ID']}/{scope}, SignedHeaders={signed}, "
                          f"Signature={hmac.new(k, to_sign.encode(), hashlib.sha256).hexdigest()}")
    del h["host"]
    req = urllib.request.Request(f"https://{HOST}{path}" + (f"?{qs}" if qs else ""), method=method, headers=h,
                                 data=body if method in ("PUT", "POST") else None)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return res.status, dict(res.headers), res.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read()


def put(path, data, mime, overwrite=False):
    """Store data at path (renders/...)."""
    s, _, body = call("PUT", path, body=data, headers={"content-type": mime})
    if s != 200:
        raise RuntimeError(f"R2 put {path}: {s} {body[:200]!r}")
    return path


def get(path):
    """The bytes at path; urllib.error.HTTPError (404) when there is none, as a missing URL would raise."""
    s, h, body = call("GET", path)
    if s != 200:
        raise urllib.error.HTTPError(path, s, "R2 get failed", h, None)
    return body


def delete(paths):
    """Remove stored paths (renders/...) for good."""
    for p in paths:
        s, _, body = call("DELETE", p)
        if s not in (200, 204, 404):
            raise RuntimeError(f"R2 delete {p}: {s} {body[:200]!r}")


def names(prefix):
    """Every stored path under prefix."""
    out, token = [], None
    while True:
        q = {"list-type": "2", "prefix": prefix, "max-keys": "1000", **({"continuation-token": token} if token else {})}
        s, _, body = call("GET", query=q)
        if s != 200:
            raise RuntimeError(f"R2 list {prefix}: {s} {body[:200]!r}")
        t = body.decode()
        out += [html.unescape(k) for k in re.findall(r"<Key>(.*?)</Key>", t)]
        m = re.search(r"<NextContinuationToken>(.*?)</NextContinuationToken>", t)
        if "<IsTruncated>true</IsTruncated>" not in t or not m:
            return out
        token = html.unescape(m.group(1))
