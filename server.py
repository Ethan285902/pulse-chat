#!/usr/bin/env python3
"""Pulse Chat server - zero dependencies (Python 3.9+ stdlib only).

Serves the Pulse website + installable web app (PWA) and provides a
real-time messaging API (REST + Server-Sent Events) with persistent
storage in data.json. Run:  python3 server.py
"""
import base64
import hashlib
import ipaddress
import hmac
import json
import os
import queue
import re
import secrets
import socket
import struct
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs, quote, unquote

ROOT = os.path.dirname(os.path.abspath(__file__))
PUBLIC = os.path.join(ROOT, "public")
DATA_FILE = os.environ.get("PULSE_DATA", os.path.join(ROOT, "data.json"))
PORT = int(os.environ.get("PORT", "8080"))
HOST = os.environ.get("HOST", "0.0.0.0")

# Optional remote persistence for hosts with ephemeral disks (e.g.
# Render's free tier, which wipes the filesystem whenever the service
# spins down). When PULSE_GITHUB_SYNC="owner/repo[:file@branch]" and
# PULSE_GITHUB_TOKEN are set, the database is loaded from that repo
# file at startup and every save is pushed back (as a fresh orphan
# commit, so history doesn't grow). Unset = purely local, as before.
_gh_spec = os.environ.get("PULSE_GITHUB_SYNC", "").strip()
GH_SYNC_REPO = ""
GH_SYNC_FILE = "data.json"
GH_SYNC_BRANCH = "main"
if _gh_spec:
    if "@" in _gh_spec:
        _gh_spec, GH_SYNC_BRANCH = _gh_spec.rsplit("@", 1)
    if ":" in _gh_spec:
        GH_SYNC_REPO, GH_SYNC_FILE = _gh_spec.split(":", 1)
    else:
        GH_SYNC_REPO = _gh_spec
GH_SYNC_TOKEN = os.environ.get("PULSE_GITHUB_TOKEN", "").strip()
_gh_last_hash = None
_gh_timer = None
_gh_lock = threading.Lock()
MAX_BODY = 8 * 1024 * 1024
LOCK = threading.RLock()
ONLINE = set()
SUBSCRIBERS = {}  # user_id -> set[queue.Queue]

PALETTE = ["#6d28d9", "#0284c7", "#059669", "#d97706", "#db2777",
           "#4f46e5", "#0d9488", "#b45309", "#9333ea", "#2563eb"]

DB = {"users": [], "conversations": [], "messages": [], "sessions": {}, "reads": {},
      "prefs": {}, "saved": {}, "pushSubs": {}, "vapid": {}, "emojis": [],
      "contactRequests": [], "nicknames": {}, "openAddUntil": 0}

CALLS = {}  # callId -> {id, kind, callerId, calleeId, convId, state, createdAt} (in-memory only)

# Set by desktop_app.py (desktop builds only, env PULSE_DESKTOP=1): a
# zero-arg callable that applies a downloaded update. The desktop
# window's "Install & restart" button POSTs to /api/desktop/apply-update.
DESKTOP_APPLY_UPDATE = None


def now_ms():
    return int(time.time() * 1000)


def uid(prefix):
    return prefix + "_" + secrets.token_urlsafe(9).replace("-", "").replace("_", "")[:12]


def hash_password(password, salt=None):
    if salt is None:
        salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 200000)
    return salt, digest.hex()


def check_password(password, user):
    _, digest = hash_password(password, user["salt"])
    return secrets.compare_digest(digest, user["pass"])


def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


# ---------------------------------------------------------------------------
# Web Push (RFC 8291 aes128gcm + VAPID ES256) implemented with the standard
# library only: P-256 elliptic-curve math, HKDF-SHA256, and a small pure
# Python AES-128-GCM. This keeps Pulse zero-dependency while still allowing
# real browser push notifications when the app is closed.
# ---------------------------------------------------------------------------

_P256_P = 0xFFFFFFFF00000001000000000000000000000000FFFFFFFFFFFFFFFFFFFFFFFF
_P256_A = _P256_P - 3
_P256_B = 0x5AC635D8AA3A93E7B3EBBD55769886BC651D06B0CC53B0F63BCE3C3E27D2604B
_P256_G = (0x6B17D1F2E12C4247F8BCE6E563A440F277037D812DEB33A0F4A13945D898C296,
           0x4FE342E2FE1A7F9B8EE7EB4A7C0F9E162BCE33576B315ECECBB6406837BF51F5)
_P256_N = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551


def _ec_add(p1, p2):
    if p1 is None:
        return p2
    if p2 is None:
        return p1
    x1, y1 = p1
    x2, y2 = p2
    if x1 == x2 and (y1 + y2) % _P256_P == 0:
        return None
    if p1 == p2:
        lam = (3 * x1 * x1 + _P256_A) * pow(2 * y1, _P256_P - 2, _P256_P) % _P256_P
    else:
        lam = (y2 - y1) * pow((x2 - x1) % _P256_P, _P256_P - 2, _P256_P) % _P256_P
    x3 = (lam * lam - x1 - x2) % _P256_P
    y3 = (lam * (x1 - x3) - y1) % _P256_P
    return (x3, y3)


def _ec_mul(k, point):
    result = None
    addend = point
    while k:
        if k & 1:
            result = _ec_add(result, addend)
        addend = _ec_add(addend, addend)
        k >>= 1
    return result


def _ec_pub_bytes(point):
    x, y = point
    return b"\x04" + x.to_bytes(32, "big") + y.to_bytes(32, "big")


def _ec_parse_pub(pub):
    if len(pub) != 65 or pub[0] != 4:
        raise ValueError("bad public key")
    x = int.from_bytes(pub[1:33], "big")
    y = int.from_bytes(pub[33:65], "big")
    if (y * y - (x * x * x + _P256_A * x + _P256_B)) % _P256_P != 0:
        raise ValueError("point not on curve")
    return (x, y)


def _ec_keypair():
    d = secrets.randbelow(_P256_N - 1) + 1
    return d, _ec_pub_bytes(_ec_mul(d, _P256_G))


def _b64u(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64u_decode(text):
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def ensure_vapid():
    v = DB.get("vapid") or {}
    if v.get("public") and v.get("private"):
        return v
    d, pub = _ec_keypair()
    v = {"public": _b64u(pub), "private": _b64u(d.to_bytes(32, "big")),
         "subject": os.environ.get("PULSE_VAPID_SUBJECT", "mailto:pulse@localhost")}
    DB["vapid"] = v
    return v


def _vapid_jwt(audience, exp):
    v = ensure_vapid()
    d = int.from_bytes(_b64u_decode(v["private"]), "big")
    head = _b64u(json.dumps({"typ": "JWT", "alg": "ES256"}, separators=(",", ":")).encode())
    claim = _b64u(json.dumps({"aud": audience, "exp": exp, "sub": v["subject"]},
                             separators=(",", ":")).encode())
    msg = (head + "." + claim).encode()
    z = int.from_bytes(hashlib.sha256(msg).digest(), "big")
    while True:
        k = secrets.randbelow(_P256_N - 1) + 1
        r = _ec_mul(k, _P256_G)[0] % _P256_N
        if r == 0:
            continue
        s = (pow(k, _P256_N - 2, _P256_N) * (z + r * d)) % _P256_N
        if s:
            break
    if s > _P256_N // 2:
        s = _P256_N - s
    sig = r.to_bytes(32, "big") + s.to_bytes(32, "big")
    return head + "." + claim + "." + _b64u(sig), _b64u_decode(v["public"])


def _hkdf_extract(salt, ikm):
    if salt is None:
        salt = b"\x00" * 32
    return hmac.new(salt, ikm, hashlib.sha256).digest()


def _hkdf_expand(prk, info, length):
    out, t, counter = b"", b"", 1
    while len(out) < length:
        t = hmac.new(prk, t + info + bytes([counter]), hashlib.sha256).digest()
        out += t
        counter += 1
    return out[:length]


# --- AES-128 (encryption only) + GCM ---------------------------------------

def _gf_mul(a, b):
    r = 0
    while b:
        if b & 1:
            r ^= a
        a = ((a << 1) ^ 0x1B) & 0xFF if a & 0x80 else a << 1
        b >>= 1
    return r


def _make_sbox():
    def gf_inv(a):
        if a == 0:
            return 0
        r = 1
        for _ in range(254):
            r = _gf_mul(r, a)
        return r
    box = []
    for i in range(256):
        inv = gf_inv(i)
        s = inv ^ ((inv << 1 | inv >> 7) & 0xFF) ^ ((inv << 2 | inv >> 6) & 0xFF) ^ \
            ((inv << 3 | inv >> 5) & 0xFF) ^ ((inv << 4 | inv >> 4) & 0xFF) ^ 0x63
        box.append(s & 0xFF)
    return box


_AES_SBOX = _make_sbox()
_AES_RCON = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1B, 0x36]


