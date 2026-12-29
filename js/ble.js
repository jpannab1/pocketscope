// Liaison Bluetooth (Web Bluetooth) avec un module MeshCore compagnon.  © FR84jp
// Android s'occupe lui-même de l'appairage : au premier accès, il demande le code PIN du module.
export const NUS_SERVICE = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const NUS_RX = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";   // téléphone -> module
const NUS_TX = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";   // module -> téléphone

export class BleLink {
  constructor(onFrame, onClose) {
    this.onFrame = onFrame; this.onClose = onClose;
    this.device = null; this.rx = null; this.tx = null;
  }

  static available() { return !!(navigator.bluetooth && navigator.bluetooth.requestDevice); }

  async connect(device = null) {
    this.device = device || await navigator.bluetooth.requestDevice({
      filters: [{ services: [NUS_SERVICE] }, { namePrefix: "MeshCore" }],
      optionalServices: [NUS_SERVICE],
    });
    this._onDisc = () => this.onClose && this.onClose();
    this.device.addEventListener("gattserverdisconnected", this._onDisc);
    let server;
    try {
      server = await this.device.gatt.connect();
    } catch (e) {
      this.detach();
      throw e;
    }
    const svc = await server.getPrimaryService(NUS_SERVICE);
    this.rx = await svc.getCharacteristic(NUS_RX);
    this.tx = await svc.getCharacteristic(NUS_TX);
    this.tx.addEventListener("characteristicvaluechanged", ev => {
      const v = ev.target.value;
      this.onFrame(new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)));
    });
    await this.tx.startNotifications();      // c'est ici qu'Android demande le code PIN la première fois
    return this.device.name || "module";
  }

  async send(bytes) {
    if (!this.rx) throw new Error("pas connecté");
    if (this.rx.writeValueWithResponse) await this.rx.writeValueWithResponse(bytes);
    else await this.rx.writeValue(bytes);
  }

  // Ne plus écouter la coupure de ce lien (avant d'en ouvrir un autre sur le même module)
  detach() {
    if (this.device && this._onDisc) this.device.removeEventListener("gattserverdisconnected", this._onDisc);
    this._onDisc = null;
  }

  disconnect() {
    try { if (this.device && this.device.gatt.connected) this.device.gatt.disconnect(); } catch (e) { /* rien */ }
  }

  // Chrome sait-il retrouver un module déjà autorisé sans le sélecteur ? (getDevices)
  static canRemember() { return !!(navigator.bluetooth && navigator.bluetooth.getDevices); }

  // Reconnexion à un module déjà autorisé (Chrome récent : getDevices)
  static async knownDevices() {
    if (!navigator.bluetooth || !navigator.bluetooth.getDevices) return [];
    try { return await navigator.bluetooth.getDevices(); } catch (e) { return []; }
  }
}
