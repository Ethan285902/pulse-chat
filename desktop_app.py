#!/usr/bin/env python3
"""Pulse desktop app entry point.

Starts the Pulse server (server.py) on a free localhost port inside this
process, then opens it in a native desktop window: Qt WebEngine (a
bundled Chromium) on Windows, pywebview elsewhere. If the native
window is unavailable it falls back to the default browser — except
on Windows, where a failed window shows an error dialog instead of
opening Edge/Chrome.

Data (accounts + messages) is stored in a per-user app-data folder:
  macOS:   ~/Library/Application Support/Pulse/data.json
  Windows: %APPDATA%\\Pulse\\data.json
  Linux:   ~/.local/share/pulse/data.json
Override with the PULSE_DATA environment variable. Set PULSE_PORT to
force a specific localhost port (otherwise a free port is chosen).
"""
import json
import os
import re
import shlex
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import webbrowser
import zipfile

APP_NAME = "Pulse"
APP_VERSION = "1.2.0"
UPDATE_REPO = os.environ.get("PULSE_UPDATE_REPO", "Ethan285902/pulse-chat")
_LOG_PATH = None


def log(msg):
    """Print to stdout and append to <app-data>/pulse.log (windowed apps
    have no console, so the file log is how failures are diagnosable)."""
    global _LOG_PATH
    line = "[pulse-desktop] %s" % msg
    print(line, flush=True)
    try:
        if _LOG_PATH is None:
            _LOG_PATH = os.path.join(app_data_dir(), "pulse.log")
        with open(_LOG_PATH, "a", encoding="utf-8") as fh:
            fh.write(line + "\n")
    except Exception:
        pass


def app_data_dir():
    if sys.platform == "darwin":
        base = os.path.join(os.path.expanduser("~"), "Library", "Application Support")
    elif sys.platform.startswith("win"):
        base = os.environ.get("APPDATA") or os.path.expanduser("~")
    else:
        base = os.environ.get("XDG_DATA_HOME") or os.path.join(os.path.expanduser("~"), ".local", "share")
    path = os.path.join(base, APP_NAME.lower())
    os.makedirs(path, exist_ok=True)
    return path


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


# ----------------------------------------------------------------------
# Auto-update: check GitHub Releases, download the new desktop app in the
# background, and (when the user clicks "Install & restart") swap it in
# and relaunch. macOS ships Pulse.app; Windows ships the Go launcher exe
# (which tells us its own path via PULSE_LAUNCHER_EXE). Anything else
# (dev runs, browser fallback) just links to the release page.
# Disable with PULSE_NO_UPDATE=1.
# ----------------------------------------------------------------------

def current_version():
    return os.environ.get("PULSE_APP_VERSION") or APP_VERSION


def _version_tuple(version):
    parts = []
    for chunk in str(version).strip().lstrip("vV").split("."):
        m = re.match(r"\d+", chunk)
        parts.append(int(m.group(0)) if m else 0)
    while len(parts) < 3:
        parts.append(0)
    return tuple(parts[:3])


def is_newer(latest, current):
    return _version_tuple(latest) > _version_tuple(current)


def parse_release(data):
    """Pure parser for a GitHub Releases API object (unit-testable)."""
    if not isinstance(data, dict):
        return None
    tag = str(data.get("tag_name") or "")
    version = tag.strip().lstrip("vV")
    if not version:
        return None
    assets = {}
    for asset in data.get("assets") or []:
        name = asset.get("name")
        url = asset.get("browser_download_url")
        if name and url:
            assets[name] = url
    return {"version": version, "tag": tag,
            "url": data.get("html_url") or "",
            "notes": (data.get("body") or "")[:4000],
            "assets": assets}


def fetch_latest_release():
    api_url = os.environ.get("PULSE_UPDATE_API") or (
        "https://api.github.com/repos/%s/releases/latest" % UPDATE_REPO)
    req = urllib.request.Request(api_url, headers={
        "User-Agent": "PulseDesktop/%s" % current_version(),
        "Accept": "application/vnd.github+json"})
    with urllib.request.urlopen(req, timeout=10) as resp:
        return parse_release(json.loads(resp.read().decode("utf-8")))


