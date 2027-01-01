import Foundation

@main struct WebSessionChecks {
    static func main() throws {
        let page = "https://loomy.xunfei.cn/login"
        let good: [String: Any] = ["url": page, "cookie": "loomy_web_session"]
        let config = try WebSessionWindow.configuration(good)
        precondition(config.url.absoluteString == page && config.cookie == "loomy_web_session")
        // One field wrong at a time, the rest as in the good configuration, so
        // each refusal is that field's; the last entry has no cookie at all.
        let wrong: [[String: Any]] = [
            ["url": "http://loomy.xunfei.cn/login"],
            ["url": "https://loomy.xunfei.cn.evil.test/login"],
            ["url": "https://evil-loomy.xunfei.cn/login"],
            ["url": "https://loomyad.xunfei.cn/login"],
            ["url": "https://loomy.xunfei.cn:8443/login"],
            ["url": "https://user@loomy.xunfei.cn/login"],
            ["url": "https://user:pass@loomy.xunfei.cn/login"],
            ["url": "file:///tmp/private"],
            ["url": ""],
            ["cookie": ""],
            ["cookie": "a b"],
            ["cookie": "a;b"],
            ["cookie": String(repeating: "a", count: 129)],
        ]
        for value in wrong.map({ good.merging($0) { _, other in other } }) + [["url": page] as [String: Any]] {
            do { _ = try WebSessionWindow.configuration(value); fatalError("invalid public configuration accepted") }
            catch WebSessionWindow.Failure.unavailable {}
        }
        precondition(WebSessionWindow.allows(URL(string: "https://loomy.xunfei.cn/auth/desktop/authorize?mode=web&returnTo=%2Fprofile%2Fusage")))
        precondition(WebSessionWindow.allows(URL(string: "https://open.weixin.qq.com/connect/qrconnect")))
        precondition(WebSessionWindow.allows(URL(string: "about:blank")))
        for denied in ["http://loomy.xunfei.cn/login", "file:///tmp/private", "javascript:alert(1)", "applewebdata://x", "about:srcdoc", "data:text/html,x"] {
            precondition(!WebSessionWindow.allows(URL(string: denied)), denied)
        }
        precondition(!WebSessionWindow.allows(nil))
        precondition(WebSessionWindow.serves("loomy.xunfei.cn", host: "loomy.xunfei.cn"))
        precondition(WebSessionWindow.serves(".xunfei.cn", host: "loomy.xunfei.cn"))
        precondition(WebSessionWindow.serves(".Xunfei.CN", host: "loomy.xunfei.cn"))
        for denied in [("loomy.xunfei.cn", "evilxunfei.cn"), ("other.test", "loomy.xunfei.cn"), ("xunfei.cn", "loomy.xunfei.cn.evil.test")] {
            precondition(!WebSessionWindow.serves(denied.0, host: denied.1), denied.0)
        }
        precondition(WebSessionWindow.acceptable("abc123-_=."))
        for denied in ["", "a b", "a;b", "a,b", "a\"b", "a\\b", "a\u{7f}b", "a\nb", "a\u{85}b", String(repeating: "a", count: 4097)] {
            precondition(!WebSessionWindow.acceptable(denied))
        }
        precondition(!WebSessionWindow.acceptable(nil))
        print("Web session configuration, navigation and cookie checks passed")
    }
}
