import Foundation
import Darwin

// Decides where Pulse loads from:
//  1. A hosted URL (UserDefaults "serverURL" set in the app's Settings,
//     or the PulseServerURL Info.plist key baked in at build time) —
//     the always-on free server (see DEPLOY.md / Oracle route).
//  2. Otherwise the bundled server.py launched locally with
//     /usr/bin/python3 on 127.0.0.1 (offline, this Mac only).
//
// Local data lives in ~/Library/Application Support/pulse/data.json —
// the same folder the previous Python desktop app used, so accounts
// and chats carry over.

final class LocalServer: ObservableObject {
    static let shared = LocalServer()

    @Published var url: URL?
    @Published var isRemote = false
    @Published var isStarting = false
    @Published var errorMessage: String?

    private var process: Process?
    private var healthTask: Task<Void, Never>?

    var dataDir: URL {
        let base = FileManager.default
            .urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("pulse", isDirectory: true)
    }

    private init() {
        try? FileManager.default.createDirectory(
            at: dataDir, withIntermediateDirectories: true, attributes: nil)
        if let remote = Self.configuredRemoteURL() {
            url = remote
            isRemote = true
        } else {
            start()
        }
    }

    // MARK: - Configuration

    static func configuredURLString() -> String {
        if let saved = UserDefaults.standard.string(forKey: "serverURL") {
            let trimmed = saved.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty { return trimmed }
        }
        if let baked = Bundle.main.object(forInfoDictionaryKey: "PulseServerURL") as? String {
            let trimmed = baked.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty, !trimmed.contains("example") {
                return trimmed
            }
        }
        return ""
    }

    static func configuredRemoteURL() -> URL? {
        let raw = configuredURLString()
        guard !raw.isEmpty else { return nil }
        return normalize(raw)
    }

    static func normalize(_ raw: String) -> URL? {
        var text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return nil }
        if !text.contains("://") {
            let isLocal = text.hasPrefix("localhost") || text.hasPrefix("127.")
            text = (isLocal ? "http://" : "https://") + text
        }
        guard var components = URLComponents(string: text), components.host != nil else {
            return nil
        }
        if components.path.isEmpty || components.path == "/" {
            components.path = "/app"
        }
        return components.url
    }

    func applyServerURL(_ raw: String) {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        UserDefaults.standard.set(trimmed, forKey: "serverURL")
        stop()
        errorMessage = nil
        if trimmed.isEmpty {
            isRemote = false
            url = nil
            start()
        } else if let remote = Self.normalize(trimmed) {
            isRemote = true
            url = remote
        } else {
            isRemote = false
            errorMessage = "That address doesn't look valid. Try something like https://your-name.duckdns.org"
        }
    }

    // MARK: - Local server process

    func start() {
        guard !isStarting, process == nil else { return }
        healthTask?.cancel()

        guard let script = Bundle.main.url(forResource: "server", withExtension: "py") else {
            errorMessage = "The bundled Pulse server is missing from this app build."
            return
        }
        let python = URL(fileURLWithPath: "/usr/bin/python3")
        guard FileManager.default.isExecutableFile(atPath: python.path) else {
            errorMessage = "Python 3 wasn't found on this Mac (needed only for the built-in server). "
                + "Install the Xcode Command Line Tools, or set a hosted Pulse address in Settings."
            return
        }

        let port = Self.freePort()
        let proc = Process()
        proc.executableURL = python
        proc.arguments = [script.path]
        var env = ProcessInfo.processInfo.environment
        env["PORT"] = String(port)
        env["HOST"] = "127.0.0.1"
        env["PULSE_DATA"] = dataDir.appendingPathComponent("data.json").path
        proc.environment = env

        let logURL = dataDir.appendingPathComponent("server.log")
        FileManager.default.createFile(atPath: logURL.path, contents: nil)
        if let handle = try? FileHandle(forWritingTo: logURL) {
            _ = try? handle.seekToEnd()
            proc.standardOutput = handle
            proc.standardError = handle
        }
        proc.terminationHandler = { [weak self] _ in
            Task { @MainActor in
                guard let self, self.process != nil else { return }
                self.process = nil
                if self.url == nil {
                    self.isStarting = false
                    self.errorMessage = "The built-in server stopped unexpectedly. "
                        + "See the log at \(logURL.path)"
                }
            }
        }

        do {
            try proc.run()
        } catch {
            errorMessage = "Couldn't start the built-in server: \(error.localizedDescription)"
            return
        }
        process = proc
        isStarting = true
        errorMessage = nil

        let appURL = URL(string: "http://127.0.0.1:\(port)/app")!
        let healthURL = URL(string: "http://127.0.0.1:\(port)/api/health")!
        healthTask = Task { [weak self] in
            for _ in 0..<80 {
                if Task.isCancelled { return }
                if let req = try? await URLSession.shared.data(from: healthURL),
                   let resp = req.1 as? HTTPURLResponse, resp.statusCode == 200 {
                    await MainActor.run {
                        self?.url = appURL
                        self?.isStarting = false
                    }
                    return
                }
                try? await Task.sleep(nanoseconds: 300_000_000)
            }
            await MainActor.run {
                guard let self, self.url == nil else { return }
                self.isStarting = false
                self.errorMessage = "The built-in server didn't respond in time. "
                    + "See the log at \(logURL.path)"
            }
        }
    }

    func stop() {
        healthTask?.cancel()
        healthTask = nil
        if let proc = process {
            proc.terminationHandler = nil
            proc.terminate()
            process = nil
        }
        isStarting = false
    }

    // MARK: - Helpers

    private static func freePort() -> Int {
        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))
        addr.sin_port = 0
        let fd = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP)
        guard fd >= 0 else { return 8765 }
        defer { close(fd) }
        let bound = withUnsafePointer(to: &addr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        guard bound == 0 else { return 8765 }
        var actual = sockaddr_in()
        var len = socklen_t(MemoryLayout<sockaddr_in>.size)
        _ = withUnsafeMutablePointer(to: &actual) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                getsockname(fd, $0, &len)
            }
        }
        let port = Int(UInt16(bigEndian: actual.sin_port))
        return port > 0 ? port : 8765
    }
}