def _download(url, dest):
    os.makedirs(os.path.dirname(os.path.abspath(dest)), exist_ok=True)
    tmp = dest + ".part"
    req = urllib.request.Request(url, headers={
        "User-Agent": "PulseDesktop/%s" % current_version()})
    with urllib.request.urlopen(req, timeout=30) as resp, open(tmp, "wb") as fh:
        shutil.copyfileobj(resp, fh, 1024 * 256)
    os.replace(tmp, dest)
    return dest


def mac_bundle_path():
    """Path of the enclosing .app bundle when frozen, else None."""
    exe = os.path.abspath(sys.executable or "")
    marker = os.sep + ".app" + os.sep + "Contents" + os.sep
    idx = exe.find(marker)
    if idx < 0:
        return None
    bundle = exe[:idx + len(os.sep + ".app")]
    return bundle if os.path.isdir(bundle) else None


def prepare_update(release):
    """Download whatever we can install automatically. Returns a pending
    dict: mode 'install' (ready to swap in) or 'page' (link only)."""
    version = release["version"]
    page = {"mode": "page", "version": version, "url": release.get("url") or ""}
    if os.environ.get("PULSE_NO_UPDATE"):
        return page
    if sys.platform == "darwin":
        bundle = mac_bundle_path()
        url = (release.get("assets") or {}).get("Pulse-macOS.zip")
        if bundle and url and getattr(sys, "frozen", False):
            dest = os.path.join(app_data_dir(), "updates",
                                "Pulse-macOS-%s.zip" % version)
            if not (os.path.exists(dest) and os.path.getsize(dest) > 100000):
                _download(url, dest)
            return {"mode": "install", "kind": "mac", "version": version,
                    "zip": dest, "bundle": bundle, "url": release.get("url") or ""}
    elif sys.platform.startswith("win"):
        url = (release.get("assets") or {}).get("Pulse.exe")
        launcher = os.environ.get("PULSE_LAUNCHER_EXE")
        if url and launcher and os.path.isfile(launcher):
            new_exe = launcher + ".new"
            if not (os.path.exists(new_exe) and os.path.getsize(new_exe) > 1000000):
                _download(url, new_exe)
            return {"mode": "install", "kind": "windows", "version": version,
                    "new_exe": new_exe, "launcher": launcher,
                    "url": release.get("url") or ""}
    return page


def _safe_extract(zip_path, dest_dir):
    with zipfile.ZipFile(zip_path) as zf:
        for member in zf.infolist():
            name = member.filename
            if name.startswith("/") or ".." in name.split("/"):
                continue
            zf.extract(member, dest_dir)


def _find_app_bundle(root):
    cand = os.path.join(root, "Pulse.app")
    if os.path.isdir(cand):
        return cand
    for entry in sorted(os.listdir(root)):
        cand = os.path.join(root, entry)
        if os.path.isdir(os.path.join(cand, "Pulse.app")):
            return os.path.join(cand, "Pulse.app")
        if entry.endswith(".app"):
            return cand
    return None


def _quit_soon():
    threading.Timer(1.2, lambda: os._exit(0)).start()


def apply_mac_update(pending):
    extract_dir = tempfile.mkdtemp(prefix="pulse-update-")
    _safe_extract(pending["zip"], extract_dir)
    new_bundle = _find_app_bundle(extract_dir)
    if not new_bundle:
        raise RuntimeError("Downloaded zip did not contain Pulse.app")
    log_path = os.path.join(app_data_dir(), "pulse.log")
    script_path = os.path.join(app_data_dir(), "apply-update.sh")
    script = "\n".join([
        "#!/bin/sh",
        "LOG=%s" % shlex.quote(log_path),
        'echo "[pulse-update] waiting for Pulse to quit..." >> "$LOG"',
        "while kill -0 %d 2>/dev/null; do sleep 1; done" % os.getpid(),
        "sleep 1",
        "rm -rf %s" % shlex.quote(pending["bundle"]),
        "mv %s %s" % (shlex.quote(new_bundle), shlex.quote(pending["bundle"])),
        "xattr -dr com.apple.quarantine %s 2>/dev/null" % shlex.quote(pending["bundle"]),
        'echo "[pulse-update] installed %s; relaunching" >> "$LOG"' % pending["version"],
        "open %s" % shlex.quote(pending["bundle"]),
        "rm -rf %s" % shlex.quote(extract_dir),
        "",
    ])
    with open(script_path, "w", encoding="utf-8") as fh:
        fh.write(script)
    subprocess.Popen(["/bin/sh", script_path], stdout=subprocess.DEVNULL,
                     stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL,
                     start_new_session=True, close_fds=True)
    log("update %s downloaded; quitting so the new app can be installed"
        % pending["version"])
    _quit_soon()


