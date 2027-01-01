import Cocoa
import WebKit

/// A site's own sign-in page in a private web view, asked for one cookie the
/// site sets once the user is signed in. Only public configuration comes in
/// (the page and the cookie's name); the web view keeps nothing once it closes.
final class WebSessionWindow: NSObject, NSWindowDelegate, WKNavigationDelegate {
    private var window: NSWindow?
    private var web: WKWebView?
    private weak var parentWindow: NSWindow?
    private var poll: Timer?
    private var expiry: Timer?
    private var completion: ((String?) -> Void)?
    private var cookieName = ""
    private var site = ""
    enum Failure: Error { case unavailable }

    /// The sites a session may be read for; one per provider that declares a web login.
    static let hosts: Set<String> = ["loomy.xunfei.cn"]

    static func configuration(_ input: [String: Any]) throws -> (url: URL, cookie: String) {
        guard let raw = input["url"] as? String, raw.utf8.count <= 2048,
              let parts = URLComponents(string: raw), parts.scheme == "https",
              let host = parts.host, hosts.contains(host.lowercased()),
              parts.port == nil || parts.port == 443,
              parts.user == nil, parts.password == nil,
              let url = parts.url,
              let name = input["cookie"] as? String,
              name.range(of: "^[a-zA-Z0-9_-]{1,128}$", options: .regularExpression) != nil
        else { throw Failure.unavailable }
        return (url, name)
    }

    func present(_ input: [String: Any], parent: NSWindow, done: @escaping (String?) -> Void) throws {
        guard window == nil else { throw Failure.unavailable }
        let (url, name) = try Self.configuration(input)
        let settings = WKWebViewConfiguration()
        settings.websiteDataStore = .nonPersistent()
        let view = WKWebView(frame: NSRect(x: 0, y: 0, width: 560, height: 720), configuration: settings)
        view.navigationDelegate = self
        let dialog = NSWindow(contentRect: view.frame, styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
        dialog.title = "网页登录"
        dialog.isReleasedWhenClosed = false
        dialog.contentView = view
        dialog.delegate = self
        dialog.minSize = NSSize(width: 480, height: 600)
        // Kept above the main window, whose sign-in dialog waits for this one.
        dialog.level = .floating
        let parentFrame = parent.frame, frame = dialog.frame
        dialog.setFrameOrigin(NSPoint(x: parentFrame.midX - frame.width / 2, y: parentFrame.midY - frame.height / 2))
        web = view; window = dialog; parentWindow = parent; completion = done
        cookieName = name; site = url.host?.lowercased() ?? ""
        expiry = Timer.scheduledTimer(withTimeInterval: 600, repeats: false) { [weak self] _ in self?.finish(nil) }
        poll = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.read() }
        dialog.makeKeyAndOrderFront(nil)
        if !NSApp.isActive { NSApp.requestUserAttention(.informationalRequest) }
        view.load(URLRequest(url: url))
    }

    func cancel() { finish(nil) }

    private func read() {
        guard let web, completion != nil else { return }
        let name = cookieName, site = site
        web.configuration.websiteDataStore.httpCookieStore.getAllCookies { [weak self] cookies in
            guard let self, self.completion != nil else { return }
            if let hit = cookies.first(where: { $0.name == name && Self.serves($0.domain, host: site) }) {
                self.finish(hit.value)
            }
        }
    }

    /// Whether a cookie's domain is the page's host or a parent of it.
    static func serves(_ domain: String, host: String) -> Bool {
        let base = domain.hasPrefix(".") ? String(domain.dropFirst()).lowercased() : domain.lowercased()
        return host == base || host.hasSuffix("." + base)
    }

    /// A value that can sit in a Cookie header; anything else is no session.
    static func acceptable(_ value: String?) -> Bool {
        guard let value, !value.isEmpty, value.utf8.count <= 4096 else { return false }
        return value.unicodeScalars.allSatisfy { scalar in
            scalar.value > 32 && scalar.value != 127 && !(128...159).contains(scalar.value)
                && scalar != ";" && scalar != "," && scalar != "\"" && scalar != "\\"
        }
    }

    private func finish(_ value: String?) {
        guard let done = completion else { return }
        completion = nil
        poll?.invalidate(); poll = nil
        expiry?.invalidate(); expiry = nil
        web?.stopLoading()
        web?.navigationDelegate = nil
        if let dialog = window {
            dialog.delegate = nil
            dialog.orderOut(nil); dialog.close()
        }
        web = nil; window = nil; parentWindow = nil
        done(Self.acceptable(value) ? value : nil)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(Self.allows(navigationAction.request.url) ? .allow : .cancel)
    }

    /// The site's pages over HTTPS; nothing loaded from disk, nor any other scheme.
    static func allows(_ url: URL?) -> Bool {
        guard let url else { return false }
        if url.absoluteString == "about:blank" { return true }
        return url.scheme?.lowercased() == "https"
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { read() }
    func windowWillClose(_ notification: Notification) { finish(nil) }
}
