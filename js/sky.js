// Satellites (SGP4 avec satellite.js) et propagation HF (même modèle que RadioScope Windows).  © FR84jp
import * as S from "../vendor/satellite.esm.js";

// ------------------------------------------------------------------ position de l'observateur
export function locatorToLatLon(loc) {
  const s = (loc || "").trim().toUpperCase();
  if (s.length < 4 || s.length % 2 || !/^[A-R]{2}\d\d/.test(s)) throw new Error("locator invalide");
  let lon = (s.charCodeAt(0) - 65) * 20 - 180 + (+s[2]) * 2, lat = (s.charCodeAt(1) - 65) * 10 - 90 + (+s[3]);
  let dlon = 2, dlat = 1;
  if (s.length >= 6) { lon += (s.charCodeAt(4) - 65) * 5 / 60; lat += (s.charCodeAt(5) - 65) * 2.5 / 60; dlon = 5 / 60; dlat = 2.5 / 60; }
  if (s.length >= 8) { lon += (+s[6]) * 0.5 / 60; lat += (+s[7]) * 0.25 / 60; dlon = 0.5 / 60; dlat = 0.25 / 60; }
  return [lat + dlat / 2, lon + dlon / 2];
}
export function latLonToLocator(lat, lon) {
  lon += 180; lat += 90;
  const A = n => String.fromCharCode(65 + n), a = n => String.fromCharCode(97 + n);
  return A(Math.floor(lon / 20)) + A(Math.floor(lat / 10)) + Math.floor((lon % 20) / 2) + Math.floor(lat % 10) +
    a(Math.floor((lon % 2) * 12)).toUpperCase() + a(Math.floor((lat % 1) * 24)).toUpperCase();
}

// ------------------------------------------------------------------ catalogue
export const DEFAULT_SATELLITES = [
  { norad: 25544, name: "ISS", freqs: [["Phonie / SSTV ARISS", 145.800, "NFM"], ["APRS / packet", 145.825, "NFM"], ["Relais FM (descente)", 437.800, "NFM"]] },
  { norad: 27607, name: "SO-50 (SaudiSat-1C)", freqs: [["Relais FM (montée 145.850, CTCSS 67 Hz)", 436.795, "NFM"]] },
  { norad: 43678, name: "PO-101 (Diwata-2)", freqs: [["Relais FM (selon planning)", 145.900, "NFM"]] },
  { norad: 43017, name: "AO-91 (Fox-1B)", freqs: [["Relais FM (activité irrégulière)", 145.960, "NFM"]] },
  { norad: 44909, name: "RS-44", freqs: [["Balise CW", 435.605, "USB"], ["Transpondeur linéaire", 435.640, "USB"]] },
  { norad: 39444, name: "AO-73 (FUNcube-1)", freqs: [["Télémétrie BPSK 1200", 145.935, "USB"], ["Transpondeur linéaire", 145.960, "USB"]] },
  { norad: 57166, name: "METEOR-M2 3", freqs: [["Images météo LRPT", 137.900, "WFM"]] },
  { norad: 59051, name: "METEOR-M2 4", freqs: [["Images météo LRPT (137.900 ou 137.100)", 137.900, "WFM"]] },
];
const TLE_URLS = [
  "https://celestrak.org/NORAD/elements/gp.php?GROUP=amateur&FORMAT=tle",
  "https://celestrak.org/NORAD/elements/gp.php?GROUP=weather&FORMAT=tle",
  "https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=tle",
];

export function parseTle(text) {
  const lines = text.split(/\r?\n/).map(l => l.trimEnd()).filter(Boolean), out = {};
  for (let i = 0; i + 2 < lines.length + 1; i++) {
    if (lines[i + 1] && lines[i + 2] && lines[i + 1].startsWith("1 ") && lines[i + 2].startsWith("2 ")) {
      const norad = parseInt(lines[i + 1].slice(2, 7), 10);
      out[norad] = { name: lines[i].replace(/^0 /, "").trim(), l1: lines[i + 1], l2: lines[i + 2] };
      i += 2;
    }
  }
  return out;
}

export async function loadTle(force = false) {
  const cached = JSON.parse(localStorage.getItem("tle") || "null");
  if (cached && !force && Date.now() - cached.t < 12 * 3600e3) return { tle: cached.tle, age: Date.now() - cached.t };
  let tle = {}, err = null;
  for (const u of TLE_URLS) {
    try {
      const r = await fetch(u, { cache: "no-store" });
      if (r.ok) Object.assign(tle, parseTle(await r.text()));
    } catch (e) { err = e; }
  }
  if (Object.keys(tle).length) {
    localStorage.setItem("tle", JSON.stringify({ t: Date.now(), tle }));
    return { tle, age: 0 };
  }
  if (cached) return { tle: cached.tle, age: Date.now() - cached.t, error: "hors ligne : orbites gardées" };
  return { tle: {}, error: "orbites indisponibles (" + (err ? err.message : "pas d'Internet") + ")" };
}