def _ps_quote(path):
    return "'" + str(path).replace("'", "''") + "'"


def apply_windows_update(pending):
    script_path = os.path.join(app_data_dir(), "apply-update.ps1")
    script = "\n".join([
        "$ErrorActionPreference = 'SilentlyContinue'",
        "while (Get-Process -Id %d -ErrorAction SilentlyContinue) { Start-Sleep -Milliseconds 500 }" % os.getppid(),
        "Start-Sleep -Seconds 1",
        "Move-Item -Force %s %s" % (_ps_quote(pending["new_exe"]), _ps_quote(pending["launcher"])),
        "Get-ChildItem -Path \"$env:LOCALAPPDATA\\Pulse\" -Directory -Filter 'runtime-*' | Remove-Item -Recurse -Force",
        "Start-Process %s" % _ps_quote(pending["launcher"]),
        "",
    ])
    with open(script_path, "w", encoding="utf-8") as fh:
        fh.write(script)
    flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NO_WINDOW", 0)
    subprocess.Popen(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass",
                      "-File", script_path],
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     stdin=subprocess.DEVNULL, creationflags=flags, close_fds=True)
    log("update %s downloaded; quitting so the new app can be installed"
        % pending["version"])
    _quit_soon()


def _banner_js(message, button_label):
    return (
        "(function(){"
        "var old=document.getElementById('pulse-update-bar'); if(old) old.remove();"
        "var bar=document.createElement('div'); bar.id='pulse-update-bar';"
        "bar.style.cssText='position:fixed;left:50%;transform:translateX(-50%);"
        "bottom:18px;z-index:9999;display:flex;gap:.7rem;align-items:center;"
        "background:#17172e;color:#fff;padding:.7rem 1rem;border-radius:14px;"
        "box-shadow:0 10px 30px rgba(0,0,0,.35);"
        "font:14px -apple-system,system-ui,sans-serif';"
        "var t=document.createElement('span'); t.textContent=__PULSE_MSG__;"
        "var b=document.createElement('button'); b.textContent=__PULSE_BTN__;"
        "b.style.cssText='background:#4f46e5;color:#fff;border:0;border-radius:9px;"
        "padding:.45rem .8rem;font-weight:700;cursor:pointer';"
        "b.onclick=function(){ b.textContent='Updating…'; b.disabled=true;"
        " try{ if(window.pywebview && pywebview.api && pywebview.api.apply_update){ pywebview.api.apply_update(); }"
        " else { fetch('/api/desktop/apply-update',{method:'POST'}); } }"
        "catch(e){ try{ fetch('/api/desktop/apply-update',{method:'POST'}); }catch(_){} } };"
        "var x=document.createElement('button'); x.textContent='Later';"
        "x.style.cssText='background:transparent;color:#c7c7e0;border:0;cursor:pointer';"
        "x.onclick=function(){ bar.remove(); };"
        "bar.appendChild(t); bar.appendChild(b); bar.appendChild(x);"
        "document.body.appendChild(bar);"
        "})();"
    ).replace("__PULSE_MSG__", json.dumps(message)).replace(
        "__PULSE_BTN__", json.dumps(button_label))


