/* Pulse app — vanilla JS, no build step.
   Two transports behind one API surface:
   - "server" mode: talks to the Python Pulse server (REST + SSE), syncs across devices.
   - "local" mode:  fully offline on-device store in localStorage (+ BroadcastChannel across tabs),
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
  var ICON_PIN = '<svg ' + SVG_ATTRS + '><path d="M12 17v5"/><path d="M9 3h6l1 7 3 3H5l3-3 1-7Z"/></svg>';
  var ICON_BELL_OFF = '<svg ' + SVG_ATTRS + '><path d="M13.73 21a2 2 0 0 1-3.46 0"/><path d="M18.63 13A17.89 17.89 0 0 1 18 8"/><path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14"/><path d="M18 8a6 6 0 0 0-9.33-5"/><line x1="2" y1="2" x2="22" y2="22"/></svg>';
  var ICON_PHONE = '<svg ' + SVG_ATTRS + '><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg>';
  var ICON_VIDEO = '<svg ' + SVG_ATTRS + '><path d="m22 8-6 4 6 4V8Z"/><rect x="2" y="6" width="14" height="12" rx="2"/></svg>';
  var ICON_STOP = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2"/></svg>';
  var ICON_EDIT = '<svg ' + SVG_ATTRS + '><path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>';
  var ICON_CHECK = '<svg ' + SVG_ATTRS + '><path d="M20 6 9 17l-5-5"/></svg>';
  var ICON_SEND = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>';
  var COARSE_POINTER = !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
  // Track the *visible* viewport height (excludes the on-screen keyboard
  // and collapsing Safari bars on phones) so the composer is never
  // hidden behind the keyboard. CSS consumes it as --app-h.
  function syncAppHeight() {
    var vv = window.visualViewport;
    if (!vv) return;
    document.documentElement.style.setProperty("--app-h", vv.height + "px");
    var box = document.getElementById("messages");
    if (box && box.scrollHeight - box.scrollTop - box.clientHeight < 180) box.scrollTop = box.scrollHeight;
  }
  syncAppHeight();
  if (window.visualViewport) window.visualViewport.addEventListener("resize", syncAppHeight);
  window.addEventListener("orientationchange", function () { setTimeout(syncAppHeight, 350); });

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
    suppressClickUntil: 0,   // set after long-press so the trailing tap doesn't also fire
    groupSelected: {},       // userId -> true
    profileColor: "",
    authMode: "login",
    muted: localStorage.getItem("pulse_muted") === "1",
    showArchived: false,
    customEmoji: [],
    forwardedMsgId: null,
    call: null,            // active/outgoing call state
    incomingCall: null,    // pending incoming call {call, from, offer, ice: []}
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
    if (u.status === "invisible" && !(S.me && u.id === S.me.id)) return "Invisible";
    if (u.online) return u.status === "idle" ? "Idle" : u.status === "dnd" ? "Do not disturb" : "Active now";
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

  /* ---------------- local (offline, on-device) store ----------------
     Used only when no server is reachable. Starts empty: you create your
     own account on this device and chat with people you add. */
  var LOCAL_KEY = "pulse_local_db_v2";
  function localSeed() {
    return { users: [], conversations: [], messages: [], reads: {}, contactRequests: [], nicknames: {} };
  }
  function localLoad() {
    try {
      var raw = localStorage.getItem(LOCAL_KEY);
      if (raw) { var db = JSON.parse(raw); if (db && db.users) { if (!db.contactRequests) db.contactRequests = []; if (!db.nicknames) db.nicknames = {}; return db; } }
    } catch (e) {}
    var fresh = localSeed();
    try { localStorage.setItem(LOCAL_KEY, JSON.stringify(fresh)); } catch (e) {}
    return fresh;
  }
  function localSave(db) { try { localStorage.setItem(LOCAL_KEY, JSON.stringify(db)); } catch (e) {} }
  function localPublic(u) {
    return { id: u.id, username: u.username, name: u.name, bio: u.bio || "", pronouns: u.pronouns || "",
             color: u.color || PALETTE[0],
             avatar: u.avatar || "", online: !!u.online, status: u.status || "online", statusText: u.statusText || "",
             lastSeen: u.lastSeen || u.createdAt || 0, createdAt: u.createdAt || 0 };
  }
  function localSelf(u, db) {
    var v = localPublic(u); v.contactCode = u.contactCode || "";
    v.nicknames = (db && db.nicknames && db.nicknames[u.id]) ? Object.assign({}, db.nicknames[u.id]) : {};
    return v;
  }
  var CONTACT_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  function makeContactCode() {
    var raw = "";
    var buf = new Uint8Array(12);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(buf);
    else for (var i = 0; i < buf.length; i++) buf[i] = Math.floor(Math.random() * 256);
    for (var j = 0; j < 12; j++) raw += CONTACT_CODE_ALPHABET[buf[j] % 32];
    return raw.slice(0, 4) + "-" + raw.slice(4, 8) + "-" + raw.slice(8);
  }
  function normalizeContactCode(v) { return String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, ""); }
  function localEnsureCode(u) { if (!u.contactCode) { u.contactCode = makeContactCode(); return true; } return false; }
  function localContactIds(db, meId) {
    var ids = {};
    (db.contactRequests || []).forEach(function (r) {
      if (r.state !== "accepted") return;
      if (r.fromId === meId) ids[r.toId] = true; else if (r.toId === meId) ids[r.fromId] = true;
    });
    db.conversations.forEach(function (c) {
      if (c.type === "dm" && c.memberIds.indexOf(meId) >= 0) {
        c.memberIds.forEach(function (id) { if (id !== meId) ids[id] = true; });
      }
    });
    return Object.keys(ids);
  }
  function localContactsView(db, me) {
    var allowed = localContactIds(db, me.id);
    var contacts = db.users.filter(function (u) { return allowed.indexOf(u.id) >= 0; })
      .map(localPublic).sort(function (a, b) { return a.name.localeCompare(b.name); });
    function view(r) {
      var other = localFind(db, r.fromId === me.id ? r.toId : r.fromId);
      return { id: r.id, fromId: r.fromId, toId: r.toId, state: r.state, message: r.message || "",
               createdAt: r.createdAt, respondedAt: r.respondedAt || 0,
               user: other ? localPublic(other) : null };
    }
    var incoming = [], outgoing = [];
    (db.contactRequests || []).forEach(function (r) {
      if (r.state !== "pending") return;
      if (r.toId === me.id) incoming.push(view(r)); else if (r.fromId === me.id) outgoing.push(view(r));
    });
    incoming.sort(function (a, b) { return b.createdAt - a.createdAt; });
    outgoing.sort(function (a, b) { return b.createdAt - a.createdAt; });
    return { contacts: contacts, incoming: incoming, outgoing: outgoing };
  }
  function localConvView(db, c, me) {
    var members = c.memberIds.map(function (id) { return db.users.filter(function (u) { return u.id === id; })[0]; }).filter(Boolean);
    var msgs = db.messages.filter(function (m) { return m.convId === c.id; }).sort(function (a, b) { return a.ts - b.ts || (a.id < b.id ? -1 : 1); });
    var last = msgs[msgs.length - 1] || null;
    var readTs = (db.reads[me.id] || {})[c.id] || 0;
    var memberReads = {};
    c.memberIds.forEach(function (id) { memberReads[id] = ((db.reads[id] || {})[c.id] || 0); });
    var unread = msgs.filter(function (m) { return m.ts > readTs && m.senderId !== me.id && !m.deleted; }).length;
    var myNicks = (db.nicknames && db.nicknames[me.id]) || {};
    var name, avatar, otherId = null;
    if (c.type === "dm") {
      var other = members.filter(function (u) { return u.id !== me.id; })[0] || me;
      name = myNicks[other.id] || other.name; avatar = other.avatar || ""; otherId = other.id;
    } else { name = c.name || "Group chat"; avatar = ""; }
    var preview = "";
    if (last) {
      preview = last.deleted ? "Message deleted" : (last.attachments && last.attachments.length && !last.text ? "Attachment" : String(last.text || "").replace(/\n/g, " ").slice(0, 90));
      if (c.type === "group" && preview && !last.deleted) {
        var snd = db.users.filter(function (u) { return u.id === last.senderId; })[0];
        preview = (last.senderId === me.id ? "You" : (snd ? snd.name.split(" ")[0] : "")) + ": " + preview;
      }
    }
    var memberViews = members.map(function (u) {
      var v = localPublic(u);
      if (myNicks[u.id]) { v.nickname = myNicks[u.id]; v.name = myNicks[u.id]; }
      return v;
    });
    var myNicknames = {};
    c.memberIds.forEach(function (id) { if (myNicks[id]) myNicknames[id] = myNicks[id]; });
    return { id: c.id, type: c.type, name: name, avatar: avatar, otherId: otherId,
             memberIds: c.memberIds.slice(), members: memberViews, nicknames: myNicknames,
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
  /* ---------------- unified API (server or local) ---------------- */
  function serverMode() { return S.mode === "server"; }
  function apiLogin(username, password) {
    if (!serverMode()) {
      var db = localLoad(), u = localFind(db, null, username);
      if (!u || u.password !== password) return Promise.reject(new Error("Wrong username or password."));
      localEnsureCode(u); localSave(db);
      localStorage.setItem("pulse_local_me", u.id);
      S.token = "local-" + u.id;
      return Promise.resolve({ user: localSelf(u, db), token: S.token });
    }
    return apiFetch("/api/auth/login", { method: "POST", body: { username: username, password: password } })
      .then(function (d) { S.token = d.token; localStorage.setItem("pulse_token", d.token); return d; });
  }
  function apiRegister(name, username, password) {
    if (!serverMode()) {
      var db = localLoad();
      if (localFind(db, null, username)) return Promise.reject(new Error("That username is taken. Try another one."));
      if (password.length < 6) return Promise.reject(new Error("Password must be at least 6 characters."));
      var u = { id: uid("u"), username: username.trim(), name: name.trim(), avatar: "", bio: "", pronouns: "",
                color: PALETTE[db.users.length % PALETTE.length], password: password,
                online: false, lastSeen: Date.now(), createdAt: Date.now() };
      localEnsureCode(u);
      db.users.push(u); localSave(db);
      localStorage.setItem("pulse_local_me", u.id);
      S.token = "local-" + u.id;
      localBroadcast("profile", { user: localPublic(u) });
      return Promise.resolve({ user: localSelf(u, db), token: S.token });
    }
    return apiFetch("/api/auth/register", { method: "POST", body: { name: name, username: username, password: password } })
      .then(function (d) { S.token = d.token; localStorage.setItem("pulse_token", d.token); return d; });
  }
  function apiLogout() {
    if (serverMode() && S.token && S.token.indexOf("local-") !== 0) {
      return apiFetch("/api/auth/logout", { method: "POST" }).catch(function () {}).then(clearSession);
    }
    return Promise.resolve(clearSession());
  }
  function clearSession() {
    S.token = ""; S.me = null; S.convs = []; S.users = []; S.activeId = null;
    S.contactCode = ""; S.contactsData = null; S.profileAvatarData = ""; S.nicknames = {};
    var cb = document.getElementById("contactBadge"); if (cb) { cb.hidden = true; cb.textContent = "0"; }
    try { localStorage.removeItem("pulse_token"); localStorage.removeItem("pulse_local_me"); } catch (e) {}
    if (S.sse) { try { S.sse.close(); } catch (e) {} S.sse = null; }
    if (S.pollTimer) { clearInterval(S.pollTimer); S.pollTimer = null; }
  }
  function apiMe() {
    if (!serverMode()) {
      var db = localLoad(), u = localFind(db, localMeId());
      if (!u) return Promise.reject(new Error("Not logged in"));
      if (localEnsureCode(u)) localSave(db);
      return Promise.resolve({ user: localSelf(u, db) });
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
      if (patch.avatar !== undefined) {
        var av = String(patch.avatar || "");
        if (av.indexOf("data:image/") === 0 && av.length > 400000) return Promise.reject(new Error("That profile picture is too large. Try a smaller photo."));
        u.avatar = av.indexOf("data:image/") === 0 ? av : av.slice(0, 8);
      }
      ["name", "bio", "pronouns", "color", "status", "statusText"].forEach(function (k) { if (patch[k] !== undefined) u[k] = patch[k]; });
      localEnsureCode(u);
      localSave(db); localBroadcast("profile", { user: localPublic(u) });
      return Promise.resolve({ user: localSelf(u, db) });
    }
    return apiFetch("/api/me", { method: "PATCH", body: patch });
  }
  function apiUsers(q) {
    if (!serverMode()) {
      var db = localLoad(), meId = localMeId(), ql = (q || "").toLowerCase();
      var allowed = localContactIds(db, meId);
      var list = db.users.filter(function (u) { return allowed.indexOf(u.id) >= 0; })
        .filter(function (u) { return !ql || u.name.toLowerCase().indexOf(ql) >= 0 || u.username.toLowerCase().indexOf(ql) >= 0; })
        .map(localPublic).sort(function (a, b) { return a.name.localeCompare(b.name); });
      return Promise.resolve(list);
    }
    return apiFetch("/api/users" + (q ? "?q=" + encodeURIComponent(q) : "")).then(function (d) { return d.users; });
  }
  function localGetOrCreateDm(db, aId, bId) {
    var ex = db.conversations.filter(function (c) { return c.type === "dm" && c.memberIds.length === 2 && c.memberIds.indexOf(aId) >= 0 && c.memberIds.indexOf(bId) >= 0; })[0];
    if (ex) return ex;
    var c = { id: uid("c"), type: "dm", memberIds: [aId, bId], name: "", createdBy: aId, createdAt: Date.now() };
    db.conversations.push(c);
    return c;
  }
  function apiContacts() {
    if (!serverMode()) {
      var db = localLoad(), me = localFind(db, localMeId());
      if (!me) return Promise.resolve({ contacts: [], incoming: [], outgoing: [] });
      localEnsureCode(me); localSave(db);
      return Promise.resolve(localContactsView(db, me));
    }
    return apiFetch("/api/contacts");
  }
  function apiRequestByCode(code, message) {
    if (!serverMode()) {
      var db = localLoad(), me = localFind(db, localMeId());
      if (!me) return Promise.reject(new Error("Not logged in"));
      if (!db.contactRequests) db.contactRequests = [];
      var norm = normalizeContactCode(code);
      var target = db.users.filter(function (u) { return u.id !== me.id && normalizeContactCode(u.contactCode || "") === norm && norm.length >= 8; })[0];
      if (!target) return Promise.reject(new Error("No account matches that code. Check it with your friend and try again."));
      if (localContactIds(db, me.id).indexOf(target.id) >= 0) {
        var conv = localGetOrCreateDm(db, me.id, target.id); localSave(db);
        return Promise.resolve({ status: "accepted", user: localPublic(target), conversation: localConvView(db, conv, me) });
      }
      var pair = db.contactRequests.filter(function (r) {
        return (r.fromId === me.id && r.toId === target.id) || (r.fromId === target.id && r.toId === me.id);
      });
      var pendingOut = pair.filter(function (r) { return r.state === "pending" && r.fromId === me.id; })[0];
      if (pendingOut) return Promise.resolve({ status: "pending", user: localPublic(target) });
      var pendingIn = pair.filter(function (r) { return r.state === "pending" && r.toId === me.id; })[0];
      if (pendingIn) {
        pendingIn.state = "accepted"; pendingIn.respondedAt = Date.now();
        var conv2 = localGetOrCreateDm(db, me.id, target.id); localSave(db);
        localBroadcast("contact_accepted", { requestId: pendingIn.id, conversationId: conv2.id });
        return Promise.resolve({ status: "accepted", user: localPublic(target), conversation: localConvView(db, conv2, me) });
      }
      var declined = pair.filter(function (r) { return r.state === "declined" && r.fromId === me.id; })[0];
      if (declined && Date.now() - (declined.respondedAt || 0) < 30 * 24 * 3600 * 1000) {
        return Promise.reject(new Error("They declined your request. If that was a mistake, ask them for a fresh code."));
      }
      var req = declined || { id: uid("cr"), fromId: me.id, toId: target.id, createdAt: Date.now() };
      req.state = "pending"; req.message = String(message || "").slice(0, 140);
      req.createdAt = Date.now(); req.respondedAt = 0;
      if (!declined) db.contactRequests.push(req);
      localSave(db);
      localBroadcast("contact_request", { requestId: req.id, fromId: me.id, toId: target.id });
      return Promise.resolve({ status: "pending", user: localPublic(target) });
    }
    return apiFetch("/api/contacts/by-code", { method: "POST", body: { code: code, message: message || "" } });
  }
  function apiRespondContact(requestId, accept) {
    if (!serverMode()) {
      var db = localLoad(), me = localFind(db, localMeId());
      var req = (db.contactRequests || []).filter(function (r) { return r.id === requestId; })[0];
      if (!me || !req || req.toId !== me.id || req.state !== "pending") return Promise.reject(new Error("That request no longer exists."));
      req.respondedAt = Date.now();
      if (accept) {
        req.state = "accepted";
        var conv = localGetOrCreateDm(db, req.fromId, req.toId); localSave(db);
        localBroadcast("contact_accepted", { requestId: req.id, conversationId: conv.id });
        return Promise.resolve({ status: "accepted", conversation: localConvView(db, conv, me) });
      }
      req.state = "declined"; localSave(db);
      localBroadcast("contact_declined", { requestId: req.id, fromId: req.fromId, toId: req.toId });
      return Promise.resolve({ status: "declined" });
    }
    return apiFetch("/api/contacts/" + encodeURIComponent(requestId) + "/" + (accept ? "accept" : "decline"), { method: "POST", body: {} });
  }
  function apiResetContactCode() {
    if (!serverMode()) {
      var db = localLoad(), me = localFind(db, localMeId());
      if (!me) return Promise.reject(new Error("Not logged in"));
      me.contactCode = makeContactCode(); localSave(db);
      return Promise.resolve({ contactCode: me.contactCode, user: localSelf(me) });
    }
    return apiFetch("/api/me/contact-code/reset", { method: "POST", body: {} });
  }
  function apiSetNickname(userId, name) {
    var nick = String(name || "").trim().slice(0, 40);
    if (!serverMode()) {
      var db = localLoad(), me = localFind(db, localMeId());
      var target = localFind(db, userId);
      if (!me || !target || target.id === me.id) return Promise.reject(new Error("Pick a person to name."));
      if (!db.nicknames) db.nicknames = {};
      if (!db.nicknames[me.id]) db.nicknames[me.id] = {};
      if (nick) db.nicknames[me.id][target.id] = nick; else delete db.nicknames[me.id][target.id];
      localSave(db);
      localBroadcast("nicknames", { userId: target.id, name: nick, nicknames: Object.assign({}, db.nicknames[me.id]) });
      return Promise.resolve({ nicknames: Object.assign({}, db.nicknames[me.id]), userId: target.id, name: nick });
    }
    return apiFetch("/api/nicknames", { method: "POST", body: { userId: userId, name: nick } });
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
      var allowedIds = localContactIds(db, me.id);
      if (ids.some(function (id) { return id !== me.id && allowedIds.indexOf(id) < 0; })) {
        return Promise.reject(new Error("You can only start chats with approved contacts. Ask them for their Pulse code (New chat → Add by code) first."));
      }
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
      return Promise.resolve(m);
    }
    return apiFetch("/api/conversations/" + encodeURIComponent(convId) + "/messages",
      { method: "POST", body: { text: text, attachments: attachments || [], replyTo: replyTo || null } })
      .then(function (d) { return d.message; });
  }
  function apiEdit(msgId, text) {
    if (!serverMode()) return localMsgAction(msgId, function (db, me, m) {
      if (m.senderId !== me.id) throw new Error("You can only edit your own messages.");
      if (m.poll || !String(m.text || "").trim()) throw new Error("Only messages with text can be edited.");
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
      if (localContactIds(db, localMeId()).indexOf(userId) < 0) return Promise.reject(new Error("Only your approved contacts can be added. Ask them for their Pulse code first."));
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

  /* ----- v1.1 features (server mode; local mode shows a notice) ----- */
  function serverOnly() { return Promise.reject(new Error("That needs the Pulse server running (python3 server.py).")); }
  function apiPref(convId, patch) {
    if (!serverMode()) return serverOnly();
    return apiFetch("/api/conversations/" + encodeURIComponent(convId), { method: "PATCH", body: patch })
      .then(function (d) { return d.conversation; });
  }
  function apiPinMessage(convId, msgId) {
    if (!serverMode()) return serverOnly();
    return apiFetch("/api/conversations/" + encodeURIComponent(convId) + "/pin", { method: "POST", body: { messageId: msgId || null } })
      .then(function (d) { return d.conversation; });
  }
  function apiKick(convId, userId) {
    if (!serverMode()) return serverOnly();
    return apiFetch("/api/conversations/" + encodeURIComponent(convId) + "/kick", { method: "POST", body: { memberId: userId } })
      .then(function (d) { return d.conversation; });
  }
  function apiPoll(convId, question, options) {
    if (!serverMode()) return serverOnly();
    return apiFetch("/api/conversations/" + encodeURIComponent(convId) + "/polls", { method: "POST", body: { question: question, options: options } })
      .then(function (d) { return d.message; });
  }
  function apiVote(msgId, idx) {
    if (!serverMode()) return serverOnly();
    return apiFetch("/api/messages/" + encodeURIComponent(msgId) + "/vote", { method: "POST", body: { optionIndex: idx } })
      .then(function (d) { return d.message; });
  }
  function apiForward(msgId, convId) {
    if (!serverMode()) return serverOnly();
    return apiFetch("/api/messages/" + encodeURIComponent(msgId) + "/forward", { method: "POST", body: { convId: convId } })
      .then(function (d) { return d.message; });
  }
  function apiSaveToggle(msgId) {
    if (!serverMode()) return serverOnly();
    return apiFetch("/api/messages/" + encodeURIComponent(msgId) + "/save", { method: "POST", body: {} });
  }
  function apiSaved() {
    if (!serverMode()) return serverOnly();
    return apiFetch("/api/saved").then(function (d) { return d.items; });
  }
  function apiEmojiList() {
    if (!serverMode()) return Promise.resolve([]);
    return apiFetch("/api/emoji").then(function (d) { return d.emojis || []; });
  }
  function apiEmojiAdd(name, dataUrl) {
    if (!serverMode()) return serverOnly();
    return apiFetch("/api/emoji", { method: "POST", body: { name: name, dataUrl: dataUrl } }).then(function (d) { return d.emoji; });
  }
  function apiEmojiDelete(id) {
    if (!serverMode()) return serverOnly();
    return apiFetch("/api/emoji/" + encodeURIComponent(id), { method: "DELETE" });
  }
  function loadCustomEmoji() {
    if (!serverMode()) return;
    apiEmojiList().then(function (list) {
      S.customEmoji = list;
      renderEmojiGrid();
    }).catch(function () {});
  }
  function customEmojiByName(name) {
    return (S.customEmoji || []).filter(function (e) { return e.name === name; })[0] || null;
  }
  function emojiTokenHTML(token) {
    var m = /^:([a-z0-9_]{2,24}):$/.exec(token || "");
    if (m) {
      var ce = customEmojiByName(m[1]);
      if (ce) return '<img class="custemoji" src="' + esc(ce.dataUrl) + '" alt=":' + esc(ce.name) + ':" title=":' + esc(ce.name) + ':">';
    }
    return esc(token);
  }
  function apiJoinCode(code) {
    if (!serverMode()) return serverOnly();
    return apiFetch("/api/join", { method: "POST", body: { code: code } }).then(function (d) { return d.conversation; });
  }
  function apiGroupPhoto(convId, dataUrl) {
    if (!serverMode()) return serverOnly();
    return apiFetch("/api/conversations/" + encodeURIComponent(convId), { method: "PATCH", body: { photo: dataUrl } })
      .then(function (d) { return d.conversation; });
  }
  function apiCallStart(calleeId, convId, kind) {
    if (!serverMode()) return serverOnly();
    return apiFetch("/api/calls", { method: "POST", body: { calleeId: calleeId, convId: convId, kind: kind } })
      .then(function (d) { return d.call; });
  }
  function apiCallSignal(callId, signal) {
    if (!serverMode() || !callId) return Promise.resolve({});
    return apiFetch("/api/calls/" + encodeURIComponent(callId) + "/signal", { method: "POST", body: { signal: signal } }).catch(function () { return {}; });
  }
  function apiCallAction(callId, action) {
    if (!serverMode() || !callId) return Promise.resolve({});
    return apiFetch("/api/calls/" + encodeURIComponent(callId) + "/" + action, { method: "POST", body: {} }).catch(function () { return {}; });
  }

  function urlB64ToUint8Array(base64String) {
    var padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    var base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    var raw = atob(base64);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  function apiPushSubscribe() {
    if (!serverMode()) return Promise.reject(new Error("Push needs the server running over HTTPS (or localhost)."));
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      return Promise.reject(new Error("This browser doesn't support push here — open Pulse over HTTPS (or on localhost) in Chrome/Edge/Safari."));
    }
    return apiFetch("/api/push/vapid-public-key").then(function (d) {
      if (!d.publicKey) throw new Error("Push isn't configured on this server.");
      return Notification.requestPermission().then(function (perm) {
        if (perm !== "granted") throw new Error("Notifications were not allowed.");
        return navigator.serviceWorker.ready.then(function (reg) {
          return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(d.publicKey) });
        });
      }).then(function (sub) {
        var json = sub.toJSON();
        return apiFetch("/api/push/subscribe", { method: "POST", body: json }).then(function () { return sub; });
      });
    });
  }
  function maybeEnablePushSilent() {
    if (!serverMode() || !("Notification" in window) || Notification.permission !== "granted") return;
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
    navigator.serviceWorker.ready.then(function (reg) {
      return reg.pushManager.getSubscription();
    }).then(function (sub) {
      if (sub) return apiFetch("/api/push/subscribe", { method: "POST", body: sub.toJSON() });
    }).catch(function () {});
  }

  /* ---------------- rendering ---------------- */
  function avatarHTML(opts) {
    // opts: {name, color, emoji, size, online(null=hide dot), group, status}
    // emoji may be a short glyph or a validated profile-photo data URL.
    var isPhoto = opts.emoji && opts.emoji.indexOf("data:image/") === 0;
    var label = isPhoto ? '<img src="' + esc(opts.emoji) + '" alt="">'
      : (opts.emoji && opts.emoji.trim() ? esc(opts.emoji) : esc(initials(opts.name)));
    var bg = opts.group ? "var(--grad)" : (opts.color || PALETTE[0]);
    var dotCls = "";
    if (opts.online !== null && opts.online !== undefined) {
      var st = opts.status || "";
      if (st === "invisible" || !opts.online) dotCls = " offline";
      else if (st === "idle") dotCls = " idle";
      else if (st === "dnd") dotCls = " dnd";
    }
    var dot = opts.online === null || opts.online === undefined ? "" :
      '<span class="presence' + dotCls + '"></span>';
    return '<span class="avatar ' + (opts.size || "") + '" style="background:' + esc(bg) + '">' + label + dot + "</span>";
  }
  function convAvatarHTML(c, size) {
    if (c.type === "group") {
      if (c.photo) return '<img class="avatar ' + (size || "") + '" src="' + esc(c.photo) + '" alt="">';
      return avatarHTML({ name: c.name, group: true, size: size, online: null });
    }
    var other = (c.members || []).filter(function (u) { return u.id !== (S.me && S.me.id); })[0] ||
                { name: c.name, color: PALETTE[0], avatar: c.avatar, online: false };
    return avatarHTML({ name: other.name, color: other.color, emoji: other.avatar || c.avatar, size: size, online: !!other.online, status: other.status });
  }
  function renderMyBits() {
    if (!S.me) return;
    var a = avatarHTML({ name: S.me.name, color: S.me.color, emoji: S.me.avatar, size: "small", online: true, status: S.me.status });
    $("#myAvatar").outerHTML = a.replace('class="avatar', 'id="myAvatar" class="avatar');
    var f = avatarHTML({ name: S.me.name, color: S.me.color, emoji: S.me.avatar, size: "small", online: null });
    $("#footAvatar").outerHTML = f.replace('class="avatar', 'id="footAvatar" class="avatar');
    $("#footName").textContent = S.me.name;
    $("#footUsername").textContent = "@" + S.me.username;
  }
  function updateTitleBadge() {
    if (S.muted) { document.title = "Pulse Chat"; return; }
    var total = S.convs.reduce(function (n, c) { return n + (c.muted || c.archived ? 0 : (c.unreadCount || 0)); }, 0);
    document.title = total ? "(" + total + ") Pulse Chat" : "Pulse Chat";
  }
  function renderConversations() {
    if (!S.me) return;
    var q = ($("#convSearch").value || "").toLowerCase().trim();
    var archived = S.convs.filter(function (c) { return c.archived; });
    var archBtn = $("#archivedBtn");
    if (archBtn) {
      archBtn.hidden = !archived.length && !S.showArchived;
      archBtn.textContent = S.showArchived ? "Hide archived chats" : "Archived chats (" + archived.length + ")";
    }
    var list = S.convs.filter(function (c) {
      if (c.archived && !S.showArchived) return false;
      return !q || c.name.toLowerCase().indexOf(q) >= 0 || (c.preview || "").toLowerCase().indexOf(q) >= 0;
    });
    list = list.slice().sort(function (a, b) {
      if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
      return (b.lastActivity || 0) - (a.lastActivity || 0);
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
      var flags = (c.pinned ? '<span class="conv-flag" title="Pinned">' + ICON_PIN + "</span>" : "") +
        (c.muted ? '<span class="conv-flag" title="Muted">' + ICON_BELL_OFF + "</span>" : "");
      return '<button type="button" class="conv-item' + (c.id === S.activeId ? " active" : "") + '" data-conv="' + esc(c.id) + '" role="listitem">' +
        convAvatarHTML(c) +
        '<span class="conv-meta"><span class="conv-top"><span class="conv-name">' + esc(c.name) + flags + "</span>" +
        '<span class="conv-time' + (c.unreadCount ? " unread" : "") + '">' + (c.lastMessage ? timeFmt(c.lastMessage.ts) : "") + "</span></span>" +
        '<span class="conv-preview' + (typing.length ? " typing" : "") + '">' + ticks + esc(preview || "No messages yet") + "</span></span>" +
        (c.unreadCount ? '<span class="unread-badge' + (c.muted ? " muted-badge" : "") + '">' + c.unreadCount + "</span>" : "") +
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
      st.className = other && other.online && other.status !== "dnd" && other.status !== "idle" ? "online-t" : "";
      st.textContent = other ? (other.statusText ? other.statusText : lastSeenText(other)) : "";
    }
    var showCall = c.type === "dm" && serverMode();
    var vc = $("#voiceCallBtn"), dc = $("#videoCallBtn");
    if (vc) vc.hidden = !showCall;
    if (dc) dc.hidden = !showCall;
    renderPinnedBar();
  }
  function renderPinnedBar() {
    var bar = $("#pinnedBar");
    if (!bar) return;
    var c = activeConv();
    if (!c || !c.pinnedMessageId) { bar.hidden = true; return; }
    var msg = null;
    for (var i = 0; i < S.messages.length; i++) if (S.messages[i].id === c.pinnedMessageId) { msg = S.messages[i]; break; }
    if (!msg || msg.deleted) { bar.hidden = true; return; }
    var sender = userById(msg.senderId);
    var label = msg.poll ? ("Poll: " + msg.poll.question) : (msg.text || "Attachment");
    bar.hidden = false;
    bar.innerHTML = ICON_PIN + "<b>Pinned:</b><span>" + esc((sender ? sender.name.split(" ")[0] + ": " : "") + label) + "</span>";
    bar.setAttribute("data-pinmsg", msg.id);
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
        emojiTokenHTML(e) + " " + r[e].length + "</button>";
    }).join("") + "</span>";
  }
  function fmtMsgText(msg) {
    // Discord-style Markdown-lite, applied to escaped text only:
    // ```code block```, `code`, **bold**, *italic*, ~~strike~~, > quote
    var codeBlocks = [];
    var raw = (msg.text || "").replace(/```([\s\S]*?)```/g, function (m, code) {
      codeBlocks.push(code);
      return "\u0001CODE" + (codeBlocks.length - 1) + "\u0001";
    });
    var t = esc(raw);
    t = t.replace(/(^|\n)&gt;[ \t]?([^\n]*)/g, "$1<blockquote>$2</blockquote>");
    t = t.replace(/`([^`\n]+)`/g, "<code>$1</code>");
    t = t.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
    t = t.replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
    t = t.replace(/(^|[^*\w<])\*([^*\n]+)\*/g, "$1<em>$2</em>");
    t = linkify(t);
    var c = activeConv();
    var ids = (msg.mentions || []).filter(function (id) { return id !== (S.me && S.me.id) || true; });
    if (c && ids.length) {
      var names = [];
      ids.forEach(function (id) {
        var u = userById(id);
        if (u) names.push(u.username);
      });
      names.sort(function (a, b) { return b.length - a.length; });
      names.forEach(function (un) {
        var re = new RegExp("@" + un.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "g");
        t = t.replace(re, '<span class="mention">@' + un + "</span>");
      });
    }
    t = t.replace(/:([a-z0-9_]{2,24}):/g, function (m, name) {
      var ce = customEmojiByName(name);
      return ce ? '<img class="custemoji" src="' + esc(ce.dataUrl) + '" alt=":' + esc(name) + ':" title=":' + esc(name) + ':">' : m;
    });
    t = t.replace(/\u0001CODE(\d+)\u0001/g, function (m, i) {
      return '<pre class="codeblock">' + esc(codeBlocks[parseInt(i, 10)] || "") + "</pre>";
    });
    return t.replace(/\n/g, "<br>");
  }
  function embedsHTML(msg) {
    if (!msg.embeds || !msg.embeds.length) return "";
    return msg.embeds.map(function (e) {
      return '<a class="embed-card" href="' + esc(e.url) + '" target="_blank" rel="noopener noreferrer">' +
        (e.image ? '<img class="embed-img" src="' + esc(e.image) + '" alt="">' : "") +
        '<span class="embed-body">' +
        (e.site ? '<span class="embed-site">' + esc(e.site) + "</span>" : "") +
        (e.title ? '<span class="embed-title">' + esc(e.title) + "</span>" : "") +
        (e.description ? '<span class="embed-desc">' + esc(e.description) + "</span>" : "") +
        "</span></a>";
    }).join("");
  }
  function pollHTML(msg) {
    var p = msg.poll;
    if (!p) return "";
    var total = p.options.reduce(function (n, o) { return n + (o.votes ? o.votes.length : 0); }, 0);
    var html = '<span class="poll-box"><span class="poll-q">' + esc(p.question) + "</span>";
    p.options.forEach(function (o, i) {
      var votes = o.votes || [];
      var isMine = S.me && votes.indexOf(S.me.id) >= 0;
      var pct = total ? Math.round((votes.length / total) * 100) : 0;
      html += '<button type="button" class="poll-opt' + (isMine ? " mine" : "") + '" data-vote="' + i + '" data-msg="' + esc(msg.id) + '">' +
        '<span class="poll-bar" style="width:' + pct + '%"></span>' +
        '<span class="poll-txt">' + esc(o.text) + "</span>" +
        '<span class="poll-pct">' + (total ? pct + "%" : "") + "</span></button>";
    });
    html += '<span class="poll-meta">' + total + (total === 1 ? " vote" : " votes") + " · tap an option to vote</span></span>";
    return html;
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
      var fwdLabel = msg.forwardOf && !msg.deleted ? '<span class="forward-label">Forwarded</span>' : "";
      var body = "";
      if (msg.deleted) {
        body = '<span class="bubble deleted">This message was deleted</span>';
      } else if (msg.poll) {
        body = '<span class="bubble">' + fwdLabel + pollHTML(msg) + "</span>";
      } else if (!msg.text && msg.attachments && msg.attachments.length) {
        body = '<span class="bubble">' + fwdLabel + attachmentsHTML(msg, mine) + "</span>";
      } else if (isEmojiOnly(msg.text || "") && !(msg.attachments || []).length) {
        body = '<span class="bubble emoji-only">' + fwdLabel + esc(msg.text) + "</span>";
      } else {
        body = '<span class="bubble">' + fwdLabel + replyQuoteHTML(msg) + attachmentsHTML(msg, mine) +
          '<span class="msg-text">' + fmtMsgText(msg) + "</span>" + embedsHTML(msg) + "</span>";
      }
      if (msg.deleted) body = body.replace('class="bubble deleted"', 'class="bubble deleted"');
      var edited = msg.editedAt ? " · edited" : "";
      var ticks = mine && c && c.type === "dm" && !msg.deleted
        ? '<span class="ticks' + (isReadByOthers(c, msg) ? " read" : "") + '" title="' + (isReadByOthers(c, msg) ? "Read" : "Sent") + '">✓✓</span>' : "";
      var actions = msg.deleted ? "" :
        '<span class="msg-actions">' +
        '<button type="button" data-act="react" data-msg="' + esc(msg.id) + '" title="React">' + ICON_SMILE + "</button>" +
        '<button type="button" data-act="reply" data-msg="' + esc(msg.id) + '" title="Reply">' + ICON_REPLY + "</button>" +
        (mine && msg.text && !msg.poll ? '<button type="button" data-act="edit" data-msg="' + esc(msg.id) + '" title="Edit message" aria-label="Edit message">' + ICON_EDIT + "</button>" : "") +
        '<button type="button" data-act="menu" data-msg="' + esc(msg.id) + '" title="More actions" aria-label="More actions">' + ICON_DOTS + "</button></span>";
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
    hideMentionBox();
    cancelEdit();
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
    var mentioned = msg.mentions && msg.mentions.indexOf(S.me.id) >= 0;
    if (c && c.muted && !mentioned) return;
    var sender = userById(msg.senderId);
    var title = sender ? sender.name : (c ? c.name : "Pulse");
    var body = msg.deleted ? "Message deleted" : (msg.poll ? ("Poll: " + msg.poll.question) : (msg.text || "Attachment"));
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
        if (u) {
          u.online = !!data.online;
          if (data.lastSeen) u.lastSeen = data.lastSeen;
          if (data.status) u.status = data.status;
          if (data.statusText !== undefined) u.statusText = data.statusText;
        }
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
      case "call":
        handleCallEvent(data);
        break;
      case "call_signal":
        handleCallSignal(data);
        break;
      case "profile":
        if (data.user) {
          if (S.me && data.user.id === S.me.id) {
            var keepCode = S.contactCode, keepNicks = S.nicknames;
            S.me = data.user;
            if (data.user.contactCode) S.contactCode = data.user.contactCode;
            else if (keepCode) S.contactCode = keepCode;
            if (data.user.nicknames) S.nicknames = data.user.nicknames;
            else if (keepNicks) S.nicknames = keepNicks;
            renderMyBits();
          }
          else {
            var ex2 = userById(data.user.id);
            if (ex2) Object.assign(ex2, data.user);
          }
          renderConversations(); renderChatHead();
        }
        break;
      case "contact_request":
        loadContacts().catch(function () {});
        toast("New contact request — tap New chat to review it");
        break;
      case "contact_accepted":
        loadContacts().catch(function () {});
        refreshDeb();
        break;
      case "contact_declined":
        loadContacts().catch(function () {});
        break;
      case "nicknames":
        if (data.nicknames) S.nicknames = data.nicknames;
        else if (data.userId) {
          S.nicknames = S.nicknames || {};
          if (data.name) S.nicknames[data.userId] = data.name; else delete S.nicknames[data.userId];
        }
        renderConversations(); renderChatHead();
        break;
      case "emoji":
        if (data.emoji) {
          S.customEmoji = S.customEmoji || [];
          if (!S.customEmoji.some(function (e) { return e.id === data.emoji.id; })) {
            S.customEmoji.push(data.emoji);
            renderEmojiGrid();
          }
        }
        break;
      case "emoji_removed":
        S.customEmoji = (S.customEmoji || []).filter(function (e) { return e.id !== data.emojiId; });
        renderEmojiGrid();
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

  /* ---------------- voice / video calls (WebRTC) ---------------- */
  function callPeer() {
    var c = activeConv();
    if (!c) return null;
    return (c.members || []).filter(function (u) { return u.id !== (S.me && S.me.id); })[0] || null;
  }
  function iceConfig() {
    return { iceServers: [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }] };
  }
  function showCallUI(stateText, peerName, kind, incoming) {
    $("#callModal").hidden = false;
    $("#callTitle").textContent = peerName || "Pulse call";
    $("#callStatus").textContent = stateText;
    $("#acceptCallBtn").hidden = !incoming;
    $("#declineCallBtn").hidden = !incoming;
    $("#endCallBtn").hidden = incoming;
    $("#muteCallBtn").style.display = incoming ? "none" : "";
    var cam = $("#camCallBtn");
    cam.style.display = (!incoming && kind === "video") ? "" : "none";
    var share = $("#shareCallBtn");
    if (share) share.style.display = (!incoming && kind === "video") ? "" : "none";
    var av = $("#callAvatar");
    if (kind === "video") { av.hidden = true; $("#remoteVideo").style.display = ""; }
    else {
      av.hidden = false; $("#remoteVideo").style.display = "none";
      av.innerHTML = avatarHTML({ name: peerName || "?", size: "large", online: null });
    }
    $("#localVideo").style.display = kind === "video" ? "" : "none";
  }
  function stopShare() {
    var call = S.call;
    if (!call || !call.pc || !call.sharing) return;
    var sender = call.pc.getSenders().filter(function (s) { return s.track && s.track.kind === "video"; })[0];
    if (sender && call.camTrack) {
      sender.replaceTrack(call.camTrack).catch(function () {});
    }
    if (call.shareStream) call.shareStream.getTracks().forEach(function (t) { t.stop(); });
    call.sharing = false; call.shareStream = null;
    if (call.stream) $("#localVideo").srcObject = call.stream;
    var sb = $("#shareCallBtn");
    if (sb) { sb.classList.remove("off"); sb.title = "Share your screen"; }
    $("#callStatus").textContent = "In call with " + (call.peerName || "");
  }
  function cleanupCall() {
    if (S.call) {
      try { if (S.call.pc) S.call.pc.close(); } catch (e) {}
      if (S.call.stream) S.call.stream.getTracks().forEach(function (t) { t.stop(); });
      if (S.call.shareStream) S.call.shareStream.getTracks().forEach(function (t) { t.stop(); });
    }
    S.call = null;
    S.incomingCall = null;
    $("#callModal").hidden = true;
    var rv = $("#remoteVideo"), lv = $("#localVideo");
    if (rv) rv.srcObject = null;
    if (lv) lv.srcObject = null;
    $("#muteCallBtn").classList.remove("off");
    $("#camCallBtn").classList.remove("off");
  }
  function wirePeer(pc, callId) {
    pc.onicecandidate = function (e) {
      if (e.candidate) apiCallSignal(callId, { candidate: e.candidate.toJSON() });
    };
    pc.ontrack = function (e) {
      var rv = $("#remoteVideo");
      if (e.streams && e.streams[0]) rv.srcObject = e.streams[0];
      else if (e.track) {
        if (!rv.srcObject) rv.srcObject = new MediaStream();
        rv.srcObject.addTrack(e.track);
      }
      if (rv.style.display === "none") { rv.style.display = ""; $("#callAvatar").hidden = true; }
    };
    pc.onconnectionstatechange = function () {
      if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
        toast("Call connection lost");
        apiCallAction(callId, "end").then(function () { cleanupCall(); });
      }
    };
  }
  function getCallMedia(kind) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return Promise.reject(new Error("Calls need camera/mic access in a secure context (HTTPS or localhost) in Chrome, Edge, Firefox or Safari."));
    }
    return navigator.mediaDevices.getUserMedia({ audio: true, video: kind === "video" ? { facingMode: "user" } : false });
  }
  function startCall(kind) {
    var c = activeConv();
    var peer = callPeer();
    if (!c || !peer) { toast("Calls are available in 1-on-1 chats."); return; }
    if (!serverMode()) { toast("Calls need the Pulse server running."); return; }
    if (S.call || S.incomingCall) { toast("You're already in a call."); return; }
    getCallMedia(kind).then(function (stream) {
      var pc = new RTCPeerConnection(iceConfig());
      stream.getTracks().forEach(function (t) { pc.addTrack(t, stream); });
      $("#localVideo").srcObject = stream;
      return apiCallStart(peer.id, c.id, kind).then(function (call) {
        S.call = { id: call.id, pc: pc, stream: stream, kind: kind, role: "caller", remoteSet: false, iceQueue: [], peerName: peer.name };
        wirePeer(pc, call.id);
        showCallUI("Ringing " + peer.name + "…", peer.name, kind, false);
        return pc.createOffer().then(function (offer) {
          return pc.setLocalDescription(offer).then(function () {
            return apiCallSignal(call.id, { type: "offer", sdp: pc.localDescription.sdp });
          });
        });
      });
    }).catch(function (e) {
      toast(e.message || "Couldn't start the call — check camera/mic permissions.");
      // tell server to tear down a half-created call if we got one
      if (S.call) apiCallAction(S.call.id, "end");
      cleanupCall();
    });
  }
  function acceptIncomingCall() {
    var inc = S.incomingCall;
    if (!inc) return;
    getCallMedia(inc.call.kind).then(function (stream) {
      var pc = new RTCPeerConnection(iceConfig());
      stream.getTracks().forEach(function (t) { pc.addTrack(t, stream); });
      $("#localVideo").srcObject = stream;
      S.call = { id: inc.call.id, pc: pc, stream: stream, kind: inc.call.kind, role: "callee", remoteSet: false, iceQueue: [], peerName: inc.from ? inc.from.name : "Caller" };
      wirePeer(pc, inc.call.id);
      var applyOffer = function () {
        var offer = { type: "offer", sdp: inc.offer && inc.offer.sdp };
        return pc.setRemoteDescription(offer).then(function () {
          S.call.remoteSet = true;
          return flushIceQueue();
        }).then(function () { return pc.createAnswer(); })
          .then(function (ans) { return pc.setLocalDescription(ans); })
          .then(function () { return apiCallSignal(inc.call.id, { type: "answer", sdp: pc.localDescription.sdp }); });
      };
      var p = inc.offer ? applyOffer() : Promise.resolve();
      return p.then(function () {
        return apiCallAction(inc.call.id, "accept");
      }).then(function () {
        S.incomingCall = null;
        showCallUI("In call with " + S.call.peerName, S.call.peerName, inc.call.kind, false);
      });
    }).catch(function (e) { toast(e.message || "Couldn't join the call."); });
  }
  function declineIncomingCall() {
    var inc = S.incomingCall;
    if (inc) apiCallAction(inc.call.id, "decline");
    cleanupCall();
  }
  function endActiveCall() {
    var call = S.call;
    if (call) apiCallAction(call.id, "end");
    cleanupCall();
  }
  function flushIceQueue() {
    var call = S.call;
    if (!call || !call.pc) return Promise.resolve();
    var q = call.iceQueue.splice(0);
    var p = Promise.resolve();
    q.forEach(function (cand) {
      p = p.then(function () { return call.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(function () {}); });
    });
    return p;
  }
  function handleCallSignal(data) {
    var inc = S.incomingCall;
    if (inc && data.callId === inc.call.id) {
      if (data.signal && data.signal.type === "offer") inc.offer = data.signal;
      else if (data.signal && data.signal.candidate) inc.ice.push(data.signal.candidate);
      return;
    }
    var call = S.call;
    if (!call || data.callId !== call.id) return;
    var sig = data.signal || {};
    if (sig.type === "answer") {
      call.pc.setRemoteDescription({ type: "answer", sdp: sig.sdp }).then(function () {
        call.remoteSet = true;
        flushIceQueue();
        $("#callStatus").textContent = "In call with " + call.peerName;
      }).catch(function () {});
    } else if (sig.candidate) {
      if (call.remoteSet) call.pc.addIceCandidate(new RTCIceCandidate(sig.candidate)).catch(function () {});
      else call.iceQueue.push(sig.candidate);
    }
  }
  function handleCallEvent(data) {
    if (!data) return;
    if (data.action === "incoming") {
      if (S.call || S.incomingCall) { apiCallAction(data.call.id, "decline"); return; }
      S.incomingCall = { call: data.call, from: data.from, offer: null, ice: [] };
      var name = data.from ? data.from.name : "Someone";
      showCallUI(name + " is calling (" + data.call.kind + ")…", name, data.call.kind, true);
      var c = S.convs.filter(function (x) { return x.id === data.call.convId; })[0];
      if (c && c.type === "dm" && S.activeId !== c.id) activateCallConv(c.id);
      return;
    }
    if (data.action === "declined") {
      if (S.call && S.call.id === data.callId) { toast("Call declined"); cleanupCall(); }
      return;
    }
    if (data.action === "ended") {
      var match = (S.call && S.call.id === data.callId) || (S.incomingCall && S.incomingCall.call.id === data.callId);
      if (match) { if (data.endedBy && S.call && data.endedBy !== S.me.id) toast("Call ended"); cleanupCall(); }
      return;
    }
    if (data.action === "accepted" && S.call && data.call && S.call.id === data.call.id) {
      $("#callStatus").textContent = "Connected…";
    }
  }
  function activateCallConv(convId) {
    // open the conversation so an incoming call also lands you in the chat
    if (convId && convId !== S.activeId) openConversation(convId);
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
  // Once you're typing, the mic button gives its width to the text box
  // (Send is right there anyway); it comes back when the box is empty.
  function updateComposerButtons() {
    var mic = $("#micBtn"), ta = $("#composerInput");
    if (mic && ta) mic.hidden = !!(ta.value.trim() && !S.recording);
  }
  // Inline editing in the composer: tap the pencil on your message (or
  // Edit in its menu), fix the typo, tap the ✓ / press Enter to save.
  // Works identically with mouse and touch — no modal, no hover needed.
  function startEdit(msg) {
    if (!msg) return;
    if (msg.deleted || msg.poll || !String(msg.text || "").trim()) {
      toast("Only messages with text can be edited."); return;
    }
    S.editingId = msg.id;
    setReply(null);
    closeContext();
    $("#editPreview").textContent = msg.text.length > 80 ? msg.text.slice(0, 80) + "…" : msg.text;
    $("#editBar").hidden = false;
    var ta = $("#composerInput");
    ta.value = msg.text; autoGrow(ta); updateComposerButtons(); ta.focus();
    try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch (e) {}
    var btn = $("#sendBtn");
    btn.innerHTML = ICON_CHECK; btn.title = "Save edit"; btn.setAttribute("aria-label", "Save edit");
    var row = document.getElementById("msg_" + msg.id);
    if (row) row.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  function cancelEdit() {
    if (!S.editingId) return;
    S.editingId = null;
    var bar = $("#editBar"); if (bar) bar.hidden = true;
    var ta = $("#composerInput");
    if (ta) { ta.value = ""; autoGrow(ta); updateComposerButtons(); }
    var btn = $("#sendBtn");
    if (btn) { btn.innerHTML = ICON_SEND; btn.title = "Send"; btn.setAttribute("aria-label", "Send"); }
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
  var EIGHTBALL = ["Yes, definitely.", "Signs point to yes.", "Ask again later.", "Not a chance.", "It is certain.", "Outlook not so good.", "Very doubtful.", "Absolutely yes.", "Cannot predict now.", "Don't count on it."];
  function slashCommand(text) {
    var m = text.match(/^\s*\/([a-z]+)\s?([\s\S]*)$/i);
    if (!m) return text;
    var cmd = m[1].toLowerCase(), arg = (m[2] || "").trim();
    if (cmd === "poll") {
      if (!serverMode()) { toast("Polls need the Pulse server running."); return text; }
      var ta0 = $("#composerInput");
      ta0.value = ""; autoGrow(ta0); hideMentionBox();
      openPollModal();
      if (arg) $("#pollQuestion").value = arg;
      return null;
    }
    if (cmd === "shrug") return (arg ? arg + " " : "") + "¯\\_(ツ)_/¯";
    if (cmd === "8ball") {
      if (!arg) { toast("Ask a yes/no question, like: /8ball will it rain?"); return null; }
      return "8ball: " + arg + " — " + EIGHTBALL[Math.floor(Math.random() * EIGHTBALL.length)];
    }
    if (cmd === "roll") {
      var n = parseInt(arg, 10);
      if (!n || n < 2 || n > 1000) n = 6;
      return "Rolled " + (1 + Math.floor(Math.random() * n)) + " (1–" + n + ")";
    }
    if (cmd === "flip") return "Coin flip: " + (Math.random() < 0.5 ? "Heads" : "Tails");
    if (cmd === "me") {
      if (!arg) { toast("Type an action, like: /me waves hello"); return null; }
      return "*" + arg + "*";
    }
    if (cmd === "help") { toast("Slash commands: /poll · /shrug · /8ball · /roll · /flip · /me"); return null; }
    return text;
  }
  function sendCurrent() {
    var ta = $("#composerInput");
    var text = ta.value;
    if (!S.activeId) { toast("Pick a conversation first."); return; }
    if (S.editingId) {
      var edited = text.trim();
      if (!edited) { toast("Message can't be empty — or cancel the edit."); return; }
      if (S.pendingFiles.length) { toast("Remove the attachment to save your edit (edits are text-only)."); return; }
      var ebtn = $("#sendBtn"); ebtn.disabled = true;
      apiEdit(S.editingId, edited).then(function (m) {
        for (var i = 0; i < S.messages.length; i++) if (S.messages[i].id === m.id) S.messages[i] = m;
        cancelEdit();
        renderMessages(true); refreshConversations();
        ebtn.disabled = false; ta.focus();
        toast("Message edited ✓");
      }).catch(function (err) {
        ebtn.disabled = false;
        toast(err.message || "Couldn't save your edit.");
      });
      return;
    }
    if (!text.trim() && !S.pendingFiles.length) return;
    if (!S.pendingFiles.length && text.trim().charAt(0) === "/") {
      var transformed = slashCommand(text);
      if (transformed === null) { updateComposerButtons(); return; }
      text = transformed;
    }
    var btn = $("#sendBtn"); btn.disabled = true;
    var files = S.pendingFiles.slice();
    var replyId = S.replyTo ? S.replyTo.id : null;
    apiSend(S.activeId, text, files, replyId).then(function (msg) {
      ta.value = ""; autoGrow(ta); hideMentionBox();
      S.pendingFiles = []; renderAttachTray(); setReply(null); updateComposerButtons();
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
    var custom = (S.customEmoji || []).map(function (e) {
      return '<button type="button" data-custom-emoji="' + esc(e.name) + '" aria-label="Custom emoji ' + esc(e.name) + '" title=":' + esc(e.name) + ':"><img class="custemoji" src="' + esc(e.dataUrl) + '" alt=":' + esc(e.name) + ':"></button>';
    }).join("");
    $("#emojiGrid").innerHTML =
      '<div class="emoji-section-h">Custom emoji</div>' +
      '<div class="emoji-custom-row">' + custom +
      (serverMode() ? '<button type="button" data-upload-emoji title="Add a custom emoji from an image" aria-label="Add custom emoji">+</button>' : "") +
      "</div>" +
      '<div class="emoji-section-h">Emoji</div>' +
      EMOJIS.map(function (e) {
        return '<button type="button" data-emoji="' + esc(e) + '" aria-label="Insert ' + esc(e) + '">' + esc(e) + "</button>";
      }).join("");
  }
  function compressEmojiToDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var img = new Image();
        img.onload = function () {
          var max = 128, scale = Math.min(1, max / Math.max(img.width, img.height));
          var canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL("image/png"));
        };
        img.onerror = reject;
        img.src = String(reader.result);
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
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
        return '<button type="button" data-reactpick="' + esc(e) + '" style="' + (on ? "background:var(--panel2);border-radius:12px" : "") + '">' + emojiTokenHTML(e) + "</button>";
      }).join("") + '<button type="button" data-act="more-reactions" title="All emoji">More</button></div>' +
      '<button type="button" data-act="reply">Reply</button>' +
      '<button type="button" data-act="forward">Forward</button>' +
      '<button type="button" data-act="save">' + (msg.saved ? "Unsave" : "Save message") + "</button>" +
      '<button type="button" data-act="pin">' + (activeConv() && activeConv().pinnedMessageId === msg.id ? "Unpin message" : "Pin message") + "</button>" +
      (mine && msg.text && !msg.poll ? '<button type="button" data-act="edit">✎&nbsp; Edit message</button>' : "") +
      '<button type="button" data-act="copy">Copy text</button>' +
      (mine ? '<button type="button" data-act="delete" class="danger">Delete message</button>' : "") +
      '<button type="button" data-act="close">Close</button>';
    sheet.hidden = false;
    sheet.dataset.msgId = msgId;
  }
  function doMessageAction(act, msgId) {
    var msg = findMsg(msgId); if (!msg) return;
    if (act === "react") { toggleEmojiPanel("react", msgId); return; }
    if (act === "reply") { cancelEdit(); setReply(msg); $("#composerInput").focus(); return; }
    if (act === "edit") { startEdit(msg); return; }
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
    if (act === "forward") { openForwardModal(msgId); return; }
    if (act === "save") {
      apiSaveToggle(msgId).then(function (r) {
        msg.saved = r.saved;
        renderMessages(true);
        toast(r.saved ? "Saved — find it under the Saved button" : "Removed from saved");
      }).catch(function (e) { toast(e.message); });
      return;
    }
    if (act === "pin") {
      var c = activeConv(); if (!c) return;
      var target = c.pinnedMessageId === msgId ? null : msgId;
      apiPinMessage(c.id, target).then(function () {
        c.pinnedMessageId = target;
        renderPinnedBar(); renderChatHead();
        toast(target ? "Message pinned" : "Message unpinned");
      }).catch(function (e) { toast(e.message); });
      return;
    }
  }
  function openForwardModal(msgId) {
    S.forwardedMsgId = msgId;
    var list = S.convs.filter(function (c) { return c.id !== S.activeId; });
    $("#forwardList").innerHTML = list.length ? list.map(function (c) {
      return '<button type="button" class="forward-row" data-forward-to="' + esc(c.id) + '">' +
        convAvatarHTML(c, "small") + "<span>" + esc(c.name) + "</span></button>";
    }).join("") : '<p class="hint">Start another chat first, then you can forward messages to it.</p>';
    openModal("#forwardModal");
  }
  function copyText(text, doneMsg) {
    var done = function () { toast(doneMsg); };
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); done(); }
      catch (e) { toast("Copy this: " + text); }
      ta.remove();
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
  }
  function openSavedModal() {
    openModal("#savedModal");
    $("#savedList").innerHTML = '<p class="hint">Loading…</p>';
    apiSaved().then(function (items) {
      if (!items.length) {
        $("#savedList").innerHTML = '<p class="hint">Nothing saved yet. Open any message’s menu (⋯) and tap <b>Save message</b> to keep it here.</p>';
        return;
      }
      $("#savedList").innerHTML = items.map(function (it) {
        var m = it.message, conv = it.conversation;
        var sender = userById(m.senderId);
        var text = m.deleted ? "Message deleted" : (m.poll ? ("Poll: " + m.poll.question) : (m.text || "Attachment"));
        return '<button type="button" class="saved-row" data-saved-conv="' + esc(conv.id) + '" data-saved-msg="' + esc(m.id) + '">' +
          '<span class="s-conv">' + esc(conv.name) + " · " + esc(sender ? sender.name : "") + " · " + timeFmt(m.ts, true) + "</span>" +
          '<span class="s-text">' + esc(text) + "</span></button>";
      }).join("");
    }).catch(function (e) { $("#savedList").innerHTML = '<p class="hint">' + esc(e.message) + "</p>"; });
  }
  function renderPollOptions(count) {
    var box = $("#pollOptions");
    if (!box) return;
    var current = $$(".poll-option-input", box).map(function (i) { return i.value; });
    var n = Math.max(2, Math.min(6, count || current.length || 2));
    var html = "";
    for (var i = 0; i < n; i++) {
      html += '<div style="display:flex;gap:.5rem;margin-bottom:.5rem"><input class="poll-option-input" type="text" maxlength="80" placeholder="Option ' + (i + 1) + '" value="' + esc(current[i] || "") + '" style="flex:1">' +
        (n > 2 ? '<button type="button" class="icon-btn" data-remove-opt aria-label="Remove option">✕</button>' : "") + "</div>";
    }
    box.innerHTML = html;
    var add = $("#pollAddOptionBtn");
    if (add) add.style.display = n >= 6 ? "none" : "";
  }
  function openPollModal() {
    if (!serverMode()) { toast("Polls need the Pulse server running."); return; }
    $("#pollQuestion").value = "";
    renderPollOptions(2);
    openModal("#pollModal");
    setTimeout(function () { $("#pollQuestion").focus(); }, 60);
  }
  function compressImageToDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var img = new Image();
        img.onload = function () {
          var max = 512, w = img.width, h = img.height;
          var scale = Math.min(1, max / Math.max(w, h));
          var canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(w * scale));
          canvas.height = Math.max(1, Math.round(h * scale));
          canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL("image/jpeg", 0.82));
        };
        img.onerror = reject;
        img.src = String(reader.result);
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }
  function squareImageToDataUrl(file) {
    // Centre-crop to a square 256px profile photo (keeps data.json small).
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var img = new Image();
        img.onload = function () {
          var side = Math.min(img.width, img.height);
          var sx = Math.floor((img.width - side) / 2), sy = Math.floor((img.height - side) / 2);
          var out = 256;
          var canvas = document.createElement("canvas");
          canvas.width = out; canvas.height = out;
          canvas.getContext("2d").drawImage(img, sx, sy, side, side, 0, 0, out, out);
          resolve(canvas.toDataURL("image/jpeg", 0.82));
        };
        img.onerror = reject;
        img.src = String(reader.result);
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }
  /* ----- @mentions autocomplete (groups) ----- */
  function mentionState() {
    if (!S.mention) S.mention = { candidates: [], index: 0, start: -1, query: "" };
    return S.mention;
  }
  function hideMentionBox() {
    var b = $("#mentionBox");
    if (b) { b.hidden = true; b.innerHTML = ""; }
    var st = mentionState(); st.candidates = []; st.index = 0; st.start = -1;
  }
  function updateMentionBox(ta) {
    var c = activeConv();
    if (!c) { hideMentionBox(); return; }
    var pos = ta.selectionStart || ta.value.length;
    var before = ta.value.slice(0, pos);
    var st = mentionState();
    var box = $("#mentionBox");
    // custom-emoji autocomplete: :name
    var cm = before.match(/(?:^|\s):([a-z0-9_]{0,24})$/i);
    if (cm && (S.customEmoji || []).length) {
      var eq = cm[1].toLowerCase();
      st.kind = "emoji";
      st.start = pos - cm[1].length - 1;
      st.query = cm[1];
      st.candidates = S.customEmoji.filter(function (e) {
        return !eq || e.name.indexOf(eq) === 0 || e.name.indexOf(eq) >= 0;
      }).slice(0, 6);
      if (!st.candidates.length) { hideMentionBox(); return; }
      if (st.index >= st.candidates.length) st.index = 0;
      box.innerHTML = st.candidates.map(function (e2, i) {
        return '<button type="button" data-emoji-mention="' + esc(e2.name) + '" class="' + (i === st.index ? "sel" : "") + '">' +
          '<img class="custemoji" src="' + esc(e2.dataUrl) + '" alt="">' +
          "<span><b>:" + esc(e2.name) + ":</b></span></button>";
      }).join("");
      box.hidden = false;
      return;
    }
    if (c.type !== "group") { hideMentionBox(); return; }
    var m = before.match(/(?:^|\s)@([A-Za-z0-9_.]*)$/);
    if (!m) { hideMentionBox(); return; }
    var q = m[1].toLowerCase();
    st.kind = "mention";
    st.start = pos - m[1].length - 1;
    st.query = m[1];
    st.candidates = (c.members || []).filter(function (u) {
      if (S.me && u.id === S.me.id) return false;
      return !q || u.username.toLowerCase().indexOf(q) === 0 || u.name.toLowerCase().indexOf(q) >= 0;
    }).slice(0, 6);
    if (!st.candidates.length) { hideMentionBox(); return; }
    if (st.index >= st.candidates.length) st.index = 0;
    box.innerHTML = st.candidates.map(function (u, i) {
      return '<button type="button" data-mention="' + esc(u.username) + '" class="' + (i === st.index ? "sel" : "") + '">' +
        avatarHTML({ name: u.name, color: u.color, emoji: u.avatar, size: "small", online: !!u.online, status: u.status }) +
        "<span><b>" + esc(u.name) + (u.statusText ? ' · <span class="hint">' + esc(u.statusText) + "</span>" : "") + '</b> <span class="hint">@' + esc(u.username) + "</span></span></button>";
    }).join("");
    box.hidden = false;
  }
  function applyEmojiMention(name) {
    var ta = $("#composerInput");
    var st = mentionState();
    if (st.start < 0) { hideMentionBox(); return; }
    var pos = ta.selectionStart || ta.value.length;
    var insert = ":" + name + ": ";
    ta.value = ta.value.slice(0, st.start) + insert + ta.value.slice(pos);
    var caret = st.start + insert.length;
    ta.focus();
    try { ta.setSelectionRange(caret, caret); } catch (e) {}
    autoGrow(ta);
    hideMentionBox();
  }
  function applyMention(username) {
    var ta = $("#composerInput");
    var st = mentionState();
    if (st.start < 0) { hideMentionBox(); return; }
    var pos = ta.selectionStart || ta.value.length;
    var insert = "@" + username + " ";
    ta.value = ta.value.slice(0, st.start) + insert + ta.value.slice(pos);
    var caret = st.start + insert.length;
    ta.focus();
    try { ta.setSelectionRange(caret, caret); } catch (e) {}
    autoGrow(ta);
    hideMentionBox();
  }
  function mentionKeydown(e) {
    var box = $("#mentionBox");
    if (!box || box.hidden) return false;
    var st = mentionState();
    if (!st.candidates.length) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      st.index = (st.index + (e.key === "ArrowDown" ? 1 : -1) + st.candidates.length) % st.candidates.length;
      $$("#mentionBox button").forEach(function (b, i) { b.classList.toggle("sel", i === st.index); });
      return true;
    }
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      if (st.kind === "emoji") applyEmojiMention(st.candidates[st.index].name);
      else applyMention(st.candidates[st.index].username);
      return true;
    }
    if (e.key === "Escape") { e.preventDefault(); hideMentionBox(); return true; }
    return false;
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
  function displayName(u) {
    if (!u) return "";
    return (S.nicknames && S.nicknames[u.id]) || u.nickname || u.name || "";
  }
  function renderUserRows(container, users, opts) {
    opts = opts || {};
    if (!users.length) {
      container.innerHTML = '<p class="hint" style="text-align:center;padding:1.2rem">No contacts yet. Ask a friend for their Pulse code and send them a request above — people only appear here after they accept.</p>';
      return;
    }
    container.innerHTML = users.map(function (u) {
      var right = opts.selectable
        ? '<span class="check' + (S.groupSelected[u.id] ? " on" : "") + '">' + (S.groupSelected[u.id] ? "✓" : "") + "</span>"
        : '<span style="color:var(--accent);font-weight:700;font-size:.88rem">Chat →</span>';
      return '<button type="button" class="user-row" data-user="' + esc(u.id) + '">' +
        avatarHTML({ name: displayName(u), color: u.color, emoji: u.avatar, online: !!u.online, status: u.status }) +
        '<span class="meta"><b>' + esc(displayName(u)) + '</b><span>@' + esc(u.username) + (u.pronouns ? " · " + esc(u.pronouns) : "") + (u.bio ? " · " + esc(u.bio) : "") + (u.online ? " · online" : "") + "</span></span>" +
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
      toast("You're in on-device mode. Start the server (python3 server.py), open the app, then share that address.");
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
  function updateContactBadge(count) {
    var badge = $("#contactBadge");
    if (!badge) return;
    badge.hidden = !count;
    badge.textContent = count > 9 ? "9+" : String(count || 0);
  }
  function renderContactRequests(data) {
    S.contactsData = data;
    var incoming = (data && data.incoming) || [], outgoing = (data && data.outgoing) || [];
    updateContactBadge(incoming.length);
    var el = $("#contactRequests");
    if (!el) return;
    var html = "";
    if (incoming.length) {
      html += '<div class="field"><label>Requests for you</label>' + incoming.map(function (r) {
        var u = r.user || {};
        return '<div class="member-row">' +
          avatarHTML({ name: u.name || "?", color: u.color, emoji: u.avatar, size: "small", online: !!u.online, status: u.status }) +
          '<span class="meta"><b>' + esc(u.name || "Unknown") + '</b><span>@' + esc(u.username || "") +
          (r.message ? " · “" + esc(r.message) + "”" : " wants to chat with you") + "</span></span>" +
          '<button type="button" class="btn btn-primary" style="padding:.35rem .7rem;font-size:.82rem" data-accept-contact="' + esc(r.id) + '">Accept</button>' +
          '<button type="button" class="kick-btn" data-decline-contact="' + esc(r.id) + '">Decline</button></div>';
      }).join("") + "</div>";
    }
    if (outgoing.length) {
      html += '<p class="hint" style="margin:0 0 .8rem">Waiting for: ' + outgoing.map(function (r) {
        return esc((r.user && r.user.name) || "someone");
      }).join(", ") + " to accept your request.</p>";
    }
    el.innerHTML = html;
  }
  function loadContacts() {
    return apiContacts().then(function (data) { renderContactRequests(data); return data; });
  }
  function openUsersModal() {
    openModal("#usersModal");
    var inv = $("#inviteLinkInput");
    if (inv) inv.value = inviteLink() || "Start the server, then share the app's address";
    $("#userSearch").value = "";
    loadContacts().catch(function () {});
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
    if (!isGroup) {
      var peer = members.filter(function (u) { return S.me && u.id !== S.me.id; })[0];
      if (peer) {
        var peerNick = (S.nicknames && S.nicknames[peer.id]) || peer.nickname || "";
        html += '<div class="field"><label for="nicknameInput">Custom name for this person (only you see it)</label>' +
          '<div style="display:flex;gap:.5rem"><input id="nicknameInput" type="text" maxlength="40" value="' + esc(peerNick) + '" placeholder="e.g. Sam (work)" style="flex:1">' +
          '<button class="btn btn-primary" id="saveNicknameBtn" type="button" data-user="' + esc(peer.id) + '">Save</button></div>' +
          '<p class="hint" style="margin:.4rem 0 0">Shown instead of their display name in your chats. Leave blank and Save to clear it — they never see this.</p></div>';
      }
    }
    if (isGroup) {
      html += '<div class="field"><label for="renameInput">Group name</label><div style="display:flex;gap:.5rem"><input id="renameInput" type="text" maxlength="60" value="' + esc(c.name) + '" style="flex:1"><button class="btn btn-primary" id="renameBtn" type="button">Rename</button></div></div>';
      html += '<div class="field"><label>Group photo</label><div style="display:flex;gap:.5rem;flex-wrap:wrap">' +
        '<button class="btn btn-ghost" id="groupPhotoBtn" type="button">' + (c.photo ? "Change photo" : "Add photo") + "</button>" +
        (c.photo ? '<button class="btn btn-ghost" id="removeGroupPhotoBtn" type="button">Remove photo</button>' : "") +
        "</div></div>";
      if (c.joinCode) {
        var joinLink = inviteLink() + "?join=" + encodeURIComponent(c.joinCode);
        html += '<div class="field"><label for="joinLinkInput">Invite link — anyone with it can join this group</label>' +
          '<div style="display:flex;gap:.5rem"><input id="joinLinkInput" type="text" readonly value="' + esc(joinLink) + '" style="flex:1"><button class="btn btn-ghost" id="copyJoinBtn" type="button">Copy link</button></div></div>';
      }
    }
    html += '<div class="field"><label>Chat options (just for you)</label><div style="display:flex;gap:.5rem;flex-wrap:wrap">' +
      '<button class="btn btn-ghost" type="button" data-pref="pinned">' + (c.pinned ? "Unpin chat" : "Pin chat") + "</button>" +
      '<button class="btn btn-ghost" type="button" data-pref="archived">' + (c.archived ? "Unarchive" : "Archive") + "</button>" +
      '<button class="btn btn-ghost" type="button" data-pref="muted">' + (c.muted ? "Unmute" : "Mute notifications") + "</button></div></div>";
    html += "<h4 style=\"margin:1.1rem 0 .5rem\">People (" + members.length + ")</h4>" +
      members.map(function (u) {
        var isMe = S.me && u.id === S.me.id;
        var canKick = isGroup && S.me && c.createdBy === S.me.id && !isMe;
        return '<div class="member-row">' + avatarHTML({ name: displayName(u), color: u.color, emoji: u.avatar, size: "small", online: !!u.online, status: u.status }) +
          '<span class="meta"><b>' + esc(displayName(u)) + (isMe ? " (you)" : "") + '</b><span>@' + esc(u.username) + (u.pronouns ? " · " + esc(u.pronouns) : "") + (u.bio ? " · " + esc(u.bio) : "") + "</span></span>" +
          (!isMe ? '<button type="button" class="btn btn-ghost" style="padding:.3rem .6rem;font-size:.8rem" data-nickname-user="' + esc(u.id) + '">Custom name</button>' : "") +
          (canKick ? '<button type="button" class="kick-btn" data-kick="' + esc(u.id) + '">Remove</button>'
                     : '<span class="hint">' + esc(isMe ? "" : lastSeenText(u)) + "</span>") + "</div>";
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
    var pPron = $("#profilePronouns"); if (pPron) pPron.value = S.me.pronouns || "";
    S.profileAvatarData = S.me.avatar || "";
    var rmPhoto = $("#removeProfilePhotoBtn");
    if (rmPhoto) rmPhoto.hidden = !(S.me.avatar && S.me.avatar.indexOf("data:image/") === 0);
    var codeInput = $("#myContactCode");
    if (codeInput) {
      codeInput.value = S.contactCode || S.me.contactCode || "";
      if (!codeInput.value) {
        apiMe().then(function (d) {
          if (d.user && d.user.contactCode) { S.contactCode = d.user.contactCode; codeInput.value = d.user.contactCode; }
        }).catch(function () {});
      }
    }
    var pStatus = $("#profileStatus"); if (pStatus) pStatus.value = S.me.status || "online";
    var pStatusText = $("#profileStatusText"); if (pStatusText) pStatusText.value = S.me.statusText || "";
    $("#profileNewPw").value = ""; $("#profileCurPw").value = ""; $("#profileCurPwField").hidden = true;
    S.profileColor = S.me.color || PALETTE[0];
    renderSwatches();
    updateProfilePreview();
    $("#muteSwitch").checked = S.muted;
    $("#notifSwitch").checked = ("Notification" in window) && Notification.permission === "granted";
    var ps = $("#pushStatus");
    if (ps) {
      if (!("Notification" in window) || !("PushManager" in window)) {
        ps.textContent = "This browser doesn't support push here. Push needs an HTTPS site (or localhost) in Chrome, Edge, Firefox or Safari.";
      } else if (!serverMode()) {
        ps.textContent = "Run the Pulse server (python3 server.py) to enable push notifications.";
      } else if (Notification.permission === "granted") {
        ps.textContent = "Push is allowed in this browser. Tap the button above to (re)connect this device.";
        if ("serviceWorker" in navigator) {
          navigator.serviceWorker.ready.then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
            if (sub) ps.textContent = "Push notifications are ON for this browser ✓";
          }).catch(function () {});
        }
      } else {
        ps.textContent = "Push alerts arrive even when Pulse is closed. Needs HTTPS (or localhost) and your permission.";
      }
    }
    applyTheme(currentTheme());
  }
  function renderSwatches() {
    $("#colorSwatches").innerHTML = PALETTE.map(function (col) {
      return '<button type="button" class="swatch' + (col === S.profileColor ? " sel" : "") + '" data-color="' + col + '" style="background:' + col + '" aria-label="Avatar color ' + col + '"></button>';
    }).join("");
    var custom = $("#profileColorCustom");
    if (custom && /^#[0-9a-f]{6}$/i.test(S.profileColor || "")) custom.value = S.profileColor;
  }
  function updateProfilePreview() {
    var preview = avatarHTML({ name: $("#profileName").value || (S.me && S.me.name) || "?", color: S.profileColor, emoji: S.profileAvatarData || "", size: "large", online: null })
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
    if (user && user.contactCode) S.contactCode = user.contactCode;
    if (user && user.nicknames) S.nicknames = user.nicknames;
    loadContacts().catch(function () {});
    $("#authView").hidden = true;
    $("#appView").hidden = false;
    $("#offlineBanner").hidden = S.mode !== "local";
    renderMyBits();
    if (S.mode === "local") connectLocal(); else connectEvents();
    maybeEnablePushSilent();
    loadCustomEmoji();
    return apiUsers("").then(function () { return refreshConversations(); }).then(function (convs) {
      renderConversations();
      var params = new URLSearchParams(location.search);
      var joinCode = params.get("join");
      var wantConv = params.get("conv");
      if (S.mode === "server" && joinCode) {
        try { history.replaceState({}, "", "/app"); } catch (e) {}
        return apiJoinCode(joinCode).then(function (conv) {
          return refreshConversations().then(function () { openConversation(conv.id); toast("Joined " + (conv.name || "the group") + " ✓"); return convs; });
        }).catch(function (err) { toast(err.message || "That invite link didn't work."); return convs; });
      }
      if (wantConv && convs.some(function (c) { return c.id === wantConv; })) {
        openConversation(wantConv);
      } else if (window.innerWidth > 840 && convs.length) {
        openConversation(convs[0].id);
      }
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
    bind("#archivedBtn", "click", function () {
      S.showArchived = !S.showArchived;
      renderConversations();
    });
    bind("#savedBtn", "click", openSavedModal);
    bind("#savedList", "click", function (e) {
      var b = e.target.closest("[data-saved-conv]");
      if (!b) return;
      $("#savedModal").hidden = true;
      openConversation(b.getAttribute("data-saved-conv")).then(function () {
        setTimeout(function () { scrollToMessage(b.getAttribute("data-saved-msg")); }, 120);
      });
    });
    bind("#voiceCallBtn", "click", function () { startCall("audio"); });
    bind("#videoCallBtn", "click", function () { startCall("video"); });
    bind("#pollBtn", "click", openPollModal);
    bind("#pollAddOptionBtn", "click", function () {
      renderPollOptions($$(".poll-option-input").length + 1);
    });
    bind("#pollOptions", "click", function (e) {
      if (e.target.closest("[data-remove-opt]")) renderPollOptions($$(".poll-option-input").length - 1);
    });
    bind("#createPollBtn", "click", function () {
      var c = activeConv(); if (!c) return;
      var question = $("#pollQuestion").value.trim();
      var options = $$(".poll-option-input").map(function (i) { return i.value.trim(); }).filter(Boolean);
      if (!question) { toast("A poll needs a question."); return; }
      if (options.length < 2) { toast("Add at least two options."); return; }
      apiPoll(c.id, question, options).then(function (m) {
        if (!S.messages.some(function (x) { return x.id === m.id; })) { S.messages.push(m); S.messages.sort(function (a, b) { return a.ts - b.ts; }); }
        renderMessages(false);
        refreshConversations();
        $("#pollModal").hidden = true;
        toast("Poll created ✓");
      }).catch(function (err) { toast(err.message); });
    });
    bind("#forwardList", "click", function (e) {
      var b = e.target.closest("[data-forward-to]");
      if (!b || !S.forwardedMsgId) return;
      apiForward(S.forwardedMsgId, b.getAttribute("data-forward-to")).then(function () {
        $("#forwardModal").hidden = true;
        toast("Forwarded ✓");
      }).catch(function (err) { toast(err.message); });
    });
    bind("#pinnedBar", "click", function (e) {
      var id = e.currentTarget.getAttribute("data-pinmsg");
      if (id) scrollToMessage(id);
    });
    bind("#mentionBox", "mousedown", function (e) {
      var eb = e.target.closest("[data-emoji-mention]");
      if (eb) { e.preventDefault(); applyEmojiMention(eb.getAttribute("data-emoji-mention")); return; }
      var b = e.target.closest("[data-mention]");
      if (b) { e.preventDefault(); applyMention(b.getAttribute("data-mention")); }
    });
    bind("#acceptCallBtn", "click", acceptIncomingCall);
    bind("#declineCallBtn", "click", declineIncomingCall);
    bind("#endCallBtn", "click", endActiveCall);
    bind("#muteCallBtn", "click", function (e) {
      if (!S.call || !S.call.stream) return;
      var track = S.call.stream.getAudioTracks()[0];
      if (!track) return;
      track.enabled = !track.enabled;
      e.currentTarget.classList.toggle("off", !track.enabled);
      toast(track.enabled ? "Microphone on" : "Microphone muted");
    });
    bind("#shareCallBtn", "click", function (e) {
      var call = S.call;
      if (!call || !call.pc) return;
      if (call.sharing) { stopShare(); toast("Screen share stopped"); return; }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
        toast("Screen sharing isn't supported in this browser."); return;
      }
      navigator.mediaDevices.getDisplayMedia({ video: true }).then(function (dstream) {
        var track = dstream.getVideoTracks()[0];
        if (!track) return;
        var sender = call.pc.getSenders().filter(function (s) { return s.track && s.track.kind === "video"; })[0];
        if (!sender) {
          dstream.getTracks().forEach(function (t) { t.stop(); });
          toast("Start a video call first, then share your screen."); return;
        }
        call.camTrack = sender.track;
        return sender.replaceTrack(track).then(function () {
          call.sharing = true; call.shareStream = dstream;
          $("#localVideo").srcObject = dstream;
          e.currentTarget.classList.add("off");
          e.currentTarget.title = "Stop sharing";
          $("#callStatus").textContent = "Sharing your screen";
          track.onended = function () { stopShare(); toast("Screen share stopped"); };
        });
      }).catch(function () { toast("Screen share was cancelled."); });
    });
    bind("#camCallBtn", "click", function (e) {
      if (!S.call || !S.call.stream) return;
      var track = S.call.stream.getVideoTracks()[0];
      if (!track) return;
      track.enabled = !track.enabled;
      e.currentTarget.classList.toggle("off", !track.enabled);
      toast(track.enabled ? "Camera on" : "Camera off");
    });
    bind("#groupPhotoInput", "change", function (e) {
      var file = e.target.files && e.target.files[0];
      e.target.value = "";
      var c = activeConv();
      if (!file || !c) return;
      compressImageToDataUrl(file).then(function (dataUrl) {
        return apiGroupPhoto(c.id, dataUrl);
      }).then(function (conv) {
        var i = S.convs.findIndex(function (x) { return x.id === conv.id; });
        if (i >= 0) S.convs[i] = conv;
        $("#infoModal").hidden = true;
        renderConversations(); renderChatHead();
        toast("Group photo updated ✓");
      }).catch(function (err) { toast(err.message || "Couldn't set that photo."); });
    });
    bind("#emojiFile", "change", function (e) {
      var file = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!file) return;
      var name = (file.name || "").replace(/\.[^.]*$/, "").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 24);
      if (name.length < 2) name = "emoji" + (Date.now() % 10000);
      compressEmojiToDataUrl(file).then(function (dataUrl) {
        return apiEmojiAdd(name, dataUrl);
      }).then(function (em) {
        S.customEmoji.push(em);
        renderEmojiGrid();
        toast("Added :" + em.name + ": — type :" + em.name + ": in any chat");
      }).catch(function (err) { toast(err.message || "Couldn't add that emoji."); });
    });
    bind("#pushBtn", "click", function () {
      var st = $("#pushStatus");
      if (st) st.textContent = "Setting up push…";
      apiPushSubscribe().then(function () {
        if (st) st.textContent = "Push notifications are on for this browser — you'll get alerts even when Pulse is closed.";
        var sw = $("#notifSwitch"); if (sw) sw.checked = true;
        toast("Push notifications on ✓");
      }).catch(function (err) {
        if (st) st.textContent = err.message;
        toast(err.message);
      });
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
      function applyNickname(userId, nick) {
        apiSetNickname(userId, nick).then(function (d) {
          if (d.nicknames) S.nicknames = d.nicknames;
          else {
            S.nicknames = S.nicknames || {};
            if (nick) S.nicknames[userId] = nick; else delete S.nicknames[userId];
          }
          refreshConversations().then(function () { renderInfoModal(); renderChatHead(); });
          toast(nick ? "Custom name saved ✓" : "Custom name cleared");
        }).catch(function (err) { toast(err.message || "Couldn't save that name."); });
      }
      if (e.target.id === "saveNicknameBtn") {
        var nickInput = $("#nicknameInput");
        applyNickname(e.target.getAttribute("data-user"), nickInput ? nickInput.value : "");
        return;
      }
      var nickBtn = e.target.closest("[data-nickname-user]");
      if (nickBtn) {
        var nickId = nickBtn.getAttribute("data-nickname-user");
        var nickPerson = (c.members || []).filter(function (u) { return u.id === nickId; })[0];
        var realName = nickPerson ? (nickPerson.username || nickPerson.id) : "this person";
        var currentNick = (S.nicknames && S.nicknames[nickId]) || "";
        var entered = window.prompt("Custom name for @" + realName + " (only you see this; blank clears it):", currentNick);
        if (entered !== null) applyNickname(nickId, entered);
        return;
      }
      if (e.target.id === "addMemberBtn") {
        var uidAdd = $("#addMemberSelect").value;
        apiAddMember(c.id, uidAdd).then(function () { renderInfoModal(); refreshConversations(); toast("Person added ✓"); })
          .catch(function (err) { toast(err.message); });
      }
      var prefBtn = e.target.closest("[data-pref]");
      if (prefBtn) {
        var key = prefBtn.getAttribute("data-pref");
        var patch = {};
        patch[key] = !c[key];
        apiPref(c.id, patch).then(function (conv) {
          var i = S.convs.findIndex(function (x) { return x.id === conv.id; });
          if (i >= 0) S.convs[i] = conv;
          renderInfoModal(); renderConversations(); renderChatHead();
          toast(key === "pinned" ? (conv.pinned ? "Chat pinned ✓" : "Chat unpinned")
            : key === "archived" ? (conv.archived ? "Chat archived" : "Chat unarchived ✓")
            : (conv.muted ? "Notifications muted for this chat" : "Notifications back on ✓"));
        }).catch(function (err) { toast(err.message); });
        return;
      }
      var kickBtn = e.target.closest("[data-kick]");
      if (kickBtn) {
        var kickId = kickBtn.getAttribute("data-kick");
        var person = (c.members || []).filter(function (u) { return u.id === kickId; })[0];
        confirmDialog("Remove " + (person ? person.name : "this person") + "?", "They'll no longer see this group's messages.").then(function (ok) {
          if (!ok) return;
          apiKick(c.id, kickId).then(function () { renderInfoModal(); refreshConversations(); renderChatHead(); toast("Removed ✓"); })
            .catch(function (err) { toast(err.message); });
        });
        return;
      }
      if (e.target.id === "copyJoinBtn") {
        var jl = $("#joinLinkInput");
        copyText(jl ? jl.value : "", "Group invite link copied — share it so anyone can join");
      }
      if (e.target.id === "groupPhotoBtn") { $("#groupPhotoInput").click(); }
      if (e.target.id === "removeGroupPhotoBtn") {
        apiGroupPhoto(c.id, "").then(function (conv) {
          var i = S.convs.findIndex(function (x) { return x.id === conv.id; });
          if (i >= 0) S.convs[i] = conv;
          renderInfoModal(); renderConversations(); renderChatHead();
          toast("Group photo removed");
        }).catch(function (err) { toast(err.message); });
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
    ta.addEventListener("input", function () { autoGrow(ta); maybeSendTyping(); updateMentionBox(ta); updateComposerButtons(); });
    ta.addEventListener("click", function () { updateMentionBox(ta); });
    ta.addEventListener("keydown", function (e) {
      if (mentionKeydown(e)) return;
      if (e.key === "Escape" && S.editingId) { e.preventDefault(); cancelEdit(); return; }
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendCurrent(); }
    });
    bind("#sendBtn", "click", sendCurrent);
    bind("#cancelReplyBtn", "click", function () { setReply(null); });
    bind("#cancelEditBtn", "click", function () { cancelEdit(); $("#composerInput").focus(); });
    bind("#emojiBtn", "click", function () { toggleEmojiPanel("composer", null); });
    bind("#emojiPanel", "click", function (e) {
      if (e.target.closest("[data-upload-emoji]")) { $("#emojiFile").click(); return; }
      var cb = e.target.closest("[data-custom-emoji]");
      if (cb) {
        var token = ":" + cb.getAttribute("data-custom-emoji") + ":";
        if (S.emojiTarget === "react" && S.reactMsgId) {
          doReact(S.reactMsgId, token);
          $("#emojiPanel").hidden = true; S.reactMsgId = null;
        } else {
          insertAtCursor(ta, token + " ");
          updateMentionBox(ta);
        }
        return;
      }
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
      if (Date.now() < (S.suppressClickUntil || 0)) return; // trailing tap after long-press
      var vote = e.target.closest("[data-vote]");
      if (vote) {
        apiVote(vote.getAttribute("data-msg"), parseInt(vote.getAttribute("data-vote"), 10)).then(function (m) {
          for (var i = 0; i < S.messages.length; i++) if (S.messages[i].id === m.id) S.messages[i] = m;
          renderMessages(true);
        }).catch(function (err) { toast(err.message); });
        return;
      }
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
      if (quote) { scrollToMessage(quote.getAttribute("data-scrollto")); return; }
      // Touch: tapping a message reveals its actions (React / Reply /
      // Edit / More) — there's no hover on iPad. Tap again to hide.
      if (COARSE_POINTER) {
        var row = e.target.closest(".msg-row");
        if (row && !e.target.closest("a,audio,video")) {
          var wasShown = row.classList.contains("show-actions");
          $$(".msg-row.show-actions").forEach(function (r) { r.classList.remove("show-actions"); });
          if (!wasShown) row.classList.add("show-actions");
        }
      }
    });
    // Long-press a message (touch) opens the full menu, like right-click.
    var msgBox = $("#messages"), lpTimer = null, lpX = 0, lpY = 0;
    function lpCancel() { if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; } }
    msgBox.addEventListener("pointerdown", function (e) {
      if (e.pointerType === "mouse") return;
      var row = e.target.closest && e.target.closest(".msg-row");
      if (!row) return;
      lpX = e.clientX; lpY = e.clientY; lpCancel();
      lpTimer = setTimeout(function () {
        lpTimer = null;
        S.suppressClickUntil = Date.now() + 800;
        $$(".msg-row.show-actions").forEach(function (r) { r.classList.remove("show-actions"); });
        openMessageMenu(row.id.replace(/^msg_/, ""));
        if (navigator.vibrate) { try { navigator.vibrate(10); } catch (err) {} }
      }, 420);
    });
    msgBox.addEventListener("pointermove", function (e) {
      if (lpTimer && (Math.abs(e.clientX - lpX) > 12 || Math.abs(e.clientY - lpY) > 12)) lpCancel();
    });
    ["pointerup", "pointercancel", "pointerleave"].forEach(function (t) { msgBox.addEventListener(t, lpCancel); });
    msgBox.addEventListener("contextmenu", function (e) {
      var row = e.target.closest && e.target.closest(".msg-row");
      if (!row) return;
      e.preventDefault();
      S.suppressClickUntil = Date.now() + 800;
      openMessageMenu(row.id.replace(/^msg_/, ""));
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
      if (Date.now() < (S.suppressClickUntil || 0)) return; // don't instantly close a just-opened long-press menu
      var sheet = $("#contextSheet");
      if (!sheet.hidden && !e.target.closest("#contextSheet") && !e.target.closest("[data-act='menu']")) closeContext();
    });
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      closeContext();
      $("#lightbox").hidden = true;
      ["#usersModal", "#groupModal", "#profileModal", "#infoModal", "#searchModal", "#pollModal", "#forwardModal", "#savedModal"].forEach(function (sel) { $(sel).hidden = true; });
      cancelEdit();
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
    function sendContactRequestFromModal() {
      var codeEl = $("#contactCodeInput"), msgEl = $("#contactCodeMsg");
      var code = codeEl ? codeEl.value.trim() : "";
      if (!code) { toast("Paste your friend's Pulse code first (from their profile)."); if (codeEl) codeEl.focus(); return; }
      var btn = $("#sendContactRequestBtn"); if (btn) btn.disabled = true;
      apiRequestByCode(code, msgEl ? msgEl.value.trim() : "").then(function (d) {
        if (btn) btn.disabled = false;
        if (codeEl) codeEl.value = ""; if (msgEl) msgEl.value = "";
        if (d.status === "accepted") {
          toast("You're connected ✓");
          loadContacts().catch(function () {});
          $("#usersModal").hidden = true;
          if (d.conversation) return refreshConversations().then(function () { openConversation(d.conversation.id); });
          loadUsersInto($("#userList"), "", {});
        } else {
          toast("Request sent — " + ((d.user && d.user.name) || "they") + " will see it in Pulse and can accept or decline");
          loadContacts().catch(function () {});
        }
      }).catch(function (err) {
        if (btn) btn.disabled = false;
        toast(err.message || "Couldn't send that request.");
      });
    }
    bind("#sendContactRequestBtn", "click", sendContactRequestFromModal);
    bind("#contactCodeInput", "keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); sendContactRequestFromModal(); } });
    bind("#contactRequests", "click", function (e) {
      var acc = e.target.closest("[data-accept-contact]");
      var dec = e.target.closest("[data-decline-contact]");
      var id = acc ? acc.getAttribute("data-accept-contact") : dec ? dec.getAttribute("data-decline-contact") : null;
      if (!id) return;
      apiRespondContact(id, !!acc).then(function (d) {
        loadContacts().catch(function () {});
        loadUsersInto($("#userList"), $("#userSearch").value.trim(), {});
        if (acc) {
          toast("Contact added ✓");
          if (d.conversation) {
            $("#usersModal").hidden = true;
            return refreshConversations().then(function () { openConversation(d.conversation.id); });
          }
          refreshConversations();
        } else {
          toast("Request declined");
        }
      }).catch(function (err) { toast(err.message || "Couldn't update that request."); });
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
    bind("#profileColorCustom", "input", function (e) {
      S.profileColor = e.target.value;
      renderSwatches(); updateProfilePreview();
    });
    bind("#profilePhotoBtn", "click", function () { var i = $("#profilePhotoInput"); if (i) i.click(); });
    bind("#profilePhotoInput", "change", function (e) {
      var file = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!file) return;
      squareImageToDataUrl(file).then(function (dataUrl) {
        S.profileAvatarData = dataUrl;
        var rm = $("#removeProfilePhotoBtn"); if (rm) rm.hidden = false;
        updateProfilePreview();
        toast("Photo picked — click Save changes to apply it");
      }).catch(function () { toast("Couldn't read that image. Try a JPG or PNG."); });
    });
    bind("#removeProfilePhotoBtn", "click", function () {
      S.profileAvatarData = "";
      var rm = $("#removeProfilePhotoBtn"); if (rm) rm.hidden = true;
      updateProfilePreview();
      toast("Photo removed — click Save changes to apply");
    });
    bind("#copyContactCodeBtn", "click", function () {
      var v = ($("#myContactCode") || {}).value || S.contactCode || "";
      if (!v) { toast("Your code isn't loaded yet — reopen your profile."); return; }
      copyText(v, "Pulse code copied — send it to someone you want to connect with");
    });
    bind("#resetContactCodeBtn", "click", function () {
      confirmDialog("Reset your Pulse code?", "Your old code will stop working immediately. Anyone who hasn't used it yet will need the new one.").then(function (ok) {
        if (!ok) return;
        apiResetContactCode().then(function (d) {
          if (d.contactCode) S.contactCode = d.contactCode;
          if (d.user && d.user.contactCode) S.contactCode = d.user.contactCode;
          var input = $("#myContactCode"); if (input) input.value = S.contactCode || "";
          toast("New Pulse code generated ✓");
        }).catch(function (err) { toast(err.message || "Couldn't reset your code."); });
      });
    });
    bind("#profileNewPw", "input", function (e) {
      $("#profileCurPwField").hidden = !e.target.value;
    });
    bind("#profileForm", "submit", function (e) {
      e.preventDefault();
      var patch = {
        name: $("#profileName").value.trim(),
        bio: $("#profileBio").value.trim(),
        pronouns: (($("#profilePronouns") || {}).value || "").trim(),
        avatar: S.profileAvatarData || "",
        color: S.profileColor,
        status: ($("#profileStatus") || {}).value || "online",
        statusText: (($("#profileStatusText") || {}).value || "").trim()
      };
      if (!patch.name) { toast("Display name can't be empty."); return; }
      var newPw = $("#profileNewPw").value;
      if (newPw) { patch.currentPassword = $("#profileCurPw").value; patch.newPassword = newPw; }
      apiUpdateMe(patch).then(function (d) {
        S.me = d.user;
        if (d.user && d.user.contactCode) S.contactCode = d.user.contactCode;
        renderMyBits(); renderConversations(); renderChatHead();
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
      : "No server found — on-device mode (saved on this device only)";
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
    if (/^https?:$/.test(location.protocol)) {
      fetchWithTimeout(location.origin + "/api/health", 2200).then(function (res) {
        if (!res.ok) throw new Error("no api");
        S.mode = "server";
        setServerStatus(true);
        if (S.token) {
          return apiMe().then(function (d) { return enterApp(d.user); })
            .catch(function () { S.token = ""; try { localStorage.removeItem("pulse_token"); } catch (e) {} showAuthView(); });
        }
        showAuthView();
        return null;
      }).catch(function () {
        startLocal();
      });
    } else {
      startLocal();
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
