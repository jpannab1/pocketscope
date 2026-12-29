// PocketScope (version Android de RadioScope) : MeshCore (Bluetooth), satellites, propagation.  © FR84jp
import { Companion, NODE_TYPES, PUBLIC_SECRET, RADIO_PRESETS, TELEMETRY_MODES, hashtagSecret, parseAdvert, relaysOf, toHex, hexToBytes } from "./companion.js";
import { BleLink } from "./ble.js";
import { BBS } from "./bbs.js";
import * as K from "./sky.js";
import { bestPath, buildRoute } from "./route.js";
import { Finder, THEMES, suggestions, search, slug, depInfo } from "./finder.js";
import { DEPARTEMENTS } from "./names.js";

const APP_VERSION = "1.3.0";                       // à garder identique dans sw.js

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v; else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "html") e.innerHTML = v; else e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null) e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return e;
}
const store = {
  get(k, d) { try { const v = localStorage.getItem("rs:" + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem("rs:" + k, JSON.stringify(v)); } catch (e) { /* plein */ } },
};
const pad = n => String(n).padStart(2, "0");
const hhmm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const ddmm = d => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
function fmtDur(s) { s = Math.floor(s); const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60); return (d ? d + " j " : "") + `${h} h ${pad(m)} min`; }
const battPct = mv => Math.max(0, Math.min(100, Math.round((mv - 3300) / 9)));
function distBearing(la1, lo1, la2, lo2) {
  const r = Math.PI / 180, p1 = la1 * r, p2 = la2 * r, dl = (lo2 - lo1) * r;
  const a = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  const d = 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)));
  const b = Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)) / r;
  return [d, (b + 360) % 360];
}
function ago(ts) {
  const s = Date.now() / 1000 - ts;
  if (!ts || s < 0) return "";
  if (s < 3600) return `il y a ${Math.max(1, Math.round(s / 60))} min`;
  if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
  return `il y a ${Math.round(s / 86400)} j`;
}
let toastT = null;
function toast(t) { const x = $("#toast"); x.textContent = t; x.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (x.hidden = true), 3500); }
function status(t, ok = null) { const s = $("#status"); s.textContent = t; s.className = "status" + (ok === true ? " ok" : ok === false ? " bad" : ""); }
function sheet(title, content) {
  closeSheet();
  $("#sheet-title").textContent = title;
  const c = $("#sheet-content"); c.innerHTML = "";
  if (Array.isArray(content)) c.append(el("div", { class: "actions" }, content.filter(Boolean).map(([t, fn]) => el("button", { onclick: () => { closeSheet(); fn(); } }, t))));
  else c.append(content);
  $("#sheet").hidden = false;
}
let sheetCleanup = null, openNode = null;
function closeSheet() { $("#sheet").hidden = true; openNode = null; if (sheetCleanup) { sheetCleanup(); sheetCleanup = null; } }
$("#sheet-close").onclick = closeSheet;
$("#sheet").onclick = e => { if (e.target.id === "sheet") closeSheet(); };
async function copy(t) { try { await navigator.clipboard.writeText(t); toast("Copié dans le presse-papiers"); } catch (e) { prompt("À copier :", t); } }

// ====================================================================== thème et navigation
function applyTheme() {
  const dark = store.get("theme", "clair") === "sombre";
  document.documentElement.classList.toggle("dark", dark);
  $("#btn-theme").textContent = dark ? "☀" : "☾";
  document.querySelector('meta[name="theme-color"]').content = dark ? "#1d2126" : "#ffffff";
}
$("#btn-theme").onclick = () => { store.set("theme", store.get("theme", "clair") === "sombre" ? "clair" : "sombre"); applyTheme(); drawPolar(); drawGrid(); };
applyTheme();
let currentTab = "chat";
$$("#nav button").forEach(b => b.onclick = () => showTab(b.dataset.tab));
function showTab(t) {
  currentTab = t;
  $$("#nav button").forEach(b => b.classList.toggle("on", b.dataset.tab === t));
  $$(".tab").forEach(s => s.classList.toggle("active", s.id === "tab-" + t));
  if (t === "nodes" && nodeView === "map") setTimeout(() => { initNodeMap(); nodeMap.invalidateSize(); drawNodeMap(); }, 50);
  if (t === "sat") satShow();
  if (t === "prop") propShow();
  if (t === "bbs") bbsFill();
  if (t === "channels") renderChannels();
}

// ====================================================================== connexion au module
let link = null, client = null, selfInfo = {}, device = {};
const nodes = store.get("nodes", {});
let channelIdx = {}, slots = {};
const convs = store.get("convs", {});           // clé -> {title, msgs:[{t, who, text, snr, hops, me}]}
const unread = {};
let currentConv = null;

function emit(type, d) {
  try { onEvent(type, d); } catch (e) { console.error(e); }
}
// ---- connexion automatique : au démarrage (module déjà autorisé) et après une coupure
let userDisconnect = false, retryT = null, retryMs = 3000, retryDev = null, connecting = false;
const autoOn = () => store.get("bleAuto", true);

async function openLink(device = null) {
  if (link) link.detach();
  link = new BleLink(f => client && client.handle(f), onLinkClosed);
  connecting = true;
  try {
    const name = await link.connect(device);
    userDisconnect = false; retryMs = 3000; retryDev = link.device;
    clearTimeout(retryT);
    store.set("bleLast", { id: link.device.id, name });
    client = new Companion(link, emit);
    $("#btn-connect").textContent = "🟢 " + name;
    $("#btn-connect").classList.add("on");
    status("connecté à " + name, true);
    client.start(); finder.load(); scheduleChannels();
    setTimeout(() => { if (client) { client.getBattery(); client.getStats(); client.getTime(); } }, 1500);
    fillAutoState();
  } finally {
    connecting = false;
  }
}

function connectError(e) {
  const m = String(e.message || e);
  if (/cancel/i.test(m)) status("aucun module choisi");
  else if (/auth|security|encrypt|insufficient/i.test(m)) status("échec : Android doit appairer le module (code PIN, souvent 123456) — réessaie", false);
  else status("échec : " + m + " — le module est-il pris par l'appli MeshCore ?", false);
}

$("#btn-connect").onclick = async () => {
  if (client) { disconnect(); return; }
  if (!BleLink.available()) {
    sheet("Bluetooth indisponible", el("p", {}, "Ce navigateur ne gère pas le Bluetooth. Ouvre PocketScope dans Chrome pour Android, avec le Bluetooth et la localisation activés."));
    return;
  }
  if (connecting) return;
  clearTimeout(retryT);
  status("recherche du module… (coupe d'abord l'appli MeshCore du téléphone)");
  try { await openLink(); } catch (e) { cleanup(); connectError(e); }
};

// Liaison coupée sans que l'utilisateur l'ait demandé : on réessaie tout seul
function onLinkClosed() {
  if (!client) return;               // échec pendant une tentative : géré par celui qui l'a lancée
  const dev = link && link.device;
  cleanup();
  if (userDisconnect || !autoOn() || !dev) { status("liaison Bluetooth coupée", false); return; }
  retryDev = dev; retryMs = 3000;
  status("liaison coupée — reconnexion automatique…", false);
  scheduleRetry();
}

function scheduleRetry(delay = retryMs) {
  clearTimeout(retryT);
  if (!retryDev || client || userDisconnect || !autoOn()) return;
  retryT = setTimeout(async () => {
    if (client || connecting || userDisconnect || !autoOn()) return;
    const name = retryDev.name || "le module";
    status(`connexion automatique à ${name}…`);
    try {
      await openLink(retryDev);
    } catch (e) {
      if (/auth|security|encrypt|insufficient/i.test(String(e.message || e))) { connectError(e); return; }
      retryMs = Math.min(retryMs * 2, 60000);
      status(`${name} hors de portée ou occupé — nouvel essai dans ${Math.round(retryMs / 1000)} s`, false);
      scheduleRetry();
    }
  }, delay);
}

// Au démarrage : retrouver le dernier module autorisé (Chrome le permet avec getDevices)
async function autoStart() {
  fillAutoState();
  if (!autoOn() || !BleLink.available()) return;
  const last = store.get("bleLast", null);
  if (!last) return;
  const devs = await BleLink.knownDevices();
  const dev = devs.find(d => d.id === last.id) || devs.find(d => d.name && d.name === last.name);
  if (!dev) {
    $("#btn-connect").textContent = "🔵 " + last.name;
    status(`touche « ${last.name} » pour te connecter` + (BleLink.canRemember() ? "" : " (connexion automatique au démarrage : voir Module › Application)"));
    return;
  }
  retryDev = dev; retryMs = 3000;
  scheduleRetry(300);
}

