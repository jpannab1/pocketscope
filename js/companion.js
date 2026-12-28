// Protocole « compagnon » MeshCore (même logique que RadioScope pour Windows).  © FR84jp
// Le module fait la radio ; l'appli lui envoie des commandes et lit ses réponses.

export const NODE_TYPES = { 0: "?", 1: "Compagnon", 2: "Relais", 3: "Salon (room)", 4: "Capteur" };
export const PUBLIC_SECRET = hexToBytes("8b3387e9c5cdea6ac9e5edbaa115cd72");
export const ERREURS = { 1: "commande inconnue de ce micrologiciel", 2: "introuvable", 3: "table pleine",
  4: "état incorrect", 5: "erreur d'écriture", 6: "valeur refusée" };
export const RADIO_PRESETS = [
  ["Europe / France (étroit, recommandé)", 869.618, 62.5, 8, 8],
  ["Europe (large, ancien réglage)", 869.525, 250.0, 11, 5],
  ["États-Unis / Canada (recommandé)", 910.525, 62.5, 7, 5],
  ["Australie / Nouvelle-Zélande", 915.800, 250.0, 10, 5],
];
/** Relais qui viennent de répéter un paquet diffusé : débuts de clé, du premier au dernier (celui qu'on entend directement). */
export function relaysOf(raw) {
  const route = raw[0] & 3, type = (raw[0] >> 2) & 15;
  if (raw.length < 4 || route > 1 || type === 9) return [];      // route directe et tests de route : le chemin ne dit pas qui a parlé
  let i = 1; if (route === 0) i += 4;
  const pl = raw[i++], n = pl & 0x3F, size = (pl >> 6) + 1, out = [];
  if (size > 3 || raw.length < i + n * size) return [];
  for (let k = 0; k < n; k++, i += size) out.push(toHex(raw.subarray(i, i + size)));
  return out;
}
/** Annonce brute entendue à la radio : clé, heure écrite par le nœud et position éventuelle (null si ce n'est pas une annonce). */
export function parseAdvert(raw) {
  if (raw.length < 4) return null;
  const route = raw[0] & 3; if (((raw[0] >> 2) & 15) !== 4) return null;
  let i = 1; if (route === 0 || route === 3) i += 4;
  const pl = raw[i++]; i += (pl & 0x3F) * ((pl >> 6) + 1);
  if (raw.length < i + 101) return null;                       // clé 32, heure 4, signature 64, drapeaux 1
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength), a = { pubkey: toHex(raw.subarray(i, i + 32)), time: dv.getUint32(i + 32, true), lat: null, lon: null };
  if (raw[i + 100] & 0x10 && raw.length >= i + 109) {
    const lat = dv.getInt32(i + 101, true) / 1e6, lon = dv.getInt32(i + 105, true) / 1e6;
    if ((lat || lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) { a.lat = lat; a.lon = lon; }
  }
  return a;
}
export const TELEMETRY_MODES = { 0: "personne", 1: "contacts favoris", 2: "tout le monde" };

// ------------------------------------------------------------------ octets
export function hexToBytes(h) {
  h = h.replace(/[^0-9a-f]/gi, "");
  const out = new Uint8Array(h.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
  return out;
}
export function toHex(b) { return Array.from(b, x => x.toString(16).padStart(2, "0")).join(""); }
const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: false });
export const utf8 = s => enc.encode(s);
function cstr(b) { const z = b.indexOf(0); return dec.decode(z >= 0 ? b.subarray(0, z) : b); }
function s8(b) { return b > 127 ? b - 256 : b; }
function cat(...parts) {
  const arrs = parts.map(p => (typeof p === "number" ? Uint8Array.of(p) : p instanceof Uint8Array ? p : Uint8Array.from(p)));
  const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
}
function u32(v) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v >>> 0, true); return b; }
function i32(v) { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, v | 0, true); return b; }
function truncUtf8(s, n) {
  let b = utf8(s);
  if (b.length <= n) return b;
  let k = n;
  while (k > 0 && (b[k] & 0xC0) === 0x80) k--;
  return b.subarray(0, k);
}
const now = () => Math.floor(Date.now() / 1000);

