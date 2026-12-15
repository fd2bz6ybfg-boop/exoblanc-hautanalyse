import { FaceLandmarker, FilesetResolver } from './vendor/mediapipe/vision_bundle.mjs';
import * as THREE from 'three';
import { OrbitControls } from './vendor/three/OrbitControls.js';

// Feste Punktlisten aus dem MediaPipe-Gesichtsmodell (478 Punkte)
const OVAL = [10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109];
const LIPS = [61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146];
const EYE_L = [33,246,161,160,159,158,157,173,133,155,154,153,145,144,163,7];
const EYE_R = [263,466,388,387,386,385,384,398,362,382,381,380,374,373,390,249];
const BROW_L = [70,63,105,66,107,55,65,52,53,46];
const BROW_R = [300,293,334,296,336,285,295,282,283,276];
const LIPS_IN = [78,191,80,81,82,13,312,311,310,415,308,324,318,402,317,14,87,178,88,95];
const NOSTRILS = [[98,97,2,326,327,294,278,48,64]]; // Nasenlöcher grob ausblenden

const LAYERS = [
  { id: 'red',   name: 'Rötungen',       color: [229, 72, 77],  k: 260 },
  { id: 'shine', name: 'Glanz',          color: [245, 197, 66], k: 320 },
  { id: 'spots', name: 'Pigmentflecken', color: [214, 128, 60], k: 700 },
  { id: 'lines', name: 'Feine Linien',   color: [61, 220, 132], k: 260 },
];

const $ = (id) => document.getElementById(id);
let landmarker;

$('file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    await run(f);
  } catch (err) {
    console.error(err);
    $('status').textContent = err.message;
  }
  e.target.value = '';
});
$('again').addEventListener('click', () => { $('result').hidden = true; $('start').hidden = false; $('status').textContent = ''; });

async function run(file) {
  $('status').textContent = 'Analyse läuft …';
  if (!landmarker) {
    const files = await FilesetResolver.forVisionTasks('./vendor/mediapipe/wasm');
    landmarker = await FaceLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: './vendor/mediapipe/face_landmarker.task' },
      runningMode: 'IMAGE', numFaces: 1,
    });
  }
  const img = await loadImage(file);
  const res = landmarker.detect(img);
  if (!res.faceLandmarks.length) throw new Error('Kein Gesicht gefunden. Bitte ein Foto von vorn mit gutem Licht nehmen.');
  const lm = res.faceLandmarks[0];
  const a = analyse(img, lm);
  showScores(a.scores);
  $('start').hidden = true;
  $('result').hidden = false;
  show3d(a, lm, img);
}

function loadImage(file) {
  return new Promise((ok, fail) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => fail(new Error('Das Foto konnte nicht geöffnet werden.'));
    img.src = URL.createObjectURL(file);
  });
}

