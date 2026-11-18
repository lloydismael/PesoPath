import AuthenticationServices
import Capacitor
import Security
import UIKit
import WebKit

@objc(PesoPathAuthPlugin)
final class PesoPathAuthPlugin: CAPPlugin, CAPBridgedPlugin, ASWebAuthenticationPresentationContextProviding {
    let identifier = "PesoPathAuthPlugin"
    let jsName = "PesoPathAuth"
    let pluginMethods = [
        CAPPluginMethod(name: "openSignIn", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getItem", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setItem", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeItem", returnType: CAPPluginReturnPromise)
    ]

    private let callbackScheme = "ph.pesopath.app"
    private let service = "ph.pesopath.app.auth.v1"
    private let keys: Set<String> = ["pesopath:auth:v1", "pesopath:auth:verified", "pesopath:auth:generation",
                                     "pesopath:auth:attempt", "pesopath:auth:v1-code-verifier"]
    private var session: ASWebAuthenticationSession?
    private var attempt: UUID?
    private weak var anchor: UIWindow?

    private var hasLocalPage: Bool {
        guard let url = webView?.url else { return false }
        return url.scheme == "capacitor" && url.host == "localhost" && url.port == nil &&
            url.user == nil && url.password == nil && ["", "/", "/index.html"].contains(url.path)
    }

    override func shouldOverrideLoad(_ navigationAction: WKNavigationAction) -> NSNumber? {
        guard let url = navigationAction.request.url else { return NSNumber(value: true) }
        if url.scheme == callbackScheme { return NSNumber(value: true) }
        if navigationAction.targetFrame?.isMainFrame == false && url.scheme != "capacitor" { return NSNumber(value: true) }
        return nil
    }

    private func configuredHost() -> String? {
        guard let file = Bundle.main.url(forResource: "peso-sync", withExtension: "json", subdirectory: "public"),
              let data = try? Data(contentsOf: file),
              let fields = (try? JSONSerialization.jsonObject(with: data)) as? [String: String],
              let host = fields["host"],
              host.range(of: "^[a-z0-9-]+\\.supabase\\.co$", options: .regularExpression) != nil else { return nil }
        return host
    }

    @objc func openSignIn(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { call.reject("Sign-in unavailable.", "unavailable"); return }
            guard self.session == nil else { call.reject("Sign-in already open.", "busy"); return }
            guard self.hasLocalPage, let host = self.configuredHost(), let raw = call.getString("url"), raw.utf8.count < 4096,
                  let parts = URLComponents(string: raw), let url = parts.url,
                  parts.scheme == "https", parts.host == host, parts.path == "/auth/v1/authorize",
                  parts.port == nil, parts.user == nil, parts.password == nil, parts.fragment == nil,
                  let query = parts.queryItems, let window = self.webView?.window else {
                call.reject("Sign-in unavailable.", "unavailable"); return
            }
            func parameter(_ name: String) -> String? {
                let matches = query.filter { $0.name == name }
                return matches.count == 1 ? matches[0].value : nil
            }
            guard parameter("provider") == "google", parameter("redirect_to") == "ph.pesopath.app://auth/callback",
                  parameter("code_challenge_method")?.lowercased() == "s256",
                  let challenge = parameter("code_challenge"),
                  challenge.range(of: "^[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil,
                  query.allSatisfy({ ["provider", "redirect_to", "code_challenge_method", "code_challenge", "prompt"].contains($0.name) }) else {
                call.reject("Invalid sign-in request.", "invalid"); return
            }
            let id = UUID()
            self.attempt = id
            self.anchor = window
            let auth = ASWebAuthenticationSession(url: url, callbackURLScheme: self.callbackScheme) { [weak self] result, error in
                DispatchQueue.main.async {
                    guard let self = self, self.attempt == id else { return }
                    self.attempt = nil
                    self.session = nil
                    self.anchor = nil
                    if (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin {
                        call.reject("Sign-in cancelled.", "cancelled"); return
                    }
                    guard error == nil, let result = result, result.absoluteString.utf8.count < 4096,
                          let parts = URLComponents(url: result, resolvingAgainstBaseURL: false),
                          parts.scheme == self.callbackScheme, parts.host == "auth", parts.path == "/callback",
                          parts.port == nil, parts.user == nil, parts.password == nil, parts.fragment == nil else {
                        call.reject("Invalid sign-in response.", "invalid"); return
                    }
                    call.resolve(["callbackUrl": result.absoluteString])
                }
            }
            auth.presentationContextProvider = self
            auth.prefersEphemeralWebBrowserSession = true
            self.session = auth
            if !auth.start() {
                self.attempt = nil
                self.session = nil
                self.anchor = nil
                call.reject("Sign-in unavailable.", "unavailable")
            }
        }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        return anchor ?? ASPresentationAnchor()
    }

    private func query(for call: CAPPluginCall) -> [String: Any]? {
        guard hasLocalPage, configuredHost() != nil, let key = call.getString("key"), keys.contains(key) else {
            call.reject("Secure storage unavailable.", "storage"); return nil
        }
        return [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                kSecAttrAccount as String: key, kSecAttrSynchronizable as String: false]
    }

    @objc func getItem(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard var query = self.query(for: call) else { return }
            query[kSecReturnData as String] = true
            query[kSecMatchLimit as String] = kSecMatchLimitOne
            var result: CFTypeRef?
            let status = SecItemCopyMatching(query as CFDictionary, &result)
            if status == errSecItemNotFound { call.resolve(["value": NSNull()]); return }
            guard status == errSecSuccess, let data = result as? Data, let value = String(data: data, encoding: .utf8) else {
                call.reject("Secure storage unavailable.", "storage"); return
            }
            call.resolve(["value": value])
        }
    }

    @objc func setItem(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard var query = self.query(for: call) else { return }
            guard let value = call.getString("value"), value.utf8.count <= 32768 else {
                call.reject("Secure storage unavailable.", "storage"); return
            }
            let attributes: [String: Any] = [kSecValueData as String: Data(value.utf8),
                                             kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
            var status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
            if status == errSecItemNotFound {
                query.merge(attributes) { _, new in new }
                status = SecItemAdd(query as CFDictionary, nil)
            }
            if status == errSecSuccess { call.resolve() } else { call.reject("Secure storage unavailable.", "storage") }
        }
    }

    @objc func removeItem(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let query = self.query(for: call) else { return }
            let status = SecItemDelete(query as CFDictionary)
            if status == errSecSuccess || status == errSecItemNotFound { call.resolve() }
            else { call.reject("Secure storage unavailable.", "storage") }
        }
    }
}
