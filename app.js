import { FaceLandmarker, FilesetResolver } from './vendor/mediapipe/vision_bundle.mjs';
import * as THREE from 'three';
import { OrbitControls } from './vendor/three/OrbitControls.js';
import { analyse, CATS, REGIONS, LEVELS, OVAL, EYE_L, EYE_R, LIPS_IN, canvas, poly } from './analysis.js';


const $ = (id) => document.getElementById(id);
const screens = ['scan', 'result', 'summary'];
const go = (id) => screens.forEach(x => { $(x).hidden = x !== id; });
let landmarker, live, files, stream, cat = null, busy = false;
const results = {}; // je Bereich: { a, lm, src }

// Bereichs-Knöpfe auf dem Kamera-Bildschirm
for (const c of CATS) {
  const b = document.createElement('button');
  b.textContent = c.name; b.dataset.id = c.id;
  b.onclick = () => { cat = c; markCats(); ready(); unlockSpeech(); };
  $('cats').append(b);
}
// Aufnehmen erst, wenn ein Bereich gewählt ist und die Kundin eingewilligt hat
function ready() { $('shoot').disabled = busy || !(cat && $('consent').checked); }
// Mit dem Haken startet die Analyse von selbst beim ersten offenen Bereich (Falten zuerst)
$('consent').onchange = () => {
  unlockSpeech();
  if ($('consent').checked && !cat) cat = CATS.find(c => !results[c.id]) || null;
  markCats(); ready();
};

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
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 3840 }, height: { ideal: 2160 } }, audio: false });
    $('video').srcObject = stream; await $('video').play();
    $('scanStatus').textContent = '';
    startGuide();
  } catch {
    stream = null; $('video').parentElement.hidden = true;
    $('scanStatus').textContent = 'Kamera nicht verfügbar. Beim Aufnehmen wird stattdessen ein Foto ausgewählt.';
  }
  cat = null; markCats(); ready(); go('scan');
}

$('shoot').onclick = async () => {
  if (!stream) return $('file').click();
  if (counting) return;
  busy = true; ready();
  for (const n of [3, 2, 1]) { $('count').textContent = n; await wait(1000); }
  $('count').textContent = '';
  await capture();
};

// Foto aufnehmen und auswerten
async function capture() {
  busy = true; ready();
  // Foto in voller Auflösung, wenn das Gerät es kann, sonst das Bild aus dem Video
  const v = $('video');
  let src = v, w = v.videoWidth, h = v.videoHeight;
  try {
    if ('ImageCapture' in window) {
      src = await createImageBitmap(await new ImageCapture(stream.getVideoTracks()[0]).takePhoto());
      w = src.width; h = src.height;
    }
  } catch { src = v; w = v.videoWidth; h = v.videoHeight; }
  const c = canvas(w, h);
  c.ctx.translate(w, 0); c.ctx.scale(-1, 1); // wie ein Spiegel, so wie auf dem Bildschirm
  c.ctx.drawImage(src, 0, 0, w, h);
  await analyseAndShow(c.el);
  busy = false; okSince = performance.now() + 3000; ready(); // kurze Pause, bevor es von selbst weitergeht
}

