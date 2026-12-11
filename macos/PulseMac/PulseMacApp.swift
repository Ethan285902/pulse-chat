import SwiftUI
import AppKit

// Pulse for macOS — native Xcode/Swift shell.
//
// The window is a real Mac app window hosting the Pulse web app in a
// WKWebView. Two modes:
//  1. Hosted (preferred): point it at the always-on server (free
//     Oracle Cloud VM, see DEPLOY.md) via the gear button or the
//     PulseServerURL Info.plist key baked in at build time. No Python
//     needed on the user's Mac at all.
//  2. Local: no hosted URL configured, so the app launches the
//     bundled Pulse server (server.py + public/) with the system
//     python3 on 127.0.0.1 — works instantly offline on this Mac,
//     using the same data folder as the old app:
//     ~/Library/Application Support/pulse/data.json

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationWillTerminate(_ notification: Notification) {
        LocalServer.shared.stop()
    }
}

@main
struct PulseMacApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) var delegate

    var body: some Scene {
        WindowGroup {
            ContentView()
        }
        .defaultSize(width: 1180, height: 820)
        .windowResizability(.contentMinSize)
    }
}

struct ContentView: View {
    @ObservedObject private var server = LocalServer.shared
    @State private var reloadToken = 0
    @State private var showingSettings = false
    @State private var loadError: String?
    @State private var updateTag: String?

    var body: some View {
        ZStack {
            if let url = server.url {
                WebView(url: url, reloadToken: reloadToken) { message in
                    loadError = message
                }
                .ignoresSafeArea()
            } else {
                VStack(spacing: 14) {
                    if server.isStarting {
                        ProgressView()
                            .controlSize(.large)
                        Text("Starting Pulse…")
                            .foregroundStyle(.secondary)
                    } else {
                        Image(systemName: "exclamationmark.triangle")
                            .font(.system(size: 36))
                            .foregroundStyle(.secondary)
                        Text(server.errorMessage ?? "Pulse couldn't start.")
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: 460)
                        Button("Try again") {
                            server.start()
                        }
                        .buttonStyle(.borderedProminent)
                    }
                }
                .padding()
            }
        }
        .toolbar {
            ToolbarItemGroup(placement: .navigation) {
                Button {
                    reloadToken += 1
                } label: {
                    Label("Reload", systemImage: "arrow.clockwise")
                }
                .disabled(server.url == nil)

                Button {
                    showingSettings = true
                } label: {
                    Label("Settings", systemImage: "gearshape")
                }
            }
        }
        .sheet(isPresented: $showingSettings) {
            SettingsView()
        }
        .alert("A new version of Pulse is available",
               isPresented: Binding(
                   get: { updateTag != nil },
                   set: { if !$0 { updateTag = nil } })) {
            Button("Download") {
                if let url = URL(string: "https://github.com/Ethan285902/pulse-chat/releases/latest") {
                    NSWorkspace.shared.open(url)
                }
                updateTag = nil
            }
            Button("Later", role: .cancel) { updateTag = nil }
        } message: {
            Text("Pulse \(updateTag ?? "") is ready to download from GitHub.")
        }
        .task {
            await checkForUpdate()
        }
    }

    /// Best-effort check against GitHub Releases (same source the
    /// Python desktop app used). Shows a prompt; never auto-installs.
    private func checkForUpdate() async {
        guard let remote = URL(string: "https://api.github.com/repos/Ethan285902/pulse-chat/releases/latest") else {
            return
        }
        struct Release: Decodable { let tag_name: String }
        do {
            var req = URLRequest(url: remote)
            req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
            let (data, _) = try await URLSession.shared.data(for: req)
            let release = try JSONDecoder().decode(Release.self, from: data)
            let latest = release.tag_name
                .trimmingCharacters(in: CharacterSet(charactersIn: "vV"))
                .split(separator: ".").map { Int($0) ?? 0 }
            let current = [1, 3, 0]  // keep in sync with MARKETING_VERSION
            if latest.lexicographicallyPrecedes(current) == false && latest != current {
                updateTag = release.tag_name
            }
        } catch {
            // Offline or GitHub unreachable: stay quiet.
        }
    }
}

struct SettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var text: String = LocalServer.configuredURLString()

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Pulse server")
                .font(.headline)
            Text("Leave empty to run the built-in server on this Mac only. "
                 + "To chat with people anywhere (and keep working with this "
                 + "Mac off), enter your hosted Pulse address, e.g. "
                 + "https://your-name.duckdns.org")
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            TextField("https://…", text: $text)
                .textFieldStyle(.roundedBorder)
                .disableAutocorrection(true)
            HStack {
                Button("Use built-in server") {
                    LocalServer.shared.applyServerURL("")
                    dismiss()
                }
                Spacer()
                Button("Cancel", role: .cancel) { dismiss() }
                Button("Save") {
                    LocalServer.shared.applyServerURL(text)
                    dismiss()
                }
                .buttonStyle(.borderedProminent)
            }
        }
        .padding(24)
        .frame(width: 460)
    }
}