// ---------- Analyse ----------
function analyse(img, lm) {
  const iw = img.naturalWidth, ih = img.naturalHeight;
  const xs = lm.map(p => p.x * iw), ys = lm.map(p => p.y * ih);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const m = 0.08 * (maxX - minX);
  const crop = { x: minX - m, y: minY - m, w: maxX - minX + 2 * m, h: maxY - minY + 2 * m };
  const W = 512, H = Math.round(W * crop.h / crop.w), s = W / crop.w;
  const P = (i) => [(xs[i] - crop.x) * s, (ys[i] - crop.y) * s];

  const photo = canvas(W, H);
  photo.ctx.drawImage(img, crop.x, crop.y, crop.w, crop.h, 0, 0, W, H);
  const px = photo.ctx.getImageData(0, 0, W, H).data;

  // Hautmaske: Gesichtsoval ohne Augen, Brauen, Lippen, Nasenlöcher
  const mk = canvas(W, H), c = mk.ctx;
  c.fillStyle = '#fff'; poly(c, OVAL.map(P)); c.fill();
  c.fillStyle = c.strokeStyle = '#000'; c.lineJoin = 'round';
  for (const [list, wdt] of [[EYE_L, .05], [EYE_R, .05], [BROW_L, .05], [BROW_R, .05], [LIPS, .03], ...NOSTRILS.map(n => [n, .01])]) {
    c.lineWidth = wdt * W; poly(c, list.map(P)); c.fill(); c.stroke();
  }
  // Rand des Ovals etwas abschneiden (Haare, Hintergrund)
  c.lineWidth = 0.04 * W; poly(c, OVAL.map(P)); c.stroke();
  const md = c.getImageData(0, 0, W, H).data;

  const N = W * H, L = new Float32Array(N), A = new Float32Array(N), C = new Float32Array(N), mask = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const [l, aa, bb] = lab(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
    L[i] = l; A[i] = aa; C[i] = Math.hypot(aa, bb); mask[i] = md[i * 4] > 128 ? 1 : 0;
  }
  const inMask = [...mask.keys()].filter(i => mask[i]);
  const medA = pct(inMask.map(i => A[i]), .5), medC = pct(inMask.map(i => C[i]), .5);
  const Ls = inMask.map(i => L[i]), L90 = pct(Ls, .9), L99 = pct(Ls, .995);

  const L1 = blur(L, W, H, 1), L4 = blur(L, W, H, 4), L3 = blur(L, W, H, 3);
  // Fleck = dunkler als die Umgebung in allen Richtungen (Falten und Schatten sind nur quer dunkler)
  const R = 7, dirs = [1, W, W + 1, W - 1].map(d => d * R);
  const spot = (i) => Math.min(...dirs.map(d => ((L3[i + d] ?? L3[i]) + (L3[i - d] ?? L3[i])) / 2 - L3[i]));

  // Zonen für feine Linien: Stirn, Augenwinkel, unter den Augen, Nase-Mund
  const zn = canvas(W, H), z = zn.ctx; z.fillStyle = '#fff';
  const browY = Math.min(...[...BROW_L, ...BROW_R].map(i => P(i)[1]));
  z.fillRect(0, 0, W, browY - 0.02 * W);
  const dist = (i, j) => Math.hypot(P(i)[0] - P(j)[0], P(i)[1] - P(j)[1]);
  const eye = dist(33, 133);
  for (const [i, r, dy] of [[33, .9, 0], [263, .9, 0], [145, .8, .6], [374, .8, .6], [205, .7, 0], [425, .7, 0]]) {
    z.beginPath(); z.arc(P(i)[0], P(i)[1] + dy * eye, r * eye, 0, 7); z.fill();
  }
  const zd = z.getImageData(0, 0, W, H).data;

  const maps = {}, sums = {}, counts = {};
  for (const l of LAYERS) { maps[l.id] = new Float32Array(N); sums[l.id] = 0; counts[l.id] = 0; }
  for (const i of inMask) {
    const v = {
      red: clamp((A[i] - medA - 4) / 10),
      shine: C[i] < medC ? clamp((L[i] - L90) / Math.max(1, L99 - L90)) : 0,
      spots: clamp((spot(i) - 2) / 5),
      lines: zd[i * 4] > 128 ? clamp((L4[i] - L1[i] - 2) / 5) : -1,
    };
    for (const l of LAYERS) {
      if (v[l.id] < 0) continue;
      maps[l.id][i] = v[l.id]; sums[l.id] += v[l.id]; counts[l.id]++;
    }
  }
  const scores = LAYERS.map(l => {
    const f = sums[l.id] / Math.max(1, counts[l.id]);
    return { ...l, score: Math.round(Math.max(10, Math.min(99, 100 - f * l.k))) };
  });
  return { W, H, crop, scale: s, photo: photo.el, maps, mask, scores };
}

// ---------- Darstellung ----------
function showScores(scores) {
  const total = Math.round(scores.reduce((t, s) => t + s.score, 0) / scores.length);
  $('total').textContent = total;
  $('scores').innerHTML = scores.map(s => {
    const col = `rgb(${s.color})`;
    return `<div class="row"><div class="top"><span><i class="dot" style="background:${col}"></i>${s.name}</span><b>${s.score}</b></div>
      <div class="bar"><div style="width:${s.score}%;background:${col}"></div></div></div>`;
  }).join('') + '<p class="small">100 = sehr ebenmäßig, wenig sichtbar</p>';
}