// ------------------------------------------------------------------ calculs
const R2D = 180 / Math.PI, D2R = Math.PI / 180;
export function satrec(t) { return S.twoline2satrec(t.l1, t.l2); }

export function look(rec, date, obs) {
  const pv = S.propagate(rec, date);
  if (!pv || !pv.position) return null;
  const gmst = S.gstime(date);
  const gd = { latitude: obs.lat * D2R, longitude: obs.lon * D2R, height: (obs.alt || 0) / 1000 };
  const ecf = S.eciToEcf(pv.position, gmst);
  const la = S.ecfToLookAngles(gd, ecf);
  const geo = S.eciToGeodetic(pv.position, gmst);
  // vitesse radiale (km/s) pour l'effet Doppler
  const obsEcf = S.geodeticToEcf(gd);
  const vEcf = S.eciToEcf(pv.velocity, gmst);
  const dx = ecf.x - obsEcf.x, dy = ecf.y - obsEcf.y, dz = ecf.z - obsEcf.z;
  const rng = Math.hypot(dx, dy, dz);
  const w = 7.292115e-5;                       // rotation de la Terre (rad/s)
  const vx = vEcf.x + w * ecf.y, vy = vEcf.y - w * ecf.x, vz = vEcf.z;   // vitesse dans le repère terrestre
  const rr = (dx * vx + dy * vy + dz * vz) / rng;
  return { az: (la.azimuth * R2D + 360) % 360, el: la.elevation * R2D, range: la.rangeSat, rangeRate: rr,
    lat: geo.latitude * R2D, lon: ((geo.longitude * R2D + 540) % 360) - 180, alt: geo.height };
}
export function doppler(freqMHz, rangeRate) { return -freqMHz * 1e6 * rangeRate / 299792.458; }

export function footprintKm(altKm) {
  const Re = 6371;
  return Re * Math.acos(Re / (Re + altKm));
}

export function passes(rec, obs, start = new Date(), hours = 24, minEl = 0) {
  const out = [], step = 30e3, end = start.getTime() + hours * 3600e3;
  const elAt = t => { const l = look(rec, new Date(t), obs); return l ? l.el : -90; };
  let t = start.getTime(), prev = elAt(t), aos = prev > 0 ? t : null, maxEl = prev, tmax = t;
  const refine = (a, b) => { for (let k = 0; k < 20; k++) { const m = (a + b) / 2; if ((elAt(m) > 0) === (elAt(a) > 0)) a = m; else b = m; } return (a + b) / 2; };
  while (t < end) {
    const t2 = t + step, e2 = elAt(t2);
    if (prev <= 0 && e2 > 0) { aos = refine(t, t2); maxEl = e2; tmax = t2; }
    if (aos !== null && e2 > maxEl) { maxEl = e2; tmax = t2; }
    if (prev > 0 && e2 <= 0 && aos !== null) {
      const los = refine(t, t2);
      let a = tmax - step, b = tmax + step;            // affine le point le plus haut
      for (let k = 0; k < 30; k++) { const m1 = a + (b - a) / 3, m2 = b - (b - a) / 3; if (elAt(m1) < elAt(m2)) a = m1; else b = m2; }
      tmax = (a + b) / 2; maxEl = elAt(tmax);
      if (maxEl >= minEl) {
        const a1 = look(rec, new Date(aos), obs), a2 = look(rec, new Date(los), obs);
        out.push({ aos: new Date(aos), los: new Date(los), tmax: new Date(tmax), maxEl, azAos: a1.az, azLos: a2.az });
      }
      aos = null; maxEl = -90;
    }
    prev = e2; t = t2;
  }
  return out;
}

export function track(rec, start, minutes = 100, stepMin = 1) {
  const pts = [];
  for (let m = -minutes / 2; m <= minutes / 2; m += stepMin) {
    const pv = S.propagate(rec, new Date(start.getTime() + m * 60e3));
    if (!pv || !pv.position) continue;
    const g = S.eciToGeodetic(pv.position, S.gstime(new Date(start.getTime() + m * 60e3)));
    pts.push([g.latitude * R2D, ((g.longitude * R2D + 540) % 360) - 180]);
  }
  return pts;
}

// ------------------------------------------------------------------ propagation HF
export const HF_BANDS = [["160 m", 1.85], ["80 m", 3.65], ["60 m", 5.36], ["40 m", 7.1], ["30 m", 10.12], ["20 m", 14.15],
  ["17 m", 18.1], ["15 m", 21.2], ["12 m", 24.9], ["10 m", 28.5], ["6 m", 50.2]];

