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
const NOSTRILS = [64,98,97,2,326,327,294]; // Unterkante der Nase mit den Nasenlöchern

// Bereiche wie im Vorbild-Video. k = Empfindlichkeit für die Skala 1 bis 5
const CATS = [
  { id: 'wrinkles', name: 'Falten',         k: 9,  color: [150, 255, 60] },
  { id: 'texture',  name: 'Hautstruktur',   k: 5 },
  { id: 'red',      name: 'Rötungen',       k: 9,  color: [200, 25, 40] },
  { id: 'spots',    name: 'Pigmentflecken', k: 40, color: [120, 70, 35] },
];
const REGIONS = ['Stirn', 'Unter dem Auge links', 'Unter dem Auge rechts', 'Wange links', 'Wange rechts', 'Nase & Mund'];
const LEVELS = [
  ['sehr leicht', [46, 204, 113]], ['leicht', [126, 217, 87]], ['mittel', [201, 217, 74]],
  ['stark', [217, 144, 47]], ['sehr stark', [217, 68, 58]],
];

const $ = (id) => document.getElementById(id);
const screens = ['scan', 'result', 'summary'];
const go = (id) => screens.forEach(x => { $(x).hidden = x !== id; });
let landmarker, stream, cat = null;
const results = {}; // je Bereich: { a, lm, src }

// Bereichs-Knöpfe auf dem Kamera-Bildschirm
for (const c of CATS) {
  const b = document.createElement('button');
  b.textContent = c.name; b.dataset.id = c.id;
  b.onclick = () => { cat = c; markCats(); ready(); };
  $('cats').append(b);
}
// Aufnehmen erst, wenn ein Bereich gewählt ist und die Kundin eingewilligt hat
function ready() { $('shoot').disabled = !(cat && $('consent').checked); }
$('consent').onchange = ready;

function markCats() {
  for (const b of $('cats').children) {
    b.classList.toggle('on', cat?.id === b.dataset.id);
    b.classList.toggle('done', !!results[b.dataset.id]);
  }
  $('toSummary').hidden = !Object.keys(results).length;
}

// Kamera geht sofort beim Öffnen an
startCamera();
async function startCamera() {
  $('scanStatus').textContent = 'Kamera wird gestartet';
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false });
    $('video').srcObject = stream; await $('video').play();
    $('scanStatus').textContent = '';
  } catch {
    stream = null; $('video').parentElement.hidden = true;
    $('scanStatus').textContent = 'Kamera nicht verfügbar. Beim Aufnehmen wird stattdessen ein Foto ausgewählt.';
  }
  cat = null; markCats(); ready(); go('scan');
}

$('shoot').onclick = async () => {
  if (!stream) return $('file').click();
  $('shoot').disabled = true;
  for (const n of [3, 2, 1]) { $('count').textContent = n; await wait(1000); }
  $('count').textContent = '';
  const v = $('video'), c = canvas(v.videoWidth, v.videoHeight);
  c.ctx.translate(c.el.width, 0); c.ctx.scale(-1, 1); // wie ein Spiegel, so wie auf dem Bildschirm
  c.ctx.drawImage(v, 0, 0);
  await analyseAndShow(c.el);
};
$('file').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (f) await analyseAndShow(await loadImage(f));
};

async function analyseAndShow(src) {
  $('scanStatus').textContent = `${cat.name} wird analysiert`;
  try {
    if (!landmarker) {
      const files = await FilesetResolver.forVisionTasks('./vendor/mediapipe/wasm');
      landmarker = await FaceLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: './vendor/mediapipe/face_landmarker.task' },
        runningMode: 'IMAGE', numFaces: 1,
      });
    }
    const res = landmarker.detect(src);
    if (!res.faceLandmarks.length) throw new Error('Kein Gesicht erkannt. Bitte gerade in die Kamera schauen und noch einmal aufnehmen.');
    const lm = res.faceLandmarks[0];
    results[cat.id] = { a: analyse(src, lm), lm, src };
    $('scanStatus').textContent = '';
    showResult(cat);
  } catch (err) {
    console.error(err);
    $('scanStatus').textContent = err.message;
  }
  ready();
}

function showResult(c) {
  go('result');
  const r = results[c.id];
  showPanel(r.a, c);
  show(r.a, r.lm, r.src, c);
}

$('next').onclick = () => {
  const open = CATS.find(c => !results[c.id]);
  cat = open || null; markCats(); ready(); go('scan');
};
$('done').onclick = $('toSummary').onclick = () => { showSummary(); go('summary'); };
$('restart').onclick = () => {
  for (const k in results) delete results[k];
  cat = null; $('consent').checked = false; markCats(); ready(); $('scanStatus').textContent = '';
  go('scan');
};