function texture(a, layerIds) {
  const { W, H } = a, t = canvas(W, H);
  t.ctx.drawImage(a.photo, 0, 0);
  const d = t.ctx.getImageData(0, 0, W, H), p = d.data;
  for (let i = 0; i < W * H; i++) {
    let r = p[i * 4], g = p[i * 4 + 1], b = p[i * 4 + 2];
    if (layerIds.length) { // Foto etwas entsättigen, damit die Farben auffallen
      const y = 0.3 * r + 0.59 * g + 0.11 * b;
      r = y + (r - y) * .45; g = y + (g - y) * .45; b = y + (b - y) * .45;
    }
    for (const id of layerIds) {
      const v = a.maps[id][i];
      if (v <= 0) continue;
      const col = LAYERS.find(l => l.id === id).color, al = Math.min(1, v) * .85;
      r = r * (1 - al) + col[0] * al; g = g * (1 - al) + col[1] * al; b = b * (1 - al) + col[2] * al;
    }
    p[i * 4] = r; p[i * 4 + 1] = g; p[i * 4 + 2] = b;
  }
  t.ctx.putImageData(d, 0, 0);
  const tex = new THREE.CanvasTexture(t.el);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

let renderer;
function show3d(a, lm, img) {
  const el = $('view3d');
  const size = el.clientWidth;
  if (!renderer) renderer = new THREE.WebGLRenderer({ canvas: el, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(size, size, false);

  const iw = img.naturalWidth, ih = img.naturalHeight, S = a.crop.w;
  const pos = [], uv = [];
  for (const p of lm.slice(0, 468)) {
    const x = p.x * iw - a.crop.x, y = p.y * ih - a.crop.y;
    pos.push(x / S - .5, -(y / S) + a.crop.h / S / 2, -p.z * iw / S);
    uv.push(x / a.crop.w, 1 - y / a.crop.h);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex([...triangles(pos), ...[EYE_L, EYE_R, LIPS_IN].flatMap(r => fan(r, pos))]);
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({ roughness: .75, metalness: 0 });
  const mesh = new THREE.Mesh(geo, mat);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#000');
  scene.add(mesh, new THREE.AmbientLight('#fff', 1.6));
  const sun = new THREE.DirectionalLight('#fff', 1.6); sun.position.set(.3, .4, 1); scene.add(sun);

  const cam = new THREE.PerspectiveCamera(30, 1, .01, 10);
  cam.position.set(0, 0, 2.3);
  const ctl = new OrbitControls(cam, el);
  ctl.enablePan = false; ctl.minDistance = 1.4; ctl.maxDistance = 3.5;
  ctl.minAzimuthAngle = -1.1; ctl.maxAzimuthAngle = 1.1;
  ctl.minPolarAngle = 1.0; ctl.maxPolarAngle = 2.1;

  const views = [['all', 'Alle', LAYERS.map(l => l.id)], ...LAYERS.map(l => [l.id, l.name, [l.id]]), ['photo', 'Foto', []]];
  const cache = {};
  const tabs = $('tabs');
  tabs.innerHTML = '';
  for (const [id, name, ids] of views) {
    const b = document.createElement('button');
    const l = LAYERS.find(x => x.id === id);
    b.innerHTML = (l ? `<i class="dot" style="background:rgb(${l.color})"></i>` : '') + name;
    b.onclick = () => {
      tabs.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      mat.map = cache[id] ||= texture(a, ids); mat.needsUpdate = true;
    };
    tabs.append(b);
  }
  tabs.firstChild.click();

  renderer.setAnimationLoop(() => { ctl.update(); renderer.render(scene, cam); });
}

// Dreiecke aus den Kanten des MediaPipe-Gitters
function triangles(pos) {
  const adj = new Map();
  for (const { start, end } of FaceLandmarker.FACE_LANDMARKS_TESSELATION) {
    if (!adj.has(start)) adj.set(start, new Set());
    if (!adj.has(end)) adj.set(end, new Set());
    adj.get(start).add(end); adj.get(end).add(start);
  }
  const out = [];
  for (const [i, ni] of adj) for (const j of ni) if (j > i) for (const k of adj.get(j)) {
    if (k <= j || !ni.has(k)) continue;
    const cross = (pos[j*3] - pos[i*3]) * (pos[k*3+1] - pos[i*3+1]) - (pos[j*3+1] - pos[i*3+1]) * (pos[k*3] - pos[i*3]);
    out.push(...(cross > 0 ? [i, j, k] : [i, k, j]));
  }
  return out;
}

// Augen und Mund schließen (das Gitter hat dort Löcher)
function fan(ring, pos) {
  const out = [];
  for (let n = 1; n < ring.length - 1; n++) {
    const [i, j, k] = [ring[0], ring[n], ring[n + 1]];
    const cross = (pos[j*3] - pos[i*3]) * (pos[k*3+1] - pos[i*3+1]) - (pos[j*3+1] - pos[i*3+1]) * (pos[k*3] - pos[i*3]);
    out.push(...(cross > 0 ? [i, j, k] : [i, k, j]));
  }
  return out;
}

// ---------- Hilfen ----------
function canvas(w, h) {
  const el = document.createElement('canvas'); el.width = w; el.height = h;
  return { el, ctx: el.getContext('2d', { willReadFrequently: true }) };
}
function poly(c, pts) { c.beginPath(); pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath(); }
function clamp(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
function pct(arr, q) { const s = Float32Array.from(arr).sort(); return s[Math.floor(q * (s.length - 1))]; }
function lab(r, g, b) {
  const f = (v) => { v /= 255; return v > .04045 ? ((v + .055) / 1.055) ** 2.4 : v / 12.92; };
  r = f(r); g = f(g); b = f(b);
  const x = (r * .4124 + g * .3576 + b * .1805) / .9505, y = r * .2126 + g * .7152 + b * .0722, zz = (r * .0193 + g * .1192 + b * .9505) / 1.089;
  const h = (t) => t > .008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
  const fx = h(x), fy = h(y), fz = h(zz);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
function blur(src, w, h, r) { // zweifacher Kastenfilter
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
