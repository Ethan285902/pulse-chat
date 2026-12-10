#!/usr/bin/env python3
"""Pulse desktop app entry point.

Starts the Pulse server (server.py) on a free localhost port inside this
process, then opens it in a native desktop window via pywebview. If
pywebview is unavailable, falls back to the default browser.

Data (accounts + messages) is stored in a per-user app-data folder:
  macOS:   ~/Library/Application Support/Pulse/data.json
  Windows: %APPDATA%\\Pulse\\data.json
  Linux:   ~/.local/share/pulse/data.json
Override with the PULSE_DATA environment variable. Set PULSE_PORT to
force a specific localhost port (otherwise a free port is chosen).
"""
import os
import socket
import sys
import threading
import time
import urllib.request

APP_NAME = "Pulse"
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


def main():
    port = int(os.environ.get("PULSE_PORT") or free_port())
    os.environ.setdefault(
        "PULSE_DATA",
        os.environ.get("PULSE_DATA") or os.path.join(app_data_dir(), "data.json"),
    )
    os.environ["PORT"] = str(port)
    os.environ["HOST"] = "127.0.0.1"

    # Import after env vars are set: server.py reads them at import time.
    log("importing embedded server (port=%s, data=%s)" % (port, os.environ.get("PULSE_DATA")))
    import server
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
        import webview

        webview.create_window(APP_NAME, url, width=1120, height=800, min_size=(380, 560))
        webview.start()
    except Exception as exc:  # pywebview missing/broken: fall back to browser
        log("Desktop window unavailable (%r); opening in browser." % (exc,))
        import webbrowser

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
