import Capacitor
import Security
import UIKit
import WebKit

@objc(PesoPathAuthPlugin)
final class PesoPathAuthPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "PesoPathAuthPlugin"
    let jsName = "PesoPathAuth"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getItem", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setItem", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeItem", returnType: CAPPluginReturnPromise)
    ]

    private let callbackScheme = "ph.pesopath.app"
    private let service = "ph.pesopath.app.auth.v1"
    private let keyPattern = #"^peso-auth:https://[A-Za-z0-9_.-]+((?:-flows|-flow-[\w-]{8,64})?-code-verifier|-user|:deletion)?$"#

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

    private func query(for call: CAPPluginCall) -> [String: Any]? {
        guard hasLocalPage, let key = call.getString("key"), key.utf8.count <= 320,
              key.range(of: keyPattern, options: .regularExpression) != nil else {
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