class DesktopApi:
    """Exposed to the webview as window.pywebview.api."""

    def __init__(self):
        self.pending = None

    def apply_update(self):
        pending = self.pending
        if not pending:
            return "no update pending"
        try:
            if pending["mode"] == "install" and pending.get("kind") == "mac":
                apply_mac_update(pending)
                return "installing"
            if pending["mode"] == "install" and pending.get("kind") == "windows":
                apply_windows_update(pending)
                return "installing"
            if pending.get("url"):
                webbrowser.open(pending["url"])
            return "opened release page"
        except Exception as exc:
            log("update install failed: %r" % (exc,))
            return "failed: %s" % (exc,)


def _update_loop(api, get_window):
    if os.environ.get("PULSE_NO_UPDATE"):
        return
    time.sleep(3)  # let the window finish loading first
    seen = None
    while True:
        try:
            release = fetch_latest_release()
            if release and release["version"] != seen and is_newer(
                    release["version"], current_version()):
                seen = release["version"]
                pending = prepare_update(release)
                api.pending = pending
                if pending["mode"] == "install":
                    msg = "Pulse %s is ready to install" % pending["version"]
                    btn = "Install & restart"
                else:
                    msg = "Pulse %s is available" % pending["version"]
                    btn = "Open download page"
                log("update available: %s (mode=%s)" % (pending["version"], pending["mode"]))
                window = get_window()
                if window is not None:
                    window.evaluate_js(_banner_js(msg, btn))
        except Exception as exc:
            log("update check failed: %r" % (exc,))
        time.sleep(6 * 3600)


def _show_error_dialog(message):
    """Best-effort native error box (Windows MessageBox via ctypes).

    The desktop app runs with no console window, so a plain print is
    invisible to the user. If the dialog can't be shown, the message
    is still in pulse.log."""
    try:
        if sys.platform.startswith("win"):
            import ctypes

            ctypes.windll.user32.MessageBoxW(None, message, APP_NAME, 0x10)  # MB_ICONERROR
            return
    except Exception:
        pass
    try:
        import tkinter
        from tkinter import messagebox

        root = tkinter.Tk()
        root.withdraw()
        messagebox.showerror(APP_NAME, message)
        root.destroy()
    except Exception:
        pass


def run_qt_window(url, api):
    """Windows native window via Qt WebEngine (a bundled Chromium).

    pywebview on Windows depends on pythonnet/.NET + the WebView2
    runtime being present on the user's machine, which stock laptops
    often lack (the window then fails and the app fell back to the
    default browser). Qt WebEngine ships its own Chromium, so the
    window works anywhere the MSVC runtime DLLs (bundled) load.
    Imports are dynamic so the macOS build (pywebview/WKWebView)
    doesn't pull PySide6 in.
    """
    import importlib

    qt_widgets = importlib.import_module("PySide6.QtWidgets")
    qt_core = importlib.import_module("PySide6.QtCore")
    qt_webengine = importlib.import_module("PySide6.QtWebEngineWidgets")

    # Chromium's sandbox routinely fails inside extracted/runtime
    # layouts (and under some antivirus/AppLocker setups), leaving a
    # permanently blank window. Pulse only loads our own localhost
    # server, so run the renderer unsandboxed.
    os.environ.setdefault("QTWEBENGINE_CHROMIUM_FLAGS", "--no-sandbox")
    log("opening native Qt window (Qt %s, WebEngine %s)" % (
        qt_core.qVersion(),
        getattr(qt_webengine, "__version__", "?")))

    app = qt_widgets.QApplication(sys.argv[:1] or [APP_NAME])
    app.setApplicationName(APP_NAME)
    app.setOrganizationName(APP_NAME)
    app.setApplicationVersion(APP_VERSION)
    view = qt_webengine.QWebEngineView()
    window = qt_widgets.QMainWindow()
    window.setWindowTitle(APP_NAME)
    window.resize(1120, 800)
    window.setMinimumSize(380, 560)
    # Taskbar / title-bar icon, like a regular installed app.
    try:
        icon_path = os.path.join(
            os.path.dirname(os.path.abspath(__file__)),
            "public", "icons", "icon-192.png")
        if os.path.exists(icon_path):
            qt_gui = importlib.import_module("PySide6.QtGui")
            icon = qt_gui.QIcon(icon_path)
            if not icon.isNull():
                window.setWindowIcon(icon)
                app.setWindowIcon(icon)
    except Exception:
        pass
    window.setCentralWidget(view)

    class _Bridge(qt_core.QObject):
        run_js = qt_core.Signal(str)

        def __init__(self):
            super().__init__()
            self.run_js.connect(self._execute)

        @qt_core.Slot(str)
        def _execute(self, js):
            try:
                view.page().runJavaScript(js)
            except Exception:
                pass

    bridge = _Bridge()

    class _Shim:
        def evaluate_js(self, js):
            bridge.run_js.emit(js)

    started = []

    def _on_load_finished(_ok):
        if started:
            return
        started.append(True)
        threading.Thread(target=_update_loop,
                         args=(api, lambda: _Shim()), daemon=True).start()

    view.loadFinished.connect(_on_load_finished)
    window.show()
    view.setUrl(qt_core.QUrl(url))
    app.exec()