function showSummary() {
  const list = $('sumList'); list.innerHTML = '';
  for (const c of CATS) {
    const r = results[c.id];
    const row = document.createElement('div'); row.className = 'sum';
    if (!r) {
      row.innerHTML = `<div><div class="name">${c.name}</div><span class="small">nicht gemessen</span></div>`;
    } else {
      const s = r.a.scores[c.id], map = document.createElement('canvas');
      drawMap(r.a, s, map);
      row.append(map);
      row.insertAdjacentHTML('beforeend', `<div style="flex:1"><div class="name">${c.name}</div>
        <div class="ov-row"><b>${s.overall.toFixed(1)}</b>${bar(s.overall)}</div></div>`);
      row.onclick = () => showResult(c);
    }
    list.append(row);
  }
}

const wait = (ms) => new Promise(r => setTimeout(r, ms));
function loadImage(file) {
  return new Promise((ok, fail) => {
    const img = new Image();
    img.onload = () => { // gespiegelt wie das Kamerabild, damit links und rechts gleich bleiben
      const c = canvas(img.naturalWidth, img.naturalHeight);
      c.ctx.translate(c.el.width, 0); c.ctx.scale(-1, 1); c.ctx.drawImage(img, 0, 0); ok(c.el);
    };
    img.onerror = () => fail(new Error('Das Foto konnte nicht geöffnet werden.'));
    img.src = URL.createObjectURL(file);
  });
}