def _aes_key_expand(key):
    words = [list(key[i:i + 4]) for i in range(0, 16, 4)]
    for i in range(4, 44):
        temp = list(words[i - 1])
        if i % 4 == 0:
            temp = [_AES_SBOX[temp[1]] ^ _AES_RCON[i // 4 - 1],
                    _AES_SBOX[temp[2]], _AES_SBOX[temp[3]], _AES_SBOX[temp[0]]]
        words.append([words[i - 4][j] ^ temp[j] for j in range(4)])
    return words


def _aes_encrypt_block(key, block):
    words = _aes_key_expand(key)
    state = [[block[r + 4 * c] for c in range(4)] for r in range(4)]

    def add_round(rnd):
        for c in range(4):
            for r in range(4):
                state[r][c] ^= words[rnd * 4 + c][r]

    def sub_bytes():
        for r in range(4):
            for c in range(4):
                state[r][c] = _AES_SBOX[state[r][c]]

    def shift_rows():
        for r in range(1, 4):
            state[r] = state[r][r:] + state[r][:r]

    def mix_columns():
        for c in range(4):
            a = [state[r][c] for r in range(4)]
            state[0][c] = _gf_mul(a[0], 2) ^ _gf_mul(a[1], 3) ^ a[2] ^ a[3]
            state[1][c] = a[0] ^ _gf_mul(a[1], 2) ^ _gf_mul(a[2], 3) ^ a[3]
            state[2][c] = a[0] ^ a[1] ^ _gf_mul(a[2], 2) ^ _gf_mul(a[3], 3)
            state[3][c] = _gf_mul(a[0], 3) ^ a[1] ^ a[2] ^ _gf_mul(a[3], 2)

    add_round(0)
    for rnd in range(1, 10):
        sub_bytes(); shift_rows(); mix_columns(); add_round(rnd)
    sub_bytes(); shift_rows(); add_round(10)
    return bytes(state[r][c] for c in range(4) for r in range(4))


def _gf128_mul(x, y):
    z_int, v_int = 0, y
    for i in range(128):
        if (x >> (127 - i)) & 1:
            z_int ^= v_int
        if v_int & 1:
            v_int = (v_int >> 1) ^ (0xE1000000000000000000000000000000)
        else:
            v_int >>= 1
    return z_int


def _ghash(h_bytes, ciphertext):
    h_int = int.from_bytes(h_bytes, "big")
    y = 0
    padded = ciphertext + b"\x00" * (-len(ciphertext) % 16)
    for i in range(0, len(padded), 16):
        y = _gf128_mul(y ^ int.from_bytes(padded[i:i + 16], "big"), h_int)
    lengths = struct.pack(">QQ", 0, len(ciphertext) * 8)
    y = _gf128_mul(y ^ int.from_bytes(lengths, "big"), h_int)
    return y


def _inc32(counter):
    prefix, n = counter[:12], int.from_bytes(counter[12:], "big")
    return prefix + ((n + 1) & 0xFFFFFFFF).to_bytes(4, "big")


def aes_gcm_encrypt(key, nonce, plaintext):
    h = _aes_encrypt_block(key, b"\x00" * 16)
    j0 = nonce + b"\x00\x00\x00\x01"
    out = bytearray()
    counter = _inc32(j0)
    for i in range(0, len(plaintext), 16):
        stream = _aes_encrypt_block(key, counter)
        chunk = plaintext[i:i + 16]
        out.extend(bytes(a ^ b for a, b in zip(chunk, stream)))
        counter = _inc32(counter)
    s = _ghash(h, bytes(out))
    tag_mask = _aes_encrypt_block(key, j0)
    tag = bytes(a ^ b for a, b in zip(s.to_bytes(16, "big"), tag_mask))
    return bytes(out), tag


def aes_gcm_decrypt(key, nonce, ciphertext, tag):
    h = _aes_encrypt_block(key, b"\x00" * 16)
    j0 = nonce + b"\x00\x00\x00\x01"
    s = _ghash(h, ciphertext)
    tag_mask = _aes_encrypt_block(key, j0)
    calc = bytes(a ^ b for a, b in zip(s.to_bytes(16, "big"), tag_mask))
    if not hmac.compare_digest(calc, tag):
        raise ValueError("GCM tag mismatch")
    out = bytearray()
    counter = _inc32(j0)
    for i in range(0, len(ciphertext), 16):
        stream = _aes_encrypt_block(key, counter)
        chunk = ciphertext[i:i + 16]
        out.extend(bytes(a ^ b for a, b in zip(chunk, stream)))
        counter = _inc32(counter)
    return bytes(out)


def _push_encrypt(sub, payload_bytes):
    """RFC 8291 aes128gcm encoding for one subscription."""
    ua_pub = _b64u_decode(sub["p256dh"])
    auth_secret = _b64u_decode(sub["auth"])
    server_d, server_pub = _ec_keypair()
    shared = _ec_mul(server_d, _ec_parse_pub(ua_pub))[0].to_bytes(32, "big")
    prk_key = _hkdf_extract(auth_secret, shared)
    key_info = b"WebPushInfo\x00" + ua_pub + server_pub
    ikm = _hkdf_expand(prk_key, key_info, 32)
    salt = secrets.token_bytes(16)
    prk = _hkdf_extract(salt, ikm)
    cek = _hkdf_expand(prk, b"Content-Encoding: aes128gcm\x00", 16)
    nonce = _hkdf_expand(prk, b"Content-Encoding: nonce\x00", 12)
    record_size = 4096
    plaintext = payload_bytes + b"\x02" + b"\x00" * max(0, record_size - len(payload_bytes) - 17)
    ciphertext, tag = aes_gcm_encrypt(cek, nonce, plaintext)
    header = salt + struct.pack(">I", record_size) + bytes([len(server_pub)]) + server_pub
    return header + ciphertext + tag, server_pub


def _send_push(sub, payload):
    try:
        body, server_pub = _push_encrypt(sub, json.dumps(payload, ensure_ascii=False).encode("utf-8"))
        from urllib.parse import urlparse as _up
        parsed = _up(sub["endpoint"])
        audience = parsed.scheme + "://" + parsed.netloc
        jwt, _ = _vapid_jwt(audience, int(time.time()) + 12 * 3600)
        req = urllib.request.Request(sub["endpoint"], data=body, method="POST")
        req.add_header("Authorization", "vapid t=%s, k=%s" % (jwt, _b64u(server_pub)))
        req.add_header("Crypto-Key", "p256ecdsa=" + _b64u(server_pub))
        req.add_header("Content-Encoding", "aes128gcm")
        req.add_header("Content-Type", "application/octet-stream")
        req.add_header("TTL", "86400")
        with urllib.request.urlopen(req, timeout=20) as resp:
            resp.read()
    except urllib.error.HTTPError as exc:
        if exc.code in (404, 410):
            with LOCK:
                subs = DB.get("pushSubs", {}).get(sub.get("userId"), [])
                DB["pushSubs"][sub.get("userId")] = [s for s in subs if s.get("endpoint") != sub.get("endpoint")]
                try:
                    save_db()
                except Exception:
                    pass
    except Exception:
        pass


def push_to_user(user_id, payload):
    for sub in list(DB.get("pushSubs", {}).get(user_id, [])):
        threading.Thread(target=_send_push, args=(dict(sub, userId=user_id), payload), daemon=True).start()


def _gh_enabled():
    return bool(GH_SYNC_REPO and GH_SYNC_TOKEN)


def _gh_api(method, path, payload=None):
    headers = {
        "Authorization": "Bearer " + GH_SYNC_TOKEN,
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    data = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        "https://api.github.com/repos/" + GH_SYNC_REPO + path,
        data=data, method=method, headers=headers)
    with urllib.request.urlopen(req, timeout=30) as resp:
        body = resp.read().decode("utf-8")
        return json.loads(body) if body else {}


def _gh_fetch_db():
    """Remote database dict, or None when the repo file doesn't exist yet."""
    global _gh_last_hash
    req = urllib.request.Request(
        "https://api.github.com/repos/" + GH_SYNC_REPO
        + "/contents/" + quote(GH_SYNC_FILE)
        + "?ref=" + quote(GH_SYNC_BRANCH),
        headers={
            "Authorization": "Bearer " + GH_SYNC_TOKEN,
            "Accept": "application/vnd.github.raw+json",
            "X-GitHub-Api-Version": "2022-11-28",
        })
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            raw = resp.read()
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return None
        raise
    _gh_last_hash = hashlib.sha256(raw).hexdigest()
    return json.loads(raw.decode("utf-8"))


def _gh_push_db(raw):
    """Push raw database bytes as a single orphan commit (force-updated
    branch tip, so the repo never accumulates history)."""
    global _gh_last_hash
    digest = hashlib.sha256(raw).hexdigest()
    if digest == _gh_last_hash:
        return
    blob = _gh_api("POST", "/git/blobs", {
        "content": base64.b64encode(raw).decode("ascii"),
        "encoding": "base64",
    })
    tree = _gh_api("POST", "/git/trees", {"tree": [{
        "path": GH_SYNC_FILE, "mode": "100644",
        "type": "blob", "sha": blob["sha"],
    }]})
    commit = _gh_api("POST", "/git/commits", {
        "message": "pulse data sync", "tree": tree["sha"], "parents": [],
    })
    ref = "/git/refs/heads/" + quote(GH_SYNC_BRANCH)
    try:
        _gh_api("PATCH", ref, {"sha": commit["sha"], "force": True})
    except urllib.error.HTTPError:
        _gh_api("POST", "/git/refs", {
            "ref": "refs/heads/" + GH_SYNC_BRANCH, "sha": commit["sha"],
        })
    _gh_last_hash = digest
    print("Synced database to GitHub (%s, %d bytes)." % (GH_SYNC_REPO, len(raw)))


def _gh_sync_now():
    with _gh_lock:
        try:
            with open(DATA_FILE, "rb") as f:
                raw = f.read()
        except Exception:
            return
        try:
            _gh_push_db(raw)
        except Exception as exc:
            print("Warning: GitHub data sync failed (%s); will retry on next save." % exc)


def _schedule_gh_sync():
    global _gh_timer
    if not _gh_enabled():
        return
    if _gh_timer is not None:
        _gh_timer.cancel()
    _gh_timer = threading.Timer(0.75, _gh_sync_now)
    _gh_timer.daemon = True
    _gh_timer.start()


def save_db():
    tmp = DATA_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(DB, f, ensure_ascii=False)
    os.replace(tmp, DATA_FILE)
    _schedule_gh_sync()


DEMO_USERNAMES = {"demo", "maya", "alex", "sam", "jordan", "priya"}


def _purge_demo_people():
    """Remove the old seeded demo accounts (and their DMs/messages) from any
    existing data file. Fresh installs simply start empty — the first person
    to register becomes the first real account."""
    bad_ids = {u["id"] for u in DB.get("users", []) if u.get("username", "").lower() in DEMO_USERNAMES}
    if not bad_ids:
        return
    DB["users"] = [u for u in DB["users"] if u["id"] not in bad_ids]
    keep_convs = []
    for c in DB.get("conversations", []):
        if c.get("type") == "group":
            c["memberIds"] = [m for m in c.get("memberIds", []) if m not in bad_ids]
            if c["memberIds"]:
                keep_convs.append(c)
        elif not (set(c.get("memberIds", [])) & bad_ids):
            keep_convs.append(c)
    DB["conversations"] = keep_convs
    keep_conv_ids = {c["id"] for c in keep_convs}
    DB["messages"] = [m for m in DB.get("messages", [])
                      if m.get("convId") in keep_conv_ids and m.get("senderId") not in bad_ids]
    if DB.get("contactRequests"):
        DB["contactRequests"] = [r for r in DB["contactRequests"]
                                 if r.get("fromId") not in bad_ids and r.get("toId") not in bad_ids]
    if DB.get("nicknames"):
        for bid in bad_ids:
            DB["nicknames"].pop(bid, None)
        for owner_id in list(DB["nicknames"].keys()):
            for bid in bad_ids:
                DB["nicknames"].get(owner_id, {}).pop(bid, None)
    msg_ids = {m["id"] for m in DB["messages"]}
    for section in ("reads", "prefs", "saved", "pushSubs"):
        per_user = DB.get(section) or {}
        for bid in bad_ids:
            per_user.pop(bid, None)
    for uid_ in list(DB.get("saved", {})):
        DB["saved"][uid_] = [x for x in DB["saved"][uid_]
                             if (x.get("id") if isinstance(x, dict) else x) in msg_ids]
    for tok, sess in list(DB.get("sessions", {}).items()):
        # sessions are stored as {token_hash: {"userId": ..., ...}} dicts
        sess_uid = sess.get("userId") if isinstance(sess, dict) else sess
        if sess_uid in bad_ids:
            del DB["sessions"][tok]
    for c in DB["conversations"]:
        if c.get("pinnedMessageId") not in msg_ids:
            c["pinnedMessageId"] = None
    try:
        save_db()
    except Exception:
        pass
    print("Removed the old demo accounts from your data.")


def load_db():
    global DB
    if os.path.exists(DATA_FILE):
        try:
            with open(DATA_FILE, encoding="utf-8") as f:
                loaded = json.load(f)
            for key in DB:
                if key in loaded:
                    DB[key] = loaded[key]
        except Exception as exc:
            print("Warning: could not load data file (%s); starting fresh." % exc)
    # Remote (GitHub-synced) database wins over the local cache when
    # configured: on ephemeral hosts the local file may be stale.
    if _gh_enabled():
        try:
            remote = _gh_fetch_db()
        except Exception as exc:
            remote = None
            print("Warning: could not fetch remote data (%s); using local data." % exc)
        if isinstance(remote, dict):
            for key in DB:
                if key in remote:
                    DB[key] = remote[key]
            print("Loaded database from GitHub sync (%s)." % GH_SYNC_REPO)
    _purge_demo_people()
    # backfill v1.1 fields on groups created before they existed
    _dirty = False
    for _c in DB.get("conversations", []):
        if _c.get("type") == "group":
            if not _c.get("joinCode"):
                _c["joinCode"] = secrets.token_urlsafe(9).replace("-", "").replace("_", "")[:12]
                _dirty = True
            if "photo" not in _c:
                _c["photo"] = ""
                _dirty = True
            if "pinnedMessageId" not in _c:
                _c["pinnedMessageId"] = None
                _dirty = True
    if _dirty:
        try:
            save_db()
        except Exception:
            pass
    if not (DB.get("vapid") or {}).get("public"):
        ensure_vapid()
        try:
            save_db()
        except Exception:
            pass


def find_user(user_id=None, username=None):
    for u in DB["users"]:
        if user_id and u["id"] == user_id:
            return u
        if username and u["username"].lower() == username.lower():
            return u
    return None


def public_user(u):
    return {
        "id": u["id"], "username": u["username"], "name": u["name"],
        "bio": u.get("bio", ""), "pronouns": u.get("pronouns", ""),
        "color": u.get("color", PALETTE[0]),
        "avatar": u.get("avatar", ""), "online": u["id"] in ONLINE,
        "status": u.get("status", "online"), "statusText": u.get("statusText", ""),
        "lastSeen": u.get("lastSeen", u.get("createdAt", 0)),
        "createdAt": u.get("createdAt", 0),
    }


# ----- private Pulse codes + contact requests -----
# Each account has a secret-ish connecting code (XXXX-XXXX-XXXX). Only
# someone who has your code can send you a contact request, and you
# approve each request before a DM can be opened — so accounts aren't
# a public directory anyone can browse/add. The plain code is stored
# on the user record (the DB never leaves the owner's server/repo)
# but is only ever returned to its owner via self_user(); lookups
# compare against the stored SHA-256 hash.
CONTACT_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # 32 chars, no 0/O/1/I/L
_CODE_ATTEMPTS = {}  # user_id -> [timestamps of failed code lookups]


def normalize_contact_code(raw):
    return re.sub(r"[^A-Z0-9]", "", str(raw or "").upper())


def _contact_code_hash(code):
    return hashlib.sha256(normalize_contact_code(code).encode("utf-8")).hexdigest()


def new_contact_code():
    raw = "".join(secrets.choice(CONTACT_CODE_ALPHABET) for _ in range(12))
    return "%s-%s-%s" % (raw[:4], raw[4:8], raw[8:])


def ensure_contact_code(u):
    """Generate a code for legacy accounts. Returns True if one was made."""
    if not u.get("contactCodeHash"):
        code = new_contact_code()
        u["contactCode"] = code
        u["contactCodeHash"] = _contact_code_hash(code)
        return True
    return False


def find_user_by_contact_code(raw):
    digest = _contact_code_hash(raw)
    if len(normalize_contact_code(raw)) < 8 or not digest:
        return None
    for u in DB["users"]:
        stored = u.get("contactCodeHash", "")
        if stored and hmac.compare_digest(stored, digest):
            return u
    return None


def self_user(u):
    """public_user plus the owner's own secret connecting code and
    their private nicknames for other people."""
    view = public_user(u)
    view["contactCode"] = u.get("contactCode", "")
    view["nicknames"] = dict((DB.get("nicknames", {}) or {}).get(u["id"], {}) or {})
    return view


# Owner-only timed "open adding" window: when active, the directory
# and contact gates open for everyone; it auto-expires at openAddUntil.
# The plaintext admin token is never stored in the repo — only its
# SHA-256 hash (compare with hmac.compare_digest in the endpoint).
_OPEN_ADD_ADMIN_HASH = "862a70e3026c8095eea3c58eb57eae2cb204dfebe3510fad4dd0f9bd942e6b19"


def open_add_active():
    try:
        return now_ms() < int(DB.get("openAddUntil", 0) or 0)
    except Exception:
        return False


def contact_ids_for(me_id):
    """Accepted contacts: approved requests plus pre-existing DM partners
    (grandfathered, so upgrading doesn't break existing chats)."""
    ids = set()
    for r in DB.get("contactRequests", []):
        if r.get("state") != "accepted":
            continue
        if r.get("fromId") == me_id:
            ids.add(r.get("toId"))
        elif r.get("toId") == me_id:
            ids.add(r.get("fromId"))
    for c in DB.get("conversations", []):
        if c.get("type") == "dm" and me_id in c.get("memberIds", []):
            for mid in c["memberIds"]:
                if mid != me_id:
                    ids.add(mid)
    ids.discard(None)
    return ids


def get_or_create_dm(a_id, b_id):
    for c in DB["conversations"]:
        if c.get("type") == "dm" and set(c.get("memberIds", [])) == {a_id, b_id}:
            return c
    c = {"id": uid("c"), "type": "dm", "memberIds": [a_id, b_id],
         "name": "", "createdBy": a_id, "createdAt": now_ms()}
    DB["conversations"].append(c)
    return c


def _request_view(r, me_id):
    other_id = r["toId"] if r["fromId"] == me_id else r["fromId"]
    other = find_user(user_id=other_id)
    return {
        "id": r["id"], "fromId": r["fromId"], "toId": r["toId"],
        "state": r.get("state", "pending"), "message": r.get("message", ""),
        "createdAt": r.get("createdAt", 0), "respondedAt": r.get("respondedAt", 0),
        "user": public_user(other) if other else None,
    }


def contacts_view(me):
    allowed = contact_ids_for(me["id"])
    contacts = [public_user(u) for u in DB["users"] if u["id"] in allowed]
    contacts.sort(key=lambda u: (not u["online"], u["name"].lower()))
    incoming, outgoing = [], []
    for r in DB.get("contactRequests", []):
        if r.get("state") != "pending":
            continue
        if r.get("toId") == me["id"]:
            incoming.append(_request_view(r, me["id"]))
        elif r.get("fromId") == me["id"]:
            outgoing.append(_request_view(r, me["id"]))
    incoming.sort(key=lambda r: -r["createdAt"])
    outgoing.sort(key=lambda r: -r["createdAt"])
    return {"contacts": contacts, "incoming": incoming, "outgoing": outgoing}


_AVATAR_IMAGE_PREFIXES = (
    "data:image/png;base64,", "data:image/jpeg;base64,",
    "data:image/webp;base64,", "data:image/gif;base64,",
)


def sanitize_avatar(value):
    """Accept a small profile-photo data URL or a short emoji/glyph.
    Returns None when the value is an invalid/oversized image."""
    v = str(value or "").strip()
    if v.startswith("data:image/"):
        if len(v) > 400000 or not v.lower().startswith(_AVATAR_IMAGE_PREFIXES):
            return None
        return v
    return v[:8]



def find_conv(conv_id):
    for c in DB["conversations"]:
        if c["id"] == conv_id:
            return c
    return None


def conv_messages(conv_id):
    msgs = [m for m in DB["messages"] if m["convId"] == conv_id]
    return sorted(msgs, key=lambda m: (m["ts"], m["id"]))


def message_view(m, me_id=None):
    saved = bool(me_id and m["id"] in DB.get("saved", {}).get(me_id, []))
    return {
        "id": m["id"], "convId": m["convId"], "senderId": m["senderId"],
        "text": "" if m.get("deleted") else m.get("text", ""),
        "ts": m["ts"], "editedAt": m.get("editedAt"), "deleted": bool(m.get("deleted")),
        "reactions": m.get("reactions", {}), "replyTo": m.get("replyTo"),
        "attachments": m.get("attachments", []),
        "poll": None if m.get("deleted") else m.get("poll"),
        "forwardOf": m.get("forwardOf"),
        "mentions": m.get("mentions", []),
        "saved": saved,
        "embeds": [] if m.get("deleted") else m.get("embeds", []),
    }


def get_pref(user_id, conv_id):
    return DB.get("prefs", {}).get(user_id, {}).get(conv_id, {})


def set_pref(user_id, conv_id, **kw):
    per_user = DB.setdefault("prefs", {}).setdefault(user_id, {})
    pref = per_user.setdefault(conv_id, {})
    pref.update(kw)
    return pref


def parse_mentions(text, conv):
    if not conv or not text:
        return []
    wanted = set(x.lower() for x in re.findall(r"@([A-Za-z0-9_.\-]{3,24})", text))
    if not wanted:
        return []
    out = []
    for mid in conv["memberIds"]:
        u = find_user(user_id=mid)
        if u and u["username"].lower() in wanted:
            out.append(mid)
    return out


def msg_preview_text(m):
    if m.get("deleted"):
        return "Message deleted"
    poll = m.get("poll")
    if poll:
        return "Poll: " + poll.get("question", "")
    if m.get("attachments") and not m.get("text"):
        return "Attachment"
    return m.get("text", "")


# --- link embeds (Discord-style unfurls) -----------------------------------
# When a message contains a URL, fetch its OpenGraph/title info in the
# background and attach an embed card. Private/loopback addresses are
# refused so a shared link can't make the server probe your own network.

def _public_http_url(url):
    try:
        from urllib.parse import urlparse
        parsed = urlparse(url)
        if parsed.scheme not in ("http", "https") or not parsed.hostname:
            return None
        host = parsed.hostname
        try:
            infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80),
                                       proto=socket.IPPROTO_TCP)
        except Exception:
            return None
        for info in infos:
            ip = ipaddress.ip_address(info[4][0])
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
                return None
        return parsed
    except Exception:
        return None


