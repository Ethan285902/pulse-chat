#!/usr/bin/env python3
"""Pulse Chat server - zero dependencies (Python 3.9+ stdlib only).

Serves the Pulse website + installable web app (PWA) and provides a
real-time messaging API (REST + Server-Sent Events) with persistent
storage in data.json. Run:  python3 server.py
"""
import hashlib
import json
import os
import queue
import re
import secrets
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs, unquote

ROOT = os.path.dirname(os.path.abspath(__file__))
PUBLIC = os.path.join(ROOT, "public")
DATA_FILE = os.environ.get("PULSE_DATA", os.path.join(ROOT, "data.json"))
PORT = int(os.environ.get("PORT", "8080"))
HOST = os.environ.get("HOST", "0.0.0.0")
MAX_BODY = 8 * 1024 * 1024
LOCK = threading.RLock()
ONLINE = set()
SUBSCRIBERS = {}  # user_id -> set[queue.Queue]

PALETTE = ["#6d28d9", "#0284c7", "#059669", "#d97706", "#db2777",
           "#4f46e5", "#0d9488", "#b45309", "#9333ea", "#2563eb"]

DB = {"users": [], "conversations": [], "messages": [], "sessions": {}, "reads": {}}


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


def save_db():
    tmp = DATA_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(DB, f, ensure_ascii=False)
    os.replace(tmp, DATA_FILE)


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
    if not DB["users"]:
        seed()
        save_db()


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
        "bio": u.get("bio", ""), "color": u.get("color", PALETTE[0]),
        "avatar": u.get("avatar", ""), "online": u["id"] in ONLINE,
        "lastSeen": u.get("lastSeen", u.get("createdAt", 0)),
        "createdAt": u.get("createdAt", 0),
    }


def seed():
    t = now_ms()
    hour = 3600 * 1000
    people = [
        ("demo", "Demo User", "", "Demo account — try sending a message.", "demo1234"),
        ("maya", "Maya Chen", "", "Product designer. Coffee first.", "demo1234"),
        ("alex", "Alex Rivera", "", "Weekend crew regular.", "demo1234"),
        ("sam", "Sam Okafor", "", "Trail runner, occasional coder.", "demo1234"),
        ("jordan", "Jordan Lee", "", "Mostly listening.", "demo1234"),
        ("priya", "Priya Nair", "", "Usually replies quickly.", "demo1234"),
    ]
    users = {}
    for i, (username, name, avatar, bio, pw) in enumerate(people):
        salt, digest = hash_password(pw)
        u = {"id": uid("u"), "username": username, "name": name, "avatar": avatar,
             "bio": bio, "color": PALETTE[i % len(PALETTE)], "salt": salt, "pass": digest,
             "createdAt": t - 30 * 24 * hour, "lastSeen": t}
        DB["users"].append(u)
        users[username] = u
    demo, maya, alex, sam = users["demo"], users["maya"], users["alex"], users["sam"]

    def conv(type_, member_ids, name=None):
        c = {"id": uid("c"), "type": type_, "memberIds": member_ids,
             "name": name or "", "createdBy": member_ids[0], "createdAt": t - 20 * 24 * hour}
        DB["conversations"].append(c)
        return c

    def msg(c, sender, text, ago_hours, reactions=None):
        m = {"id": uid("m"), "convId": c["id"], "senderId": sender["id"], "text": text,
             "ts": t - int(ago_hours * hour), "editedAt": None, "deleted": False,
             "reactions": reactions or {}, "replyTo": None, "attachments": []}
        DB["messages"].append(m)
        return m

    c1 = conv("dm", [demo["id"], maya["id"]])
    msg(c1, maya, "Hey, welcome to Pulse.", 5)
    msg(c1, demo, "Hi Maya — this actually feels like a real chat app.", 4.9)
    m = msg(c1, maya, "It is. Open the same link on your phone: same account, same conversations.", 4.8)
    DB["messages"][-1]["reactions"] = {"👍": []}
    msg(c1, maya, "Try the actions menu on a message to react, reply, edit or delete it.", 4.7)

    c2 = conv("dm", [demo["id"], alex["id"]])
    msg(c2, alex, "hey, did the group chat survive?", 50)
    msg(c2, demo, "barely — check the Weekend crew chat", 49)

    c3 = conv("group", [demo["id"], maya["id"], alex["id"], sam["id"]], "Weekend crew")
    msg(c3, sam, "Hike Saturday morning? Weather looks perfect.", 26)
    msg(c3, maya, "I'm in. Bringing snacks this time.", 25.5)
    msg(c3, alex, "Only if you bring the good muffins again.", 25)
    msg(c3, demo, "Count me in. Trails at 9?", 24)

    c4 = conv("dm", [demo["id"], users["priya"]["id"]])
    msg(c4, users["priya"], "Hi. New here too — send me a message and I'll reply.", 2)
    msg(c4, users["priya"], "Tip: the attach button sends photos and files, the mic records voice notes.", 1.5)

    DB["reads"] = {demo["id"]: {c1["id"]: t - 4 * hour, c2["id"]: t - 24 * hour,
                               c3["id"]: t - 23 * hour, c4["id"]: t - 2 * hour}}


