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
)

//go:embed all:payload
var payloadFS embed.FS

const runtimeVersion = "v3"

// appVersion is included for parity with desktop_app.py (APP_VERSION);
// the Python app reports its own version to GitHub when checking for
// updates, and uses PULSE_LAUNCHER_EXE to swap this executable in place.
const appVersion = "1.1.0"

func fail(logf *os.File, format string, args ...interface{}) {
	msg := fmt.Sprintf(format, args...)
	fmt.Fprintln(os.Stderr, msg)
	if logf != nil {
		fmt.Fprintln(logf, msg)
	}
	os.Exit(1)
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

	if _, err := os.Stat(pythonExe); os.IsNotExist(err) {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			fail(logf, "pulse: cannot create runtime dir: %v", err)
		}
		if err := extract(dir); err != nil {
			fail(logf, "pulse: extracting embedded runtime failed: %v", err)
		}
	}

	cmd := exec.Command(pythonExe, script)
	cmd.Dir = filepath.Join(dir, "app")
	selfExe, _ := os.Executable()
	cmd.Env = append(os.Environ(),
		"PULSE_LAUNCHER_EXE="+selfExe,
		"PULSE_APP_VERSION="+appVersion)
	cmd.Stdin = nil
	cmd.Stdout = logf
	cmd.Stderr = logf
	if err := cmd.Run(); err != nil {
		fail(logf, "pulse: embedded app exited with error: %v", err)
	}
}