export async function hashtagSecret(name) {
  name = name.trim();
  if (!name.startsWith("#")) name = "#" + name;
  const d = await crypto.subtle.digest("SHA-256", utf8(name));
  return new Uint8Array(d).slice(0, 16);
}

// ------------------------------------------------------------------ télémétrie (Cayenne LPP)
const LPP = {
  0x00: ["entrée numérique", 1, false, 1, ""], 0x01: ["sortie numérique", 1, false, 1, ""],
  0x02: ["entrée analogique", 2, true, 100, ""], 0x03: ["sortie analogique", 2, true, 100, ""],
  0x65: ["luminosité", 2, false, 1, "lux"], 0x66: ["présence", 1, false, 1, ""],
  0x67: ["température", 2, true, 10, "°C"], 0x68: ["humidité", 1, false, 2, "%"],
  0x73: ["pression", 2, false, 10, "hPa"], 0x74: ["tension", 2, false, 100, "V"],
  0x75: ["courant", 2, false, 1000, "A"], 0x76: ["fréquence", 4, false, 1, "Hz"],
  0x78: ["pourcentage", 1, false, 1, "%"], 0x79: ["altitude", 2, true, 1, "m"],
  0x7D: ["concentration", 2, false, 1, "ppm"], 0x80: ["puissance", 2, false, 1, "W"],
  0x82: ["distance", 4, false, 1000, "m"], 0x83: ["énergie", 4, false, 1000, "kWh"],
  0x8E: ["interrupteur", 1, false, 1, ""],
};
function beInt(b, i, n, signed) {
  let v = 0;
  for (let k = 0; k < n; k++) v = v * 256 + b[i + k];
  if (signed && v >= 2 ** (8 * n - 1)) v -= 2 ** (8 * n);
  return v;
}
export function parseLpp(buf) {
  const out = [];
  let i = 0;
  while (i + 2 <= buf.length && buf[i] !== 0) {
    const ch = buf[i], typ = buf[i + 1];
    i += 2;
    if (typ === 0x88 && i + 9 <= buf.length) {
      out.push([ch, "position", `${(beInt(buf, i, 3, true) / 10000).toFixed(4)}, ${(beInt(buf, i + 3, 3, true) / 10000).toFixed(4)}, ${Math.round(beInt(buf, i + 6, 3, true) / 100)} m`]);
      i += 9; continue;
    }
    const d = LPP[typ];
    if (!d || i + d[1] > buf.length) break;
    const v = beInt(buf, i, d[1], d[2]) / d[3];
    out.push([ch, d[0], `${+v.toFixed(3)} ${d[4]}`.trim()]);
    i += d[1];
  }
  return out;
}
export function readPath(f, i) {
  if (i >= f.length) return [null, i];
  const b = f[i++];
  if (b === 0xFF) return [null, i];
  const size = (b >> 6) + 1, n = b & 0x3F, hops = [];
  for (let k = 0; k < n; k++) hops.push(toHex(f.subarray(i + k * size, i + (k + 1) * size)));
  return [hops, i + n * size];
}

// ------------------------------------------------------------------ client
export class Companion {
  constructor(link, emit) {
    this.link = link;            // { send(Uint8Array) }
    this.emit = emit;            // (type, data)
    this.selfInfo = {}; this.device = {}; this.contacts = {}; this.slots = {}; this.channels = {};
    this.maxChannels = 8; this.contactsSince = 0;
    this.pending = [];           // libellés des commandes qui attendent OK / ENVOYÉ / ERREUR
    this.queue = Promise.resolve();
    this.timer = null;
  }

