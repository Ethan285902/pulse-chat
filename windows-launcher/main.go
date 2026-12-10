//go:build windows

// Pulse for Windows launcher.
//
// This tiny native program embeds the full Pulse runtime (an
// embeddable CPython 3.12 for Windows + pywebview + the Pulse app
// files). On first run it extracts the payload to
// %LOCALAPPDATA%\Pulse\runtime-<version> and then starts
// desktop_app.py with the embedded python.exe, which opens Pulse
// in a native window (falling back to the default browser).
//
// Bump runtimeVersion whenever the payload changes so existing
// installs re-extract instead of reusing a stale copy.
package main

import (
	"embed"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"unsafe"
)

//go:embed all:payload
var payloadFS embed.FS

const runtimeVersion = "v5"

// appVersion is included for parity with desktop_app.py (APP_VERSION);
// the Python app reports its own version to GitHub when checking for
// updates, and uses PULSE_LAUNCHER_EXE to swap this executable in place.
const appVersion = "1.1.0"

var (
	user32          = syscall.NewLazyDLL("user32.dll")
	procMessageBoxW = user32.NewProc("MessageBoxW")
)

// showError pops up a Windows error dialog (this launcher is a GUI
// subsystem binary with no console, so stderr alone is invisible).
func showError(text string) {
	t, err1 := syscall.UTF16PtrFromString(text)
	c, err2 := syscall.UTF16PtrFromString("Pulse")
	if err1 != nil || err2 != nil {
		return
	}
	// MB_OK | MB_ICONERROR
	procMessageBoxW.Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)), 0x10)
}

func fail(logf *os.File, format string, args ...interface{}) {
	msg := fmt.Sprintf(format, args...)
	fmt.Fprintln(os.Stderr, msg)
	if logf != nil {
		fmt.Fprintln(logf, msg)
	}
	hint := msg
	if appData := os.Getenv("APPDATA"); appData != "" {
		hint += "\n\nDetails were written to:\n" +
			filepath.Join(appData, "Pulse", "pulse.log") + "\n" +
			filepath.Join(appData, "Pulse", "launcher.log") +
			"\n\nIf this keeps happening, please send those two log files to the Pulse developer."
	}
	showError(hint)
	os.Exit(1)
}

// runtimeComplete checks a few sentinel files so a half-finished first
// extraction (crash, antivirus) is detected and redone instead of
// launching a broken runtime.
func isDir(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}

func runtimeComplete(dir string) bool {
	for _, rel := range []string{
		"python.exe",
		"python312.zip",
		"python312._pth",
		filepath.Join("app", "desktop_app.py"),
		filepath.Join("app", "server.py"),
		filepath.Join("Lib", "site-packages", "webview", "__init__.py"),
		filepath.Join("dotnet", "dotnet.exe"),
	} {
		if _, err := os.Stat(filepath.Join(dir, rel)); err != nil {
			return false
		}
	}
	return true
}

func extract(dst string) error {
	return fs.WalkDir(payloadFS, "payload", func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel("payload", path)
		if err != nil {
			return err
		}
		target := filepath.Join(dst, rel)
		if d.IsDir() {
			return os.MkdirAll(target, 0o755)
		}
		data, err := payloadFS.ReadFile(path)
		if err != nil {
			return err
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		return os.WriteFile(target, data, 0o755)
	})
}

func main() {
	base := os.Getenv("LOCALAPPDATA")
	if base == "" {
		base = os.TempDir()
	}
	dir := filepath.Join(base, "Pulse", "runtime-"+runtimeVersion)
	pythonExe := filepath.Join(dir, "python.exe")
	script := filepath.Join(dir, "app", "desktop_app.py")

	appData := os.Getenv("APPDATA")
	logPath := ""
	if appData != "" {
		_ = os.MkdirAll(filepath.Join(appData, "Pulse"), 0o755)
		logPath = filepath.Join(appData, "Pulse", "launcher.log")
	}
	var logf *os.File
	if logPath != "" {
		if f, err := os.OpenFile(logPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644); err == nil {
			logf = f
			defer f.Close()
		}
	}

	if !runtimeComplete(dir) {
		_ = os.RemoveAll(dir)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			fail(logf, "pulse: cannot create runtime dir: %v", err)
		}
		if err := extract(dir); err != nil {
			fail(logf, "pulse: extracting embedded runtime failed: %v", err)
		}
		if !runtimeComplete(dir) {
			fail(logf, "pulse: runtime extraction looks incomplete; your antivirus may have blocked some files (%s). Try placing Pulse.exe in a different folder and running it again.", dir)
		}
	}

	cmd := exec.Command(pythonExe, script)
	cmd.Dir = filepath.Join(dir, "app")
	// The embedded python.exe is a console-subsystem binary; without
	// CREATE_NO_WINDOW it pops a terminal window next to the app.
	cmd.SysProcAttr = &syscall.SysProcAttr{
		CreationFlags: 0x08000000, // CREATE_NO_WINDOW
		HideWindow:    true,
	}
	selfExe, _ := os.Executable()
	cmd.Env = append(os.Environ(),
		"PULSE_LAUNCHER_EXE="+selfExe,
		"PULSE_APP_VERSION="+appVersion)
	// Bundle a .NET runtime so pythonnet (used by pywebview for the
	// native window) can load CoreCLR on machines that don't have one.
	if dotnetRoot := filepath.Join(dir, "dotnet"); isDir(dotnetRoot) {
		cmd.Env = append(cmd.Env, "DOTNET_ROOT="+dotnetRoot)
	}
	cmd.Stdin = nil
	cmd.Stdout = logf
	cmd.Stderr = logf
	if err := cmd.Run(); err != nil {
		fail(logf, "pulse: embedded app exited with error: %v", err)
	}
}
