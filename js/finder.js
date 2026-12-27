// PocketScope : recherche des canaux publics « #mot-dièse » entendus à la radio.  © FR84jp
// La clé d'un canal #nom se calcule à partir de son nom : tout le monde peut le lire, c'est voulu par MeshCore.
// On essaie donc une liste de noms connus sur les messages reçus. Un canal privé a une clé tirée au hasard :
// il ne peut pas être trouvé ainsi, et il est seulement compté.
import { DEPARTEMENTS, REGIONS, COMMUNES } from "./names.js";
import { PUBLIC_SECRET, hashtagSecret, toHex, hexToBytes } from "./companion.js";

export const THEMES = [
  ["france", "Discussions nationales"], ["test", "Essais, sans déranger les autres"], ["radioamateur", "Radioamateurs"],
  ["adrasec", "Radioamateurs de la sécurité civile"], ["meteo", "Météo"], ["urgence", "Urgences"], ["randonnee", "Randonnée"],
  ["frontaliers", "Zones frontalières"], ["europe", "Discussions européennes"], ["aide", "Entraide"],
];
const AUTRES = ("tests,testing,ping,pingpong,bot,bots,test-bot,general,discussion,chat,blabla,bavardage,bonjour,salut,francais,french,fr,"
  + "radio,radios,ham,hamradio,ham-radio,f4,om,qso,cb,cibi,sdr,aprs,dmr,lora,mesh,meshcore,meshtastic,gaulix,meshfrance,rcsc,secours,"
  + "sos,emergency,alerte,alertes,alert,incendie,incendies,feux,feu,inondation,orage,orages,foudre,weather,wx,neige,rando,velo,vtt,moto,trail,"
  + "course,ski,montagne,escalade,parapente,mer,bateau,voile,peche,chasse,jardin,nature,astro,astronomie,espace,satellite,iss,tech,technique,"
  + "info,infos,news,actu,actualites,help,entraide,trafic,traffic,route,transport,train,sncf,camping,vanlife,offgrid,survie,preppers,resilience,"
  + "linux,python,domotique,homeassistant,home-assistant,electronique,diy,maker,makers,fablab,hacking,cyber,informatique,jeux,games,humour,blagues,jokes,"
  + "musique,music,cuisine,apero,cafe,vin,biere,sport,foot,rugby,wardriving,wardrive,repeater,repeaters,repeteur,repeteurs,relais,carte,map,"
  + "international,world,eu,uk,de,it,es,ch,be,suisse,belgique,italie,espagne,allemagne,luxembourg,germany,italia,espana,switzerland,"
  + "paca,sud,aura,ara,idf,occ,naq,bzh,alsace,lorraine,auvergne,rhone-alpes,provence,languedoc,midi-pyrenees,aquitaine,savoie,cevennes,"
  + "ventoux,luberon,mont-ventoux,camargue,alpilles,vercors,sud-est,sud-ouest,nord-ouest,nord-est").split(",");

export function slug(s) {
  return s.replace(/œ/gi, "oe").replace(/æ/gi, "ae").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}
export const depInfo = code => DEPARTEMENTS.find(d => d[0] === code);

/** Suggestions pour un département : son canal, sa région, ses plus grandes communes. */
export function suggestions(dep) {
  const d = depInfo(dep), out = [];
  if (d) {
    out.push([d[2], `Département ${d[0]}`]);
    const r = REGIONS.find(x => x[2] && x[2] === d[3]); if (r) out.push([r[1], "Région " + r[0]]);
    (COMMUNES[dep] || "").split(",").filter(Boolean).slice(0, 5).forEach(c => out.push([c, "Commune"]));
  }
  return out;
}
export function search(text, max = 30) {
  const q = slug(text); if (!q) return [];
  const all = [], seen = new Set();
  const push = (n, t) => { if (n.includes(q) && !seen.has(n)) { seen.add(n); all.push([n, t]); } };
  THEMES.forEach(([n, t]) => push(n, t));
  DEPARTEMENTS.forEach(d => { if (d[0].toLowerCase() === q) { seen.add(d[2]); all.push([d[2], `Département ${d[0]}`]); } else push(d[2], `Département ${d[0]}`); });
  REGIONS.forEach(r => push(r[1], "Région " + r[0]));
  for (const [dep, l] of Object.entries(COMMUNES)) l.split(",").forEach(c => push(c, `Commune (${dep})`));
  AUTRES.forEach(n => push(n, "Thème"));
  const rank = n => n === q ? 0 : n.startsWith(q) ? 1 : 2;
  return all.sort((a, b) => rank(a[0]) - rank(b[0])).slice(0, max);
}

// ------------------------------------------------------------------ déchiffrement (AES-128 ECB fait avec AES-CBC du navigateur)
async function ecbDecrypt(secret, ct) {
  const key = await crypto.subtle.importKey("raw", secret, "AES-CBC", false, ["encrypt", "decrypt"]);
  const last = ct.slice(ct.length - 16);
  const pad = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv: last }, key, new Uint8Array(0)));
  const full = new Uint8Array(ct.length + 16); full.set(ct); full.set(pad, ct.length);
  const pt = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-CBC", iv: new Uint8Array(16) }, key, full));
  for (let i = 16; i < pt.length; i++) pt[i] ^= ct[i - 16];
  return pt;
}
/** Essaie une clé sur le contenu d'un message de canal : { who, text } ou null si ce n'est pas la bonne. */
export async function tryKey(secret, p) {
  const ct = p.slice(3);
  if (!ct.length || ct.length % 16) return null;
  const k32 = new Uint8Array(32); k32.set(secret);
  const hk = await crypto.subtle.importKey("raw", k32, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", hk, ct));
  if (mac[0] !== p[1] || mac[1] !== p[2]) return null;
  const pt = await ecbDecrypt(secret, ct);
  let end = pt.indexOf(0, 5); if (end < 0) end = pt.length;
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(pt.slice(5, end)); } catch (e) { return null; }
  if (/[\u0000-\u0008\u000e-\u001f]/.test(text)) return null;
  const j = text.indexOf(": ");
  return { who: j > 0 ? text.slice(0, j) : "", text: j > 0 ? text.slice(j + 2) : text };
}
async function channelHash(secret) { return new Uint8Array(await crypto.subtle.digest("SHA-256", secret))[0]; }

