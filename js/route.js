// PocketScope : route MeshCore vers un nœud (relais traversés, distances).  © FR84jp
// Un relais n'est désigné dans une route que par le début de sa clé (souvent 1 octet) : plusieurs relais
// connus peuvent correspondre. On garde alors celui qui allonge le moins le trajet, et on le signale.
const hasPos = n => n.lat != null && !!(n.lat || n.lon);

/** Route à utiliser : celle trouvée par une recherche de moins d'une heure, sinon celle du module. */
export function bestPath(n, now = Date.now() / 1000) {
  const d = n.disc;
  if (d && now - d.t < 3600) return { path: d.out, back: d.in, found: d.t };
  if (n.out_path) return { path: n.out_path };
  return d ? { path: d.out, back: d.in, found: d.t } : null;
}

export function buildRoute(n, nodes, home, distBearing) {
  const dist = (a, b) => distBearing(a[0], a[1], b[0], b[1])[0];
  const b = bestPath(n), path = b ? b.path : [], dest = hasPos(n) ? [n.lat, n.lon] : null;
  const steps = [{ name: "Moi", pos: home }];
  let last = home;
  for (const hash of path) {
    const c = Object.values(nodes).filter(x => x.node_type === "Relais" && x.pubkey !== n.pubkey && x.pubkey.startsWith(hash));
    const cost = x => hasPos(x) ? dist(last, [x.lat, x.lon]) + (dest ? dist([x.lat, x.lon], dest) : 0) : Infinity;
    c.sort((x, y) => cost(x) - cost(y));
    const r = c[0];
    if (!r) { steps.push({ name: `relais inconnu (code ${hash})`, type: "Relais", pos: null, hash }); continue; }
    const pos = hasPos(r) ? [r.lat, r.lon] : null;
    steps.push({ name: r.name || hash, type: "Relais", pos, hash, guess: c.length > 1, count: c.length });
    if (pos) last = pos;
  }
  steps.push({ name: n.name || n.pubkey.slice(0, 8), type: n.node_type, pos: dest });
  let total = null, complete = true;
  for (let i = 1; i < steps.length; i++) {
    const a = steps[i - 1].pos, z = steps[i].pos;
    steps[i].leg = a && z ? dist(a, z) : null;
    if (steps[i].leg == null) complete = false; else total = (total || 0) + steps[i].leg;
  }
  return { known: !!b, path, relays: path.length, steps, total, complete, back: b && b.back, found: b && b.found };
}
