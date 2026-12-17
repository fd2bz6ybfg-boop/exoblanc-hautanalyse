// Hautanalyse aus einem Foto und den 478 Gesichtspunkten von MediaPipe.
// Alle Werte sind Schätzungen aus Bildpunkten, keine medizinische Messung.

// Feste Punktlisten aus dem MediaPipe-Gesichtsmodell
export const OVAL = [10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109];
const LIPS = [61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146];
export const EYE_L = [33,246,161,160,159,158,157,173,133,155,154,153,145,144,163,7];
export const EYE_R = [263,466,388,387,386,385,384,398,362,382,381,380,374,373,390,249];
const BROW_L = [70,63,105,66,107,55,65,52,53,46];
const BROW_R = [300,293,334,296,336,285,295,282,283,276];
export const LIPS_IN = [78,191,80,81,82,13,312,311,310,415,308,324,318,402,317,14,87,178,88,95];
const NOSTRILS = [64,98,97,2,326,327,294];

// Bereiche. lo/hi = Messwert, der Stufe 1 bzw. Stufe 5 entspricht (eingestellt an Testgesichtern)
export const CATS = [
  { id: 'wrinkles', name: 'Falten',         lo: 0.005, hi: 0.045, color: [150, 255, 60] },
  { id: 'texture',  name: 'Hautstruktur',   lo: 0.45,  hi: 1.30 },
  { id: 'red',      name: 'Rötungen',       lo: 0.002, hi: 0.060, color: [200, 25, 40] },
  { id: 'spots',    name: 'Pigmentflecken', lo: 0.001, hi: 0.020, color: [120, 70, 35] },
  { id: 'pores',    name: 'Poren',          lo: 0.004, hi: 0.016, color: [70, 40, 30] }, // ca. 15 bis 60 sichtbare Poren pro cm²
];
export const REGIONS = ['Stirn', 'Unter dem Auge links', 'Unter dem Auge rechts', 'Wange links', 'Wange rechts', 'Nase & Mund'];
export const LEVELS = [
  ['sehr leicht', [46, 204, 113]], ['leicht', [126, 217, 87]], ['mittel', [201, 217, 74]],
  ['stark', [217, 144, 47]], ['sehr stark', [217, 68, 58]],
];

// Mindestanforderungen an das Foto
const MIN_FACE_PX = 380;     // Gesichtsbreite im Originalbild
const MIN_SHARP = 0.25;      // feine Bilddetails auf der Haut
const SPOT0 = 1.2;
const PORE0 = 0.5;           // Mindesttiefe einer Pore
const MAX_YAW = 0.12, MAX_ROLL = 0.14;