def _fetch_embed(url):
    parsed = _public_http_url(url)
    if not parsed:
        return None
    try:
        from urllib.parse import urljoin
        req = urllib.request.Request(url, headers={
            "User-Agent": "Mozilla/5.0 (compatible; PulseEmbed/1.0) AppleWebKit/537.36",
            "Accept": "text/html,*/*"})
        with urllib.request.urlopen(req, timeout=4) as resp:
            ctype = (resp.headers.get_content_type() or "")
            raw = resp.read(300000)
            final_url = resp.geturl()
        if "html" not in ctype:
            return None
        html = raw.decode("utf-8", "ignore")

        def meta(prop):
            m = re.search(r'<meta[^>]+property=["\']' + re.escape(prop) +
                          r'["\'][^>]+content=["\']([^"\']*)["\']', html, re.I)
            if not m:
                m = re.search(r'<meta[^>]+content=["\']([^"\']*)["\'][^>]+property=["\']' +
                              re.escape(prop) + r'["\']', html, re.I)
            return m.group(1).strip() if m else ""

        def tag_text(tag):
            m = re.search(r"<" + tag + r"[^>]*>(.*?)</" + tag + r">", html, re.I | re.S)
            return re.sub(r"\s+", " ", m.group(1)).strip() if m else ""

        import html as _html
        title = _html.unescape(meta("og:title") or tag_text("title"))[:160]
        description = _html.unescape(meta("og:description") or meta("description"))[:300]
        image = meta("og:image")
        if image:
            image = urljoin(final_url, _html.unescape(image))
            if not _public_http_url(image):
                image = ""
        if not title and not description and not image:
            return None
        from urllib.parse import urlparse as _up
        return {"url": url, "title": title, "description": description,
                "image": image[:600] if image else "",
                "site": (_up(url).hostname or "")[:80]}
    except Exception:
        return None


