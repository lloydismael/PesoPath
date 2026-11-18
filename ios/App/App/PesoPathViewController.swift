import Capacitor

class PesoPathViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(PesoPathAuthPlugin())
    }
}