  send(b) {                       // envois en série (le Bluetooth n'aime pas les écritures simultanées)
    this.queue = this.queue.then(() => this.link.send(b)).catch(e => this.emit("error", "envoi : " + e.message));
    return this.queue;
  }
  cmd(b, label) { this.pending.push([label, Date.now()]); return this.send(b); }
  // Région d'un message : seuls les relais qui connaissent cette région le répètent. Sans région, il part partout.
  setScope(key) { this.pending.push([null, Date.now()]); return this.send(cat(0x36, 0, key || new Uint8Array(16))); }
  popLabel(def) {
    const t = Date.now();
    while (this.pending.length) { const [l, ts] = this.pending.shift(); if (t - ts < 30000) return l; }
    return def;
  }

  start() {
    this.send(Uint8Array.of(0x16, 3));
    this.refreshSelf();
    this.send(Uint8Array.of(0x04));
    this.send(Uint8Array.of(0x0A));
    this.timer = setInterval(() => this.send(Uint8Array.of(0x0A)), 30000);
  }
  stop() { clearInterval(this.timer); }
  refreshSelf() { this.send(cat(0x01, 3, utf8("      PocketScope"))); }
  refresh() {
    this.send(Uint8Array.of(0x0A));
    this.send(cat(0x04, u32(this.contactsSince || 0)));
    for (let i = 0; i < this.maxChannels; i++) this.send(Uint8Array.of(0x1F, i));
  }

  // ---- messages
  sendChannelText(idx, text) { return this.cmd(cat(0x03, 0, idx, u32(now()), truncUtf8(text, 150)), "message"); }
  sendDirectText(pub, text) { return this.cmd(cat(0x02, 0, 0, u32(now()), hexToBytes(pub.slice(0, 12)), truncUtf8(text, 150)), "message privé"); }
  remoteCommand(pub, line) { return this.cmd(cat(0x02, 1, 0, u32(now()), hexToBytes(pub.slice(0, 12)), utf8(line)), "commande à distance"); }
  advertise(flood) { return this.cmd(flood ? Uint8Array.of(0x07, 1) : Uint8Array.of(0x07), flood ? "annonce sur tout le réseau" : "annonce aux voisins"); }

  // ---- réglages
  setName(n) { this.cmd(cat(0x08, truncUtf8(n, 31)), "nom du nœud"); this.refreshSelf(); }
  setPosition(lat, lon) { this.cmd(cat(0x0E, i32(Math.round(lat * 1e6)), i32(Math.round(lon * 1e6)), u32(0)), "position"); this.refreshSelf(); }
  setRadio(f, bw, sf, cr) { this.cmd(cat(0x0B, u32(Math.round(f * 1000)), u32(Math.round(bw * 1000)), sf, cr), "réglages radio"); this.refreshSelf(); }
  setTxPower(dbm) { this.cmd(cat(0x0C, u32(dbm)), "puissance d'émission"); this.refreshSelf(); }
  setOther(manualAdd, tb, tl, te, locPolicy, multi) {
    this.cmd(Uint8Array.of(0x26, manualAdd ? 1 : 0, (tb & 3) | ((tl & 3) << 2) | ((te & 3) << 4), locPolicy, multi), "options");
    this.refreshSelf();
  }
  setPin(pin) { this.cmd(cat(0x25, u32(pin)), "code PIN Bluetooth"); }
  getTime() { this.send(Uint8Array.of(0x05)); }
  syncTime() { this.cmd(cat(0x06, u32(now())), "heure du module"); this.getTime(); }
  getBattery() { this.send(Uint8Array.of(0x14)); }
  getStats() { for (const k of [0, 1, 2]) this.send(Uint8Array.of(0x38, k)); }
  reboot() { this.send(cat(0x13, utf8("reboot"))); }
  factoryReset() { this.cmd(Uint8Array.of(0x33), "remise à zéro d'usine"); }
  cli(line) { this.send(cat(0x42, utf8(line))); }
  exportSelf() { this.send(Uint8Array.of(0x11)); }
  telemetrySelf() { this.send(Uint8Array.of(0x27, 0, 0, 0)); }