// Retour dans l'appli (écran rallumé, appli remise au premier plan) : nouvel essai immédiat
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !client && retryDev && autoOn() && !userDisconnect) { retryMs = 3000; scheduleRetry(500); }
});

function fillAutoState() {
  const box = $("#ble-auto");
  if (!box) return;
  box.checked = autoOn();
  const last = store.get("bleLast", null);
  $("#ble-auto-state").textContent =
    (last ? `Module mémorisé : ${last.name}. ` : "Aucun module mémorisé : connecte-toi une première fois avec le bouton en haut. ") +
    (BleLink.canRemember()
      ? "Au démarrage, PocketScope se reconnecte tout seul ; après une coupure, il réessaie en boucle."
      : "Après une coupure, PocketScope réessaie tout seul. Pour la connexion automatique au démarrage, Chrome doit autoriser la mémorisation des modules : ouvre chrome://flags, cherche « Web Bluetooth new permissions backend », mets « Enabled » et relance Chrome.");
}
$("#ble-auto").onchange = e => {
  store.set("bleAuto", e.target.checked);
  if (!e.target.checked) clearTimeout(retryT); else if (!client && retryDev) scheduleRetry(300);
  fillAutoState();
};

function cleanup() {
  if (client) client.stop();
  client = null;
  const last = store.get("bleLast", null);
  $("#btn-connect").textContent = "🔵 " + (last && autoOn() ? last.name : "Connecter");
  $("#btn-connect").classList.remove("on");
  scheduleChannels();
}
function disconnect() {
  userDisconnect = true;
  clearTimeout(retryT);
  if (link) { link.detach(); link.disconnect(); }
  cleanup();
  status("déconnecté (reconnexion automatique suspendue jusqu'au prochain « Connecter »)");
}

function onEvent(type, d) {
  switch (type) {
    case "self": selfInfo = d; fillModule(); renderNodes(); break;
    case "device": device = d; fillDevice(); break;
    case "channels":
      channelIdx = {}; slots = d.slots;
      for (const [i, n] of Object.entries(d.channels)) { channelIdx[n] = +i; ensureConv("ch:" + n, n); }
      finder.setOwn(slots); scheduleChannels();
      renderConvs(); if (!$("#sheet").hidden && $("#sheet-title").textContent === "Canaux du module") channelsSheet();
      break;
    case "contact": {
      const old = nodes[d.pubkey] || {}, t = Date.now() / 1000;
      if (d.lat == null && old.raw_pos) { d.lat = old.lat; d.lon = old.lon; } else old.raw_pos = false;
      // Dernière écoute : l'heure du module compte autant que celle écrite par le nœud, dont l'horloge peut être fausse
      d.heard = Math.max(old.heard || 0, ...[d.lastmod, d.last_advert].filter(v => v > 1.6e9 && v <= t + 300).map(v => Math.min(v, t)));
      nodes[d.pubkey] = Object.assign(old, d);
      store.set("nodes", nodes); scheduleNodes(); break;
    }
    case "contact_deleted": delete nodes[d.pubkey]; store.set("nodes", nodes); renderNodes(); break;
    case "message": onMessage(d); break;
    case "info": status(d.text, d.ok); mlog(d.text); break;
    case "error": status(d, false); break;
    case "rx": if (d.raw) { finder.onRaw(d.raw, d.snr); onAdvert(parseAdvert(d.raw)); onRelays(relaysOf(d.raw)); } break;
    case "battery": stateSet("batt", `${(d.mv / 1000).toFixed(2)} V (≈ ${battPct(d.mv)} %)`); if (d.total_kb) stateSet("mem", `${d.used_kb} / ${d.total_kb} Ko`); break;
    case "stats":
      if (d.kind === "core") stateSet("up", fmtDur(d.uptime));
      if (d.kind === "radio") { stateSet("noise", d.noise_floor + " dBm"); stateSet("last", `RSSI ${d.last_rssi} dBm, SNR ${d.last_snr} dB`); stateSet("air", `TX ${fmtDur(d.tx_air)}, RX ${fmtDur(d.rx_air)}`); }
      if (d.kind === "packets") stateSet("pk", `${d.recv} reçues, ${d.sent} envoyées`);
      break;
    case "time": $("#m-time").textContent = `Heure du module : ${new Date(d.time * 1000).toLocaleString("fr-FR")} (écart ${Math.round(d.time - Date.now() / 1000)} s)`; break;
    case "uri": copy(d.uri); mlog("carte de contact : " + d.uri); break;
    case "cli": mlog("module > " + d.text); break;
    case "login": case "status": case "telemetry": case "path": case "trace": {
      if (d.prefix && (type !== "login" || d.ok)) markHeard(nodes[Object.keys(nodes).find(k => k.startsWith(d.prefix))]);
      if (type === "path" && onRouteFound(d)) { mlog(describeRemote(type, d)); break; }
      const t = describeRemote(type, d);
      mlog(t); status(t.split("\n")[0], type !== "login" || d.ok);
      if (type !== "login" || !d.ok) sheet("Réponse", el("pre", { class: "log" }, t));
      break;
    }
  }
}

