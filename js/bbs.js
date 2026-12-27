// Serveur BBS au-dessus de MeshCore (même fonctionnement que RadioScope pour Windows).  © FR84jp
// Les autres envoient un message PRIVÉ ; l'appli répond automatiquement.
export const MAX_BYTES = 140, MAX_PARTS = 4, PAGE = 5, RATE_LIMIT = 12;
export const UNKNOWN = "Commande inconnue. ? pour l'aide.";
const size = t => new TextEncoder().encode(t).length;

export function splitUtf8(text, limit = MAX_BYTES) {
  const msgs = [];
  let cur = "";
  for (const line of text.split("\n")) {
    const words = line.split(" ");
    words.forEach((word, k) => {
      const sep = cur ? (k === 0 ? "\n" : " ") : "";
      if (size(cur + sep + word) <= limit) { cur += sep + word; return; }
      if (cur) msgs.push(cur);
      while (size(word) > limit) {
        let n = limit;
        while (size(word.slice(0, n)) > limit) n--;
        msgs.push(word.slice(0, n)); word = word.slice(n);
      }
      cur = word;
    });
  }
  if (cur.trim()) msgs.push(cur);
  const out = msgs.map(m => m.trim()).filter(Boolean);
  return out.length ? out : [""];
}

const pad = n => String(n).padStart(2, "0");
const date = ts => { const d = new Date(ts * 1000); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const nowS = () => Date.now() / 1000;

export class BBS {
  constructor(storageKey = "bbs", name = "BBS", welcome = "", keepDays = 30) {
    this.key = storageKey; this.name = name; this.welcome = welcome; this.keepDays = keepDays;
    this.started = nowS(); this.recent = {};
    this.data = { next_id: 1, bulletins: [], mail: [], users: {} };
    try { Object.assign(this.data, JSON.parse(localStorage.getItem(this.key) || "{}")); } catch (e) { /* vide */ }
  }
  save() { try { localStorage.setItem(this.key, JSON.stringify(this.data)); } catch (e) { /* plein */ } }
  purge() {
    const lim = nowS() - this.keepDays * 86400;
    this.data.bulletins = this.data.bulletins.filter(b => b.time >= lim);
    this.data.mail = this.data.mail.filter(m => m.time >= lim || !m.read);
  }
  newId() { return this.data.next_id++; }
  user(key, name) {
    const u = this.data.users[key] || (this.data.users[key] = { name, first: nowS(), count: 0 });
    u.name = name || u.name || key.slice(0, 8); u.last = nowS(); u.count = (u.count || 0) + 1;
    return u;
  }
  findUser(who) {
    who = who.toLowerCase().replace(/^@/, "");
    const ent = Object.entries(this.data.users);
    const ex = ent.filter(([, u]) => u.name.toLowerCase() === who);
    if (ex.length) return ex[0];
    const part = ent.filter(([, u]) => u.name.toLowerCase().startsWith(who));
    return part.length === 1 ? part[0] : [null, null];
  }
  mails(key) { return this.data.mail.filter(m => m.to === key); }
  limited(key) {
    const t = nowS(), l = (this.recent[key] || []).filter(x => t - x < 60);
    l.push(t); this.recent[key] = l;
    return l.length > RATE_LIMIT;
  }
  welcomeText() { return this.welcome || `Bienvenue sur ${this.name} !`; }
  helpText() { return "Commandes : ? aide • b bulletins • l N lire • p txt poster • m courrier • e nom txt écrire • s N suppr • q qui • i info"; }
  reply(text) {
    let parts = splitUtf8(text);
    if (parts.length === 1) return parts;
    parts = splitUtf8(text, MAX_BYTES - 10);
    const cut = parts.length > MAX_PARTS;
    parts = parts.slice(0, MAX_PARTS);
    if (cut) parts[parts.length - 1] += " …";
    return parts.map((p, i) => `${p} (${i + 1}/${parts.length})`);
  }

  handle(key, name, text) {
    text = (text || "").trim();
    if (!text) return [];
    if (this.limited(key)) return this.recent[key].length > RATE_LIMIT + 1 ? [] : ["Trop de commandes : attends une minute."];
    const first = !(key in this.data.users);
    const u = this.user(key, name);
    let out = this.dispatch(key, u, text);
    const unread = this.mails(key).filter(m => !m.read).length;
    if (first) {
      if (out === this.helpText() || out === UNKNOWN) out = "";
      out = this.welcomeText() + "\n" + this.helpText() + (out ? "\n" + out : "");
    } else if (unread && !/^(m|courrier)/i.test(text)) out += `\n📬 ${unread} courrier(s) non lu(s) : m`;
    this.purge(); this.save();
    return this.reply(out);
  }

  dispatch(key, u, text) {
    const sp = text.indexOf(" ");
    const c = (sp < 0 ? text : text.slice(0, sp)).toLowerCase().replace(/[.!:]+$/, "");
    const arg = sp < 0 ? "" : text.slice(sp + 1).trim();
    const num = arg.replace(/^#/, "");
    const isNum = /^\d+$/.test(num);
    const d = this.data;
    if (["?", "aide", "help", "h", "menu"].includes(c)) return this.helpText();
    if (["i", "info"].includes(c))
      return `${this.name} • en service depuis ${date(this.started)} • ${d.bulletins.length} bulletins • ${Object.keys(d.users).length} utilisateurs • messages gardés ${this.keepDays} jours`;
    if (["b", "bulletins", "list", "liste"].includes(c)) {
      const bl = [...d.bulletins].sort((a, b) => b.id - a.id);
      const page = /^\d+$/.test(arg) ? Math.max(1, +arg) : 1;
      const sel = bl.slice((page - 1) * PAGE, page * PAGE);
      if (!sel.length) return page === 1 ? "Aucun bulletin." : "Plus de bulletins.";
      const lines = sel.map(b => `#${b.id} ${date(b.time)} ${b.from} : ${b.text.slice(0, 40)}`);
      if (bl.length > page * PAGE) lines.push(`suite : b ${page + 1}`);
      return lines.join("\n");
    }
    if (["l", "lire", "r", "read"].includes(c)) {
      if (!isNum) return "Usage : l 12 (numéro du bulletin)";
      const b = d.bulletins.find(x => x.id === +num);
      return b ? `#${b.id} de ${b.from} le ${date(b.time)} :\n${b.text}` : `Bulletin #${num} introuvable.`;
    }
    if (["p", "poster", "post"].includes(c)) {
      if (!arg) return "Usage : p ton texte";
      const n = this.newId();
      d.bulletins.push({ id: n, from: u.name, key, time: nowS(), text: arg.slice(0, 600) });
      return `Bulletin #${n} publié, merci !`;
    }
    if (["m", "courrier", "mail"].includes(c)) {
      const ml = this.mails(key).sort((a, b) => b.id - a.id);
      if (isNum) {
        const m = ml.find(x => x.id === +num);
        if (!m) return `Courrier #${num} introuvable.`;
        m.read = true;
        return `Courrier #${m.id} de ${m.from} le ${date(m.time)} :\n${m.text}`;
      }
      if (!ml.length) return "Pas de courrier.";
      return ml.slice(0, PAGE).map(m => `${m.read ? "" : "★"}#${m.id} ${date(m.time)} ${m.from} : ${m.text.slice(0, 30)}`).join("\n");
    }
    if (["e", "écrire", "ecrire", "send", "envoyer"].includes(c)) {
      const k = arg.indexOf(" ");
      const who = k < 0 ? arg : arg.slice(0, k), msg = k < 0 ? "" : arg.slice(k + 1).trim();
      if (!who || !msg) return "Usage : e nom ton message";
      const [dest, du] = this.findUser(who);
      if (!dest) return `« ${who} » inconnu ou ambigu (q : liste des utilisateurs).`;
      const n = this.newId();
      d.mail.push({ id: n, from: u.name, fromkey: key, to: dest, time: nowS(), text: msg.slice(0, 600), read: false });
      return `Courrier #${n} déposé pour ${du.name}.`;
    }
    if (["s", "suppr", "del", "sb"].includes(c)) {
      if (!isNum) return "Usage : s 3 (ton courrier) ou sb 3 (ton bulletin)";
      if (c === "sb") {
        const b = d.bulletins.find(x => x.id === +num && x.key === key);
        if (!b) return `Bulletin #${num} introuvable (ou pas à toi).`;
        d.bulletins.splice(d.bulletins.indexOf(b), 1);
        return `Bulletin #${num} supprimé.`;
      }
      const m = this.mails(key).find(x => x.id === +num);
      if (!m) return `Courrier #${num} introuvable.`;
      d.mail.splice(d.mail.indexOf(m), 1);
      return `Courrier #${num} supprimé.`;
    }
    if (["q", "qui", "who", "users"].includes(c)) {
      const us = Object.values(d.users).sort((a, b) => (b.last || 0) - (a.last || 0)).slice(0, 8);
      return "Derniers passages :\n" + us.map(x => `${x.name} ${date(x.last)}`).join("\n");
    }
    return UNKNOWN;
  }

  postSysop(text, who = "sysop") {
    const n = this.newId();
    this.data.bulletins.push({ id: n, from: who, key: "", time: nowS(), text });
    this.save(); return n;
  }
  deleteBulletin(n) { this.data.bulletins = this.data.bulletins.filter(b => b.id !== n); this.save(); }
}