export function sunElevation(lat, lon, date) {
  const jd = date.getTime() / 86400000 + 2440587.5, n = jd - 2451545.0;
  const L = (280.460 + 0.9856474 * n) % 360, g = ((357.528 + 0.9856003 * n) % 360) * D2R;
  const lam = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * D2R, eps = (23.439 - 0.0000004 * n) * D2R;
  const dec = Math.asin(Math.sin(eps) * Math.sin(lam)), ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam));
  const gmst = ((18.697374558 + 24.06570982441908 * n) % 24 + 24) % 24;
  const ha = (gmst * 15 + lon - ra * R2D) * D2R, la = lat * D2R;
  return Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha)) * R2D;
}
export function sunTimes(lat, lon, day = new Date()) {
  const s = new Date(day); s.setHours(0, 0, 0, 0);
  let rise = null, set = null, prev = sunElevation(lat, lon, s);
  for (let m = 5; m <= 1440; m += 5) {
    const t = new Date(s.getTime() + m * 60e3), el = sunElevation(lat, lon, t);
    if (prev < -0.833 && el >= -0.833 && !rise) rise = t;
    if (prev >= -0.833 && el < -0.833 && !set) set = t;
    prev = el;
  }
  return [rise, set];
}
const ssnFromSfi = sfi => Math.max(0, 1.14 * sfi - 73.2);
export function estimateMuf(sfi, elMid, kp = 2) {
  const r = ssnFromSfi(sfi), day = 5 + 0.045 * r, night = 3 + 0.015 * r;
  const k = Math.max(0, Math.sin(Math.max(0, elMid + 6) * D2R)) ** 0.6;
  let fof2 = night + (day - night) * k;
  if (kp >= 5) fof2 *= 0.85; else if (kp >= 4) fof2 *= 0.93;
  return 3.3 * fof2;
}
export function estimateLuf(elLocal, kp = 2) {
  let luf = 1.6 + 6 * Math.max(0, Math.sin(Math.max(0, elLocal) * D2R));
  if (kp >= 5) luf += 2;
  return luf;
}
export function bandScore(f, muf, luf) {
  if (f > muf * 1.05 || f < luf * 0.8) return 0;
  if (f < luf) return 1;
  const r = f / muf;
  return r > 0.9 ? 1 : r > 0.75 ? 2 : 3;
}
export function forecast24h(lat, lon, sfi, kp = 2, start = null, hours = 24, stepMin = 30) {
  start = start || (() => { const d = new Date(); d.setMinutes(0, 0, 0); return d; })();
  const times = [], mufs = [], grid = Object.fromEntries(HF_BANDS.map(b => [b[0], []]));
  for (let i = 0; i < hours * 60 / stepMin; i++) {
    const t = new Date(start.getTime() + i * stepMin * 60e3);
    const elLoc = sunElevation(lat, lon, t);
    const elMid = 0.5 * (sunElevation(lat, lon + 18, t) + sunElevation(lat, lon - 18, t));
    const muf = estimateMuf(sfi, elMid, kp), luf = estimateLuf(elLoc, kp);
    times.push(t); mufs.push(muf);
    for (const [b, f] of HF_BANDS) {
      let s = bandScore(f, muf, luf);
      if (b === "6 m" && s > 0 && sfi < 180) s = 0;
      grid[b].push(s);
    }
  }
  return { times, grid, mufs };
}

export async function loadSolar() {
  const out = { sfi: null, kp: [], errors: [] };
  try {
    const r = await fetch("https://services.swpc.noaa.gov/json/f107_cm_flux.json", { cache: "no-store" });
    const d = await r.json();
    const last = d.filter(x => x.flux).sort((a, b) => a.time_tag < b.time_tag ? -1 : 1).pop();
    if (last) { out.sfi = +last.flux; out.sfiTime = last.time_tag; }
  } catch (e) { out.errors.push("flux solaire : " + e.message); }
  for (const u of ["https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json",
    "https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json"]) {
    try {
      const d = await (await fetch(u, { cache: "no-store" })).json();
      if (Array.isArray(d[0])) {
        const head = d[0].map(h => String(h).toLowerCase()), it = head.indexOf("time_tag"), ik = head.indexOf("kp"), io = head.indexOf("observed");
        for (const r of d.slice(1)) out.kp.push({ t: new Date(String(r[it]).replace(" ", "T") + "Z"), kp: +r[ik], fc: io >= 0 && /predicted|estimated/i.test(r[io]) });
      } else {
        for (const r of d) out.kp.push({ t: new Date(String(r.time_tag).replace(" ", "T") + (String(r.time_tag).endsWith("Z") ? "" : "Z")), kp: +(r.kp ?? r.Kp ?? r.kp_index), fc: /predicted|estimated/i.test(r.observed || "") });
      }
    } catch (e) { out.errors.push("indice Kp : " + e.message); }
  }
  const seen = new Map();
  for (const k of out.kp) if (!isNaN(k.kp) && (!seen.has(+k.t) || !k.fc)) seen.set(+k.t, k);
  out.kp = [...seen.values()].sort((a, b) => a.t - b.t);
  if (out.sfi) localStorage.setItem("solar", JSON.stringify({ t: Date.now(), sfi: out.sfi, kp: out.kp }));
  else {
    const c = JSON.parse(localStorage.getItem("solar") || "null");
    if (c) { out.sfi = c.sfi; out.kp = c.kp.map(k => ({ ...k, t: new Date(k.t) })); out.errors.push("hors ligne : dernières valeurs gardées"); }
  }
  return out;
}