// ---------- Analyse ----------
function analyse(img, lm) {
  const iw = img.width, ih = img.height;
  const xs = lm.map(p => p.x * iw), ys = lm.map(p => p.y * ih);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const m = 0.08 * (maxX - minX);
  const crop = { x: minX - m, y: minY - m, w: maxX - minX + 2 * m, h: maxY - minY + 2 * m };
  const W = 512, H = Math.round(W * crop.h / crop.w), s = W / crop.w, N = W * H;
  const P = (i) => [(xs[i] - crop.x) * s, (ys[i] - crop.y) * s];

  const photo = canvas(W, H);
  photo.ctx.drawImage(img, crop.x, crop.y, crop.w, crop.h, 0, 0, W, H);
  const px = photo.ctx.getImageData(0, 0, W, H).data;

  // Hautmaske: Gesichtsoval ohne Augen, Brauen, Lippen, Nasenlöcher und ohne Rand
  const mk = canvas(W, H), c = mk.ctx;
  c.fillStyle = '#fff'; poly(c, OVAL.map(P)); c.fill();
  c.fillStyle = c.strokeStyle = '#000'; c.lineJoin = 'round';
  for (const [list, wdt] of [[EYE_L, .05], [EYE_R, .05], [BROW_L, .05], [BROW_R, .05], [LIPS, .03]]) {
    c.lineWidth = wdt * W; poly(c, list.map(P)); c.fill(); c.stroke();
  }
  c.lineWidth = .04 * W; poly(c, OVAL.map(P)); c.stroke();
  c.lineWidth = .035 * W; c.beginPath(); NOSTRILS.map(P).forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.stroke();
  const md = c.getImageData(0, 0, W, H).data;

  const L = new Float32Array(N), A = new Float32Array(N), inMask = [];
  for (let i = 0; i < N; i++) {
    const [l, aa] = lab(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
    L[i] = l; A[i] = aa;
    if (md[i * 4] > 128) inMask.push(i);
  }
  const medA = pct(inMask.map(i => A[i]), .5);
  const L1 = blur(L, W, H, 1), L3 = blur(L, W, H, 3), L4 = blur(L, W, H, 4);
  const hp = new Float32Array(N); for (let i = 0; i < N; i++) hp[i] = L1[i] - L4[i];
  const rough = blur(hp.map(Math.abs), W, H, 3);
  // Fleck = dunkler als die Umgebung in allen Richtungen (Falten und Schatten sind nur quer dunkler)
  const R = 7, dirs = [1, W, W + 1, W - 1].map(d => d * R);
  const spot = (i) => Math.min(...dirs.map(d => ((L3[i + d] ?? L3[i]) + (L3[i - d] ?? L3[i])) / 2 - L3[i]));

  // Zonen, in denen Falten gesucht werden: Stirn, Augenpartie, Nase-Mund
  const zn = canvas(W, H), z = zn.ctx; z.fillStyle = '#fff';
  const browY = mean([...BROW_L, ...BROW_R].map(i => P(i)[1]));
  z.fillRect(0, 0, W, browY - 0.02 * W);
  const eye = Math.hypot(P(33)[0] - P(133)[0], P(33)[1] - P(133)[1]);
  for (const [i, r, dy] of [[33, .9, 0], [263, .9, 0], [145, .8, .6], [374, .8, .6], [205, .7, 0], [425, .7, 0]]) {
    z.beginPath(); z.arc(P(i)[0], P(i)[1] + dy * eye, r * eye, 0, 7); z.fill();
  }
  const zd = z.getImageData(0, 0, W, H).data;

  // Bereiche (Bild ist gespiegelt: links im Bild = links aus Sicht der Kundin)
  const eyeBottom = Math.max(P(145)[1], P(374)[1]), mid = P(168)[0];
  const nmL = Math.min(P(129)[0], P(61)[0]), nmR = Math.max(P(358)[0], P(291)[0]);
  const region = new Int8Array(N).fill(-1);
  for (const i of inMask) {
    const x = i % W, y = (i - x) / W;
    region[i] = y < browY ? 0
      : x > nmL && x < nmR ? 5
      : y < eyeBottom + 0.8 * eye ? (x < mid ? 1 : 2)
      : (x < mid ? 3 : 4);
  }

  const maps = {};
  for (const ct of CATS) maps[ct.id] = new Float32Array(N);
  for (const i of inMask) {
    maps.wrinkles[i] = zd[i * 4] > 128 ? clamp((L4[i] - L1[i] - 2) / 5) : 0;
    maps.texture[i] = clamp((rough[i] - 1.2) / 3);
    maps.spots[i] = clamp((spot(i) - 2) / 5);
    maps.red[i] = clamp((A[i] - medA - 4) / 10);
  }

  const scores = {};
  for (const ct of CATS) {
    const sum = new Float64Array(6), cnt = new Float64Array(6), lv = [0, 0, 0, 0, 0];
    let all = 0;
    for (const i of inMask) {
      const v = maps[ct.id][i];
      sum[region[i]] += v; cnt[region[i]]++; all += v;
      lv[Math.min(4, Math.floor(v * 5))]++;
    }
    const toScale = (f) => Math.round(Math.min(5, 1 + f * ct.k) * 10) / 10;
    scores[ct.id] = {
      overall: toScale(all / inMask.length),
      regions: REGIONS.map((_, r) => toScale(sum[r] / Math.max(1, cnt[r]))),
      levels: lv.map(n => Math.round(n / inMask.length * 100)),
    };
  }

  // Mittelpunkte der Bereiche für die Zahlen auf der kleinen Gesichtskarte
  const cx = new Float64Array(6), cy = new Float64Array(6), cn = new Float64Array(6);
  for (const i of inMask) { const r = region[i]; cx[r] += i % W; cy[r] += Math.floor(i / W); cn[r]++; }
  const centers = REGIONS.map((_, r) => [cx[r] / cn[r], cy[r] / cn[r]]);

  return { W, H, crop, photo: photo.el, maps, hp, region, scores, centers, oval: OVAL.map(P) };
}

// ---------- Anzeige ----------
function levelColor(v) { // v auf der Skala 1 bis 5
  const t = Math.min(3.999, Math.max(0, v - 1)), i = Math.floor(t), f = t - i;
  const [a, b] = [LEVELS[i][1], LEVELS[i + 1][1]];
  return a.map((x, k) => Math.round(x + (b[k] - x) * f));
}
const rgb = (c) => `rgb(${c})`;

function bar(v) {
  return `<div class="bar5"><div style="width:${v / 5 * 100}%;background:linear-gradient(90deg,${rgb(LEVELS[0][1])},${rgb(levelColor(v))})"></div><span>5</span></div>`;
}

function showPanel(a, cat) {
  const s = a.scores[cat.id];
  $('overall').innerHTML = `<div class="ov-top"><span>${cat.name} · Gesamt</span></div>
    <div class="ov-row"><b>${s.overall.toFixed(1)}</b>${bar(s.overall)}</div>`;
  $('overall').style.borderColor = rgb(levelColor(s.overall));
  $('regions').innerHTML = REGIONS.map((name, r) => `<div class="reg"><span>${name}</span>
    <div class="ov-row"><b>${s.regions[r].toFixed(1)}</b>${bar(s.regions[r])}</div></div>`).join('');
  $('legend').innerHTML = LEVELS.map(([name, col], i) =>
    `<div class="lvl" style="background:${rgb(col)}"><span>${i + 1} ${name}</span><b>${s.levels[i]} %</b></div>`).join('');
  drawMap(a, s, $('map'));
}

// Kleine Gesichtskarte: jeder Bereich in der Farbe seiner Stufe, mit Zahl
function drawMap(a, s, el) {
  const { W, H } = a, big = canvas(W, H);
  big.ctx.fillStyle = '#5a5a5a'; poly(big.ctx, a.oval); big.ctx.fill();
  const d = big.ctx.getImageData(0, 0, W, H);
  for (let i = 0; i < W * H; i++) if (a.region[i] >= 0) d.data.set([...levelColor(s.regions[a.region[i]]), 255], i * 4);
  big.ctx.putImageData(d, 0, 0);
  const sc = 150 / W;
  el.width = 150; el.height = Math.round(H * sc);
  const c = el.getContext('2d');
  c.drawImage(big.el, 0, 0, el.width, el.height);
  c.font = '600 11px system-ui'; c.fillStyle = '#1b1b1b'; c.textAlign = 'center'; c.textBaseline = 'middle';
  a.centers.forEach(([x, y], r) => c.fillText(s.regions[r].toFixed(1), x * sc, y * sc));
}

function overlay(a, cat) {
  const { W, H } = a, t = canvas(W, H), d = t.ctx.createImageData(W, H), p = d.data;
  const m = a.maps[cat.id];
  for (let i = 0; i < W * H; i++) {
    if (a.region[i] < 0) continue;
    const v = m[i];
    let col, al;
    if (cat.id === 'texture') { // Relief der Hautoberfläche in Grau
      const g = Math.max(0, Math.min(255, 150 + a.hp[i] * 14)); col = [g, g, g]; al = .92;
    } else if (cat.id === 'wrinkles') {
      if (v < .12) continue; col = cat.color; al = Math.min(1, v * 1.8);
    } else {
      col = cat.color; al = Math.min(1, v * 1.1);
    }
    p[i * 4] = col[0]; p[i * 4 + 1] = col[1]; p[i * 4 + 2] = col[2]; p[i * 4 + 3] = al * 255;
  }
  t.ctx.putImageData(d, 0, 0);
  return tex(t.el);
}
function tex(el) { const t = new THREE.CanvasTexture(el); t.colorSpace = THREE.SRGBColorSpace; return t; }

let renderer, controls;
function show(a, lm, img, cat) {
  const el = $('view3d');
  const size = el.clientWidth;
  if (!renderer) renderer = new THREE.WebGLRenderer({ canvas: el, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(size, size, false);

  const iw = img.width, ih = img.height, S = a.crop.w;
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

  const base = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex(a.photo), roughness: .75 }));
  const layerMat = new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false, roughness: .75,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const layer = new THREE.Mesh(geo, layerMat);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#000');
  scene.add(base, layer, new THREE.AmbientLight('#fff', 1.6));
  const sun = new THREE.DirectionalLight('#fff', 1.6); sun.position.set(.3, .4, 1); scene.add(sun);

  const cam = new THREE.PerspectiveCamera(30, 1, .01, 10);
  cam.position.set(0, 0, 2.3);
  controls?.dispose();
  const ctl = controls = new OrbitControls(cam, el);
  ctl.enablePan = false; ctl.minDistance = 1.4; ctl.maxDistance = 3.5;
  ctl.minAzimuthAngle = -1.1; ctl.maxAzimuthAngle = 1.1;
  ctl.minPolarAngle = 1.0; ctl.maxPolarAngle = 2.1;

  $('opacity').oninput = (e) => { layerMat.opacity = e.target.value / 100; };
  layerMat.opacity = $('opacity').value / 100;

  layerMat.map = overlay(a, cat);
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
    if (k > j && ni.has(k)) out.push(...orient(i, j, k, pos));
  }
  return out;
}
// Augen und Mund schließen (das Gitter hat dort Löcher)
function fan(ring, pos) {
  const out = [];
  for (let n = 1; n < ring.length - 1; n++) out.push(...orient(ring[0], ring[n], ring[n + 1], pos));
  return out;
}
function orient(i, j, k, pos) {
  const cross = (pos[j*3] - pos[i*3]) * (pos[k*3+1] - pos[i*3+1]) - (pos[j*3+1] - pos[i*3+1]) * (pos[k*3] - pos[i*3]);
  return cross > 0 ? [i, j, k] : [i, k, j];
}

// ---------- Hilfen ----------
function canvas(w, h) {
  const el = document.createElement('canvas'); el.width = w; el.height = h;
  return { el, ctx: el.getContext('2d', { willReadFrequently: true }) };
}
function poly(c, pts) { c.beginPath(); pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath(); }
function clamp(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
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
