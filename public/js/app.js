/* Pulse app — vanilla JS, no build step.
   Two transports behind one API surface:
   - "server" mode: talks to the Python Pulse server (REST + SSE), syncs across devices.
   - "local" mode:  fully offline demo in localStorage (+ BroadcastChannel across tabs),
                    used when no server is reachable (e.g. opening the files directly). */
(function () {
  "use strict";
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  var PALETTE = ["#6d28d9", "#0284c7", "#059669", "#d97706", "#db2777", "#4f46e5", "#0d9488", "#b45309", "#9333ea", "#2563eb"];
  var EMOJIS = ("😀 😁 😂 🤣 😊 😍 😘 😎 🤩 🥳 😏 😌 😴 🤔 🤨 😐 🙄 😬 😅 😭 😡 🥺 😱 🤯 👍 👎 👏 🙏 💪 🔥 ❤️ 💔 💯 🎉 🎂 ⚽ 🏀 🚗 ✈️ 🏖️ 🌸 ☕ 🍕 🍔 🍺 🎶 🎧 📸 💬 👋 🤝 ✌️ 🤞 🫶 🦊 🐶 🐱 🌈 ⭐ ☀️ 🌙 💡 📚 💻 🎮 🧲 🧸 🏆 💎 🍀 🌻 🦋 🐢 👋🏻 👍🏽 ❤️‍🔥 😹 🙀 👻 🤖 💩")
    .split(" ");
  var COMMON_REACTIONS = ["❤️", "👍", "😂", "😮", "😢", "🎉"];
  var SVG_ATTRS = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
  var ICON_MOON = '<svg ' + SVG_ATTRS + '><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
  var ICON_SUN = '<svg ' + SVG_ATTRS + '><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>';
  var ICON_SMILE = '<svg ' + SVG_ATTRS + '><circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><path d="M9 9h.01"/><path d="M15 9h.01"/></svg>';
  var ICON_REPLY = '<svg ' + SVG_ATTRS + '><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v.5"/></svg>';
  var ICON_DOTS = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';
  var ICON_MIC = '<svg ' + SVG_ATTRS + '><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/></svg>';
  var ICON_STOP = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2"/></svg>';

  var S = {
    mode: "local",            // "server" | "local"
    token: localStorage.getItem("pulse_token") || "",
    me: null,
    users: [],               // everyone else (public profiles)
    convs: [],
    activeId: null,
    messages: [],            // active conversation messages
    typing: {},              // convId -> {userId: expiresAt}
    replyTo: null,
    pendingFiles: [],        // {name,type,size,dataUrl}
    emojiTarget: "composer", // or "react"
    reactMsgId: null,
    editingId: null,
    groupSelected: {},       // userId -> true
    profileColor: "",
    authMode: "login",
    muted: localStorage.getItem("pulse_muted") === "1",
    sse: null,
    sseOpen: false,
    pollTimer: null,
    lastTypingSent: 0,
    recording: false,
    recorder: null,
    recChunks: [],
    bc: null
  };

  /* ---------------- small utils ---------------- */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function uid(p) {
    return p + "_" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  }
  function initials(name) {
    var parts = String(name || "?").trim().split(/\s+/).filter(Boolean);
    return (parts[0] ? parts[0][0] : "?") + (parts[1] ? parts[1][0] : "");
  }
  function debounce(fn, ms) {
    var t; return function () { var a = arguments, c = this; clearTimeout(t); t = setTimeout(function () { fn.apply(c, a); }, ms); };
  }
  function timeFmt(ts, withTime) {
    if (!ts) return "";
    var d = new Date(ts), now = new Date();
    var sameDay = d.toDateString() === now.toDateString();
    var yest = new Date(now); yest.setDate(now.getDate() - 1);
    var hh = d.getHours(), mm = ("0" + d.getMinutes()).slice(-2);
    var time = (hh % 12 || 12) + ":" + mm + " " + (hh >= 12 ? "PM" : "AM");
    if (withTime) return time;
    if (sameDay) return time;
    if (d.toDateString() === yest.toDateString()) return "Yesterday";
    if (now - d < 7 * 24 * 3600 * 1000) return d.toLocaleDateString(undefined, { weekday: "short" });
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }
  function dayLabel(ts) {
    var d = new Date(ts), now = new Date(), yest = new Date(now); yest.setDate(now.getDate() - 1);
    if (d.toDateString() === now.toDateString()) return "Today";
    if (d.toDateString() === yest.toDateString()) return "Yesterday";
    return d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  }
  function lastSeenText(u) {
    if (!u) return "";
    if (u.online) return "Active now";
    if (!u.lastSeen) return "";
    var d = new Date(u.lastSeen), now = new Date();
    var mins = Math.round((now - u.lastSeen) / 60000);
    if (mins < 1) return "Active now";
    if (mins < 60) return "Active " + mins + "m ago";
    if (d.toDateString() === now.toDateString()) return "Active " + timeFmt(u.lastSeen, true) + " today";
    return "Last seen " + timeFmt(u.lastSeen);
  }
  function toast(msg, actionLabel, actionFn) {
    if (S.muted && !actionLabel) { /* still show toasts; mute affects badge/notifications */ }
    var box = $("#toasts");
    var el = document.createElement("div");
    el.className = "toast";
    el.innerHTML = "<span></span>";
    el.firstChild.textContent = msg;
    if (actionLabel) {
      var b = document.createElement("button"); b.type = "button"; b.textContent = actionLabel;
      b.addEventListener("click", function () { el.remove(); if (actionFn) actionFn(); });
      el.appendChild(b);
    }
    box.appendChild(el);
    setTimeout(function () { if (el.parentNode) el.remove(); }, 4500);
  }
  var confirmResolve = null;
  function confirmDialog(title, text) {
    return new Promise(function (resolve) {
      confirmResolve = resolve;
      $("#confirmTitle").textContent = title;
      $("#confirmText").textContent = text;
      $("#confirmModal").hidden = false;
    });
  }
  function closeConfirm(val) {
    $("#confirmModal").hidden = true;
    if (confirmResolve) { var r = confirmResolve; confirmResolve = null; r(val); }
  }
  function linkify(escaped) {
    return escaped.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
  }
  function isEmojiOnly(text) {
    var chars = Array.from(text.trim());
    if (!chars.length || chars.length > 6) return false;
    return chars.every(function (c) { return /[\s\p{Extended_Pictographic}\uFE0F\u200D]/u.test(c); });
  }
  function userById(id) {
    if (S.me && S.me.id === id) return S.me;
    for (var i = 0; i < S.users.length; i++) if (S.users[i].id === id) return S.users[i];
    for (var j = 0; j < S.convs.length; j++) {
      var ms = S.convs[j].members || [];
      for (var k = 0; k < ms.length; k++) if (ms[k].id === id) return ms[k];
    }
    return null;
  }
  function activeConv() {
    for (var i = 0; i < S.convs.length; i++) if (S.convs[i].id === S.activeId) return S.convs[i];
    return null;
  }
  function typingUsers(convId) {
    var map = S.typing[convId] || {}, out = [], now = Date.now();
    Object.keys(map).forEach(function (uid_) { if (map[uid_] > now) { var u = userById(uid_); if (u) out.push(u); } });
    return out;
  }

  /* ---------------- theme & install ---------------- */
  function currentTheme() { return document.documentElement.dataset.theme === "dark" ? "dark" : "light"; }
  function applyTheme(t) {
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem("pulse_theme", t); } catch (e) {}
    $("#themeBtn").innerHTML = t === "dark" ? ICON_SUN : ICON_MOON;
    var sw = $("#themeSwitch"); if (sw) sw.checked = t === "dark";
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", t === "dark" ? "#0b0d12" : "#111827");
  }
  var deferredPrompt = null;
  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault(); deferredPrompt = e;
    var h = $("#installHintProfile"); if (h) h.textContent = "✓ This device can install Pulse — tap the button above.";
  });
  function tryInstall() {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      deferredPrompt.userChoice.then(function () { deferredPrompt = null; });
    } else {
      var isApple = /iphone|ipad|ipod/i.test(navigator.userAgent);
      toast(isApple ? "In Safari, tap Share, then Add to Home Screen to install Pulse."
                    : "Use your browser menu → Install app to add Pulse to this device.");
    }
  }
  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register("/sw.js").catch(function () {});
  }

  /* ---------------- server API ---------------- */
  function apiFetch(path, opts) {
    opts = opts || {};
    var headers = { "Content-Type": "application/json" };
    if (S.token) headers.Authorization = "Bearer " + S.token;
    return fetch(path, {
      method: opts.method || "GET",
      headers: headers,
      credentials: "include",
      body: opts.body ? JSON.stringify(opts.body) : undefined
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) throw new Error(data.error || ("Request failed (" + res.status + ")"));
        return data;
      });
    });
  }
  function fetchWithTimeout(url, ms) {
    var ctrl = (typeof AbortController !== "undefined") ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, ms);
    return fetch(url, ctrl ? { signal: ctrl.signal } : {}).then(function (r) {
      clearTimeout(timer); return r;
    }).catch(function (e) { clearTimeout(timer); throw e; });
  }

  /* ---------------- local (offline demo) store ---------------- */
  var LOCAL_KEY = "pulse_local_db_v1";
  function localSeed() {
    var t = Date.now(), hour = 3600000;
    function person(id, username, name, avatar, bio, color) {
      return { id: id, username: username, name: name, avatar: avatar, bio: bio, color: color,
               password: "demo1234", online: false, lastSeen: t - hour, createdAt: t - 30 * 24 * hour };
    }
    var users = [
      person("seed_demo", "demo", "Demo User", "", "Demo account — try sending a message.", PALETTE[0]),
      person("seed_maya", "maya", "Maya Chen", "", "Product designer. Coffee first.", PALETTE[4]),
      person("seed_alex", "alex", "Alex Rivera", "", "Weekend crew regular.", PALETTE[1]),
      person("seed_sam", "sam", "Sam Okafor", "", "Trail runner, occasional coder.", PALETTE[2]),
      person("seed_jordan", "jordan", "Jordan Lee", "", "Mostly listening.", PALETTE[6]),
      person("seed_priya", "priya", "Priya Nair", "", "Usually replies quickly.", PALETTE[3])
    ];
    var db = { users: users, conversations: [], messages: [], reads: {} };
    function conv(id, type, memberIds, name, ago) {
      var c = { id: id, type: type, memberIds: memberIds, name: name || "", createdBy: memberIds[0], createdAt: t - ago };
      db.conversations.push(c); return c;
    }
    function msg(c, senderId, text, ago) {
      db.messages.push({ id: uid("m"), convId: c.id, senderId: senderId, text: text,
        ts: t - ago, editedAt: null, deleted: false, reactions: {}, replyTo: null, attachments: [] });
    }
    var c1 = conv("local_c_maya", "dm", ["seed_demo", "seed_maya"], "", 5 * hour);
    msg(c1, "seed_maya", "Hey, welcome to Pulse.", 5 * hour);
    msg(c1, "seed_demo", "Hi Maya — this is the offline demo, no server needed.", 4.9 * hour);
    msg(c1, "seed_maya", "Right? Run the server (python3 server.py) and this same account syncs to your phone too.", 4.8 * hour);
    msg(c1, "seed_maya", "Send me a message — in demo mode, I'll reply.", 2 * hour);
    var c2 = conv("local_c_alex", "dm", ["seed_demo", "seed_alex"], "", 50 * hour);
    msg(c2, "seed_alex", "hey, did the group chat survive?", 48 * hour);
    msg(c2, "seed_demo", "barely — check the Weekend crew chat", 47 * hour);
    var c3 = conv("local_c_group", "group", ["seed_demo", "seed_maya", "seed_alex", "seed_sam"], "Weekend crew", 26 * hour);
    msg(c3, "seed_sam", "Hike Saturday morning? Weather looks perfect.", 26 * hour);
    msg(c3, "seed_maya", "I'm in! Bringing snacks this time", 25 * hour);
    msg(c3, "seed_alex", "Only if you bring the good muffins again", 24 * hour);
    msg(c3, "seed_demo", "Count me in. Trails at 9?", 23 * hour);
    var c4 = conv("local_c_priya", "dm", ["seed_demo", "seed_priya"], "", 3 * hour);
    msg(c4, "seed_priya", "Hi. Tip: use the attach button for photos or files, or the mic for a voice note.", 2 * hour);
    c1.messagesFix = true;
    db.reads = { seed_demo: {} };
    db.conversations.forEach(function (c) {
      var last = db.messages.filter(function (m) { return m.convId === c.id; }).pop();
      db.reads.seed_demo[c.id] = last ? last.ts : c.createdAt;
    });
    // keep all seeded demo messages marked read except Priya's newest
    db.reads.seed_demo[c4.id] = t - 3 * hour;
    return db;
  }
  function localLoad() {
    try {
      var raw = localStorage.getItem(LOCAL_KEY);
      if (raw) { var db = JSON.parse(raw); if (db && db.users) return db; }
    } catch (e) {}
    var fresh = localSeed();
    try { localStorage.setItem(LOCAL_KEY, JSON.stringify(fresh)); } catch (e) {}
    return fresh;
  }
  function localSave(db) { try { localStorage.setItem(LOCAL_KEY, JSON.stringify(db)); } catch (e) {} }
  function localPublic(u) {
    return { id: u.id, username: u.username, name: u.name, bio: u.bio || "", color: u.color || PALETTE[0],
             avatar: u.avatar || "", online: !!u.online, lastSeen: u.lastSeen || u.createdAt || 0, createdAt: u.createdAt || 0 };
  }
  function localConvView(db, c, me) {
    var members = c.memberIds.map(function (id) { return db.users.filter(function (u) { return u.id === id; })[0]; }).filter(Boolean);
    var msgs = db.messages.filter(function (m) { return m.convId === c.id; }).sort(function (a, b) { return a.ts - b.ts || (a.id < b.id ? -1 : 1); });
    var last = msgs[msgs.length - 1] || null;
    var readTs = (db.reads[me.id] || {})[c.id] || 0;
    var memberReads = {};
    c.memberIds.forEach(function (id) { memberReads[id] = ((db.reads[id] || {})[c.id] || 0); });
    var unread = msgs.filter(function (m) { return m.ts > readTs && m.senderId !== me.id && !m.deleted; }).length;
    var name, avatar, otherId = null;
    if (c.type === "dm") {
      var other = members.filter(function (u) { return u.id !== me.id; })[0] || me;
      name = other.name; avatar = other.avatar || ""; otherId = other.id;
    } else { name = c.name || "Group chat"; avatar = ""; }
    var preview = "";
    if (last) {
      preview = last.deleted ? "Message deleted" : (last.attachments && last.attachments.length && !last.text ? "Attachment" : String(last.text || "").replace(/\n/g, " ").slice(0, 90));
      if (c.type === "group" && preview && !last.deleted) {
        var snd = db.users.filter(function (u) { return u.id === last.senderId; })[0];
        preview = (last.senderId === me.id ? "You" : (snd ? snd.name.split(" ")[0] : "")) + ": " + preview;
      }
    }
    return { id: c.id, type: c.type, name: name, avatar: avatar, otherId: otherId,
             memberIds: c.memberIds.slice(), members: members.map(localPublic),
             createdBy: c.createdBy, createdAt: c.createdAt, unreadCount: unread, myLastRead: readTs,
             memberReads: memberReads, lastMessage: last, lastActivity: last ? last.ts : c.createdAt, preview: preview };
  }
  function localMeId() { return localStorage.getItem("pulse_local_me") || ""; }
  function localFind(db, byId, username) {
    return db.users.filter(function (u) { return byId ? u.id === byId : (username && u.username.toLowerCase() === String(username).toLowerCase()); })[0] || null;
  }
  function localBroadcast(type, data) {
    if (S.bc) { try { S.bc.postMessage({ type: type, data: data }); } catch (e) {} }
  }
  var BOT_REPLIES = [
    "Haha, exactly.", "Oh nice — tell me more.",
    "Same chat on every device. That's the whole point.", "Got it — replying from demo mode.",
    "Agreed.", "Wait, that synced to the other tab?",
    "Perfect. Let's plan it in the group chat.", "Sounds good — I'll call you later?"
  ];
  var botReplyIdx = {};
  function scheduleBotReply(db, conv, me) {
    var others = conv.memberIds.filter(function (id) { return id !== me.id; });
    var candidates = others.filter(function (id) { var u = localFind(db, id); return u && id.indexOf("seed_") === 0; });
    if (!candidates.length) return;
    var botId = candidates[Math.floor(Math.random() * candidates.length)];
    var idx = botReplyIdx[conv.id] || 0; botReplyIdx[conv.id] = idx + 1;
    setTimeout(function () {
      S.typing[conv.id] = S.typing[conv.id] || {}; S.typing[conv.id][botId] = Date.now() + 1800;
      renderTypingBar(); renderConversations();
    }, 650);
    setTimeout(function () {
      var fresh = localLoad();
      var c = fresh.conversations.filter(function (x) { return x.id === conv.id; })[0];
      if (!c || c.memberIds.indexOf(botId) < 0) return;
      var m = { id: uid("m"), convId: conv.id, senderId: botId, text: BOT_REPLIES[idx % BOT_REPLIES.length],
                ts: Date.now(), editedAt: null, deleted: false, reactions: {}, replyTo: null, attachments: [] };
      fresh.messages.push(m);
      localSave(fresh);
      delete (S.typing[conv.id] || {})[botId];
      localBroadcast("message", { message: m, convId: conv.id });
      handleEvent({ type: "message", data: { message: m, convId: conv.id } }, true);
    }, 2100);
  }

  /* ---------------- unified API (server or local) ---------------- */
  function serverMode() { return S.mode === "server"; }
  function apiLogin(username, password) {
    if (!serverMode()) {
      var db = localLoad(), u = localFind(db, null, username);
      if (!u || u.password !== password) return Promise.reject(new Error("Wrong username or password."));
      localStorage.setItem("pulse_local_me", u.id);
      S.token = "local-" + u.id;
      return Promise.resolve({ user: localPublic(u), token: S.token });
    }
    return apiFetch("/api/auth/login", { method: "POST", body: { username: username, password: password } })
      .then(function (d) { S.token = d.token; localStorage.setItem("pulse_token", d.token); return d; });
  }
  function apiRegister(name, username, password) {
    if (!serverMode()) {
      var db = localLoad();
      if (localFind(db, null, username)) return Promise.reject(new Error("That username is taken. Try another one."));
      if (password.length < 6) return Promise.reject(new Error("Password must be at least 6 characters."));
      var u = { id: uid("u"), username: username.trim(), name: name.trim(), avatar: "", bio: "",
                color: PALETTE[db.users.length % PALETTE.length], password: password,
                online: false, lastSeen: Date.now(), createdAt: Date.now() };
      db.users.push(u); localSave(db);
      localStorage.setItem("pulse_local_me", u.id);
      S.token = "local-" + u.id;
      localBroadcast("profile", { user: localPublic(u) });
      return Promise.resolve({ user: localPublic(u), token: S.token });
    }
    return apiFetch("/api/auth/register", { method: "POST", body: { name: name, username: username, password: password } })
      .then(function (d) { S.token = d.token; localStorage.setItem("pulse_token", d.token); return d; });
  }
  function apiDemoLogin() { return apiLogin("demo", "demo1234"); }
  function apiLogout() {
    if (serverMode() && S.token && S.token.indexOf("local-") !== 0) {
      return apiFetch("/api/auth/logout", { method: "POST" }).catch(function () {}).then(clearSession);
    }
    return Promise.resolve(clearSession());
  }
  function clearSession() {
    S.token = ""; S.me = null; S.convs = []; S.users = []; S.activeId = null;
    try { localStorage.removeItem("pulse_token"); localStorage.removeItem("pulse_local_me"); } catch (e) {}
    if (S.sse) { try { S.sse.close(); } catch (e) {} S.sse = null; }
    if (S.pollTimer) { clearInterval(S.pollTimer); S.pollTimer = null; }
  }
  function apiMe() {
    if (!serverMode()) {
      var db = localLoad(), u = localFind(db, localMeId());
      if (!u) return Promise.reject(new Error("Not logged in"));
      return Promise.resolve({ user: localPublic(u) });
    }
    return apiFetch("/api/me");
  }
  function apiUpdateMe(patch) {
    if (!serverMode()) {
      var db = localLoad(), u = localFind(db, localMeId());
      if (!u) return Promise.reject(new Error("Not logged in"));
      if (patch.newPassword) {
        if (u.password !== patch.currentPassword) return Promise.reject(new Error("Current password is wrong."));
        if (String(patch.newPassword).length < 6) return Promise.reject(new Error("New password must be at least 6 characters."));
        u.password = String(patch.newPassword);
      }
      ["name", "bio", "avatar", "color"].forEach(function (k) { if (patch[k] !== undefined) u[k] = patch[k]; });
      localSave(db); localBroadcast("profile", { user: localPublic(u) });
      return Promise.resolve({ user: localPublic(u) });
    }
    return apiFetch("/api/me", { method: "PATCH", body: patch });
  }
  function apiUsers(q) {
    if (!serverMode()) {
      var db = localLoad(), meId = localMeId(), ql = (q || "").toLowerCase();
      var list = db.users.filter(function (u) { return u.id !== meId; })
        .filter(function (u) { return !ql || u.name.toLowerCase().indexOf(ql) >= 0 || u.username.toLowerCase().indexOf(ql) >= 0; })
        .map(localPublic).sort(function (a, b) { return a.name.localeCompare(b.name); });
      return Promise.resolve(list);
    }
    return apiFetch("/api/users" + (q ? "?q=" + encodeURIComponent(q) : "")).then(function (d) { return d.users; });
  }
  function apiConversations() {
    if (!serverMode()) {
      var db = localLoad(), me = localFind(db, localMeId());
      if (!me) return Promise.resolve([]);
      var list = db.conversations.filter(function (c) { return c.memberIds.indexOf(me.id) >= 0; })
        .map(function (c) { return localConvView(db, c, me); })
        .sort(function (a, b) { return b.lastActivity - a.lastActivity; });
      return Promise.resolve(list);
    }
    return apiFetch("/api/conversations").then(function (d) { return d.conversations; });
  }
  function apiCreateConv(payload) {
    if (!serverMode()) {
      var db = localLoad(), me = localFind(db, localMeId());
      var ids = payload.memberIds || [payload.memberId];
      ids = ids.filter(function (id) { return id !== me.id && localFind(db, id); });
      ids = [me.id].concat(ids.filter(function (x, i, a) { return a.indexOf(x) === i; }));
      if (ids.length < 2) return Promise.reject(new Error("Pick at least one person."));
      if (ids.length === 2) {
        var ex = db.conversations.filter(function (c) { return c.type === "dm" && c.memberIds.length === 2 && c.memberIds.indexOf(me.id) >= 0 && c.memberIds.indexOf(ids[1]) >= 0; })[0];
        if (ex) return Promise.resolve(localConvView(db, ex, me));
      }
      var c = { id: uid("c"), type: ids.length > 2 ? "group" : "dm", memberIds: ids,
                name: ids.length > 2 ? (payload.name || "Group chat") : "", createdBy: me.id, createdAt: Date.now() };
      db.conversations.push(c); localSave(db); localBroadcast("conversation", { conversationId: c.id });
      return Promise.resolve(localConvView(db, c, me));
    }
    return apiFetch("/api/conversations", { method: "POST", body: payload }).then(function (d) { return d.conversation; });
  }
  function apiMessages(convId) {
    if (!serverMode()) {
      var db = localLoad(), me = localFind(db, localMeId());
      var msgs = db.messages.filter(function (m) { return m.convId === convId; })
        .sort(function (a, b) { return a.ts - b.ts || (a.id < b.id ? -1 : 1); });
      var c = db.conversations.filter(function (x) { return x.id === convId; })[0];
      return Promise.resolve({ messages: msgs, conversation: c ? localConvView(db, c, me) : null });
    }
    return apiFetch("/api/conversations/" + encodeURIComponent(convId) + "/messages");
  }
  function localMsgAction(msgId, fn) {
    var db = localLoad(), me = localFind(db, localMeId());
    var m = db.messages.filter(function (x) { return x.id === msgId; })[0];
    if (!m) return Promise.reject(new Error("Message not found."));
    var c = db.conversations.filter(function (x) { return x.id === m.convId; })[0];
    var result = fn(db, me, m, c);
    localSave(db);
    return result;
  }
  function apiSend(convId, text, attachments, replyTo) {
    if (!serverMode()) {
      var db = localLoad(), me = localFind(db, localMeId());
      var c = db.conversations.filter(function (x) { return x.id === convId; })[0];
      if (!c || c.memberIds.indexOf(me.id) < 0) return Promise.reject(new Error("Conversation not found."));
      if (!text.trim() && !(attachments || []).length) return Promise.reject(new Error("Write a message first."));
      var m = { id: uid("m"), convId: convId, senderId: me.id, text: text.trim(), ts: Date.now(),
                editedAt: null, deleted: false, reactions: {}, replyTo: replyTo || null, attachments: attachments || [] };
      db.messages.push(m);
      db.reads[me.id] = db.reads[me.id] || {}; db.reads[me.id][convId] = m.ts;
      localSave(db);
      localBroadcast("message", { message: m, convId: convId });
      scheduleBotReply(db, c, me);
      return Promise.resolve(m);
    }
    return apiFetch("/api/conversations/" + encodeURIComponent(convId) + "/messages",
      { method: "POST", body: { text: text, attachments: attachments || [], replyTo: replyTo || null } })
      .then(function (d) { return d.message; });
  }
  function apiEdit(msgId, text) {
    if (!serverMode()) return localMsgAction(msgId, function (db, me, m) {
      if (m.senderId !== me.id) throw new Error("You can only edit your own messages.");
      m.text = String(text).trim().slice(0, 4000); m.editedAt = Date.now();
      localBroadcast("message_updated", { message: m, convId: m.convId });
      return Promise.resolve(JSON.parse(JSON.stringify(m)));
    });
    return apiFetch("/api/messages/" + encodeURIComponent(msgId), { method: "PATCH", body: { text: text } }).then(function (d) { return d.message; });
  }
  function apiDelete(msgId) {
    if (!serverMode()) return localMsgAction(msgId, function (db, me, m, c) {
      if (m.senderId !== me.id && (!c || c.createdBy !== me.id)) throw new Error("You can only delete your own messages.");
      m.deleted = true; m.text = ""; m.attachments = []; m.reactions = {};
      localBroadcast("message_deleted", { message: m, convId: m.convId });
      return Promise.resolve(JSON.parse(JSON.stringify(m)));
    });
    return apiFetch("/api/messages/" + encodeURIComponent(msgId), { method: "DELETE" }).then(function (d) { return d.message; });
  }
  function apiReact(msgId, emoji) {
    if (!serverMode()) return localMsgAction(msgId, function (db, me, m) {
      m.reactions = m.reactions || {};
      var arr = m.reactions[emoji] || [];
      var i = arr.indexOf(me.id);
      if (i >= 0) arr.splice(i, 1); else arr.push(me.id);
      if (arr.length) m.reactions[emoji] = arr; else delete m.reactions[emoji];
      localBroadcast("message_updated", { message: m, convId: m.convId });
      return Promise.resolve(JSON.parse(JSON.stringify(m)));
    });
    return apiFetch("/api/messages/" + encodeURIComponent(msgId) + "/reaction", { method: "POST", body: { emoji: emoji } }).then(function (d) { return d.message; });
  }
  function apiMarkRead(convId) {
    if (!serverMode()) {
      var db = localLoad(), meId = localMeId();
      db.reads[meId] = db.reads[meId] || {}; db.reads[meId][convId] = Date.now();
      localSave(db); localBroadcast("read", { convId: convId, userId: meId });
      return Promise.resolve({});
    }
    return apiFetch("/api/conversations/" + encodeURIComponent(convId) + "/read", { method: "POST", body: {} }).catch(function () { return {}; });
  }
  function apiTyping(convId) {
    if (!serverMode()) { localBroadcast("typing", { convId: convId, userId: localMeId() }); return Promise.resolve({}); }
    return apiFetch("/api/conversations/" + encodeURIComponent(convId) + "/typing", { method: "POST", body: {} }).catch(function () { return {}; });
  }
  function apiRename(convId, name) {
    if (!serverMode()) {
      var db = localLoad();
      var c = db.conversations.filter(function (x) { return x.id === convId; })[0];
      if (!c) return Promise.reject(new Error("Not found"));
      c.name = name; localSave(db); localBroadcast("conversation", { conversationId: convId });
      return Promise.resolve(localConvView(db, c, localFind(db, localMeId())));
    }
    return apiFetch("/api/conversations/" + encodeURIComponent(convId), { method: "PATCH", body: { name: name } }).then(function (d) { return d.conversation; });
  }
  function apiAddMember(convId, userId) {
    if (!serverMode()) {
      var db = localLoad();
      var c = db.conversations.filter(function (x) { return x.id === convId; })[0];
      if (!c) return Promise.reject(new Error("Not found"));
      if (c.memberIds.indexOf(userId) >= 0) return Promise.reject(new Error("They're already in this chat."));
      c.memberIds.push(userId);
      if (c.type === "dm") { c.type = "group"; c.name = c.name || "Group chat"; }
      localSave(db); localBroadcast("conversation", { conversationId: convId });
      return Promise.resolve(localConvView(db, c, localFind(db, localMeId())));
    }
    return apiFetch("/api/conversations/" + encodeURIComponent(convId) + "/members", { method: "POST", body: { memberId: userId } }).then(function (d) { return d.conversation; });
  }
  function apiDeleteConv(convId) {
    if (!serverMode()) {
      var db = localLoad(), me = localFind(db, localMeId());
      var c = db.conversations.filter(function (x) { return x.id === convId; })[0];
      if (!c) return Promise.resolve({});
      if (c.type === "group" && c.memberIds.length > 2 && c.createdBy === me.id) {
        db.conversations = db.conversations.filter(function (x) { return x.id !== convId; });
        db.messages = db.messages.filter(function (x) { return x.convId !== convId; });
      } else {
        c.memberIds = c.memberIds.filter(function (id) { return id !== me.id; });
        if (c.memberIds.length <= 1) {
          db.conversations = db.conversations.filter(function (x) { return x.id !== convId; });
          db.messages = db.messages.filter(function (x) { return x.convId !== convId; });
        }
      }
      localSave(db); localBroadcast("conversation", { conversationId: convId });
      return Promise.resolve({});
    }
    return apiFetch("/api/conversations/" + encodeURIComponent(convId), { method: "DELETE" });
  }

  /* ---------------- rendering ---------------- */
  function avatarHTML(opts) {
    // opts: {name, color, emoji, size, online(null=hide dot), group}
    var label = opts.emoji && opts.emoji.trim() ? esc(opts.emoji) : esc(initials(opts.name));
    var bg = opts.group ? "var(--grad)" : (opts.color || PALETTE[0]);
    var dot = opts.online === null || opts.online === undefined ? "" :
      '<span class="presence' + (opts.online ? "" : " offline") + '"></span>';
    return '<span class="avatar ' + (opts.size || "") + '" style="background:' + esc(bg) + '">' + label + dot + "</span>";
  }
  function convAvatarHTML(c, size) {
    if (c.type === "group") return avatarHTML({ name: c.name, group: true, size: size, online: null });
    var other = (c.members || []).filter(function (u) { return u.id !== (S.me && S.me.id); })[0] ||
                { name: c.name, color: PALETTE[0], avatar: c.avatar, online: false };
    return avatarHTML({ name: other.name, color: other.color, emoji: other.avatar || c.avatar, size: size, online: !!other.online });
  }
  function renderMyBits() {
    if (!S.me) return;
    var a = avatarHTML({ name: S.me.name, color: S.me.color, emoji: S.me.avatar, size: "small", online: true });
    $("#myAvatar").outerHTML = a.replace('class="avatar', 'id="myAvatar" class="avatar');
    var f = avatarHTML({ name: S.me.name, color: S.me.color, emoji: S.me.avatar, size: "small", online: null });
    $("#footAvatar").outerHTML = f.replace('class="avatar', 'id="footAvatar" class="avatar');
    $("#footName").textContent = S.me.name;
    $("#footUsername").textContent = "@" + S.me.username;
  }
  function updateTitleBadge() {
    if (S.muted) { document.title = "Pulse Chat"; return; }
    var total = S.convs.reduce(function (n, c) { return n + (c.unreadCount || 0); }, 0);
    document.title = total ? "(" + total + ") Pulse Chat" : "Pulse Chat";
  }
  function renderConversations() {
    if (!S.me) return;
    var q = ($("#convSearch").value || "").toLowerCase().trim();
    var list = S.convs.filter(function (c) {
      return !q || c.name.toLowerCase().indexOf(q) >= 0 || (c.preview || "").toLowerCase().indexOf(q) >= 0;
    });
    var box = $("#convList");
    if (!list.length) {
      box.innerHTML = '<div class="empty-list"><b>No conversations yet</b><br>' +
        (q ? "Nothing matches “" + esc(q) + "”." : "Tap New chat above to start your first conversation.") + "</div>";
      updateTitleBadge(); return;
    }
    box.innerHTML = list.map(function (c) {
      var typing = typingUsers(c.id);
      var preview = typing.length ? (c.type === "group" ? typing[0].name.split(" ")[0] + " is typing…" : "typing…") : c.preview;
      var mine = c.lastMessage && S.me && c.lastMessage.senderId === S.me.id && !c.lastMessage.deleted;
      var ticks = mine && c.type === "dm" ? '<span class="ticks' + (isReadByOthers(c, c.lastMessage) ? " read" : "") + '">✓✓&nbsp;</span>' : "";
      return '<button type="button" class="conv-item' + (c.id === S.activeId ? " active" : "") + '" data-conv="' + esc(c.id) + '" role="listitem">' +
        convAvatarHTML(c) +
        '<span class="conv-meta"><span class="conv-top"><span class="conv-name">' + esc(c.name) + "</span>" +
        '<span class="conv-time' + (c.unreadCount ? " unread" : "") + '">' + (c.lastMessage ? timeFmt(c.lastMessage.ts) : "") + "</span></span>" +
        '<span class="conv-preview' + (typing.length ? " typing" : "") + '">' + ticks + esc(preview || "No messages yet") + "</span></span>" +
        (c.unreadCount ? '<span class="unread-badge">' + c.unreadCount + "</span>" : "") +
        "</button>";
    }).join("");
    updateTitleBadge();
  }
  function isReadByOthers(c, msg) {
    if (!c || !msg || !S.me) return false;
    var reads = c.memberReads || {};
    return Object.keys(reads).some(function (id) { return id !== S.me.id && reads[id] >= msg.ts; });
  }
  function renderChatHead() {
    var c = activeConv();
    if (!c) return;
    $("#chatTitle").textContent = c.name;
    $("#chatAvatar").innerHTML = convAvatarHTML(c, "small");
    var typing = typingUsers(c.id);
    var st = $("#chatStatus");
    if (typing.length) {
      st.className = "online-t";
      st.textContent = typing.map(function (u) { return u.name.split(" ")[0]; }).join(", ") + " is typing…";
    } else if (c.type === "group") {
      st.className = "";
      st.textContent = (c.members || []).map(function (u) { return u.name.split(" ")[0]; }).join(", ");
    } else {
      var other = (c.members || []).filter(function (u) { return u.id !== S.me.id; })[0];
      st.className = other && other.online ? "online-t" : "";
      st.textContent = other ? lastSeenText(other) : "";
    }
  }
  function renderTypingBar() {
    var c = activeConv(), el = $("#typingBar");
    if (!c) { el.innerHTML = ""; return; }
    var typing = typingUsers(c.id);
    el.innerHTML = typing.length
      ? '<span class="typing-dots"><span></span><span></span><span></span></span><span>' +
        esc(typing.map(function (u) { return u.name.split(" ")[0]; }).join(", ")) + " typing…</span>" : "";
    renderChatHead();
  }
  function attachmentsHTML(msg, mine) {
    if (!msg.attachments || !msg.attachments.length) return "";
    return '<span class="msg-attachments">' + msg.attachments.map(function (a) {
      if (a.type && a.type.indexOf("image/") === 0) {
        return '<img src="' + esc(a.dataUrl) + '" data-full="' + esc(a.dataUrl) + '" alt="' + esc(a.name || "image") + '" loading="lazy">';
      }
      if (a.type && a.type.indexOf("audio/") === 0) {
        return '<audio controls src="' + esc(a.dataUrl) + '"></audio>';
      }
      return '<a class="file-chip" href="' + esc(a.dataUrl) + '" download="' + esc(a.name || "file") + '">↓ ' + esc(a.name || "file") + "</a>";
    }).join("") + "</span>";
  }
  function replyQuoteHTML(msg) {
    if (!msg.replyTo) return "";
    var orig = null;
    for (var i = 0; i < S.messages.length; i++) if (S.messages[i].id === msg.replyTo) { orig = S.messages[i]; break; }
    if (!orig) return '<div class="reply-quote"><b>Reply</b><span>Original message</span></div>';
    var sender = userById(orig.senderId);
    var label = orig.deleted ? "Message deleted" : (orig.text || (orig.attachments && orig.attachments.length ? "Attachment" : ""));
    return '<div class="reply-quote" data-scrollto="' + esc(orig.id) + '" title="Jump to original"><b>' +
      esc(sender ? sender.name : "Reply") + "</b><span>" + esc(label) + "</span></div>";
  }
  function reactionsHTML(msg) {
    var r = msg.reactions || {}, keys = Object.keys(r).filter(function (k) { return r[k] && r[k].length; });
    if (!keys.length) return "";
    return '<span class="reactions">' + keys.map(function (e) {
      var mine = S.me && r[e].indexOf(S.me.id) >= 0;
      return '<button type="button" class="reaction-chip' + (mine ? " mine" : "") + '" data-react="' + esc(e) + '" data-msg="' + esc(msg.id) + '" title="' + r[e].length + ' reaction(s)">' +
        esc(e) + " " + r[e].length + "</button>";
    }).join("") + "</span>";
  }
  function renderMessages(keepScroll) {
    var box = $("#messages");
    var nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 140;
    var c = activeConv();
    if (!S.messages.length) {
      box.innerHTML = '<div class="empty-chat" style="flex:1"><p>No messages here yet.<br>Say hello to <b>' + esc(c ? c.name : "them") + "</b> below.</p></div>";
      return;
    }
    var html = "", lastDay = "", prevSender = null, prevTs = 0;
    S.messages.forEach(function (msg, idx) {
      var day = dayLabel(msg.ts);
      if (day !== lastDay) { html += '<div class="day-divider">' + esc(day) + "</div>"; lastDay = day; prevSender = null; }
      var mine = S.me && msg.senderId === S.me.id;
      var sender = userById(msg.senderId);
      var grouped = prevSender === msg.senderId && (msg.ts - prevTs) < 5 * 60 * 1000;
      prevSender = msg.senderId; prevTs = msg.ts;
      var showSender = c && c.type === "group" && !mine && !grouped && sender;
      var body = "";
      if (msg.deleted) {
        body = '<span class="bubble deleted">This message was deleted</span>';
      } else if (!msg.text && msg.attachments && msg.attachments.length) {
        body = '<span class="bubble">' + attachmentsHTML(msg, mine) + "</span>";
      } else if (isEmojiOnly(msg.text || "") && !(msg.attachments || []).length) {
        body = '<span class="bubble emoji-only">' + esc(msg.text) + "</span>";
      } else {
        body = '<span class="bubble">' + replyQuoteHTML(msg) + attachmentsHTML(msg, mine) +
          '<span class="msg-text">' + linkify(esc(msg.text || "")).replace(/\n/g, "<br>") + "</span></span>";
      }
      if (msg.deleted) body = body.replace('class="bubble deleted"', 'class="bubble deleted"');
      var edited = msg.editedAt ? " · edited" : "";
      var ticks = mine && c && c.type === "dm" && !msg.deleted
        ? '<span class="ticks' + (isReadByOthers(c, msg) ? " read" : "") + '" title="' + (isReadByOthers(c, msg) ? "Read" : "Sent") + '">✓✓</span>' : "";
      var actions = msg.deleted ? "" :
        '<span class="msg-actions">' +
        '<button type="button" data-act="react" data-msg="' + esc(msg.id) + '" title="React">' + ICON_SMILE + "</button>" +
        '<button type="button" data-act="reply" data-msg="' + esc(msg.id) + '" title="Reply">' + ICON_REPLY + "</button>" +
        '<button type="button" data-act="menu" data-msg="' + esc(msg.id) + '" title="More actions">' + ICON_DOTS + "</button></span>";
      html += '<div class="msg-row' + (mine ? " me" : "") + (grouped ? " grouped" : "") + '" id="msg_' + esc(msg.id) + '">' +
        actions +
        '<span class="msg-stack">' +
        (showSender ? '<span class="msg-sender" style="color:var(--accent)">' + esc(sender.name) + "</span>" : "") +
        body + reactionsHTML(msg) +
        '<span class="msg-meta">' + ticks + "<span>" + timeFmt(msg.ts, true) + edited + "</span></span>" +
        "</span></div>";
    });
    box.innerHTML = html;
    if (!keepScroll || nearBottom) box.scrollTop = box.scrollHeight;
  }

  /* ---------------- data loading / events ---------------- */
  function refreshConversations() {
    return apiConversations().then(function (convs) {
      S.convs = convs;
      // merge fresh presence/members into the user cache
      convs.forEach(function (c) {
        (c.members || []).forEach(function (m) {
          if (S.me && m.id === S.me.id) return;
          var ex = userById(m.id);
          if (ex) { ex.online = m.online; ex.name = m.name; ex.avatar = m.avatar; ex.color = m.color; ex.lastSeen = m.lastSeen; }
          else S.users.push(m);
        });
      });
      renderConversations();
      if (S.activeId) renderChatHead();
      return convs;
    }).catch(function () { return S.convs; });
  }
  function refreshMessages(scrollToBottom) {
    if (!S.activeId) return Promise.resolve();
    var convId = S.activeId;
    return apiMessages(convId).then(function (d) {
      if (S.activeId !== convId) return;
      var had = S.messages.length;
      S.messages = d.messages || [];
      if (d.conversation) {
        for (var i = 0; i < S.convs.length; i++) if (S.convs[i].id === d.conversation.id) S.convs[i] = d.conversation;
      }
      renderMessages(!scrollToBottom && had > 0);
      renderConversations(); renderChatHead(); renderTypingBar();
    }).catch(function () {});
  }
  var refreshDeb = debounce(function () {
    refreshConversations().then(function () { if (S.activeId) refreshMessages(false); });
  }, 120);
  function openConversation(convId, opts) {
    opts = opts || {};
    S.activeId = convId;
    S.replyTo = null; S.pendingFiles = [];
    $("#replyBar").hidden = true; renderAttachTray();
    document.body.classList.add("chat-open");
    $("#emptyState").hidden = true;
    var cv = $("#chatView"); cv.hidden = false; cv.style.display = "flex";
    renderConversations();
    return refreshMessages(true).then(function () {
      var c = activeConv();
      if (c && c.unreadCount > 0) {
        apiMarkRead(convId).then(function () {
          var cc = activeConv(); if (cc) { cc.unreadCount = 0; cc.myLastRead = Date.now(); }
          renderConversations();
        });
      }
      if (!opts.keepFocus) { var t = $("#composerInput"); if (window.innerWidth > 760 && t) t.focus(); }
    });
  }
  function closeChatMobile() {
    document.body.classList.remove("chat-open");
    if (S.activeId) apiMarkRead(S.activeId).catch(function () {});
  }
  function notifyIncoming(msg, convId) {
    if (!S.me || msg.senderId === S.me.id || S.muted) return;
    var c = S.convs.filter(function (x) { return x.id === convId; })[0];
    var sender = userById(msg.senderId);
    var title = sender ? sender.name : (c ? c.name : "Pulse");
    var body = msg.deleted ? "Message deleted" : (msg.text || "Attachment");
    var isHere = convId === S.activeId && !document.hidden;
    if (!isHere && "Notification" in window && Notification.permission === "granted") {
      try {
        var n = new Notification(title, { body: body, icon: "/icons/icon-192.png", tag: "pulse-" + convId });
        n.onclick = function () { window.focus(); if (convId) openConversation(convId); };
      } catch (e) {}
    }
    if (!isHere) {
      toast(title + ": " + String(body).slice(0, 80), "Open", function () { openConversation(convId); });
    }
  }
  function handleEvent(ev, fromLocalBot) {
    if (!ev || !ev.type) return;
    var data = ev.data || {};
    switch (ev.type) {
      case "connected":
        S.sseOpen = true;
        if (data.onlineIds) {
          S.users.forEach(function (u) { u.online = data.onlineIds.indexOf(u.id) >= 0; });
        }
        renderConversations(); renderChatHead();
        break;
      case "presence": {
        var u = userById(data.userId);
        if (u) { u.online = !!data.online; if (data.lastSeen) u.lastSeen = data.lastSeen; }
        renderConversations(); renderChatHead();
        break;
      }
      case "typing":
        if (S.me && data.userId === S.me.id) return;
        S.typing[data.convId] = S.typing[data.convId] || {};
        S.typing[data.convId][data.userId] = Date.now() + 3500;
        renderTypingBar(); renderConversations();
        setTimeout(function () { renderTypingBar(); renderConversations(); }, 3600);
        break;
      case "message":
        if (data.message) {
          var isNewActive = data.message.convId === S.activeId &&
            !S.messages.some(function (m) { return m.id === data.message.id; });
          if (data.message.convId === S.activeId && isNewActive) {
            S.messages.push(data.message);
            S.messages.sort(function (a, b) { return a.ts - b.ts; });
            renderMessages(data.message.senderId === S.me.id);
          }
          if (data.message.senderId !== (S.me && S.me.id) && data.message.convId !== S.activeId) {
            notifyIncoming(data.message, data.message.convId);
          }
        }
        refreshDeb();
        break;
      case "message_updated":
      case "message_deleted":
        if (data.message && data.message.convId === S.activeId) {
          var idx = -1;
          S.messages.forEach(function (m, i) { if (m.id === data.message.id) idx = i; });
          if (idx >= 0) S.messages[idx] = data.message; else S.messages.push(data.message);
          renderMessages(true);
        }
        refreshDeb();
        break;
      case "read":
        refreshConversations().then(function () { if (S.activeId === data.convId) renderMessages(true); });
        break;
      case "conversation":
        refreshDeb();
        break;
      case "conversation_deleted":
        if (S.activeId === data.conversationId) {
          S.activeId = null; S.messages = [];
          $("#chatView").hidden = true; $("#emptyState").hidden = false;
          document.body.classList.remove("chat-open");
        }
        refreshDeb();
        break;
      case "profile":
        if (data.user) {
          if (S.me && data.user.id === S.me.id) { S.me = data.user; renderMyBits(); }
          else {
            var ex2 = userById(data.user.id);
            if (ex2) Object.assign(ex2, data.user);
          }
          renderConversations(); renderChatHead();
        }
        break;
    }
  }
  function connectEvents() {
    if (!serverMode() || !S.me) return;
    if (S.sse) { try { S.sse.close(); } catch (e) {} }
    var url = "/api/events" + (S.token ? "?token=" + encodeURIComponent(S.token) : "");
    try {
      var es = new EventSource(url);
      S.sse = es;
      es.onmessage = function (e) {
        try { handleEvent(JSON.parse(e.data)); } catch (err) {}
      };
      es.onerror = function () {
        S.sseOpen = false;
        if (S.me && serverMode()) setTimeout(connectEvents, 4000);
      };
      es.onopen = function () { S.sseOpen = true; };
    } catch (e) { /* polling fallback below still runs */ }
    if (S.pollTimer) clearInterval(S.pollTimer);
    S.pollTimer = setInterval(function () {
      if (!S.me || document.hidden) return;
      if (S.sseOpen && S.sse && S.sse.readyState === 1) return; // SSE healthy (OPEN), skip polling
      refreshConversations().then(function () { if (S.activeId) refreshMessages(false); });
    }, 6000);
    if (S.bc) { try { S.bc.close(); } catch (e) {} S.bc = null; }
  }
  function connectLocal() {
    if (S.pollTimer) { clearInterval(S.pollTimer); S.pollTimer = null; }
    if (S.sse) { try { S.sse.close(); } catch (e) {} S.sse = null; }
    if ("BroadcastChannel" in window) {
      if (S.bc) try { S.bc.close(); } catch (e) {}
      S.bc = new BroadcastChannel("pulse-local-v1");
      S.bc.onmessage = function (e) { handleEvent(e.data, false); };
    }
    window.addEventListener("storage", function (e) {
      if (e.key === LOCAL_KEY) refreshDeb();
    });
  }

  /* ---------------- composer ---------------- */
  function autoGrow(ta) {
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 150) + "px";
  }
  function maybeSendTyping() {
    if (!S.activeId) return;
    var now = Date.now();
    if (now - S.lastTypingSent > 2500) { S.lastTypingSent = now; apiTyping(S.activeId); }
  }
  function setReply(msg) {
    S.replyTo = msg;
    if (!msg) { $("#replyBar").hidden = true; return; }
    var sender = userById(msg.senderId);
    $("#replyWho").textContent = "Replying to " + (sender ? sender.name : "message");
    $("#replyText").textContent = msg.deleted ? "Message deleted" : (msg.text || (msg.attachments && msg.attachments.length ? "Attachment" : ""));
    $("#replyBar").hidden = false;
  }
  function renderAttachTray() {
    var tray = $("#attachTray");
    if (!S.pendingFiles.length) { tray.hidden = true; tray.innerHTML = ""; return; }
    tray.hidden = false;
    tray.innerHTML = S.pendingFiles.map(function (f, i) {
      var inner = f.type && f.type.indexOf("image/") === 0
        ? '<img src="' + esc(f.dataUrl) + '" alt="">'
        : f.type && f.type.indexOf("audio/") === 0
          ? '<audio controls src="' + esc(f.dataUrl) + '"></audio>'
          : '<span class="fname">' + esc(f.name) + "</span>";
      return '<span class="attach-item">' + inner + '<button type="button" class="rm" data-rm="' + i + '" aria-label="Remove attachment">✕</button></span>';
    }).join("");
  }
  function sendCurrent() {
    var ta = $("#composerInput");
    var text = ta.value;
    if (!S.activeId) { toast("Pick a conversation first."); return; }
    if (!text.trim() && !S.pendingFiles.length) return;
    var btn = $("#sendBtn"); btn.disabled = true;
    var files = S.pendingFiles.slice();
    var replyId = S.replyTo ? S.replyTo.id : null;
    apiSend(S.activeId, text, files, replyId).then(function (msg) {
      ta.value = ""; autoGrow(ta);
      S.pendingFiles = []; renderAttachTray(); setReply(null);
      if (!S.messages.some(function (m) { return m.id === msg.id; })) {
        S.messages.push(msg); S.messages.sort(function (a, b) { return a.ts - b.ts; });
      }
      renderMessages(false);
      refreshConversations();
      btn.disabled = false; ta.focus();
    }).catch(function (err) {
      btn.disabled = false;
      toast(err.message || "Couldn't send. Check your connection and try again.");
    });
  }
  function readFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    var chain = Promise.resolve();
    files.forEach(function (file) {
      chain = chain.then(function () {
        if (S.pendingFiles.length >= 5) { toast("You can attach up to 5 files at once."); return; }
        if (file.size > 2.5 * 1024 * 1024) { toast("“" + file.name + "” is too big (max 2.5 MB)."); return; }
        return new Promise(function (resolve) {
          var reader = new FileReader();
          reader.onload = function () {
            S.pendingFiles.push({ name: file.name, type: file.type || "application/octet-stream",
                                  size: file.size, dataUrl: String(reader.result) });
            renderAttachTray(); resolve();
          };
          reader.onerror = function () { toast("Couldn't read “" + file.name + "”."); resolve(); };
          reader.readAsDataURL(file);
        });
      });
    });
    return chain;
  }
  function toggleRecording() {
    if (S.recording) { if (S.recorder) S.recorder.stop(); return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === "undefined") {
      toast("Voice notes aren’t supported in this browser. You can attach an audio file instead."); return;
    }
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      S.recChunks = [];
      var rec;
      try { rec = new MediaRecorder(stream); } catch (e) { toast("Microphone recording isn’t available here."); stream.getTracks().forEach(function (t) { t.stop(); }); return; }
      S.recorder = rec;
      rec.ondataavailable = function (e) { if (e.data && e.data.size) S.recChunks.push(e.data); };
      rec.onstop = function () {
        stream.getTracks().forEach(function (t) { t.stop(); });
        S.recording = false;
        var mb = $("#micBtn"); mb.classList.remove("recording"); mb.innerHTML = ICON_MIC; mb.style.background = "";
        $("#recIndicator").hidden = true;
        var type = rec.mimeType || "audio/webm";
        var blob = new Blob(S.recChunks, { type: type });
        if (blob.size > 2.5 * 1024 * 1024) { toast("That voice note is too long — try a shorter one."); return; }
        var reader = new FileReader();
        reader.onload = function () {
          S.pendingFiles.push({ name: "Voice note", type: type, size: blob.size, dataUrl: String(reader.result) });
          renderAttachTray(); toast("Voice note attached — press Send to deliver it");
        };
        reader.readAsDataURL(blob);
      };
      rec.start();
      S.recording = true;
      var mb2 = $("#micBtn"); mb2.classList.add("recording"); mb2.innerHTML = ICON_STOP;
      $("#recIndicator").hidden = false;
      toast("Recording… tap the stop button when you're done");
    }).catch(function () { toast("Microphone permission was denied."); });
  }
  function renderEmojiGrid() {
    $("#emojiGrid").innerHTML = EMOJIS.map(function (e) {
      return '<button type="button" data-emoji="' + esc(e) + '" aria-label="Insert ' + esc(e) + '">' + esc(e) + "</button>";
    }).join("");
  }
  function insertAtCursor(ta, text) {
    var start = ta.selectionStart || ta.value.length, end = ta.selectionEnd || ta.value.length;
    ta.value = ta.value.slice(0, start) + text + ta.value.slice(end);
    var pos = start + text.length;
    ta.setSelectionRange(pos, pos);
    ta.focus(); autoGrow(ta);
  }
  function toggleEmojiPanel(target, msgId) {
    S.emojiTarget = target || "composer";
    S.reactMsgId = msgId || null;
    var p = $("#emojiPanel");
    p.hidden = !p.hidden;
    if (!p.hidden) p.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  /* ---------------- message actions ---------------- */
  function findMsg(id) {
    for (var i = 0; i < S.messages.length; i++) if (S.messages[i].id === id) return S.messages[i];
    return null;
  }
  function closeContext() { $("#contextSheet").hidden = true; $("#contextSheet").innerHTML = ""; }
  function openMessageMenu(msgId) {
    var msg = findMsg(msgId); if (!msg) return;
    var sheet = $("#contextSheet");
    var mine = S.me && msg.senderId === S.me.id;
    sheet.innerHTML =
      '<div class="react-row">' + COMMON_REACTIONS.map(function (e) {
        var on = msg.reactions && msg.reactions[e] && msg.reactions[e].indexOf(S.me.id) >= 0;
        return '<button type="button" data-reactpick="' + esc(e) + '" style="' + (on ? "background:var(--panel2);border-radius:12px" : "") + '">' + esc(e) + "</button>";
      }).join("") + '<button type="button" data-act="more-reactions" title="All emoji">More</button></div>' +
      '<button type="button" data-act="reply">Reply</button>' +
      (mine ? '<button type="button" data-act="edit">Edit message</button>' : "") +
      '<button type="button" data-act="copy">Copy text</button>' +
      (mine ? '<button type="button" data-act="delete" class="danger">Delete message</button>' : "") +
      '<button type="button" data-act="close">Close</button>';
    sheet.hidden = false;
    sheet.dataset.msgId = msgId;
  }
  function doMessageAction(act, msgId) {
    var msg = findMsg(msgId); if (!msg) return;
    if (act === "react") { toggleEmojiPanel("react", msgId); return; }
    if (act === "reply") { setReply(msg); $("#composerInput").focus(); return; }
    if (act === "edit") {
      S.editingId = msgId; $("#editText").value = msg.text || "";
      openModal("#editModal"); setTimeout(function () { $("#editText").focus(); }, 60); return;
    }
    if (act === "copy") {
      var done = function () { toast("Copied to clipboard"); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(msg.text || "").then(done, done);
      else done();
      return;
    }
    if (act === "delete") {
      confirmDialog("Delete this message?", "It will be removed for everyone in this conversation. This can't be undone.")
        .then(function (ok) { if (!ok) return; apiDelete(msgId).then(function (m) {
          var i = S.messages.indexOf(msg); if (i >= 0) S.messages[i] = m;
          renderMessages(true); refreshConversations(); toast("Message deleted");
        }).catch(function (e) { toast(e.message); }); });
    }
  }
  function doReact(msgId, emoji) {
    apiReact(msgId, emoji).then(function (m) {
      for (var i = 0; i < S.messages.length; i++) if (S.messages[i].id === msgId) S.messages[i] = m;
      renderMessages(true);
    }).catch(function (e) { toast(e.message || "Couldn't react."); });
  }
  function scrollToMessage(msgId) {
    var el = document.getElementById("msg_" + msgId);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.remove("msg-flash"); void el.offsetWidth; el.classList.add("msg-flash");
  }

  /* ---------------- modals ---------------- */
  function openModal(sel) { $(sel).hidden = false; }
  function closeModalEl(el) { el.hidden = true; }
  function renderUserRows(container, users, opts) {
    opts = opts || {};
    if (!users.length) {
      container.innerHTML = '<p class="hint" style="text-align:center;padding:1.2rem">No people found. Pulse works best when friends join on this server too!</p>';
      return;
    }
    container.innerHTML = users.map(function (u) {
      var right = opts.selectable
        ? '<span class="check' + (S.groupSelected[u.id] ? " on" : "") + '">' + (S.groupSelected[u.id] ? "✓" : "") + "</span>"
        : '<span style="color:var(--accent);font-weight:700;font-size:.88rem">Chat →</span>';
      return '<button type="button" class="user-row" data-user="' + esc(u.id) + '">' +
        avatarHTML({ name: u.name, color: u.color, emoji: u.avatar, online: !!u.online }) +
        '<span class="meta"><b>' + esc(u.name) + '</b><span>@' + esc(u.username) + (u.bio ? " · " + esc(u.bio) : "") + (u.online ? " · online" : "") + "</span></span>" +
        right + "</button>";
    }).join("");
  }
  function loadUsersInto(container, q, opts) {
    return apiUsers(q).then(function (users) {
      S.users = users;
      renderUserRows(container, users, opts);
      return users;
    }).catch(function (e) {
      container.innerHTML = '<p class="hint" style="text-align:center;padding:1.2rem">' + esc(e.message || "Couldn't load people.") + "</p>";
      return [];
    });
  }
  function inviteLink() {
    return /^https?:$/.test(location.protocol) ? location.origin + "/app" : "";
  }
  function copyInviteLink() {
    var link = inviteLink();
    if (!link) {
      toast("You're in offline demo mode. Start the server (python3 server.py), open the app, then share that address.");
      return;
    }
    var done = function () { toast("Invite link copied — send it to a friend so they can create an account"); };
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = link; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); done(); }
      catch (e) { toast("Copy this link: " + link); }
      ta.remove();
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(link).then(done, fallback);
    } else fallback();
  }
  function openUsersModal() {
    openModal("#usersModal");
    var inv = $("#inviteLinkInput");
    if (inv) inv.value = inviteLink() || "Start the server, then share the app's address";
    $("#userSearch").value = "";
    loadUsersInto($("#userList"), "", {});
  }
  function openGroupModal() {
    S.groupSelected = {};
    $("#groupName").value = "";
    $("#groupSearch").value = "";
    openModal("#groupModal");
    loadUsersInto($("#groupUserList"), "", { selectable: true });
  }
  function renderInfoModal() {
    var c = activeConv();
    if (!c) return;
    var body = $("#infoBody");
    var members = c.members || [];
    var isGroup = c.type === "group";
    var othersToAdd = S.users.filter(function (u) { return (c.memberIds || []).indexOf(u.id) < 0; });
    var html = '<div style="text-align:center;margin-bottom:1rem">' +
      '<div style="display:inline-block">' + convAvatarHTML(c, "large").replace('class="avatar', 'class="avatar large') + "</div>" +
      "<h3 style=\"margin:.6rem 0 .2rem\">" + esc(c.name) + "</h3>" +
      '<p class="hint" style="margin:0">' + (isGroup ? members.length + " members" : esc((members.filter(function (u) { return S.me && u.id !== S.me.id; })[0] || {}).username ? "@" + members.filter(function (u) { return S.me && u.id !== S.me.id; })[0].username : "")) + "</p></div>";
    if (isGroup) {
      html += '<div class="field"><label for="renameInput">Group name</label><div style="display:flex;gap:.5rem"><input id="renameInput" type="text" maxlength="60" value="' + esc(c.name) + '" style="flex:1"><button class="btn btn-primary" id="renameBtn" type="button">Rename</button></div></div>';
    }
    html += "<h4 style=\"margin:1.1rem 0 .5rem\">People (" + members.length + ")</h4>" +
      members.map(function (u) {
        var isMe = S.me && u.id === S.me.id;
        return '<div class="member-row">' + avatarHTML({ name: u.name, color: u.color, emoji: u.avatar, size: "small", online: !!u.online }) +
          '<span class="meta"><b>' + esc(u.name) + (isMe ? " (you)" : "") + '</b><span>@' + esc(u.username) + (u.bio ? " · " + esc(u.bio) : "") + "</span></span>" +
          '<span class="hint">' + esc(isMe ? "" : lastSeenText(u)) + "</span></div>";
      }).join("");
    if (othersToAdd.length) {
      html += '<div class="field" style="margin-top:1rem"><label for="addMemberSelect">Add someone</label><div style="display:flex;gap:.5rem">' +
        '<select id="addMemberSelect" style="flex:1;padding:.65rem;border:1.5px solid var(--border);border-radius:12px;background:var(--panel)">' +
        othersToAdd.map(function (u) { return '<option value="' + esc(u.id) + '">' + esc(u.name) + " (@" + esc(u.username) + ")</option>"; }).join("") +
        '</select><button class="btn btn-primary" id="addMemberBtn" type="button">Add</button></div></div>';
    }
    var createdByMe = S.me && c.createdBy === S.me.id;
    var dangerLabel = !isGroup ? "Delete conversation" : (createdByMe ? "Delete group for everyone" : "Leave group");
    html += '<div class="danger-zone"><b>Conversation options</b><p class="hint">' +
      (isGroup ? (createdByMe ? "You created this group, so deleting removes it for everyone." : "Leaving removes you from the group. Others keep chatting.") :
        "Deleting removes this conversation from your account.") +
      '</p><button class="btn btn-danger" id="deleteConvBtn" type="button">' + dangerLabel + "</button></div>";
    body.innerHTML = html;
  }
  function openSearchModal() {
    openModal("#searchModal");
    $("#searchInInput").value = "";
    $("#searchResults").innerHTML = '<p class="hint" style="text-align:center;padding:1rem">Type above to search this conversation.</p>';
    setTimeout(function () { $("#searchInInput").focus(); }, 60);
  }
  function renderSearchResults(q) {
    var box = $("#searchResults");
    q = (q || "").trim().toLowerCase();
    if (!q) { box.innerHTML = '<p class="hint" style="text-align:center;padding:1rem">Type above to search this conversation.</p>'; return; }
    var hits = S.messages.filter(function (m) { return !m.deleted && (m.text || "").toLowerCase().indexOf(q) >= 0; });
    if (!hits.length) { box.innerHTML = '<p class="hint" style="text-align:center;padding:1rem">No messages match “' + esc(q) + "”.</p>"; return; }
    var rx = new RegExp("(" + q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")", "ig");
    box.innerHTML = hits.slice().reverse().map(function (m) {
      var sender = userById(m.senderId);
      var highlighted = esc(m.text || "").replace(rx, "<mark>$1</mark>");
      return '<button type="button" class="search-result" data-goto="' + esc(m.id) + '"><b>' +
        esc(sender ? sender.name : "") + "</b> · " + timeFmt(m.ts) + "<span>" + highlighted + "</span></button>";
    }).join("");
  }
  function fillProfileModal() {
    if (!S.me) return;
    $("#profileName").value = S.me.name;
    $("#profileUsername").value = "@" + S.me.username;
    $("#profileBio").value = S.me.bio || "";
    $("#profileNewPw").value = ""; $("#profileCurPw").value = ""; $("#profileCurPwField").hidden = true;
    S.profileColor = S.me.color || PALETTE[0];
    renderSwatches();
    updateProfilePreview();
    $("#muteSwitch").checked = S.muted;
    $("#notifSwitch").checked = ("Notification" in window) && Notification.permission === "granted";
    applyTheme(currentTheme());
  }
  function renderSwatches() {
    $("#colorSwatches").innerHTML = PALETTE.map(function (col) {
      return '<button type="button" class="swatch' + (col === S.profileColor ? " sel" : "") + '" data-color="' + col + '" style="background:' + col + '" aria-label="Avatar color ' + col + '"></button>';
    }).join("");
  }
  function updateProfilePreview() {
    var preview = avatarHTML({ name: $("#profileName").value || (S.me && S.me.name) || "?", color: S.profileColor, size: "large", online: null })
      .replace('class="avatar', 'id="profileAvatarPreview" class="avatar');
    var old = $("#profileAvatarPreview");
    if (old) old.outerHTML = preview;
  }

  /* ---------------- auth & app entry ---------------- */
  function setAuthMode(mode) {
    S.authMode = mode;
    $("#tabLogin").classList.toggle("active", mode === "login");
    $("#tabRegister").classList.toggle("active", mode === "register");
    $("#nameField").hidden = mode !== "register";
    $("#authName").required = mode === "register";
    $("#authTitle").textContent = mode === "register" ? "Create your account" : "Welcome back";
    $("#authSub").textContent = mode === "register" ? "One account for phone, tablet and desktop." : "Log in to pick up your conversations on any device.";
    $("#authSubmit").textContent = mode === "register" ? "Create account" : "Log in";
    $("#authPassword").setAttribute("autocomplete", mode === "register" ? "new-password" : "current-password");
    $("#authError").hidden = true;
  }
  function showAuthError(msg) {
    var el = $("#authError"); el.textContent = msg; el.hidden = false;
  }
  function showAuthView() {
    $("#appView").hidden = true;
    $("#authView").hidden = false;
  }
  function enterApp(user) {
    S.me = user;
    $("#authView").hidden = true;
    $("#appView").hidden = false;
    $("#offlineBanner").hidden = S.mode !== "local";
    renderMyBits();
    if (S.mode === "local") connectLocal(); else connectEvents();
    return apiUsers("").then(function () { return refreshConversations(); }).then(function (convs) {
      renderConversations();
      if (window.innerWidth > 840 && convs.length) openConversation(convs[0].id);
      return convs;
    }).catch(function () { renderConversations(); });
  }
  function doLogout() {
    apiLogout().then(function () { location.href = "/app"; });
  }

  /* ---------------- bindings ---------------- */
  function bindEvents() {
    function bind(sel, evt, fn) { var el = $(sel); if (el) el.addEventListener(evt, fn); }
    bind("#themeBtn", "click", function () {
      applyTheme(currentTheme() === "dark" ? "light" : "dark");
    });
    bind("#installBtnSide", "click", tryInstall);
    bind("#installBtnProfile", "click", tryInstall);
    bind("#myProfileBtn", "click", function () { fillProfileModal(); openModal("#profileModal"); });
    bind("#logoutBtn", "click", doLogout);
    bind("#logoutBtn2", "click", doLogout);

    bind("#convSearch", "input", debounce(function () { renderConversations(); }, 120));
    bind("#newChatBtn", "click", openUsersModal);
    bind("#emptyNewChatBtn", "click", openUsersModal);
    [["#inviteBtn", copyInviteLink], ["#copyInviteBtn", copyInviteLink]].forEach(function (pair) {
      var el = $(pair[0]); if (el) el.addEventListener("click", pair[1]);
    });
    var inviteInput = $("#inviteLinkInput");
    if (inviteInput) inviteInput.addEventListener("click", function (e) { e.target.select(); });
    bind("#convList", "click", function (e) {
      var b = e.target.closest("[data-conv]");
      if (b) openConversation(b.getAttribute("data-conv"));
    });
    bind("#backBtn", "click", closeChatMobile);
    function openInfo() {
      apiUsers("").then(function () { renderInfoModal(); openModal("#infoModal"); });
    }
    bind("#infoBtn", "click", openInfo);
    bind("#chatWhoBtn", "click", openInfo);
    bind("#searchInBtn", "click", openSearchModal);

    bind("#infoBody", "click", function (e) {
      var c = activeConv(); if (!c) return;
      if (e.target.id === "renameBtn") {
        var name = $("#renameInput").value.trim();
        if (!name) { toast("Group name can't be empty."); return; }
        apiRename(c.id, name).then(function () { renderInfoModal(); refreshConversations(); renderChatHead(); toast("Group renamed ✓"); })
          .catch(function (err) { toast(err.message); });
      }
      if (e.target.id === "addMemberBtn") {
        var uidAdd = $("#addMemberSelect").value;
        apiAddMember(c.id, uidAdd).then(function () { renderInfoModal(); refreshConversations(); toast("Person added ✓"); })
          .catch(function (err) { toast(err.message); });
      }
      if (e.target.id === "deleteConvBtn") {
        var isGroup = c.type === "group", mine = S.me && c.createdBy === S.me.id;
        var title = !isGroup ? "Delete this conversation?" : (mine ? "Delete this group?" : "Leave this group?");
        var text = !isGroup ? "This conversation will be removed. This can't be undone."
          : mine ? "The group and its messages will be deleted for everyone."
          : "You'll stop seeing this group's messages. Others keep chatting.";
        confirmDialog(title, text).then(function (ok) {
          if (!ok) return;
          apiDeleteConv(c.id).then(function () {
            $("#infoModal").hidden = true;
            S.activeId = null; S.messages = [];
            $("#chatView").hidden = true; $("#chatView").style.display = "";
            $("#emptyState").hidden = false;
            document.body.classList.remove("chat-open");
            refreshConversations(); toast("Done ✓");
          }).catch(function (err) { toast(err.message); });
        });
      }
    });

    bind("#searchInInput", "input", function (e) { renderSearchResults(e.target.value); });
    bind("#searchResults", "click", function (e) {
      var b = e.target.closest("[data-goto]");
      if (!b) return;
      $("#searchModal").hidden = true;
      setTimeout(function () { scrollToMessage(b.getAttribute("data-goto")); }, 80);
    });

    var ta = $("#composerInput");
    ta.addEventListener("input", function () { autoGrow(ta); maybeSendTyping(); });
    ta.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendCurrent(); }
    });
    bind("#sendBtn", "click", sendCurrent);
    bind("#cancelReplyBtn", "click", function () { setReply(null); });
    bind("#emojiBtn", "click", function () { toggleEmojiPanel("composer", null); });
    bind("#emojiPanel", "click", function (e) {
      var b = e.target.closest("[data-emoji]");
      if (!b) return;
      var em = b.getAttribute("data-emoji");
      if (S.emojiTarget === "react" && S.reactMsgId) {
        doReact(S.reactMsgId, em);
        $("#emojiPanel").hidden = true; S.reactMsgId = null;
      } else {
        insertAtCursor(ta, em);
      }
    });
    bind("#attachBtn", "click", function () { $("#fileInput").click(); });
    bind("#fileInput", "change", function (e) {
      readFiles(e.target.files).then(function () { e.target.value = ""; });
    });
    bind("#attachTray", "click", function (e) {
      var b = e.target.closest("[data-rm]");
      if (!b) return;
      S.pendingFiles.splice(parseInt(b.getAttribute("data-rm"), 10), 1);
      renderAttachTray();
    });
    bind("#micBtn", "click", toggleRecording);

    bind("#messages", "click", function (e) {
      var chip = e.target.closest("[data-react]");
      if (chip) { doReact(chip.getAttribute("data-msg"), chip.getAttribute("data-react")); return; }
      var actBtn = e.target.closest("[data-act]");
      if (actBtn) {
        var act = actBtn.getAttribute("data-act"), mid = actBtn.getAttribute("data-msg");
        if (act === "menu") openMessageMenu(mid);
        else doMessageAction(act, mid);
        return;
      }
      var img = e.target.closest("img[data-full]");
      if (img) {
        $("#lightboxImg").src = img.getAttribute("data-full");
        $("#lightbox").hidden = false;
        return;
      }
      var quote = e.target.closest(".reply-quote[data-scrollto]");
      if (quote) scrollToMessage(quote.getAttribute("data-scrollto"));
    });
    bind("#contextSheet", "click", function (e) {
      var sheet = $("#contextSheet"), mid = sheet.dataset.msgId;
      var pick = e.target.closest("[data-reactpick]");
      if (pick) { doReact(mid, pick.getAttribute("data-reactpick")); closeContext(); return; }
      var b = e.target.closest("[data-act]");
      if (!b) return;
      var act = b.getAttribute("data-act");
      if (act === "close") { closeContext(); return; }
      if (act === "more-reactions") { closeContext(); toggleEmojiPanel("react", mid); return; }
      closeContext(); doMessageAction(act, mid);
    });
    bind("#lightboxClose", "click", function () { $("#lightbox").hidden = true; });
    bind("#lightbox", "click", function (e) { if (e.target.id === "lightbox") $("#lightbox").hidden = true; });
    document.addEventListener("click", function (e) {
      var sheet = $("#contextSheet");
      if (!sheet.hidden && !e.target.closest("#contextSheet") && !e.target.closest("[data-act='menu']")) closeContext();
    });
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      closeContext();
      $("#lightbox").hidden = true;
      ["#usersModal", "#groupModal", "#profileModal", "#infoModal", "#searchModal", "#editModal"].forEach(function (sel) { $(sel).hidden = true; });
    });

    // generic modal close buttons + overlay clicks
    $$(".modal-close").forEach(function (b) {
      b.addEventListener("click", function () { var ov = b.closest(".modal-overlay"); if (ov) ov.hidden = true; });
    });
    $$(".modal-overlay").forEach(function (ov) {
      ov.addEventListener("click", function (e) { if (e.target === ov && ov.id !== "confirmModal") ov.hidden = true; });
    });
    bind("#confirmOk", "click", function () { closeConfirm(true); });
    bind("#confirmCancel", "click", function () { closeConfirm(false); });

    // new chat / group
    bind("#openGroupBtn", "click", function () { $("#usersModal").hidden = true; openGroupModal(); });
    bind("#userSearch", "input", debounce(function (e) { loadUsersInto($("#userList"), e.target.value.trim(), {}); }, 220));
    bind("#userList", "click", function (e) {
      var row = e.target.closest("[data-user]");
      if (!row) return;
      apiCreateConv({ memberId: row.getAttribute("data-user") }).then(function (conv) {
        $("#usersModal").hidden = true;
        return refreshConversations().then(function () { openConversation(conv.id); });
      }).catch(function (err) { toast(err.message); });
    });
    bind("#groupSearch", "input", debounce(function (e) { loadUsersInto($("#groupUserList"), e.target.value.trim(), { selectable: true }); }, 220));
    bind("#groupUserList", "click", function (e) {
      var row = e.target.closest("[data-user]");
      if (!row) return;
      var id = row.getAttribute("data-user");
      if (S.groupSelected[id]) delete S.groupSelected[id]; else S.groupSelected[id] = true;
      var q = $("#groupSearch").value.trim().toLowerCase();
      var list = S.users.filter(function (u) { return !q || u.name.toLowerCase().indexOf(q) >= 0 || u.username.toLowerCase().indexOf(q) >= 0; });
      renderUserRows($("#groupUserList"), list, { selectable: true });
    });
    bind("#createGroupBtn", "click", function () {
      var ids = Object.keys(S.groupSelected);
      if (!ids.length) { toast("Pick at least one person for the group."); return; }
      var name = $("#groupName").value.trim() || "Group chat";
      apiCreateConv({ memberIds: ids, name: name }).then(function (conv) {
        $("#groupModal").hidden = true;
        return refreshConversations().then(function () { openConversation(conv.id); });
      }).catch(function (err) { toast(err.message); });
    });

    // profile
    bind("#profileName", "input", updateProfilePreview);
    bind("#colorSwatches", "click", function (e) {
      var b = e.target.closest("[data-color]");
      if (!b) return;
      S.profileColor = b.getAttribute("data-color");
      renderSwatches(); updateProfilePreview();
    });
    bind("#profileNewPw", "input", function (e) {
      $("#profileCurPwField").hidden = !e.target.value;
    });
    bind("#profileForm", "submit", function (e) {
      e.preventDefault();
      var patch = {
        name: $("#profileName").value.trim(),
        bio: $("#profileBio").value.trim(),
        avatar: "",
        color: S.profileColor
      };
      if (!patch.name) { toast("Display name can't be empty."); return; }
      var newPw = $("#profileNewPw").value;
      if (newPw) { patch.currentPassword = $("#profileCurPw").value; patch.newPassword = newPw; }
      apiUpdateMe(patch).then(function (d) {
        S.me = d.user; renderMyBits(); renderConversations(); renderChatHead();
        $("#profileModal").hidden = true;
        toast("Profile saved ✓");
      }).catch(function (err) { toast(err.message || "Couldn't save profile."); });
    });
    bind("#themeSwitch", "change", function (e) { applyTheme(e.target.checked ? "dark" : "light"); });
    bind("#muteSwitch", "change", function (e) {
      S.muted = e.target.checked;
      try { localStorage.setItem("pulse_muted", S.muted ? "1" : "0"); } catch (err) {}
      updateTitleBadge();
      toast(S.muted ? "Notification badge muted" : "Notification badge on");
    });
    bind("#notifSwitch", "change", function (e) {
      if (!("Notification" in window)) { toast("This browser doesn't support notifications."); e.target.checked = false; return; }
      if (e.target.checked) {
        Notification.requestPermission().then(function (perm) {
          e.target.checked = perm === "granted";
          toast(perm === "granted" ? "Notifications on" : "Permission denied — enable notifications in your browser settings.");
        });
      } else {
        e.target.checked = "Notification" in window && Notification.permission === "granted";
        toast("To turn notifications fully off, block them in your browser’s site settings.");
      }
    });

    // edit modal
    bind("#saveEditBtn", "click", function () {
      var text = $("#editText").value.trim();
      if (!text) { toast("Message can't be empty."); return; }
      apiEdit(S.editingId, text).then(function (m) {
        for (var i = 0; i < S.messages.length; i++) if (S.messages[i].id === m.id) S.messages[i] = m;
        renderMessages(true); refreshConversations();
        $("#editModal").hidden = true; toast("Message edited ✓");
      }).catch(function (err) { toast(err.message); });
    });

    // auth
    bind("#tabLogin", "click", function () { setAuthMode("login"); });
    bind("#tabRegister", "click", function () { setAuthMode("register"); });
    bind("#authForm", "submit", function (e) {
      e.preventDefault();
      $("#authError").hidden = true;
      var username = $("#authUsername").value.trim();
      var password = $("#authPassword").value;
      var btn = $("#authSubmit"); btn.disabled = true;
      var name = $("#authName").value.trim();
      var p = S.authMode === "register"
        ? (name ? apiRegister(name, username, password) : Promise.reject(new Error("Please enter your display name.")))
        : apiLogin(username, password);
      p.then(function (d) { btn.disabled = false; return enterApp(d.user); })
        .catch(function (err) { btn.disabled = false; showAuthError(err.message || "Something went wrong."); });
    });
    bind("#demoBtn", "click", function () {
      $("#authError").hidden = true;
      apiDemoLogin().then(function (d) { return enterApp(d.user); })
        .catch(function (err) {
          showAuthError(err.message + " (Demo account: username “demo”, password “demo1234”.)");
        });
    });

    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && S.me) refreshConversations();
    });
  }

  /* ---------------- init ---------------- */
  function setServerStatus(ok) {
    var dot = $("#serverDot"), txt = $("#serverStatusText");
    if (dot) dot.className = "dot " + (ok ? "on" : "off");
    if (txt) txt.textContent = ok
      ? "Connected — chats sync across all your devices ✓"
      : "No server found — offline demo mode (saved on this device)";
  }
  function init() {
    var savedTheme = null;
    try { savedTheme = localStorage.getItem("pulse_theme"); } catch (e) {}
    applyTheme(savedTheme || (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
    renderEmojiGrid();
    bindEvents();
    setAuthMode("login");
    if (!("MediaRecorder" in window)) {
      var mic = $("#micBtn");
      if (mic) mic.title = "Voice notes need a browser with MediaRecorder — you can attach an audio file instead";
    }
    var params = new URLSearchParams(location.search);
    var wantDemo = params.get("demo") === "1";

    function startLocal() {
      S.mode = "local";
      setServerStatus(false);
      var meId = localMeId();
      if (meId) {
        return apiMe().then(function (d) { return enterApp(d.user); })
          .catch(function () { showAuthView(); return null; });
      }
      showAuthView();
      return Promise.resolve(null);
    }
    function maybeAutoDemo() {
      if (wantDemo && (!S.me || S.me.username !== "demo")) {
        try { history.replaceState({}, "", "/app"); } catch (e) {}
        apiDemoLogin().then(function (d) { return enterApp(d.user); }).catch(function () {});
      }
    }

    if (/^https?:$/.test(location.protocol)) {
      fetchWithTimeout(location.origin + "/api/health", 2200).then(function (res) {
        if (!res.ok) throw new Error("no api");
        S.mode = "server";
        setServerStatus(true);
        if (S.token) {
          return apiMe().then(function (d) { return enterApp(d.user); })
            .catch(function () { S.token = ""; try { localStorage.removeItem("pulse_token"); } catch (e) {} showAuthView(); maybeAutoDemo(); });
        }
        showAuthView(); maybeAutoDemo();
        return null;
      }).catch(function () {
        startLocal().then(maybeAutoDemo);
      });
    } else {
      startLocal().then(maybeAutoDemo);
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
