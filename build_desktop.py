#!/usr/bin/env python3
"""Build the Pulse desktop app for the current OS with PyInstaller.

Usage:  pip install -r requirements-desktop.txt && python3 build_desktop.py

Produces (in dist/):
  macOS:   Pulse.app            (then optionally wrap in a .dmg)
  Windows: Pulse.exe            (single-file executable)
  Linux:   Pulse                (single-file executable)

Icons are generated best-effort from public/icons/icon-512.png when
Pillow is available; otherwise PyInstaller's default icon is used.
"""
import os
import platform
import subprocess
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))


def make_icon():
    """Best-effort icon conversion. Returns path or None."""
    src = os.path.join(ROOT, "public", "icons", "icon-512.png")
    if not os.path.exists(src):
        return None
    try:
        from PIL import Image
    except ImportError:
        return None
    try:
        img = Image.open(src).convert("RGBA")
        if sys.platform == "darwin":
            out = os.path.join(ROOT, "pulse.icns")
            img.save(out, format="ICNS", sizes=[(16, 16), (32, 32), (64, 64),
                                                (128, 128), (256, 256), (512, 512)])
            return out
        if sys.platform.startswith("win"):
            out = os.path.join(ROOT, "pulse.ico")
            img.save(out, format="ICO", sizes=[(16, 16), (24, 24), (32, 32),
                                               (48, 48), (64, 64), (128, 128), (256, 256)])
            return out
    except Exception as exc:  # fall back to default icon, never fail the build
        print("icon conversion skipped:", exc)
    return None


def main():
    sep = os.pathsep  # ':' on macOS/Linux, ';' on Windows
    add_data = os.path.join(ROOT, "public") + sep + "public"
    cmd = [
        sys.executable, "-m", "PyInstaller",
        "--noconfirm", "--clean",
        "--onefile", "--windowed",
        "--name", "Pulse",
        "--paths", ROOT,
        "--add-data", add_data,
        "--collect-all", "webview",
    ]
    icon = make_icon()
    if icon:
        cmd += ["--icon", icon]
    cmd.append(os.path.join(ROOT, "desktop_app.py"))

    print("Platform:", platform.system(), platform.machine())
    print("Running:", " ".join(cmd))
    subprocess.check_call(cmd, cwd=ROOT)
    print("\nDone. Output is in dist/ (Pulse.app on macOS, Pulse.exe on Windows).")


if __name__ == "__main__":
    main()