def find_conv(conv_id):
    for c in DB["conversations"]:
        if c["id"] == conv_id:
            return c
    return None


def conv_messages(conv_id):
    msgs = [m for m in DB["messages"] if m["convId"] == conv_id]
    return sorted(msgs, key=lambda m: (m["ts"], m["id"]))


def message_view(m):
    return {
        "id": m["id"], "convId": m["convId"], "senderId": m["senderId"],
        "text": "" if m.get("deleted") else m.get("text", ""),
        "ts": m["ts"], "editedAt": m.get("editedAt"), "deleted": bool(m.get("deleted")),
        "reactions": m.get("reactions", {}), "replyTo": m.get("replyTo"),
        "attachments": m.get("attachments", []),
    }


def conv_view(c, me):
    members = [find_user(user_id=mid) for mid in c["memberIds"]]
    members = [u for u in members if u]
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
        name, avatar = other["name"], other.get("avatar", "")
        other_id = other["id"]
    else:
        name, avatar, other_id = c.get("name") or "Group chat", "", None
    preview = ""
    if last:
        if last.get("deleted"):
            preview = "Message deleted"
        elif last.get("attachments") and not last.get("text"):
            preview = "📎 Attachment"
        else:
            preview = last.get("text", "").replace("\n", " ")[:90]
        if c["type"] == "group" and preview and not last.get("deleted"):
            sender = find_user(user_id=last["senderId"])
            who = "You" if last["senderId"] == me["id"] else (sender["name"].split(" ")[0] if sender else "")
            if who:
                preview = who + ": " + preview
    return {
        "id": c["id"], "type": c["type"], "name": name, "avatar": avatar,
        "otherId": other_id, "memberIds": list(c["memberIds"]),
        "members": [public_user(u) for u in members],
        "createdBy": c.get("createdBy"), "createdAt": c.get("createdAt", 0),
        "unreadCount": unread, "myLastRead": read_ts, "memberReads": member_reads,
        "lastMessage": message_view(last) if last else None,
        "lastActivity": last["ts"] if last else c.get("createdAt", 0),
        "preview": preview,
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
            user = {"id": uid("u"), "username": username, "name": name,
                    "bio": str(body.get("bio", ""))[:160], "avatar": str(body.get("avatar", ""))[:8],
                    "color": PALETTE[len(DB["users"]) % len(PALETTE)],
                    "salt": salt, "pass": digest, "createdAt": now_ms(), "lastSeen": now_ms()}
            DB["users"].append(user)
            token = make_session(user["id"])
            save_db()
            self.send_json(201, {"token": token, "user": public_user(user)}, [self.set_cookie(token)])
            return True

        if path == "/api/auth/login" and method == "POST":
            body, err = self.read_body()
            if err: self.send_json(err[0], err[1]); return True
            user = find_user(username=str(body.get("username", "")).strip())
            password = str(body.get("password", ""))
            if not user or not check_password(password, user):
                self.send_json(401, {"error": "Wrong username or password."}); return True
            user["lastSeen"] = now_ms()
            token = make_session(user["id"])
            clean_sessions()
            save_db()
            self.send_json(200, {"token": token, "user": public_user(user)}, [self.set_cookie(token)])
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

        # ----- everything below needs a logged-in user -----
        me = self.require_auth(query)
        if not me:
            return True

        if path == "/api/me" and method == "GET":
            self.send_json(200, {"user": public_user(me)})
            return True

        if path == "/api/me" and method in ("PATCH", "PUT"):
            body, err = self.read_body()
            if err: self.send_json(err[0], err[1]); return True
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
            if "avatar" in body:
                me["avatar"] = str(body["avatar"]).strip()[:8]
            if "color" in body and str(body["color"]).startswith("#"):
                me["color"] = str(body["color"])[:12]
            me["lastSeen"] = now_ms()
            save_db()
            broadcast("profile", {"user": public_user(me)})
            self.send_json(200, {"user": public_user(me)})
            return True

        if path == "/api/users" and method == "GET":
            q = (query.get("q", [""])[0] or "").lower()
            users = []
            for u in DB["users"]:
                if u["id"] == me["id"]:
                    continue
                if q and q not in u["username"].lower() and q not in u["name"].lower():
                    continue
                users.append(public_user(u))
            users.sort(key=lambda u: (not u["online"], u["name"].lower()))
            self.send_json(200, {"users": users})
            return True

        return self.api_conversations(method, path, query, me)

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
                emoji = str(body.get("emoji", "")).strip()[:8]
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
                view = message_view(msg)
                broadcast_to_conv("message_updated", {"message": view, "convId": conv["id"]}, conv)
                self.send_json(200, {"message": view})
                return True
            if method in ("PATCH", "PUT"):
                if msg["senderId"] != me["id"] or msg.get("deleted"):
                    self.send_json(403, {"error": "You can only edit your own messages."}); return True
                body, err = self.read_body()
                if err: self.send_json(err[0], err[1]); return True
                text = str(body.get("text", "")).strip()[:4000]
                if not text:
                    self.send_json(400, {"error": "Message can't be empty."}); return True
                msg["text"] = text
                msg["editedAt"] = now_ms()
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
                    c = {"id": uid("c"), "type": "group" if len(member_ids) > 2 else "dm",
                         "memberIds": member_ids, "name": str(body.get("name", "")).strip()[:60] or "Group chat",
                         "createdBy": me["id"], "createdAt": now_ms()}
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
            conv["memberIds"].append(target["id"])
            if conv["type"] == "dm":
                conv["type"] = "group"
                conv["name"] = conv.get("name") or "Group chat"
            save_db()
            broadcast_to_conv("conversation", {"conversationId": conv["id"]}, conv)
            self.send_json(200, {"conversation": conv_view(conv, me)})
            return True

        if sub == "messages":
            if method == "GET":
                msgs = [message_view(m) for m in conv_messages(conv["id"])]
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
                       "reactions": {}, "replyTo": reply_to, "attachments": attachments}
                DB["messages"].append(msg)
                DB.setdefault("reads", {}).setdefault(me["id"], {})[conv["id"]] = msg["ts"]
                save_db()
                view = message_view(msg)
                broadcast_to_conv("message", {"message": view, "conversation": conv_view(conv, me)}, conv)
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
    print("  Demo login — username: demo · password: demo1234")
    print("  Press Ctrl+C to stop.")
    print("=" * 54)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped. Messages are saved in data.json")


if __name__ == "__main__":
    main()