def _attach_embeds_background(msg_id):
    with LOCK:
        msg = next((m for m in DB["messages"] if m["id"] == msg_id), None)
        if not msg or msg.get("deleted"):
            return
        text = msg.get("text", "")
        conv = find_conv(msg["convId"])
        sender_id = msg["senderId"]
    urls = []
    for u in re.findall(r"https?://[^\s<>()\[\]\"']+", text):
        u = u.rstrip(".,;:!?")
        if u not in urls:
            urls.append(u)
    embeds = []
    for u in urls[:2]:
        emb = _fetch_embed(u)
        if emb:
            embeds.append(emb)
    if not embeds:
        return
    with LOCK:
        msg = next((m for m in DB["messages"] if m["id"] == msg_id), None)
        if not msg or msg.get("deleted"):
            return
        msg["embeds"] = embeds
        view = message_view(msg, sender_id)
        try:
            save_db()
        except Exception:
            pass
    if conv:
        broadcast_to_conv("message_updated", {"message": view, "convId": conv["id"]}, conv)


def conv_view(c, me):
    members = [find_user(user_id=mid) for mid in c["memberIds"]]
    members = [u for u in members if u]
    my_nicks = (DB.get("nicknames", {}) or {}).get(me["id"], {}) or {}
    member_views = []
    for u in members:
        v = public_user(u)
        nick = my_nicks.get(u["id"])
        if nick:
            v["nickname"] = nick
            v["name"] = nick
        member_views.append(v)
    msgs = conv_messages(c["id"])
    last = msgs[-1] if msgs else None
    read_ts = DB.get("reads", {}).get(me["id"], {}).get(c["id"], 0)
    member_reads = {}
    for mid in c["memberIds"]:
        member_reads[mid] = DB.get("reads", {}).get(mid, {}).get(c["id"], 0)
    unread = sum(1 for m in msgs if m["ts"] > read_ts and m["senderId"] != me["id"]
                 and not m.get("deleted")
                 and (m.get("text", "").strip() or m.get("attachments")))
    if c["type"] == "dm":
        other = next((u for u in members if u["id"] != me["id"]), me)
        name = my_nicks.get(other["id"]) or other["name"]
        avatar = other.get("avatar", "")
        other_id = other["id"]
    else:
        name, avatar, other_id = c.get("name") or "Group chat", "", None
    preview = ""
    if last:
        preview = msg_preview_text(last).replace("\n", " ")[:90]
        if c["type"] == "group" and preview and not last.get("deleted"):
            sender = find_user(user_id=last["senderId"])
            sender_name = (my_nicks.get(last["senderId"]) or (sender["name"] if sender else ""))
            who = "You" if last["senderId"] == me["id"] else (sender_name.split(" ")[0] if sender_name else "")
            if who:
                preview = who + ": " + preview
    pref = get_pref(me["id"], c["id"])
    is_group = c["type"] == "group"
    return {
        "id": c["id"], "type": c["type"], "name": name, "avatar": avatar,
        "otherId": other_id, "memberIds": list(c["memberIds"]),
        "members": member_views,
        "nicknames": {mid: my_nicks[mid] for mid in c["memberIds"] if mid in my_nicks},
        "createdBy": c.get("createdBy"), "createdAt": c.get("createdAt", 0),
        "unreadCount": unread, "myLastRead": read_ts, "memberReads": member_reads,
        "lastMessage": message_view(last, me["id"]) if last else None,
        "lastActivity": last["ts"] if last else c.get("createdAt", 0),
        "preview": preview,
        "pinned": bool(pref.get("pinned")), "archived": bool(pref.get("archived")),
        "muted": bool(pref.get("muted")),
        "photo": c.get("photo", "") if is_group else "",
        "joinCode": c.get("joinCode", "") if is_group else "",
        "pinnedMessageId": c.get("pinnedMessageId"),
    }


def broadcast(event_type, data, recipient_ids=None):
    event = {"type": event_type, "data": data, "ts": now_ms()}
    with LOCK:
        if recipient_ids is None:
            targets = list(SUBSCRIBERS.keys())
        else:
            targets = list(recipient_ids)
        queues = []
        for uid_ in targets:
            queues.extend(list(SUBSCRIBERS.get(uid_, set())))
    for q in queues:
        try:
            q.put_nowait(event)
        except queue.Full:
            pass


def broadcast_to_conv(event_type, data, conv):
    broadcast(event_type, data, conv["memberIds"])


def notify_push_for_message(conv, msg, sender):
    """Send real Web Push notifications to members who are not connected
    right now (connected clients already get the SSE event + in-app toast).
    Muted conversations are skipped unless the user was @mentioned."""
    sender_name = sender["name"] if sender else "Someone"
    if conv["type"] == "group":
        title = conv.get("name") or "Group chat"
        body = sender_name.split(" ")[0] + ": " + msg_preview_text(msg)
    else:
        title = sender_name
        body = msg_preview_text(msg)
    payload = {"title": title, "body": body[:160], "tag": "pulse-" + conv["id"],
               "url": "/app?conv=" + conv["id"], "type": "message", "convId": conv["id"]}
    mentions = msg.get("mentions", [])
    for mid in conv["memberIds"]:
        if mid == sender["id"]:
            continue
        if mid in ONLINE:
            continue
        if get_pref(mid, conv["id"]).get("muted") and mid not in mentions:
            continue
        if DB.get("pushSubs", {}).get(mid):
            push_to_user(mid, payload)


def make_session(user_id):
    token = secrets.token_urlsafe(32)
    DB["sessions"][token_hash(token)] = {"userId": user_id, "createdAt": now_ms(),
                                         "expires": now_ms() + 90 * 24 * 3600 * 1000}
    return token


def clean_sessions():
    t = now_ms()
    DB["sessions"] = {k: v for k, v in DB["sessions"].items() if v.get("expires", 0) > t}


def get_current(handler, query=None):
    token = None
    auth = handler.headers.get("Authorization", "")
    if auth.lower().startswith("bearer "):
        token = auth[7:].strip()
    if not token and query and "token" in query:
        token = query["token"][0]
    if not token:
        cookie = handler.headers.get("Cookie", "")
        m = re.search(r"(?:^|;\s*)pulse_token=([^;]+)", cookie)
        if m:
            token = unquote(m.group(1))
    if not token:
        return None
    with LOCK:
        sess = DB["sessions"].get(token_hash(token))
        if not sess or sess.get("expires", 0) < now_ms():
            return None
        return find_user(user_id=sess["userId"])


def valid_attachments(raw):
    out = []
    if not isinstance(raw, list):
        return out
    for a in raw[:5]:
        if not isinstance(a, dict):
            continue
        data_url = str(a.get("dataUrl", ""))[:2600000]
        if not data_url.startswith("data:"):
            continue
        out.append({"name": str(a.get("name", "file"))[:120],
                    "type": str(a.get("type", "application/octet-stream"))[:80],
                    "size": int(a.get("size", 0) or 0), "dataUrl": data_url})
    return out