export function analyse(img, lm) {
  const iw = img.width, ih = img.height;
  const xs = lm.map(p => p.x * iw), ys = lm.map(p => p.y * ih);
  const ox = OVAL.map(i => xs[i]), oy = OVAL.map(i => ys[i]);
  const faceW = Math.max(...ox) - Math.min(...ox);

  // Kopfhaltung: Nase mittig zwischen den Augen, Augen auf einer Höhe
  const eL = [(xs[33] + xs[133]) / 2, (ys[33] + ys[133]) / 2], eR = [(xs[263] + xs[362]) / 2, (ys[263] + ys[362]) / 2];
  const eyeDist = Math.hypot(eR[0] - eL[0], eR[1] - eL[1]);
  const yaw = (xs[1] - (eL[0] + eR[0]) / 2) / eyeDist, roll = (eR[1] - eL[1]) / eyeDist;
  if (faceW < MIN_FACE_PX) return fail('Das Gesicht ist zu klein im Bild. Bitte näher an die Kamera.');
  if (Math.abs(yaw) > MAX_YAW) return fail('Bitte gerade in die Kamera schauen, nicht zur Seite.');
  if (Math.abs(roll) > MAX_ROLL) return fail('Bitte den Kopf gerade halten, nicht neigen.');

  // Gesichtsausschnitt in fester Größe (1 Bildpunkt ≈ 1/1100 der Gesichtsbreite)
  const m = 0.08 * faceW;
  const crop = { x: Math.min(...ox) - m, y: Math.min(...oy) - m, w: faceW + 2 * m, h: Math.max(...oy) - Math.min(...oy) + 2 * m };
  const W = 1024, H = Math.round(W * crop.h / crop.w), s = W / crop.w, N = W * H;
  const P = (i) => [(xs[i] - crop.x) * s, (ys[i] - crop.y) * s];

  const photo = canvas(W, H);
  photo.ctx.imageSmoothingQuality = 'high';
  photo.ctx.drawImage(img, crop.x, crop.y, crop.w, crop.h, 0, 0, W, H);
  const px = photo.ctx.getImageData(0, 0, W, H).data;

  // Hautmaske: Gesichtsoval ohne Augen, Brauen, Lippen, Nasenlöcher und ohne Rand (Haare, Hintergrund)
  const mk = canvas(W, H), c = mk.ctx;
  c.fillStyle = '#fff'; poly(c, OVAL.map(P)); c.fill();
  c.fillStyle = c.strokeStyle = '#000'; c.lineJoin = 'round';
  for (const [list, wdt] of [[EYE_L, .06], [EYE_R, .06], [BROW_L, .05], [BROW_R, .05], [LIPS, .03]]) {
    c.lineWidth = wdt * W; poly(c, list.map(P)); c.fill(); c.stroke();
  }
  c.lineWidth = .05 * W; poly(c, OVAL.map(P)); c.stroke();
  c.lineWidth = .04 * W; c.beginPath(); NOSTRILS.map(P).forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.stroke();
  const md = c.getImageData(0, 0, W, H).data;

  const L = new Float32Array(N), A = new Float32Array(N), MEL = new Float32Array(N), HB = new Float32Array(N), SH = new Float32Array(N);
  let skin = [];
  for (let i = 0; i < N; i++) {
    const [l, a] = lab(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
    L[i] = l; A[i] = a;
    [MEL[i], HB[i], SH[i]] = unmix(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
    if (md[i * 4] > 128) skin.push(i);
  }
  // Haare im Gesicht (Pony, Strähnen) ausschließen: deutlich dunkler als die Haut, mit etwas Abstand
  const dark = new Float32Array(N), medL0 = pct(skin.map(i => L[i]), .5);
  for (const i of skin) dark[i] = L[i] < medL0 - 15 ? 1 : 0;
  const darkNear = blur(dark, W, H, 5);
  skin = skin.filter(i => darkNear[i] < .03);

  // Licht prüfen
  const medL = pct(skin.map(i => L[i]), .5);
  const bright = skin.filter(i => L[i] > 96).length / skin.length;
  if (medL < 32) return fail('Das Bild ist zu dunkel. Bitte für mehr Licht von vorn sorgen.');
  if (medL > 88 || bright > .06) return fail('Das Bild ist zu hell oder es spiegelt. Bitte direktes Licht oder Blitz vermeiden.');

  const G1 = blur(L, W, H, 1), G2 = blur(L, W, H, 2), G4 = blur(L, W, H, 4);
  const fine = new Float32Array(N); for (let i = 0; i < N; i++) fine[i] = L[i] - G1[i];

  // Schärfe prüfen: geglättete oder kleine Bilder haben kaum feine Details
  const sharp = pct(skin.map(i => Math.abs(fine[i])), .5);
  if (sharp < MIN_SHARP) return fail(`Das Bild ist zu unscharf oder zu stark geglättet. Bitte näher an die Kamera, ruhig halten und für gutes Licht sorgen. (Schärfe ${sharp.toFixed(2)}, nötig ${MIN_SHARP})`);

  // Falten: lange, schmale Vertiefungen (Hesse-Matrix, zwei Größen)
  const h1 = hessian(G1, W, H, 1.6), h2 = hessian(G2, W, H, 2.6);
  // Flecken: runde dunkle Stellen
  const h4 = hessian(G4, W, H, 5);
  // Poren: kleine, runde, dunkle Punkte
  const hp = hessian(G1, W, H, 1.2);

  // Zonen, in denen Falten gesucht werden: Stirn, Zornesfalte, Augenpartie, Nase-Mund, Mundwinkel
  const zn = canvas(W, H), z = zn.ctx; z.fillStyle = '#fff';
  const browY = mean([...BROW_L, ...BROW_R].map(i => P(i)[1]));
  z.fillRect(0, 0, W, browY);
  const eye = Math.hypot(P(33)[0] - P(133)[0], P(33)[1] - P(133)[1]);
  for (const [i, r, dy] of [[168, .7, -.2], [33, 1, 0], [263, 1, 0], [145, .9, .6], [374, .9, .6], [205, .8, .1], [425, .8, .1], [61, .6, .3], [291, .6, .3]]) {
    z.beginPath(); z.arc(P(i)[0], P(i)[1] + dy * eye, r * eye, 0, 7); z.fill();
  }
  const zd = z.getImageData(0, 0, W, H).data;

  // Hautton als Bezug für Rötungen
  const baseA = pct(skin.map(i => A[i]), .5);

  const maps = {}; for (const ct of CATS) maps[ct.id] = new Float32Array(N);
  const raw = { wrinkles: new Float32Array(N), texture: new Float32Array(N), red: new Float32Array(N), spots: new Float32Array(N), pores: new Float32Array(N) };
  // Hautstruktur: Unebenheit mittlerer Größe (Poren, Unregelmäßigkeiten), nicht das Bildrauschen
  const band = new Float32Array(N); for (let i = 0; i < N; i++) band[i] = Math.abs(G1[i] - G4[i]);
  const rough = blur(band, W, H, 4);
  for (const i of skin) {
    const line = Math.max(valley(h1, i), valley(h2, i));
    raw.wrinkles[i] = zd[i * 4] > 128 ? clamp((line - 1.2) / 2.5) : 0;
    raw.texture[i] = rough[i];
    raw.red[i] = line < 1 ? clamp((A[i] - baseA - 5) / 10) : 0; // Schatten in Falten zählen nicht
    const l1 = h4.l1[i], l2 = h4.l2[i];
    raw.spots[i] = l2 > 0 && l2 > .5 * l1 && line < 2 ? clamp((l2 - SPOT0) / 2.5) : 0;
  }

  // Bereiche (Bild ist gespiegelt: links im Bild = links aus Sicht der Kundin)
  const eyeBottom = Math.max(P(145)[1], P(374)[1]), mid = P(168)[0];
  const nm = [129, 358, 61, 291].map(i => P(i)[0]), nmL = Math.min(...nm), nmR = Math.max(...nm); // gilt gespiegelt und ungespiegelt
  const region = new Int8Array(N).fill(-1);
  for (const i of skin) {
    const x = i % W, y = (i - x) / W;
    region[i] = y < browY ? 0 : x > nmL && x < nmR ? 5 : y < eyeBottom + 0.8 * eye ? (x < mid ? 1 : 2) : (x < mid ? 3 : 4);
  }

  // Messwerte je Bereich und Umrechnung auf die Stufen 1 bis 5
  // Poren nur in den Porenzonen (Stirn, Nase, Kinn, Wangen) zählen, je Pore ein Punkt
  const poreZone = (r) => r === 0 || r >= 3;
  const pores = [];
  for (const i of skin) {
    const b = hp.l2[i];
    if (b < PORE0 || b < .5 * hp.l1[i] || !poreZone(region[i]) || valley(h1, i) > 1) continue;
    if (b < hp.l2[i - 1] || b < hp.l2[i + 1] || b < hp.l2[i - W] || b < hp.l2[i + W]) continue;
    raw.pores[i] = 1; pores.push(i);
  }

  const scores = {}, metrics = {};
  for (const ct of CATS) {
    const sum = new Float64Array(6), cnt = new Float64Array(6);
    for (const i of skin) { if (ct.id === 'pores' && !poreZone(region[i])) continue; sum[region[i]] += raw[ct.id][i]; cnt[region[i]]++; }
    const reg = REGIONS.map((_, r) => sum[r] / Math.max(1, cnt[r]));
    const toLevel = (v) => 1 + 4 * clamp((v - ct.lo) / (ct.hi - ct.lo));
    const map = maps[ct.id], lv = [0, 0, 0, 0, 0];
    const thick = ct.id === 'wrinkles' ? blur(raw.wrinkles, W, H, 2) : null; // Linien für die Anzeige etwas breiter
    for (const i of skin) {
      map[i] = ct.id === 'texture' ? clamp((raw.texture[i] - ct.lo) / (ct.hi - ct.lo)) : thick ? clamp(thick[i] * 3) : raw[ct.id][i];
      lv[Math.min(4, Math.floor(map[i] * 5))]++;
    }
    const use = REGIONS.map((_, r) => ct.id !== 'pores' || poreZone(r)); // unter den Augen keine Poren-Wertung
    const regions = reg.map((v, r) => use[r] ? round1(toLevel(v)) : null);
    metrics[ct.id] = { overall: mean(reg.filter((_, r) => use[r])), regions: reg };
    scores[ct.id] = {
      overall: round1(mean(regions.filter(v => v !== null))),
      regions,
      levels: lv.map(n => Math.round(n / skin.length * 100)),
    };
  }

  // Mittelpunkte der Bereiche für die Zahlen auf der kleinen Gesichtskarte
  const cx = new Float64Array(6), cy = new Float64Array(6), cn = new Float64Array(6);
  for (const i of skin) { const r = region[i]; cx[r] += i % W; cy[r] += Math.floor(i / W); cn[r]++; }
  const centers = REGIONS.map((_, r) => [cx[r] / cn[r], cy[r] / cn[r]]);

  // Farbtrennung für die Ansichten wie bei Analysegeräten: Pigment (braun) und Durchblutung (rot)
  // Licht und Schatten der Gesichtsform herausrechnen (im Gerät sorgt gleichmäßiges Licht dafür)
  // Glanzstellen (Spiegelung) zählen nicht mit
  const hiL = pct(skin.map(i => L[i]), .97), msk = new Float32Array(N);
  for (const i of skin) if (L[i] < hiL) msk[i] = 1;
  const mb = (v, r) => { const t = new Float32Array(N); for (let i = 0; i < N; i++) t[i] = v[i] * msk[i];
    const u = blur(t, W, H, r), w = blur(msk, W, H, r); for (let i = 0; i < N; i++) u[i] = w[i] > .01 ? u[i] / w[i] : 0; return u; };
  const flat = (v, r) => { unshade(v, SH, skin); const f = blur(v, W, H, 1), g = mb(v, r); for (let i = 0; i < N; i++) f[i] -= g[i]; return f; };
  const mel = norm(flat(MEL, 40), skin), hb = norm(flat(HB, 60), skin);

  const face = new Uint8Array(N); for (let i = 0; i < N; i++) face[i] = md[i * 4] > 128 ? 1 : 0;

  return { ok: true, W, H, crop, photo: photo.el, maps, hp: fine, mel, hb, face, pores, poreZone, region, scores, metrics, centers, oval: OVAL.map(P),
    quality: { faceW: Math.round(faceW), sharp: +sharp.toFixed(2), light: +medL.toFixed(0), yaw: +yaw.toFixed(2), roll: +roll.toFixed(2) } };
}

function fail(reason) { return { ok: false, reason }; }

// Hautfarbe in Melanin, Hämoglobin und Schattierung zerlegen (optische Dichte, Lambert-Beer).
// Richtungen aus den Absorptionskurven: Melanin nimmt zu Blau stark zu, Hämoglobin schluckt vor allem Grün.
const VM = [0.33, 0.47, 0.82], VH = [0.08, 0.81, 0.58], VS = [0.577, 0.577, 0.577];
const UNMIX = inv3([[VM[0], VH[0], VS[0]], [VM[1], VH[1], VS[1]], [VM[2], VH[2], VS[2]]]);
const LIN = Float32Array.from({ length: 256 }, (_, v) => { v /= 255; return -Math.log(Math.max(.004, v > .04045 ? ((v + .055) / 1.055) ** 2.4 : v / 12.92)); });
function unmix(r, g, b) {
  const d = [LIN[r], LIN[g], LIN[b]], M = UNMIX;
  return M.map(r => r[0] * d[0] + r[1] * d[1] + r[2] * d[2]);
}
// Was vom Schatten noch im Wert steckt (lineare Abhängigkeit), abziehen
function unshade(v, sh, skin) {
  let n = 0, ms = 0, mv = 0, cov = 0, vs = 0;
  for (const i of skin) { n++; ms += sh[i]; mv += v[i]; }
  ms /= n; mv /= n;
  for (const i of skin) { cov += (sh[i] - ms) * (v[i] - mv); vs += (sh[i] - ms) ** 2; }
  const k = cov / vs;
  for (let i = 0; i < v.length; i++) v[i] -= k * (sh[i] - ms);
}
function inv3(m) {
  const [[a, b, c], [d, e, f], [g, h, k]] = m, A = e * k - f * h, B = f * g - d * k, C = d * h - e * g, det = a * A + b * B + c * C;
  return [[A, c * h - b * k, b * f - c * e], [B, a * k - c * g, c * d - a * f], [C, b * g - a * h, a * e - b * d]].map(r => r.map(v => v / det));
}
// Auf 0 bis 1 bringen, bezogen auf die Haut dieses Gesichts
function norm(v, skin) {
  const lo = pct(skin.map(i => v[i]), .02), hi = pct(skin.map(i => v[i]), .995), out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = clamp((v[i] - lo) / (hi - lo));
  return out;
}

// Eigenwerte der Hesse-Matrix (Krümmung der Helligkeit), mit σ² auf die Größe normiert
function hessian(G, W, H, sigma) {
  const l1 = new Float32Array(G.length), l2 = new Float32Array(G.length), k = sigma * sigma, d = Math.max(1, Math.round(sigma));
  for (let y = d; y < H - d; y++) for (let x = d; x < W - d; x++) {
    const i = y * W + x, c2 = 2 * G[i];
    const xx = (G[i + d] - c2 + G[i - d]) / (d * d), yy = (G[i + d * W] - c2 + G[i - d * W]) / (d * d);
    const xy = (G[i + d + d * W] - G[i + d - d * W] - G[i - d + d * W] + G[i - d - d * W]) / (4 * d * d);
    const tr = (xx + yy) / 2, disc = Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy);
    l1[i] = (tr + disc) * k; l2[i] = (tr - disc) * k;
  }
  return { l1, l2 };
}
// Vertiefung, die in eine Richtung lang ist: starke Krümmung quer, wenig längs
function valley(h, i) { const a = h.l1[i], b = h.l2[i]; return a > 0 ? a - Math.abs(b) : 0; }

// ---------- Hilfen ----------
export function canvas(w, h) {
  const el = document.createElement('canvas'); el.width = w; el.height = h;
  return { el, ctx: el.getContext('2d', { willReadFrequently: true }) };
}
export function poly(c, pts) { c.beginPath(); pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath(); }
function clamp(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
function round1(v) { return Math.round(v * 10) / 10; }
function mean(a) { return a.reduce((t, v) => t + v, 0) / a.length; }
function pct(arr, q) { const s = Float32Array.from(arr).sort(); return s[Math.floor(q * (s.length - 1))]; }
function lab(r, g, b) {
  const f = (v) => { v /= 255; return v > .04045 ? ((v + .055) / 1.055) ** 2.4 : v / 12.92; };
  r = f(r); g = f(g); b = f(b);
  const x = (r * .4124 + g * .3576 + b * .1805) / .9505, y = r * .2126 + g * .7152 + b * .0722, zz = (r * .0193 + g * .1192 + b * .9505) / 1.089;
  const h = (t) => t > .008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
  const fx = h(x), fy = h(y), fz = h(zz);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
function blur(src, w, h, r) { // zweifacher Kastenfilter, ungefähr ein Gaußfilter
  let a = src, b = new Float32Array(src.length);
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < h; y++) boxLine(a, b, y * w, 1, w, r);
    const c = new Float32Array(src.length);
    for (let x = 0; x < w; x++) boxLine(b, c, x, w, h, r);
    a = c; b = new Float32Array(src.length);
  }
  return a;
}
function boxLine(src, dst, off, step, n, r) {
  let sum = 0;
  const at = (i) => src[off + Math.min(n - 1, Math.max(0, i)) * step];
  for (let i = -r; i <= r; i++) sum += at(i);
  for (let i = 0; i < n; i++) {
    dst[off + i * step] = sum / (2 * r + 1);
    sum += at(i + r + 1) - at(i - r);
  }
}
