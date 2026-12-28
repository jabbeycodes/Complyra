import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = MainViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}

/// Registers the plugins that live in this app.
class MainViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(PagePrinter())
    }
}

/// System print dialog for the current page (a web view has no window.print),
/// and (T546) for a generated PDF file, so "Print" opens the print dialog
/// instead of a dead tap.
class PagePrinter: CAPPlugin, CAPBridgedPlugin {
    let identifier = "PagePrinter"
    let jsName = "PagePrinter"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "print", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "printFile", returnType: CAPPluginReturnPromise)
    ]

    @objc func print(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let webView = self.bridge?.webView else {
                call.reject("Nothing to print")
                return
            }
            let controller = UIPrintInteractionController.shared
            controller.printingItem = nil
            controller.printFormatter = webView.viewPrintFormatter()
            controller.present(animated: true) { _, _, error in
                if let error = error {
                    call.reject(error.localizedDescription)
                } else {
                    call.resolve()
                }
            }
        }
    }

    /// T546: print a file the app wrote to its cache (a generated PDF).
    /// Color output, so a photo on the sheet prints in color. Rejects when
    /// the dialog cannot open, so the web side falls back to the share sheet.
    @objc func printFile(_ call: CAPPluginCall) {
        guard let path = call.getString("url"), let url = URL(string: path) else {
            call.reject("No file to print")
            return
        }
        DispatchQueue.main.async {
            guard UIPrintInteractionController.canPrint(url) else {
                call.reject("This file cannot be printed")
                return
            }
            let info = UIPrintInfo(dictionary: nil)
            info.outputType = .general
            info.jobName = call.getString("title") ?? url.lastPathComponent
            let controller = UIPrintInteractionController.shared
            controller.printFormatter = nil
            controller.printPageRenderer = nil
            controller.printInfo = info
            controller.printingItem = url
            let shown = controller.present(animated: true) { _, completed, error in
                if let error = error {
                    call.reject(error.localizedDescription)
                } else {
                    call.resolve(["completed": completed])
                }
            }
            if !shown {
                call.reject("The print dialog could not open")
            }
        }
    }
}
