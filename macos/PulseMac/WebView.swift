import SwiftUI
import WebKit
import AppKit

// WKWebView wrapper tuned for Pulse:
// - camera/mic/screen-share permission requests are granted for our
//   own server (voice & video calls, screen sharing)
// - file pickers (attachments, custom emoji, group photos) work
// - links that leave Pulse open in the default browser instead of
//   navigating the app window away
// - persistent browsing data (the app stays logged in across launches)

struct WebView: NSViewRepresentable {
    let url: URL
    let reloadToken: Int
    var onError: (String) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(baseHost: url.host(), onError: onError)
    }

    func makeNSView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.mediaTypesRequiringUserActionForPlayback = []
        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.load(URLRequest(url: url))
        return webView
    }

    func updateNSView(_ webView: WKWebView, context: Context) {
        if context.coordinator.loadedToken != reloadToken {
            context.coordinator.loadedToken = reloadToken
            webView.reload()
        }
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        let baseHost: String?
        let onError: (String) -> Void
        var loadedToken = 0

        init(baseHost: String?, onError: @escaping (String) -> Void) {
            self.baseHost = baseHost
            self.onError = onError
        }

        // Voice/video calls + screen sharing: grant capture for our origin.
        func webView(_ webView: WKWebView,
                     requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                     initiatedByFrame frame: WKFrameInfo,
                     type: WKMediaCaptureType,
                     decisionHandler: @escaping (WKPermissionDecision) -> Void) {
            decisionHandler(.grant)
        }

        // Attachment / emoji / group-photo file inputs.
        func webView(_ webView: WKWebView,
                     runOpenPanelWith parameters: WKOpenPanelParameters,
                     initiatedByFrame frame: WKFrameInfo,
                     completionHandler: @escaping ([URL]?) -> Void) {
            let panel = NSOpenPanel()
            panel.allowsMultipleSelection = parameters.allowsMultipleSelection
            panel.canChooseDirectories = false
            panel.canChooseFiles = true
            if panel.runModal() == .OK {
                completionHandler(panel.urls)
            } else {
                completionHandler(nil)
            }
        }

        // target="_blank" links: open outside instead of a new window.
        func webView(_ webView: WKWebView,
                     createWebViewWith configuration: WKWebViewConfiguration,
                     for navigationAction: WKNavigationAction,
                     windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let target = navigationAction.request.url,
               ["http", "https"].contains(target.scheme ?? "") {
                NSWorkspace.shared.open(target)
            }
            return nil
        }

        func webView(_ webView: WKWebView,
                     decidePolicyFor navigationAction: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let target = navigationAction.request.url else {
                decisionHandler(.allow)
                return
            }
            let scheme = target.scheme ?? ""
            if ["http", "https"].contains(scheme),
               let host = target.host(), let baseHost = baseHost, host != baseHost {
                NSWorkspace.shared.open(target)
                decisionHandler(.cancel)
                return
            }
            decisionHandler(.allow)
        }

        func webView(_ webView: WKWebView,
                     didFailProvisionalNavigation navigation: WKNavigation!,
                     withError error: Error) {
            // Cancellation (starting a new load) reports NSURLErrorCancelled.
            let nsError = error as NSError
            if nsError.code == NSURLErrorCancelled { return }
            onError("Couldn't load Pulse (\(nsError.localizedDescription)). "
                    + "Check the server address in Settings (gear button).")
        }
    }
}