/** Trame radio brute -> { hops, payload } si c'est un message de canal, sinon null. */
export function groupPayload(raw) {
  if (raw.length < 4) return null;
  const route = raw[0] & 3, type = (raw[0] >> 2) & 15;
  if (type !== 5) return null;
  let i = 1; if (route === 0 || route === 3) i += 4;
  const pl = raw[i++], hops = pl & 0x3F;
  i += hops * ((pl >> 6) + 1);
  return raw.length >= i + 19 ? { hops, payload: raw.slice(i) } : null;
}

export class Finder {
  constructor(store, changed) {
    this.store = store; this.changed = changed;
    this.found = store.get("found", {});         // nom -> { count, t, who, text, hops, snr }
    this.unknown = store.get("unknown", []);     // [{ t, p (hex) }] messages dont le canal n'est pas reconnu
    this.extra = store.get("extra-names", []);   // noms ajoutés par l'utilisateur
    this.table = null; this.loading = null; this.seen = new Map(); this.own = []; this.queue = Promise.resolve(); this.heard = 0;
  }
  names() {
    const s = new Set([...THEMES.map(t => t[0]), ...AUTRES, ...this.extra]);
    for (const d of DEPARTEMENTS) { s.add(d[2]); s.add(d[0].toLowerCase()); s.add("fr-" + d[0].toLowerCase()); s.add("fr" + d[0].toLowerCase()); s.add("dep" + d[0].toLowerCase()); }
    for (const r of REGIONS) { s.add(r[1]); if (r[2]) { s.add(r[2]); s.add("fr-" + r[2]); } }
    for (const l of Object.values(COMMUNES)) l.split(",").forEach(c => s.add(c));
    return [...s];
  }
  async load() {
    if (this.table) return;
    if (!this.loading) this.loading = (async () => {
      const t = new Map(), names = this.names();
      for (let i = 0; i < names.length; i += 250) await Promise.all(names.slice(i, i + 250).map(n => this.put(t, "#" + n)));
      await this.put(t, "Public", PUBLIC_SECRET);
      this.table = t; this.count = names.length;
    })();
    await this.loading;
  }
  async put(t, name, secret = null) {
    secret = secret || await hashtagSecret(name);
    const h = await channelHash(secret);
    if (!t.has(h)) t.set(h, []);
    if (!t.get(h).some(x => x.name === name)) t.get(h).push({ name, secret });
  }
  /** Canaux du module (privés compris, puisque leur clé est déjà dans le module). */
  async setOwn(slots) {
    const own = [];
    for (const s of Object.values(slots)) if (s.name && s.secret.some(x => x)) own.push({ name: s.name, secret: s.secret, h: await channelHash(s.secret) });
    this.own = own;
  }
  async match(p) {
    const cands = [...this.own.filter(o => o.h === p[0]), ...(this.table.get(p[0]) || [])];
    for (const c of cands) { const m = await tryKey(c.secret, p); if (m) return { name: c.name, ...m }; }
    return null;
  }
  /** Trame reçue par le module. Les répétitions d'un même message (plusieurs relais) ne comptent qu'une fois. */
  onRaw(raw, snr) {
    const g = groupPayload(raw); if (!g) return;
    const id = toHex(g.payload);
    if (this.seen.has(id)) return;
    this.seen.set(id, 1); if (this.seen.size > 400) this.seen.delete(this.seen.keys().next().value);
    const t = Date.now(); this.heard++;
    this.queue = this.queue.then(async () => {
      await this.load();
      const m = await this.match(g.payload);
      if (m) this.add(m, t, g.hops, snr);
      else { this.unknown.push({ t, p: id }); if (this.unknown.length > 150) this.unknown = this.unknown.slice(-150); }
      this.save();
    }).catch(e => console.error(e));
  }
  add(m, t, hops = null, snr = null) {
    const f = this.found[m.name] || { count: 0, t: 0 };
    f.count++;
    if (t >= f.t) Object.assign(f, { t, who: m.who, text: m.text, hops, snr });
    this.found[m.name] = f;
  }
  save() { this.store.set("found", this.found); this.store.set("unknown", this.unknown); this.changed(); }
  /** Essaie un nom sur les messages non reconnus déjà reçus ; renvoie le nombre de messages retrouvés. */
  async tryName(text) {
    const n = slug(text); if (!n) return 0;
    await this.load();
    if (!this.extra.includes(n)) { this.extra.push(n); this.store.set("extra-names", this.extra); }
    const name = "#" + n, secret = await hashtagSecret(name); await this.put(this.table, name, secret);
    const rest = []; let hit = 0;
    for (const u of this.unknown) {
      const p = hexToBytes(u.p), m = await tryKey(secret, p);
      if (m) { this.add({ name, ...m }, u.t); hit++; } else rest.push(u);
    }
    this.unknown = rest; this.save();
    return hit;
  }
  clear() { this.found = {}; this.unknown = []; this.heard = 0; this.save(); }
}