def main():
    port = int(os.environ.get("PULSE_PORT") or free_port())
    os.environ.setdefault(
        "PULSE_DATA",
        os.environ.get("PULSE_DATA") or os.path.join(app_data_dir(), "data.json"),
    )
    os.environ["PORT"] = str(port)
    os.environ["HOST"] = "127.0.0.1"
    os.environ["PULSE_DESKTOP"] = "1"  # enables /api/desktop/apply-update in server.py
    api = DesktopApi()

    # Import after env vars are set: server.py reads them at import time.
    log("importing embedded server (port=%s, data=%s)" % (port, os.environ.get("PULSE_DATA")))
    import server
    server.DESKTOP_APPLY_UPDATE = api.apply_update
    from http.server import ThreadingHTTPServer

    log("loading database")
    server.load_db()
    log("database loaded")
    httpd = ThreadingHTTPServer(("127.0.0.1", port), server.Handler)
    httpd.daemon_threads = True
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()

    url = "http://127.0.0.1:%d/app" % port
    log("Pulse running at %s (data: %s)" % (url, os.environ.get("PULSE_DATA")))

    # Wait until the embedded server answers.
    for _ in range(50):
        try:
            with urllib.request.urlopen("http://127.0.0.1:%d/api/health" % port, timeout=1) as resp:
                if resp.status == 200:
                    break
        except Exception:
            time.sleep(0.1)

    try:
        ran_window = False
        # Windows: Qt WebEngine (self-contained Chromium window). This is
        # a real app window, not a browser tab — if it fails, show an
        # error dialog instead of dumping the user into Edge/Chrome.
        if sys.platform.startswith("win") and not os.environ.get("PULSE_BROWSER"):
            try:
                run_qt_window(url, api)
                ran_window = True
            except Exception as exc:
                log("Qt window unavailable (%r)" % (exc,))
                _show_error_dialog(
                    "Pulse couldn't open its window (%s).\n\n"
                    "Details were written to:\n%s\n\n"
                    "Please send that log file to the Pulse developer."
                    % (exc, os.path.join(app_data_dir(), "pulse.log")))
                return
        if not ran_window:
            try:
                if os.environ.get("PULSE_BROWSER"):
                    raise RuntimeError("PULSE_BROWSER is set; skipping the native window")
                import webview

                window = webview.create_window(APP_NAME, url, width=1120, height=800,
                                               min_size=(380, 560), js_api=api)

                def _on_loaded():
                    threading.Thread(target=_update_loop,
                                     args=(api, lambda: window), daemon=True).start()

                try:
                    window.events.loaded += _on_loaded
                except Exception:
                    _on_loaded()
                webview.start()
            except Exception as exc:  # native window missing/broken: fall back to browser
                log("Desktop window unavailable (%r); opening in browser." % (exc,))
                webbrowser.open(url)
                try:
                    thread.join()
                except KeyboardInterrupt:
                    pass
    finally:
        try:
            httpd.shutdown()
        except Exception:
            pass


if __name__ == "__main__":
    try:
        main()
    except Exception:
        import traceback

        log("FATAL:\n" + traceback.format_exc())
        raise