  // ---- canaux
  setChannel(idx, name, secret) {
    const nb = new Uint8Array(32); nb.set(truncUtf8(name, 31));
    const sb = new Uint8Array(16); sb.set(secret.subarray(0, 16));
    this.cmd(cat(0x20, idx, nb, sb), name ? `canal ${idx}` : `suppression du canal ${idx}`);
    this.slots[idx] = { name, secret: sb };          // réservé tout de suite : deux ajouts rapides ne prennent pas la même place
    this.send(Uint8Array.of(0x1F, idx));
  }
  deleteChannel(idx) { this.setChannel(idx, "", new Uint8Array(16)); }
  freeSlot() {
    for (let i = 0; i < this.maxChannels; i++) {
      const s = this.slots[i];
      if (s && !s.name && !s.secret.some(x => x)) return i;     // une place pas encore lue n'est jamais écrasée
    }
    return null;
  }

  // ---- contacts
  key(pub) { return hexToBytes(pub).subarray(0, 32); }
  login(pub, pwd) { this.cmd(cat(0x1A, this.key(pub), utf8(pwd)), "connexion"); }
  logout(pub) { this.cmd(cat(0x1D, this.key(pub)), "déconnexion"); }
  statusRequest(pub) { this.cmd(cat(0x1B, this.key(pub)), "demande d'état"); }
  telemetryRequest(pub) { this.cmd(cat(0x27, 0, 0, 0, this.key(pub)), "demande de télémétrie"); }
  pathDiscovery(pub) { this.cmd(cat(0x34, 0, this.key(pub)), "recherche du chemin"); }
  resetPath(pub) { this.cmd(cat(0x0D, this.key(pub)), "chemin remis à zéro"); }
  shareContact(pub) { this.cmd(cat(0x10, this.key(pub)), "contact partagé"); }
  exportContact(pub) { this.send(cat(0x11, this.key(pub))); }
  importContact(uri) {
    let h = uri.trim();
    if (h.toLowerCase().startsWith("meshcore://")) h = h.slice(11);
    this.cmd(cat(0x12, hexToBytes(h)), "contact importé");
    this.send(Uint8Array.of(0x04));
  }
  removeContact(pub) { this.cmd(cat(0x0F, this.key(pub)), "contact supprimé"); delete this.contacts[pub]; }
  trace(hops) {
    const tag = (Math.random() * 2 ** 32) >>> 0;
    this.cmd(cat(0x24, u32(tag), u32(0), 0, Uint8Array.from(hops.map(h => parseInt(h.slice(0, 2), 16)))), "trace du chemin");
  }