MIME = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
        ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml",
        ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
        ".ico": "image/x-icon", ".json": "application/json",
        ".webmanifest": "application/manifest+json", ".txt": "text/plain; charset=utf-8"}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "Pulse/1.0"

    def log_message(self, fmt, *args):
        pass

    # ---------- helpers ----------
    def send_json(self, code, obj, extra_headers=None):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        for key, value in (extra_headers or []):
            self.send_header(key, value)
        self.send_cors()
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def send_cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")

    def _preread_body(self):
        """Consume the request body up-front so keep-alive connections stay
        in sync even for endpoints that don't need a body (typing/read)."""
        if getattr(self, "_body_preread_done", False):
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        self._body_too_large = length > MAX_BODY
        self._body_raw = self.rfile.read(length) if 0 < length <= MAX_BODY else b""
        self._body_preread_done = True

    def read_body(self):
        self._preread_body()
        if getattr(self, "_body_too_large", False):
            return None, (413, {"error": "Request too large (max 8 MB)."})
        raw = self._body_raw
        if not raw:
            return {}, None
        try:
            return json.loads(raw.decode("utf-8")), None
        except Exception:
            return None, (400, {"error": "Invalid JSON."})

    def set_cookie(self, token):
        return ("Set-Cookie", "pulse_token=%s; Path=/; Max-Age=%d; HttpOnly; SameSite=Lax"
                % (token, 90 * 24 * 3600))

    def clear_cookie(self):
        return ("Set-Cookie", "pulse_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax")

    def require_auth(self, query=None):
        me = get_current(self, query)
        if not me:
            self.send_json(401, {"error": "Please log in again."})
        return me

    # ---------- entry points ----------
    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Content-Length", "0")
        self.send_cors()
        self.end_headers()

    def do_GET(self):
        self.dispatch("GET")

    def do_HEAD(self):
        self.dispatch("HEAD")

    def do_POST(self):
        self.dispatch("POST")

    def do_PATCH(self):
        self.dispatch("PATCH")

    def do_PUT(self):
        self.dispatch("PUT")

    def do_DELETE(self):
        self.dispatch("DELETE")

    def dispatch(self, method):
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)
        # Handler instances are reused across keep-alive requests on one
        # connection, so reset per-request body state on every dispatch.
        self._body_preread_done = False
        self._body_raw = b""
        self._body_too_large = False
        if method in ("POST", "PATCH", "PUT", "DELETE") and path != "/api/events":
            self._preread_body()
        try:
            handled = self.handle_api(method, path, query)
            if not handled:
                if method in ("GET", "HEAD"):
                    self.serve_static(path)
                else:
                    self.send_json(404, {"error": "Not found."})
        except BrokenPipeError:
            pass
        except Exception as exc:  # keep the server alive on any API bug
            try:
                self.send_json(500, {"error": "Server error: %s" % exc})
            except Exception:
                pass

    # ---------- real-time (SSE) ----------
    def handle_sse(self, query):
        me = get_current(self, query)
        if not me:
            self.send_json(401, {"error": "Please log in again."})
            return True
        q = queue.Queue(maxsize=200)
        with LOCK:
            SUBSCRIBERS.setdefault(me["id"], set()).add(q)
            ONLINE.add(me["id"])
            me["lastSeen"] = now_ms()
            online_ids = list(ONLINE)
        broadcast("presence", {"userId": me["id"], "online": True})
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "keep-alive")
        self.send_cors()
        self.end_headers()
        try:
            welcome = {"type": "connected", "data": {"me": public_user(me), "onlineIds": online_ids}, "ts": now_ms()}
            self.wfile.write(("data: %s\n\n" % json.dumps(welcome)).encode("utf-8"))
            self.wfile.flush()
            while True:
                try:
                    event = q.get(timeout=25)
                    self.wfile.write(("data: %s\n\n" % json.dumps(event, ensure_ascii=False)).encode("utf-8"))
                except queue.Empty:
                    self.wfile.write(b": ping\n\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            with LOCK:
                subs = SUBSCRIBERS.get(me["id"], set())
                subs.discard(q)
                if not subs:
                    SUBSCRIBERS.pop(me["id"], None)
                    ONLINE.discard(me["id"])
                    me["lastSeen"] = now_ms()
                    save_db()
            broadcast("presence", {"userId": me["id"], "online": False, "lastSeen": now_ms()})
        return True

    # ---------- API ----------
    def handle_api(self, method, path, query):
        if path == "/api/health":
            if method == "GET":
                self.send_json(200, {"ok": True, "app": "pulse", "ts": now_ms()})
            return True
        if path == "/api/events":
            if method == "GET":
                return self.handle_sse(query)
            return True
        if not path.startswith("/api/"):
            return False
        with LOCK:
            return self.api_locked(method, path, query)

    def api_locked(self, method, path, query):
        # ----- auth -----
        if path == "/api/auth/register" and method == "POST":
            body, err = self.read_body()
            if err: self.send_json(err[0], err[1]); return True
            username = str(body.get("username", "")).strip()
            name = str(body.get("name", "")).strip()[:60]
            password = str(body.get("password", ""))
            if not re.fullmatch(r"[A-Za-z0-9_.-]{3,24}", username):
                self.send_json(400, {"error": "Username must be 3–24 letters, numbers, dots or underscores."}); return True
            if not name:
                self.send_json(400, {"error": "Please enter your display name."}); return True
            if len(password) < 6:
                self.send_json(400, {"error": "Password must be at least 6 characters."}); return True
            if find_user(username=username):
                self.send_json(409, {"error": "That username is taken. Try another one."}); return True
            salt, digest = hash_password(password)
            avatar = sanitize_avatar(body.get("avatar", ""))
            user = {"id": uid("u"), "username": username, "name": name,
                    "bio": str(body.get("bio", ""))[:160],
                    "pronouns": str(body.get("pronouns", ""))[:24],
                    "avatar": avatar or "",
                    "color": PALETTE[len(DB["users"]) % len(PALETTE)],
                    "salt": salt, "pass": digest, "createdAt": now_ms(), "lastSeen": now_ms()}
            ensure_contact_code(user)
            DB["users"].append(user)
            token = make_session(user["id"])
            save_db()
            self.send_json(201, {"token": token, "user": self_user(user)}, [self.set_cookie(token)])
            return True

        if path == "/api/auth/login" and method == "POST":
            body, err = self.read_body()
            if err: self.send_json(err[0], err[1]); return True
            user = find_user(username=str(body.get("username", "")).strip())
            password = str(body.get("password", ""))
            if not user or not check_password(password, user):
                self.send_json(401, {"error": "Wrong username or password."}); return True
            user["lastSeen"] = now_ms()
            ensure_contact_code(user)
            token = make_session(user["id"])
            clean_sessions()
            save_db()
            self.send_json(200, {"token": token, "user": self_user(user)}, [self.set_cookie(token)])
            return True

        if path == "/api/auth/logout" and method == "POST":
            me = self.require_auth(query)
            if not me: return True
            auth = self.headers.get("Authorization", "")
            if auth.lower().startswith("bearer "):
                DB["sessions"].pop(token_hash(auth[7:].strip()), None)
            save_db()
            self.send_json(200, {"ok": True}, [self.clear_cookie()])
            return True

        # ----- desktop-shell endpoint (desktop builds only) -----
        # No session auth: this server is bound to 127.0.0.1 inside the
        # desktop app, and the endpoint only exists when PULSE_DESKTOP=1.
        if path == "/api/desktop/apply-update":
            if os.environ.get("PULSE_DESKTOP") != "1" or not DESKTOP_APPLY_UPDATE:
                self.send_json(404, {"error": "Not found."}); return True
            if method != "POST":
                self.send_json(405, {"error": "Method not allowed."}); return True
            try:
                result = DESKTOP_APPLY_UPDATE()
            except Exception as exc:
                self.send_json(200, {"result": "failed: %s" % exc}); return True
            self.send_json(200, {"result": result}); return True

        # ----- owner admin: timed open-adding window -----
        if path == "/api/admin/open-add":
            provided = self.headers.get("X-Pulse-Admin", "")
            digest = hashlib.sha256(str(provided).encode("utf-8")).hexdigest() if provided else ""
            if not provided or not hmac.compare_digest(digest, _OPEN_ADD_ADMIN_HASH):
                self.send_json(401, {"error": "Admin token required."}); return True
            if method == "GET":
                self.send_json(200, {"active": open_add_active(),
                                     "openAddUntil": int(DB.get("openAddUntil", 0) or 0),
                                     "now": now_ms()}); return True
            if method == "POST":
                body, err = self.read_body()
                if err: self.send_json(err[0], err[1]); return True
                try:
                    minutes = int(body.get("minutes", 5))
                except Exception:
                    minutes = 5
                minutes = max(1, min(60, minutes))
                DB["openAddUntil"] = now_ms() + minutes * 60000
                save_db()
                self.send_json(200, {"active": True, "minutes": minutes,
                                     "openAddUntil": DB["openAddUntil"], "now": now_ms()}); return True
            self.send_json(405, {"error": "Method not allowed."}); return True

        # ----- everything below needs a logged-in user -----
        me = self.require_auth(query)
        if not me:
            return True

        if path == "/api/me" and method == "GET":
            if ensure_contact_code(me):
                save_db()
            self.send_json(200, {"user": self_user(me)})
            return True

        if path == "/api/me" and method in ("PATCH", "PUT"):
            body, err = self.read_body()
            if err: self.send_json(err[0], err[1]); return True
            ensure_contact_code(me)
            if "newPassword" in body and str(body.get("newPassword")):
                if not check_password(str(body.get("currentPassword", "")), me):
                    self.send_json(400, {"error": "Current password is wrong."}); return True
                if len(str(body["newPassword"])) < 6:
                    self.send_json(400, {"error": "New password must be at least 6 characters."}); return True
                me["salt"], me["pass"] = hash_password(str(body["newPassword"]))
            if "name" in body and str(body["name"]).strip():
                me["name"] = str(body["name"]).strip()[:60]
            if "bio" in body:
                me["bio"] = str(body["bio"])[:160]
            if "pronouns" in body:
                me["pronouns"] = str(body["pronouns"])[:24]
            if "avatar" in body:
                avatar = sanitize_avatar(body["avatar"])
                if avatar is None:
                    self.send_json(400, {"error": "That profile picture is too large or in an unsupported format. Try a smaller JPG/PNG."}); return True
                me["avatar"] = avatar
            if "color" in body and re.fullmatch(r"#[0-9a-fA-F]{6}", str(body["color"]).strip()):
                me["color"] = str(body["color"]).strip()
            if "status" in body:
                st = str(body["status"])
                if st in ("online", "idle", "dnd", "invisible"):
                    me["status"] = st
            if "statusText" in body:
                me["statusText"] = str(body["statusText"])[:80]
            me["lastSeen"] = now_ms()
            save_db()
            broadcast("profile", {"user": public_user(me)})
            broadcast("presence", {"userId": me["id"], "online": me["id"] in ONLINE,
                                   "status": me.get("status", "online"),
                                   "statusText": me.get("statusText", ""),
                                   "lastSeen": me.get("lastSeen", 0)})
            self.send_json(200, {"user": self_user(me)})
            return True

        if path == "/api/users" and method == "GET":
            # Contacts only — Pulse has no public directory. You only
            # see people who accepted your code request (or pre-existing
            # DM partners), so strangers can't browse or add you.
            # Exception: the owner's timed open-adding window (auto-expires).
            q = (query.get("q", [""])[0] or "").lower()
            if open_add_active():
                allowed = {u["id"] for u in DB["users"]}
            else:
                allowed = contact_ids_for(me["id"])
            users = []
            for u in DB["users"]:
                if u["id"] == me["id"] or u["id"] not in allowed:
                    continue
                if q and q not in u["username"].lower() and q not in u["name"].lower():
                    continue
                users.append(public_user(u))
            users.sort(key=lambda u: (not u["online"], u["name"].lower()))
            self.send_json(200, {"users": users})
            return True

        # ----- Pulse-code contact requests -----
        if path == "/api/me/contact-code/reset" and method == "POST":
            code = new_contact_code()
            me["contactCode"] = code
            me["contactCodeHash"] = _contact_code_hash(code)
            save_db()
            self.send_json(200, {"contactCode": code, "user": self_user(me)})
            return True

        if path == "/api/contacts" and method == "GET":
            self.send_json(200, contacts_view(me))
            return True

        if path == "/api/contacts/by-code" and method == "POST":
            body, err = self.read_body()
            if err: self.send_json(err[0], err[1]); return True
            now = now_ms()
            attempts = [t for t in _CODE_ATTEMPTS.get(me["id"], []) if now - t < 60000]
            _CODE_ATTEMPTS[me["id"]] = attempts
            if len(attempts) >= 10:
                self.send_json(429, {"error": "Too many code attempts — wait a minute and try again."}); return True
            target = find_user_by_contact_code(body.get("code", ""))
            if not target or target["id"] == me["id"]:
                attempts.append(now)
                self.send_json(404, {"error": "No account matches that code. Check it with your friend and try again."}); return True
            reqs = DB.setdefault("contactRequests", [])
            pair = [r for r in reqs if {r.get("fromId"), r.get("toId")} == {me["id"], target["id"]}]
            if target["id"] in contact_ids_for(me["id"]):
                conv = get_or_create_dm(me["id"], target["id"])
                save_db()
                self.send_json(200, {"status": "accepted", "user": public_user(target),
                                     "conversation": conv_view(conv, me)})
                return True
            for r in pair:
                if r.get("state") == "pending" and r.get("fromId") == me["id"]:
                    self.send_json(200, {"status": "pending", "user": public_user(target),
                                         "request": _request_view(r, me["id"])})
                    return True
            for r in pair:
                if r.get("state") == "pending" and r.get("toId") == me["id"]:
                    r["state"] = "accepted"
                    r["respondedAt"] = now
                    conv = get_or_create_dm(me["id"], target["id"])
                    save_db()
                    broadcast("contact_accepted", {"requestId": r["id"], "fromId": me["id"],
                                                   "toId": target["id"], "conversationId": conv["id"]},
                              [me["id"], target["id"]])
                    self.send_json(200, {"status": "accepted", "user": public_user(target),
                                         "conversation": conv_view(conv, me)})
                    return True
            for r in pair:
                if r.get("state") == "declined" and r.get("fromId") == me["id"] \
                        and now - r.get("respondedAt", 0) < 30 * 24 * 3600 * 1000:
                    self.send_json(403, {"error": "They declined your request. If that was a mistake, ask them for a fresh code."}); return True
            fresh = next((r for r in pair if r.get("state") == "declined" and r.get("fromId") == me["id"]), None)
            if fresh:
                req = fresh
                req.update({"state": "pending", "message": str(body.get("message", ""))[:140],
                            "createdAt": now, "respondedAt": 0})
            else:
                req = {"id": uid("cr"), "fromId": me["id"], "toId": target["id"],
                       "state": "pending", "message": str(body.get("message", ""))[:140],
                       "createdAt": now, "respondedAt": 0}
                reqs.append(req)
            save_db()
            broadcast("contact_request", {"requestId": req["id"], "fromId": me["id"],
                                          "toId": target["id"]}, [target["id"]])
            self.send_json(201, {"status": "pending", "user": public_user(target),
                                 "request": _request_view(req, me["id"])})
            return True

        _m_contact = re.match(r"^/api/contacts/([^/]+)/(accept|decline)$", path)
        if _m_contact and method == "POST":
            req = next((r for r in DB.get("contactRequests", []) if r["id"] == _m_contact.group(1)), None)
            if not req or req.get("toId") != me["id"] or req.get("state") != "pending":
                self.send_json(404, {"error": "That request no longer exists."}); return True
            other = find_user(user_id=req["fromId"])
            if _m_contact.group(2) == "accept":
                req["state"] = "accepted"
                req["respondedAt"] = now_ms()
                conv = get_or_create_dm(req["fromId"], req["toId"])
                save_db()
                broadcast("contact_accepted", {"requestId": req["id"], "fromId": req["fromId"],
                                               "toId": req["toId"], "conversationId": conv["id"]},
                          [req["fromId"], req["toId"]])
                self.send_json(200, {"status": "accepted",
                                     "user": public_user(other) if other else None,
                                     "conversation": conv_view(conv, me)})
            else:
                req["state"] = "declined"
                req["respondedAt"] = now_ms()
                save_db()
                broadcast("contact_declined", {"requestId": req["id"], "fromId": req["fromId"],
                                               "toId": req["toId"]}, [req["fromId"]])
                self.send_json(200, {"status": "declined"})
            return True

        # ----- private nicknames (custom names for people, only I see them) -----
        if path == "/api/nicknames" and method == "POST":
            body, err = self.read_body()
            if err: self.send_json(err[0], err[1]); return True
            target = find_user(user_id=body.get("userId"))
            if not target or target["id"] == me["id"]:
                self.send_json(400, {"error": "Pick a person to name."}); return True
            nick = str(body.get("name", "")).strip()[:40]
            mine = DB.setdefault("nicknames", {}).setdefault(me["id"], {})
            if nick:
                mine[target["id"]] = nick
            else:
                mine.pop(target["id"], None)
            save_db()
            broadcast("nicknames", {"userId": target["id"], "name": nick,
                                    "nicknames": dict(mine)}, [me["id"]])
            self.send_json(200, {"nicknames": dict(mine), "userId": target["id"], "name": nick})
            return True

        # ----- custom emoji -----
        if path == "/api/emoji":
            if method == "GET":
                self.send_json(200, {"emojis": DB.get("emojis", [])})
                return True
            if method == "POST":
                body, err = self.read_body()
                if err: self.send_json(err[0], err[1]); return True
                name = str(body.get("name", "")).strip().lower()
                data_url = str(body.get("dataUrl", ""))
                if not re.fullmatch(r"[a-z0-9_]{2,24}", name):
                    self.send_json(400, {"error": "Emoji name must be 2–24 letters, numbers or underscores."}); return True
                if not data_url.startswith("data:image/") or len(data_url) > 700000:
                    self.send_json(400, {"error": "Emoji image must be an image under ~500 KB."}); return True
                emojis = DB.setdefault("emojis", [])
                if any(e.get("name") == name for e in emojis):
                    self.send_json(409, {"error": "That emoji name is already taken."}); return True
                if len(emojis) >= 128:
                    self.send_json(400, {"error": "This server already has 128 custom emoji (the max)."}); return True
                entry = {"id": uid("e"), "name": name, "dataUrl": data_url,
                         "uploadedBy": me["id"], "createdAt": now_ms()}
                emojis.append(entry)
                save_db()
                broadcast("emoji", {"emoji": entry})
                self.send_json(201, {"emoji": entry})
                return True
            self.send_json(405, {"error": "Method not allowed."})
            return True

        m_emoji = re.match(r"^/api/emoji/([^/]+)$", path)
        if m_emoji:
            if method != "DELETE":
                self.send_json(405, {"error": "Method not allowed."}); return True
            emojis = DB.get("emojis", [])
            target = next((e for e in emojis if e["id"] == m_emoji.group(1)), None)
            if not target:
                self.send_json(404, {"error": "Emoji not found."}); return True
            if target.get("uploadedBy") != me["id"]:
                self.send_json(403, {"error": "Only the person who added this emoji can remove it."}); return True
            DB["emojis"] = [e for e in emojis if e["id"] != target["id"]]
            save_db()
            broadcast("emoji_removed", {"emojiId": target["id"], "name": target.get("name")})
            self.send_json(200, {"ok": True})
            return True

        # ----- saved messages -----
        if path == "/api/saved" and method == "GET":
            ids = DB.get("saved", {}).get(me["id"], [])
            items = []
            for m in DB["messages"]:
                if m["id"] in ids:
                    c = find_conv(m["convId"])
                    if c and me["id"] in c["memberIds"]:
                        items.append({"message": message_view(m, me["id"]),
                                      "conversation": conv_view(c, me)})
            items.sort(key=lambda x: x["message"]["ts"] if not x["message"].get("deleted") else 0, reverse=True)
            self.send_json(200, {"items": items})
            return True

        # ----- join a group by code (shareable join link) -----
        if path == "/api/join" and method == "POST":
            body, err = self.read_body()
            if err: self.send_json(err[0], err[1]); return True
            code = str(body.get("code", "")).strip()
            target = None
            for c in DB["conversations"]:
                if c["type"] == "group" and c.get("joinCode") and c["joinCode"] == code:
                    target = c
                    break
            if not target:
                self.send_json(404, {"error": "That join link is invalid or expired."}); return True
            if me["id"] not in target["memberIds"]:
                target["memberIds"].append(me["id"])
                save_db()
                broadcast_to_conv("conversation", {"conversationId": target["id"]}, target)
            self.send_json(200, {"conversation": conv_view(target, me)})
            return True

        # ----- Web Push subscriptions -----
        if path == "/api/push/vapid-public-key" and method == "GET":
            self.send_json(200, {"publicKey": ensure_vapid().get("public")})
            return True

        if path == "/api/push/subscribe":
            if method == "POST":
                body, err = self.read_body()
                if err: self.send_json(err[0], err[1]); return True
                endpoint = str(body.get("endpoint", ""))
                keys = body.get("keys") or {}
                p256dh = str(keys.get("p256dh", ""))
                auth = str(keys.get("auth", ""))
                if not endpoint.startswith("https://") or not p256dh or not auth:
                    self.send_json(400, {"error": "Invalid push subscription."}); return True
                subs = DB.setdefault("pushSubs", {}).setdefault(me["id"], [])
                subs[:] = [s for s in subs if s.get("endpoint") != endpoint]
                subs.append({"endpoint": endpoint, "p256dh": p256dh, "auth": auth, "createdAt": now_ms()})
                save_db()
                self.send_json(200, {"ok": True})
                return True
            if method == "DELETE":
                body, err = self.read_body()
                if err: self.send_json(err[0], err[1]); return True
                endpoint = str(body.get("endpoint", ""))
                subs = DB.get("pushSubs", {}).get(me["id"], [])
                DB["pushSubs"][me["id"]] = [s for s in subs if s.get("endpoint") != endpoint]
                save_db()
                self.send_json(200, {"ok": True})
                return True
            self.send_json(405, {"error": "Method not allowed."})
            return True

        # ----- voice/video calls (signalling only; media is peer-to-peer) -----
        if path.startswith("/api/calls"):
            return self.api_calls(method, path, me)

        return self.api_conversations(method, path, query, me)

    def api_calls(self, method, path, me):
        def call_view(call):
            return {"id": call["id"], "kind": call["kind"], "callerId": call["callerId"],
                    "calleeId": call["calleeId"], "convId": call["convId"], "state": call["state"]}

        def other_party(call):
            return call["calleeId"] if me["id"] == call["callerId"] else call["callerId"]

        # stale ringing calls expire after 2 minutes
        stale = [cid for cid, c in list(CALLS.items())
                 if c["state"] == "ringing" and now_ms() - c["createdAt"] > 120000]
        for cid in stale:
            stale_call = CALLS.pop(cid)
            broadcast("call", {"action": "ended", "callId": cid, "endedBy": None,
                               "reason": "timeout", "convId": stale_call["convId"]},
                      [stale_call["callerId"], stale_call["calleeId"]])

        m = re.match(r"^/api/calls(?:/([^/]+))?(?:/([^/]+))?$", path)
        if not m:
            self.send_json(404, {"error": "Not found."}); return True
        call_id, action = m.group(1), m.group(2)

        if not call_id:
            if method != "POST":
                self.send_json(405, {"error": "Method not allowed."}); return True
            body, err = self.read_body()
            if err: self.send_json(err[0], err[1]); return True
            callee = find_user(user_id=body.get("calleeId")) if body.get("calleeId") else None
            if not callee or callee["id"] == me["id"]:
                self.send_json(400, {"error": "Pick a person to call."}); return True
            kind = "video" if body.get("kind") == "video" else "audio"
            conv = find_conv(body.get("convId", "")) if body.get("convId") else None
            if not conv or me["id"] not in conv["memberIds"] or callee["id"] not in conv["memberIds"]:
                conv = None
                for c in DB["conversations"]:
                    if c["type"] == "dm" and set(c["memberIds"]) == {me["id"], callee["id"]}:
                        conv = c
                        break
            if not conv:
                self.send_json(400, {"error": "You don't share a chat with this person."}); return True
            for c in CALLS.values():
                if me["id"] in (c["callerId"], c["calleeId"]) or callee["id"] in (c["callerId"], c["calleeId"]):
                    self.send_json(409, {"error": "Someone is already in a call."}); return True
            call = {"id": uid("call"), "kind": kind, "callerId": me["id"],
                    "calleeId": callee["id"], "convId": conv["id"], "state": "ringing",
                    "createdAt": now_ms()}
            CALLS[call["id"]] = call
            broadcast("call", {"action": "incoming", "call": call_view(call),
                               "from": public_user(me)}, [callee["id"]])
            broadcast("call", {"action": "ringing", "call": call_view(call)}, [me["id"]])
            if DB.get("pushSubs", {}).get(callee["id"]) and callee["id"] not in ONLINE:
                push_to_user(callee["id"], {"title": "Incoming call",
                                             "body": me["name"] + " is calling…",
                                             "tag": "pulse-call-" + call["id"],
                                             "url": "/app?conv=" + conv["id"], "type": "call"})
            self.send_json(201, {"call": call_view(call)})
            return True

        call = CALLS.get(call_id)
        if not call or me["id"] not in (call["callerId"], call["calleeId"]):
            self.send_json(404, {"error": "Call not found."}); return True

        if action == "signal" and method == "POST":
            body, err = self.read_body()
            if err: self.send_json(err[0], err[1]); return True
            signal = body.get("signal")
            if signal is None:
                self.send_json(400, {"error": "Missing signal."}); return True
            broadcast("call_signal", {"callId": call["id"], "from": me["id"], "signal": signal},
                      [other_party(call)])
            self.send_json(200, {"ok": True})
            return True

        if action == "accept" and method == "POST":
            if me["id"] != call["calleeId"] or call["state"] != "ringing":
                self.send_json(400, {"error": "This call can't be accepted."}); return True
            call["state"] = "active"
            broadcast("call", {"action": "accepted", "call": call_view(call)}, [call["callerId"]])
            self.send_json(200, {"call": call_view(call)})
            return True

        if action == "decline" and method == "POST":
            if me["id"] != call["calleeId"]:
                self.send_json(400, {"error": "Only the person being called can decline."}); return True
            popped = CALLS.pop(call["id"], None)
            if popped:
                broadcast("call", {"action": "declined", "callId": call["id"], "convId": call["convId"]},
                          [call["callerId"]])
            self.send_json(200, {"ok": True})
            return True

        if action in ("end", "cancel") and method == "POST":
            popped = CALLS.pop(call["id"], None)
            if popped:
                broadcast("call", {"action": "ended", "callId": call["id"], "endedBy": me["id"],
                                   "convId": call["convId"]},
                          [call["callerId"], call["calleeId"]])
            self.send_json(200, {"ok": True})
            return True

        self.send_json(404, {"error": "Not found."})
        return True

    def api_conversations(self, method, path, query, me):
        m_conv = re.match(r"^/api/conversations(?:/([^/]+))?(?:/([^/]+))?$", path)
        m_msg = re.match(r"^/api/messages/([^/]+)(?:/([^/]+))?$", path)

        # ----- message-level actions -----
        if m_msg:
            msg_id, action = m_msg.group(1), m_msg.group(2)
            msg = next((m for m in DB["messages"] if m["id"] == msg_id), None)
            if not msg:
                self.send_json(404, {"error": "Message not found."}); return True
            conv = find_conv(msg["convId"])
            if not conv or me["id"] not in conv["memberIds"]:
                self.send_json(403, {"error": "You are not in this conversation."}); return True
            if action == "reaction" and method == "POST":
                body, err = self.read_body()
                if err: self.send_json(err[0], err[1]); return True
                emoji = str(body.get("emoji", "")).strip()[:32]
                if not emoji:
                    self.send_json(400, {"error": "Pick an emoji first."}); return True
                reactions = msg.setdefault("reactions", {})
                users = reactions.get(emoji, [])
                if me["id"] in users:
                    users.remove(me["id"])
                else:
                    users.append(me["id"])
                if users:
                    reactions[emoji] = users
                else:
                    reactions.pop(emoji, None)
                save_db()
                view = message_view(msg, me["id"])
                broadcast_to_conv("message_updated", {"message": view, "convId": conv["id"]}, conv)
                self.send_json(200, {"message": view})
                return True
            if action == "vote" and method == "POST":
                poll = msg.get("poll")
                if not poll or msg.get("deleted"):
                    self.send_json(400, {"error": "This message isn't a poll."}); return True
                body, err = self.read_body()
                if err: self.send_json(err[0], err[1]); return True
                try:
                    idx = int(body.get("optionIndex"))
                except Exception:
                    self.send_json(400, {"error": "Pick an option."}); return True
                opts = poll.get("options", [])
                if idx < 0 or idx >= len(opts):
                    self.send_json(400, {"error": "Pick an option."}); return True
                for o in opts:
                    if me["id"] in o.get("votes", []):
                        o["votes"].remove(me["id"])
                opts[idx].setdefault("votes", [])
                if me["id"] not in opts[idx]["votes"]:
                    opts[idx]["votes"].append(me["id"])
                save_db()
                view = message_view(msg, me["id"])
                broadcast_to_conv("message_updated", {"message": view, "convId": conv["id"]}, conv)
                self.send_json(200, {"message": view})
                return True
            if action == "save" and method == "POST":
                per_user = DB.setdefault("saved", {}).setdefault(me["id"], [])
                if msg["id"] in per_user:
                    per_user.remove(msg["id"])
                    saved_now = False
                else:
                    per_user.append(msg["id"])
                    saved_now = True
                save_db()
                self.send_json(200, {"saved": saved_now, "message": message_view(msg, me["id"])})
                return True
            if action == "forward" and method == "POST":
                if msg.get("deleted"):
                    self.send_json(400, {"error": "Can't forward a deleted message."}); return True
                body, err = self.read_body()
                if err: self.send_json(err[0], err[1]); return True
                target = find_conv(body.get("convId", ""))
                if not target or me["id"] not in target["memberIds"]:
                    self.send_json(400, {"error": "Pick a chat you belong to."}); return True
                poll_copy = None
                if msg.get("poll"):
                    poll_copy = {"question": msg["poll"].get("question", ""),
                                 "options": [{"text": o.get("text", ""), "votes": []}
                                             for o in msg["poll"].get("options", [])]}
                new_msg = {"id": uid("m"), "convId": target["id"], "senderId": me["id"],
                           "text": msg.get("text", ""), "ts": now_ms(), "editedAt": None,
                           "deleted": False, "reactions": {}, "replyTo": None,
                           "attachments": list(msg.get("attachments", [])),
                           "poll": poll_copy,
                           "forwardOf": {"id": msg["id"], "senderId": msg["senderId"]},
                           "mentions": parse_mentions(msg.get("text", ""), target) if msg.get("text") else []}
                DB["messages"].append(new_msg)
                DB.setdefault("reads", {}).setdefault(me["id"], {})[target["id"]] = new_msg["ts"]
                save_db()
                view = message_view(new_msg, me["id"])
                broadcast_to_conv("message", {"message": view, "conversation": conv_view(target, me)}, target)
                notify_push_for_message(target, new_msg, me)
                threading.Thread(target=_attach_embeds_background, args=(new_msg["id"],), daemon=True).start()
                self.send_json(201, {"message": view})
                return True
            if method in ("PATCH", "PUT"):
                if msg["senderId"] != me["id"] or msg.get("deleted"):
                    self.send_json(403, {"error": "You can only edit your own messages."}); return True
                if msg.get("poll"):
                    self.send_json(400, {"error": "Polls can't be edited."}); return True
                body, err = self.read_body()
                if err: self.send_json(err[0], err[1]); return True
                text = str(body.get("text", "")).strip()[:4000]
                if not text:
                    self.send_json(400, {"error": "Message can't be empty."}); return True
                msg["text"] = text
                msg["editedAt"] = now_ms()
                msg["mentions"] = parse_mentions(text, conv)
                save_db()
                view = message_view(msg)
                broadcast_to_conv("message_updated", {"message": view, "convId": conv["id"]}, conv)
                self.send_json(200, {"message": view})
                return True
            if method == "DELETE":
                if msg["senderId"] != me["id"] and conv.get("createdBy") != me["id"]:
                    self.send_json(403, {"error": "You can only delete your own messages."}); return True
                msg["deleted"] = True
                msg["text"] = ""
                msg["attachments"] = []
                msg["reactions"] = {}
                save_db()
                view = message_view(msg)
                broadcast_to_conv("message_deleted", {"message": view, "convId": conv["id"]}, conv)
                self.send_json(200, {"message": view})
                return True
            self.send_json(405, {"error": "Method not allowed."})
            return True

        if not m_conv:
            self.send_json(404, {"error": "Not found."})
            return True
        conv_id, sub = m_conv.group(1), m_conv.group(2)

        # ----- list / create conversations -----
        if not conv_id:
            if method == "GET":
                convs = [conv_view(c, me) for c in DB["conversations"] if me["id"] in c["memberIds"]]
                convs.sort(key=lambda c: c["lastActivity"], reverse=True)
                self.send_json(200, {"conversations": convs})
                return True
            if method == "POST":
                body, err = self.read_body()
                if err: self.send_json(err[0], err[1]); return True
                if body.get("memberIds"):
                    member_ids = [me["id"]] + [x for x in body["memberIds"] if x != me["id"]
                                               and find_user(user_id=x)]
                    member_ids = list(dict.fromkeys(member_ids))
                    if len(member_ids) < 2:
                        self.send_json(400, {"error": "Pick at least one person."}); return True
                    _allowed = contact_ids_for(me["id"])
                    if not open_add_active() and any(mid not in _allowed for mid in member_ids if mid != me["id"]):
                        self.send_json(403, {"error": "You can only start chats with people who've accepted your contact request. Ask them for their Pulse code (New chat → Add by code) first."}); return True
                    c = {"id": uid("c"), "type": "group" if len(member_ids) > 2 else "dm",
                         "memberIds": member_ids, "name": str(body.get("name", "")).strip()[:60] or "Group chat",
                         "createdBy": me["id"], "createdAt": now_ms(),
                         "joinCode": secrets.token_urlsafe(9).replace("-", "").replace("_", "")[:12] if len(member_ids) > 2 else "",
                         "photo": "", "pinnedMessageId": None}
                    DB["conversations"].append(c)
                    kind = "group" if len(member_ids) > 2 else "dm"
                    if kind == "dm":
                        for ex in DB["conversations"][:-1]:
                            if ex["type"] == "dm" and set(ex["memberIds"]) == set(member_ids):
                                DB["conversations"].remove(c)
                                self.send_json(200, {"conversation": conv_view(ex, me)})
                                return True
                    save_db()
                    view = conv_view(c, me)
                    broadcast("conversation", {"conversationId": c["id"]}, member_ids)
                    self.send_json(201, {"conversation": view})
                    return True
                other_id = body.get("memberId")
                other = find_user(user_id=other_id) if other_id else None
                if not other or other["id"] == me["id"]:
                    self.send_json(400, {"error": "Pick a person to chat with."}); return True
                if not open_add_active() and other["id"] not in contact_ids_for(me["id"]):
                    self.send_json(403, {"error": "You can only chat with people who've accepted your contact request. Ask them for their Pulse code (New chat → Add by code) first."}); return True
                for c in DB["conversations"]:
                    if c["type"] == "dm" and set(c["memberIds"]) == {me["id"], other["id"]}:
                        self.send_json(200, {"conversation": conv_view(c, me)})
                        return True
                c = {"id": uid("c"), "type": "dm", "memberIds": [me["id"], other["id"]],
                     "name": "", "createdBy": me["id"], "createdAt": now_ms()}
                DB["conversations"].append(c)
                save_db()
                broadcast("conversation", {"conversationId": c["id"]}, c["memberIds"])
                self.send_json(201, {"conversation": conv_view(c, me)})
                return True
            self.send_json(405, {"error": "Method not allowed."})
            return True

        conv = find_conv(conv_id)
        if not conv or me["id"] not in conv["memberIds"]:
            self.send_json(404, {"error": "Conversation not found."})
            return True

        if not sub:
            if method == "PATCH":
                body, err = self.read_body()
                if err: self.send_json(err[0], err[1]); return True
                # per-user chat-list prefs: pin / archive / mute
                if any(k in body for k in ("pinned", "archived", "muted")):
                    kw = {}
                    for k in ("pinned", "archived", "muted"):
                        if k in body:
                            kw[k] = bool(body[k])
                    set_pref(me["id"], conv["id"], **kw)
                    save_db()
                    broadcast("conversation", {"conversationId": conv["id"]}, [me["id"]])
                    self.send_json(200, {"conversation": conv_view(conv, me)})
                    return True
                # group photo (data URL image)
                if "photo" in body:
                    if conv["type"] != "group":
                        self.send_json(400, {"error": "Only group chats can have a group photo."}); return True
                    photo = str(body.get("photo") or "")
                    if photo and (not photo.startswith("data:image/") or len(photo) > 1500000):
                        self.send_json(400, {"error": "Group photo must be an image under ~1 MB."}); return True
                    conv["photo"] = photo
                    save_db()
                    broadcast_to_conv("conversation", {"conversationId": conv["id"], "conversation": conv_view(conv, me)}, conv)
                    self.send_json(200, {"conversation": conv_view(conv, me)})
                    return True
                if conv["type"] != "group":
                    self.send_json(400, {"error": "Only group chats can be renamed."}); return True
                name = str(body.get("name", "")).strip()[:60]
                if not name:
                    self.send_json(400, {"error": "Name can't be empty."}); return True
                conv["name"] = name
                save_db()
                broadcast_to_conv("conversation", {"conversationId": conv["id"], "conversation": conv_view(conv, me)}, conv)
                self.send_json(200, {"conversation": conv_view(conv, me)})
                return True
            if method == "DELETE":
                if conv["type"] == "group" and len(conv["memberIds"]) > 2 and conv.get("createdBy") == me["id"]:
                    DB["conversations"].remove(conv)
                    DB["messages"] = [m for m in DB["messages"] if m["convId"] != conv["id"]]
                    save_db()
                    broadcast("conversation_deleted", {"conversationId": conv["id"]}, conv["memberIds"])
                else:
                    conv["memberIds"] = [x for x in conv["memberIds"] if x != me["id"]]
                    if len(conv["memberIds"]) <= 1:
                        DB["conversations"].remove(conv)
                        DB["messages"] = [m for m in DB["messages"] if m["convId"] != conv["id"]]
                    save_db()
                    broadcast("conversation", {"conversationId": conv["id"]}, conv["memberIds"] + [me["id"]])
                self.send_json(200, {"ok": True})
                return True
            self.send_json(200, {"conversation": conv_view(conv, me)})
            return True

        if sub == "members" and method == "POST":
            body, err = self.read_body()
            if err: self.send_json(err[0], err[1]); return True
            new_id = body.get("memberId")
            target = find_user(user_id=new_id) if new_id else None
            if not target:
                self.send_json(400, {"error": "Pick a person to add."}); return True
            if target["id"] in conv["memberIds"]:
                self.send_json(400, {"error": "They're already in this chat."}); return True
            if not open_add_active() and target["id"] not in contact_ids_for(me["id"]):
                self.send_json(403, {"error": "Only your approved contacts can be added. Ask them for their Pulse code first — or share this group's invite link."}); return True
            conv["memberIds"].append(target["id"])
            if conv["type"] == "dm":
                conv["type"] = "group"
                conv["name"] = conv.get("name") or "Group chat"
                if not conv.get("joinCode"):
                    conv["joinCode"] = secrets.token_urlsafe(9).replace("-", "").replace("_", "")[:12]
            save_db()
            broadcast_to_conv("conversation", {"conversationId": conv["id"]}, conv)
            self.send_json(200, {"conversation": conv_view(conv, me)})
            return True

        if sub == "kick" and method == "POST":
            if conv["type"] != "group":
                self.send_json(400, {"error": "Only group chats have members to remove."}); return True
            if conv.get("createdBy") != me["id"]:
                self.send_json(403, {"error": "Only the group creator can remove people."}); return True
            body, err = self.read_body()
            if err: self.send_json(err[0], err[1]); return True
            kick_id = body.get("memberId")
            if kick_id == me["id"] or kick_id not in conv["memberIds"]:
                self.send_json(400, {"error": "Pick someone in this group to remove."}); return True
            conv["memberIds"] = [x for x in conv["memberIds"] if x != kick_id]
            save_db()
            broadcast("conversation", {"conversationId": conv["id"]}, conv["memberIds"] + [kick_id])
            self.send_json(200, {"conversation": conv_view(conv, me)})
            return True

        if sub == "pin" and method == "POST":
            body, err = self.read_body()
            if err: self.send_json(err[0], err[1]); return True
            pin_id = body.get("messageId")
            if pin_id:
                target = next((m for m in conv_messages(conv["id"]) if m["id"] == pin_id), None)
                if not target or target.get("deleted"):
                    self.send_json(400, {"error": "Pick a message in this chat to pin."}); return True
                conv["pinnedMessageId"] = pin_id
            else:
                conv["pinnedMessageId"] = None
            save_db()
            broadcast_to_conv("conversation", {"conversationId": conv["id"], "conversation": conv_view(conv, me)}, conv)
            self.send_json(200, {"conversation": conv_view(conv, me)})
            return True

        if sub == "polls" and method == "POST":
            body, err = self.read_body()
            if err: self.send_json(err[0], err[1]); return True
            question = str(body.get("question", "")).strip()[:160]
            raw_options = body.get("options") or []
            options = [str(o).strip()[:80] for o in raw_options if str(o).strip()]
            if not question:
                self.send_json(400, {"error": "A poll needs a question."}); return True
            if len(options) < 2 or len(options) > 6:
                self.send_json(400, {"error": "A poll needs 2–6 options."}); return True
            msg = {"id": uid("m"), "convId": conv["id"], "senderId": me["id"],
                   "text": "", "ts": now_ms(), "editedAt": None, "deleted": False,
                   "reactions": {}, "replyTo": None, "attachments": [],
                   "poll": {"question": question,
                            "options": [{"text": t, "votes": []} for t in options]},
                   "forwardOf": None,
                   "mentions": parse_mentions(question, conv)}
            DB["messages"].append(msg)
            DB.setdefault("reads", {}).setdefault(me["id"], {})[conv["id"]] = msg["ts"]
            save_db()
            view = message_view(msg, me["id"])
            broadcast_to_conv("message", {"message": view, "conversation": conv_view(conv, me)}, conv)
            notify_push_for_message(conv, msg, me)
            self.send_json(201, {"message": view, "conversation": conv_view(conv, me)})
            return True

        if sub == "messages":
            if method == "GET":
                msgs = [message_view(m, me["id"]) for m in conv_messages(conv["id"])]
                self.send_json(200, {"messages": msgs, "conversation": conv_view(conv, me)})
                return True
            if method == "POST":
                body, err = self.read_body()
                if err: self.send_json(err[0], err[1]); return True
                text = str(body.get("text", "")).strip()[:4000]
                attachments = valid_attachments(body.get("attachments"))
                if not text and not attachments:
                    self.send_json(400, {"error": "Write a message first."}); return True
                reply_to = body.get("replyTo")
                if reply_to and not any(m["id"] == reply_to for m in conv_messages(conv["id"])):
                    reply_to = None
                msg = {"id": uid("m"), "convId": conv["id"], "senderId": me["id"],
                       "text": text, "ts": now_ms(), "editedAt": None, "deleted": False,
                       "reactions": {}, "replyTo": reply_to, "attachments": attachments,
                       "poll": None, "forwardOf": None,
                       "mentions": parse_mentions(text, conv)}
                DB["messages"].append(msg)
                DB.setdefault("reads", {}).setdefault(me["id"], {})[conv["id"]] = msg["ts"]
                save_db()
                view = message_view(msg, me["id"])
                broadcast_to_conv("message", {"message": view, "conversation": conv_view(conv, me)}, conv)
                notify_push_for_message(conv, msg, me)
                threading.Thread(target=_attach_embeds_background, args=(msg["id"],), daemon=True).start()
                self.send_json(201, {"message": view, "conversation": conv_view(conv, me)})
                return True

        if sub == "read" and method == "POST":
            DB.setdefault("reads", {}).setdefault(me["id"], {})[conv["id"]] = now_ms()
            save_db()
            broadcast_to_conv("read", {"convId": conv["id"], "userId": me["id"],
                                       "lastRead": DB["reads"][me["id"]][conv["id"]]}, conv)
            self.send_json(200, {"ok": True})
            return True

        if sub == "typing" and method == "POST":
            others = [x for x in conv["memberIds"] if x != me["id"]]
            broadcast("typing", {"convId": conv["id"], "userId": me["id"]}, others)
            self.send_json(200, {"ok": True})
            return True

        self.send_json(404, {"error": "Not found."})
        return True

    # ---------- static site / app ----------
    def serve_static(self, path):
        routes = {"/": "index.html", "/app": "app.html", "/app.html": "app.html",
                  "/index.html": "index.html", "/offline.html": "offline.html"}
        rel = routes.get(path)
        if rel is None:
            clean = os.path.normpath(unquote(path)).lstrip("/")
            if clean.startswith("..") or os.path.isabs(clean):
                self.send_json(403, {"error": "Forbidden."})
                return
            rel = clean
        full = os.path.join(PUBLIC, rel)
        if not full.startswith(PUBLIC) or not os.path.isfile(full):
            # SPA-style fallback for the app shell, else a friendly 404 page
            if path.startswith("/app"):
                full = os.path.join(PUBLIC, "app.html")
            else:
                body = ("<!doctype html><title>Not found</title><body style='font-family:sans-serif;"
                        "text-align:center;padding:4rem 1rem'><h1>Page not found</h1>"
                        "<p><a href='/'>Go to Pulse home</a></p></body>").encode("utf-8")
                self.send_response(404)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(body)
                return
        ext = os.path.splitext(full)[1].lower()
        self.send_response(200)
        self.send_header("Content-Type", MIME.get(ext, "application/octet-stream"))
        self.send_header("Content-Length", str(os.path.getsize(full)))
        if ext in (".html", ".js", ".css", ".webmanifest") or os.path.basename(full) == "sw.js":
            # Revalidate code/assets every load so a JS update can never be
            # paired with a stale HTML shell (or vice versa) from cache.
            self.send_header("Cache-Control", "no-cache")
        else:
            self.send_header("Cache-Control", "public, max-age=3600")
        self.send_cors()
        self.end_headers()
        if self.command != "HEAD":
            with open(full, "rb") as f:
                while True:
                    chunk = f.read(65536)
                    if not chunk:
                        break
                    self.wfile.write(chunk)


def lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return None


def main():
    load_db()
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    server.daemon_threads = True
    ip = lan_ip()
    print("=" * 54)
    print("  Pulse Chat is running!")
    print("  Website : http://localhost:%d/" % PORT)
    print("  App     : http://localhost:%d/app" % PORT)
    if ip:
        print("  On your phone (same Wi-Fi): http://%s:%d/app" % (ip, PORT))
    print("  First visit: create the first account to get started.")
    print("  Press Ctrl+C to stop.")
    print("=" * 54)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped. Messages are saved in data.json")


if __name__ == "__main__":
    main()