// ---------- Live-Hilfe beim Einrichten des Gesichts im Oval ----------
let okSince = 0, aligned = false, lastSaid = '', saidAt = 0;
async function startGuide() {
  try {
    live = await FaceLandmarker.createFromOptions(await getFiles(), {
      baseOptions: { modelAssetPath: './vendor/mediapipe/face_landmarker.task' }, runningMode: 'VIDEO', numFaces: 1,
    });
  } catch { return; } // ohne Live-Hilfe bleibt der Knopf „Aufnehmen“
  const tick = () => { try { guideStep(); } catch (e) { console.error(e); } setTimeout(tick, 150); };
  tick();
}
function guideStep() {
  const v = $('video');
  if ($('scan').hidden || busy || v.readyState < 2) return;
  const res = live.detectForVideo(v, performance.now());
  const msg = position(res.faceLandmarks[0]);
  aligned = !msg;
  $('guide').classList.toggle('ok', aligned);
  if (counting) return;
  if (!aligned) { okSince = 0; hint(msg, true); return; }
  if (!$('consent').checked) { okSince = 0; hint('Gut so. Bitte zuerst oben die Einwilligung bestätigen.'); return; }
  if (!cat) { okSince = 0; hint(''); return; }
  hint('Gut so. Bitte nicht bewegen.');
  okSince ||= performance.now();
  if (performance.now() - okSince > 800) countdown();
}
// Was muss die Kundin tun? Leer = alles passt. Das Bild ist gespiegelt wie ein Spiegel.
function position(lm) {
  if (!lm) return 'Bitte das Gesicht ins Oval bringen.';
  const v = $('video'), box = v.getBoundingClientRect(), g = $('guide').getBoundingClientRect();
  const sc = Math.max(box.width / v.videoWidth, box.height / v.videoHeight);
  const ox = (box.width - v.videoWidth * sc) / 2, oy = (box.height - v.videoHeight * sc) / 2;
  const X = (i) => box.width - (ox + lm[i].x * v.videoWidth * sc), Y = (i) => oy + lm[i].y * v.videoHeight * sc;
  const xs = OVAL.map(X), ys = OVAL.map(Y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const size = (Math.max(...ys) - Math.min(...ys)) / g.height;
  const gx = g.left - box.left + g.width / 2, gy = g.top - box.top + g.height / 2;
  if (size < .75) return 'Bitte etwas näher kommen.';
  if (size > 1.05) return 'Bitte etwas weiter weg.';
  if (cx < gx - .1 * g.width) return 'Bitte etwas nach rechts.';
  if (cx > gx + .1 * g.width) return 'Bitte etwas nach links.';
  if (cy < gy - .1 * g.height) return 'Bitte etwas tiefer.';
  if (cy > gy + .1 * g.height) return 'Bitte etwas höher.';
  const eL = (lm[33].x + lm[133].x) / 2, eR = (lm[263].x + lm[362].x) / 2, eyeDist = Math.hypot((eR - eL) * v.videoWidth, ((lm[263].y + lm[362].y) - (lm[33].y + lm[133].y)) / 2 * v.videoHeight);
  if (Math.abs((lm[1].x - (eL + eR) / 2) * v.videoWidth / eyeDist) > .09) return 'Bitte gerade in die Kamera schauen.';
  if (Math.abs(((lm[263].y + lm[362].y) - (lm[33].y + lm[133].y)) / 2 * v.videoHeight / eyeDist) > .1) return 'Bitte den Kopf gerade halten.';
  return '';
}
// Von selbst herunterzählen; bewegt sich die Kundin, wird abgebrochen
let counting = false;
async function countdown() {
  counting = true; say('Bitte nicht bewegen.');
  for (const n of [3, 2, 1]) {
    $('count').textContent = n;
    await wait(1000);
    if (!aligned || $('scan').hidden) { $('count').textContent = ''; counting = false; okSince = 0; return; }
  }
  $('count').textContent = ''; counting = false;
  hint(''); await capture();
}
function hint(text, speak) { $('hint').textContent = text; $('hint').hidden = !text; if (speak) say(text); }
// Ansage per Sprachausgabe des Geräts, dieselbe Ansage höchstens alle 5 Sekunden
let quietUntil = 0;
function say(text, important) { // wichtige Ansagen werden nicht von Positions-Hinweisen unterbrochen
  if (!('speechSynthesis' in window) || !text) return;
  if (important) quietUntil = performance.now() + 3000; else if (performance.now() < quietUntil) return;
  if (text === lastSaid && performance.now() - saidAt < 5000) return;
  lastSaid = text; saidAt = performance.now();
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text); u.lang = 'de-DE'; speechSynthesis.speak(u);
}
// Manche Handys sprechen erst nach einer ersten Berührung
function unlockSpeech() { if ('speechSynthesis' in window && !lastSaid) { lastSaid = ' '; speechSynthesis.speak(new SpeechSynthesisUtterance('')); } }
async function getFiles() { return files ||= await FilesetResolver.forVisionTasks('./vendor/mediapipe/wasm'); }
$('file').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (f) await analyseAndShow(await loadImage(f));
};

async function analyseAndShow(src) {
  $('scanStatus').textContent = `${cat.name} wird analysiert`;
  try {
    if (!landmarker) {
      landmarker = await FaceLandmarker.createFromOptions(await getFiles(), {
        baseOptions: { modelAssetPath: './vendor/mediapipe/face_landmarker.task' },
        runningMode: 'IMAGE', numFaces: 1,
      });
    }
    const res = landmarker.detect(src);
    if (!res.faceLandmarks.length) throw new Error('Kein Gesicht erkannt. Bitte gerade in die Kamera schauen und noch einmal aufnehmen.');
    const lm = res.faceLandmarks[0], a = analyse(src, lm);
    if (!a.ok) throw new Error(a.reason);
    results[cat.id] = { a, lm, src };
    $('scanStatus').textContent = '';
    advance();
  } catch (err) {
    console.error(err);
    $('scanStatus').textContent = err.message; say(err.message, true);
  }
  ready();
}

// Nach jedem Foto von selbst zum nächsten Bereich, am Ende die Auswertung
function advance() {
  const done = cat, next = CATS.find(c => !results[c.id]);
  cat = next || null; markCats();
  if (next) {
    const t = `${done.name} fertig. Jetzt ${next.name}.`;
    $('scanStatus').textContent = t; say(t, true);
  } else {
    say('Fertig. Hier ist die Auswertung.', true);
    showSummary(); go('summary');
  }
}