  // ------------------------------------------------------------------ réception
  handle(f) {
    const c = f[0], dv = new DataView(f.buffer, f.byteOffset, f.byteLength);
    const E = this.emit;
    if (c === 0x05 && f.length >= 58) {
      this.selfInfo = { name: cstr(f.subarray(58)), pubkey: toHex(f.subarray(4, 36)), tx_power: f[2], max_tx_power: f[3],
        lat: dv.getInt32(36, true) / 1e6, lon: dv.getInt32(40, true) / 1e6, multi_acks: f[44], loc_policy: f[45],
        tele_base: f[46] & 3, tele_loc: (f[46] >> 2) & 3, tele_env: (f[46] >> 4) & 3, manual_add: !!f[47],
        freq_mhz: dv.getUint32(48, true) / 1000, bw_khz: dv.getUint32(52, true) / 1000, sf: f[56], cr: f[57] };
      E("self", this.selfInfo);
    } else if (c === 0x0D && f.length >= 2) {
      const d = { fw: f[1] };
      if (f[1] >= 3 && f.length >= 80) {
        Object.assign(d, { model: cstr(f.subarray(20, 60)), version: cstr(f.subarray(60, 80)), build: cstr(f.subarray(8, 20)),
          max_contacts: f[2] * 2, max_channels: f[3], ble_pin: dv.getUint32(4, true) });
        if (f[3]) this.maxChannels = f[3];
      }
      for (let i = 0; i < this.maxChannels; i++) this.send(Uint8Array.of(0x1F, i));
      this.device = d; E("device", d);
    } else if (c === 0x12 && f.length >= 50) {
      const idx = f[1], name = cstr(f.subarray(2, 34)), secret = f.slice(34, 50);
      this.slots[idx] = { name, secret };
      if (name && secret.some(x => x)) this.channels[idx] = name; else delete this.channels[idx];
      E("channels", { channels: { ...this.channels }, slots: { ...this.slots } });
    } else if ((c === 0x03 || c === 0x8A) && f.length >= 148) {
      const ct = this.parseContact(f);
      this.contacts[ct.pubkey] = ct; E("contact", ct);
    } else if (c === 0x04 && f.length >= 5) {
      this.contactsSince = dv.getUint32(1, true); E("contacts_done", {});
    } else if (c === 0x80 || c === 0x81) {
      this.send(cat(0x04, u32(this.contactsSince)));
    } else if (c === 0x83) {
      this.send(Uint8Array.of(0x0A));
    } else if ([0x07, 0x08, 0x10, 0x11].includes(c)) {
      E("message", this.parseMsg(f));
      this.send(Uint8Array.of(0x0A));
    } else if (c === 0x88 && f.length >= 4) {
      E("rx", { snr: s8(f[1]) / 4, rssi: s8(f[2]), len: f.length - 3, raw: f.slice(3) });
    } else if (c === 0x82) {
      E("info", { text: "message bien reçu par le destinataire", ok: true });
    } else if (c === 0x06) {
      E("info", { text: `${this.popLabel("message")} : envoyé${f.length > 1 && f[1] ? " (par inondation)" : ""}`, ok: true });
    } else if (c === 0x00) {
      const l = this.popLabel("commande"); if (l !== null) E("info", { text: `${l} : OK`, ok: true });
    } else if (c === 0x01) {
      E("info", { text: `${this.popLabel("commande") ?? "région (micrologiciel trop ancien ?)"} : refusé (${f.length > 1 ? (ERREURS[f[1]] || "code " + f[1]) : "refusée"})`, ok: false });
    } else if (c === 0x09 && f.length >= 5) {
      E("time", { time: dv.getUint32(1, true) });
    } else if (c === 0x0C && f.length >= 3) {
      const d = { mv: dv.getUint16(1, true) };
      if (f.length >= 11) { d.used_kb = dv.getUint32(3, true); d.total_kb = dv.getUint32(7, true); }
      E("battery", d);
    } else if (c === 0x18 && f.length >= 2) {
      const k = f[1];
      if (k === 0 && f.length >= 11) E("stats", { kind: "core", battery_mv: dv.getUint16(2, true), uptime: dv.getUint32(4, true), errors: dv.getUint16(8, true), queue: f[10] });
      else if (k === 1 && f.length >= 14) E("stats", { kind: "radio", noise_floor: dv.getInt16(2, true), last_rssi: s8(f[4]), last_snr: s8(f[5]) / 4, tx_air: dv.getUint32(6, true), rx_air: dv.getUint32(10, true) });
      else if (k === 2 && f.length >= 26) {
        const v = [0, 1, 2, 3, 4, 5].map(j => dv.getUint32(2 + 4 * j, true));
        E("stats", { kind: "packets", recv: v[0], sent: v[1], flood_tx: v[2], direct_tx: v[3], flood_rx: v[4], direct_rx: v[5] });
      }
    } else if (c === 0x0B) {
      E("uri", { uri: "meshcore://" + toHex(f.subarray(1)) });
    } else if (c === 0x1D) {
      E("cli", { text: cstr(f.subarray(1)) });
    } else if (c === 0x85) {
      E("login", { ok: true, admin: f.length > 1 && !!(f[1] & 1), prefix: f.length >= 8 ? toHex(f.subarray(2, 8)) : "" });
    } else if (c === 0x86) {
      E("login", { ok: false, prefix: f.length >= 8 ? toHex(f.subarray(2, 8)) : "" });
    } else if (c === 0x87 && f.length >= 60) {
      const o = 8, g16 = (a, s) => s ? dv.getInt16(o + a, true) : dv.getUint16(o + a, true), g32 = a => dv.getUint32(o + a, true);
      E("status", { prefix: toHex(f.subarray(2, 8)), battery_mv: g16(0), queue: g16(2), noise_floor: g16(4, 1), last_rssi: g16(6, 1),
        recv: g32(8), sent: g32(12), airtime: g32(16), uptime: g32(20), sent_flood: g32(24), sent_direct: g32(28),
        recv_flood: g32(32), recv_direct: g32(36), last_snr: g16(42, 1) / 4 });
    } else if (c === 0x8B && f.length >= 8) {
      E("telemetry", { prefix: toHex(f.subarray(2, 8)), values: parseLpp(f.subarray(8)) });
    } else if (c === 0x8D && f.length >= 8) {
      const [out, i] = readPath(f, 8), [inp] = readPath(f, i);
      E("path", { prefix: toHex(f.subarray(2, 8)), out, in: inp });
    } else if (c === 0x89 && f.length >= 12) {
      const size = 1 << (f[3] & 3), n = Math.floor(f[2] / size), hops = [];
      for (let k = 0; k < n; k++) hops.push(toHex(f.subarray(12 + k * size, 12 + (k + 1) * size)));
      const snrs = Array.from(f.subarray(12 + n * size, 12 + n * size + n + 1), b => s8(b) / 4);
      E("trace", { hops, snrs });
    } else if (c === 0x8F && f.length >= 33) {
      const pk = toHex(f.subarray(1, 33)); delete this.contacts[pk]; E("contact_deleted", { pubkey: pk });
    } else if (c === 0x90) {
      E("info", { text: "la liste de contacts du module est pleine", ok: false });
    }
  }