// ====================================================================== messages
function ensureConv(key, title) { if (!convs[key]) convs[key] = { title, msgs: [] }; else convs[key].title = title; }
function saveConvs() {
  for (const c of Object.values(convs)) if (c.msgs.length > 200) c.msgs = c.msgs.slice(-200);
  store.set("convs", convs);
}
function addMsg(key, title, m) {
  ensureConv(key, title);
  convs[key].msgs.push(m); saveConvs();
  if (currentConv === key && !$("#conv-view").hidden && currentTab === "chat") renderMessages();
  else if (!m.me) unread[key] = (unread[key] || 0) + 1;
  renderConvs();
}
function onMessage(d) {
  if (d.pubkey && d.cli) markHeard(nodes[d.pubkey] || nodes[Object.keys(nodes).find(k => k.startsWith(d.pubkey))]);
  if (d.cli && d.pubkey && consoleFor && d.pubkey.startsWith(consoleFor.slice(0, 12))) { consoleLog(d.text); return; }
  const m = { t: Date.now(), who: d.from || "?", text: d.text, snr: d.snr, hops: d.hops, me: false };
  if (d.channel !== null) addMsg("ch:" + d.channel, d.channel, m);
  else {
    addMsg("dm:" + d.pubkey, d.from, m);
    if (!d.cli) bbsOnPrivate(d);
  }
}
function convIcon(key) { return key === "ch:Public" ? "📢" : key.startsWith("ch:") ? "＃" : "👤"; }
function renderConvs() {
  const ul = $("#conv-list"); ul.innerHTML = "";
  const keys = Object.keys(convs).sort((a, b) => {
    const la = convs[a].msgs.at(-1)?.t || 0, lb = convs[b].msgs.at(-1)?.t || 0;
    if (a === "ch:Public") return -1; if (b === "ch:Public") return 1; return lb - la;
  });
  $("#chat-empty").hidden = keys.length > 0;
  for (const k of keys) {
    const c = convs[k], last = c.msgs.at(-1);
    const inModule = !k.startsWith("ch:") || k.slice(3) in channelIdx;
    ul.append(el("li", { class: inModule ? "" : "dim", onclick: () => openConv(k) },
      el("span", { class: "ico" }, convIcon(k)),
      el("div", { class: "main" }, el("div", { class: "t" }, c.title.replace(/^#/, "")),
        el("div", { class: "s" }, last ? `${last.me ? "moi" : last.who} : ${last.text}` : (inModule ? "aucun message" : "plus dans le module"))),
      unread[k] ? el("span", { class: "badge" }, unread[k]) : null));
  }
}
function openConv(k) {
  currentConv = k; delete unread[k];
  $("#conv-title").textContent = convIcon(k) + " " + convs[k].title;
  $("#conv-list-view").hidden = true; $("#conv-view").hidden = false;
  renderMessages(); renderConvs();
}
$("#btn-back").onclick = () => { $("#conv-view").hidden = true; $("#conv-list-view").hidden = false; currentConv = null; renderConvs(); };
function renderMessages() {
  const box = $("#messages"); box.innerHTML = "";
  for (const m of convs[currentConv].msgs.slice(-150)) {
    const d = new Date(m.t), meta = [hhmm(d)];
    if (m.snr != null) meta.push(`SNR ${m.snr} dB`);
    if (m.hops != null) meta.push(m.hops === 0 ? "direct" : `${m.hops} saut(s)`);
    box.append(el("div", { class: "bubble" + (m.me ? " me" : "") }, el("div", { class: "who" }, m.who), el("div", {}, m.text), el("div", { class: "meta" }, meta.join(" • "))));
  }
  box.scrollTop = box.scrollHeight;
}
$("#send-form").onsubmit = e => {
  e.preventDefault();
  const t = $("#send-text").value.trim();
  if (!t || !currentConv) return;
  if (!client) { status("connecte d'abord le module", false); return; }
  if (currentConv.startsWith("ch:")) {
    const idx = channelIdx[currentConv.slice(3)];
    if (idx === undefined) { status("ce canal n'est plus dans le module", false); return; }
    sendToChannel(idx, currentConv.slice(3), t);
  } else client.sendDirectText(currentConv.slice(3), t);
  addMsg(currentConv, convs[currentConv].title, { t: Date.now(), who: selfInfo.name || "moi", text: t, me: true });
  $("#send-text").value = "";
};
$("#btn-conv-menu").onclick = () => {
  const k = currentConv;
  sheet(convs[k].title, [
    k.startsWith("dm:") && ["☰ Actions sur ce nœud", () => nodeMenu(k.slice(3))],
    ["🧹 Effacer l'affichage", () => { convs[k].msgs = []; saveConvs(); renderMessages(); }],
    k.startsWith("ch:") && ["＃ Gérer les canaux", channelsSheet],
  ]);
};
$("#btn-refresh").onclick = () => { if (!client) return status("connecte d'abord le module", false); client.refresh(); status("actualisation…"); setTimeout(() => status("à jour", true), 2500); };

// ---- canaux du module
let selSlot = null;
$("#btn-channels").onclick = () => showTab("channels");
function channelKind(name, sec) {
  if (toHex(sec) === toHex(PUBLIC_SECRET)) return "Public";
  return name.startsWith("#") ? "à mot-dièse" : "privé";
}
function channelsSheet() {
  const tb = el("table", { class: "slots" });
  for (let i = 0; i < (client ? client.maxChannels : 8); i++) {
    const s = slots[i] || { name: "", secret: new Uint8Array(16) };
    const empty = !s.name && !s.secret.some(x => x);
    tb.append(el("tr", { class: selSlot === i ? "sel" : "", onclick: () => { selSlot = i; channelsSheet(); } },
      el("td", {}, i), el("td", {}, empty ? "(libre)" : s.name), el("td", {}, empty ? "" : channelKind(s.name, s.secret))));
  }
  const btn = (t, fn) => el("button", { onclick: fn }, t);
  sheet("Canaux du module", el("div", {}, tb, el("div", { class: "grid2", style: "margin-top:10px" },
    btn("# Ajouter #mot-dièse", addHashtag), btn("🔒 Créer un privé", createPrivate),
    btn("🔑 Rejoindre un privé", joinPrivate), btn("✏ Renommer", renameSlot),
    btn("📋 Copier nom et clé", copySlot), btn("🗑 Supprimer", deleteSlot))));
}
function store_(name, secret, idx = null) {
  if (idx === null) idx = client.freeSlot();
  if (idx === null) return toast("Pas de place libre (ou canaux pas encore lus) : attends un instant, ou supprime un canal");
  client.setChannel(idx, name, secret);
  ensureConv("ch:" + name, name); saveConvs();
  toast(`« ${name} » ajouté au module`);
}
async function addHashtag() {
  let n = (prompt("Nom du canal (ex. france, vaucluse) :") || "").trim();
  if (!n) return; if (!n.startsWith("#")) n = "#" + n;
  store_(n, await hashtagSecret(n));
}
function createPrivate() {
  const n = (prompt("Nom du nouveau canal privé :") || "").trim();
  if (!n) return;
  const s = crypto.getRandomValues(new Uint8Array(16));
  store_(n, s); copy(`${n}=${toHex(s)}`);
  sheet("Canal privé créé", el("div", {}, el("p", {}, `Clé de « ${n} » (copiée) : donne-la aux membres du canal.`), el("pre", { class: "log" }, toHex(s))));
}
function joinPrivate() {
  const n = (prompt("Nom du canal :") || "").trim(); if (!n) return;
  const k = (prompt("Clé secrète (32 caractères hexadécimaux) :") || "").trim();
  if (!/^[0-9a-fA-F]{32}$/.test(k)) return toast("Clé invalide : il faut 32 caractères 0-9 a-f");
  store_(n, hexToBytes(k));
}
function renameSlot() {
  const s = slots[selSlot]; if (!s || !s.name) return toast("Choisis d'abord un canal dans la liste");
  if (s.name.startsWith("#")) return toast("Un canal #mot-dièse ne se renomme pas");
  const n = (prompt("Nouveau nom :", s.name) || "").trim(); if (n) store_(n, s.secret, selSlot);
}
function copySlot() { const s = slots[selSlot]; if (s && s.name) copy(`${s.name}=${toHex(s.secret)}`); }
function deleteSlot() {
  const s = slots[selSlot]; if (!s || !s.name) return toast("Choisis d'abord un canal dans la liste");
  if (confirm(`Supprimer le canal « ${s.name} » du module ?`)) client.deleteChannel(selSlot);
}

// ====================================================================== onglet Canaux : trouver et ajouter
const finder = new Finder(store, () => scheduleChannels());
let chTimer = null, chScopes = store.get("ch-scopes", {});       // nom du canal -> région (« fr-84 »…)
function scheduleChannels() { clearTimeout(chTimer); chTimer = setTimeout(() => { if (currentTab === "channels") renderChannels(); }, 200); }
const inModule = name => Object.values(slots).some(s => s && s.name === name && s.secret.some(x => x));
async function addChannel(name) {
  if (!client) return status("connecte d'abord le module", false), toast("Connecte d'abord ton module (bouton en haut)");
  if (inModule(name)) return toast("Ce canal est déjà dans ton module");
  store_(name, name === "Public" ? PUBLIC_SECRET : await hashtagSecret(name)); scheduleChannels();
}
function openChannel(name) { ensureConv("ch:" + name, name); showTab("chat"); openConv("ch:" + name); }
async function sendToChannel(idx, name, text) {
  const c = client, region = chScopes[name];
  if (!region) { c.sendChannelText(idx, text); return; }
  const key = await hashtagSecret("#" + region);
  c.setScope(key); c.sendChannelText(idx, text); c.setScope(null);
}
function chRow(name, info, extra = null) {
  const has = inModule(name);
  return el("li", { class: "ch" }, el("span", { class: "ico" }, name === "Public" ? "📢" : "＃"),
    el("div", { class: "main" }, el("div", { class: "t" }, name.replace(/^#/, "")), el("div", { class: "s" }, info), extra),
    has ? el("button", { class: "mini", onclick: () => openChannel(name) }, "Ouvrir") : el("button", { class: "mini add", onclick: () => addChannel(name) }, "＋ Ajouter"));
}
function renderChannels() {
  // --- entendus
  const f = Object.entries(finder.found).sort((a, b) => b[1].t - a[1].t), ul = $("#c-found"); ul.innerHTML = "";
  for (const [n, d] of f) {
    const last = d.text != null ? el("div", { class: "s" }, `${d.who ? d.who + " : " : ""}${d.text}`) : null;
    ul.append(chRow(n, `${d.count} message${d.count > 1 ? "s" : ""} • ${ago(d.t / 1000)}${d.hops != null ? " • " + (d.hops ? `${d.hops} relais` : "direct") : ""}`, last));
  }
  $("#c-state").textContent = client ? "🟢 Écoute en cours : laisse l'appli ouverte, les canaux apparaissent dès qu'un message passe."
    : "Connecte ton module (bouton en haut) pour écouter le réseau.";
  const u = finder.unknown.length;
  $("#c-unknown").textContent = u ? `${u} message${u > 1 ? "s" : ""} sur des canaux non reconnus (canal privé, ou nom que l'appli ne connaît pas).` : "";
  $("#c-try").hidden = !u;
  // --- suggestions ou recherche
  const q = $("#c-search").value.trim(), dep = store.get("dep", "84"), list = $("#c-suggest"); list.innerHTML = "";
  const items = q ? search(q) : [...THEMES.slice(0, 2), ...suggestions(dep), ...THEMES.slice(2)];
  const s = slug(q);
  if (s && !items.some(i => i[0] === s)) items.unshift([s, "Nom libre"]);
  for (const [n, t] of items) list.append(chRow("#" + n, t + (finder.found["#" + n] ? " • entendu ✔" : "")));
  // --- mes canaux
  const mine = $("#c-mine");
  if (document.activeElement && document.activeElement.classList.contains("scope") && mine.contains(document.activeElement)) return;   // liste ouverte : ne pas la refermer
  mine.innerHTML = "";
  const d = depInfo(dep), regions = [["", "Partout (sans région)"], ["fr", "France (fr)"]];
  if (d && d[3]) regions.push(["fr-" + d[3], `Ma région (fr-${d[3]})`]);
  if (d) regions.push(["fr-" + d[0].toLowerCase(), `Mon département (fr-${d[0].toLowerCase()})`]);
  let used = 0;
  for (const sl of Object.values(slots)) {
    if (!sl || !sl.name || !sl.secret.some(x => x)) continue;
    used++;
    const cur = chScopes[sl.name] || "", opts = regions.some(r => r[0] === cur) ? regions : [...regions, [cur, cur]];
    const sel = el("select", { class: "scope", onchange: e => { if (e.target.value) chScopes[sl.name] = e.target.value; else delete chScopes[sl.name]; store.set("ch-scopes", chScopes); e.target.blur(); } },
      opts.map(([v, t]) => el("option", v === cur ? { value: v, selected: "" } : { value: v }, t)));
    mine.append(chRow(sl.name, channelKind(sl.name, sl.secret), el("label", { class: "scope-l" }, "Envoyer vers ", sel)));
  }
  $("#c-count").textContent = client ? `${used} canaux sur ${client.maxChannels} places.` : "Connecte ton module pour voir ses canaux.";
  $("#c-manage").hidden = !client;
}
$("#c-dep").append(...DEPARTEMENTS.map(d => el("option", { value: d[0] }, `${d[0]} ${d[1]}`)));
$("#c-dep").value = store.get("dep", "84");
$("#c-dep").onchange = e => { store.set("dep", e.target.value); renderChannels(); };
$("#c-search").oninput = scheduleChannels;
$("#c-clear").onclick = () => { if (confirm("Effacer la liste des canaux entendus ? Les canaux de ton module ne changent pas.")) finder.clear(); };
$("#c-try").onsubmit = async e => {
  e.preventDefault(); const t = $("#c-try-name").value.trim(); if (!t) return;
  const n = await finder.tryName(t);
  toast(n ? `Trouvé : ${n} message(s) sur #${slug(t)}` : `Rien sur #${slug(t)} pour l'instant. Le nom est gardé pour la suite.`);
  $("#c-try-name").value = "";
};
$("#c-private").onclick = need(() => createPrivate());
$("#c-join").onclick = need(() => joinPrivate());
$("#c-manage").onclick = need(() => channelsSheet());

// ====================================================================== nœuds
let routeKey = null, nodeView = "list", nodeMap = null, nodeLayer = null, nodeTimer = null;
$$("#tab-nodes .seg button").forEach(b => b.onclick = () => {
  nodeView = b.dataset.v;
  $$("#tab-nodes .seg button").forEach(x => x.classList.toggle("on", x === b));
  $("#node-list").hidden = nodeView !== "list"; $("#node-map").hidden = nodeView !== "map";
  if (nodeView === "map") { initNodeMap(); setTimeout(() => { nodeMap.invalidateSize(); drawNodeMap(true); }, 50); }
});
$("#btn-advert").onclick = () => client ? sheet("S'annoncer", [["📣 Aux voisins directs", () => client.advertise(false)], ["📣 Sur tout le réseau", () => client.advertise(true)]]) : status("connecte d'abord le module", false);
function home() {
  if (selfInfo.lat || selfInfo.lon) return [selfInfo.lat, selfInfo.lon];
  try { return K.locatorToLatLon(store.get("locator", "JN24JD")); } catch (e) { return [44.14, 4.79]; }
}
function hopsText(n) { const b = bestPath(n); return !b ? "route inconnue" : b.path.length ? `${b.path.length} relais` : "direct"; }
const CARD = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];
const cardinal = b => CARD[Math.round(b / 45) % 8];
const km = d => d < 10 ? `${d.toFixed(1)} km` : `${Math.round(d)} km`;
function scheduleNodes() { clearTimeout(nodeTimer); nodeTimer = setTimeout(renderNodes, 300); }
const TYPE_ICON = { "Relais": "📶", "Compagnon": "📱", "Salon (room)": "💬", "Capteur": "🌡", "?": "❔" };
const TYPE_COLOR = { "Relais": "#d9631e", "Compagnon": "#1170a8", "Salon (room)": "#6b4fd8", "Capteur": "#1b9a63", "?": "#888" };
function renderNodes() {
  const [hl, ho] = home(), ul = $("#node-list"); ul.innerHTML = "";
  const list = Object.values(nodes).map(n => {
    const has = n.lat != null && (n.lat || n.lon);
    const [d, b] = has ? distBearing(hl, ho, n.lat, n.lon) : [null, null];
    return { ...n, d, b };
  }).sort((a, b) => heardAt(b) - heardAt(a));
  for (const n of list) {
    const recent = isRecent(n);
    const info = [n.node_type, n.d != null ? `${n.d.toFixed(1)} km, cap ${Math.round(n.b)}°` : null,
      hopsText(n), ago(heardAt(n)), n.clock ? "⚠ horloge fausse" : null].filter(Boolean).join(" • ");
    ul.append(el("li", { class: recent ? "" : "dim", onclick: () => nodeMenu(n.pubkey) },
      el("span", { class: "ico" }, TYPE_ICON[n.node_type] || "❔"),
      el("div", { class: "main" }, el("div", { class: "t" }, n.name || n.pubkey.slice(0, 8)), el("div", { class: "s" }, info))));
  }
  if (!list.length) ul.append(el("p", { class: "hint" }, "Aucun nœud pour l'instant : connecte le module."));
  if (nodeMap && nodeView === "map") drawNodeMap();
}
function initNodeMap() {
  if (nodeMap) return;
  nodeMap = L.map("node-map", { zoomControl: true }).setView(home(), 8);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© contributeurs OpenStreetMap" }).addTo(nodeMap);
  nodeLayer = L.layerGroup().addTo(nodeMap);
}
function drawNodeMap(fit = false) {
  if (!nodeMap) return;
  nodeLayer.clearLayers();
  const h = home(), pts = [h];
  L.circleMarker(h, { radius: 7, color: "#e53935", weight: 3, fillOpacity: .9 }).bindTooltip("Moi", { permanent: false }).addTo(nodeLayer);
  for (const km of [10, 25, 50, 100, 200]) L.circle(h, { radius: km * 1000, color: "#888", weight: 1, dashArray: "4 4", fill: false }).addTo(nodeLayer);
  for (const n of Object.values(nodes)) {
    if (n.lat == null || !(n.lat || n.lon)) continue;
    const recent = isRecent(n);
    const m = L.circleMarker([n.lat, n.lon], { radius: n.node_type === "Relais" ? 7 : 6, color: "#fff", weight: 1.5,
      fillColor: TYPE_COLOR[n.node_type] || "#888", fillOpacity: recent ? 1 : .45 }).addTo(nodeLayer);
    m.bindTooltip(n.name || n.pubkey.slice(0, 8), { direction: "right", className: "lbl" });
    m.on("click", () => nodeMenu(n.pubkey));
    pts.push([n.lat, n.lon]);
  }
  if (routeKey && nodes[routeKey]) {
    const rp = drawRoute(nodeLayer, nodes[routeKey]);
    if (fit && rp.length > 1) { nodeMap.fitBounds(rp, { padding: [40, 40], maxZoom: 14 }); return; }
  }
  if (fit && pts.length > 1) nodeMap.fitBounds(pts, { padding: [30, 30], maxZoom: 12 });
}

let consoleFor = null;
function need(fn) { return () => client ? fn(client) : status("connecte d'abord le module", false); }
// Trace la route sur une carte : trait plein entre deux positions connues, pointillé s'il manque un relais entre les deux.
function drawRoute(layer, n) {
  const r = buildRoute(n, nodes, home(), distBearing), pts = [];
  let prev = null, gap = !r.known;
  for (const s of r.steps) {
    if (!s.pos) { gap = true; continue; }
    if (prev) L.polyline([prev, s.pos], { color: r.known ? "#d9631e" : "#777", weight: 4, opacity: .9, dashArray: gap ? "4 8" : null }).addTo(layer);
    pts.push(s.pos); prev = s.pos; gap = !r.known;
  }
  return pts;
}
function routeCard(n) {
  const h = home(), r = buildRoute(n, nodes, h, distBearing), box = el("div", { class: "route" });
  const has = n.lat != null && (n.lat || n.lon);
  if (has) {
    const [d, b] = distBearing(h[0], h[1], n.lat, n.lon);
    box.append(el("div", { class: "big" }, km(d), el("small", {}, ` à vol d'oiseau • cap ${Math.round(b)}° (${cardinal(b)})`)));
  } else box.append(el("div", { class: "hint" }, "Distance inconnue : ce nœud n'indique pas sa position."));
  box.append(el("div", { class: "rt" }, !r.known ? "Route : inconnue pour l'instant" : r.relays ? `Route : ${r.relays} relais` : "Route : directe, sans relais"));
  if (r.known) {
    const ul = el("ol", { class: "steps" });
    r.steps.forEach((s, i) => {
      if (i) ul.append(el("li", { class: "leg" }, s.leg != null ? `↓ ${km(s.leg)}` : "↓ distance inconnue"));
      ul.append(el("li", {}, i === 0 ? "🏠 Moi" : `${TYPE_ICON[s.type] || "❔"} ${s.name}`,
        s.guess ? el("small", {}, ` (probable : ${s.count} relais ont le même code ${s.hash})`) : null));
    });
    box.append(ul);
    if (r.relays && r.total != null) box.append(el("div", { class: "hint" }, `Longueur de la route : ${r.complete ? "" : "au moins "}${km(r.total)}`));
    if (r.found) box.append(el("div", { class: "hint" }, `Route trouvée ${ago(r.found)}.`));
    if (r.back && r.back.join() !== [...r.path].reverse().join()) box.append(el("div", { class: "hint" },
      "Retour par : " + (r.back.length ? r.back.map(x => pathName(x)).join(" → ") : "liaison directe")));
  }
  if (r.steps.filter(s => s.pos).length > 1) {
    const m = el("div", { class: "minimap" }); box.append(m);
    setTimeout(() => {
      if (!m.isConnected) return;
      const map = L.map(m, { zoomControl: false, scrollWheelZoom: false });
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map);
      map.fitBounds(r.steps.filter(s => s.pos).map(s => s.pos), { padding: [28, 28], maxZoom: 14 });
      drawRoute(map, n);
      r.steps.forEach((s, i) => s.pos && L.circleMarker(s.pos, { radius: 7, color: "#fff", weight: 2, fillOpacity: 1, fillColor: i ? TYPE_COLOR[s.type] || "#888" : "#e53935" })
        .bindTooltip(i ? s.name : "Moi", { permanent: true, direction: "top", className: "lbl", offset: [0, -6] }).addTo(map));
      sheetCleanup = () => map.remove();
    }, 60);
  }
  return box;
}
function pathName(hash) { const c = Object.values(nodes).filter(x => x.node_type === "Relais" && x.pubkey.startsWith(hash)); return c.length === 1 ? c[0].name : `relais ${hash}`; }
let searchT = null;
function searchRoute(key) {
  need(c => {
    c.pathDiscovery(key); toast("Recherche de la route… (jusqu'à 30 secondes)");
    clearTimeout(searchT);
    searchT = setTimeout(() => toast("Pas de réponse. Pour un répéteur, connecte-toi d'abord dessus (🔐), puis recommence."), 30000);
  })();
}
function onRouteFound(d) {
  const key = Object.keys(nodes).find(k => d.prefix && k.startsWith(d.prefix));
  if (!key || d.out === null) return false;
  clearTimeout(searchT);
  nodes[key].disc = { out: d.out, in: d.in, t: Math.floor(Date.now() / 1000) };
  store.set("nodes", nodes); renderNodes();
  if (openNode === key) nodeMenu(key); else toast(`Route trouvée vers « ${nodes[key].name} »`);
  return true;
}
/** Dernière fois que le nœud a été entendu (secondes). */
function heardAt(n) { return n.heard || n.last_advert || 0; }
/** Un relais ne s'annonce à tout le réseau que toutes les 47 h par défaut : on ne le grise qu'après 3 jours de silence. */
function isRecent(n) { return Date.now() / 1000 - heardAt(n) < 3 * 86400; }
function markHeard(n) {
  const t = Date.now() / 1000; if (!n || t - (n.heard || 0) < 30) return;
  n.heard = t; store.set("nodes", nodes); scheduleNodes();
}
/** Un relais qui vient de répéter un message est vivant, même sans annonce. On ne le note que si son code désigne un seul relais connu. */
function onRelays(codes) {
  codes.forEach((c, i) => {
    if (c.length < 4 && i < codes.length - 1) return;            // code d'un octet : trop ambigu pour un relais lointain
    const m = Object.values(nodes).filter(n => n.node_type === "Relais" && n.pubkey.startsWith(c));
    if (m.length === 1) markHeard(m[0]);
  });
}
/** Annonce entendue à la radio. Le module l'ignore si l'horloge du nœud a reculé : on note quand même l'heure et la position manquante. */
function onAdvert(a) {
  const n = a && nodes[a.pubkey]; if (!n) return;
  const t = Date.now() / 1000;
  n.heard = t; n.clock = Math.abs(a.time - t) > 86400 ? a.time : 0;
  if (a.lat != null && (n.lat == null || n.raw_pos)) { n.lat = a.lat; n.lon = a.lon; n.raw_pos = true; }
  store.set("nodes", nodes); scheduleNodes();
}
function nodeMenu(key) {
  const n = nodes[key] || { pubkey: key, name: key.slice(0, 8), node_type: "?" };
  const adm = ["Relais", "Salon (room)", "Capteur"].includes(n.node_type), has = n.lat != null && (n.lat || n.lon), bp = bestPath(n);
  const act = list => el("div", { class: "actions" }, list.filter(Boolean).map(([t, fn, stay]) => el("button", { onclick: () => { if (!stay) closeSheet(); fn(); } }, t)));
  sheet(`${TYPE_ICON[n.node_type] || ""} ${n.name || key.slice(0, 8)}`, el("div", {}, n.clock ? el("p", { class: "hint" }, `⚠ L'horloge de ce nœud est fausse (il se croit le ${new Date(n.clock * 1000).toLocaleDateString("fr-FR")}).` + (adm ? " Si c'est le tien : connexion, puis « clock sync » dans la console d'administration." : "")) : null, routeCard(n), act([
    [bp ? "🧭 Rechercher la route à nouveau" : "🧭 Chercher la route", () => searchRoute(key), true],
    has && ["🗺 Voir la route en grand", () => { routeKey = key; showTab("nodes"); $('#tab-nodes .seg button[data-v="map"]').click(); }],
    has && ["🚗 Y aller en voiture (Google Maps)", () => window.open(`https://www.google.com/maps/dir/?api=1&destination=${n.lat},${n.lon}`)],
    ["💬 Écrire en privé", () => { ensureConv("dm:" + key, n.name || key.slice(0, 8)); showTab("chat"); openConv("dm:" + key); }],
    adm && ["🔐 Se connecter (mot de passe)", need(c => { const p = prompt("Mot de passe (vide = invité) :"); if (p !== null) c.login(key, p); })],
    adm && ["🚪 Se déconnecter", need(c => c.logout(key))],
    adm && ["🛠 Console d'administration", () => openConsole(key, n.name)],
    adm && ["📊 Demander l'état", need(c => c.statusRequest(key))],
    ["🌡 Demander la télémétrie", need(c => c.telemetryRequest(key))],
    bp && bp.path.length && [`📍 Tester la route (signal de chaque relais)`, need(c => c.trace(bp.path))],
    ["↺ Oublier la route", need(c => { c.resetPath(key); delete n.disc; n.out_path = null; n.path_len = -1; store.set("nodes", nodes); renderNodes(); })],
    ["📣 Partager ce contact (voisins)", need(c => c.shareContact(key))],
    ["🪪 Copier sa carte de contact", need(c => c.exportContact(key))],
    ["🗑 Supprimer du module", need(c => { if (confirm(`Supprimer « ${n.name} » des contacts du module ?`)) { c.removeContact(key); delete nodes[key]; store.set("nodes", nodes); renderNodes(); } })],
  ])));
  openNode = key;
}
function openConsole(key, name) {
  consoleFor = key;
  const log = el("pre", { class: "log", id: "console-log" });
  const inp = el("input", { placeholder: "ver, clock, get radio, neighbors…" });
  const form = el("form", { class: "send", onsubmit: e => { e.preventDefault(); const t = inp.value.trim(); if (!t || !client) return; consoleLog("> " + t); client.remoteCommand(key, t); inp.value = ""; } }, inp, el("button", {}, "Envoyer"));
  sheet(`Console de « ${name} »`, el("div", {}, el("p", { class: "hint" }, "Connecte-toi d'abord avec le mot de passe administrateur."), form, log));
}
function consoleLog(t) { const l = $("#console-log"); if (l) { l.textContent += t + "\n"; l.scrollTop = l.scrollHeight; } }
function describeRemote(kind, d) {
  const who = p => { const n = Object.values(nodes).find(x => x.pubkey.startsWith(p || "-")); return n ? n.name : (p || "?"); };
  if (kind === "login") return d.ok ? `connecté à « ${who(d.prefix)} »${d.admin ? " (administrateur)" : " (invité)"}` : `connexion refusée par « ${who(d.prefix)} » (mot de passe ?)`;
  if (kind === "status") return `état de « ${who(d.prefix)} » :\nbatterie ${(d.battery_mv / 1000).toFixed(2)} V • en marche depuis ${fmtDur(d.uptime)}\nbruit de fond ${d.noise_floor} dBm • dernier signal ${d.last_rssi} dBm / SNR ${d.last_snr} dB\ntrames reçues ${d.recv} • envoyées ${d.sent}\ntemps d'émission ${fmtDur(d.airtime)}`;
  if (kind === "telemetry") {
    const own = (selfInfo.pubkey || "").startsWith(d.prefix);
    return `télémétrie de ${own ? "ton module" : "« " + who(d.prefix) + " »"} :\n` + (d.values.map(([ch, n, v]) => `${n} (canal ${ch}) : ${v}`).join("\n") || "(rien)");
  }
  if (kind === "path") { const p = x => x === null ? "inconnu" : x.length ? x.join(" → ") : "direct"; return `chemin vers « ${who(d.prefix)} » :\naller ${p(d.out)}\nretour ${p(d.in)}`; }
  if (kind === "trace") return "trace du chemin :\n" + [...d.hops, "toi"].map((h, i) => `${h} (SNR ${d.snrs[i] ?? "?"} dB)`).join(" → ");
  return "";
}

// ====================================================================== module
const BW = [7.8, 10.4, 15.6, 20.8, 31.25, 41.7, 62.5, 125, 250, 500];
$("#m-preset").append(el("option", { value: "" }, "— personnalisé —"), ...RADIO_PRESETS.map((p, i) => el("option", { value: i }, `${p[0]} : ${p[1]} MHz, ${p[2]} kHz, SF${p[3]}, CR${p[4]}`)));
$("#m-bw").append(...BW.map(b => el("option", { value: b }, b + " kHz")));
for (const id of ["#m-tb", "#m-tl", "#m-te"]) $(id).append(...Object.entries(TELEMETRY_MODES).map(([v, t]) => el("option", { value: v }, t)));
$("#m-preset").onchange = () => { const p = RADIO_PRESETS[$("#m-preset").value]; if (p) { $("#m-freq").value = p[1]; $("#m-bw").value = p[2]; $("#m-sf").value = p[3]; $("#m-cr").value = p[4]; } };
function fillModule() {
  const s = selfInfo;
  $("#m-name").value = s.name || ""; $("#m-lat").value = (s.lat || 0).toFixed(5); $("#m-lon").value = (s.lon || 0).toFixed(5);
  $("#m-share").checked = !!s.loc_policy; $("#m-freq").value = s.freq_mhz;
  $("#m-bw").value = BW.reduce((a, b) => Math.abs(b - s.bw_khz) < Math.abs(a - s.bw_khz) ? b : a);
  $("#m-sf").value = s.sf; $("#m-cr").value = s.cr; $("#m-txp").value = s.tx_power; $("#m-txp").max = s.max_tx_power || 30;
  $("#m-manual").checked = s.manual_add; $("#m-multi").value = s.multi_acks;
  $("#m-tb").value = s.tele_base; $("#m-tl").value = s.tele_loc; $("#m-te").value = s.tele_env;
  const i = RADIO_PRESETS.findIndex(p => Math.abs(p[1] - s.freq_mhz) < .001 && Math.abs(p[2] - s.bw_khz) < .1 && p[3] === s.sf && p[4] === s.cr);
  $("#m-preset").value = i >= 0 ? i : "";
  stateSet("radio", `${s.freq_mhz} MHz • ${s.bw_khz} kHz • SF${s.sf} • CR ${s.cr} • ${s.tx_power} dBm`);
}
function fillDevice() {
  if (device.model) { stateSet("model", `${device.model} — ${device.version || ""}`); stateSet("cap", `${device.max_contacts} contacts, ${device.max_channels} canaux`); }
  if (device.ble_pin) $("#m-pin").value = String(device.ble_pin).padStart(6, "0");
}
const STATE_ROWS = [["batt", "Batterie"], ["mem", "Mémoire"], ["up", "En marche depuis"], ["radio", "Radio"], ["noise", "Bruit de fond"], ["last", "Dernier signal"], ["air", "Temps d'antenne"], ["pk", "Trames"], ["model", "Module"], ["cap", "Capacité"]];
$("#m-state").append(...STATE_ROWS.flatMap(([k, t]) => [el("dt", {}, t), el("dd", { id: "st-" + k }, "—")]));
function stateSet(k, v) { const e = $("#st-" + k); if (e) e.textContent = v; }
function mlog(t) { const l = $("#m-log"); l.textContent = `${hhmm(new Date())}  ${t}\n` + l.textContent.slice(0, 8000); }
$("#m-apply-id").onclick = need(c => {
  const n = $("#m-name").value.trim(); if (n && n !== selfInfo.name) c.setName(n);
  c.setPosition(+$("#m-lat").value, +$("#m-lon").value);
  if (!!selfInfo.loc_policy !== $("#m-share").checked) applyOther(c);
});
$("#m-gps").onclick = () => navigator.geolocation.getCurrentPosition(p => { $("#m-lat").value = p.coords.latitude.toFixed(5); $("#m-lon").value = p.coords.longitude.toFixed(5); toast("Position du téléphone prise : clique Appliquer"); },
  e => toast("Position indisponible : " + e.message), { enableHighAccuracy: true, timeout: 15000 });
$("#m-apply-radio").onclick = need(c => {
  const f = +$("#m-freq").value, bw = +$("#m-bw").value, sf = +$("#m-sf").value, cr = +$("#m-cr").value;
  if (confirm(`Régler le module sur ${f} MHz, ${bw} kHz, SF${sf}, CR 4/${cr} ?\n\nIl n'entendra plus que les nœuds réglés exactement pareil.`)) c.setRadio(f, bw, sf, cr);
});
$("#m-apply-txp").onclick = need(c => c.setTxPower(+$("#m-txp").value));
function applyOther(c) { c.setOther($("#m-manual").checked, +$("#m-tb").value, +$("#m-tl").value, +$("#m-te").value, $("#m-share").checked ? 1 : 0, +$("#m-multi").value); }
$("#m-apply-other").onclick = need(applyOther);
$("#m-apply-pin").onclick = need(c => {
  const p = $("#m-pin").value.trim();
  if (!/^[1-9]\d{5}$/.test(p)) return toast("Le PIN doit faire 6 chiffres sans commencer par 0");
  if (confirm(`Changer le code PIN en ${p} ? Il faudra refaire l'appairage Bluetooth avec ce nouveau code.`)) c.setPin(+p);
});
$("#m-sync-time").onclick = need(c => c.syncTime());
$("#m-refresh").onclick = need(c => { c.getBattery(); c.getStats(); c.getTime(); });
$$("[data-act]").forEach(b => b.onclick = need(c => {
  const a = b.dataset.act;
  if (a === "advert0") c.advertise(false);
  if (a === "advert1") c.advertise(true);
  if (a === "export") c.exportSelf();
  if (a === "tele") c.telemetrySelf();
  if (a === "import") { const u = prompt("Colle la carte de contact (meshcore://…) :"); if (u) { try { c.importContact(u); } catch (e) { toast("Carte illisible"); } } }
  if (a === "reboot" && confirm("Redémarrer le module ? La liaison sera coupée.")) c.reboot();
  if (a === "reset" && confirm("Effacer TOUT le module (contacts, canaux, réglages, identité) ? C'est définitif.") && (prompt("Tape EFFACER pour confirmer :") || "").toUpperCase() === "EFFACER") c.factoryReset();
}));
$("#cli-form").onsubmit = e => { e.preventDefault(); const t = $("#cli-text").value.trim(); if (!t || !client) return; mlog("toi > " + t); client.cli(t); $("#cli-text").value = ""; };

// ====================================================================== BBS
const bcfg = store.get("bbs-cfg", { on: false, name: "BBS FR84jp", welcome: "", days: 30, wake: false });
const bbs = new BBS("rs:bbs", bcfg.name, bcfg.welcome, bcfg.days);
const bbsOut = []; let bbsTimer = null, wakeLock = null;
$("#b-on").checked = bcfg.on; $("#b-name").value = bcfg.name; $("#b-welcome").value = bcfg.welcome; $("#b-days").value = bcfg.days; $("#b-wake").checked = bcfg.wake;
function blog(t) { const l = $("#b-log"); l.textContent = `${hhmm(new Date())}  ${t}\n` + l.textContent.slice(0, 6000); }
function bbsSaveCfg() { store.set("bbs-cfg", bcfg); }
$("#b-on").onchange = () => { bcfg.on = $("#b-on").checked; bbsSaveCfg(); blog(bcfg.on ? "BBS activé" : "BBS arrêté"); if (!bcfg.on) bbsOut.length = 0; wake(); };
$("#b-wake").onchange = () => { bcfg.wake = $("#b-wake").checked; bbsSaveCfg(); wake(); };
async function wake() {
  try {
    if (bcfg.on && bcfg.wake && "wakeLock" in navigator) { if (!wakeLock) { wakeLock = await navigator.wakeLock.request("screen"); wakeLock.addEventListener("release", () => (wakeLock = null)); } }
    else if (wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (e) { blog("écran : " + e.message); }
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) wake(); });
$("#b-save").onclick = () => {
  bcfg.name = $("#b-name").value.trim() || "BBS"; bcfg.welcome = $("#b-welcome").value.trim(); bcfg.days = +$("#b-days").value || 30;
  bbs.name = bcfg.name; bbs.welcome = bcfg.welcome; bbs.keepDays = bcfg.days; bbsSaveCfg(); toast("Réglages du BBS enregistrés");
};
$("#b-announce").onclick = need(c => {
  const idx = channelIdx["Public"]; if (idx === undefined) return toast("Canal Public introuvable dans le module");
  const t = `${bbs.name} ouvert : envoie « ? » en message privé à ${selfInfo.name || "mon nœud"} (bulletins, courrier).`;
  if (confirm("Envoyer sur le canal Public ?\n\n" + t)) { c.sendChannelText(idx, t); addMsg("ch:Public", "Public", { t: Date.now(), who: selfInfo.name || "moi", text: t, me: true }); }
});
$("#b-post").onclick = () => { const t = (prompt("Texte du bulletin :") || "").trim(); if (t) { blog(`bulletin #${bbs.postSysop(t.slice(0, 600), selfInfo.name || "sysop")} publié`); bbsFill(); } };
function bbsFill() {
  const d = bbs.data, ul = $("#b-list"); ul.innerHTML = "";
  for (const b of [...d.bulletins].sort((a, x) => x.id - a.id))
    ul.append(el("li", { onclick: () => { if (confirm(`Supprimer le bulletin #${b.id} ?\n\n${b.text}`)) { bbs.deleteBulletin(b.id); bbsFill(); } } },
      el("div", { class: "main" }, el("div", { class: "t" }, `#${b.id} ${b.from}`), el("div", { class: "s" }, `${ddmm(new Date(b.time * 1000))} • ${b.text}`))));
  if (!d.bulletins.length) ul.append(el("p", { class: "hint" }, "Aucun bulletin."));
  const uu = $("#b-users"); uu.innerHTML = "";
  for (const u of Object.values(d.users).sort((a, b) => b.last - a.last))
    uu.append(el("li", {}, el("div", { class: "main" }, el("div", { class: "t" }, u.name), el("div", { class: "s" }, `dernier passage ${ddmm(new Date(u.last * 1000))} ${hhmm(new Date(u.last * 1000))} • ${u.count} commande(s)`))));
  $("#b-counts").textContent = `${d.bulletins.length} bulletins • ${d.mail.length} courriers (${d.mail.filter(m => !m.read).length} non lus) • ${Object.keys(d.users).length} utilisateurs`;
}
function bbsOnPrivate(d) {
  if (!bcfg.on || !client) return;
  if (!d.pubkey || d.pubkey.length < 64) { blog(`message de ${d.from} ignoré : pas dans les contacts du module`); return; }
  const r = bbs.handle(d.pubkey, d.from || d.pubkey.slice(0, 8), d.text);
  blog(`${d.from} : « ${d.text.slice(0, 40)} » → ${r.length} réponse(s)`);
  for (const x of r) bbsOut.push([d.pubkey, d.from, x]);
  if (!bbsTimer) bbsNext();
  if (currentTab === "bbs") bbsFill();
}
function bbsNext() {
  bbsTimer = null;
  if (!bbsOut.length || !client) return;
  const [key, name, text] = bbsOut.shift();
  client.sendDirectText(key, text);
  addMsg("dm:" + key, name, { t: Date.now(), who: selfInfo.name || "BBS", text, me: true });
  if (bbsOut.length) bbsTimer = setTimeout(bbsNext, 2500);
}

// ====================================================================== satellites
let tle = {}, satSel = store.get("sat-sel", 25544), satTimer = null, satMap = null, satLayer = null;
$("#s-loc").value = store.get("locator", "JN24JD");
function observer() { const o = store.get("obs", null); if (o) return o; const [lat, lon] = K.locatorToLatLon(store.get("locator", "JN24JD")); return { lat, lon }; }
$("#s-loc").onchange = () => {
  try { K.locatorToLatLon($("#s-loc").value); store.set("locator", $("#s-loc").value.toUpperCase()); store.set("obs", null); satShow(true); }
  catch (e) { toast("Locator invalide"); }
};
$("#s-gps").onclick = () => navigator.geolocation.getCurrentPosition(p => {
  const o = { lat: p.coords.latitude, lon: p.coords.longitude, alt: p.coords.altitude || 0 };
  store.set("obs", o); const loc = K.latLonToLocator(o.lat, o.lon); $("#s-loc").value = loc; store.set("locator", loc); satShow(true); toast("Position GPS : " + loc);
}, e => toast("GPS indisponible : " + e.message), { enableHighAccuracy: true, timeout: 15000 });
$("#s-tle").onclick = () => satShow(true, true);
let passCache = { t: 0, list: [] };
async function satShow(recompute = false, forceTle = false) {
  if (!Object.keys(tle).length || forceTle) {
    $("#s-info").textContent = "chargement des orbites…";
    const r = await K.loadTle(forceTle); tle = r.tle;
    $("#s-info").textContent = (r.error ? r.error + " • " : "") + `orbites : ${Object.keys(tle).length} satellites` + (r.age ? ` (il y a ${Math.round(r.age / 3600e3)} h)` : " (à jour)");
    recompute = true;
  }
  if (recompute || Date.now() - passCache.t > 10 * 60e3) computePasses();
  initSatMap();
  clearInterval(satTimer); satTimer = setInterval(() => { if (currentTab === "sat") satLive(); else clearInterval(satTimer); }, 1000);
  satLive();
}
function computePasses() {
  const obs = observer(), list = [];
  for (const s of K.DEFAULT_SATELLITES) {
    const t = tle[s.norad]; if (!t) continue;
    for (const p of K.passes(K.satrec(t), obs, new Date(), 24, 5)) list.push({ ...p, sat: s });
  }
  list.sort((a, b) => a.aos - b.aos);
  passCache = { t: Date.now(), list };
  const ul = $("#s-passes"); ul.innerHTML = "";
  for (const p of list.slice(0, 40)) {
    const now = Date.now(), live = p.aos <= now && p.los >= now;
    ul.append(el("li", { class: p.sat.norad === satSel ? "" : "", onclick: () => { satSel = p.sat.norad; store.set("sat-sel", satSel); satLive(true); window.scrollTo(0, 0); $("#tab-sat").scrollTop = 0; } },
      el("span", { class: "ico" }, live ? "🟢" : p.maxEl >= 40 ? "⭐" : "🛰"),
      el("div", { class: "main" }, el("div", { class: "t" }, `${p.sat.name} — ${Math.round(p.maxEl)}°`),
        el("div", { class: "s" }, `${ddmm(p.aos)} ${hhmm(p.aos)} → ${hhmm(p.los)} (${Math.round((p.los - p.aos) / 60e3)} min) • lever ${Math.round(p.azAos)}°, coucher ${Math.round(p.azLos)}°`))));
  }
  if (!list.length) ul.append(el("p", { class: "hint" }, "Aucun passage calculé (orbites manquantes ?)."));
}
function initSatMap() {
  if (satMap) return;
  satMap = L.map("s-map", { worldCopyJump: true, zoomControl: false }).setView([30, 5], 1);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 8, attribution: "© contributeurs OpenStreetMap" }).addTo(satMap);
  satLayer = L.layerGroup().addTo(satMap);
}
let lastTrack = 0;
function satLive(force = false) {
  const s = K.DEFAULT_SATELLITES.find(x => x.norad === satSel) || K.DEFAULT_SATELLITES[0], t = tle[s.norad];
  $("#s-live-title").textContent = s.name;
  if (!t) { $("#s-live").innerHTML = "<dt>Orbite</dt><dd>indisponible</dd>"; return; }
  const rec = K.satrec(t), obs = observer(), now = new Date(), l = K.look(rec, now, obs);
  if (!l) return;
  const next = passCache.list.find(p => p.sat.norad === s.norad && p.los > now);
  const rows = [["Azimut", `${l.az.toFixed(1)}°`], ["Élévation", `${l.el.toFixed(1)}°` + (l.el > 0 ? " — visible" : "")],
    ["Distance", `${Math.round(l.range)} km`], ["Altitude", `${Math.round(l.alt)} km`]];
  if (next) rows.push(next.aos <= now ? ["Fin du passage", hhmm(next.los)] : ["Prochain passage", `${hhmm(next.aos)} (max ${Math.round(next.maxEl)}°)`]);
  for (const [lab, f, mode] of s.freqs) { const dp = K.doppler(f, l.rangeRate); rows.push([`${lab} (${mode})`, `${(f + dp / 1e6).toFixed(4)} MHz (${dp >= 0 ? "+" : ""}${(dp / 1000).toFixed(1)} kHz)`]); }
  $("#s-live").innerHTML = ""; $("#s-live").append(...rows.flatMap(([a, b]) => [el("dt", {}, a), el("dd", {}, b)]));
  drawPolar(rec, next, l);
  if (satMap && (force || Date.now() - lastTrack > 15000)) {
    lastTrack = Date.now(); satLayer.clearLayers();
    const tr = K.track(rec, now, 100, 1), seg = [[]];
    tr.forEach((p, i) => { if (i && Math.abs(p[1] - tr[i - 1][1]) > 180) seg.push([]); seg.at(-1).push(p); });
    for (const sg of seg) L.polyline(sg, { color: "#d9631e", weight: 2 }).addTo(satLayer);
    L.circle([l.lat, l.lon], { radius: K.footprintKm(l.alt) * 1000, color: "#1170a8", weight: 1, fillOpacity: .08 }).addTo(satLayer);
    L.circleMarker([l.lat, l.lon], { radius: 6, color: "#fff", weight: 2, fillColor: "#d9631e", fillOpacity: 1 }).bindTooltip(s.name).addTo(satLayer);
    L.circleMarker([obs.lat, obs.lon], { radius: 5, color: "#e53935", weight: 2, fillOpacity: 1 }).addTo(satLayer);
  } else if (satMap && satLayer.getLayers().length) {
    const ls = satLayer.getLayers(); ls[ls.length - 2].setLatLng([l.lat, l.lon]); ls[ls.length - 3].setLatLng([l.lat, l.lon]);
  }
}
let polarArgs = [];
function drawPolar(rec, pass, l) {
  if (rec) polarArgs = [rec, pass, l]; else [rec, pass, l] = polarArgs;
  const c = $("#s-polar"); if (!c || !rec) return;
  const g = c.getContext("2d"), W = c.width, R = W / 2 - 18, cx = W / 2, cy = W / 2, css = getComputedStyle(document.documentElement);
  const fg = css.getPropertyValue("--muted"), acc = css.getPropertyValue("--accent");
  g.clearRect(0, 0, W, W); g.strokeStyle = fg; g.fillStyle = fg; g.lineWidth = 1; g.font = "13px system-ui";
  for (const e of [0, 30, 60]) { g.beginPath(); g.arc(cx, cy, R * (90 - e) / 90, 0, 7); g.stroke(); }
  g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.stroke();
  [["N", 0, -1], ["E", 1, 0], ["S", 0, 1], ["O", -1, 0]].forEach(([t, x, y]) => g.fillText(t, cx + x * (R + 9) - 4, cy + y * (R + 9) + 5));
  const P = (az, el) => { const r = R * (90 - Math.max(0, el)) / 90, a = az * Math.PI / 180; return [cx + r * Math.sin(a), cy - r * Math.cos(a)]; };
  if (pass) {
    g.strokeStyle = acc; g.lineWidth = 2.5; g.beginPath();
    const obs = observer();
    for (let t = +pass.aos; t <= +pass.los; t += 20e3) { const x = K.look(rec, new Date(t), obs); const [px, py] = P(x.az, x.el); t === +pass.aos ? g.moveTo(px, py) : g.lineTo(px, py); }
    g.stroke();
  }
  if (l && l.el > 0) { const [px, py] = P(l.az, l.el); g.fillStyle = "#e53935"; g.beginPath(); g.arc(px, py, 6, 0, 7); g.fill(); }
}

// ====================================================================== propagation
let solar = null;
$("#p-refresh").onclick = () => propShow(true);
async function propShow(force = false) {
  if (!solar || force) { $("#p-solar").innerHTML = "<dt>…</dt><dd>chargement</dd>"; solar = await K.loadSolar(); }
  const o = observer(), [rise, set] = K.sunTimes(o.lat, o.lon);
  const nowKp = [...solar.kp].reverse().find(k => k.t <= new Date() && !k.fc) || solar.kp.at(-1);
  const kp = nowKp ? nowKp.kp : 2, sfi = solar.sfi || 120;
  const geo = kp >= 7 ? "orage sévère" : kp >= 5 ? "orage" : kp >= 4 ? "actif" : kp >= 3 ? "agité" : "calme";
  const rows = [["Flux solaire (SFI)", solar.sfi ? `${Math.round(solar.sfi)}` : "inconnu (120 supposé)"], ["Indice Kp", nowKp ? `${kp.toFixed(1)} — ${geo}` : "inconnu"],
    ["Lever / coucher", `${rise ? hhmm(rise) : "—"} / ${set ? hhmm(set) : "—"}`], ["Hauteur du soleil", `${K.sunElevation(o.lat, o.lon, new Date()).toFixed(0)}°`]];
  const maxFc = Math.max(...solar.kp.filter(k => k.fc && k.t > new Date()).map(k => k.kp), -1);
  if (maxFc >= 0) rows.push(["Kp prévu (3 jours)", `jusqu'à ${maxFc.toFixed(1)}`]);
  if (solar.errors.length) rows.push(["Remarque", solar.errors.join(" • ")]);
  $("#p-solar").innerHTML = ""; $("#p-solar").append(...rows.flatMap(([a, b]) => [el("dt", {}, a), el("dd", {}, b)]));
  const f = K.forecast24h(o.lat, o.lon, sfi, kp);
  propData = { f, sfi };
  const names = ["fermée", "mauvaise", "moyenne", "bonne"];
  $("#p-now").innerHTML = "";
  for (const [b] of K.HF_BANDS) { const s = f.grid[b][0]; $("#p-now").append(el("div", { class: "s" + s }, b, el("small", {}, names[s]))); }
  $("#p-now").append(el("div", { class: "s0" }, "MUF", el("small", {}, `${f.mufs[0].toFixed(1)} MHz`)));
  drawGrid();
}
let propData = null;
function drawGrid() {
  const c = $("#p-grid"); if (!c || !propData) return;
  const { f } = propData, n = f.times.length, bands = K.HF_BANDS.map(b => b[0]), lw = 46, cw = 14, rh = 24;
  c.width = lw + n * cw + 4; c.height = bands.length * rh + 26;
  const g = c.getContext("2d"), css = getComputedStyle(document.documentElement), col = i => css.getPropertyValue("--s" + i);
  g.clearRect(0, 0, c.width, c.height); g.font = "12px system-ui"; g.fillStyle = css.getPropertyValue("--text");
  bands.forEach((b, r) => {
    g.fillStyle = css.getPropertyValue("--text"); g.fillText(b, 2, r * rh + 16);
    f.grid[b].forEach((s, i) => { g.fillStyle = col(s); g.fillRect(lw + i * cw, r * rh + 2, cw - 1, rh - 3); });
  });
  g.fillStyle = css.getPropertyValue("--muted");
  f.times.forEach((t, i) => { if (t.getMinutes() === 0 && t.getHours() % 3 === 0) g.fillText(pad(t.getHours()) + "h", lw + i * cw, bands.length * rh + 18); });
}

// ====================================================================== démarrage
renderConvs(); renderNodes();
// ---- mises à jour : la nouvelle version se télécharge seule, puis l'appli propose de la charger
$("#brand-version").textContent = APP_VERSION;
$("#app-version").textContent = `PocketScope ${APP_VERSION} — © FR84jp`;
let swReg = null;
if ("serviceWorker" in navigator) {
  let controlled = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register("sw.js").then(r => { swReg = r; }).catch(() => {});
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (controlled) $("#update-bar").hidden = false; controlled = true; });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && swReg) swReg.update().catch(() => {}); });
}
$("#btn-reload").onclick = () => { if (link) link.disconnect(); location.reload(); };
$("#btn-update").onclick = async () => {
  if (!swReg) return toast("Mise à jour indisponible dans ce navigateur");
  toast("Recherche d'une mise à jour…");
  try { await swReg.update(); } catch (e) { return toast("Pas de connexion Internet"); }
  setTimeout(() => { if (!swReg.installing && !swReg.waiting && $("#update-bar").hidden) toast(`Tu as déjà la dernière version (${APP_VERSION})`); }, 1500);
};
if (!BleLink.available()) status("Bluetooth non disponible dans ce navigateur : utilise Chrome pour Android");
else autoStart();
window.addEventListener("beforeunload", () => { if (link) link.disconnect(); });