function showResult(c) {
  go('result');
  $('next').hidden = !CATS.some(x => !results[x.id]);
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
  $('regions').innerHTML = REGIONS.map((name, r) => s.regions[r] === null ? '' : `<div class="reg"><span>${name}</span>
    <div class="ov-row"><b>${s.regions[r].toFixed(1)}</b>${bar(s.regions[r])}</div></div>`).join('');
  $('viewNote').textContent = VIEW_NOTE[cat.id] || '';
  $('legend').innerHTML = LEVELS.map(([name, col], i) =>
    `<div class="lvl" style="background:${rgb(col)}"><span>${i + 1} ${name}</span><b>${s.levels[i]} %</b></div>`).join('');
  drawMap(a, s, $('map'));
}

// Kleine Gesichtskarte: jeder Bereich in der Farbe seiner Stufe, mit Zahl
function drawMap(a, s, el) {
  const { W, H } = a, big = canvas(W, H);
  big.ctx.fillStyle = '#5a5a5a'; poly(big.ctx, a.oval); big.ctx.fill();
  const d = big.ctx.getImageData(0, 0, W, H);
  for (let i = 0; i < W * H; i++) { const v = s.regions[a.region[i]]; if (a.region[i] >= 0 && v !== null) d.data.set([...levelColor(v), 255], i * 4); }
  big.ctx.putImageData(d, 0, 0);
  const sc = 150 / W;
  el.width = 150; el.height = Math.round(H * sc);
  const c = el.getContext('2d');
  c.drawImage(big.el, 0, 0, el.width, el.height);
  c.font = '600 11px system-ui'; c.fillStyle = '#1b1b1b'; c.textAlign = 'center'; c.textBaseline = 'middle';
  a.centers.forEach(([x, y], r) => s.regions[r] !== null && c.fillText(s.regions[r].toFixed(1), x * sc, y * sc));
}

// Ansichten wie bei Analysegeräten: Pigment braun, Durchblutung rot, Poren als Punkte in ihren Zonen
const VIEWS = { spots: ['mel', [238, 186, 140], [85, 32, 8]], red: ['hb', [252, 240, 240], [125, 0, 25]] };
const VIEW_NOTE = {
  spots: 'Pigment-Ansicht: je dunkler das Braun, desto mehr Pigment in der Haut.',
  red: 'Rötungs-Ansicht: je dunkler das Rot, desto stärker die Durchblutung.',
  pores: 'Poren-Ansicht: jeder Punkt eine sichtbare Pore. Gezählt wird in den umrandeten Zonen.',
};
function overlay(a, cat) {
  const { W, H } = a, t = canvas(W, H), d = t.ctx.createImageData(W, H), p = d.data;
  const m = a.maps[cat.id], view = VIEWS[cat.id];
  for (let i = 0; i < W * H; i++) {
    if (view ? !a.face[i] : a.region[i] < 0) continue;
    const v = m[i];
    let col, al;
    if (view) { // ganze Haut eingefärbt
      const [key, lo, hi] = view, f = a[key][i]; col = lo.map((x, k) => x + (hi[k] - x) * f); al = 1;
    } else if (cat.id === 'pores') { // Zonenrand
      const z = a.poreZone(a.region[i]), x = i % W;
      if (x < 1 || x >= W - 1 || [i - 1, i + 1, i - W, i + W, i - 2, i + 2, i - 2 * W, i + 2 * W].every(j => a.region[j] >= 0 && a.poreZone(a.region[j]) === z)) continue;
      if (!z) continue; col = [176, 140, 230]; al = 1;
    } else if (cat.id === 'texture') { // Relief der Hautoberfläche in Grau
      const g = Math.max(0, Math.min(255, 150 + a.hp[i] * 14)); col = [g, g, g]; al = .92;
    } else if (cat.id === 'wrinkles') {
      if (v < .12) continue; col = cat.color; al = Math.min(1, v * 1.8);
    } else {
      col = cat.color; al = Math.min(1, v * 1.1);
    }
    p[i * 4] = col[0]; p[i * 4 + 1] = col[1]; p[i * 4 + 2] = col[2]; p[i * 4 + 3] = al * 255;
  }
  t.ctx.putImageData(d, 0, 0);
  if (cat.id === 'pores') {
    t.ctx.fillStyle = `rgb(${cat.color})`;
    for (const i of a.pores) { t.ctx.beginPath(); t.ctx.arc(i % W, Math.floor(i / W), 2.2, 0, 7); t.ctx.fill(); }
  }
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