  parseContact(f) {
    const dv = new DataView(f.buffer, f.byteOffset, f.byteLength);
    const lat = dv.getInt32(136, true), lon = dv.getInt32(140, true);
    return { pubkey: toHex(f.subarray(1, 33)), node_type: NODE_TYPES[f[33]] || "?", flags: f[34], path_len: s8(f[35]),
      out_path: readPath(f, 35)[0], name: cstr(f.subarray(100, 132)), last_advert: dv.getUint32(132, true),
      lastmod: f.length >= 148 ? dv.getUint32(144, true) : 0,
      lat: lat || lon ? lat / 1e6 : null, lon: lat || lon ? lon / 1e6 : null };
  }

  parseMsg(f) {
    const c = f[0], d = { snr: null, channel: null, from: null };
    let i = 1;
    if (c === 0x10 || c === 0x11) { d.snr = s8(f[1]) / 4; i = 4; }
    if (c === 0x11 || c === 0x08) {
      const idx = f[i]; d.channel = this.channels[idx] || ("Canal " + idx); d.channel_idx = idx; i += 1;
    } else {
      const pre = toHex(f.subarray(i, i + 6)); i += 6;
      const ct = Object.values(this.contacts).find(x => x.pubkey.startsWith(pre));
      d.from = ct ? ct.name : pre; d.pubkey = ct ? ct.pubkey : pre;
    }
    const pl = f[i]; d.hops = pl === 0xFF ? null : pl & 0x3F;
    const tt = f[i + 1]; d.cli = tt === 1;
    d.timestamp = new DataView(f.buffer, f.byteOffset).getUint32(i + 2, true);
    let body = f.subarray(i + 6);
    if (tt === 2 && body.length >= 4) body = body.subarray(4);
    let text = cstr(body);
    if (d.channel !== null && text.includes(": ")) { const k = text.indexOf(": "); d.from = text.slice(0, k); text = text.slice(k + 2); }
    d.text = text;
    return d;
  }
}
