
(() => {
'use strict';
// Snapshot of this file, taken before anything changes, so a shareable copy can be written later.
// Anything a browser extension has slipped into the page is left out.
const SOURCE = (() => {
  const d = document.documentElement.cloneNode(true), ours = /^(main|panel|photo|menu|clearDlg|whereDlg|note|toast|pdfworker|pdfwasm|embedded)$/;
  for (const a of [...d.attributes]) if (a.name !== 'lang') d.removeAttribute(a.name);
  for (const c of [...d.children]) if (!/^(HEAD|BODY)$/.test(c.tagName)) c.remove();
  const body = d.querySelector('body'); for (const a of [...body.attributes]) body.removeAttribute(a.name);
  let css = 0;
  for (const c of [...d.querySelector('head').children]) if (!(/^(META|TITLE)$/.test(c.tagName) || (c.tagName === 'LINK' && c.rel === 'icon' && c.href.startsWith('data:image/svg+xml')) || (c.tagName === 'STYLE' && c.textContent.includes('color-scheme: dark') && !css++))) c.remove();
  for (const c of [...body.children]) if (!(ours.test(c.id) || /^(HEADER|FOOTER)$/.test(c.tagName) || (c.tagName === 'SCRIPT' && !c.src && !c.id && !c.attributes.length))) c.remove();
  return '<!DOCTYPE html>\n' + d.outerHTML;
})();
const $ = id => document.getElementById(id);
pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([$('pdfworker').textContent], { type: 'text/javascript' }));
const newWorker = () => new Worker(pdfjsLib.GlobalWorkerOptions.workerSrc);
// Decoders for JPEG 2000 and JBIG2 pictures travel inside this file, since nothing may be fetched from disk.
const WASM = (() => { try { return JSON.parse($('pdfwasm').textContent); } catch (e) { return {}; } })();
class InsideData { constructor() {} async fetch({ kind, filename }) { const b = kind === 'wasmUrl' && Object.prototype.hasOwnProperty.call(WASM, filename) && WASM[filename]; if (!b) throw new Error('Not built in: ' + filename); return fromB64(b); } }
// Every PDF is drawn here, on this page's own canvases, so that LuxFolio can find the pictures on it.
const PDFOPT = { isEvalSupported: false, disableWorkerRendering: true, useWorkerFetch: false, BinaryDataFactory: InsideData, wasmUrl: 'inside/', iccUrl: 'inside/', enableScripting: false };
let pdfWorker = null;
try { pdfWorker = new pdfjsLib.PDFWorker({ port: newWorker() }); } catch (e) { pdfWorker = null; }

const EFFECTS = { auto: 'Slide in from nearest edge', left: 'Slide in from left', right: 'Slide in from right',
  top: 'Slide in from top', bottom: 'Slide in from bottom', fade: 'Fade in', zoom: 'Zoom in', none: "Don't animate" };
const MIN_AREA = 0.012, MAX_AREA = 0.9;   // a "picture" covers 1.2%–90% of the page

let pdf = null, pdfBytes = null, fileName = '', storeKey = '', docTitle = '';
let cover = false;   // true only inside the Guide, which is a second, separate LuxFolio that records nothing
let shared = false, pageAspect = 0.707, pageW = 0, pageH = 0;
let flip = null, book = [], renderGen = 0;
let settings;
let editMode = false, selected = null;   // selected = {n, idx}

var animBase;   // what PDFs that have not been edited start with, if you have chosen it: { at, effect, duration, stagger }
const STD = { effect: 'auto', duration: 1.0, stagger: 0.25 };
function defaults() { const b = animBase && animBase.effect ? animBase : STD; return { enabled: true, effect: b.effect, duration: b.duration, stagger: b.stagger, pics: {} }; }
settings = defaults();
const key = (n, i) => n + ':' + i;
const effectFor = (n, i) => (settings.pics[key(n, i)] || {}).effect || settings.effect;
const animates = (n, i) => settings.enabled && effectFor(n, i) !== 'none';
const videoOf = (n, i) => (settings.pics[key(n, i)] || {}).video || null;
const slidesOf = (n, i) => (settings.pics[key(n, i)] || {}).slides || null;
const lifted = (n, i) => animates(n, i) || !!videoOf(n, i) || !!slidesOf(n, i);   // drawn on its own layer, not baked into the page
const slideURLs = new Map();   // picture key -> [image URLs] (not counting the original picture)

// ---------- video clips: kept in the browser's own storage so they survive closing the viewer ----------
const vidURLs = new Map();   // picture key -> playable URL
let idbP = null;
function idb() {
  if (!idbP) idbP = new Promise((res, rej) => { const r = indexedDB.open('flipbookVideos', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('v'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  return idbP;
}
async function idbDo(mode, fn) { const db = await idb(); return new Promise((res, rej) => {
  const tx = db.transaction('v', mode), q = fn(tx.objectStore('v')); tx.oncomplete = () => res(q && q.result); tx.onerror = tx.onabort = () => rej(tx.error); }); }
const vkey = k => storeKey + splitKey(split) + '|' + k;
async function videoURL(k) {
  if (vidURLs.has(k)) return vidURLs.get(k);
  if (shared) return null;
  try { const b = await idbDo('readonly', s => s.get(vkey(k))); if (b) { const u = URL.createObjectURL(b); vidURLs.set(k, u); return u; } } catch (e) {}
  return mediaLink(k, '');
}
function forgetVideoURLs() {
  vidURLs.forEach(u => URL.revokeObjectURL(u)); vidURLs.clear();
  slideURLs.forEach(a => a.forEach(u => URL.revokeObjectURL(u))); slideURLs.clear();
}
async function slideImageURLs(k, count) {
  if (slideURLs.has(k)) return slideURLs.get(k);
  if (shared) return [];
  const out = [];
  try { for (let i = 0; i < count; i++) { const b = await idbDo('readonly', s => s.get(vkey(k) + '#s' + i)); const u = b ? URL.createObjectURL(b) : mediaLink(k, '#s' + i); if (u) out.push(u); } } catch (e) {}
  slideURLs.set(k, out);
  return out;
}
async function deleteSlides(k, count) {
  if (slideURLs.has(k)) { slideURLs.get(k).forEach(u => URL.revokeObjectURL(u)); slideURLs.delete(k); }
  try { for (let i = 0; i < (count || 0); i++) await setMedia(vkey(k) + '#s' + i, null); } catch (e) {}
}
// ---------- slideshow reel ----------
function buildReel(sp, canvas, urls, cfg) {
  const reel = document.createElement('div'); reel.className = 'reel';
  const items = [canvas, ...urls.map(u => { const im = new Image(); im.src = u; im.draggable = false; return im; })].map((node, j) => {
    const d = document.createElement('div'); d.className = 'slide'; d.appendChild(node);
    d.style.transform = j ? 'translateX(100%)' : 'none'; d.style.opacity = j ? 0 : 1;
    const link = (cfg.links || [])[j];
    if (link) { d.classList.add('link'); d.title = 'Go to page ' + link; d.addEventListener('click', e => { e.stopPropagation(); goToPdfPage(link); }); }
    reel.appendChild(d); return d;
  });
  const R = { el: reel, items, i: 0, cfg, timer: null, hover: false };
  const stop = e => e.stopPropagation();
  ['mousedown', 'touchstart', 'pointerdown'].forEach(ev => reel.addEventListener(ev, stop));
  if (items.length > 1) {
    const mk = (cls, txt, dir) => { const b = document.createElement('button'); b.className = 'rarrow ' + cls; b.textContent = txt; b.setAttribute('aria-label', dir < 0 ? 'Previous picture' : 'Next picture');
      b.addEventListener('click', e => { e.stopPropagation(); reelShow(R, R.i + dir, dir); reelStart(R); }); reel.appendChild(b); };
    mk('l', '‹', -1); mk('r', '›', 1);
    const dots = document.createElement('div'); dots.className = 'rdots';
    dots.innerHTML = items.map((_, j) => '<i' + (j ? '' : ' class="on"') + '></i>').join(''); reel.appendChild(dots); R.dots = dots;
  }
  reel.addEventListener('mouseenter', () => { R.hover = true; });
  reel.addEventListener('mouseleave', () => { R.hover = false; });
  sp.reel = R; reel._R = R;
  return reel;
}
function reelShow(R, j, dir) {
  const n = R.items.length; j = ((j % n) + n) % n; if (j === R.i) return;
  const prev = R.items[R.i], next = R.items[j], fade = R.cfg.transition === 'fade';
  next.style.transition = 'none'; next.style.zIndex = 2; prev.style.zIndex = 1;
  next.style.transform = fade ? 'none' : `translateX(${dir * 100}%)`; next.style.opacity = fade ? 0 : 1;
  void next.offsetWidth;
  const ease = 'cubic-bezier(.45,.05,.25,1)';
  next.style.transition = fade ? 'opacity .9s ease' : `transform .8s ${ease}`;
  prev.style.transition = fade ? 'opacity .9s ease' : `transform .8s ${ease}`;
  next.style.transform = 'none'; next.style.opacity = 1;
  if (fade) prev.style.opacity = 0; else prev.style.transform = `translateX(${-dir * 100}%)`;
  R.i = j;
  if (R.dots) [...R.dots.children].forEach((d, k) => d.classList.toggle('on', k === j));
}
function reelStart(R) {
  clearInterval(R.timer);
  if (R.items.length < 2) return;
  R.timer = setInterval(() => { if (!R.hover) reelShow(R, R.i + 1, 1); }, Math.max(1, +R.cfg.every || 3) * 1000);
}
function reelStop(R) {
  clearInterval(R.timer); R.timer = null;
  R.items.forEach((d, j) => { d.style.transition = 'none'; d.style.transform = j ? 'translateX(100%)' : 'none'; d.style.opacity = j ? 0 : 1; d.style.zIndex = ''; });
  R.i = 0; if (R.dots) [...R.dots.children].forEach((d, k) => d.classList.toggle('on', k === 0));
}
// ---------- 360° panoramas ----------
// A panorama is kept the same way as a video, with pano set. It is drawn with WebGL, by working out for every dot on the
// screen which way it looks and reading that spot from the picture. If that can't be done, the still picture stays on the page.
const PVERT = '#version 300 es\nin vec2 p; out vec2 q; void main() { q = p; gl_Position = vec4(p, 0., 1.); }';
const PFRAG = `#version 300 es
precision highp float; in vec2 q; out vec4 o; uniform sampler2D t; uniform vec2 a, v; uniform float z;
void main() {
  vec3 d = normalize(vec3(q.x * z * a.x, q.y * z * a.y, -1.));
  float cp = cos(v.y), sp = sin(v.y); d = vec3(d.x, d.y * cp - d.z * sp, d.y * sp + d.z * cp);
  vec2 u = vec2(atan(d.x, -d.z) / 6.283185307 + .5 + v.x, .5 - asin(clamp(d.y, -1., 1.)) / 3.141592654);
  vec2 dx = dFdx(u), dy = dFdy(u); dx.x -= floor(dx.x + .5); dy.x -= floor(dy.x + .5);
  o = vec4(textureGrad(t, u, dx, dy).rgb, 1.);
}`;
const calm = () => !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
function buildPano(url, cfg, big) {
  const el = document.createElement('div'); el.className = 'pano' + (big ? ' big' : ''); el.tabIndex = big ? -1 : 0;
  el.setAttribute('role', 'img'); el.setAttribute('aria-label', '360° panorama. Drag to look around.');
  const V = { el, yaw: (+cfg.yaw || 0) / 360, pitch: 0, fov: 75, run: 0 }, home = V.yaw;
  let gl = null, cv = null, U = null, raf = 0, last = 0, held = null, touched = false, dirty = true, ro = null;
  const spin = () => cfg.spin !== false && !touched && !calm();
  function frame(now) {
    if (!gl) return; raf = 0;
    if (spin()) { V.yaw += Math.min(100, last ? now - last : 0) / 1000 * 4 / 360; dirty = true; } last = now;
    if (dirty) {
      dirty = false; const W = cv.width, H = cv.height, m = Math.max(W, H);
      gl.viewport(0, 0, W, H); gl.uniform2f(U.a, W / m, H / m); gl.uniform2f(U.v, V.yaw, V.pitch); gl.uniform1f(U.z, Math.tan(V.fov * Math.PI / 360)); gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    if (spin()) raf = requestAnimationFrame(frame);
  }
  const draw = () => { dirty = true; if (gl && !raf) { last = 0; raf = requestAnimationFrame(frame); } };
  function look(dx, dy) { touched = true; el.classList.add('used'); V.yaw += dx; V.pitch = Math.max(-1.45, Math.min(1.45, V.pitch + dy)); draw(); }
  V.zoom = f => { touched = true; V.fov = Math.max(30, Math.min(100, V.fov * f)); draw(); };
  V.start = async () => {
    if (gl) return; const run = ++V.run; let im, bmp;
    try {
      im = new Image(); im.src = url; await im.decode(); if (run !== V.run) return;
      const c = document.createElement('canvas'), g = c.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: false }); if (!g) return;
      const w = Math.min(im.naturalWidth, big ? 8192 : 4096, g.getParameter(g.MAX_TEXTURE_SIZE));
      bmp = await createImageBitmap(im, { resizeWidth: w, resizeHeight: Math.round(w / 2), resizeQuality: 'high' }); if (run !== V.run) { bmp.close(); return; }
      const sh = (k, s) => { const o = g.createShader(k); g.shaderSource(o, s); g.compileShader(o); if (!g.getShaderParameter(o, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(o)); return o; };
      const pr = g.createProgram(); g.attachShader(pr, sh(g.VERTEX_SHADER, PVERT)); g.attachShader(pr, sh(g.FRAGMENT_SHADER, PFRAG)); g.linkProgram(pr); if (!g.getProgramParameter(pr, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(pr)); g.useProgram(pr);
      g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW); const at = g.getAttribLocation(pr, 'p'); g.enableVertexAttribArray(at); g.vertexAttribPointer(at, 2, g.FLOAT, false, 0, 0);
      g.bindTexture(g.TEXTURE_2D, g.createTexture()); g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, bmp); g.generateMipmap(g.TEXTURE_2D);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.REPEAT); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE); bmp.close(); bmp = null;
      U = { a: g.getUniformLocation(pr, 'a'), v: g.getUniformLocation(pr, 'v'), z: g.getUniformLocation(pr, 'z') }; gl = g; cv = c; el.prepend(c);
      const size = () => { const k = Math.min(2, window.devicePixelRatio || 1), W = Math.max(2, Math.round(el.clientWidth * k)), H = Math.max(2, Math.round(el.clientHeight * k)); if (c.width !== W || c.height !== H) { c.width = W; c.height = H; draw(); } };
      ro = new ResizeObserver(size); ro.observe(el); size(); draw(); el.classList.add('ready');
      c.addEventListener('webglcontextlost', () => { if (gl === g) V.stop(); });
    } catch (e) { console.error(e); if (bmp) try { bmp.close(); } catch (x) {} }
  };
  V.stop = () => {
    V.run++; cancelAnimationFrame(raf); raf = 0; if (ro) ro.disconnect(); ro = null; el.classList.remove('ready', 'used'); const g = gl; gl = null;
    if (g) { const x = g.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); } if (cv) cv.remove(); cv = null; touched = false; held = null; V.yaw = home; V.pitch = 0; V.fov = 75;
  };
  for (const ev of ['mousedown', 'touchstart', 'click']) el.addEventListener(ev, e => e.stopPropagation());   // looking around must not turn the page
  el.addEventListener('pointerdown', e => { if (e.button || e.target.closest('button')) return; if (!big) e.stopPropagation(); held = { id: e.pointerId, x: e.clientX, y: e.clientY }; try { el.setPointerCapture(e.pointerId); } catch (x) {} el.classList.add('held'); });
  el.addEventListener('pointermove', e => { if (!held || e.pointerId !== held.id) return; const r = el.getBoundingClientRect(), k = V.fov / Math.max(r.width, r.height); look(-(e.clientX - held.x) * k / 360, (e.clientY - held.y) * k * Math.PI / 180); held.x = e.clientX; held.y = e.clientY; });
  for (const ev of ['pointerup', 'pointercancel']) el.addEventListener(ev, () => { held = null; el.classList.remove('held'); });
  if (!big) el.addEventListener('keydown', e => { const m = { ArrowLeft: [-.03, 0], ArrowRight: [.03, 0], ArrowUp: [0, .12], ArrowDown: [0, -.12] }[e.key]; if (m) { e.preventDefault(); e.stopPropagation(); look(...m); } });
  const tag = document.createElement('span'); tag.className = 'ptag'; tag.textContent = '360° · drag to look around'; el.appendChild(tag);
  return V;
}
// A panorama from a drone or a phone says where it was taken. That is left out of a copy made for other people.
// Only web pages and email: a PDF can point a link at programs and files on the computer too.
function safeUrl(u) { try { const x = new URL(String(u || '')); return ['http:', 'https:', 'mailto:'].includes(x.protocol) ? x.href : null; } catch (e) { return null; } }
// A copy of a picture without where or when it was taken. A JPG keeps its own data and loses only the extras
// (EXIF, XMP, IPTC, comments, and any further pictures after the end). Anything else, or a JPG that cannot be
// read for certain, is drawn afresh, which keeps nothing but the picture. Null if neither works.
const rateOf = k => !k ? 0 : k === storeKey && docPriv && privRate !== null ? privRate : rates[k] || 0;
const sayStars = n => n + ' star' + (n === 1 ? '' : 's');
function setRate(k, n) {
  if (!k || shared) return; n = Math.max(0, Math.min(5, n | 0));
  const hush = docPriv && k === storeKey;
  if (hush) privRate = n; else { freshRates(); if (n) rates[k] = n; else delete rates[k]; keepRates(); if (nb.i) listsChanged(1500); }
  paintRates(k); toast((n ? '★'.repeat(n) + '  Rated ' + sayStars(n) : 'Rating cleared') + (hush ? ', just for now: private reading keeps nothing' : ''));
}
// A row of five stars that rates the PDF with key k() when clicked. Pointing along it lights the stars up to the one pointed at.
function starRow(row, k, title) {
  row.innerHTML = ''; row.setAttribute('role', 'group'); row.setAttribute('aria-label', 'Rating' + (title ? ': ' + title : ''));
  for (let i = 1; i <= 5; i++) {
    const b = document.createElement('button'); b.className = 'rs'; b.innerHTML = RSTAR; b.dataset.n = i; b.title = 'Rate ' + sayStars(i) + ' (' + i + ')';
    b.setAttribute('aria-label', 'Rate ' + sayStars(i)); b.onclick = e => { e.stopPropagation(); const key = k(); setRate(key, rateOf(key) === i ? 0 : i); b.blur(); };
    b.onmouseenter = () => { for (const c of row.children) c.classList.toggle('hov', +c.dataset.n <= i); };
    row.append(b);
  }
  row.onmouseleave = () => { for (const c of row.children) c.classList.remove('hov'); };
  paintRow(row, rateOf(k()));
}
function paintRow(row, n) { row.classList.toggle('rated', n > 0); for (const c of row.children) { const on = +c.dataset.n <= n; c.classList.toggle('on', on); c.setAttribute('aria-pressed', +c.dataset.n === n); } }
function paintRatesAll() { for (const r of document.querySelectorAll('.rcard .rate')) paintRow(r, rateOf(r.parentNode.dataset.key)); if (storeKey) paintRow($('rateBar'), rateOf(storeKey)); if (rateOn() || $('libSort').value === 'rate') drawLibSoon(); }
function paintRates(k) {
  for (const r of document.querySelectorAll('.rcard .rate')) if (r.parentNode.dataset.key === k) paintRow(r, rateOf(k));
  if (k === storeKey) paintRow($('rateBar'), rateOf(k));
}
function cardRate(card, key, title) { card.dataset.key = key; const r = document.createElement('div'); r.className = 'rate'; starRow(r, () => key, title); card.append(r); }
// Whether a JPEG's EXIF says it must be turned to be seen the right way up (orientation other than 1)
function turned(b, s, end) {
  if (end - s < 14 || b[s] !== 0x45 || b[s + 1] !== 0x78 || b[s + 2] !== 0x69 || b[s + 3] !== 0x66) return false;   // "Exif"
  const t = s + 6, le = b[t] === 0x49, u16 = o => le ? b[o] | b[o + 1] << 8 : b[o] << 8 | b[o + 1], u32 = o => le ? (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0 : (b[o] << 24 | b[o + 1] << 16 | b[o + 2] << 8 | b[o + 3]) >>> 0;
  if (t + 8 > end) return false; const ifd = t + u32(t + 4); if (ifd + 2 > end) return false;
  const n = u16(ifd); for (let i = 0; i < n; i++) { const e = ifd + 2 + i * 12; if (e + 12 > end) return false; if (u16(e) === 0x0112) { const v = u16(e + 8); return v > 1 && v <= 8; } }
  return false;
}
async function plainJpeg(blob) {
  const b = new Uint8Array(await blob.arrayBuffer());
  const redraw = async () => {
    try {
      const bm = await createImageBitmap(blob), c = document.createElement('canvas'); c.width = bm.width; c.height = bm.height; c.getContext('2d').drawImage(bm, 0, 0); bm.close();
      const type = blob.type === 'image/png' || blob.type === 'image/webp' ? blob.type : 'image/jpeg';
      const out = await new Promise(ok => c.toBlob(ok, type, .92)); c.width = 0; return out;
    } catch (e) { console.error(e); return null; }
  };
  if (b[0] !== 0xff || b[1] !== 0xd8) return redraw();
  const keep = [b.subarray(0, 2)]; let i = 2;
  for (;;) {
    if (i >= b.length || b[i] !== 0xff) return redraw();
    let j = i; while (j < b.length && b[j] === 0xff) j++;   // fill bytes before a marker
    if (j >= b.length) return redraw();
    const t = b[j];
    if (t === 0x01 || (t >= 0xd0 && t <= 0xd7)) { i = j + 1; continue; }   // markers with nothing after them
    if (t === 0xd9) return redraw();
    if (j + 2 >= b.length) return redraw();
    const n = b[j + 1] << 8 | b[j + 2]; if (n < 2 || j + 1 + n > b.length) return redraw();
    if (t === 0xda) {   // the picture itself, up to its end marker; anything after that is left behind
      let e = j + 1 + n; while (e + 1 < b.length && !(b[e] === 0xff && b[e + 1] === 0xd9)) e++;
      if (e + 1 >= b.length) return redraw();
      keep.push(b.subarray(j - 1, e + 2)); break;
    }
    if (t === 0xe1 && turned(b, j + 3, j + 1 + n)) return redraw();   // drawing it turns it the right way up
    const mpf = t === 0xe2 && n >= 6 && b[j + 3] === 0x4d && b[j + 4] === 0x50 && b[j + 5] === 0x46;   // points at the pictures left behind
    if (!(t === 0xe1 || t === 0xed || t === 0xfe || mpf)) keep.push(new Uint8Array([0xff]), b.subarray(j, j + 1 + n));
    i = j + 1 + n;
  }
  return new Blob(keep, { type: 'image/jpeg' });
}

function stopVideos(P) { if (P && P.sprites) P.sprites.forEach(s => { clearTimeout(s.vt); if (s.pano) s.pano.stop(); if (s.video) { s.video.pause(); } if (s.reel) reelStop(s.reel); }); }

function toast(msg, ms) { const t = $('toast'); t.textContent = msg; t.style.opacity = 1; clearTimeout(t._h); t._h = setTimeout(() => t.style.opacity = 0, ms || Math.max(2600, msg.length * 55)); }
function showProgress(text, f) { $('progress').style.display = 'block'; $('progressText').textContent = text; $('progressBar').style.width = Math.round((f || 0) * 100) + '%'; }
function hideProgress() { $('progress').style.display = 'none'; }
let finish = 'glossy';
try { finish = localStorage.getItem('fbanim:finish') || 'glossy'; } catch (e) {}
function setFinish(f, keep) {
  finish = f === 'matte' ? 'matte' : 'glossy';
  document.body.classList.toggle('glossy', finish === 'glossy');
  document.querySelectorAll('[data-fin]').forEach(b => { b.classList.toggle('on', b.dataset.fin === finish); b.setAttribute('aria-pressed', b.dataset.fin === finish); });
  if (keep !== false && !shared) { try { localStorage.setItem('fbanim:finish', finish); } catch (e) {} }
}
// Book: stiff covers that swing open. Magazine: soft covers that turn like every other page.
// What PDFs that have not been opened before start with is chosen on the opening screen. After that each PDF keeps its own.
var defLook = { b: 'magazine', c: 'auto', g: 'plain', p: 'a' };
let binding = 'magazine';
try { binding = localStorage.getItem('fbanim:binding') || 'magazine'; } catch (e) {}
function keepLook(f, v) { if (shared) return; if (pdf) { keepSplit(); return; } if (f === 'p') return; defLook[f] = v; try { localStorage.setItem({ b: 'fbanim:binding', c: 'fbanim:cloth', g: 'fbanim:backing' }[f], v); } catch (e) {} }
function pickDefault(b) { defLook.b = b; if (!shared) try { localStorage.setItem('fbanim:binding', b); } catch (e) {} if (!pdf) setBinding(b, false); paintPick(); }
function paintPick() {
  const b = pdf || !defLook ? defLook.b : binding, mag = b === 'magazine'; $('pickBook').classList.toggle('on', !mag); $('pickMag').classList.toggle('on', mag);
  $('pickBook').setAttribute('aria-pressed', !mag); $('pickMag').setAttribute('aria-pressed', mag);
  $('pickText').textContent = 'New PDFs open as a ' + b + '.'; $('pickText').title = $('pickMag').parentElement.title = 'How new PDFs open. Those you have opened before keep the look you last gave them.';
}
const tidyLook = l => l && typeof l === 'object' && (l.b === 'book' || l.b === 'magazine') ? { b: l.b, c: isHex(l.c) ? l.c.toLowerCase() : 'auto', g: l.g === 'blur' || l.g === 'grey' ? l.g : 'plain', p: l.p === '1' || l.p === '2' ? l.p : 'a' } : null;
const lookNow = () => ({ b: binding, c: cloth, g: backing, p: pageMode });
// The look this PDF had last time, or that of an earlier export of the same file.
function lookFor(k) {
  if (splits[k] && splits[k].l) return splits[k].l; const name = k.replace(/:\d+$/, ''); let best = null;
  for (const [o, q] of Object.entries(splits)) if (q.l && o.replace(/:\d+$/, '') === name && (!best || q.at > best.at)) best = q;
  return best ? best.l : null;
}
function wearLook(k, given) { const l = (given && !(splits[k] && splits[k].l) ? given : lookFor(k)) || defLook; setBinding(l.b, false); setCloth(l.c, false); setBacking(l.g, false); setPages(l.p, false); }
let lookGiven = null;
function setBinding(b, keep) {
  binding = b === 'magazine' ? 'magazine' : 'book';
  const mag = binding === 'magazine';
  document.querySelectorAll('[data-bind]').forEach(b => { b.classList.toggle('on', b.dataset.bind === binding); b.setAttribute('aria-pressed', b.dataset.bind === binding); });
  $('bookLook').hidden = mag; paintPick();
  if (keep !== false) keepLook('b', binding);
}
// ---------- hardback ----------
// The cover colour and what lies behind the book. 'auto' takes the colour from the PDF's own cover.
const CLOTHS = [['auto', 'Matched to the cover'], ['#b9ad9c', 'Linen'], ['#2f4a3c', 'Forest'], ['#5b2329', 'Burgundy'], ['#232325', 'Black']];
var cloth = 'auto', backing = 'plain', tone = null, toneRun = 0, boardsNow = null;
const isHex = c => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c), hard = () => binding === 'book' && !one;
// One page at a time or two side by side. Automatic shows one when the reading area is taller than it is wide.
var pageMode = 'a', one = false;
function wantOne() { const st = $('stage'); return pageMode === '1' || (pageMode === 'a' && st.clientHeight > st.clientWidth && st.clientWidth > 0); }
function setPages(p, keep) {
  pageMode = p === '1' || p === '2' ? p : 'a';
  const say = { a: 'Pages: automatic, two side by side or one when the screen is upright', 1: 'Pages: one at a time', 2: 'Pages: two side by side' }, next = { a: 'one at a time', 1: 'two side by side', 2: 'automatic' };
  $('pagesBtn').dataset.p = pageMode; $('pagesBtn').title = say[pageMode] + '. Click for ' + next[pageMode] + ' (D)'; $('pagesBtn').setAttribute('aria-label', say[pageMode]);
  if (keep !== false) { keepLook('p', pageMode); if (flip) buildBook(flip.getCurrentPageIndex()); }
}
const lefty = i => !one && i % 2 === 1, sideOf = i => one ? 'f' : i % 2 === 1 ? 'l' : 'r';   // f: a page on its own, lying flat
try { const c = localStorage.getItem('fbanim:cloth'), b = localStorage.getItem('fbanim:backing'); if (isHex(c)) cloth = c; if (b === 'blur' || b === 'grey') backing = b; } catch (e) {}
defLook = { b: binding === 'book' ? 'book' : 'magazine', c: cloth, g: backing, p: 'a' };
function setCloth(c, keep) {
  cloth = isHex(c) ? c.toLowerCase() : 'auto'; if (keep !== false) keepLook('c', cloth); paintCloth();
}
function setBacking(b, keep) {
  backing = b === 'blur' || b === 'grey' ? b : 'plain'; document.body.classList.toggle('back-blur', backing === 'blur'); document.body.classList.toggle('back-grey', backing === 'grey');
  document.querySelectorAll('[data-back]').forEach(x => { x.classList.toggle('on', x.dataset.back === backing); x.setAttribute('aria-pressed', x.dataset.back === backing); });
  if (keep !== false) keepLook('g', backing);
}
function paintCloth() {
  const c = isHex(cloth) ? cloth : tone || '#3a3734', v = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)), st = document.body.style;
  st.setProperty('--cloth', c); st.setProperty('--clothd', 'rgb(' + v.map(x => Math.round(x * .58)).join(',') + ')');
  const own = isHex(cloth) && !CLOTHS.some(x => x[0] === cloth);
  for (const b of $('clothPick').children) { const on = b.dataset.c ? b.dataset.c === cloth : own; b.classList.toggle('on', on); if (b.dataset.c) b.setAttribute('aria-pressed', on); if (b.dataset.c === 'auto') b.style.background = tone || '#3a3734'; if (!b.dataset.c && own) b.firstElementChild.value = cloth; }
}
// The colour that covers most of the front, leaning towards stronger and darker ones, as bookcloth would.
async function readTone(doc) {
  const run = ++toneRun; tone = null; $('backdrop').replaceChildren(); paintCloth();
  try {
    const page = await doc.getPage(1), v1 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: 72 / Math.max(v1.width, v1.height) }), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(vp.width)); c.height = Math.max(1, Math.round(vp.height)); const x = c.getContext('2d', { willReadFrequently: true });
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); await page.render({ canvasContext: x, viewport: vp }).promise; if (run !== toneRun) return;
    const d = x.getImageData(0, 0, c.width, c.height).data, bins = new Map();
    for (let i = 0; i < d.length; i += 4) { const k = (d[i] >> 5) << 10 | (d[i + 1] >> 5) << 5 | d[i + 2] >> 5, b = bins.get(k) || { n: 0, f: new Map() }, j = (d[i] >> 1) << 16 | (d[i + 1] >> 1) << 8 | d[i + 2] >> 1; b.n++; b.f.set(j, (b.f.get(j) || 0) + 1); bins.set(k, b); }
    let best = null, top = -1;
    for (const b of bins.values()) {   // an area of one flat colour, such as a title band, counts for more than a shaded one
      const [j, m] = [...b.f].reduce((p, q) => q[1] > p[1] ? q : p), q = [j >> 16, j >> 8 & 127, j & 127].map(t => t * 2), hi = Math.max(...q), lo = Math.min(...q), l = (hi + lo) / 510, s = b.n * (.4 + m / b.n) * (.35 + (hi - lo) / 160) * (1.35 - l); if (s > top) { top = s; best = q; }
    }
    const l = (Math.max(...best) + Math.min(...best)) / 510, f = l > .8 ? .8 / l : 1, up = l < .09 ? 26 - l * 255 : 0;
    tone = '#' + best.map(t => Math.max(0, Math.min(255, Math.round(t * f + up))).toString(16).padStart(2, '0')).join('');
    $('backdrop').replaceChildren(c); paintCloth();
  } catch (e) { console.error(e); }
}
// How much of the book's edge to show round the pages, for a page of height h.
const boardEdge = h => hard() ? Math.max(6, Math.round(h * .02)) : 0, blockEdge = h => hard() ? Math.max(3, Math.round(h * .011)) : 0;
function layBoards(wrap) {
  boardsNow = null; document.body.classList.toggle('hardback', hard()); if (!hard()) return;
  const e = boardEdge(pageH), k = blockEdge(pageH), b = document.createElement('div'); b.id = 'boards'; b.style.cssText = 'width:0;height:0';
  const part = (cls, l, t, w, h) => { const x = document.createElement('div'); x.className = cls; x.style.cssText = `left:${l}px;top:${t}px;width:${w}px;height:${h}px`; b.appendChild(x); return x; }, H = pageH / 2, sp = Math.round(pageW * .034);
  const L = part('bd bl', -pageW - k - e, -H - e, pageW + k + e, pageH + 2 * e), Rt = part('bd br', 0, -H - e, pageW + k + e, pageH + 2 * e), S = part('sp', -sp, -H - e, 2 * sp, pageH + 2 * e), pl = part('pe', -pageW - k, -H + 1, k, pageH - 2), pr = part('pe', pageW, -H + 1, k, pageH - 2);
  wrap.appendChild(b); const n = book.length; boardsNow = { B: b, el: wrap.querySelector('.stf__parent'), L, R: Rt, S, pl, pr, k, n, shut: n > 1 && n % 2 === 0, was: '' };
  document.body.style.setProperty('--cx', (pageW + k + e) / pageW); document.body.style.setProperty('--cy', (pageH + 2 * e) / pageH);
  book[0].el.classList.add('cv', 'front'); if (boardsNow.shut) book[n - 1].el.classList.add('cv', 'back');
  const render = flip.getRender(), draw = render.drawFrame.bind(render); render.drawFrame = () => { draw(); setBoards(); }; setBoards();
}
// Open and close the boards in step with the cover as it swings over.
function setBoards() {
  const b = boardsNow; if (!b || !flip) return; const at = flip.getCurrentPageIndex(), calc = flip.getFlipController().getCalculation(), last = b.n - 1;
  const first = at === 0, end = b.shut && at >= last; let l = first ? 0 : 1, r = end ? 0 : 1, x = first ? -1 : end ? 1 : 0;
  if (calc) {
    const p = Math.max(0, Math.min(100, calc.getFlippingProgress())) / 100, c = Math.cos(Math.PI * p), go = p * p * (3 - 2 * p), back = calc.getDirection() === 1;
    if (first && !back) l = Math.max(0, -c); if (!first && back && at <= 2) l = Math.max(0, c);
    if (!end && !back && b.shut && at >= last - 2) r = Math.max(0, c); if (end && back) r = Math.max(0, -c);
    if (first) x = back ? -1 : go - 1; else if (end) x = back ? 1 - go : 1; else if (back && at <= 2) x = -go; else if (!back && b.shut && at >= last - 2) x = go;
  }
  const now = l.toFixed(3) + r.toFixed(3) + x.toFixed(4) + at; if (now === b.was) return; b.was = now;
  b.el.style.translate = b.B.style.translate = x ? (x * pageW / 2).toFixed(1) + 'px 0' : '';   // a closed book sits in the middle
  b.L.style.transform = `scaleX(${l})`; b.R.style.transform = `scaleX(${r})`; b.L.style.visibility = l ? '' : 'hidden'; b.R.style.visibility = r ? '' : 'hidden'; b.S.style.visibility = l > .98 && r > .98 ? '' : 'hidden';
  // the block of pages moves from one side to the other as you read
  const f = b.n > 3 ? Math.min(1, Math.max(0, at / last)) : .5, wl = Math.max(2, Math.round(b.k * (.35 + .65 * f))), wr = Math.max(2, Math.round(b.k * (1 - .65 * f)));
  b.pl.style.width = wl + 'px'; b.pl.style.left = -pageW - wl + 'px'; b.pr.style.width = wr + 'px'; b.pl.style.visibility = l > .98 ? '' : 'hidden'; b.pr.style.visibility = r > .98 && !first ? '' : 'hidden';
}
// The page-turn library always makes the covers stiff, so soften them once it has loaded the pages.
function softenCovers() {
  if (binding !== 'magazine' || !flip) return;
  const pages = flip.getPageCollection();
  for (const i of [0, book.length - 1]) { const pg = pages.getPage(i); pg.setDensity('soft'); pg.setDrawingDensity('soft'); }
  // When a soft cover closes there is no page beneath it, so the library leaves the turning page's
  // front in place. Cut away the part that has already lifted so the empty space shows through.
  const render = flip.getRender(), ctl = flip.getFlipController(), drawFrame = render.drawFrame.bind(render);
  render.drawFrame = () => {
    drawFrame();
    const calc = ctl.getCalculation(), turning = render.flippingPage;
    if (!calc || !turning || turning !== render.bottomPage) return;
    const back = calc.getDirection() === 1, cur = back ? render.leftPage : render.rightPage;
    if (!cur || cur === turning) return;
    const pos = calc.getBottomPagePosition();
    const hole = calc.getBottomClipArea().filter(Boolean).map(q => [back ? pos.x - q.x : q.x - pos.x, q.y - pos.y]);
    if (hole.length < 3) return;
    const pts = [[0, 0], [pageW, 0], [pageW, pageH], [0, pageH], [0, 0], ...hole, hole[0]];
    cur.getElement().style.clipPath = 'polygon(evenodd, ' + pts.map(q => q[0] + 'px ' + q[1] + 'px').join(', ') + ')';
  };
}
let saveFull = false;
function save() { if (shared || docPriv || !storeKey) return; settings.at = Date.now(); try { localStorage.setItem(storeKey + splitKey(split), JSON.stringify(settings)); saveFull = false; } catch (e) { if (!saveFull) toast('The browser has run out of room, so your changes to this PDF’s animations are not being saved.', 7000); saveFull = true; } listsChanged(1500); if (editMode) sayEdit(); }
function load() { try { const s = localStorage.getItem(storeKey + splitKey(split)); if (s) return Object.assign(defaults(), JSON.parse(s)); } catch (e) {} return defaults(); }

// ---------- open ----------
async function openFile(file, handle) {
  if (!file) return;
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { toast('That is not a PDF'); return; }
  let bytes; try { bytes = new Uint8Array(await file.arrayBuffer()); } catch (e) { console.error(e); hideProgress(); toast(e.name === 'NotFoundError' ? 'That PDF is no longer there. It may have been moved or renamed.' : '“' + file.name + '” could not be read. If it is kept in OneDrive or Google Drive, check that you are online and the app is running.', 6000); return; }
  const sKey = 'fbanim:' + file.name + ':' + file.size;
  const wanted = findAgain; findAgain = null;
  const before = wanted && wanted.key !== sKey && wanted.name === file.name ? splits[wanted.key] : null;
  lookGiven = wanted && wanted.key !== sKey && splits[wanted.key] ? splits[wanted.key].l : null;
  if (!await openBytes(bytes, file.name, sKey, before ? before.m : 0, () => { forgetVideoURLs(); docHandle = handle || null; closeNote(); })) return;
  const raw = pdf.raw || pdf;
  if (wanted && !docPriv && wanted.key !== sKey && (wanted.name === file.name || wanted.pages === pdf.numPages || wanted.pages === raw.numPages)) {   // found again under a new name
    const old = !splits[wanted.key] && split; let n = savedPage(wanted.key); await moveRec(wanted.key, sKey).catch(console.error); if (old) { n = samePage(n, raw, pdf); renumber(sKey, raw, pdf); } if (n > 1 && n <= pdf.numPages) goToPdfPage(n);
  }
  const to = goAfter; goAfter = null;
  if (to && (to.k === sKey || to.name === file.name || (wanted && wanted.key === to.k))) { if (to.q) landOn(to.n, to.q).catch(console.error); else goToPdfPage(moved ? moved(to.n) : to.n); }
  markFav(); showNotes(); syncNotes(false); addRecent(sKey, file.name, handle);
  { const e = earlierNotes(); if (e) toast('Another version of this PDF has ' + (e.n === 1 ? 'a note' : e.n + ' notes') + '. Press N to bring ' + (e.n === 1 ? 'it' : 'them') + ' across.'); }
}
let moved = null;   // set while a PDF is opened if its spreads have just been split for the first time
// How to show the PDF being opened: as it was last time, or split if its sheets are plainly spreads.
async function chooseSplit(sKey, given) {
  split = 0; wide = false; moved = null; const raw = pdf, known = sKey && splits[sKey];
  try {
    if (shared && !cover) split = given || 0;
    else {
      const look = await lookForSpreads(raw); wide = look.wide; split = known ? known.m : given || 0;
      if (!known && !given && look.sure && !(sKey && Object.keys(load().pics).length)) split = 1;   // animations already set up here stay as they are
    }
    if (split) pdf = await splitDoc(raw, split);
    if (split && !known && !given) { moved = n => samePage(n, raw, pdf); if (sKey && !docPriv) renumber(sKey, raw, pdf); }
  } catch (e) { console.error(e); split = 0; pdf = raw; }
}
let openGen = 0;
async function openBytes(bytes, name, sKey, given, ready) {
  const gen = ++openGen; privRate = null; showProgress('Opening ' + (name || 'PDF') + '…', 0.1);
  let doc;   // the PDF on screen is only let go once this one has opened
  try { doc = await pdfjsLib.getDocument(Object.assign({ data: bytes.slice() }, PDFOPT, pdfWorker ? { worker: pdfWorker } : {})).promise; }
  catch (e) { console.error(e); if (gen === openGen) { hideProgress(); toast(e && e.name === 'PasswordException' ? 'That PDF is locked with a password, which LuxFolio cannot open' : 'Could not open that PDF'); } return; }
  if (gen !== openGen) { try { doc.destroy(); } catch (e) {} return; }   // another was opened meanwhile
  if (ready) ready();
  pdfBytes = bytes; fileName = name || 'document.pdf';
  { const old = pdf; pdf = doc; if (old) { try { old.destroy(); } catch (e) {} } }
  docTitle = fileName.replace(/\.pdf$/i, '').replace(/[\r\n\u2028\u2029]+/g, ' ');
  try { const m = await doc.getMetadata(); const t = m.info && m.info.Title && m.info.Title.trim();
    if (t && !/^untitled$/i.test(t)) docTitle = t.replace(/[\s\u2028\u2029]+/g, ' ').slice(0, 300); } catch (e) {}
  docPriv = priv && !shared; document.body.classList.toggle('private', docPriv); $('privTag').hidden = !docPriv;
  if (docPriv) { if (editMode) toggleEdit(true); if (side === 'notes') showSide('', false); }
  $('title').textContent = docTitle; $('title').title = sKey && !shared ? tipOf({ key: sKey, name: fileName, path: '' }) : ''; setTitle(docPriv ? 'LuxFolio Viewer' : docTitle + ' – LuxFolio Viewer');   // the browser's own history keeps page titles
  showProgress('Preparing pages…', 0.7);
  if (editMode) leaveEdit(false);
  if (sKey) storeKey = sKey;
  await chooseSplit(sKey, given); if (gen !== openGen) return; if (sKey) settings = load();
  selected = null; syncPanel(); showZoom(false); setAuto(false); resetFind(); showLibrary(false);
  histPaused = false;
  hideProgress();
  document.body.classList.add('loaded');
  const at = sKey ? Math.min(savedPage(sKey), pdf.numPages) : 1;
  if (sKey && !shared) wearLook(sKey, lookGiven); lookGiven = null;
  await layOut(at); if (sKey) keepSplit(); saySplit();
  if (at > 1) toast('Picked up at page ' + at + '. Press Home for the cover.');
  else if (split && moved) toast('The two-page spreads in this PDF are shown as single pages. You can change that with the icons in the bottom bar.');
  return true;
}

// ---------- two-page spreads, split into single pages ----------
// Some PDFs hold two facing pages on one wide sheet. Splitting wraps the PDF so that each half answers as a page of its own;
// everything else simply sees a PDF with more pages. The file is never changed. 0 is as it is, 1 split, and 2 split with the
// first sheet a cover wrapped round: its right half is the front and its left half goes to the very end.
let split = 0, wide = false;
const SPL = 'fbanim:splits', splitKey = m => m ? ':s' + m : '';   // animations are kept apart for each way of showing a PDF
const tidySplits = d => { const out = {}; for (const [k, q] of Object.entries(d && typeof d === 'object' ? d : {})) if (/^fbanim:[^]+:\d+$/.test(k) && q && [0, 1, 2].includes(q.m)) { const l = tidyLook(q.l); out[k] = l ? { m: q.m, at: +q.at || 0, l } : { m: q.m, at: +q.at || 0 }; } return out; };
let splits = (() => { try { return shared ? {} : tidySplits(JSON.parse(localStorage.getItem(SPL))); } catch (e) { return {}; } })();   // how each PDF's pages are numbered, so bookmarks and places keep their meaning
// LuxFolio may be open in more than one window. Each keeps these lists in memory and saves them whole, so what the others have
// saved is always read again before anything is changed. Not after a save that failed, when memory is ahead of what is stored.
let splitsStuck = false, ratesStuck = false;
function freshSplits() { if (!shared && !splitsStuck) try { splits = tidySplits(JSON.parse(localStorage.getItem(SPL))); } catch (e) {} }
function freshRates() { if (!shared && !ratesStuck) try { rates = tidyRates(JSON.parse(localStorage.getItem(RATES))); } catch (e) {} }
function writeSplits() { try { if (Object.keys(splits).length) localStorage.setItem(SPL, JSON.stringify(splits)); else localStorage.removeItem(SPL); splitsStuck = false; } catch (e) { splitsStuck = true; } }
const hasNotes = k => !!allNotes()[k];
// Star ratings, 1 to 5, for each PDF. Kept here and in the LuxFolio file, like favourites. In private reading a
// change is shown but not kept.
const RATES = 'fbanim:rates';
const sortObj = o => Object.fromEntries(Object.entries(o).sort((a, b) => a[0] < b[0] ? -1 : 1));
function tidyRates(r) { const o = {}; if (r && typeof r === 'object' && !Array.isArray(r)) for (const [k, v] of Object.entries(r)) if (k.length < 1200 && k.startsWith('fbanim:') && Number.isInteger(v) && v >= 1 && v <= 5) o[k] = v; return sortObj(o); }
let rates = (() => { try { return shared ? {} : tidyRates(JSON.parse(localStorage.getItem(RATES))); } catch (e) { return {}; } })(), privRate = null;
function keepRates() { rates = sortObj(rates); try { Object.keys(rates).length ? localStorage.setItem(RATES, JSON.stringify(rates)) : localStorage.removeItem(RATES); ratesStuck = false; } catch (e) { ratesStuck = true; } }
function mergeRates(L, F, B) {   // what changed here since the file was last read wins; otherwise the file's
  const o = {}; for (const k of new Set([...Object.keys(L), ...Object.keys(F), ...Object.keys(B)])) { const l = L[k] || 0, v = l === (B[k] || 0) ? F[k] || 0 : l; if (v) o[k] = v; } return sortObj(o);
}
function keepSplit() {
  freshSplits(); const k = storeKey, was = splits[k], l = lookNow(); if (shared || docPriv || !k || (was && was.m === split && JSON.stringify(was.l) === JSON.stringify(l))) return;
  if ((!remember || histPaused) && !favKeys.has(k) && !hasNotes(k)) return;
  splits[k] = { m: split, at: Date.now(), l }; writeSplits(); listsChanged();
}
// Once nothing else is remembered about a PDF, how it was split is forgotten too.
function dropSplits(keys, live) { freshSplits(); let n = 0; for (const k of keys) if (splits[k] && !live.has(k) && !hasNotes(k)) { delete splits[k]; n++; } if (n) writeSplits(); }
async function liveKeys() { const out = new Set(); for (const pre of [RECENT, FAV]) for (const k of await idbDo('readonly', s => s.getAllKeys(rangeOf(pre)))) out.add(String(k).slice(pre.length)); return out; }
function takeSplits(sp, has) { freshSplits(); let n = 0; for (const [k, q] of Object.entries(sp)) if (has(k) && q.at > ((splits[k] || {}).at || 0)) { splits[k] = q; n++; } if (n) writeSplits(); }
const pageSize = async (doc, n) => { const v = (await doc.getPage(n)).getViewport({ scale: 1 }); return { w: v.width, h: v.height }; };
// A single front page with sheets behind it exactly twice as wide and just as tall can only be spreads. Anything less certain is left alone.
async function lookForSpreads(doc) {
  const sz = []; for (const n of someOf(doc.numPages)) sz.push(await pageSize(doc, n));
  return judge(sz);
}
const someOf = N => [...new Set([1, 2, 3, 4, 5, ...[.25, .4, .5, .6, .75].map(f => Math.round(N * f)), N - 1, N])].filter(n => n >= 1 && n <= N);
function judge(sz) {
  const a = sz[0], rest = sz.slice(1), dbl = rest.filter(q => Math.abs(q.h / a.h - 1) < .04 && Math.abs(q.w / a.w - 2) < .1).length, one = rest.filter(q => Math.abs(q.h / a.h - 1) < .04 && Math.abs(q.w / a.w - 1) < .05).length;
  return { wide: sz.some(q => q.w > q.h * 1.1), sure: dbl > 0 && dbl + one === rest.length && dbl >= rest.length / 2 };
}
function halfPage(page, right) {
  const v = page.getViewport({ scale: 1 }), [x0, y0, x1, y1] = v.viewBox, up = v.rotation % 180 !== 0, hi = right === (v.rotation < 180), mx = (x0 + x1) / 2, my = (y0 + y1) / 2;   // a turned page is cut along its other side
  const box = up ? [x0, hi ? my : y0, x1, hi ? y1 : my] : [hi ? mx : x0, y0, hi ? x1 : mx, y1], lo = up ? box[1] : box[0], top = up ? box[3] : box[2];
  const own = {
    half: right ? 'r' : 'l',
    getViewport: (o = {}) => { const q = page.getViewport(o); return new q.constructor({ viewBox: box, userUnit: q.userUnit || 1, scale: o.scale, rotation: q.rotation, offsetX: o.offsetX || 0, offsetY: o.offsetY || 0, dontFlip: o.dontFlip || false }); },
    getTextContent: async o => {   // a line belongs to the half its middle is in
      const tc = await page.getTextContent(o);
      return { ...tc, items: tc.items.filter(it => { if (!it.transform) return false; const t = it.transform, l = Math.hypot(t[0], t[1]) || 1, at = up ? t[5] + t[1] / l * it.width / 2 : t[4] + t[0] / l * it.width / 2; return at >= lo && at < top; }) };
    },
    getAnnotations: async o => (await page.getAnnotations(o)).filter(a => { if (!a.rect) return false; const i = up ? 1 : 0, p = Math.min(a.rect[i], a.rect[i + 2]), q = Math.max(a.rect[i], a.rect[i + 2]); return Math.min(q, top) - Math.max(p, lo) > (q - p) * .2; })
  };
  return new Proxy(page, { get: (t, k) => k in own ? own[k] : typeof t[k] === 'function' ? t[k].bind(t) : t[k] });
}
function pageMap(sz, m) {
  const N = sz.length;
  const tall = sz.filter(q => q.w > q.h).map(q => q.w / q.h).sort((a, b) => a - b), mid = tall[tall.length >> 1] || 9;
  const isPair = q => q.w > q.h && q.w / q.h > mid * .72 && q.w / q.h < mid * 1.4, map = [], wrap = m === 2 && isPair(sz[0]);
  if (wrap) map.push({ o: 1, r: true });
  for (let o = wrap ? 2 : 1; o <= N; o++) if (isPair(sz[o - 1])) map.push({ o, r: false }, { o, r: true }); else map.push({ o, r: null });
  if (wrap) map.push({ o: 1, r: false });
  return map;
}
async function splitDoc(raw, m) {
  const map = pageMap(await Promise.all(Array.from({ length: raw.numPages }, (_, i) => pageSize(raw, i + 1))), m);
  const first = o => map.findIndex(q => q.o === o) + 1;
  const own = {
    raw, map, numPages: map.length,
    getPage: async n => { const q = map[n - 1]; if (!q) throw new Error('no such page'); const p = await raw.getPage(q.o); return q.r === null ? p : halfPage(p, q.r); },
    // Where a link into the PDF lands: the half it points at, if it says
    place: async (i, dest) => {
      const o = i + 1, both = map.findIndex(q => q.o === o && q.r === true) + 1, kind = dest && dest[1] && dest[1].name, x = kind === 'XYZ' || kind === 'FitR' ? dest[2] : kind === 'FitV' || kind === 'FitBV' ? dest[2] : null;
      if (both && typeof x === 'number') { const p = await raw.getPage(o), v = p.getViewport({ scale: 1 }); if (v.convertToViewportPoint(x, typeof dest[3] === 'number' ? dest[3] : 0)[0] >= v.width / 2 - 1) return both; return map.findIndex(q => q.o === o && q.r === false) + 1; }
      return first(o);
    }
  };
  return new Proxy(raw, { get: (t, k) => k in own ? own[k] : typeof t[k] === 'function' ? t[k].bind(t) : t[k] });
}
// Page n in one numbering, found in another. A sheet that is being split counts as the first of its halves.
function samePage(n, from, to) {
  const q = from.map ? from.map[n - 1] : { o: n, r: null }; if (!q) return Math.min(n, to.numPages);
  if (!to.map) return q.o;
  return to.map.findIndex(x => x.o === q.o && x.r === q.r) + 1 || to.map.findIndex(x => x.o === q.o) + 1;
}
// Carry the place reached, bookmarks and notes over to the new page numbers. halves remembers, until LuxFolio is closed, which
// side of a sheet each note was on, so that looking at the spreads whole and splitting them again leaves every note where it was.
const halves = new Map();
function renumber(k, from, to) {
  const p = positions(); if (p[k]) { p[k] = { n: samePage(p[k].n, from, to), t: Date.now() }; writePositions(p); }
  const d = allNotes()[k]; if (!d) return; const out = {}, add = (m, t) => { out[m] = out[m] ? [out[m], t].filter(Boolean).join('\n') : t; }; let same = true;
  const was = !from.map && to.map && halves.get(k), joined = from.map && !to.map ? {} : null;
  for (const n of Object.keys(d.pages).sort((a, b) => a - b)) {
    const t = d.pages[n].t, m = samePage(+n, from, to);
    if (joined) (joined[m] = joined[m] || { parts: [] }).parts.push({ r: (from.map[n - 1] || {}).r, t });
    if (was && was[n] && was[n].t === t) { same = false; for (const p of was[n].parts) add(to.map.findIndex(q => q.o === +n && q.r === p.r) + 1 || m, p.t); continue; }
    if (m !== +n) same = false; add(m, t);
  }
  if (joined) { for (const m of Object.keys(joined)) joined[m].t = out[m]; halves.set(k, joined); }
  if (same) return;
  for (const n of Object.keys(d.pages)) setNote(k, n, null);
  for (const n of Object.keys(out)) setNote(k, n, out[n], d.title);
}
// The bar keeps its shape: the layout buttons and the size slider stay put, and go dim where they have nothing to do.
function saySplit() {
  const body = document.body.classList, shelf = !body.contains('loaded') || body.contains('library'), can = wide && !shared && !shelf, sizes = shelf && !$('recents').hidden;
  $('splitGrp').hidden = !can; $('splitGrp').classList.toggle('off', !can);
  for (const b of $('splitGrp').children) { const on = can && +b.dataset.split === split; if (!can && b === document.activeElement) b.blur(); b.disabled = !can; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
  for (const el of READING()) { if (shelf && el.contains(document.activeElement)) document.activeElement.blur(); el.classList.toggle('off', shelf); el.inert = shelf; }   // these are about the open page, not the lists
  $('sizeGrp').hidden = !sizes; $('sizeGrp').classList.toggle('off', !sizes); if (!sizes && $('coverSize') === document.activeElement) $('coverSize').blur(); $('coverSize').disabled = !sizes;
}
const READING = () => [...['tocBtn', 'btnFront', 'favBtn'].map(i => $(i).parentNode), $('zoomBtn'), $('autoBtn'), $('soundBtn'), $('pagesBtn')];
let splitWant = null;
async function chooseLayout(m) {   // quick clicks end up at the last one
  const busy = splitWant !== null; splitWant = m; if (busy) return;
  try { while (splitWant !== split) { const w = splitWant, doc = pdf; await setSplit(w); if (doc === pdf || (split !== w && splitWant === w)) break; } }
  catch (e) { console.error(e); toast('Those pages could not be split'); } finally { splitWant = null; }
}
async function setSplit(m) {
  if (!pdf || shared || m === split) return;
  const doc = pdf, raw = doc.raw || doc, at = +$('pageInput').value || 1, had = Object.keys(settings.pics).length;
  let to = raw; try { if (m) to = await splitDoc(raw, m); } catch (e) { console.error(e); toast('Those pages could not be split'); saySplit(); return; }
  if (doc !== pdf) return;
  closeNote(); setAuto(false); showZoom(false); if (editMode) toggleEdit(true); selected = null; resetFind(); forgetVideoURLs();
  const n = samePage(at, doc, to); if (!docPriv) renumber(storeKey, doc, to);
  split = m; pdf = to; settings = load(); await layOut(n); syncPanel(); keepSplit(); saySplit(); showNotes(); if (!docPriv) { listsChanged(); syncNotes(false); addRecent(storeKey, fileName, docHandle); }
  toast((m === 2 ? 'Split, with a wraparound cover' : m ? 'Split into single pages' : 'Showing the spreads as they are') + (had ? '. The animations you set up are kept for when you switch back.' : ''));
}
// Work out the page shape, then build the book open at page n.
async function layOut(n) {
  readTone(pdf);
  const v = (await pdf.getPage(1)).getViewport({ scale: 1 }); pageAspect = v.width / v.height;
  $('animOn').checked = settings.enabled; $('docMeta').textContent = '· ' + pdf.numPages + ' pages'; $('pageInput').max = pdf.numPages;
  one = wantOne(); buildBook(n <= 1 ? 0 : Math.max(0, bookList().indexOf(n))); buildToc();
}

// ---------- book ----------
// The pages in order, with blanks where they are needed: a spread's halves must face each other, and a back cover must sit alone.
function bookList() {
  const N = pdf.numPages, map = pdf.map, list = [];
  if (one) { for (let n = 1; n <= N; n++) list.push(n); return list; }   // one at a time: no pages need to face each other
  for (let n = 1; n <= N; n++) { if (map && map[n - 1].r === false && list.length % 2 === 0 && n < N) list.push(null); list.push(n); }
  if ($('backCover').checked && list.length > 2 && list.length % 2 === 1 && !(map && map[N - 1].r)) list.splice(list.length - 1, 0, null);
  return list;
}
function buildBook(startIdx) {
  if (!pdf) return;
  { const was = one; one = wantOne(); document.body.classList.toggle('one', one);   // one page or two: carry on from the same page
    if (was !== one && book.length) { const at = Math.max(0, Math.min(book.length - 1, startIdx || 0)), n = [at, at + 1, at - 1].map(i => book[i] && book[i].n).find(Boolean); startIdx = n ? Math.max(0, bookList().indexOf(n)) : 0; } }
  renderGen++; aroundRun++;
  book.forEach(stopVideos); book.forEach(P => clearTimeout(P.settleT));
  try { if (flip) flip.destroy(); } catch (e) {}
  flip = null;
  const wrap = $('bookWrap'); wrap.innerHTML = '';
  const list = bookList();
  const st = $('stage'), rim = boardEdge((st.clientHeight - 24) / 1.05), availW = st.clientWidth - 90 - 2 * rim - 2 * blockEdge(rim * 50), availH = st.clientHeight - 24 - 2 * rim;
  pageW = Math.floor(Math.min(one ? st.clientWidth - 90 : availW / 2, availH * pageAspect)); pageH = Math.floor(pageW / pageAspect);
  if (pageW < 40 || pageH < 40) { pageW = Math.max(pageW, 40); pageH = Math.max(pageH, 40); }   // minimised or squeezed: keep going, it is rebuilt when the window grows
  const el = document.createElement('div'); wrap.appendChild(el);
  book = list.map((n, i) => {
    const d = document.createElement('div'); d.className = 'page' + (n == null ? ' blank' : '');
    if (i === 0 || i === list.length - 1) d.dataset.density = 'hard';
    const inner = document.createElement('div'); inner.className = 'pg';
    if (n != null) inner.innerHTML = '<div class="loading">…</div>';
    d.appendChild(inner);
    const side = lefty(i) ? 'l' : 'r';   // left-hand pages fold on their right edge, and vice versa
    d.insertAdjacentHTML('beforeend', `<div class="fx gutter ${side}"></div><div class="fx gloss"></div>`);
    el.appendChild(d);
    return { n, el: d, inner, rendered: false, rendering: false, images: [], sprites: [], played: false };
  });
  flip = new St.PageFlip(el, { width: pageW, height: pageH, size: 'fixed', showCover: true, usePortrait: one, autoSize: !one,
    drawShadow: true, maxShadowOpacity: 0.5, flippingTime: 800, mobileScrollSupport: false,
    startPage: Math.min(startIdx || 0, book.length - 1) });
  flip.loadFromHTML(book.map(p => p.el));
  { const ctl = flip.getFlipController(), turn = ctl.flip.bind(ctl), stop = flip.userStop.bind(flip);   // a click on a photo opens it rather than turning the page
    flip.userStop = (p, swipe) => { tapping = !swipe; try { stop(p, swipe); } finally { tapping = false; } }; ctl.flip = p => { if (tapping && lastTap && photoAt(lastTap.x, lastTap.y)) return; turn(p); }; }
  softenCovers(); layBoards(wrap);
  buildThumbs();
  drawRibbons();
  flip.on('flip', () => { updateUI(); renderAround(); });
  flip.on('changeState', e => { if (e.data === 'flipping' || e.data === 'user_fold') playTurn(); if (e.data === 'read') settle(); });
  settle();
}

// ---------- zoom ----------
const ZMAX = 4;
let zooming = false, zoom = 1, zx = 0, zy = 0, zoomT = 0, sharpT = 0, sharpRun = 0;
// Keep the page in reach: centred while it fits, otherwise no further than its edges.
function zoomMove(smooth) {
  const st = $('stage'), w = $('bookWrap'), vw = st.clientWidth, vh = st.clientHeight;
  const fit = (pos, size, off, view, lo, hi, home) => {   // pos,size: visible pages within the wrapper
    const len = size * zoom;
    const at = len <= view ? home + ((view - len) / 2 - home) * Math.min(1, (zoom - 1) / 0.5)
      : Math.max(view - len - hi, Math.min(lo, off.o + off.z + pos * zoom));
    return at - off.o - pos * zoom;
  };
  const vis = visibleIdx(), left = (w.offsetWidth - 2 * pageW) / 2, single = vis.length === 1;
  const px = left + (single ? (one ? pageW / 2 : boardsNow && (vis[0] === 0 || boardsNow.shut) ? pageW / 2 : vis[0] === 0 ? pageW : 0) : 0), pw = single ? pageW : 2 * pageW;
  const homeX = (vw - 2 * pageW * zoom) / 2 + (px - left) * zoom;
  zx = fit(px, pw, { o: w.offsetLeft, z: zx }, vw, 56, 56, homeX);
  zy = fit((w.offsetHeight - pageH) / 2, pageH, { o: w.offsetTop, z: zy }, vh, 16, 72, (vh - pageH * zoom) / 2);
  w.style.transition = smooth ? 'transform .22s ease-out' : 'none';
  w.style.transform = zoom === 1 && Math.abs(zx) < 0.5 && Math.abs(zy) < 0.5 ? 'none' : `translate(${zx}px, ${zy}px) scale(${zoom})`;
  st.classList.toggle('canPan', zooming && zoom > 1);
  $('zoomRange').value = Math.round(zoom * 100); $('zoomPct').textContent = Math.round(zoom * 100) + '%';
  $('zoomOut').disabled = zoom <= 1; $('zoomIn').disabled = zoom >= ZMAX;
}
// Change the zoom while the point at (cx, cy) on the stage stays put. Default: the middle.
function zoomTo(z, cx, cy, smooth) {
  if (!flip) return;
  const st = $('stage'), w = $('bookWrap');
  z = Math.max(1, Math.min(ZMAX, z));
  if (cx == null) { cx = st.clientWidth / 2; cy = st.clientHeight / 2; }
  const ax = cx - w.offsetLeft, ay = cy - w.offsetTop;
  zx = ax - (ax - zx) * z / zoom; zy = ay - (ay - zy) * z / zoom; zoom = z;
  zoomMove(smooth); sharpenSoon();
}
function showZoom(on, z) {
  if (on && !flip) return;
  if (!on && !zooming) return;
  zooming = on; $('zoomBar').hidden = !on;
  $('zoomBtn').classList.toggle('on', on); $('zoomBtn').setAttribute('aria-pressed', on);
  clearTimeout(zoomT);
  if (on) {
    $('stage').classList.add('zoomed');
    // start in the middle of what is showing, so a cover on its own is centred too
    const vis = visibleIdx(), dx = vis.length > 1 || boardsNow || one ? 0 : (vis[0] === 0 ? pageW / 2 : -pageW / 2);
    zoomTo(z || 2, $('stage').clientWidth / 2 + dx, $('stage').clientHeight / 2, true);
  } else {
    zoom = 1; zx = zy = 0; if (flip) zoomMove(true);
    zoomT = setTimeout(() => $('stage').classList.remove('zoomed'), 240);
    sharpenSoon();
  }
}
const zoomStep = d => zooming ? zoomTo(Math.round((zoom + d * 0.25) * 4) / 4, null, null, true) : (d > 0 && showZoom(true, 1.5));
function sharpenSoon() { clearTimeout(sharpT); sharpRun++; sharpT = setTimeout(sharpen, 260); }
// Redraw the pages on show from the PDF at the zoomed size, so text and pictures stay crisp.
async function sharpen() {
  const run = sharpRun, vis = visibleIdx(), dpr = window.devicePixelRatio || 1;
  book.forEach((P, i) => { if (P.sharp && (zoom === 1 || !vis.includes(i))) { P.sharp.remove(); P.sharp.width = 0; P.sharp = null; P.sharpRes = 0; } });
  if (zoom === 1) return;
  const want = Math.min(zoom * dpr, Math.sqrt(24e6 / (pageW * pageH)));   // at most 24 megapixels a page
  for (const i of vis) {
    const P = book[i];
    if (!P || P.n == null || !P.rendered || want <= Math.min(dpr, 2) * 1.05 || (P.sharpRes >= want * 0.95 && P.sharpRes <= want * 2)) continue;
    try {
      const page = await pdf.getPage(P.n); if (run !== sharpRun) return;
      const vp = page.getViewport({ scale: pageW * want / page.getViewport({ scale: 1 }).width });
      const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      if (run !== sharpRun || !P.rendered || !P.full) { c.width = 0; if (run !== sharpRun) return; continue; }
      const T = curveTable(c.width, c.height, sideOf(i), i === 0 || i === book.length - 1);
      const b = bendRegion(c, 0, 0, T, true).canvas; if (b !== c) c.width = 0;
      b.className = 'base'; b.style.visibility = P.full.style.visibility;
      if (P.sharp) { P.sharp.remove(); P.sharp.width = 0; }
      P.full.after(b); P.sharp = b; P.sharpRes = want;
    } catch (e) { if (run === sharpRun) console.error(e); return; }
  }
}

// ---------- search ----------
let textCache = new Map(), hits = [], hitNow = -1, findRun = 0, findT = 0;
const measure = document.createElement('canvas').getContext('2d');
// Compare without fuss: ignore case, accents and curly quotes. Keeps a map back to the original letters.
function fold(str) {
  let out = ''; const map = [];
  for (let i = 0; i < str.length; i++) {
    const c = str[i].replace(/[\u2018\u2019]/, "'").replace(/[\u201c\u201d]/, '"').replace(/[\u2010-\u2014]/, '-').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
    for (const ch of c) { out += ch; map.push(i); }
  }
  map.push(str.length);
  return { out, map };
}
// A page's words, in reading order, with the parts they came from
function textOf(tc) {
  let text = ''; const parts = [];
  for (const it of tc.items) {
    if (typeof it.str !== 'string') continue;
    if (it.str) parts.push({ a: text.length, b: text.length + it.str.length, it, font: (tc.styles[it.fontName] || {}).fontFamily || 'sans-serif' });
    text += it.str + (it.hasEOL ? '\n' : '');
  }
  return { text, parts };
}
// a word may be split across two lines with a hyphen, and spaces may be line breaks
const phraseRe = q => new RegExp(q.split(/\s+/).map(w => [...w].map(c => c.replace(/[.*+?^${}()|[\]\\\/-]/g, '\\$&')).join('(?:[-\\u00ad]\\s*\\n\\s*)?')).join('\\s+'), 'gu');
async function pageText(doc, n) {
  if (textCache.has(n)) return textCache.get(n);
  const page = await doc.getPage(n), tc = await page.getTextContent(), vp = page.getViewport({ scale: 1 });
  const { text, parts } = textOf(tc);
  const t = Object.assign({ text, parts, vp }, fold(text));
  if (doc === pdf) textCache.set(n, t);
  return t;
}
// Where letters a..b of the page's text sit, as fractions of the page.
function hitBoxes(t, a, b) {
  const boxes = [];
  for (const p of t.parts) {
    const s = Math.max(a, p.a), e = Math.min(b, p.b); if (s >= e || !p.it.str.trim()) continue;
    measure.font = '100px ' + p.font;
    const full = measure.measureText(p.it.str).width || 1, at = k => measure.measureText(p.it.str.slice(0, k - p.a)).width / full * p.it.width;
    const [m0, m1, m2, m3, ox, oy] = p.it.transform, ul = Math.hypot(m0, m1) || 1, vl = Math.hypot(m2, m3) || 1, h = p.it.height || vl;
    const pt = (x, y) => t.vp.convertToViewportPoint(ox + m0 / ul * x + m2 / vl * y, oy + m1 / ul * x + m3 / vl * y);
    const c = [pt(at(s), -0.22 * h), pt(at(e), -0.22 * h), pt(at(s), 0.82 * h), pt(at(e), 0.82 * h)], xs = c.map(q => q[0] / t.vp.width), ys = c.map(q => q[1] / t.vp.height);
    boxes.push({ x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) });
  }
  return boxes;
}
function resetFind() { findRun++; textCache = new Map(); hits = []; hitNow = -1; $('findBox').value = ''; $('findInfo').textContent = ''; $('findList').innerHTML = ''; }
async function runFind() {
  const run = ++findRun, doc = pdf, q = fold($('findBox').value).out.trim(), list = $('findList'), info = $('findInfo');
  hits = []; hitNow = -1; list.innerHTML = ''; info.textContent = ''; book.forEach(drawHits);
  if (!doc || q.length < 2) { if (q) info.textContent = 'Type at least two letters.'; return; }
  const re = phraseRe(q);
  let letters = 0, pages = 0;
  for (let n = 1; n <= doc.numPages; n++) {
    let t; try { t = await pageText(doc, n); } catch (e) { if (run === findRun) console.error(e); continue; }
    if (run !== findRun || doc !== pdf) return;
    letters += t.text.trim().length;
    const first = hits.length; let m; re.lastIndex = 0;
    while ((m = re.exec(t.out)) && hits.length < 2000) {
      const a = t.map[m.index], b = t.map[m.index + m[0].length - 1] + 1;
      hits.push({ n, boxes: hitBoxes(t, a, b) });
      if (hits.length <= 400) addHitRow(hits.length - 1, n, t.text, a, b);
    }
    if (hits.length > first) { pages++; book.forEach((P, i) => { if (P.n === n) drawHits(P, i); }); }
    if (n < doc.numPages) info.textContent = 'Searching page ' + n + ' of ' + doc.numPages + '…';
  }
  info.textContent = !letters ? 'This PDF has no text to search. Its pages are probably scanned images.'
    : !hits.length ? 'Nothing found.'
    : hits.length + (hits.length === 1 ? ' match on ' : ' matches on ') + pages + (pages === 1 ? ' page' : ' pages') + (hits.length > 1 ? '. Enter goes to the next one.' : '.');
}
function snippet(tt, text, a, b, before = 32, after = 46) {
  const mk = document.createElement('mark'), tidy = x => x.replace(/\s+/g, ' ');
  let s = Math.max(0, a - before), e = Math.min(text.length, b + after);
  while (s > 0 && s < a && /\S/.test(text[s - 1])) s++;
  while (e < text.length && e > b && /\S/.test(text[e])) e--;
  mk.textContent = tidy(text.slice(a, b));
  tt.append((s ? '…' : '') + tidy(text.slice(s, a)), mk, tidy(text.slice(b, e)) + (e < text.length ? '…' : ''));
}
function addHitRow(i, n, text, a, b) {
  const row = document.createElement('button'), tt = document.createElement('span'), tp = document.createElement('span');
  tt.className = 'tt'; tp.className = 'tp'; tp.textContent = n; snippet(tt, text, a, b);
  row.append(tt, tp); row.onclick = () => goHit(i); $('findList').appendChild(row);
}
function goHit(i) {
  if (!hits.length) return;
  hitNow = (i + hits.length) % hits.length;
  const rows = [...$('findList').children]; rows.forEach((r, j) => r.classList.toggle('cur', j === hitNow));
  scrollToRow($('findList'), rows[hitNow]);
  book.forEach(drawHits); goToPdfPage(hits[hitNow].n);
  if (zooming && zoom > 1) setTimeout(() => {   // bring the match into view when zoomed in
    const h = document.querySelector('.hit.now'); if (!h || !zooming) return;
    const a = h.getBoundingClientRect(), b = $('stage').getBoundingClientRect();
    zx += b.left + b.width / 2 - (a.left + a.width / 2); zy += b.top + b.height / 2 - (a.top + a.height / 2); zoomMove(true);
  }, 1000);
}
function drawHits(P, bi) {
  if (!P || !P.el) return;
  P.el.querySelectorAll('.hit').forEach(h => h.remove());
  if (side !== 'find' || P.n == null) return;
  const T = curveTable(1000, 1000, sideOf(bi), bi === 0 || bi === book.length - 1);   // follow the bend at the spine
  hits.forEach((h, i) => { if (h.n === P.n) for (const b of h.boxes) {
    const d = document.createElement('div'), x0 = T.inv(b.x0 * 1000) / 10, x1 = T.inv(b.x1 * 1000) / 10;
    d.className = 'hit' + (i === hitNow ? ' now' : '');
    Object.assign(d.style, { left: x0 + '%', top: b.y0 * 100 + '%', width: Math.max(0.3, x1 - x0) + '%', height: (b.y1 - b.y0) * 100 + '%' });
    P.el.appendChild(d);
  } });
}

// ---------- history: recent magazines and the page reached, and favourites ----------
// Kept in this browser and, if you choose, in the LuxFolio file. Never recorded by a shareable copy, and never written into one.
const PREFS = ['finish', 'binding', 'side', 'thumbs', 'sound', 'autoEvery', 'autoLoop', 'remember', 'coverSize', 'list', 'theme', 'libSize', 'libSort', 'rateF', 'hidden', 'folders', 'shut', 'inside', 'libIn', 'animDef', 'cloth', 'backing', 'recN', 'recFill', 'photo', 'nlabel', 'nsaved', 'allLists'].map(k => 'fbanim:' + k), POS = 'fbanim:pos', RECENT = 'recent|', FAV = 'fav|';
const rangeOf = p => IDBKeyRange.bound(p, p + '\uffff'), recentRange = () => rangeOf(RECENT);
let favKeys = new Set(), docHandle = null;   // which PDFs have a star; where the open PDF is on disk
const pref = (k, d) => { try { const v = localStorage.getItem('fbanim:' + k); return v == null ? d : v; } catch (e) { return d; } };
const setPref = (k, v) => { if (!shared) try { localStorage.setItem('fbanim:' + k, v); } catch (e) {} };
let priv = false, docPriv = false;   // private reading: switched on for the next PDF; the open PDF was opened that way. Never stored.
let remember = pref('remember', '1') !== '0', histPaused = false;   // histPaused: history was just cleared, so leave the open PDF out of it
const recording = () => !shared && remember && !histPaused;
function positions() { try { return JSON.parse(localStorage.getItem(POS)) || {}; } catch (e) { return {}; } }
function savedPage(k) { return (!shared && remember && (positions()[k] || {}).n) || 1; }
function savePage(n) {
  if (shared || docPriv || !remember || (histPaused && !favKeys.has(storeKey)) || !storeKey || !n) return;
  const p = positions(); if (p[storeKey] && p[storeKey].n === n) return;
  p[storeKey] = { n, t: Date.now() };
  for (const k of Object.keys(p).sort((a, b) => p[b].t - p[a].t).slice(100)) if (!favKeys.has(k)) delete p[k];
  try { localStorage.setItem(POS, JSON.stringify(p)); } catch (e) {}
  listsChanged(Math.max(15000, 60000 - (Date.now() - nfileAt)));   // the whole file is written each time, so at most once a minute while pages turn
}
function writePositions(p) { try { if (Object.keys(p).length) localStorage.setItem(POS, JSON.stringify(p)); else localStorage.removeItem(POS); } catch (e) {} }
function forgetPage(k) { const p = positions(); delete p[k]; writePositions(p); }
// What the opening screen needs to show a PDF again: its cover, and where the file is (never a copy of it).
async function describeDoc(k, name, handle) {
  const doc = pdf, rec = { key: k, name, title: docTitle, pages: doc.numPages, when: Date.now(), cover: '', path: await pathIn(handle), handle: handle || null };
  try { const had = await idbDo('readonly', s => s.get(RECENT + k)) || await idbDo('readonly', s => s.get(FAV + k)); if (had && had.cover) { const im = new Image(); im.src = had.cover; await im.decode(); if (im.naturalWidth > 740 || im.naturalHeight > 940) rec.cover = had.cover; } } catch (e) {}   // the same PDF has the same cover, unless it is a small one from the file
  if (!rec.cover) try {
    const page = await doc.getPage(1), v1 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: Math.min(760 / v1.width, 960 / v1.height) });
    const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise; rec.cover = c.toDataURL('image/jpeg', 0.8);
  } catch (e) {}
  return storeKey === k && doc === pdf ? rec : null;
}
async function putRec(prefix, rec) {
  try { await idbDo('readwrite', s => s.put(rec, prefix + rec.key)); }
  catch (e) { rec.handle = null; await idbDo('readwrite', s => s.put(rec, prefix + rec.key)); }
}
async function addRecent(k, name, handle) {
  if (shared || docPriv || !(recording() || favKeys.has(k))) return;
  const rec = await describeDoc(k, name, handle); if (!rec) return; markHere(k);
  try {
    const fav = await idbDo('readonly', s => s.get(FAV + k)), old = await idbDo('readonly', s => s.get(RECENT + k));
    if (!rec.handle) { rec.handle = (old && old.handle) || (fav && fav.handle) || null; rec.path = (old && old.path) || (fav && fav.path) || ''; }
    if (storeKey === k) docHandle = rec.handle;
    if (recording()) { await putRec(RECENT, { ...rec }); if (!recording()) await idbDo('readwrite', s => s.delete(RECENT + k)); }
    if (fav && favKeys.has(k)) { await putRec(FAV, { ...rec, when: fav.when }); if (!favKeys.has(k)) await idbDo('readwrite', s => s.delete(FAV + k)); }   // keep its cover and location fresh
  } catch (e) { console.error(e); }
  showRecents(); listsChanged(); syncNotes(false);
}
const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.3s-7.6-4.6-9.3-9.4C1.5 7.6 3.8 4.4 7.1 4.4c2 0 3.7 1.1 4.9 2.8 1.2-1.7 2.9-2.8 4.9-2.8 3.3 0 5.6 3.2 4.4 6.5-1.7 4.8-9.3 9.4-9.3 9.4z"/></svg>';   // favourites are a heart; stars are for ratings
const RSTAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.1 6.3 20.3l1.2-6.4L2.8 9.5l6.4-.8z"/></svg>';
function paintStar(b, on, title) {
  b.classList.toggle('faved', on); b.setAttribute('aria-pressed', on);
  b.title = on ? 'Remove from favourites' : 'Add to favourites'; b.setAttribute('aria-label', b.title + (title ? ': ' + title : ''));
}
function markFav() {
  if (!$('rateBar').children.length) starRow($('rateBar'), () => storeKey); paintRow($('rateBar'), rateOf(storeKey));
  const on = !!storeKey && favKeys.has(storeKey); paintStar($('favBtn'), on); $('favBtn').title += ' (V)'; $('favBtn').classList.toggle('on', on);
  let nFav = favKeys.size; try { nFav = [...favKeys].filter(isHere).length; } catch (e) {}   // the ones this computer shows, unless all are wanted
  $('tabFav').lastElementChild.textContent = 'Favourites' + (nFav ? ' (' + nFav + ')' : '');
}
// Favourites stay until their star is taken off or they are cleared, whatever happens to the history.
async function setFav(rec, on) {
  if (shared) return;
  if (on) { favKeys.add(rec.key); markHere(rec.key); await putRec(FAV, { ...rec, page: undefined, when: rec.favWhen || Date.now() }); if (rec.page > 1 && remember) { const p = positions(); if (!p[rec.key]) { p[rec.key] = { n: rec.page, t: Date.now() }; writePositions(p); } } }
  else {
    favKeys.delete(rec.key); rec.page = savedPage(rec.key); await idbDo('readwrite', s => s.delete(FAV + rec.key));
    if (!await idbDo('readonly', s => s.get(RECENT + rec.key))) forgetPage(rec.key);   // nothing else is remembering it
  }
  if (on && rec.key === storeKey) keepSplit(); if (!on) dropSplits([rec.key], await liveKeys());
  markFav(); listsChanged(); syncNotes(!noteAsked);
}
async function toggleDocFav() {
  if (!pdf || shared || docPriv) return;
  const k = storeKey, on = !favKeys.has(k);
  try {
    if (on) { const rec = await describeDoc(k, fileName, docHandle); if (!rec) return; await setFav(rec, true); savePage(+$('pageInput').value); }
    else await setFav({ key: k }, false);
    toast(on ? 'Added to favourites' : 'Removed from favourites');
  } catch (e) { console.error(e); favKeys[on ? 'delete' : 'add'](k); markFav(); toast('Could not change your favourites'); }
}
const RECMAX = 200;   // how many are remembered; how many are shown is up to you, on each computer
let recN = Math.max(1, Math.min(RECMAX, Math.round(+pref('recN', 9)) || 9)), recFill = pref('recFill', '0') === '1', fitT = 0;
function fitRecents() {
  const box = $('recentList'), cards = [...box.querySelectorAll('.rcard')]; if (!cards.length || listTab !== 'recent' || !box.checkVisibility()) return;
  let n = recN;
  if (recFill) {
    cards.forEach((c, i) => { c.hidden = i > 11; }); const d = $('shelf'), gap = parseFloat(getComputedStyle(box).columnGap) || 0, w = cards[0].offsetWidth, h = Math.max(...cards.slice(0, 12).map(c => c.offsetHeight));
    const top = box.getBoundingClientRect().top - d.getBoundingClientRect().top + d.scrollTop, room = d.clientHeight - top - 14;
    n = Math.max(1, Math.floor((box.clientWidth + gap + 1) / (w + gap))) * Math.max(1, Math.floor((room + gap) / (h + gap)));
  }
  cards.forEach((c, i) => { c.hidden = i >= n; });
}
const fitSoon = () => { clearTimeout(fitT); fitT = setTimeout(fitRecents, 60); };
let listTab = 'recent';   // always opens on Recent
if (!shared) try { localStorage.removeItem('fbanim:list'); } catch (e) {}
// Several computers share one LuxFolio file, but each may have different PDFs. Recent and Favourites show the ones this
// computer has: in its Library, or opened here (which leaves a link to the file). The rest stay in the file, out of sight.
let allLists = pref('allLists', '0') === '1', hereKeys = null;
async function findHere(recs) {
  const s = new Set(lib.items.map(x => x.key));
  try { const l = await idbDo('readonly', st => st.get(LIST)); if (l && Array.isArray(l.items)) for (const x of l.items) s.add(x.key); } catch (e) {}
  for (const r of recs) if (r.handle) s.add(r.key);
  for (const k of hereList()) s.add(k);
  if (!s.size && !dirIds().length) return null;
  if (storeKey) s.add(storeKey);
  return s;
}
const isHere = k => allLists || !hereKeys || hereKeys.has(k);
// The PDFs opened on this computer, in case the browser kept no link to the file. Cleared with the viewing history.
const HERE = 'fbanim:here', hereList = () => { try { const a = JSON.parse(localStorage.getItem(HERE)); return Array.isArray(a) ? a.filter(x => typeof x === 'string') : []; } catch (e) { return []; } };
function markHere(k) { if (!k || shared || docPriv) return; const a = hereList().filter(x => x !== k); a.unshift(k); try { localStorage.setItem(HERE, JSON.stringify(a.slice(0, 400))); } catch (e) {} if (hereKeys) hereKeys.add(k); }
let recSee = null;   // covers are put in as they come into view
async function showRecents() {
  if (shared) return;
  const box = $('recentList'); let all = [], favs = [];
  try { favs = await idbDo('readonly', s => s.getAll(rangeOf(FAV))); if (remember) all = await idbDo('readonly', s => s.getAll(recentRange())); } catch (e) {}
  favKeys = new Set(favs.map(f => f.key)); markFav();
  all.sort((a, b) => b.when - a.when); favs.sort((a, b) => b.when - a.when);
  const gone = all.splice(RECMAX).map(x => x.key); for (const k of gone) await idbDo('readwrite', s => s.delete(RECENT + k)).catch(() => {}); if (gone.length) dropSplits(gone, favKeys);
  hereKeys = await findHere([...all, ...favs]); if (!allLists && hereKeys) { all = all.filter(x => hereKeys.has(x.key)); favs = favs.filter(x => hereKeys.has(x.key)); } markFav();
  $('recents').hidden = !all.length && !favs.length && !dirIds().length; noHandle = [...all, ...favs].some(x => !x.handle); showFix();
  const inLib = listTab === 'lib' && !$('recents').hidden, inFav = listTab === 'fav', list = inFav ? favs : all;
  $('tabLib').hidden = !window.showDirectoryPicker; $('drop').classList.toggle('hd', !$('recents').hidden); $('drop').classList.toggle('lib', inLib); $('libPane').hidden = !inLib; $('findWrap').hidden = !dirIds().length; sayReading(); libTab(); sizeSlider(inLib); saySplit();
  for (const [id, on] of [['tabRecent', !inFav && !inLib], ['tabFav', inFav], ['tabLib', inLib]]) { $(id).classList.toggle('on', on); $(id).setAttribute('aria-pressed', on); }
  if (recSee) recSee.disconnect(); box.innerHTML = ''; if (inLib) { for (const c of $('libGrid').querySelectorAll('.rcard')) { paintStar(c.querySelector('.star'), favKeys.has(c.dataset.key), c.title); const r = c.querySelector('.rate'); if (r) paintRow(r, rateOf(c.dataset.key)); } return; }
  if (!list.length) {
    const d = document.createElement('div'); d.className = 'empty';
    d.textContent = inFav ? 'No favourites yet. Click the heart on a cover, or the heart in the toolbar while you are reading.' : 'No recent magazines.';
    box.appendChild(d); return;
  }
  if (document.body.classList.contains('loaded') && !document.body.classList.contains('library')) return;   // behind an open PDF: made when it is next shown
  recSee = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { recSee.unobserve(e.target); e.target.draw(); } }, { root: $('shelf'), rootMargin: '500px' });
  for (const rec of list) {
    const card = document.createElement('div'), go = document.createElement('button'), st = document.createElement('button');
    const cov = document.createElement('span'), nm = document.createElement('span'), at = document.createElement('span');
    card.className = 'rcard'; go.className = 'go'; st.className = 'star'; cov.className = 'cover'; nm.className = 'nm'; at.className = 'at';
    card.draw = () => { if (rec.cover) { const im = new Image(); im.alt = ''; im.src = rec.cover; im.style.height = '100%'; im.style.objectFit = 'contain'; cov.appendChild(im); } };
    nm.textContent = rec.title; go.title = tipOf(rec); at.textContent = 'Page ' + savedPage(rec.key) + ' of ' + rec.pages;
    go.append(cov, nm, at); go.onclick = () => openRecent(rec);
    st.innerHTML = STAR; paintStar(st, favKeys.has(rec.key), rec.title);
    if (inFav) rec.favWhen = rec.when;
    // an unstarred favourite stays on screen until you leave the list, so a slip can be put right with a second click
    st.onclick = async () => {
      const on = !favKeys.has(rec.key);
      try { await setFav(rec, on); } catch (e) { console.error(e); toast('Could not change your favourites'); showRecents(); return; }
      paintStar(st, on, rec.title); card.classList.toggle('gone', inFav && !on);
    };
    card.append(go, st, locBtn(rec)); cardRate(card, rec.key, rec.title); recSee.observe(card);
    if (!inFav) {
      const rm = document.createElement('button'); rm.className = 'rm';
      rm.textContent = '×'; rm.title = 'Remove from history'; rm.setAttribute('aria-label', 'Remove ' + rec.title + ' from history');
      rm.onclick = async () => { if (rec.key === storeKey) histPaused = true; if (!favKeys.has(rec.key)) forgetPage(rec.key); await idbDo('readwrite', s => s.delete(RECENT + rec.key)).catch(() => {}); dropSplits([rec.key], await liveKeys()); showRecents(); listsChanged(); syncNotes(!noteAsked); };
      card.appendChild(rm);
    }
    box.appendChild(card);
  }
  fitRecents();
}
function setTab(t) { listTab = t; $('shelf').scrollTop = 0; $('libFind').blur(); if (t !== 'lib') $('libFind').value = libQ = ''; hideAsk(''); showRecents(); if (t === 'lib') openLib(true); else libPause(); }
// The same magazine under a new name or size: move its place and its star across.
async function moveRec(oldKey, k) {
  freshSplits(); freshRates();
  if (splits[oldKey]) { if (!splits[k]) splits[k] = splits[oldKey]; delete splits[oldKey]; writeSplits(); }
  if (rates[oldKey]) { if (!rates[k]) rates[k] = rates[oldKey]; delete rates[oldKey]; keepRates(); listsChanged(); }
  const p = positions(); if (p[oldKey] && !p[k]) p[k] = p[oldKey]; delete p[oldKey]; writePositions(p);
  moveNotes(oldKey, k);
  const fav = await idbDo('readonly', s => s.get(FAV + oldKey));
  if (fav) { favKeys.delete(oldKey); favKeys.add(k); await putRec(FAV, { ...fav, key: k }); await idbDo('readwrite', s => s.delete(FAV + oldKey)); }
  await idbDo('readwrite', s => s.delete(RECENT + oldKey));
}
let findAgain = null;   // the magazine being looked for after its file was moved
const lostKeys = new Set(); let goAfter = null;   // PDFs not found in the folder; the page to show once a PDF is open
async function openRecent(rec, page, q) {
  goAfter = page ? { k: rec.key, name: rec.name, n: page, q } : null;
  if (pdf && rec.key === storeKey && priv === docPriv) { showLibrary(false); if (q) landOn(page, q).catch(console.error); return; }
  if (lostKeys.delete(rec.key)) { chooseFile(rec); return; }
  const ask = { mode: 'read' }; let h = null, may = false;   // the browser asks before an old file is read again
  try {
    const root = +idOf(rec.path); if (rec.path && dirs[root]) { may = await mayRead(root, true); if (may) h = await byPath(rec); }
    if (!h && rec.handle) {
      if (await rec.handle.queryPermission(ask) !== 'granted' && await rec.handle.requestPermission(ask) !== 'granted') { toast('The browser was not allowed to open that file'); return; }
      try { await rec.handle.getFile(); h = rec.handle; } catch (e) { if (e.name !== 'NotFoundError') throw e; }
    }
    if (!h && dirIds().length) { for (const id of dirIds()) if (await mayRead(id, true)) may = true; if (may) h = await searchFolder(rec); }
    if (!h && dirIds().length && !may) { toast('The browser was not allowed to look in your PDF ' + (dirIds().length > 1 ? 'folders' : 'folder')); return; }
    if (!h) {
      if (may) { lostKeys.add(rec.key); toast('“' + rec.name + '” is not in your PDF folder' + (dirIds().length > 1 ? 's' : '') + '. Click it again to find it yourself.'); }
      else { toast(rec.handle ? '“' + rec.name + '” has been moved or renamed. Please find it again.' : 'Please choose “' + rec.name + '” again'); chooseFile(rec); }
      return;
    }
    const file = await h.getFile(), k = 'fbanim:' + file.name + ':' + file.size;
    const here = k === rec.key || priv ? '' : await pathIn(h), sure = !!rec.path && !!dirs[+idOf(rec.path)] && here === bare(rec.path);   // the same place in the folders
    if (k !== rec.key && !priv) if (sure || confirm('LuxFolio found a “' + file.name + '” in another folder' + (here ? ' (' + placeOf(upOf(full(here))) + ')' : '') + ', but it is not the same size as the one you had.\n\nIs it a newer version of the same PDF? Choose OK to carry your page, rating and notes over to it, or Cancel to just open it.')) await moveRec(rec.key, k);   // the PDF has been saved again since: carry the place over to the new version
      else goAfter = null;   // another PDF: the page asked for was in the old one
    await openFile(file, h);
  } catch (e) { toast('Could not open that file'); console.warn(e); }
}
// ---------- the PDF folders ----------
// Up to three folders, with any number inside each. Knowing them means a PDF can be found again wherever it is moved to in there,
// and that a list read back from the LuxFolio file can be opened without finding each PDF by hand.
// A path in the first folder is written plainly; in the others it starts with the folder's number and a colon, which no real name can hold.
const LDIR = 'lib|dir', DIRMAX = 3, dirKey = id => id === 1 ? LDIR : LDIR + id; let noHandle = false;
const dirs = {};   // number -> the browser's link to the folder
const tidyFolders = d => { const s = {}; for (let i = 1; i <= DIRMAX; i++) { const q = d && d.s && d.s[i]; if (q && typeof q.n === 'string' && q.n) s[i] = { n: q.n, l: typeof q.l === 'string' ? q.l.slice(0, 40) : '', w: typeof q.w === 'string' ? q.w.slice(0, 400) : '' }; } return { at: +(d && d.at) || 0, s }; };
let folders = (() => { try { return tidyFolders(JSON.parse(pref('folders', 'null'))); } catch (e) { return { at: 0, s: {} }; } })();   // their names, which outlive the links
const dirIds = () => Object.keys(dirs).map(Number), lostDirs = () => Object.keys(folders.s).map(Number).filter(i => !dirs[i]);
const freeDir = () => { for (let i = 1; i <= DIRMAX; i++) if (!dirs[i] && !folders.s[i]) return i; return 0; };
const full = p => /^\d:/.test(p) ? p : '1:/' + p, bare = p => p.replace(/^1:\//, ''), idOf = p => full(p || '')[0];
function keepFolders(f) { folders = f; if (f.at) setPref('folders', JSON.stringify(f)); }
// w is where it is in Windows, if you have said
function setFolder(id, n, l, w) { const s = { ...folders.s }; if (n) s[id] = { n, l, w: w != null ? w : s[id] && s[id].n === n ? s[id].w || '' : '' }; else delete s[id]; keepFolders({ at: Date.now(), s }); }
const rawName = i => (folders.s[i] || {}).l || (dirs[i] && dirs[i].name) || (folders.s[i] || {}).n || 'PDFs';
function dirName(id) { let n = 1; for (let i = 1; i < id; i++) if ((dirs[i] || folders.s[i]) && rawName(i) === rawName(id)) n++; return rawName(id) + (n > 1 ? ' (' + n + ')' : ''); }
const several = () => new Set([...dirIds(), ...lostDirs()]).size > 1;
const quoted = ids => ids.map(i => '“' + dirName(i) + '”').join(', ').replace(/, ([^,]*)$/, ' and $1');
// The browser tells LuxFolio a folder's name and what is inside it, but never where it is on the disk. So you can say where it is,
// once for each PDF folder, and from then on every PDF's full place can be shown. Kept in this browser only.
function setWin(id, text) {   // says what is wrong, or nothing
  const w = text.trim().replace(/^"+|"+$/g, '').replace(/\//g, '\\').replace(/\\+$/, ''), n = (dirs[id] || {}).name || (folders.s[id] || {}).n || '', last = w.slice(w.lastIndexOf('\\') + 1);
  if (w && !/^([a-z]:($|\\)|\\\\[^\\])/i.test(w)) return 'That doesn’t look like a Windows location. It should start like C:\\ or D:\\.';
  if (w && !/^[a-z]:$/i.test(w) && /[^\\\/:]/.test(n) && !/^[a-z]:/i.test(n) && last.toLowerCase() !== n.toLowerCase()) return 'That ends in “' + last + '”, but this folder is called “' + n + '”. Open “' + n + '” itself in File Explorer and copy its location.';
  setFolder(id, n, (folders.s[id] || {}).l || '', w); return '';
}
const winOf = p => { const q = full(p).split('/'), w = (folders.s[+q.shift()[0]] || {}).w; return w ? [w, ...q].join('\\') + (q.length || !/:$/.test(w) ? '' : '\\') : ''; };
const placeOf = p => winOf(p) || (q => [dirName(+q.shift()[0]), ...q].join(' › '))(full(p).split('/'));
const copiesOf = k => lib.items.filter(x => x.key === k);
function tipOf(rec) { const c = copiesOf(rec.key), at = c.length ? c.map(x => x.path) : rec.path && dirs[+idOf(rec.path)] ? [rec.path] : []; return rec.name + (at.length ? '\n' + at.slice(0, 6).map(p => 'In ' + placeOf(upOf(full(p)))).join('\n') : ''); }
// A path as a person would say it: the folder's name first if there is more than one
const crumbs = p => { const q = full(p).split('/'), id = +q.shift()[0]; return (several() || !q.length ? [dirName(id), ...q] : q).join(' › '); };
async function mayRead(id, ask) {
  const m = { mode: 'read' }, d = dirs[id]; if (!d) return false;
  try { return await d.queryPermission(m) === 'granted' || (!!ask && await d.requestPermission(m) === 'granted'); } catch (e) { return false; }
}
async function pathIn(h) { if (h) for (const id of dirIds()) try { const p = await dirs[id].resolve(h); if (p) return bare(id + ':/' + p.join('/')); } catch (e) {} return ''; }
const sizeOf = rec => +rec.key.slice(rec.key.lastIndexOf(':') + 1);
async function byPath(rec) {
  if (!rec.path) return null;
  try {
    const parts = full(rec.path).split('/'), last = parts.pop(); let d = dirs[+parts.shift()[0]]; if (!d) return null;
    for (const p of parts) d = await d.getDirectoryHandle(p);
    const h = await d.getFileHandle(last); await h.getFile(); return h;
  } catch (e) { return null; }   // moved, so look for it
}
// Goes through folders level by level, a few at a time.
async function byLevels(level, look) { for (let deep = 0; level.length && deep <= 12; deep++) { const next = []; for (let i = 0; i < level.length; i += 8) await Promise.all(level.slice(i, i + 8).map(x => look(x, next))); level = next; } }
async function listFolder() {
  const out = []; let left = 50000;
  const walk = root => byLevels([root], async (d, next) => { try { for await (const h of d.values()) { if (--left < 0) return; if (h.kind === 'file') { if (/\.pdf$/i.test(h.name)) out.push(h); } else if (!/^[.$]/.test(h.name)) next.push(h); } } catch (e) {} });   // a folder that may not be read is passed over
  for (const id of dirIds()) if (await mayRead(id)) await walk(dirs[id]);
  return out;
}
// The same name and size is the same PDF. The same name with another size is a newer version, but only if there is just one.
async function searchFolder(rec, files) {
  const same = (files || await listFolder()).filter(h => h.name.toLowerCase() === rec.name.toLowerCase());
  for (const h of same) try { if ((await h.getFile()).size === sizeOf(rec)) return h; } catch (e) {}
  return same.length === 1 ? same[0] : null;
}
async function linkFolder(id) {
  if (!window.showDirectoryPicker) { toast('This browser cannot use folders. Chrome and Edge can.'); return; }
  let dir; try { dir = await showDirectoryPicker({ id: 'luxpdfs', mode: 'read' }); } catch (e) { if (e.name !== 'AbortError') { console.error(e); toast('That folder could not be used. Please choose another.'); } return; }
  for (const i of dirIds()) if (i !== id) {
    const d = dirs[i], over = await d.resolve(dir).catch(() => null) || await dir.resolve(d).catch(() => null);
    if (over) { toast('That folder overlaps with “' + dirName(i) + '”, so it was not added.'); return; }
  }
  if (!id) id = lostDirs().find(i => folders.s[i].n === dir.name) || freeDir() || lostDirs()[0]; if (!id) return;
  const same = dirs[id] ? await dirs[id].isSameEntry(dir).catch(() => false) : !!folders.s[id] && folders.s[id].n === dir.name;
  if (!same) await forgetDir(id);   // hidden folders and covers belong to the folder they were in
  const was = folders.s[id]; dirs[id] = dir; if (!was || was.n !== dir.name) setFolder(id, dir.name, was ? was.l : '');
  try { await idbDo('readwrite', s => s.put(dir, dirKey(id))); } catch (e) { console.error(e); }
  if (!await mayRead(id, true)) { toast('The browser was not allowed to look in that folder'); showRecents(); return; }
  toast('Looking for your PDFs…');
  const files = await listFolder(), keys = new Set(), found = new Set();
  for (const pre of [RECENT, FAV]) for (const rec of await idbDo('readonly', s => s.getAll(rangeOf(pre)))) {
    keys.add(rec.key); const was = rec.path || '';
    rec.path = await pathIn(rec.handle); let ok = !!rec.handle && !!rec.path && !!await byPath(rec);
    if (!ok) { const h = await searchFolder(rec, files); if (h) { rec.handle = h; rec.path = await pathIn(h); ok = true; } else if (!rec.handle) rec.path = was; }
    if (ok) found.add(rec.key);
    if (await idbDo('readonly', s => s.get(pre + rec.key))) await putRec(pre, rec);
  }
  await showRecents(); listsChanged(); syncNotes(false); if (listTab === 'lib') openLib(false);
  const set = dirIds().length > 1 ? '“' + dirName(id) + '” added' : 'PDF folder set';
  toast(!keys.size || dirIds().length > 1 ? set : found.size === keys.size ? set + '. All your PDFs are in it.' : set + '. Found ' + found.size + ' of ' + keys.size + ' PDFs.');
}
// Let go of what is known about the PDFs in one folder. Nothing on the disk is touched.
async function forgetDir(id) {
  const left = hidden.list.filter(h => idOf(h) !== String(id)); if (left.length !== hidden.list.length) setHidden(left);
  keepShut(d => idOf(d) === String(id)); await loadLib(); libPause(); lib.done = lib.done.filter(i => i !== id); lib.items = lib.items.filter(x => idOf(x.path) !== String(id)); libAt = 0; if (idOf(libDir) === String(id)) libDir = '';
  const stay = new Set(lib.items.map(x => x.key)); for (const k of Object.keys(lib.seen)) if (!stay.has(k)) { delete lib.seen[k]; libTried.delete(k); }
  await keepLib(); for (const k of await idbDo('readonly', s => s.getAllKeys(rangeOf(COV)))) if (!stay.has(k.slice(COV.length))) await idbDo('readwrite', s => s.delete(k));
  await dropText(k => !stay.has(k));
}
async function removeDir(id) {
  const name = dirName(id); await forgetDir(id); delete dirs[id]; setFolder(id); await idbDo('readwrite', s => s.delete(dirKey(id)));
  for (const pre of [RECENT, FAV]) for (const rec of await idbDo('readonly', s => s.getAll(rangeOf(pre)))) if (rec.path && idOf(rec.path) === String(id)) await putRec(pre, { ...rec, path: '' });
  await showRecents(); listsChanged(); syncNotes(false); if (listTab === 'lib') openLib(false); toast('“' + name + '” removed from LuxFolio. Its PDFs have not been touched.');
}
const useFolder = id => linkFolder(id).catch(e => { console.error(e); toast('That folder could not be used. Please choose another.'); });
function drawDirs() {
  const box = $('dirList'); if (box.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return; box.innerHTML = '';
  for (const id of [...new Set([...dirIds(), ...lostDirs()])].sort()) {
    const r = document.createElement('div'), i = document.createElement('input'), s = document.createElement('small'), b = document.createElement('div'), ch = document.createElement('button'), rm = document.createElement('button'), real = dirs[id] ? dirs[id].name : folders.s[id].n;
    r.className = 'drow'; b.className = 'db'; i.value = rawName(id); i.maxLength = 40; i.setAttribute('list', 'dirNames'); i.setAttribute('aria-label', 'What to call the folder ' + real); i.title = 'What to call it in LuxFolio'; i.spellcheck = false;
    i.onfocus = () => i.select(); i.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') i.blur(); };
    i.onchange = () => { const v = i.value.trim(); setFolder(id, real, v === real ? '' : v); setTimeout(drawDirs); if (listTab === 'lib') drawLib(); };
    s.textContent = dirs[id] ? 'The folder “' + real + '”' : 'The folder “' + real + '”. Choose it again to use it here.';
    const wi = document.createElement('input'); wi.value = (folders.s[id] || {}).w || ''; wi.spellcheck = false; wi.placeholder = 'Where in Windows? e.g. D:\\' + real; wi.title = 'So that LuxFolio can show where each PDF is. Open the folder in File Explorer, click its address bar, copy, and paste here.'; wi.setAttribute('aria-label', 'Where ' + real + ' is in Windows'); wi.style.marginTop = '6px'; wi.onkeydown = i.onkeydown; wi.onchange = () => { const no = setWin(id, wi.value); if (no) toast(no); else { setTimeout(drawDirs); if (listTab === 'lib') drawLib(); } };
    ch.textContent = dirs[id] ? 'Change…' : 'Choose again…'; ch.onclick = () => useFolder(id); rm.textContent = 'Remove'; rm.title = 'Take it out of LuxFolio. Its PDFs are not touched.'; rm.onclick = () => removeDir(id).catch(console.error);
    for (const q of [ch, rm]) q.setAttribute('aria-label', q.textContent.replace('…', '') + ' ' + dirName(id)); b.append(ch, rm); r.append(i, s, ...(/Windows/.test(navigator.userAgent) ? [wi] : []), b); box.append(r);
  }
}
// What the opening screen and Settings say about the two folders.
function showFix() {
  if (shared) return;
  const back = !!nb.i && !ndir, gone = lostDirs(), lost = noHandle && (gone.length > 0 || !dirIds().length) && listTab !== 'lib', theirs = 'your PDF folder' + (gone.length > 1 ? 's' : '') + (gone.length ? ' (' + quoted(gone) + ')' : ''), wait = !!ndir && listsWait && nproblem === 'locked', here = hereFolder();
  $('fixSay').textContent = back && lost ? 'These came back from your LuxFolio file. To carry on as before, choose the folder LuxFolio is in' + (here ? ' (' + here + ')' : '') + ', and ' + theirs + '.'
    : back ? 'Your LuxFolio file was found. Choose the folder it is in' + (here ? ' (' + here + ')' : '') + ', so new changes are saved to it.'
    : lost ? 'LuxFolio does not know where some of these PDFs are. Choose ' + theirs + ' and it will find them.' : 'Your latest changes are not in your LuxFolio file yet.';
  $('fixFile').textContent = back ? 'Choose the LuxFolio folder…' : 'Save them now'; $('fixFile').hidden = !back && !wait; $('fixPdf').hidden = !lost; $('fixPdf').textContent = gone.length ? 'Choose “' + dirName(gone[0]) + '”…' : 'Choose your PDF folder…';
  $('fixBar').hidden = !(back || lost || wait) || !window.showDirectoryPicker;
  const many = dirIds().length + gone.length;
  $('ldirSay').textContent = many ? 'Everything in them, and in the folders inside, is in your Library. You can have up to ' + DIRMAX + '.' : 'Choose the main folder you keep PDFs in. You can add up to ' + DIRMAX + ', such as one on this PC, one in OneDrive and one in Google Drive.';
  $('ldirBtn').textContent = many ? 'Add another folder…' : 'Choose folder…'; $('ldirBtn').hidden = many >= DIRMAX; drawDirs();
  sayHidden();
  const [say, btn] = whereNotes(); $('ndirSay').textContent = (inDownloads() ? 'LuxFolio is in your Downloads folder, where websites can put files too, so it will not read a notes file from there by itself. Move it to a folder of its own. ' : '') + (nb.i || ndir ? '' : 'Favourites, recents, bookmarks, notes and animations. ') + say + (btn && !ndir && here ? ' Best folder to choose: ' + here : ''); $('ndirBtn').textContent = btn; $('ndirBtn').hidden = !btn;
  const lb = $('ndirLabel'); lb.hidden = !ndir || shared; if (document.activeElement !== lb) lb.value = pref('nlabel', '');
}
$('fixFile').onclick = $('ndirBtn').onclick = () => linkNotes();
$('ndirLabel').oninput = e => { setPref('nlabel', e.target.value.slice(0, 60)); const [say] = whereNotes(); $('ndirSay').textContent = say; if (ndir) $('notesWhere').textContent = say; };
$('ndirLabel').onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') e.target.blur(); };
$('ndirLabel').onchange = e => { const v = e.target.value.trim(); if (v) setPref('nlabel', v); else try { localStorage.removeItem('fbanim:nlabel'); } catch (x) {} showFix(); showNotes(); };
$('fixPdf').onclick = () => useFolder(lostDirs()[0]); $('ldirBtn').onclick = () => useFolder();
// Favourites keep their page when only the history is cleared. With everything = true no page is kept at all.
async function clearHistory(everything) {
  histPaused = true;
  const keep = new Set(everything ? [] : (await idbDo('readonly', s => s.getAllKeys(rangeOf(FAV)))).map(k => k.slice(FAV.length)));
  const p = positions(); for (const k of Object.keys(p)) if (!keep.has(k)) delete p[k];
  writePositions(p);
  try { const a = hereList().filter(k => keep.has(k)); a.length ? localStorage.setItem(HERE, JSON.stringify(a)) : localStorage.removeItem(HERE); } catch (e) {}
  await idbDo('readwrite', s => s.delete(recentRange())); dropSplits(Object.keys(splits), new Set(keep));
  resetFind(); book.forEach(drawHits); await showRecents();
}
async function clearFavourites() {
  const favs = (await idbDo('readonly', s => s.getAllKeys(rangeOf(FAV)))).map(k => k.slice(FAV.length));
  const recent = new Set((await idbDo('readonly', s => s.getAllKeys(recentRange()))).map(k => k.slice(RECENT.length)));
  favKeys = new Set();
  await idbDo('readwrite', s => s.delete(rangeOf(FAV)));
  const p = positions(); for (const k of favs) if (!recent.has(k)) delete p[k];
  writePositions(p); dropSplits(favs, recent); await showRecents();
}
async function clearWork() {
  for (const k of Object.keys(localStorage)) if (k.startsWith('fbanim:') && k !== POS && k !== NOTES && k !== SPL && k !== HERE && k !== RATES && !PREFS.includes(k)) localStorage.removeItem(k);
  const keys = await idbDo('readonly', s => s.getAllKeys());
  for (const k of keys) if (!String(k).startsWith(RECENT) && !String(k).startsWith(FAV) && k !== NDIR && !String(k).startsWith(LDIR) && k !== GKEY && !String(k).startsWith(COV) && !String(k).startsWith(TXT) && !String(k).startsWith(SNP) && k !== LIST) await idbDo('readwrite', s => s.delete(k));
}
// ---------- the library: everything in the PDF folders ----------
// Names, folders and covers are kept in this browser so it opens quickly. Folders are only ever read.
const COV = 'cov|', LIST = 'libr|list';
// Paths here always start with the folder's number. done lists the folders that have been looked through before.
let lib = { items: [], seen: {}, done: [] }, libDir = '', libQ = '', libRun = 0, libAt = 0, libSay = '', libLoaded = null, libAsk = [], libGone = [], libGot = '';
let hidden = (() => { try { return tidyHidden(JSON.parse(pref('hidden', 'null'))); } catch (e) { return { at: 0, list: [] }; } })();
function tidyHidden(h) { return h && Array.isArray(h.list) ? { at: +h.at || 0, list: [...new Set(h.list.filter(x => typeof x === 'string' && x))].slice(0, 500) } : { at: 0, list: [] }; }
const inDir = (path, dir) => { const p = path.toLowerCase(), d = dir.toLowerCase(); return p === d || p.startsWith(d + '/'); };
const isHidden = path => hidden.list.some(h => inDir(path, full(h)));
function keepHidden(h) { hidden = h; if (h.at) setPref('hidden', JSON.stringify(h)); sayHidden(); }
function setHidden(list) { keepHidden({ at: Date.now(), list }); }
const upOf = path => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '', leaf = path => path.slice(path.lastIndexOf('/') + 1);
const keepLib = () => idbDo('readwrite', s => s.put({ seen: lib.seen, items: lib.items.map(({ handle, ...x }) => x), done: lib.done }, LIST)).catch(() => {});
async function clearLib() {
  libPause(); lib = { items: [], seen: {}, done: [] }; libDir = ''; libAt = 0; libTried.clear(); keepShut(() => true); readFull = false; readTried.clear();
  stopReading(); localStorage.removeItem('fbanim:inside'); await idbDo('readwrite', s => s.delete(rangeOf(COV))); await idbDo('readwrite', s => s.delete(LIST)); await dropText(() => true);
}
function libPause() { libRun++; libSay = ''; }
const loadLib = () => libLoaded = libLoaded || (async () => {
  try { const l = await idbDo('readonly', s => s.get(LIST)); if (l && !lib.items.length) lib = { items: l.items.map(x => ({ ...x, path: full(x.path) })).filter(x => !isHidden(x.path) && dirs[idOf(x.path)]), seen: l.seen || {}, done: Array.isArray(l.done) ? l.done : [1] }; } catch (e) {}
})();
// The same PDF kept in two of the folders is shown once, from the folder that comes first.
function libOnce() { const first = new Map(); for (const x of lib.items) { const i = idOf(x.path), f = first.get(x.key); if (!f || i < f) first.set(x.key, i); } return lib.items.filter(x => idOf(x.path) === first.get(x.key)); }
function libTab(n = libOnce().length) { $('tabLib').textContent = 'Library' + (n ? ' (' + n + ')' : ''); }
// Show what is already known at once, then look for changes.
async function openLib(ask, again) {
  const run = ++libRun; await loadLib(); if (run !== libRun) return;
  libSay = ''; if (!again) drawLib(); if (!dirIds().length) return;
  const got = []; for (const id of dirIds()) { if (await mayRead(id, ask)) got.push(id); if (run !== libRun) return; }   // the browser may ask about each folder in turn
  const was = libAsk.join(); libAsk = dirIds().filter(i => !got.includes(i)); if (!got.length) { drawLib(); return; }
  if (again || Date.now() - libAt > 4000 || libGot !== got.join() || !lib.items.some(x => x.handle)) await scanLib(run, got, again); else drawLib();
  if (again && was !== libAsk.join() && run === libRun) drawLib();
  if (run === libRun) drawCovers(run);
  readAll().catch(console.error);
}
async function scanLib(run, ids, quiet) {
  const found = [], gone = []; let left = 50000; if (!lib.items.length) { libSay = 'look'; drawLib(); }
  const missed = [], walk = (root, at) => byLevels([[root, at]], async ([d, path], next) => {
    if (run !== libRun) return; const files = [];
    try { for await (const h of d.values()) { if (--left < 0) break; const p = path + '/' + h.name; if (h.kind === 'file') { if (/\.pdf$/i.test(h.name)) files.push([h, p]); } else if (!/^[.$]/.test(h.name) && !isHidden(p)) next.push([h, p]); } } catch (e) { if (e.name !== 'NotFoundError') missed.push(path); }
    for (let i = 0; i < files.length; i += 24) await Promise.all(files.slice(i, i + 24).map(async ([h, p]) => { try { const f = await h.getFile(); found.push({ key: 'fbanim:' + f.name + ':' + f.size, name: f.name, path: p, mod: f.lastModified, handle: h }); } catch (e) { if (e.name !== 'NotFoundError') missed.push(p); } }));
  });
  await Promise.all(ids.map(async id => {
    try { for await (const h of dirs[id].values()) break; } catch (e) { gone.push(id); return; }   // unplugged, or its cloud app is not running
    await walk(dirs[id], id + ':');
  }));
  if (run !== libRun) return;
  for (const x of lib.items) { const i = +idOf(x.path); if (dirs[i] && (gone.includes(i) || !ids.includes(i))) found.push(x); }   // could not look there this time, so keep what was known
  if (missed.length) { const have = new Set(found.map(x => x.path)); for (const x of lib.items) if (dirs[+idOf(x.path)] && !have.has(x.path) && missed.some(m => inDir(x.path, m))) found.push(x); }
  const now = Date.now(), seen = {};
  for (const x of found) {   // new until it is opened, or for a week; nothing is new the first time a folder is looked through
    const was = own(lib.seen, x.key) ? lib.seen[x.key] : lib.done.includes(+idOf(x.path)) ? now : 0; seen[x.key] = was && now - was < 7 * 864e5 ? was : 0;
  }
  const sig = l => l.map(x => x.path + '|' + x.key).sort().join('\n'), done = [...new Set([...lib.done, ...ids.filter(i => !gone.includes(i))])].filter(i => dirs[i]).sort(), same = lib.done.join() === done.join() && sig(lib.items) === sig(found);
  lib = { items: found, seen, done }; const wasGone = libGone.join(); libAt = now; libSay = ''; libGone = gone; libGot = ids.join();
  if (/\//.test(libDir) && !found.some(x => inDir(upOf(x.path), libDir))) libDir = '';
  if (!same) { if (!allLists) showRecents(); keepLib(); for (const k of await idbDo('readonly', s => s.getAllKeys(rangeOf(COV)))) if (!own(seen, k.slice(COV.length))) await idbDo('readwrite', s => s.delete(k)); await dropText(k => !own(seen, k)); }
  if (run === libRun && !(quiet && same && wasGone === gone.join())) { const at = $('shelf').scrollTop; drawLib(); $('shelf').scrollTop = at; }
}
// Files may have come or gone while another window was in front.
const libShowing = () => !shared && listTab === 'lib' && !$('libPane').hidden && $('drop').checkVisibility() && !document.hidden;
let freshT = 0;
function lookAgain() { clearTimeout(freshT); freshT = setTimeout(() => { if (libShowing() && dirIds().length && libLoaded && Date.now() - libAt > 1000 && !$('libFresh').classList.contains('busy')) openLib(false, true).catch(console.error); }, 150); }
window.addEventListener('focus', lookAgain); document.addEventListener('visibilitychange', lookAgain);
// Back in LuxFolio after using another computer: read the file again, so an open PDF shows notes, hearts and stars made there.
let backT = 0, backAt = 0;
function lookBack() {
  if (shared || document.hidden || !ndir) return;
  clearTimeout(backT); backT = setTimeout(async () => {
    if (editMode || Date.now() - backAt < 4000) return; backAt = Date.now();
    try {   // nothing waiting here, and the file as it was: nothing to do
      if (nsig && !Object.keys(nb.p).length && !listsWait && await mayWrite(false)) { const nf = await (await ndir.getFileHandle(NFILE)).getFile(); if (nf.lastModified + ':' + nf.size === nsig && !(await extraCopies(nb.i)).length) return; }
    } catch (e) {}
    syncNotes(false).then(() => { if (pdf) markFav(); }).catch(console.error);
  }, 400);
}
window.addEventListener('focus', lookBack); document.addEventListener('visibilitychange', lookBack);
$('libFresh').onclick = async () => {
  const b = $('libFresh'), had = new Set(lib.items.map(x => x.path + x.key)); if (b.classList.contains('busy')) return; b.classList.add('busy');
  try { await openLib2(); } catch (e) { console.error(e); } b.classList.remove('busy'); if (!libShowing()) return;
  const now = new Set(lib.items.map(x => x.path + x.key)), more = [...now].filter(k => !had.has(k)).length, less = [...had].filter(k => !now.has(k)).length;
  toast(libAsk.length || libGone.length ? 'Not every folder could be looked in' : more || less ? [more && more + ' new', less && less + ' gone'].filter(Boolean).join(', ') : 'Nothing has changed');
};
// Only the looking; covers and reading carry on behind it.
function openLib2() { return new Promise((ok, no) => { const t0 = libAt, end = f => v => { clearInterval(w); clearTimeout(t); f(v); }; const w = setInterval(() => { if (libAt !== t0) end(ok)(); }, 60), t = setTimeout(end(ok), 60000); openLib(true, true).then(end(ok), end(no)); }); }
// Folders in the list that have been closed. Only how the list looks: what is in them still counts, shows and is searched.
const CHEV = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>';
const shut = new Set((() => { try { const l = JSON.parse(pref('shut', '[]')); return Array.isArray(l) ? l.filter(x => typeof x === 'string') : []; } catch (e) { return []; } })());
function keepShut(drop) { if (drop) for (const d of [...shut]) if (drop(d)) shut.delete(d); if (shut.size) setPref('shut', JSON.stringify([...shut].slice(-500))); else localStorage.removeItem('fbanim:shut'); }
const treeRows = () => [...$('libTree').querySelectorAll('.lrow')];
function foldTree() {
  const rows = treeRows(), here = new Set(rows.map(r => r.dataset.d)), all = $('foldAll'); let open = false;
  for (const r of rows) {
    const d = r.dataset.d, x = r.querySelector('.x'); let hide = false; for (let u = upOf(d); u; u = upOf(u)) if (here.has(u) && shut.has(u)) hide = true;
    r.hidden = hide; if (!x) continue;
    const on = !shut.has(d), name = r.querySelector('.t').textContent; if (on) open = true; x.classList.toggle('open', on); x.title = on ? 'Collapse' : 'Expand'; x.setAttribute('aria-expanded', on); x.setAttribute('aria-label', x.title + ' ' + name);
  }
  if (all) all.textContent = open ? 'Collapse all' : 'Expand all';
}
// If the folder being looked at has just been closed away, show the one it is in.
function foldTo() {
  const here = new Set(treeRows().map(r => r.dataset.d)); keepShut(d => dirs[idOf(d)] && !libAsk.length && !libGone.length && !here.has(d)); foldTree();
  let to = libDir; for (let u = upOf(libDir); u; u = upOf(u)) if (here.has(u) && shut.has(u)) to = u;
  if (to !== libDir) { libDir = to; drawLib(); }
}
function foldDir(d) { if (!shut.delete(d)) shut.add(d); foldTo(); for (const r of treeRows()) if (r.dataset.d === d && !r.contains(document.activeElement)) r.querySelector('.x').focus(); }
const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
const niceName = n => n.replace(/\.pdf$/i, '');
function drawLib() {
  if (listTab !== 'lib') return;
  const ids = dirIds(), multi = ids.length > 1, once = libOnce(), tree = $('libTree'), n = once.length; libTab(n);
  const count = new Map(); if (multi) for (const i of ids) count.set(i + ':', 0); for (const x of lib.items) for (let d = upOf(x.path); d; d = upOf(d)) count.set(d, (count.get(d) || 0) + 1);
  const isRoot = d => /^\d:$/.test(d), say1 = d => isRoot(d) ? dirName(+d[0]) : leaf(d);
  const order = p => p.split('/'), list1 = [...count.keys()].filter(d => multi || !isRoot(d)).sort((a, b) => { const x = order(a), y = order(b); for (let i = 0; i < Math.min(x.length, y.length); i++) { const c = byName(x[i], y[i]); if (c) return c; } return x.length - y.length; });
  const top = tree.scrollTop; tree.innerHTML = ''; tree.hidden = !list1.length;
  const nest = new Set(list1.map(upOf).filter(d => d && list1.includes(d))), nests = nest.size > 0;
  if (nests) { const a = document.createElement('button'); a.id = 'foldAll'; a.onclick = () => { const some = [...nest].some(d => !shut.has(d)); for (const d of nest) some ? shut.add(d) : shut.delete(d); foldTo(); }; tree.append(a); }
  for (const d of ['', ...list1]) {
    const r = document.createElement('div'), b = document.createElement('button'), t = document.createElement('span'), c = document.createElement('span'), on = d === (libQ ? '' : libDir);
    r.dataset.d = d; r.className = 'lrow' + (isRoot(d) ? ' root' : ''); b.className = 'f' + (on ? ' on' : ''); b.setAttribute('aria-pressed', on); t.className = 't'; c.className = 'c';
    b.innerHTML = FOLDER; b.style.paddingLeft = (nests ? 28 : 12) + (d ? Math.min(5, d.split('/').length - (multi ? 1 : 2)) * 18 : 0) + 'px'; t.textContent = d ? say1(d) : 'All PDFs'; b.title = d ? crumbs(d) : ''; c.textContent = d ? count.get(d) : n;

    if (d && nest.has(d)) {
      const x = document.createElement('button'); x.className = 'x'; x.innerHTML = CHEV; x.style.left = parseInt(b.style.paddingLeft) - 26 + 'px'; x.onclick = () => foldDir(d); r.append(x);
      r.onkeydown = e => { if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return; e.stopPropagation(); e.preventDefault(); if (shut.has(d) === (e.key === 'ArrowRight')) foldDir(d); };
    }
    b.append(t, c); b.onclick = () => { libDir = d; libDup = false; libQ = ''; $('libFind').value = ''; drawLib(); $('shelf').scrollTop = 0; }; r.append(b);
    if (d && !isRoot(d)) {
      const m = document.createElement('button'); m.className = 'm'; m.textContent = '⋯'; m.title = 'Hide this folder'; m.setAttribute('aria-label', 'Hide the folder ' + leaf(d));
      m.onclick = e => { const q = m.getBoundingClientRect(); hideAsk(d, q.right, q.top); }; r.oncontextmenu = e => { e.preventDefault(); hideAsk(d, e.clientX, e.clientY); }; r.append(m);
    }
    tree.append(r);
  }
  foldTree(); tree.scrollTop = top;
  const deep = inside && !!libQ, q = libQ.toLowerCase(); let list = deep ? [] : (q || !libDir ? once : lib.items).filter(x => q ? niceName(x.name).toLowerCase().includes(q) : !libDir || inDir(upOf(x.path), libDir));
  const when = x => Math.max(x.mod, lib.seen[x.key] || 0), sortBy = $('libSort').value, byDate = (a, b) => when(b) - when(a) || byName(a.name, b.name);
  list.sort(sortBy === 'az' ? (a, b) => byName(a.name, b.name) : sortBy === 'rate' ? (a, b) => (rates[b.key] || 0) - (rates[a.key] || 0) || byDate(a, b) : byDate);
  libOf = 0; if (rateOn()) { const all = list.length; list = list.filter(x => rateFits(rates[x.key] || 0)); libOf = all; } sayRateF();
  $('libName').textContent = q ? 'Matches for “' + libQ + '”' : libDir ? say1(libDir) : 'All PDFs'; $('libHead').hidden = !n; if (!deep) countLib(list, q); $('libSortL').hidden = $('rateF').hidden = deep; sayReading();
  if (libQ || libDir) libDup = false; const G = dupGroups(), dups = G.same.length + G.vers.length; if (!dups) libDup = false;
  $('dupBtn').hidden = !dups || deep; $('dupBtn').textContent = libDup ? 'Back to all PDFs' : 'Duplicates (' + dups + ')'; $('dupBtn').setAttribute('aria-pressed', libDup); if (libDup) { $('libName').textContent = 'Duplicates'; $('libCount').textContent = ''; $('libSortL').hidden = $('rateF').hidden = true; list = []; }
  const grid = $('libGrid'); if (libSee) libSee.disconnect(); grid.innerHTML = ''; grid.classList.toggle('inside', deep || libDup);
  const says = [], tell = (text, ...btns) => says.push([text, btns]), lost = lostDirs(), again = lost.map(i => ['Choose “' + dirName(i) + '”…', () => useFolder(i)]);
  if (!ids.length && !lost.length) tell('Choose the main folder you keep your PDFs in, and everything in it will appear here, sorted into your own folders. You can add more under Folders in Settings.', ['Choose your PDF folder…', () => useFolder()]);
  else if (lost.length) tell('LuxFolio used to look in ' + quoted(lost) + '. Choose ' + (lost.length > 1 ? 'them' : 'it') + ' again to see those PDFs here.', ...again);
  if (libAsk.length) tell('The browser needs your permission to look in ' + quoted(libAsk) + (n ? ' for anything new.' : '.'), ['Look in ' + (libAsk.length > 1 ? 'my PDF folders' : '“' + dirName(libAsk[0]) + '”'), () => openLib(true)]);
  if (libGone.length) tell(quoted(libGone) + ' can’t be reached just now. Check that the drive is connected, or that its cloud app is running.');
  if (libSay === 'look') tell('Looking in ' + quoted(ids) + '…');
  else if (ids.length && !n && !libAsk.length && !libGone.length) tell('There are no PDFs in ' + quoted(ids) + ' yet. Save one there, or in a folder inside it, and it will appear here.');
  else if (n && !list.length && !deep && !libDup) tell(libOf ? (rateF.m === 'un' ? 'Every PDF here has a rating.' : 'No PDF here has that rating.') : q ? 'Nothing in your library has that in its name.' : 'There are no PDFs in this folder yet.', ...(libOf ? [['Show every rating', () => setRateF(0, 'ge')]] : []));
  for (const [text, btns] of says) {
    const d = document.createElement('div'); d.className = 'none' + (n && list.length ? ' bar' : ''); d.textContent = text; if (btns.length) d.append(document.createElement('br'));
    for (const [label, go] of btns) { const b = document.createElement('button'); b.className = 'primary'; b.textContent = label; b.onclick = go; d.append(b); } grid.append(d);
  }
  libSee = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { libSee.unobserve(e.target); fillCard(e.target); if (e.target.fill && !e.target.filled) e.target.fill(3).catch(console.error); } }, { root: $('shelf'), rootMargin: '600px' });
  for (const x of list) { const c = libCard(x, q); grid.append(c); libSee.observe(c); }
  if (deep && n) drawInside(); else insideRun++;
  if (libDup) drawDups(grid, G);
}
const drawLibSoon = () => { if (document.body.classList.contains('library') || !document.body.classList.contains('loaded')) setTimeout(() => { if (listTab === 'lib') drawLib(); }, 0); };
let libSee = null; const FOLDER = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2.2 2.5h8.3A1.5 1.5 0 0 1 21 9v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z"/></svg>';
let libShown = 0, libLeft = 0, libOf = 0;
// Which ratings the Library shows: n stars or more, exactly, or fewer (m: ge, eq, le), or only those without (un). Off when n is 0.
let rateF = (() => { const [n, m] = String(pref('rateF', '0:ge')).split(':'); return { n: Math.max(0, Math.min(5, +n | 0)), m: ['ge', 'eq', 'le', 'un'].includes(m) ? m : 'ge' }; })();
const rateOn = () => rateF.n > 0 || rateF.m === 'un';
const rateFits = r => rateF.m === 'un' ? !r : rateF.m === 'eq' ? r === rateF.n : rateF.m === 'le' ? r > 0 && r <= rateF.n : r >= rateF.n;
function setRateF(n, m) { rateF = { n, m }; setPref('rateF', n + ':' + m); rateMenu(false); drawLib(); }
function sayRateF() {
  const box = $('rateStars'); if (!box.children.length) for (let i = 1; i <= 5; i++) {
    const b = document.createElement('button'); b.className = 'rs'; b.innerHTML = RSTAR; b.dataset.n = i;
    b.onclick = () => setRateF(rateF.n === i && rateF.m !== 'un' ? 0 : i, rateF.m === 'un' ? 'ge' : rateF.m);
    b.onmouseenter = () => { for (const c of box.children) c.classList.toggle('hov', +c.dataset.n <= i); }; box.append(b);
  }
  box.onmouseleave = () => { for (const c of box.children) c.classList.remove('hov'); };
  const n = rateF.m === 'un' ? 0 : rateF.n, word = { ge: 'or more', eq: 'exactly', le: 'or fewer' }[rateF.m];
  for (const b of box.children) { const i = +b.dataset.n; b.classList.toggle('on', i <= n); b.setAttribute('aria-pressed', i === n);
    b.title = rateF.n === i && rateF.m !== 'un' ? 'Show every rating' : 'Show ' + (rateF.m === 'eq' ? 'exactly ' + sayStars(i) : sayStars(i) + ' ' + (word || 'or more'));
    b.setAttribute('aria-label', b.title); }
  $('rateSym').textContent = { ge: '≥', eq: '=', le: '≤', un: 'Unrated' }[rateF.m]; $('rateClr').hidden = !rateOn(); $('rateF').classList.toggle('on', rateOn());
  const k = rateF.n || 3, lab = { ge: sayStars(k) + ' or more', eq: 'Exactly ' + sayStars(k), le: sayStars(k) + ' or fewer' };
  for (const b of $('rateMenu').querySelectorAll('button')) { const on = b.dataset.m === rateF.m; b.setAttribute('aria-checked', on); b.classList.toggle('on', on); if (lab[b.dataset.m]) b.textContent = lab[b.dataset.m]; }
}
function rateMenu(open) { $('rateMenu').hidden = !open; $('rateMode').setAttribute('aria-expanded', open); if (open) ($('rateMenu').querySelector('.on') || $('rateMenu').querySelector('button')).focus(); }
$('rateMode').onclick = e => { e.stopPropagation(); rateMenu($('rateMenu').hidden); };
for (const b of $('rateMenu').querySelectorAll('button')) b.onclick = e => { e.stopPropagation(); const m = b.dataset.m; setRateF(m === 'un' ? 0 : rateF.n || 3, m); $('rateMode').focus(); };
$('rateMenu').onkeydown = e => { if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return; e.preventDefault(); const bs = [...$('rateMenu').querySelectorAll('button')], i = bs.indexOf(document.activeElement); bs[(i + (e.key === 'ArrowDown' ? 1 : bs.length - 1)) % bs.length].focus(); };
document.addEventListener('click', e => { if (!$('rateMenu').hidden && !$('rateF').contains(e.target)) rateMenu(false); });
$('rateClr').onclick = () => setRateF(0, rateF.m === 'un' ? 'ge' : rateF.m);
// ---------- where is it? ----------
const sizeSay = n => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB', dateSay = t => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
function locBtn(rec) {
  const b = document.createElement('button'), n = copiesOf(rec.key).length; b.className = 'loc' + (n > 1 ? ' many' : ''); b.innerHTML = FOLDER; if (n > 1) b.append(n + ' copies');
  b.title = 'Where is this PDF?'; b.setAttribute('aria-label', 'Where is ' + (rec.title || niceName(rec.name)) + '?' + (n > 1 ? ' There are ' + n + ' copies.' : '')); b.onclick = () => whereIs(rec).catch(console.error); return b;
}
async function copyText(t) { try { await navigator.clipboard.writeText(t); return true; } catch (e) { const x = document.createElement('textarea'); x.value = t; ($('whereDlg').open ? $('whereDlg') : document.body).append(x); x.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (y) {} x.remove(); return ok; } }
// One copy of a PDF: its folder, what can be said about the file, and its location to copy.
function placeRow(x, name, again) {
  const r = document.createElement('div'), p = document.createElement('div'), s = document.createElement('small'), at = upOf(full(x.path)), w = winOf(at); r.className = 'place'; p.className = 'p'; p.textContent = placeOf(at);
  s.textContent = [name ? x.name : '', x.key ? sizeSay(sizeOf(x)) : '', x.mod ? 'changed ' + dateSay(x.mod) : ''].filter(Boolean).join(' · '); r.append(p, s);
  if (w) { const b = document.createElement('button'); b.textContent = 'Copy folder location'; b.onclick = async () => { const ok = await copyText(w); b.textContent = ok ? '✓ Copied. Paste it into File Explorer’s address bar' : 'The browser would not copy that'; clearTimeout(b.t); b.t = setTimeout(() => { b.textContent = 'Copy folder location'; }, 6000); }; r.append(b); }
  else if (/Windows/.test(navigator.userAgent)) { const b = document.createElement('button'); b.textContent = 'Show the full location…'; b.onclick = () => sayWin(+idOf(x.path), again); r.append(b); }
  return r;
}
let winFor = 0, winThen = null;
function sayWin(id, then) {
  winFor = id; winThen = then; const n = (dirs[id] || {}).name || dirName(id); $('winHow').textContent = 'The browser doesn’t tell LuxFolio where “' + n + '” is in Windows, so you need to say, just once. Open “' + n + '” in File Explorer, click in the address bar at the top, press Ctrl+C, then click below and press Ctrl+V.';
  $('winPath').value = (folders.s[id] || {}).w || ''; $('winSay').textContent = ''; $('winBox').hidden = false; if (!$('whereDlg').open) { $('whereHd').textContent = 'Where is “' + n + '”?'; $('whereList').innerHTML = ''; $('whereDlg').showModal(); } $('winPath').focus();
}
$('winGo').onclick = () => { const no = $('winPath').value.trim() ? setWin(winFor, $('winPath').value) : 'Paste the location first.'; $('winSay').textContent = no; if (no) return; $('winBox').hidden = true; if (winThen) winThen(); drawDirs(); showRecents(); if (listTab === 'lib') drawLib(); };
$('winPath').onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); $('winGo').click(); } };
$('whereX').onclick = () => $('whereDlg').close();
async function whereIs(rec) {
  await loadLib(); const box = $('whereList'), again = () => whereIs(rec).catch(console.error); box.innerHTML = ''; $('winBox').hidden = true; $('whereHd').textContent = rec.title || niceName(rec.name);
  const say = t => { const d = document.createElement('p'); d.textContent = t; box.append(d); }, mine = copiesOf(rec.key), size = sizeOf(rec), low = rec.name.toLowerCase();
  const at = mine.length || rec.path && dirs[+idOf(rec.path)] ? rec.path : await pathIn(rec.handle);   // it may be newer than the last look through the folders
  if (mine.length) { if (mine.length > 1) say('There are ' + mine.length + ' copies, with the same name and size:'); for (const x of mine) box.append(placeRow(x, true, again)); }
  else if (at && dirs[+idOf(at)]) box.append(placeRow({ key: rec.key, name: rec.name, path: full(at) }, true, again));
  else say('“' + rec.name + '” is not in the PDF folders LuxFolio looks in' + (rec.handle ? '. It was opened from somewhere else, and the browser does not say where.' : ' on this computer.') + (dirIds().length < DIRMAX ? ' If you add its folder under Folders in Settings, LuxFolio can show you.' : ''));
  const twins = lib.items.filter(x => x.key !== rec.key && sizeOf(x) === size), others = lib.items.filter(x => x.key !== rec.key && x.name.toLowerCase() === low && sizeOf(x) !== size);
  if (twins.length) { say('Exactly the same size under another name, so probably the same PDF:'); for (const x of twins) box.append(placeRow(x, true, again)); }
  if (others.length) { say('The same name but another size, so probably another version:'); for (const x of others) box.append(placeRow(x, true, again)); }
  if (!$('whereDlg').open) $('whereDlg').showModal();
}
$('whereBtn').onclick = () => { showMenu(false); whereIs({ key: storeKey, name: fileName, title: docTitle, path: '', handle: docHandle }).catch(console.error); };
// ---------- duplicates ----------
let libDup = false;
function dupGroups() {
  const put = (m, k, x) => { if (m.has(k)) m.get(k).push(x); else m.set(k, [x]); }, size = new Map(), name = new Map();
  for (const x of lib.items) { put(size, sizeOf(x), x); put(name, x.name.toLowerCase(), x); }
  const big = l => sizeOf(l[0]) * (l.length - 1), same = [...size.values()].filter(l => l.length > 1).sort((a, b) => big(b) - big(a)), vers = [...name.values()].filter(l => new Set(l.map(sizeOf)).size > 1).sort((a, b) => byName(a[0].name, b[0].name));
  return { same, vers };
}
async function sameInside(list) {   // every byte, a piece at a time, stopping at the first difference
  for (const x of list) if (!x.handle && await mayRead(+idOf(x.path), true)) x.handle = await byPath(x);
  const fs = await Promise.all(list.map(x => x.handle.getFile())), CH = 4194304; if (fs.some(f => f.size !== fs[0].size)) return false;
  for (let at = 0; at < fs[0].size; at += CH) { const b = await Promise.all(fs.map(f => f.slice(at, at + CH).arrayBuffer())), v = b.map(x => new Uint8Array(x)); for (let j = 1; j < v.length; j++) for (let i = 0; i < v[0].length; i++) if (v[0][i] !== v[j][i]) return false; }
  return true;
}
function drawDups(grid, G) {
  const head = t => { const d = document.createElement('div'); d.className = 'tail'; d.textContent = t; grid.append(d); }, spare = G.same.reduce((s, l) => s + sizeOf(l[0]) * (l.length - 1), 0);
  const row = (l, same) => {
    const x = l[0], row = document.createElement('div'), go = document.createElement('button'), cov = document.createElement('span'), ib = document.createElement('div'), it = document.createElement('div'); row.className = 'ihit dup'; row.dataset.key = x.key;
    go.className = 'go'; cov.className = 'cover'; cov.innerHTML = '<span class="blank"></span>'; go.append(cov); go.title = 'Open it'; go.setAttribute('aria-label', 'Open ' + niceName(x.name)); go.onclick = () => openRecent({ key: x.key, name: x.name, title: niceName(x.name), pages: 0, path: bare(x.path), handle: x.handle || null });
    ib.className = 'ib'; it.className = 'it'; it.textContent = niceName(x.name); ib.append(it); for (const y of [...l].sort((a, b) => b.mod - a.mod)) ib.append(placeRow(y, true, drawLib));
    if (same) { const b = document.createElement('button'); b.className = 'cmp'; b.textContent = 'Check they are identical'; b.title = 'Reads every copy in full'; b.onclick = async () => { b.disabled = true; b.textContent = 'Checking…'; try { b.textContent = await sameInside(l) ? '✓ Identical, all the way through' : 'Not identical: the same size, but different inside'; } catch (e) { console.warn(e); b.disabled = false; b.textContent = 'Could not read them all. Try again'; } }; ib.append(b); }
    row.append(go, ib); grid.append(row); libSee.observe(row);
  };
  if (G.same.length) { head('Copies: the same size, so almost certainly the same PDF. The extra copies take up ' + sizeSay(spare) + '. LuxFolio never deletes anything, so to remove one, copy its folder location and delete it in File Explorer.'); for (const l of G.same.slice(0, 200)) row(l, true); }
  if (G.vers.length) { head('Versions: the same name but different sizes.'); for (const l of G.vers.slice(0, 200)) row(l, false); }
}
$('dupBtn').onclick = () => { libDup = !libDup; if (libDup) { libDir = ''; libQ = ''; $('libFind').value = ''; } drawLib(); $('shelf').scrollTop = 0; };
function countLib(list, q) {
  if (inside && libQ || libDup) return;
  if (list) libShown = list.length; const s = n => n + (n === 1 ? ' PDF' : ' PDFs');
  $('libCount').textContent = (libOf ? libShown + ' of ' + s(libOf) : s(libShown)) + (!libQ && libDir && lib.items.some(x => inDir(upOf(x.path), libDir) && upOf(x.path).length > libDir.length) ? ', including the folders inside' : '') + (libLeft > 3 ? ' · making covers, ' + libLeft + ' to go' : '');
}
function libCard(x, q) {
  const card = document.createElement('div'), go = document.createElement('button'), st = document.createElement('button'), cov = document.createElement('span'), nm = document.createElement('span'), name = niceName(x.name);
  card.className = 'rcard'; card.dataset.key = x.key; card.dataset.path = x.path; go.className = 'go'; st.className = 'star'; cov.className = 'cover'; nm.className = 'nm'; go.title = tipOf(x);
  const i = q ? name.toLowerCase().indexOf(q) : -1;
  if (i >= 0) { const m = document.createElement('mark'); m.textContent = name.slice(i, i + q.length); nm.append(name.slice(0, i), m, name.slice(i + q.length)); } else nm.textContent = name;
  const bl = document.createElement('span'); bl.className = 'blank'; cov.append(bl); go.append(cov, nm);
  if (q && crumbs(upOf(x.path)) !== dirName(+idOf(x.path)) || q && several()) { const at = document.createElement('span'); at.className = 'at'; at.textContent = crumbs(upOf(x.path)); go.append(at); }
  go.onclick = () => { if (!priv && lib.seen[x.key]) { lib.seen[x.key] = 0; keepLib(); const t = card.querySelector('.new'); if (t) t.remove(); } openRecent({ key: x.key, name: x.name, title: name, pages: 0, path: bare(x.path), handle: x.handle || null }); };
  st.innerHTML = STAR; paintStar(st, favKeys.has(x.key), name); st.onclick = () => starLib(x, name);
  card.append(go, st, locBtn(x)); cardRate(card, x.key, name); if (lib.seen[x.key]) { const t = document.createElement('span'); t.className = 'new'; t.textContent = 'New'; card.append(t); }
  return card;
}
const paintStars = k => { for (const c of $('libGrid').querySelectorAll('.rcard')) if (c.dataset.key === k) paintStar(c.querySelector('.star'), favKeys.has(k)); };
async function starLib(x, name) {
  const on = !favKeys.has(x.key);
  try {
    if (!on) { await setFav({ key: x.key }, false); paintStars(x.key); return; }
    favKeys.add(x.key); markFav(); paintStars(x.key);
    const old = await idbDo('readonly', s => s.get(RECENT + x.key)); let rec = old;
    if (!rec) {
      if (!x.handle && await mayRead(+idOf(x.path), true)) x.handle = await byPath(x);
      if (!x.handle) throw new Error('no file');
      const d = await coverOf(await x.handle.getFile(), 760, 960, .8); rec = { key: x.key, name: x.name, title: d.title || name, pages: d.pages, cover: d.cover, path: bare(x.path), handle: x.handle };
    }
    if (favKeys.has(x.key)) { await setFav({ ...rec, path: bare(x.path) }, true); toast('Added to favourites'); }
  } catch (e) { console.warn(e); if (on) favKeys.delete(x.key); markFav(); paintStars(x.key); toast('Could not change your favourites'); }
}
// Read only the parts of the file needed for page one, so big magazines do not have to be loaded whole.
let covWorker = null;
async function coverOf(file, w, h, quality) {
  if (!covWorker) covWorker = new pdfjsLib.PDFWorker({ port: newWorker() });
  const CH = 262144, first = new Uint8Array(await file.slice(0, CH).arrayBuffer()), tr = new pdfjsLib.PDFDataRangeTransport(file.size, first);
  tr.requestDataRange = (a, b) => { file.slice(a, b).arrayBuffer().then(x => tr.onDataRange(a, new Uint8Array(x)), () => task.destroy()); };
  const task = pdfjsLib.getDocument({ ...PDFOPT, range: tr, length: file.size, rangeChunkSize: CH, disableAutoFetch: true, disableStream: true, worker: covWorker, verbosity: 0 }); let t = 0;
  try {
    return await Promise.race([new Promise((_, no) => { t = setTimeout(() => no(new Error('took too long')), 45000); }), (async () => {
      const doc = await task.promise, page = await doc.getPage(1), v1 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: Math.min(w / v1.width, h / v1.height) }), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(vp.width)); c.height = Math.max(1, Math.round(vp.height)); await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      let title = ''; try { const m = await doc.getMetadata(); title = (m.info && m.info.Title || '').trim(); if (/^untitled$/i.test(title)) title = ''; } catch (e) {}
      return { cover: c.toDataURL('image/jpeg', quality), title, pages: doc.numPages };
    })()]);
  } finally { clearTimeout(t); task.destroy().catch(() => {}); }
}
const libTried = new Set(), libWant = [];
function putCover(card, d) {
  const cov = card.querySelector('.cover'); cov.innerHTML = '';
  if (d.cover) { const im = new Image(); im.alt = ''; im.src = d.cover; im.style.height = '100%'; im.style.objectFit = 'contain'; cov.append(im); }
  else { const b = document.createElement('span'); b.className = 'blank'; b.textContent = d.bad === 'locked' ? 'Needs a password' : 'No cover'; cov.append(b); }
}
async function fillCard(card) {
  const k = card.dataset.key; let d = null; try { d = await idbDo('readonly', s => s.get(COV + k)); } catch (e) {}
  if (d) putCover(card, d); else libWant.unshift(k);   // on screen now, so next in line
}
// One at a time, those on screen first, and only while the library is showing.
async function drawCovers(run) {
  const have = new Set((await idbDo('readonly', s => s.getAllKeys(rangeOf(COV)))).map(k => k.slice(COV.length)));
  const todo = new Map(); for (const x of libOnce()) if (x.handle && !have.has(x.key) && !libTried.has(x.key)) todo.set(x.key, x);
  while (todo.size && run === libRun) {
    if (covered || document.hidden) { await new Promise(r => setTimeout(r, 400)); continue; }
    let x = null; while (!x && libWant.length) x = todo.get(libWant.shift()); if (!x) x = todo.values().next().value;
    todo.delete(x.key); libTried.add(x.key); let d, keep = true;
    try { d = await coverOf(await x.handle.getFile(), 420, 560, .78); d = { cover: d.cover }; }
    catch (e) { if (e && e.name === 'PasswordException') d = { cover: '', bad: 'locked' }; else { d = { cover: '', bad: 'bad' }; keep = !!(e && e.name === 'InvalidPDFException'); } }
    if (isHidden(x.path) || !own(lib.seen, x.key)) continue;
    if (keep) try { await idbDo('readwrite', s => s.put(d, COV + x.key)); } catch (e) {}
    for (const c of $('libGrid').querySelectorAll('.rcard, .ihit')) if (c.dataset.key === x.key) putCover(c, d);
    libLeft = todo.size; if (run === libRun) countLib();
  }
  if (run === libRun) { libLeft = 0; countLib(); }
}
// ---------- searching inside every PDF in the library ----------
// Only once asked for. Each PDF is read once, and its words are kept, squeezed, in this browser: one copy folded for matching and
// one as written for showing. Searches themselves are never kept, and none of it goes into the LuxFolio file or a shareable copy.
const TXT = 'txt|', SNP = 'txs|', FF = '\f';
let inside = pref('libIn', '') === '1', reading = 0, readDone = 0, readTotal = 0, readFull = false; const readTried = new Set();
const readState = () => pref('inside', '');   // '' not asked for, on, or pause
const squeeze = s => new Response(new Blob([s]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
const unsqueeze = b => new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
const foldAll = s => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2010-\u2014]/g, '-').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
async function dropText(gone) {
  for (const k of [...wordCache.keys()]) if (gone(k)) { wordLen -= wordCache.get(k).length; wordCache.delete(k); } if (found) { for (const k of [...found.by.keys()]) if (gone(k)) found.by.delete(k); }
  for (const pre of [TXT, SNP]) for (const k of await idbDo('readonly', s => s.getAllKeys(rangeOf(pre)))) if (gone(k.slice(pre.length))) { readTried.delete(k.slice(pre.length)); await idbDo('readwrite', s => s.delete(k)); }
}
const stopReading = () => { if (reading % 2) reading++; };   // odd while reading
async function readText(file, worker) {
  const CH = 262144, tr = new pdfjsLib.PDFDataRangeTransport(file.size, new Uint8Array(await file.slice(0, CH).arrayBuffer()));
  tr.requestDataRange = (a, b) => { file.slice(a, b).arrayBuffer().then(x => tr.onDataRange(a, new Uint8Array(x)), () => task.destroy()); };
  const task = pdfjsLib.getDocument({ ...PDFOPT, range: tr, length: file.size, rangeChunkSize: CH, disableAutoFetch: true, disableStream: true, worker, verbosity: 0 });
  const soon = p => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('took too long')), 40000); })]).finally(() => clearTimeout(t)); };
  try {
    const doc = await soon(task.promise), pages = [], sz = []; let chars = 0;
    for (let n = 1; n <= doc.numPages; n++) {
      let text = '', size = sz[sz.length - 1] || [595, 842];
      try { const page = await soon(doc.getPage(n)), v = page.getViewport({ scale: 1 }); size = [Math.round(v.width * 10) / 10, Math.round(v.height * 10) / 10]; text = textOf(await soon(page.getTextContent())).text.replace(/\f/g, ' '); page.cleanup(); } catch (e) { if (e.message === 'took too long') throw e; }   // one bad page does not spoil the rest, but a stuck reader does
      pages.push(text); sz.push(size); chars += text.length; if (chars > 3e7) break;
    }
    return { pages, sz, words: pages.some(p => p.trim().length > 1) };
  } finally { task.destroy().catch(() => {}); }
}
async function readAll() {
  if (readState() !== 'on' || !window.CompressionStream || readFull) { sayReading(); return; }
  const have = new Set((await idbDo('readonly', s => s.getAllKeys(rangeOf(TXT)))).map(k => k.slice(TXT.length))), once = libOnce();
  const todo = once.filter(x => x.handle && !have.has(x.key) && !readTried.has(x.key)).sort((a, b) => b.mod - a.mod);
  if (reading % 2) return;   // already at it: anything new is picked up at the end
  readTotal = once.length; readDone = once.filter(x => have.has(x.key)).length; if (!todo.length) { sayReading(); return; }
  const run = ++reading, live = () => run === reading && readState() === 'on'; sayReading();
  const lane = async () => {
    let worker = null, used = 0;
    while (todo.length && live()) {
      const x = todo.shift(); readTried.add(x.key);
      if (!worker || used++ > 40) { if (worker) { worker.destroy(); worker.port0.terminate(); } const w = newWorker(); worker = new pdfjsLib.PDFWorker({ port: w }); worker.port0 = w; used = 0; }
      let rec = null, asIs = null;
      try { const r = await readText(await x.handle.getFile(), worker), all = r.pages.join(FF); rec = { n: r.pages.length, sz: r.sz, words: r.words }; if (r.words) { rec.f = await squeeze(foldAll(all)); asIs = await squeeze(all); } }
      catch (e) { if (e && e.name === 'PasswordException') rec = { n: 0, sz: [], locked: true }; else if (e && e.name === 'InvalidPDFException') rec = { n: 0, sz: [], bad: true }; else if (e && e.message === 'took too long') used = Infinity; }
      if (!live()) { readTried.delete(x.key); break; }
      if (rec && !isHidden(x.path) && own(lib.seen, x.key)) try {
        await idbDo('readwrite', s => { if (asIs) s.put(asIs, SNP + x.key); return s.put(rec, TXT + x.key); });   // both or neither
        if (!live() || isHidden(x.path) || !own(lib.seen, x.key)) for (const pre of [TXT, SNP]) await idbDo('readwrite', s => s.delete(pre + x.key));   // cleared or hidden meanwhile
        else if (found && inside && libQ === found.q) { await checkOne(x, found); drawSoon(); }
      } catch (e) { console.warn(e); if (e && e.name === 'QuotaExceededError') { readFull = true; stopReading(); } }
      readDone++; sayReading();
    }
    if (worker) { worker.destroy(); worker.port0.terminate(); }
  };
  await Promise.all([lane(), lane()]);
  if (run === reading) { reading++; if (found && inside && libQ) drawSoon(); await readAll(); }
  sayReading();
}
function sayReading() {
  const box = $('libRead'), [say, btn] = box.children, n = libOnce().length, st = readState(), busy = reading % 2 === 1; box.hidden = !inside || !n || listTab !== 'lib'; box.classList.toggle('ask', !st);
  for (const [id, on] of [['modeName', !inside], ['modeIn', inside]]) { $(id).classList.toggle('on', on); $(id).setAttribute('aria-pressed', on); }
  $('libFind').placeholder = inside ? 'Search inside your PDFs' : 'Search your library'; if (box.hidden) return;
  btn.hidden = false;
  if (!window.CompressionStream) { say.textContent = 'This browser is too old to search inside your PDFs.'; btn.hidden = true; }
  else if (readFull) { say.textContent = 'There is no more room in this browser, so only ' + readDone + ' of your ' + readTotal + ' PDFs can be searched inside.'; btn.hidden = true; }
  else if (!st) { say.textContent = 'To search inside your PDFs, LuxFolio has to read them all once and keep their words in this browser. ' + (n > 200 ? 'With ' + n + ' PDFs that may take a while, but you can carry on using LuxFolio meanwhile. ' : '') + 'Hidden folders are left out, and “Clear saved details” removes it all.'; btn.textContent = 'Start reading'; }
  else if (st === 'pause') { say.textContent = 'Reading is paused' + (readTotal ? ', with ' + readDone + ' of ' + readTotal + ' PDFs done' : '') + '. You can search the ones that have been read.'; btn.textContent = 'Carry on'; }
  else if (busy) { say.textContent = 'Reading your PDFs: ' + readDone + ' of ' + readTotal + ' done. You can search those now and carry on using LuxFolio.'; btn.textContent = 'Pause'; }
  else box.hidden = true;
}
$('libRead').lastElementChild.onclick = () => { const st = readState(); setPref('inside', st === 'on' ? 'pause' : 'on'); if (st === 'on') { stopReading(); sayReading(); } else { readTried.clear(); openLib(true); } };
function setInside(on) {
  inside = on; setPref('libIn', on ? '1' : '');
  if (listTab !== 'lib' && on && readState() !== 'on') { listTab = 'lib'; showRecents(); openLib(false); }   // where it says that the PDFs have to be read first
  else if (listTab !== 'lib') sayReading(); else drawLib();
  $('libFind').focus();
}
$('modeName').onclick = () => setInside(false); $('modeIn').onclick = () => setInside(true);

const wordCache = new Map(); let wordLen = 0, found = null, insideRun = 0, insideT = 0, drawT = 0, showN = 30;
async function wordsOf(k) {
  const c = wordCache.get(k); if (c) return c;
  const rec = await idbDo('readonly', s => s.get(TXT + k)); if (!rec) return null;
  const w = { f: rec.f ? await unsqueeze(rec.f) : '', sz: rec.sz, none: !rec.words && !rec.locked && !rec.bad, locked: !!rec.locked }; w.length = w.f.length;
  if (wordLen + w.length < 1.5e8 && !wordCache.has(k)) { wordCache.set(k, w); wordLen += w.length; }
  return w;
}
async function checkOne(x, F) {
  const w = await wordsOf(x.key); if (!w) return; if (w.none) F.none.add(x.key); if (w.locked) F.locked.add(x.key);
  const re = phraseRe(F.f); if (!w.f || !re.test(w.f)) return;
  const at = []; let total = 0;
  w.f.split(FF).forEach((t, i) => { let m, c = 0; re.lastIndex = 0; while (c < 1000 && re.exec(t)) c++; if (c) { at.push([i + 1, c]); total += c; } });
  if (total) F.by.set(x.key, { x, total, at, sz: w.sz });
}
async function findInside(q) {
  const run = ++insideRun, F = found = { q, run, f: foldAll(q).trim(), by: new Map(), rows: new Map(), none: new Set(), locked: new Set(), done: false }; showN = 30;
  if (F.f.length < 2) { F.short = true; F.done = true; drawInside(); return; }
  const items = libOnce(); let last = performance.now();
  for (let i = 0; i < items.length; i += 16) {
    await Promise.all(items.slice(i, i + 16).map(x => checkOne(x, F).catch(console.warn))); if (run !== insideRun) return;
    if (performance.now() - last > 250) { last = performance.now(); drawInside(); await new Promise(r => setTimeout(r)); if (run !== insideRun) return; }
  }
  F.done = true; drawInside();
}
const drawSoon = () => { if (drawT) return; drawT = setTimeout(() => { drawT = 0; if (inside && libQ && listTab === 'lib') drawInside(); }, 400); };
// What pages a sheet is shown as: the same number, or two if its PDF is split
function pageLabel(k, sz, n) {
  const s = sz.map(q => ({ w: q[0], h: q[1] })), m = splits[k] ? splits[k].m : s.length > 1 && judge(someOf(s.length).map(i => s[i - 1])).sure ? 1 : 0; if (!m) return 'Page ' + n;
  const at = []; pageMap(s, m).forEach((q, i) => { if (q.o === n) at.push(i + 1); }); return at.length < 2 ? 'Page ' + (at[0] || n) : 'Pages ' + at[0] + (at[1] === at[0] + 1 ? '–' : ' and ') + at[1];
}
function drawInside() {
  const grid = $('libGrid'), q = libQ; if (!inside || !q || listTab !== 'lib') return;
  $('libName').textContent = 'Inside your PDFs: “' + q + '”';
  if (!found || found.q !== q || (!found.done && found.run !== insideRun)) { $('libCount').textContent = readState() ? 'searching…' : ''; clearTimeout(insideT); insideT = setTimeout(() => { if (inside && libQ === q) findInside(q).catch(console.error); }, 220); return; }
  const F = found, list = [...F.by.values()].filter(r => own(lib.seen, r.x.key) && !isHidden(r.x.path)).sort((a, b) => b.total - a.total || byName(a.x.name, b.x.name)), hits = list.reduce((s, r) => s + r.total, 0);
  $('libCount').textContent = F.short ? '' : (hits ? hits + (hits === 1 ? ' match in ' : ' matches in ') + list.length + (list.length === 1 ? ' PDF' : ' PDFs') : F.done ? '' : 'searching…') + (hits && !F.done ? ' so far' : '');
  for (const c of [...grid.children]) if (c.classList.contains('ihit') || c.classList.contains('tail')) c.remove();
  for (const r of list.slice(0, showN)) { let c = F.rows.get(r.x.key); if (!c || c.total !== r.total) { c = insideRow(r, F); F.rows.set(r.x.key, c); } grid.append(c); if (!c.filled) libSee.observe(c); }
  const tail = (text, label, go) => { const d = document.createElement('div'); d.className = 'tail'; d.textContent = text; if (label) { const b = document.createElement('button'); b.textContent = label; b.onclick = go; d.append(b); } grid.append(d); };
  if (list.length > showN) tail(list.length - showN + ' more PDFs have this in them.', 'Show more', () => { showN += 50; drawInside(); });
  if (F.short) { tail('Type at least two letters.'); return; }
  if (!F.done) return;
  if (!list.length && readState()) tail((reading % 2 || readState() !== 'on' ? 'None of the PDFs read so far have' : 'None of your PDFs have') + ' that in them.' + (/\s/.test(q.trim()) ? ' The words are looked for together, in that order, so try fewer of them.' : ''));
  const named = libOnce().filter(x => niceName(x.name).toLowerCase().includes(q.toLowerCase())).length; if (named) tail(named + (named === 1 ? ' PDF has' : ' PDFs have') + ' this in the name.', 'Show ' + (named === 1 ? 'it' : 'them'), () => setInside(false));
  const no = F.none.size, lk = F.locked.size, pdfs = n => n + (n === 1 ? ' PDF' : ' PDFs');
  if (no || lk) tail('Not searched: ' + [no ? pdfs(no) + ' with no text, probably scanned pages' : '', lk ? pdfs(lk) + ' that need' + (lk === 1 ? 's' : '') + ' a password' : ''].filter(Boolean).join(', and ') + '.');
}
function insideRow(r, F) {
  const x = r.x, name = niceName(x.name), row = document.createElement('div'), go = document.createElement('button'), cov = document.createElement('span'), bl = document.createElement('span'), ib = document.createElement('div'), it = document.createElement('button'), iw = document.createElement('div'), box = document.createElement('div');
  row.className = 'ihit'; row.dataset.key = x.key; row.total = r.total; go.className = 'go'; go.tabIndex = -1; go.setAttribute('aria-hidden', 'true'); cov.className = 'cover'; bl.className = 'blank'; cov.append(bl); go.append(cov); ib.className = 'ib'; it.className = 'it'; it.textContent = name; it.title = tipOf(x); iw.className = 'iw';
  iw.textContent = [crumbs(upOf(x.path)), r.total + (r.total === 1 ? ' match' : ' matches')].filter(Boolean).join(' · ');
  const open = n => { if (!priv && lib.seen[x.key]) { lib.seen[x.key] = 0; keepLib(); } const y = lib.items.find(i => i.key === x.key) || x; openRecent({ key: y.key, name: y.name, title: name, pages: 0, path: bare(y.path), handle: y.handle || null }, n, F.q); };
  go.onclick = it.onclick = () => open(r.at[0][0]); ib.append(it, iw, box); row.append(go, ib);
  row.fill = async max => {
    row.filled = true; const b = await idbDo('readonly', s => s.get(SNP + x.key)); if (!b) return; const pages = (await unsqueeze(b)).split(FF); box.innerHTML = ''; let shown = 0;
    for (const [n] of r.at) {
      const t = fold(pages[n - 1] || ''), re = phraseRe(F.f), label = pageLabel(x.key, r.sz, n); let m;
      while (shown < max && (m = re.exec(t.out))) { shown++; const s = document.createElement('button'), p = document.createElement('span'), tx = document.createElement('span'); s.className = 'is'; p.className = 'p'; p.textContent = label; tx.className = 's'; snippet(tx, pages[n - 1], t.map[m.index], t.map[m.index + m[0].length - 1] + 1, 70, 90); s.append(p, tx); s.onclick = () => open(n); box.append(s); }
      if (shown >= max) break;
    }
    if (r.total > shown && max < 60) { const b = document.createElement('button'); b.className = 'more'; b.textContent = r.total <= 60 ? 'Show all ' + r.total : 'Show the first 60 of ' + r.total; b.onclick = () => row.fill(60).catch(console.error); box.append(b); }
  };
  return row;
}
// Open at sheet n with the search panel showing the same words
async function landOn(n, q) {
  const doc = pdf; showSide('find', false); $('findBox').value = q; $('findBox').blur(); await new Promise(r => setTimeout(r, 340));   // the page is laid out again beside the panel
  if (doc !== pdf || !flip) return; const at = doc.raw ? samePage(n, doc.raw, doc) : n, bi = book.findIndex(P => P.n === at); if (bi >= 0 && !visibleIdx().includes(bi)) { flip.turnToPage(bi); settle(); }
  const here = $('pageInput').value; await runFind(); if (doc !== pdf || $('findBox').value !== q || $('pageInput').value !== here) return;   // moved on meanwhile
  const i = hits.findIndex(h => (doc.map ? doc.map[h.n - 1].o : h.n) === n); if (i >= 0) goHit(i);
}
let hideDir = '';
function hideAsk(d, x, y) {
  hideDir = d; const el = $('libHide'); el.hidden = !d; if (!d) return;
  $('libHideHd').textContent = 'Hide “' + leaf(d) + '”?'; el.style.left = Math.max(10, Math.min(innerWidth - el.offsetWidth - 10, x)) + 'px'; el.style.top = Math.max(10, Math.min(innerHeight - el.offsetHeight - 10, y)) + 'px'; $('libHideYes').focus();
}
async function hideFolder(d) {
  setHidden([...hidden.list.filter(h => !inDir(full(h), d)), bare(d)]);
  const gone = lib.items.filter(x => isHidden(x.path)); lib.items = lib.items.filter(x => !isHidden(x.path)); const stay = new Set(lib.items.map(x => x.key));
  keepShut(s => inDir(s, d)); if (libDir && inDir(libDir, d)) libDir = ''; hideAsk('');
  for (const x of gone) if (!stay.has(x.key)) { delete lib.seen[x.key]; libTried.delete(x.key); }
  drawLib(); await keepLib(); for (const x of gone) if (!stay.has(x.key)) await idbDo('readwrite', s => s.delete(COV + x.key)).catch(() => {});
  await dropText(k => !stay.has(k));
}
async function showFolder(d) {
  setHidden(hidden.list.filter(h => h !== d)); lib.done = lib.done.filter(i => i !== +idOf(d)); libAt = 0;   // what was in it is not new
  const was = { ...lib.seen }; if (listTab === 'lib') await openLib(true); for (const k of Object.keys(was)) if (own(lib.seen, k)) lib.seen[k] = was[k]; toast('“' + leaf(d) + '” is back in your library');
}
function sayHidden() {
  const n = hidden.list.length, box = $('hidList'); $('hidBox').hidden = !n; $('hidSay').textContent = n === 1 ? '1 hidden folder' : n + ' hidden folders'; box.innerHTML = '';
  for (const d of hidden.list) { const r = document.createElement('div'), s = document.createElement('span'), b = document.createElement('button'); r.className = 'hidrow'; s.textContent = crumbs(d); b.textContent = 'Show again'; b.setAttribute('aria-label', 'Show ' + leaf(d) + ' again'); b.onclick = () => showFolder(d).catch(console.error); r.append(s, b); box.append(r); }
}
async function chooseFile(rec) {
  findAgain = rec && rec.key ? rec : null; if (!findAgain) goAfter = null;
  if (window.showOpenFilePicker) {   // lets the browser remember where the file is, without copying it
    try { const [h] = await showOpenFilePicker({ types: [{ description: 'PDF', accept: { 'application/pdf': ['.pdf'] } }], ...(dirIds().length ? { startIn: dirs[dirIds()[0]] } : {}) }); await openFile(await h.getFile(), h); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  $('fileInput').click();
}
function showLibrary(on) { document.body.classList.toggle('library', !!on && (!shared || cover)); paintPick(); if (on) { showRecents(); if (listTab === 'lib') openLib(false); } else { hideAsk(''); libPause(); } saySplit(); }

// ---------- bookmarks and notes ----------
// c is what the notes file held when it was last read, p the changes not yet written to it, i the file's own number.
// With no file, everything simply waits in p, in this browser. The file is plain text that also runs as a tiny script,
// because that is the only way a page opened from disk may read a file beside it without asking.
const NOTES = 'fbanim:notes', NDIR = 'notes|dir', NFILE = 'LuxFolio notes.txt', NVAR = 'LUXFOLIO_NOTES';
// b notes which PDFs were in the file's lists last time, so that "added here" and "removed there" can be told apart. 
// a notes when each PDF's animations were last in the file, m which videos are in step with the folder, mn those added here since
let nb = { i: '', c: {}, p: {}, b: {}, a: {}, m: {}, mn: {} }, ndir = null, beside = false, nproblem = '', noteAsked = false, nq = Promise.resolve();
const nid = (k, n) => k + '\n' + n, own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isPic = s => typeof s === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/.test(s);
const pageNote = (t, at, im) => isPic(im) ? { t, at, im } : { t, at };   // im is a small picture of the page
function tidyDocs(d) {   // trust nothing about the shape of what was read
  const out = {};
  for (const [k, v] of Object.entries(d && typeof d === 'object' ? d : {})) {
    const pages = {}; if (!v || typeof v !== 'object' || k === '__proto__') continue;
    for (const [n, q] of Object.entries(v.pages || {})) if (/^\d+$/.test(n) && q && typeof q === 'object') pages[n] = pageNote(String(q.t || ''), +q.at || 0, q.im);
    if (Object.keys(pages).length) out[k] = { title: String(v.title || ''), pages };
  }
  return out;
}
const copyDocs = docs => Object.fromEntries(Object.entries(docs).map(([k, d]) => [k, { ...d, pages: { ...d.pages } }]));   // the notes themselves are never changed, only replaced
function mergeNotes(docs, p) {
  const out = copyDocs(docs);
  for (const [id, q] of Object.entries(p)) {
    const at = id.lastIndexOf('\n'), k = id.slice(0, at), n = id.slice(at + 1), was = own(out, k) && out[k].pages[n];
    if (was && was.at > q.at) continue;   // changed more recently on another computer
    if (q.x) { if (was) { delete out[k].pages[n]; if (!Object.keys(out[k].pages).length) delete out[k]; } }
    else { if (!own(out, k)) out[k] = { title: '', pages: {} }; out[k].title = q.title || out[k].title; out[k].pages[n] = pageNote(q.t, q.at, q.im || (was && was.im)); }
  }
  return out;
}
// Read again what is stored, in case another window has changed it. Every change to nb starts with this and ends with keepNotes,
// with no waiting in between, so that no window can save over what another has added.
const emptyNb = () => ({ i: '', c: {}, p: {}, b: {}, a: {}, m: {}, mn: {} });
function freshNotes() {
  if (shared || nproblem === 'full') return;   // full: the last change is only in memory
  try {
    const raw = localStorage.getItem(NOTES), d = raw ? JSON.parse(raw) : null;
    if (!raw) nb = emptyNb(); else if (d && d.p) nb = { i: String(d.i || ''), c: tidyDocs(d.c), p: d.p, b: d.b || {}, a: d.a || {}, m: d.m || {}, mn: d.mn || {}, r: tidyRates(d.r) };
  } catch (e) {}
}
window.addEventListener('storage', e => {   // another window has saved something: show it here too
  if (shared) return;
  if (e.key === NOTES || e.key === null) { freshNotes(); showNotes(); showFix(); }
  if (e.key === RATES || e.key === null) { freshRates(); paintRatesAll(); }
  if (e.key === SPL || e.key === null) freshSplits();
});
// Notes that have been deleted, as kept in the file: w is when all were last cleared, d when single ones were. A note that is
// missing from the file without being listed here was not deleted: the file is an older copy, and the note is put back.
// Listed by a number worked out from the PDF and page, so that clearing the notes leaves no names behind.
const GONEMAX = 3000;
function goneId(id) { let a = 0xdeadbeef, b = 0x41c6ce57; for (let i = 0; i < id.length; i++) { const c = id.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); } a = Math.imul(a ^ a >>> 16, 2246822507) ^ Math.imul(b ^ b >>> 13, 3266489909); b = Math.imul(b ^ b >>> 16, 2246822507) ^ Math.imul(a ^ a >>> 13, 3266489909); return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36); }
function tidyGone(g) {
  const all = Object.entries(g && g.d && typeof g.d === 'object' ? g.d : {}).filter(([k, t]) => /^[0-9a-z]{1,12}$/.test(k) && +t > 0).map(([k, t]) => [k, +t]);
  return { w: +(g && g.w) || 0, d: Object.fromEntries(all.sort((a, b) => b[1] - a[1]).slice(0, GONEMAX).sort((a, b) => a[0] < b[0] ? -1 : 1)) };
}
const isGone = (g, k, n, at) => at <= g.w || at <= (g.d[goneId(nid(k, n))] || 0);
// The notes in docs, with any in known that docs lacks or has an older version of, except those that were deleted.
function keepKnown(docs, known, gone) {
  const out = copyDocs(docs);
  for (const [k, d] of Object.entries(known)) for (const [n, q] of Object.entries(d.pages)) {
    const w = own(out, k) && out[k].pages[n]; if (w ? q.at <= w.at : isGone(gone, k, n, q.at)) continue;
    if (!own(out, k)) out[k] = { title: d.title, pages: {} }; out[k].pages[n] = q;
  }
  return out;
}
// A note written here after others were deleted on a computer whose clock is ahead would look older than the deletion, and be
// taken for one of the deleted ones later. So it is dated just after, unless what is in the file is newer still.
function afterGone(sent, gone, docs) {
  return Object.fromEntries(Object.entries(sent).map(([id, q]) => {
    const i = id.lastIndexOf('\n'), k = id.slice(0, i), w = own(docs, k) && docs[k].pages[id.slice(i + 1)], t = Math.max(gone.w, gone.d[goneId(id)] || 0);
    return [id, q.x || q.at > t || w && w.at > q.at ? q : { ...q, at: t + 1 }];
  }));
}
function nextGone(gone, was, sent, docs, wipe) {
  const g = { w: gone.w, d: { ...gone.d } };
  if (wipe) { g.w = Math.max(Date.now(), ...was.flatMap(x => Object.values(x).flatMap(d => Object.values(d.pages).map(q => q.at)))); g.d = {}; }
  else for (const [id, q] of Object.entries(sent)) if (q.x) g.d[goneId(id)] = q.at;
  for (const [k, d] of Object.entries(docs)) for (const n of Object.keys(d.pages)) delete g.d[goneId(nid(k, n))];   // written again since
  return tidyGone(g);
}
const allNotes = () => mergeNotes(nb.c, nb.p);
const docNotes = () => { const d = !shared && !docPriv && storeKey ? allNotes()[storeKey] : null; return d ? d.pages : {}; };
const countNotes = () => Object.values(allNotes()).reduce((a, d) => a + Object.keys(d.pages).length, 0);
function keepNotes() {
  try { if (nb.i || Object.keys(nb.p).length || Object.keys(nb.mn).length) localStorage.setItem(NOTES, JSON.stringify(nb)); else localStorage.removeItem(NOTES); nproblem = nproblem === 'full' ? '' : nproblem; }
  catch (e) {   // short of room: the pictures can be drawn again, the words cannot
    try { localStorage.setItem(NOTES, JSON.stringify(nb, (key, v) => key === 'im' ? undefined : v)); nproblem = nproblem === 'full' ? '' : nproblem; } catch (x) { nproblem = 'full'; }
  }
}
// Always later than what it replaces, even if that was written on a computer whose clock is ahead of this one: the later of two wins.
const noteTime = (id, was) => Math.max(Date.now(), ((nb.p[id] || {}).at || 0) + 1, ((was || {}).at || 0) + 1);
function setNote(k, n, text, title, im) {   // text null removes the bookmark
  freshNotes(); const id = nid(k, n), inFile = own(nb.c, k) && nb.c[k].pages[n], at = noteTime(id, inFile);
  if (text == null) { if (inFile || ndir) nb.p[id] = { x: 1, at }; else delete nb.p[id]; }   // with a file, it may be on its way there now
  else { markHere(k); nb.p[id] = { title, ...pageNote(text, at, im || (((allNotes()[k] || { pages: {} }).pages[n]) || {}).im) }; }
  if (k === storeKey && text != null) keepSplit();
  keepNotes(); showNotes();
}
function moveNotes(a, b) {
  const d = allNotes()[a]; if (!d) return;
  copyNotes(d, b); for (const n of Object.keys(d.pages)) setNote(a, n, null);
  syncNotes(false);
}
function copyNotes(d, b) {   // where both have a note on a page, the words of both are kept
  const there = (allNotes()[b] || { pages: {} }).pages;
  for (const [n, q] of Object.entries(d.pages)) { const t = there[n]; if (!t) setNote(b, n, q.t, d.title, q.im); else if (q.t && !t.t.includes(q.t)) setNote(b, n, [t.t, q.t].filter(Boolean).join('\n'), d.title, t.im); }
}
// A PDF saved again has a new size, so it counts as another PDF. If this one has no notes, and one of the same name does, offer them.
function earlierNotes() {
  if (!storeKey || shared || docPriv) return null; const all = allNotes(); if (own(all, storeKey)) return null;
  const pre = storeKey.slice(0, storeKey.lastIndexOf(':') + 1).toLowerCase(), newest = d => Math.max(...Object.values(d.pages).map(q => q.at));
  const o = Object.entries(all).filter(([k]) => k.slice(0, k.lastIndexOf(':') + 1).toLowerCase() === pre).sort((x, y) => newest(y[1]) - newest(x[1]))[0];
  return o ? { k: o[0], d: o[1], n: Object.keys(o[1].pages).length, kept: lib.items.some(x => x.key === o[0]) } : null;
}
function bringNotes() {
  const e = earlierNotes(); if (!e) return; const gone = Object.keys(e.d.pages).filter(n => +n > pdf.numPages).length;
  if (e.kept) { copyNotes(e.d, storeKey); syncNotes(false); } else moveNotes(e.k, storeKey);   // the other PDF is still here, so its notes stay with it too
  toast(gone ? gone + (gone === 1 ? ' note is' : ' notes are') + ' for pages this version doesn’t have. They are still in the list.' : 'Notes brought across. Check them, in case pages have moved.');
}
// ---------- favourites and recents in the same file ----------
// One entry per PDF: r when it was last opened, f when it was starred, t when page n was reached. 0 means not.
let listsWait = false, listsN = 0, listsT = 0;
function listsChanged(ms) {
  listsWait = true; listsN++;
  if (ms && ndir) { clearTimeout(listsT); listsT = setTimeout(() => syncNotes(false), ms); }
}
const entry = (q, r, f, n, t) => ({ name: q.name, title: q.title, pages: q.pages, path: q.path, r, f, n, t, cover: q.cover });
function tidyLib(d) {
  const out = {}, str = s => typeof s === 'string' ? s : '';
  for (const k of Object.keys(d && typeof d === 'object' ? d : {}).sort()) {
    const q = d[k]; if (!q || typeof q !== 'object' || !/^fbanim:[^]+:\d+$/.test(k)) continue;
    const e = entry({ name: str(q.name), title: str(q.title), pages: +q.pages || 0, path: str(q.path), cover: /^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/.test(q.cover) ? q.cover : '' }, +q.r || 0, +q.f || 0, +q.n || 0, +q.t || 0);
    if (e.name && (e.r || e.f)) out[k] = e;
  }
  return out;
}
async function localLib() {
  const raw = {}, p = positions(), out = {};
  for (const [pre, m] of [[RECENT, 'r'], [FAV, 'f']]) if (m === 'f' || remember) for (const rec of await idbDo('readonly', s => s.getAll(rangeOf(pre)))) (raw[rec.key] = raw[rec.key] || {})[m] = rec;
  for (const k of Object.keys(raw)) {
    const { r, f } = raw[k], a = r || f, o = f || r, at = remember && p[k] || {};
    out[k] = { ...entry({ name: a.name, title: a.title, pages: a.pages, path: a.path || o.path || '', cover: a.cover || o.cover || '' }, r ? r.when : 0, f ? f.when : 0, at.n || 0, at.t || 0), handle: a.handle || o.handle || null };
  }
  return out;
}
// l here, g in the file, b whether the file had it last time
function mergeLib(L, G, B) {
  const act = e => Math.max(e.r || 0, e.f || 0, e.t || 0), out = {}, pick = (l, g, b) => l && g ? Math.max(l, g) : (l || g) && !b ? l || g : 0;
  for (const k of [...new Set([...Object.keys(L), ...Object.keys(G)])].sort()) {
    const l = L[k], g = G[k], b = own(B, k) ? B[k] : '', q = l || g;
    const r = pick(l && l.r, g && g.r, b.includes('r')), f = pick(l && l.f, g && g.f, b.includes('f')), t = pick(l && l.t, g && g.t, b.includes('t'));
    out[k] = entry({ ...q, path: (l && l.path && (!g || act(l) > act(g)) ? l.path : (g && g.path) || (l && l.path)) || '', cover: (g && g.cover) || q.cover || '' }, r, f, t ? (l && l.t === t ? l.n : g.n) : 0, t);
  }
  Object.values(out).filter(e => e.r).sort((x, y) => y.r - x.r).slice(RECMAX).forEach(e => { e.r = 0; });
  for (const k of Object.keys(out)) if (!out[k].r && !out[k].f) delete out[k];
  return out;
}
const marksOf = lib => Object.fromEntries(Object.entries(lib).map(([k, e]) => [k, (e.r && remember ? 'r' : '') + (e.f ? 'f' : '') + (e.t && remember ? 't' : '')]).filter(e => e[1]));
// Bring this browser into line with the merged lists. Says whether anything changed.
async function applyLib(M, L) {
  let changed = false; const p = positions(); let pos = false;
  for (const k of new Set([...Object.keys(L), ...Object.keys(M)])) {
    const l = L[k] || { r: 0, f: 0, t: 0 }, m = M[k] || { r: 0, f: 0, t: 0 }, rec = { key: k, name: m.name, title: m.title, pages: m.pages, cover: (l.cover || '').length > (m.cover || '').length ? l.cover : m.cover, path: m.path, handle: l.handle || null };
    if (remember && m.r > l.r && !(histPaused && k === storeKey)) { await putRec(RECENT, { ...rec, when: m.r }); changed = true; }
    if (l.r && !m.r) { await idbDo('readwrite', s => s.delete(RECENT + k)); changed = true; }
    if (m.f > l.f) { favKeys.add(k); await putRec(FAV, { ...rec, when: m.f }); changed = true; }
    if (l.f && !m.f) { favKeys.delete(k); await idbDo('readwrite', s => s.delete(FAV + k)); changed = true; }
    if (remember && m.t > l.t && !((p[k] || {}).t > m.t)) { p[k] = { n: m.n, t: m.t }; pos = true; }
    if (l.t && !m.t && p[k] && p[k].t === l.t) { delete p[k]; pos = true; }
  }
  if (pos) { const now = positions(); for (const k of Object.keys(now)) if (p[k] && now[k].t > p[k].t) p[k] = now[k]; writePositions(p); }
  return changed || pos;
}
function listText(lib) {
  let s = '';
  for (const [m, head] of [['f', 'Favourites'], ['r', 'Recent']]) {
    const all = Object.values(lib).filter(e => e[m]).sort((a, b) => b[m] - a[m]); if (!all.length) continue;
    s += head + '\n' + '-'.repeat(head.length) + '\n' + all.map(e => (e.title + ' (' + (e.path ? full(e.path).split('/').slice(1).join(' › ') : e.name) + ')').replace(/[\r\n\u2028\u2029]+/g, ' ')).join('\n') + '\n\n';
  }
  return s;
}
function notesText(docs) {
  let s = '';
  for (const d of Object.values(docs)) {
    const t = d.title.replace(/[\r\n\u2028\u2029]+/g, ' ');   // a title is one line, whatever the PDF says
    s += t + '\n' + '-'.repeat(Math.min(60, t.length || 1)) + '\n';
    for (const n of Object.keys(d.pages).sort((x, y) => x - y)) s += 'Page ' + n + (d.pages[n].t ? ': ' + d.pages[n].t.replace(/\s*[\r\n\u2028\u2029]+\s*/g, '\n    ') : '') + '\n';
    s += '\n';
  }
  return s;
}
// ---------- animations in the same file, and their videos and slideshow pictures in a folder beside it ----------
const AKEY = /^fbanim:([^]+):(\d+)(?::s([12]))?$/, MDIR = 'LuxFolio media';
animBase = (() => { try { return tidyBase(JSON.parse(pref('animDef', 'null'))); } catch (e) {} })();
if (shared) animBase = undefined;
function tidyBase(b) { return b && +b.at ? typeof b.effect === 'string' && b.effect ? { at: +b.at, effect: b.effect, duration: +b.duration || STD.duration, stagger: Math.max(0, +b.stagger || 0) } : { at: +b.at } : undefined; }
function tidyAnim(d) {
  const out = {}, str = s => typeof s === 'string' ? s.slice(0, 300) : '', num = (x, d) => Number.isFinite(+x) && x != null ? +x : d;
  for (const k of Object.keys(d && typeof d === 'object' ? d : {}).sort()) {
    const s = d[k]; if (!AKEY.test(k) || !s || typeof s !== 'object' || !s.pics || typeof s.pics !== 'object') continue; const pics = {};
    for (const f of Object.keys(s.pics).sort()) {
      const p = s.pics[f], q = {}; if (!/^\d+:\d+$/.test(f) || !p || typeof p !== 'object') continue;
      if (str(p.effect)) q.effect = str(p.effect); if (num(p.delay, 0) > 0) q.delay = num(p.delay, 0);
      if (p.video && typeof p.video === 'object') q.video = { name: str(p.video.name), sound: !!p.video.sound, loop: p.video.loop !== false, v: num(p.video.v, 0), ...(p.video.pano ? { pano: 1, yaw: num(p.video.yaw, 0), spin: p.video.spin !== false } : {}) };
      else if (p.slides && num(p.slides.count, 0) > 0) q.slides = { count: Math.min(500, num(p.slides.count, 0)), names: (Array.isArray(p.slides.names) ? p.slides.names : []).map(str), every: num(p.slides.every, 3), transition: p.slides.transition === 'fade' ? 'fade' : 'slide', links: (Array.isArray(p.slides.links) ? p.slides.links : []).map(x => num(x, null)), v: num(p.slides.v, 0) };
      if (Object.keys(q).length) pics[f] = q;
    }
    out[k] = { enabled: s.enabled !== false, effect: str(s.effect) || 'auto', duration: num(s.duration, 1), stagger: num(s.stagger, .25), pics, at: num(s.at, 1) || 1 };
  }
  return out;
}
function localAnim() { const raw = {}; for (const k of Object.keys(localStorage)) if (AKEY.test(k)) try { raw[k] = JSON.parse(localStorage.getItem(k)); } catch (e) {} return tidyAnim(raw); }
// l here, g in the file, b when it was last in the file: the newer wins, and what one side has thrown away goes from the other
function mergeAnim(L, G, B) {
  const out = {};
  for (const k of [...new Set([...Object.keys(L), ...Object.keys(G)])].sort()) { const l = L[k], g = G[k], b = own(B, k) ? B[k] : 0; if (l && g) out[k] = g.at > l.at ? g : l; else if ((l || g).at > b) out[k] = l || g; }
  return out;
}
const animMarks = A => Object.fromEntries(Object.entries(A).map(([k, s]) => [k, s.at]));
function applyAnim(A, L) {
  const open = storeKey + splitKey(split); let mine = false;
  for (const k of new Set([...Object.keys(L), ...Object.keys(A)])) {
    if (A[k] === L[k] || (A[k] && L[k] && A[k].at === L[k].at) || (editMode && k === open)) continue;
    try { if (A[k]) localStorage.setItem(k, JSON.stringify(A[k])); else localStorage.removeItem(k); } catch (e) { console.error(e); } if (k === open) mine = true;
  }
  if (mine) freshAnim();
}
function freshAnim() { if (!pdf || shared || editMode) return; settings = load(); $('animOn').checked = settings.enabled; forgetVideoURLs(); syncPanel(); rerender(); }
function takeBase(b) { if (b && b.at > ((animBase || {}).at || 0)) { keepBase(b); if (pdf && !editMode && !localStorage.getItem(storeKey + splitKey(split))) freshAnim(); } }
// Where each clip belongs in the folder. Names say which PDF and page it is for.
function mediaPath(ak, f, t, p) {
  const m = AKEY.exec(ak), j = t ? +t.slice(2) : 0, ext = (/\.[a-z0-9]{1,5}$/i.exec((t ? ((p.slides || {}).names || [])[j] : (p.video || {}).name) || '') || [t || (p.video || {}).pano ? '.jpg' : '.mp4'])[0].toLowerCase(), at = f.split(':');
  const dir = (m[1].replace(/\.pdf$/i, '').replace(/[<>:"\/\\|?*\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).trim() || 'PDF') + ' (' + m[2] + (m[3] ? ' split ' + m[3] : '') + ')';
  return [dir, 'page ' + at[0] + ' picture ' + (+at[1] + 1) + (t ? ' slide ' + (j + 1) : (p.video || {}).pano ? ' panorama' : ' video') + ext];
}
function mediaList(A) {
  const out = [];
  for (const [ak, s] of Object.entries(A)) for (const [f, p] of Object.entries(s.pics)) for (const t of p.video ? [''] : Array.from({ length: (p.slides || {}).count || 0 }, (_, i) => '#s' + i)) out.push({ k: ak + '|' + f + t, path: mediaPath(ak, f, t, p), v: (p.video || p.slides).v || 0 });
  return out;
}
async function mediaFile(path, make) { let d = await ndir.getDirectoryHandle(MDIR, { create: !!make }); d = await d.getDirectoryHandle(path[0], { create: !!make }); return d.getFileHandle(path[1], { create: !!make }); }
async function mediaBlob(ak, ft, p) {   // from this browser, or else from the folder
  const b = await idbDo('readonly', s => s.get(ak + '|' + ft)).catch(() => null); if (b) return b;
  const i = ft.indexOf('#'), f = i < 0 ? ft : ft.slice(0, i), t = i < 0 ? '' : ft.slice(i);
  try { if (ndir && await mayWrite(false)) { const x = await (await mediaFile(mediaPath(ak, f, t, p))).getFile(); return new Blob([await x.arrayBuffer()], { type: x.type }); } } catch (e) {}
  return null;
}
async function mediaBytes(f, ft, url) { if (url && /^blob:/.test(url)) return (await fetch(url)).blob(); return mediaBlob(storeKey + splitKey(split), ft, settings.pics[f]); }
// Beside the viewer, a clip can be shown straight from the folder before it has been allowed to look there.
const mediaLink = (f, t) => { const p = settings.pics[f]; return beside && p && location.protocol === 'file:' ? [MDIR, ...mediaPath(storeKey + splitKey(split), f, t, p)].map(encodeURIComponent).join('/') : null; };
async function syncMedia(A) {
  if (editMode) return;   // nothing is settled until the editor is closed
  const list = mediaList(A), want = new Set(list.map(x => x.path.join('/'))), have = new Set(await idbDo('readonly', s => s.getAllKeys())); let got = false, bad = null;
  for (const x of list) {
    const id = x.path.join('/'); if (own(nb.m, id) && nb.m[id] === x.v && have.has(x.k) && !nb.mn[x.k]) continue;
    let there = null; try { there = await mediaFile(x.path); } catch (e) { if (e.name !== 'NotFoundError') { bad = e; continue; } }
    if (have.has(x.k) && (nb.mn[x.k] || !there)) {
      try { const b = await idbDo('readonly', s => s.get(x.k)), w = await (await mediaFile(x.path, true)).createWritable(); try { await w.write(b); await w.close(); } catch (e) { try { await w.abort(); } catch (y) {} throw e; } } catch (e) { bad = e; continue; }
    } else if (there) {
      try { const b = await there.getFile(); await idbDo('readwrite', s => s.put(new Blob([b], { type: b.type || (/(slide \d+|panorama)\.\w+$/.test(x.path[1]) ? 'image/jpeg' : 'video/mp4') }), x.k)); got = true; } catch (e) { bad = e; continue; }
    } else continue;
    freshNotes(); nb.m[id] = x.v; delete nb.mn[x.k]; keepNotes();
  }
  // only what LuxFolio put there itself is ever taken away
  for (const id of Object.keys(nb.m)) if (!want.has(id)) {
    const [dn, fn] = id.split('/');
    try { const root = await ndir.getDirectoryHandle(MDIR), d = await root.getDirectoryHandle(dn); await d.removeEntry(fn).catch(e => { if (e.name !== 'NotFoundError') throw e; }); await root.removeEntry(dn).catch(() => {}); await ndir.removeEntry(MDIR).catch(() => {}); } catch (e) { if (e.name !== 'NotFoundError') { bad = e; continue; } }
    freshNotes(); delete nb.m[id]; keepNotes();
  }
  if (got) freshAnim();
  if (bad) { console.error(bad); toast('Some videos, panoramas or slideshow pictures could not be copied to the LuxFolio folder'); }
}
const animText = A => { const t = Object.entries(A).filter(e => Object.keys(e[1].pics).length).map(([k]) => AKEY.exec(k)[1]); return t.length ? 'Animations set up\n-----------------\n' + [...new Set(t)].join('\n') + '\n\n' : ''; };
const splitsFor = (docs, lib) => Object.fromEntries(Object.entries(splits).filter(([k]) => own(docs, k) || own(lib, k)).sort());
const writeFile = (docs, lib, an, gn) => '// LuxFolio favourites, recents, bookmarks and notes. Read or copy this file as you like, but make changes in LuxFolio.\n//\n'
  + (listText(lib) + animText(an) + notesText(docs)).split(/\r\n|[\r\n\u2028\u2029]/).map(l => ('// ' + l).trimEnd()).join('\n') + '\n' + NVAR + '=(' + JSON.stringify({ v: 2, i: nb.i, docs, gn, sp: splitsFor(docs, lib), lib, rt: rates, an, ad: animBase || null }).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029') + ');\n';
function fileParts(text) {
  const a = text.lastIndexOf('\n' + NVAR + '=('), b = text.lastIndexOf(');'); if (a < 0 || b < a) throw new Error('not a notes file');
  const at = a + NVAR.length + 3; return { at, b, d: JSON.parse(text.slice(at, b)) };
}
// Up to 1.21.3 the file also held the names of each computer's folders and hidden folders, which are nobody else's business.
const hasDirs = d => 'pf' in d || 'fl' in d || 'hid' in d;
function noDirs(text) {
  try { const { at, b, d } = fileParts(text); if (!hasDirs(d)) return text; delete d.pf; delete d.fl; delete d.hid; return text.slice(0, at) + JSON.stringify(d).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029') + text.slice(b); } catch (e) { return text; }
}
async function plainBackups() {
  try {
    const d = await ndir.getDirectoryHandle(BDIR), all = []; for await (const [n, h] of d.entries()) if (h.kind === 'file' && /\.txt$/i.test(n)) all.push([n, h]);
    for (const [n, h] of all) try { const t = await (await h.getFile()).text(), p = noDirs(t); if (p !== t) await writeIn(d, n, p); } catch (e) { console.error(e); }
  } catch (e) { if (e.name !== 'NotFoundError') console.error(e); }
}
function readFileText(text) {
  if (!text.trim()) return null;
  const { d } = fileParts(text);
  return { i: String(d.i || ''), docs: tidyDocs(d.docs), gn: tidyGone(d.gn), old: hasDirs(d), sp: tidySplits(d.sp), lib: d.lib ? tidyLib(d.lib) : null, rt: d.rt ? tidyRates(d.rt) : null, an: d.an ? tidyAnim(d.an) : null, ad: tidyBase(d.ad) };   // lib is missing if an older LuxFolio wrote the file
}
async function mayWrite(ask) {
  const m = { mode: 'readwrite' };
  if (await ndir.queryPermission(m) === 'granted') return true;
  if (!ask) return false;
  noteAsked = true; return await ndir.requestPermission(m) === 'granted';
}
// The browser never says where a folder is, only its name, so you can describe it yourself. And the times show that a change
// has gone into the file, and when one came in from another computer.
let nfileAt = 0, nsig = '';   // the file's time and size when last read or written
const savedHere = () => { const t = Date.now(); setPref('nsaved', String(t)); nfileAt = t; };
function whenSay(t) {
  const d = new Date(t), now = new Date(), day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), gap = Math.round((day(now) - day(d)) / 864e5);
  return (gap === 0 ? 'today' : gap === 1 ? 'yesterday' : 'on ' + d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) })) + ' at ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
function savedSay() {
  const mine = +pref('nsaved', 0) || 0, other = nfileAt > mine + 5000 ? nfileAt : 0;
  return (mine ? '\nLast saved from this computer ' + whenSay(mine) + '.' : '') + (other ? '\nThe file was last changed ' + whenSay(other) + (mine ? ', on another computer.' : '.') : '');
}
// ---------- backups, and extra copies of the file ----------
// Before saving, the file as it was is kept in a folder beside it: at most one copy every few hours, the newest 14. When two
// computers save before OneDrive (or Google Drive) has caught up, it keeps both, as a second file with the computer's name in
// it. LuxFolio adds what is in that copy and moves it into the same folder. Clearing saved details empties the folder.
const BDIR = 'LuxFolio backups', BKEEP = 14, BEVERY = 6 * 3600e3, BNAME = /^LuxFolio notes (\d{4})-(\d\d)-(\d\d) (\d\d)(\d\d)(?: \d+)?\.txt$/;
const stamp = () => { const d = new Date(), z = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + ' ' + z(d.getHours()) + z(d.getMinutes()); };
async function freeName(d, base) { for (let i = 1; i < 50; i++) { const n = base + (i > 1 ? ' ' + i : '') + '.txt'; try { await d.getFileHandle(n); } catch (e) { if (e.name === 'NotFoundError') return n; throw e; } } return null; }
async function writeIn(d, n, text) { const w = await (await d.getFileHandle(n, { create: true })).createWritable(); try { await w.write(text); await w.close(); } catch (e) { try { await w.abort(); } catch (x) {} throw e; } }
async function backupMaybe(text, force) {
  if (!text || !text.trim() || !ndir) return;
  try {
    const d = await ndir.getDirectoryHandle(BDIR, { create: true }), kept = [], merged = [];
    for await (const [n, h] of d.entries()) if (h.kind === 'file') { if (BNAME.test(n)) kept.push(n); else if (/^Merged .*\.txt$/.test(n)) merged.push(n); }
    kept.sort(); merged.sort();
    const m = kept.length && BNAME.exec(kept[kept.length - 1]), last = m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]).getTime() : 0;
    if (force || !last || Date.now() - last >= BEVERY) { const n = await freeName(d, 'LuxFolio notes ' + stamp()); if (n) { await writeIn(d, n, noDirs(text)); kept.push(n); kept.sort(); } }
    for (const n of [...kept.slice(0, Math.max(0, kept.length - BKEEP)), ...merged.slice(0, Math.max(0, merged.length - 10))]) await d.removeEntry(n).catch(() => {});
  } catch (e) { console.error(e); }   // a backup that cannot be made must not stop the save
}
async function extraCopies(i) {
  const out = [];
  try { for await (const [n, h] of ndir.entries()) if (h.kind === 'file' && n !== NFILE && /^LuxFolio notes.*\.txt$/i.test(n)) try { const fh = await h.getFile(), t = await fh.text(), d = readFileText(t); if (d && d.i === i) out.push({ n, t, d, at: fh.lastModified }); } catch (e) {} }
  catch (e) { console.error(e); }
  return out.sort((a, b) => a.at - b.at);
}
function foldIn(G, C, newer) {   // what is in an extra copy, added to what is in the file; the newer of each wins
  const left = {}; for (const [k, d] of Object.entries(G.docs)) { const pages = Object.fromEntries(Object.entries(d.pages).filter(([n, q]) => !isGone(C.gn, k, n, q.at))); if (Object.keys(pages).length) left[k] = { ...d, pages }; }
  const docs = keepKnown(left, C.docs, G.gn), dd = { ...G.gn.d }; for (const [k, t] of Object.entries(C.gn.d)) dd[k] = Math.max(t, dd[k] || 0);
  let lib = G.lib;
  if (C.lib) { lib = { ...(G.lib || {}) }; for (const [k, e] of Object.entries(C.lib)) { const g = lib[k]; if (!g) { lib[k] = e; continue; } const t = Math.max(g.t, e.t); lib[k] = entry({ ...g, path: g.path || e.path, cover: g.cover || e.cover }, Math.max(g.r, e.r), Math.max(g.f, e.f), t === g.t ? g.n : e.n, t); } }
  const sp = { ...G.sp }; for (const [k, q] of Object.entries(C.sp)) if (!sp[k] || (q.at || 0) > (sp[k].at || 0)) sp[k] = q;
  let an = G.an; if (C.an) { an = { ...(G.an || {}) }; for (const [k, s] of Object.entries(C.an)) if (!an[k] || s.at > an[k].at) an[k] = s; }
  return { ...G, docs, gn: tidyGone({ w: Math.max(G.gn.w, C.gn.w), d: dd }), old: G.old || C.old, lib, sp, an, rt: C.rt ? (newer ? { ...(G.rt || {}), ...C.rt } : { ...C.rt, ...(G.rt || {}) }) : G.rt, ad: C.ad && (!G.ad || C.ad.at > G.ad.at) ? C.ad : G.ad };
}
async function moveExtras(extra) {
  const moved = [];
  try {
    const d = await ndir.getDirectoryHandle(BDIR, { create: true });
    for (const x of extra) try { const n = await freeName(d, 'Merged ' + stamp() + ' - ' + x.n.replace(/\.txt$/i, '')); if (!n) continue; await writeIn(d, n, noDirs(x.t)); await ndir.removeEntry(x.n); moved.push(x.n); } catch (e) { console.error(e); }
  } catch (e) { console.error(e); }
  if (moved.length) toast(moved.length === 1 ? 'Added the changes from “' + moved[0] + '”, a second copy of your LuxFolio file, and moved it into “' + BDIR + '”' : 'Added the changes from ' + moved.length + ' extra copies of your LuxFolio file, and moved them into “' + BDIR + '”');
}
async function dropBackups() {   // when saved details are cleared, the older copies of the file go too
  if (!ndir) return;
  try { await ndir.removeEntry(BDIR, { recursive: true }); } catch (e) { if (e.name !== 'NotFoundError') console.error(e); }
  for (const x of await extraCopies(nb.i)) await ndir.removeEntry(x.n).catch(() => {});
}
// The covers in the file are smaller than those kept here: the whole file is written, and sent to the other computers, at every save.
// This is only done when the file is being written anyway, so that it is never a reason to write it.
async function smallCovers(lib) {
  for (const e of Object.values(lib)) if (e.cover.length > 60000) try {
    const im = new Image(); im.src = e.cover; await im.decode(); const s = Math.min(1, 440 / im.naturalWidth, 560 / im.naturalHeight), c = document.createElement('canvas'); c.width = Math.round(im.naturalWidth * s); c.height = Math.round(im.naturalHeight * s);
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(im, 0, 0, c.width, c.height); const t = c.toDataURL('image/jpeg', .74); if (isPic(t) && t.length < e.cover.length) e.cover = t;
  } catch (x) {}
}
async function saveTo(dir, docs, lib, an, gn) {
  const w = await (await dir.getFileHandle(NFILE, { create: true })).createWritable();
  try { await w.write(writeFile(docs, lib, an, gn)); await w.close(); } catch (e) { try { await w.abort(); } catch (x) {} throw e; }
}
// Read the file, add our changes, and write it back only if there were any. One at a time.
// One window at a time, so that two never read and write the file at once.
async function alone(job) {
  let began = false; const go = () => { began = true; return job(); };
  if (navigator.locks) try { return await navigator.locks.request('luxfolio-file', go); } catch (e) { if (began) throw e; }
  return go();
}
function syncNotes(ask, wipeNotes) {
  // asking has to start straight from the click, so it does not wait in the queue
  const ok = ndir ? mayWrite(ask).catch(() => false) : Promise.resolve(false);
  nq = nq.then(() => alone(async () => {
    if (!ndir) return;
    if (!await ok) { if (Object.keys(nb.p).length || listsWait) nproblem = nproblem || 'locked'; return; }
    freshNotes(); const seen = listsN; let got = null, gotText = '', extra = [];
    try { const nf = await (await ndir.getFileHandle(NFILE)).getFile(); nfileAt = nf.lastModified; nsig = nf.lastModified + ':' + nf.size; gotText = await nf.text(); got = readFileText(gotText); }
    catch (e) { if (e.name !== 'NotFoundError') { nproblem = e.name === 'NotAllowedError' ? 'locked' : 'unreadable'; return; } }
    if (got && got.i) nb.i = got.i; else if (!nb.i) nb.i = Math.random().toString(36).slice(2, 12);
    keepNotes();
    if (got && !wipeNotes) { extra = await extraCopies(got.i); for (const x of extra) got = foldIn(got, x.d, x.at > nfileAt); }
    freshNotes(); const gone = got ? got.gn : tidyGone(null), base = got ? keepKnown(got.docs, nb.c, gone) : nb.c;
    if (!wipeNotes) { nb.p = afterGone(nb.p, gone, base); keepNotes(); }   // kept here too, so that words typed while this is being saved are dated later still
    const sent = { ...nb.p }, docs = wipeNotes ? {} : mergeNotes(base, sent);   // a file that has gone missing, or gone back to an older copy, is made good from ours
    const GN = nextGone(gone, [got ? got.docs : {}, nb.c], sent, docs, wipeNotes);
    const L = await localLib(), G = got && got.lib, M = mergeLib(L, G || {}, G ? nb.b : {});
    if (got) takeBase(got.ad);
    const LA = localAnim(), GA = got && got.an, A = mergeAnim(LA, GA || {}, GA ? nb.a : {});
    if (got) takeSplits(got.sp, k => own(docs, k) || own(M, k));
    freshRates(); const RT = got && got.rt ? mergeRates(rates, got.rt, nb.r || {}) : sortObj(rates), rtNew = JSON.stringify(RT) !== JSON.stringify(rates); rates = RT; keepRates(); if (rtNew) { paintRatesAll(); }
    if (!got || !G || !GA || wipeNotes || got.old || JSON.stringify(docs) !== JSON.stringify(got.docs) || JSON.stringify(GN) !== JSON.stringify(got.gn) || ((animBase || {}).at || 0) > ((got.ad || {}).at || 0) || JSON.stringify(A) !== JSON.stringify(GA) || JSON.stringify(splitsFor(docs, M)) !== JSON.stringify(got.sp) || Object.keys(sent).length || JSON.stringify(M) !== JSON.stringify(G) || JSON.stringify(RT) !== JSON.stringify(got.rt || {}) || extra.length) { if (got && got.old) await plainBackups(); if (!wipeNotes) await backupMaybe(gotText, extra.length > 0); await smallCovers(M); await saveTo(ndir, docs, M, A, GN); savedHere(); try { const s2 = await (await ndir.getFileHandle(NFILE)).getFile(); nsig = s2.lastModified + ':' + s2.size; } catch (e) { nsig = ''; } if (extra.length) await moveExtras(extra); }
    applyAnim(A, LA); if (seen === listsN) listsWait = false;
    if (await applyLib(M, L)) showRecents();
    freshNotes(); nb.b = marksOf(M); nb.r = RT; nb.a = animMarks(A); nb.c = docs;
    for (const id of Object.keys(sent)) if (JSON.stringify(nb.p[id]) === JSON.stringify(sent[id])) delete nb.p[id];
    nproblem = ''; keepNotes(); await syncMedia(A).catch(console.error);
  })).catch(e => { console.error(e); nproblem = 'failed'; }).then(() => { showNotes(); showFix(); });
  return nq;
}
// The notes file may sit next to the viewer. If so it is read without asking, even after the browser has been cleared.
// Not from the Downloads folder itself, where any website may put a file of that name: reading it means running it.
const inDownloads = () => { try { return location.protocol === 'file:' && /\/downloads\/[^/]*$/i.test(decodeURIComponent(location.pathname)); } catch (e) { return true; } };
function loadBeside() {
  return new Promise(res => {
    if (location.protocol !== 'file:' || inDownloads()) { res(); return; }
    const s = document.createElement('script'), end = () => { s.remove(); res(); };
    s.charset = 'utf-8'; s.onload = end; s.onerror = end; s.src = encodeURIComponent(NFILE) + '?' + Date.now(); document.head.appendChild(s);
  }).then(async () => {
    const d = window[NVAR]; delete window[NVAR]; freshNotes();
    if (!d || typeof d !== 'object' || !d.i || (nb.i && nb.i !== String(d.i))) return;   // none there, or not the file in use
    beside = true; nb.i = String(d.i); nb.c = keepKnown(tidyDocs(d.docs), nb.c, tidyGone(d.gn));
    takeSplits(tidySplits(d.sp), k => own(nb.c, k) || (d.lib && own(d.lib, k)));
    takeBase(tidyBase(d.ad)); if (d.an) { const LA = localAnim(), GA = tidyAnim(d.an); applyAnim(mergeAnim(LA, GA, nb.a), LA); nb.a = animMarks(GA); }
    if (d.rt) { const F = tidyRates(d.rt); freshRates(); rates = mergeRates(rates, F, nb.r || {}); keepRates(); nb.r = F; }
    keepNotes();
    if (d.lib) {   // take in what is new in the file; what is new here waits until the file can be written
      const L = await localLib(), G = tidyLib(d.lib); if (await applyLib(mergeLib(L, G, nb.b), L)) showRecents();
      freshNotes(); nb.b = marksOf(G); keepNotes();
    }
  });
}
async function startNotes() {
  freshNotes();
  nq = nq.then(async () => {
    try { ndir = await idbDo('readonly', s => s.get(NDIR)) || null; for (let i = 1; i <= DIRMAX; i++) { const d = await idbDo('readonly', s => s.get(dirKey(i))); if (d) dirs[i] = d; } } catch (e) {}
    await loadBeside().catch(console.error);
    for (const i of dirIds()) if (!folders.s[i]) keepFolders({ at: folders.at || 1, s: { ...folders.s, [i]: { n: dirs[i].name, l: '' } } });
    await loadLib(); showRecents();
  });
  await nq; showNotes(); showFix(); return syncNotes(false);
}
async function pickDir() {
  if (!window.showDirectoryPicker) { toast('This browser cannot keep a file. Chrome and Edge can.'); return null; }
  try { return await showDirectoryPicker({ id: 'luxnotes', mode: 'readwrite' }); }
  catch (e) { if (e.name !== 'AbortError') { console.error(e); toast('That folder could not be used. Please choose another.'); } return null; }
}
async function linkNotes() {
  if (ndir && (nproblem === 'locked' || nproblem === 'failed')) { await syncNotes(true); if (!nproblem) { toast('Saved to your LuxFolio file'); return; } if (nproblem === 'locked') return; }
  const dir = await pickDir(); if (!dir) return;
  await nq;
  try {   // moving to a folder that already has a different notes file: put the two together
    let got = null; try { got = readFileText(await (await (await dir.getFileHandle(NFILE)).getFile()).text()); } catch (e) { if (e.name !== 'NotFoundError') throw e; }
    freshNotes(); if (got && got.i !== nb.i) { for (const [k, d] of Object.entries(nb.c)) for (const [n, q] of Object.entries(d.pages)) if (!nb.p[nid(k, n)]) nb.p[nid(k, n)] = { title: d.title, ...q }; for (const id of Object.keys(nb.p)) if (nb.p[id].x) delete nb.p[id]; nb.c = {}; nb.b = {}; nb.a = {}; nb.m = {}; nb.r = {}; keepNotes(); }
  } catch (e) { console.error(e); nproblem = 'unreadable'; showNotes(); toast('There is a “' + NFILE + '” in that folder that LuxFolio cannot read, so nothing was changed'); return; }
  ndir = dir; nproblem = ''; beside = false; nfileAt = 0; nsig = ''; try { localStorage.removeItem('fbanim:nsaved'); localStorage.removeItem('fbanim:nlabel'); } catch (e) {}
  try { await idbDo('readwrite', s => s.put(dir, NDIR)); } catch (e) { console.error(e); }
  await syncNotes(true); if (nproblem) return;
  await loadBeside(); showNotes();
  toast('Your lists and notes are now kept in “' + NFILE + '”');
}
// Before clearing: makes sure the LuxFolio file can be changed too, and that we know everything in it.
// Returns false if it cannot be reached. Must be called straight from a click.
async function reachFile() {
  if (!nb.i) return true;
  let dir = ndir;
  if (!dir) { dir = await pickDir(); if (!dir) return false; try { await dir.getFileHandle(NFILE); } catch (e) { toast('There is no LuxFolio file in that folder'); return false; } }
  ndir = dir; if (!await mayWrite(true).catch(() => false)) return false;
  try { await idbDo('readwrite', s => s.put(dir, NDIR)); } catch (e) {}
  nproblem = ''; await syncNotes(false); return !nproblem;
}
async function clearNotes() {
  const marked = Object.keys(allNotes());
  if (nb.i) { await syncNotes(false, true); if (nproblem) throw new Error('could not empty the file'); }
  freshNotes(); nb.c = {}; nb.p = {}; nproblem = ''; keepNotes(); showNotes();
  dropSplits(marked, await liveKeys());
}
function whereNotes() {
  const wait = Object.keys(nb.p).length, can = !!window.showDirectoryPicker;
  if (nproblem === 'full') return ['The browser has run out of room, so your last change is not saved.', can ? 'Keep them in a file…' : ''];
  if (ndir && nproblem === 'unreadable') return ['LuxFolio cannot read “' + NFILE + '”. Your notes are safe in this browser.', 'Choose another folder…'];
  if (ndir && nproblem === 'failed') return ['Could not save to the folder “' + ndir.name + '”. Your changes are waiting in this browser.', 'Try again…'];
  if (ndir && wait && nproblem) return [(wait === 1 ? 'One change is' : wait + ' changes are') + ' waiting to go into your LuxFolio file.', 'Save to the file…'];
  if (ndir && listsWait && nproblem) return ['Your latest changes are waiting to go into your LuxFolio file.', 'Save to the file…'];
  if (ndir) { const lab = pref('nlabel', '').trim(); return ['Kept in “' + NFILE + '” in ' + (lab ? lab : 'the folder “' + ndir.name + '”') + ', so clearing the browser does not lose them.' + (beside ? '' : ' If you do clear it, choose that folder here again.') + savedSay(), 'Choose a different folder…']; }
  if (nb.i) return [wait ? 'Your last changes are only in this browser. Choose the folder with your LuxFolio file to save them.' : 'Read from “' + NFILE + '”. To save changes there, choose its folder again.', 'Choose folder…'];
  return ['Kept in this browser only. Clearing the browser would lose them.', can ? 'Keep them in a file…' : ''];
}
const hereFolder = () => { try { return location.protocol === 'file:' ? decodeURIComponent(location.pathname).replace(/\/[^/]*$/, '').replace(/^\/([A-Za-z]:)/, '$1').replace(/\//g, /^\/[A-Za-z]:/.test(location.pathname) ? '\\' : '/') : ''; } catch (e) { return ''; } };
function headingFor(n) { let best = ''; for (const b of $('tocList').querySelectorAll('button[data-n]')) if (+b.dataset.n <= n) best = b.querySelector('.tt').textContent; return best; }
// Draw the missing page pictures for the notes in the open PDF, one at a time.
let picBusy = false; const picFailed = new Set();
async function drawPics() {
  if (picBusy || shared || docPriv || !pdf) return;
  picBusy = true; let drew = false;
  try {
    for (;;) {
      const k = storeKey, doc = pdf, pages = docNotes(), n = Object.keys(pages).find(x => !pages[x].im && +x <= doc.numPages && !picFailed.has(nid(k, x)));
      if (!n) break;
      let im = '';
      try {
        const page = await doc.getPage(+n), v1 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: Math.min(168 / v1.width, 260 / v1.height) }), c = document.createElement('canvas');
        c.width = Math.round(vp.width); c.height = Math.round(vp.height); await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise; im = c.toDataURL('image/jpeg', .72);
      } catch (e) {}
      if (k !== storeKey || docPriv) continue;   // another PDF was opened meanwhile
      freshNotes(); const q = docNotes()[n]; if (!isPic(im)) { picFailed.add(nid(k, n)); continue; }
      if (q && !q.im) { nb.p[nid(k, n)] = { title: docTitle, t: q.t, at: q.at, im }; drew = true; keepNotes(); if (side === 'notes') listNotes(); }
    }
  } finally { picBusy = false; }
  if (drew) syncNotes(false);
}
function showNotes() { drawPics(); drawRibbons(); markNotes(); if (side === 'notes') listNotes(); if (!$('note').hidden) sayNote(); }
function drawRibbons() {
  const pages = docNotes();
  for (const P of book) {
    if (!P.el) continue; const was = P.el.querySelector('.ribbon'), q = P.n != null && pages[P.n];
    if (!q) { if (was) was.remove(); continue; }
    const b = was || document.createElement('button'); b.className = 'ribbon'; b.title = q.t || 'Page ' + P.n + ' is bookmarked. Click to add a note.'; b.setAttribute('aria-label', 'Bookmark on page ' + P.n);
    if (was) continue;
    b.style[lefty(book.indexOf(P)) ? 'left' : 'right'] = Math.min(Math.hypot(pageW, pageH) / 5 + 10, pageW - 70) + 'px';   // clear of the corner that lifts when the mouse comes near
    for (const ev of ['mousedown', 'touchstart', 'pointerdown']) b.addEventListener(ev, e => e.stopPropagation());
    b.addEventListener('click', e => { e.stopPropagation(); noteFor && noteFor.n === P.n && !$('note').hidden ? closeNote(true) : openNote(P.n); });
    P.el.appendChild(b);
  }
}
const pagesShown = () => visibleIdx().map(i => book[i] && book[i].n).filter(Boolean);
function markNotes() {
  const pages = docNotes(), vis = pagesShown(), on = vis.some(n => pages[n]);
  $('markBtn').classList.toggle('on', on); $('markBtn').setAttribute('aria-pressed', on); $('markBtn').title = (on ? 'Open the note on this page' : 'Bookmark this page') + ' (B)'; $('markBtn').setAttribute('aria-label', on ? 'Open the note on this page' : 'Bookmark this page');
  let cur = null; for (const r of $('notesList').querySelectorAll('.nrow')) { const c = r.dataset.k === storeKey && vis.includes(+r.dataset.n); r.classList.toggle('cur', c); if (c && !cur) cur = r; }
  if (side === 'notes') scrollToRow($('notesList'), cur);
  if (!$('note').hidden && noteFor && !vis.some(n => n === noteFor.n || (noteFor.pick || []).includes(n))) closeNote();
}
let notesAll = false, notesFar = false;   // which tab of the notes list is showing; with those in PDFs that this computer does not have
function listNotes() {
  const all = allNotes(), box = $('notesList'), top = box.scrollTop; box.innerHTML = '';
  for (const [id, on] of [['ntThis', !notesAll], ['ntAll', notesAll]]) { $(id).classList.toggle('on', on); $(id).setAttribute('aria-pressed', on); }
  const newest = d => Math.max(...Object.values(d.pages).map(q => q.at)), here = docNotes();
  const noteHere = k => notesFar || isHere(k);
  const docs = notesAll ? Object.entries(all).filter(([k]) => noteHere(k)).sort((a, b) => newest(b[1]) - newest(a[1])) : Object.keys(here).length ? [[storeKey, all[storeKey]]] : [];
  const count = f => Object.entries(all).filter(([k]) => f(k)).reduce((a, [, d]) => a + Object.keys(d.pages).length, 0), nAll = count(noteHere), far = count(k => !noteHere(k));
  $('ntAll').textContent = 'All notes' + (nAll ? ' (' + nAll + ')' : '');
  if (!docs.length) { const d = document.createElement('div'); d.className = 'none'; d.textContent = (notesAll ? 'No notes yet.' : 'Nothing marked in this PDF yet.') + ' Click the ribbon in the toolbar, or press B, to bookmark a page and add a note.'; box.appendChild(d); }
  for (const [k, d] of docs) {
    if (notesAll) { const h = document.createElement('h5'); h.textContent = d.title || nameOf(k); h.title = nameOf(k); box.appendChild(h); }
    for (const n of Object.keys(d.pages).sort((a, b) => a - b)) box.appendChild(noteRow(k, d, +n));
  }
  const offer = (text, label, go) => { const d = document.createElement('div'), b = document.createElement('button'); d.className = 'none'; d.textContent = text; b.className = 'wide'; b.textContent = label; b.onclick = go; d.append(b); box.append(d); };
  const e = !notesAll && earlierNotes(); if (e) offer('Another version of this PDF has ' + (e.n === 1 ? 'a note' : e.n + ' notes') + '.', 'Bring ' + (e.n === 1 ? 'it' : 'them') + ' across', bringNotes);
  if (notesAll && far) offer((far === 1 ? 'One more note is' : far + ' more notes are') + ' in PDFs that are not on this computer.', 'Show ' + (far === 1 ? 'it' : 'them'), () => { notesFar = true; listNotes(); });
  box.scrollTop = top;
  const [say, btn] = whereNotes(), dir = hereFolder();
  $('notesWhere').textContent = say; $('notesDir').textContent = btn; $('notesDir').hidden = !btn;
  if (btn && !ndir && dir) { const t = document.createElement('div'); t.style.marginTop = '6px'; t.textContent = 'Best folder to choose: ' + dir; $('notesWhere').append(t); }
  $('notesSave').hidden = !docs.length; $('notesSave').textContent = notesAll ? 'Save all notes as a text file' : 'Save these notes as a text file'; markNotes();
}
const nameOf = k => k.slice('fbanim:'.length, k.lastIndexOf(':'));
function noteRow(k, d, n) {
  const q = d.pages[n], mine = k === storeKey, el = (t, c) => { const e = document.createElement(t); e.className = c; return e; };
  const r = el('div', 'nrow'), go = el('button', 'go'), th = el('span', 'th'), co = el('span', 'co'), hd = el('span', 'hd'), pg = document.createElement('b'), tx = el('span', 'tx');
  r.dataset.n = n; r.dataset.k = k;
  if (q.im) { const im = new Image(); im.alt = ''; im.src = q.im; th.appendChild(im); }
  pg.textContent = 'Page ' + n; hd.append(pg, mine ? ' ' + headingFor(n) : ''); tx.textContent = q.t || 'No note'; tx.classList.toggle('no', !q.t);
  co.append(hd, tx); go.append(th, co); r.append(go);
  go.onclick = () => mine ? goToPdfPage(n) : openNoteDoc(k, d, n); if (!mine) go.title = 'Open this PDF at page ' + n;
  if (mine) {
    const ed = el('button', 'ed'); ed.textContent = '✎'; ed.title = 'Edit this note'; ed.setAttribute('aria-label', 'Edit the note on page ' + n);
    ed.onclick = () => { const there = pagesShown().includes(n); goToPdfPage(n); setTimeout(() => openNote(n), there ? 0 : 1050); }; r.append(ed);
  }
  return r;
}
// A note in another PDF: open that PDF the way the opening screen would, then go to the page.
async function openNoteDoc(k, d, n) {
  let rec = null;
  try { rec = await idbDo('readonly', s => s.get(RECENT + k)) || await idbDo('readonly', s => s.get(FAV + k)); } catch (e) {}
  openRecent(rec || { key: k, name: nameOf(k), title: d.title, pages: 0, path: '', handle: null }, n);
}
for (const [id, v] of [['ntThis', false], ['ntAll', true]]) $(id).onclick = () => { notesAll = v; $('notesList').scrollTop = 0; listNotes(); };
let noteFor = null, noteT = 0;   // {k, n} being written, {pick: [pages]} while choosing, {n, gone} just removed
function openNote(n) {
  if (shared || docPriv || !flip) return;
  flushNote(); const pages = docNotes();
  if (!pages[n]) return;
  noteFor = { k: storeKey, n, title: docTitle, was: pages[n].t.trim() }; $('noteText').value = pages[n].t; paintNote(); $('noteText').focus();
}
function addMark(n) { if (!docNotes()[n]) { setNote(storeKey, n, '', docTitle); syncNotes(!noteAsked); } openNote(n); }
function markClick() {
  if (shared || docPriv || !flip) return;
  if (!$('note').hidden) { closeNote(true); return; }
  const vis = pagesShown(), pages = docNotes(), has = vis.find(n => pages[n]);
  if (has) openNote(has); else if (vis.length === 1) addMark(vis[0]);
  else if (vis.length) { noteFor = { pick: vis }; paintNote(); $('notePick').querySelector('button').focus(); }
}
function paintNote() {
  const f = noteFor, pick = !!f.pick, pages = docNotes(), other = !pick && !f.gone && pagesShown().find(n => n !== f.n);
  $('noteHd').textContent = pick ? 'Which page?' : f.gone != null ? 'Bookmark removed' : 'Page ' + f.n + ' bookmarked';
  $('notePick').hidden = !pick; $('notePick').innerHTML = '';
  if (pick) for (const n of f.pick) { const b = document.createElement('button'); b.textContent = 'Page ' + n; b.onclick = () => addMark(n); $('notePick').appendChild(b); }
  $('noteText').hidden = $('noteSay').hidden = pick || f.gone != null; $('noteDel').hidden = pick || f.gone != null; $('noteUndo').hidden = f.gone == null; $('noteDone').textContent = pick ? 'Cancel' : 'Done'; $('noteDone').classList.toggle('primary', !pick);
  $('noteOther').hidden = !other; if (other) { $('noteOther').textContent = pages[other] ? 'Open the note on page ' + other : 'Bookmark page ' + other + ' too'; $('noteOther').onclick = () => pages[other] ? openNote(other) : addMark(other); }
  $('note').hidden = false; sayNote(); placeNote();
}
function sayNote() {
  if (!noteFor || noteFor.pick || noteFor.gone != null) return;
  const wait = Object.keys(nb.p).length;
  $('noteSay').textContent = nproblem === 'full' ? 'Not saved. The browser has run out of room.' : !ndir && nb.i ? 'Saved in this browser for now. Press N to reconnect your LuxFolio file.' : !ndir ? 'Saves as you type, in this browser.' : nproblem ? 'Saved in this browser for now. Press N to save it to your LuxFolio file.' : wait ? 'Saves as you type.' : 'Saved in your LuxFolio file.';
}
function placeNote() {   // beside the page it belongs to, and always fully on screen
  const el = $('note'), P = book.find(q => q.n === (noteFor.n || noteFor.pick[noteFor.pick.length - 1])); if (!P) return;
  const r = P.el.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight, left = lefty(book.indexOf(P));
  let x = left ? r.left + 26 : r.right - w - 26; const y = r.top + (noteFor.pick ? 30 : Math.min(78, r.height * .16));
  if (noteFor.pick) x = r.left - w / 2;
  el.style.left = Math.max(10, Math.min(innerWidth - w - 10, x)) + 'px'; el.style.top = Math.max(10, Math.min(innerHeight - h - 10, y)) + 'px';
}
function flushNote() {
  clearTimeout(noteT); const f = noteFor; if (!f || !f.k || f.gone != null) return;
  const q = (allNotes()[f.k] || { pages: {} }).pages[f.n], t = $('noteText').value.trim(); if (t !== f.was && (!q || q.t !== t)) { f.was = t; setNote(f.k, f.n, t, f.title); return true; }   // untouched here: leave what may have been written elsewhere
}
function closeNote(clicked) {
  if ($('note').hidden) return;
  const changed = flushNote(); noteFor = null; $('note').hidden = true; if (document.activeElement && $('note').contains(document.activeElement)) document.activeElement.blur();
  if (changed || (clicked && Object.keys(nb.p).length)) syncNotes(!!clicked && !noteAsked); armAuto();
}
$('markBtn').onclick = markClick;
$('noteText').oninput = () => { clearTimeout(noteT); noteT = setTimeout(() => { if (flushNote()) syncNotes(false); }, 700); };
$('noteDone').onclick = () => closeNote(true);
$('noteDel').onclick = () => { const f = noteFor, t = $('noteText').value.trim(); clearTimeout(noteT); noteFor = { ...f, gone: t }; setNote(f.k, f.n, null); syncNotes(!noteAsked); paintNote(); $('noteUndo').focus(); };
$('noteUndo').onclick = () => { const f = noteFor; setNote(f.k, f.n, f.gone, f.title); syncNotes(false); noteFor = null; openNote(f.n); };
$('notesDir').onclick = linkNotes;
$('notesSave').onclick = () => { const all = allNotes(), d = all[storeKey]; if (notesAll || d) download(new Blob(['\ufeff' + notesText(notesAll ? all : { d }).replace(/\r?\n/g, '\r\n')], { type: 'text/plain' }), (notesAll ? 'All LuxFolio' : safeName(docTitle)) + ' notes.txt'); };
window.addEventListener('pagehide', flushNote);
document.addEventListener('visibilitychange', () => { if (document.hidden && listsWait && !shared) syncNotes(false); });
// ---------- private reading ----------
function setPriv(on) {
  priv = !!on; $('privOn').checked = priv; $('privRow').classList.toggle('on', priv);
  $('privSay').textContent = priv ? 'On. The PDFs you open will not be remembered.' : 'Read without leaving a trace here.';
}
$('privOn').onchange = e => { setPriv(e.target.checked); if (pdf && priv !== docPriv) toast(priv ? 'Private from the next PDF you open' : 'Back to normal from the next PDF you open'); };
setPriv(false);

// ---------- page-turn sound: made here from shaped noise, so there is no sound file ----------
let soundOn = pref('sound', '1') !== '0', audio = null, rustles = [], lastTurn = 0;
function setSound(on, keep) {
  soundOn = !!on; $('soundBtn').textContent = soundOn ? '🔊' : '🔇'; $('soundBtn').title = soundOn ? 'Page-turn sound is on' : 'Page-turn sound is off';
  $('soundBtn').setAttribute('aria-pressed', soundOn);
  if (keep !== false) setPref('sound', soundOn ? '1' : '0');
}
function makeRustle(rate) {
  const d = 0.5 + Math.random() * 0.12, N = Math.floor(rate * d), out = new Float32Array(N);
  let lo = 0, lo2 = 0, hi = 0, prev = 0, g = 0, gt = 0, next = 0, peak = 0;
  for (let i = 0; i < N; i++) {
    const t = i / N, w = Math.random() * 2 - 1;
    const bright = 0.07 + 0.2 * Math.sin(Math.PI * Math.pow(t, 0.75));          // the swish opens up, then closes
    lo += bright * (w - lo); lo2 += bright * (lo - lo2); hi = 0.93 * (hi + lo2 - prev); prev = lo2;            // band of noise: no rumble, no hiss
    if (i >= next) { gt = 0.35 + Math.pow(Math.random(), 2.2) * 1.3; next = i + rate * (0.003 + Math.random() * 0.016); }   // crinkles
    g += 0.02 * (gt - g);
    const env = Math.pow(Math.sin(Math.PI * Math.pow(t, 0.62)), 1.6) + (t > 0.78 ? 0.5 * Math.exp(-(t - 0.78) * 45) : 0);     // sweep, then the page lands
    out[i] = hi * g * env; peak = Math.max(peak, Math.abs(out[i]));
  }
  for (let i = 0; i < N; i++) out[i] *= 0.9 / peak * Math.min(1, i / 200, (N - i) / 400);
  return out;
}
function playTurn() {
  const now = performance.now(); if (!soundOn || now - lastTurn < 450) return; lastTurn = now;
  try {
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
    if (!rustles.length) for (let i = 0; i < 4; i++) { const d = makeRustle(audio.sampleRate), b = audio.createBuffer(1, d.length, audio.sampleRate); b.copyToChannel(d, 0); rustles.push(b); }
    const src = audio.createBufferSource(), vol = audio.createGain();
    src.buffer = rustles[Math.floor(Math.random() * rustles.length)]; src.playbackRate.value = 0.92 + Math.random() * 0.16; vol.gain.value = 0.32;
    src.connect(vol); vol.connect(audio.destination); src.start();
  } catch (e) {}
}

// ---------- auto-play ----------
let auto = false, autoT = 0, autoEvery = Math.max(2, Math.min(120, +pref('autoEvery', 6) || 6)), autoLoop = pref('autoLoop', '1') !== '0';
function setAuto(on) {
  auto = !!on && !!flip; $('autoBtn').firstChild.data = auto ? '⏸' : '▶';
  $('autoBtn').classList.toggle('on', auto); $('autoBtn').setAttribute('aria-pressed', auto); armAuto();
}
function armAuto(ms) { clearTimeout(autoT); if (auto) autoT = setTimeout(autoTurn, ms || autoEvery * 1000); }
function autoTurn() {
  if (!auto || !flip) return;
  // wait politely while the reader is doing something else
  if (document.hidden || zooming || editMode || !$('menu').hidden || $('clearDlg').open || !$('note').hidden || document.body.classList.contains('library') || /user_fold|flipping/.test(flip.getState())) { armAuto(1000); return; }
  const vis = visibleIdx();
  if (vis[vis.length - 1] >= book.length - 1) {
    if (!autoLoop) { setAuto(false); return; }
    flip.turnToPage(0); settle();
  } else { flip.flipNext(); armAuto(autoEvery * 1000 + 3000); }   // turning the page sets the timer again
}

// ---------- thumbnails ----------
let thumbPdf = null, thumbKey = '', thumbCanvas = new Map(), thumbQueue = [], thumbBusy = false, thumbWatch = null;
// The sidebar shows one thing at a time: 'thumbs', 'toc' or '' (closed).
let side = '';
function showSide(what, keep) {
  side = what;
  for (const [m, btn] of [['thumbs', 'thumbsBtn'], ['toc', 'tocBtn'], ['find', 'findBtn'], ['notes', 'notesBtn']]) {
    document.body.classList.toggle(m, side === m);
    $(btn).classList.toggle('on', side === m); $(btn).setAttribute('aria-pressed', side === m);
  }
  if (side) $('sideTitle').textContent = { toc: 'Table of contents', thumbs: 'Thumbnails', find: 'Search', notes: 'Bookmarks and notes' }[side];
  if (keep !== false && !shared) { try { localStorage.setItem('fbanim:side', side === 'find' ? '' : side); } catch (e) {} }
  markThumbs(); markToc(); book.forEach(drawHits); if (side === 'notes') listNotes();
  if (side === 'find') { $('findBox').focus(); $('findBox').select(); }
}

// ---------- table of contents: read from the bookmarks inside the PDF ----------
async function destPage(doc, dest) {
  if (typeof dest === 'string') dest = await doc.getDestination(dest);
  if (!Array.isArray(dest)) return 0;
  const ref = dest[0];
  const i = (ref && typeof ref === 'object') ? await doc.getPageIndex(ref) : (Number.isInteger(ref) ? ref : -1);
  return i >= 0 && doc.place ? doc.place(i, dest) : i + 1;
}
async function buildToc() {
  const doc = pdf, rows = [];
  $('tocList').innerHTML = ''; $('tocBtn').hidden = false;
  const walk = async (items, depth) => {
    for (const it of items || []) {
      let n = 0; try { n = await destPage(doc, it.dest); } catch (e) {}
      const title = (it.title || '').replace(/\s+/g, ' ').trim();
      if (title && (n > 0 || (it.items && it.items.length) || it.url)) rows.push({ title, n, url: it.url, depth });
      await walk(it.items, depth + 1);
    }
  };
  try { await walk(await doc.getOutline(), 0); } catch (e) { if (doc === pdf) console.error(e); }
  if (doc !== pdf) return;
  const box = $('tocList'); box.innerHTML = ''; box.scrollTop = 0;
  if (!rows.length) {
    if (shared) { $('tocBtn').hidden = true; return; }   // nothing to offer a reader
    const d = document.createElement('div'); d.className = 'none';
    d.textContent = 'This PDF has no bookmarks, so there is no table of contents to show. Add bookmarks to the PDF and open it again.';
    box.appendChild(d); return;
  }
  for (const t of rows) {
    const b = document.createElement('button'), tt = document.createElement('span'), tp = document.createElement('span');
    tt.className = 'tt'; tt.textContent = t.title; tp.className = 'tp'; tp.textContent = t.n || '';
    b.style.paddingLeft = 10 + Math.min(t.depth, 4) * 16 + 'px'; if (t.depth) b.style.fontSize = '13px';
    b.append(tt, tp); box.appendChild(b);
    if (t.n) { b.dataset.n = t.n; b.onclick = () => goToPdfPage(t.n); }
    else if (t.url) b.onclick = () => followLink({ url: t.url });
    else b.disabled = true;
  }
  markToc();
}
function scrollToRow(box, cur) {
  if (!cur || !box.clientHeight) return;
  const a = cur.getBoundingClientRect(), b = box.getBoundingClientRect();
  if (a.top < b.top + 8) box.scrollTop -= b.top + 8 - a.top;
  else if (a.bottom > b.bottom - 8) box.scrollTop += a.bottom - b.bottom + 8;
}
// Mark the section being read: the latest one starting on or before the pages shown.
function markToc() {
  const last = Math.max(0, ...visibleIdx().map(i => (book[i] && book[i].n) || 0)), box = $('tocList');
  let best = 0, cur = null;
  const btns = [...box.querySelectorAll('button[data-n]')];
  for (const b of btns) { const n = +b.dataset.n; if (n <= last && n > best) best = n; }
  for (const b of btns) { const on = best > 0 && +b.dataset.n === best; b.classList.toggle('cur', on); if (on && !cur) cur = b; }
  scrollToRow(box, cur);
}
function buildThumbs() {
  const k = (one ? '1:' : '') + book.map(P => P.n).join();
  if (thumbPdf === pdf && thumbKey === k) return;
  if (thumbPdf !== pdf) thumbCanvas = new Map();
  thumbPdf = pdf; thumbKey = k; thumbQueue = [];
  if (thumbWatch) thumbWatch.disconnect();
  const box = $('thumbList'); box.innerHTML = ''; box.scrollTop = 0;
  // Pages are drawn only as they come near the visible part of the list, so long PDFs open quickly.
  thumbWatch = new IntersectionObserver(es => {
    es.forEach(e => { const n = +e.target.dataset.n; 
      if (e.isIntersecting) { if (!thumbCanvas.has(n) && !thumbQueue.includes(n)) thumbQueue.push(n); }
      else thumbQueue = thumbQueue.filter(q => q !== n); });
    drawThumbs();
  }, { root: box, rootMargin: '300px 0px' });
  let row = null;
  book.forEach((P, i) => {
    if (one || i === 0 || i % 2 === 1) { row = document.createElement('div'); row.className = 'tspread'; row.dataset.first = i; box.appendChild(row); }
    const b = document.createElement('button'), pg = document.createElement('span'), num = document.createElement('span');
    b.title = P.n ? 'Go to page ' + P.n : 'Blank page'; b.setAttribute('aria-label', b.title);
    const alone = one || i === 0 || (i % 2 === 1 && i === book.length - 1);
    pg.className = 'tpage' + (alone ? '' : i % 2 === 1 ? ' l' : ' r'); pg.style.aspectRatio = pageAspect;
    num.className = 'tnum'; num.textContent = P.n || '';
    b.append(pg, num); row.appendChild(b);
    b.onclick = () => { if (flip) { flip.turnToPage(i); settle(); } };
    if (P.n) { pg.dataset.n = P.n; if (thumbCanvas.has(P.n)) pg.appendChild(thumbCanvas.get(P.n)); else thumbWatch.observe(pg); }
  });
}
async function drawThumbs() {
  if (thumbBusy) return; thumbBusy = true;
  while (thumbQueue.length) {
    const n = thumbQueue.shift(), doc = thumbPdf;
    try {
      const page = await doc.getPage(n), w = 120 * Math.min(window.devicePixelRatio || 1, 2);
      const vp = page.getViewport({ scale: w / page.getViewport({ scale: 1 }).width });
      const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      if (doc !== thumbPdf) continue;
      thumbCanvas.set(n, c);
      const pg = $('thumbList').querySelector('.tpage[data-n="' + n + '"]');
      if (pg) { pg.appendChild(c); thumbWatch.unobserve(pg); }
    } catch (e) { if (doc === pdf) console.error(e); else thumbQueue = []; }
  }
  thumbBusy = false;
}
// Outline the pages being read, and keep them in view in the list.
function markThumbs() {
  const i = visibleIdx()[0], box = $('thumbList'); let cur = null;
  for (const row of box.children) { const on = +row.dataset.first === i; row.classList.toggle('cur', on); if (on) cur = row; }
  scrollToRow(box, cur);
}

function visibleIdx() {
  if (!flip) return [];
  const i = flip.getCurrentPageIndex(), L = book.length;
  if (one) return i < L ? [i] : [];
  if (i === 0) return [0];
  const a = i % 2 === 1 ? i : i - 1, r = [a];
  if (a + 1 < L) r.push(a + 1);
  return r;
}
function settle() {
  if (!flip) return;
  updateUI();
  const vis = visibleIdx();
  book.forEach((P, i) => { if (!vis.includes(i)) resetPage(P); });
  vis.forEach(i => playPage(book[i], editMode));
  if (zooming) zoomMove(true);
  sharpenSoon(); armAuto();
  renderAround();
}
function updateUI() {
  const vis = visibleIdx(), P = book[vis[0]] || {}, Q = book[vis[1]] || {};
  $('pageInput').value = P.n || Q.n || pdf.numPages;
  $('pageCount').textContent = 'of ' + pdf.numPages;
  markThumbs(); markToc(); markNotes(); savePage(+$('pageInput').value);
}
let aroundRun = 0;   // only the latest call carries on: flipping quickly does not leave old pages drawing
function renderAround() {
  const vis = visibleIdx(), run = ++aroundRun; if (!vis.length) return;
  const order = [...vis];
  for (let d = 1; d <= 4; d++) { order.push(vis[vis.length - 1] + d, vis[0] - d); }
  (async () => { for (const i of order) { if (run !== aroundRun) return; if (book[i]) await renderPage(i); } if (run === aroundRun) letGo(vis); })();
}
// Pages well away from the ones being read give back their memory, and are drawn again if you return to them.
function letGo(vis) {
  book.forEach((P, i) => {
    if (!P.rendered || P.rendering || i >= vis[0] - 10 && i <= vis[vis.length - 1] + 10) return;
    stopVideos(P); clearTimeout(P.settleT); P.el.querySelectorAll('.plink, .phbtn').forEach(x => x.remove()); for (const c of P.inner.querySelectorAll('canvas')) c.width = c.height = 0;
    P.inner.innerHTML = '<div class="loading">…</div>'; P.full = P.nolift = P.sharp = null; P.sharpRes = 0; P.images = []; P.sprites = []; P.played = P.rendered = false;
    const doc = pdf.raw || pdf, o = pdf.map ? pdf.map[P.n - 1].o : P.n; doc.getPage(o).then(p => p.cleanup()).catch(() => {});
  });
}

// Where an image lands on the canvas (bounding box of drawImage's destination after the current transform).
function destRect(ctx, a, W, H) {
  const img = a[0]; let dx, dy, dw, dh;
  if (a.length >= 9) { dx = a[5]; dy = a[6]; dw = a[7]; dh = a[8]; }
  else if (a.length >= 5) { dx = a[1]; dy = a[2]; dw = a[3]; dh = a[4]; }
  else { dx = a[1]; dy = a[2]; dw = img.width; dh = img.height; }
  const m = ctx.getTransform();
  const pts = [[dx, dy], [dx + dw, dy], [dx, dy + dh], [dx + dw, dy + dh]].map(([x, y]) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f]);
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x0 = Math.max(0, Math.min(...xs)), x1 = Math.min(W, Math.max(...xs));
  const y0 = Math.max(0, Math.min(...ys)), y1 = Math.min(H, Math.max(...ys));
  if (!(x1 - x0 > 2 && y1 - y0 > 2)) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, l: -Math.min(...xs) / W, r: Math.max(...xs) / W - 1 };
}


// ---------- page curve: bend content into the spine like an open magazine ----------
// The page surface tilts more steeply the closer it gets to the fold. Looking down on it,
// content near the fold is squeezed sideways (1/cos of the tilt) and shrinks a little towards
// the vertical middle, because that part of the paper sits lower and further away.
const curveCache = new Map();
function curveTable(W, H, side, hard) {
  const id = [W, H, side, hard].join(':');
  if (curveCache.has(id)) return curveCache.get(id);
  const flat = side === 'f'; if (flat) side = 'r';
  // Strength of the bend: Z = how far from the spine it reaches, tMax = sideways squeeze, sMax = how much edges dip.
  // Shading-only fold with a faint sideways squeeze: no edges are bent (sMax = 0).
  const Z = Math.round(W * 0.12), tMax = flat ? 0 : hard ? 0.3 : 0.55, sMax = 0;
  // Outside the curve zone nothing moves. Inside it, the paper's true width is longer than what
  // we see, so the last sliver of the page tucks into the fold (as on a real magazine).
  const vd = new Float64Array(W + 1), sd = new Float64Array(W + 1);   // by distance d from the fold
  for (let d = 0; d <= W; d++) { vd[d] = d; sd[d] = 1; }
  for (let d = Z - 1; d >= 0; d--) {
    const f = 1 - (d + 0.5) / Z;
    vd[d] = vd[d + 1] - 1 / Math.cos(tMax * f * f);
    sd[d] = 1 - sMax * (1 - d / Z) ** 2;
  }
  const v = new Float64Array(W + 1), s = new Float64Array(W + 1);   // by output column u
  for (let u = 0; u <= W; u++) { const d = side === 'r' ? u : W - u; v[u] = side === 'r' ? vd[d] : W - vd[d]; s[u] = sd[d]; }
  const inv = x => { let lo = 0, hi = W;   // v rises with u on both sides
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (v[m] < x) lo = m; else hi = m; } return lo; };
  const T = { v, s, inv, W, H, flat, z0: side === 'r' ? 0 : W - Z, z1: side === 'r' ? Z : W };
  if (curveCache.size > 40) curveCache.clear();
  curveCache.set(id, T);
  return T;
}
// Bend a region of a page (src canvas holds the region, placed at sx,sy on a W×H page).
function bendRegion(src, sx, sy, T, underlay) {
  const w = src.width, h = src.height, cy = T.H / 2;
  if (T.flat || sx >= T.z1 || sx + w <= T.z0) return { canvas: src, x: sx, y: sy, w, h };   // nothing here bends
  let u0 = Math.min(T.inv(sx), T.inv(sx + w)), u1 = Math.max(T.inv(sx), T.inv(sx + w)) + 1;
  u0 = Math.max(0, u0 - 1); u1 = Math.min(T.W, u1 + 1);
  if (sx <= 1) u0 = 0;                    // reaches the page edge: carry it right into the fold
  if (sx + w >= T.W - 1) u1 = T.W;
  let sMin = 1; for (let u = u0; u < u1; u++) sMin = Math.min(sMin, T.s[u]);
  const y0 = Math.floor(Math.min(sy, cy + (sy - cy) * sMin)), y1 = Math.ceil(Math.max(sy + h, cy + (sy + h - cy) * sMin));
  const out = document.createElement('canvas'); out.width = u1 - u0; out.height = y1 - y0;
  const o = out.getContext('2d');
  if (underlay) o.drawImage(src, sx - u0, sy - y0);
  for (let u = u0; u < u1; u++) {
    if (underlay && (u < T.z0 || u >= T.z1)) continue;   // flat part of the page: already exact
    // source column for output column u; past the paper edge (tucked into the fold) use the edge itself
    // (stay a few pixels inside the page: its outermost column is a faint light edge line)
    const c = Math.min(T.W - 3.5, Math.max(3, T.v[u] + 0.5)) - sx;
    if (c < 0 || c >= w) continue;
    const sc = T.s[u], top = cy + (sy - cy) * sc;
    const cx = Math.floor(c);
    o.setTransform(1.02, 0, 0.00001, h * sc / h, u - u0, top - y0);   // tiny skew forces smooth (anti-aliased) edges
    o.drawImage(src, cx, 0, 1, h, 0, 0, 1, h);
    o.setTransform(1, 0, 0, 1, 0, 0);
    if (underlay && sc < 1) {
      // The pinch leaves a sliver at the top and bottom of the page. Fill it with paper from a few
      // pixels inside the edge, so the page's faint outer edge line never shows as a curve.
      const ins = Math.min(4, h - 1), gapT = top - y0 + ins * sc, gapB = (y1 - y0) - (top - y0 + (h - ins) * sc);
      // (the outermost row is left alone so the page's own edge line runs on unbroken)
      o.drawImage(src, cx, ins, 1, 1, u - u0, 1, 1.02, gapT - 0.5);
      o.drawImage(src, cx, h - 1 - ins, 1, 1, u - u0, (y1 - y0) - gapB - 0.5, 1.02, gapB - 0.5);
    }
  }
  return { canvas: out, x: u0, y: y0, w: out.width, h: out.height };
}

async function renderPage(bi, preview) {
  const P = book[bi];
  if (!pdf || !P || P.n == null || P.rendered || P.rendering) return;
  P.rendering = true;
  const gen = renderGen;
  try {
    const page = await pdf.getPage(P.n);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const vp = page.getViewport({ scale: pageW * dpr / page.getViewport({ scale: 1 }).width });
    const W = Math.round(vp.width), H = Math.round(vp.height);

    // Pass 0: the whole page exactly as Affinity made it. Records every picture found, ignoring
    // soft see-through images (drop shadows, glows, feathering), which Affinity exports as images.
    const c0 = document.createElement('canvas'); c0.width = W; c0.height = H;
    const x0 = c0.getContext('2d'), d0 = x0.drawImage, images = [];
    let k = 0, big = false;
    x0.drawImage = function (...a) {
      const idx = k++, r = destRect(this, a, W, H), area = r ? r.w * r.h / (W * H) : 0; if (area > MAX_AREA && !big) big = !isSoftEffect(a[0]);
      if (r && area >= MIN_AREA && area <= MAX_AREA && !(page.half && (page.half === 'l' ? r.r : r.l) > .02) && !isSoftEffect(a[0])) images.push({ idx, x: r.x / W, y: r.y / H, w: r.w / W, h: r.h / H });
      return d0.apply(this, a);
    };
    await page.render({ canvasContext: x0, viewport: vp }).promise;

    // Pass 1: the page without the pictures that are lifted onto their own layer (only if there are any).
    const liftSet = new Set(images.filter(m => lifted(P.n, m.idx)).map(m => m.idx));
    let c1 = c0;
    if (liftSet.size) {
      c1 = document.createElement('canvas'); c1.width = W; c1.height = H;
      const x1 = c1.getContext('2d'), d1 = x1.drawImage;
      let k1 = 0;
      x1.drawImage = function (...a) { if (liftSet.has(k1++)) return; return d1.apply(this, a); };
      await page.render({ canvasContext: x1, viewport: vp }).promise; if (gen !== renderGen) return;
    }

    const T = curveTable(W, H, sideOf(bi), bi === 0 || bi === book.length - 1);
    const bentFull = bendRegion(c0, 0, 0, T, true).canvas;
    const bentBase = c1 === c0 ? bentFull : bendRegion(c1, 0, 0, T, true).canvas;
    bentFull.className = 'base'; bentBase.className = 'base';
    // Pass 2: only the moving pictures, on a transparent canvas, then cut each one out.
    const moving = images.filter(m => lifted(P.n, m.idx)), sprites = [];
    if (moving.length) {
      const order = [...moving].sort((a, b) => (a.y - b.y) || (a.x - b.x));
      // One pass per picture, so a cropped picture never picks up parts of its neighbours.
      const c2 = document.createElement('canvas'); c2.width = W; c2.height = H;
      for (const m of moving) {
        const x2 = c2.getContext('2d', { willReadFrequently: true });
        x2.setTransform(1, 0, 0, 1, 0, 0); x2.clearRect(0, 0, W, H);
        const d2 = CanvasRenderingContext2D.prototype.drawImage;
        let k2 = 0;
        x2.drawImage = function (...a) { if (k2++ === m.idx) return d2.apply(this, a); };
        for (const fn of ['fill', 'stroke', 'fillText', 'strokeText', 'fillRect', 'strokeRect']) x2[fn] = () => {};
        await page.render({ canvasContext: x2, viewport: vp }).promise; if (gen !== renderGen) return;
        let rx = Math.floor(m.x * W), ry = Math.floor(m.y * H), rw = Math.ceil(m.w * W), rh = Math.ceil(m.h * H);
        rw = Math.min(rw, W - rx); rh = Math.min(rh, H - ry); if (rw <= 0 || rh <= 0) continue;
        const data = x2.getImageData(rx, ry, rw, rh).data;
        let minX = rw, minY = rh, maxX = -1, maxY = -1;
        for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) if (data[(y * rw + x) * 4 + 3] > 8) {
          if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
        if (maxX < 0) continue;
        const sx = rx + minX, sy = ry + minY, sw = maxX - minX + 1, sh = maxY - minY + 1;
        const c = document.createElement('canvas'); c.width = sw; c.height = sh;
        c.getContext('2d').drawImage(c2, sx, sy, sw, sh, 0, 0, sw, sh);
        const bent = bendRegion(c, sx, sy, T, false);
        sprites.push({ m, canvas: bent.canvas, r: { x: bent.x / W, y: bent.y / H, w: bent.w / W, h: bent.h / H }, order: order.indexOf(m) });
      }
    }
    for (const s of sprites) {
      const k = key(P.n, s.m.idx), sl = slidesOf(P.n, s.m.idx);
      if (sl) s.surls = await slideImageURLs(k, sl.count);
      else if (videoOf(P.n, s.m.idx)) s.vurl = await videoURL(k);
    }
    // Links in the PDF (index entries, buttons, web links): read them so they can be clicked
    const links = [];
    try {
      for (const a of await page.getAnnotations({ intent: 'display' })) {
        if (a.subtype !== 'Link' || !a.rect) continue;
        const [x1, y1, x2, y2] = [...vp.convertToViewportPoint(a.rect[0], a.rect[1]), ...vp.convertToViewportPoint(a.rect[2], a.rect[3])];
        const lx = T.inv(Math.min(x1, x2)), rx2 = T.inv(Math.max(x1, x2));
        const web = safeUrl(a.url || a.unsafeUrl), target = web ? { url: web } : a.dest != null && !a.url && !a.unsafeUrl ? { dest: a.dest } : null;
        if (target) links.push({ x: lx / W, y: Math.min(y1, y2) / H, w: (rx2 - lx) / W, h: Math.abs(y2 - y1) / H, target });
      }
    } catch (e) {}
    if (gen !== renderGen) return;

    stopVideos(P);
    P.el.querySelectorAll('.plink, .phbtn').forEach(a => a.remove()); if (big) bigButton(P, bi);
    P.inner.innerHTML = ''; P.inner.appendChild(bentFull);
    if (bentBase !== bentFull) P.inner.appendChild(bentBase);
    P.sharp = null; P.sharpRes = 0;
    P.full = bentFull; P.nolift = bentBase !== bentFull ? bentBase : null;
    // edit boxes follow the bend too
    P.images = images.map(m => { const ua = T.inv(m.x * W), ub = T.inv((m.x + m.w) * W);
      return Object.assign({}, m, { x: Math.min(ua, ub) / W, w: Math.abs(ub - ua) / W }); });
    P.sprites = sprites.map(s => {
      const el = document.createElement('div'); el.className = 'sprite';
      Object.assign(el.style, { left: s.r.x * 100 + '%', top: s.r.y * 100 + '%', width: s.r.w * 100 + '%', height: s.r.h * 100 + '%' });
      P.inner.appendChild(el);
      const sp = { el, r: s.r, n: P.n, idx: s.m.idx, order: s.order, side: lefty(bi) ? 'left' : 'right' };
      const sl = slidesOf(P.n, s.m.idx);
      if (sl && s.surls && s.surls.length) { el.appendChild(buildReel(sp, s.canvas, s.surls, sl)); return sp; }
      el.appendChild(s.canvas);
      const vs = videoOf(P.n, s.m.idx);
      if (vs && s.vurl && vs.pano) {
        sp.pano = buildPano(s.vurl, vs);
        const b = document.createElement('button'); b.className = 'pbtn'; b.title = 'Fill the screen with this panorama'; b.setAttribute('aria-label', b.title); b.innerHTML = EXPAND;
        for (const ev of ['mousedown', 'touchstart', 'pointerdown']) b.addEventListener(ev, e => e.stopPropagation());
        b.addEventListener('click', e => { e.stopPropagation(); openPhoto(sp.n, q => q.n === sp.n && q.idx === sp.idx); });
        sp.pano.el.appendChild(b); el.appendChild(sp.pano.el);
      } else if (vs && s.vurl) {
        // the still picture stays underneath as the poster until the clip has a frame to show
        const v = document.createElement('video');
        v.src = s.vurl; v.muted = true; v.loop = vs.loop !== false; v.playsInline = true; v.preload = 'auto';
        v.addEventListener('loadeddata', () => v.classList.add('ready'));
        el.appendChild(v); sp.video = v; sp.sound = !!vs.sound;
        if (vs.sound) {
          const b = document.createElement('button'); b.className = 'vbtn'; b.title = 'Sound on/off'; b.textContent = '🔇';
          ['mousedown', 'touchstart', 'pointerdown'].forEach(ev => b.addEventListener(ev, e => e.stopPropagation()));
          b.addEventListener('click', e => { e.stopPropagation(); v.muted = !v.muted; b.textContent = v.muted ? '🔇' : '🔊'; if (v.paused) v.play().catch(() => {}); });
          el.appendChild(b); sp.btn = b;
        }
      }
      return sp;
    });
    for (const L of links) {
      const a = document.createElement('div'); a.className = 'plink';
      Object.assign(a.style, { left: L.x * 100 + '%', top: L.y * 100 + '%', width: L.w * 100 + '%', height: L.h * 100 + '%' });
      a.title = L.target.url ? L.target.url : 'Go to linked page';
      ['mousedown', 'touchstart', 'pointerdown'].forEach(ev => a.addEventListener(ev, e => e.stopPropagation()));
      a.addEventListener('click', e => { e.stopPropagation(); followLink(L.target); });
      P.el.appendChild(a);
    }
    P.rendered = true;
    resetPage(P);
    drawBoxes(P);
    if (visibleIdx().includes(bi)) { playPage(P, editMode && !preview); sharpenSoon(); }
    drawHits(P, bi);
  } catch (e) { console.error(e); }
  finally { if (gen === renderGen) P.rendering = false; }
}

// ---------- a photo on its own, filling the screen ----------
// Photos are drawn afresh from the PDF at the size of the screen, without any text that lies over them.
var photoOn = pref('photo', '1') !== '0';
const PHMIN = .025, EXPAND = '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg>';
let show = null, shRun = 0, shIdle = 0, shFull = false, picsOf = new WeakMap(), lastTap = null, downAt = null, tapping = false;
function setPhotoOn(on, keep) { photoOn = !!on; document.body.classList.toggle('photos', photoOn); $('photoOn').checked = photoOn; if (!photoOn) $('stage').classList.remove('onphoto'); if (keep !== false && !shared) setPref('photo', photoOn ? '1' : '0'); }
// Where an image lands, before the page cuts it off, as parts of the page.
function wholeRect(ctx, a, W, H) {
  const im = a[0], q = a.length >= 9 ? a.slice(5, 9) : a.length >= 5 ? a.slice(1, 5) : [a[1], a[2], im.width, im.height], m = ctx.getTransform();
  const p = [[q[0], q[1]], [q[0] + q[2], q[1]], [q[0], q[1] + q[3]], [q[0] + q[2], q[1] + q[3]]].map(([x, y]) => [(m.a * x + m.c * y + m.e) / W, (m.b * x + m.d * y + m.f) / H]), xs = p.map(v => v[0]), ys = p.map(v => v[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
// The photos on page n, and the colours down its two edges, to tell whether a picture runs across the fold.
async function picsOn(n) {
  const doc = pdf; if (!picsOf.has(doc)) picsOf.set(doc, new Map()); const had = picsOf.get(doc); if (had.has(n)) return had.get(n);
  const page = await doc.getPage(n), v1 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: 480 / Math.max(v1.width, v1.height) }), c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  const W = c.width, H = c.height, x = c.getContext('2d', { willReadFrequently: true }), d0 = x.drawImage, pics = []; let k = 0;
  x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
  x.drawImage = function (...a) {
    const idx = k++, w = wholeRect(this, a, W, H), q = { x: Math.max(0, w[0]), y: Math.max(0, w[1]) }; q.w = Math.min(1, w[2]) - q.x; q.h = Math.min(1, w[3]) - q.y;
    if (q.w > .01 && q.h > .01 && q.w * q.h >= PHMIN && !isSoftEffect(a[0]) && !pics.some(p => p.at.every((v, i) => Math.abs(v - w[i]) < .004))) pics.push({ n, idx, at: w, ...q });
    return d0.apply(this, a);
  };
  await page.render({ canvasContext: x, viewport: vp }).promise;
  const col = X => { const d = x.getImageData(X, 0, 1, H).data, o = []; for (let i = 0; i < 64; i++) { const j = Math.min(H - 1, Math.floor((i + .5) * H / 64)) * 4; o.push(d[j], d[j + 1], d[j + 2]); } return o; };
  pics.sort((a, b) => Math.abs(a.y - b.y) > .03 ? a.y - b.y : a.x - b.x); const out = { pics, l: col(1), r: col(W - 2) }; had.set(n, out); return out;
}
// Everything to look at on the two pages open at i, in reading order.
async function spreadPics(i) {
  const a = one || i === 0 ? i : i % 2 ? i : i - 1, sides = (one || a === 0 ? [a] : [a, a + 1]).map(b => book[b] && book[b].n).map(n => n || 0), got = [];
  for (const n of sides) got.push(n ? await picsOn(n) : { pics: [], l: [], r: [] });
  const L = got[0].pics.slice(), Q = got[1] ? got[1].pics.slice() : [];
  if (a && got[1] && !one) {   // one picture across both pages
    const p = L.find(q => q.x + q.w > .99 && q.h > .3), o = Q.find(q => q.x < .01 && q.h > .3);
    if (p && o && Math.abs(p.y - o.y) < .015 && Math.abs(p.h - o.h) < .02) {
      let s = 0, m = 0; for (let j = 0; j < 64; j++) { const y = (j + .5) / 64; if (y < p.y || y > p.y + p.h) continue; m += 3; for (let z = 0; z < 3; z++) s += Math.abs(got[0].r[j * 3 + z] - got[1].l[j * 3 + z]); }
      if (m && s / m < 13) { L[L.indexOf(p)] = { ...p, mate: o }; Q.splice(Q.indexOf(o), 1); }
    }
  }
  const out = [];
  for (const p of [...L, ...Q]) {
    const k = key(p.n, p.idx), sl = settings.enabled !== false && slidesOf(p.n, p.idx), vid = settings.enabled !== false && videoOf(p.n, p.idx);
    if (vid && !p.mate) { const u = await videoURL(k); if (u && vid.pano) { out.push({ ...p, pano: u, cfg: vid }); continue; } if (u) { out.push({ ...p, video: u, sound: !!vid.sound, loop: vid.loop !== false }); continue; } }
    out.push({ ...p, s: 0 }); if (sl && !p.mate) (await slideImageURLs(k, sl.count)).forEach((u, j) => out.push({ ...p, s: j + 1, url: u }));
  }
  return out.map(q => ({ ...q, i: a }));
}
async function drawPart(p, region, scale) {   // part of a page with only this picture on it
  const page = await pdf.getPage(p.n), vp = page.getViewport({ scale }), W = vp.width, H = vp.height, c = document.createElement('canvas'), ox = region.x * W, oy = region.y * H;
  c.width = Math.max(1, Math.round(region.w * W)); c.height = Math.max(1, Math.round(region.h * H));
  const x = c.getContext('2d'), d = x.drawImage; let hit = false;
  x.drawImage = function (...a) { const w = wholeRect(this, a, W, H), o = [ox / W, oy / H, ox / W, oy / H]; if (p.at.every((v, i) => Math.abs(v - o[i] - w[i]) < .006) && !isSoftEffect(a[0])) { hit = true; return d.apply(this, a); } };
  const quiet = ['fill', 'stroke', 'fillText', 'strokeText', 'fillRect', 'strokeRect']; for (const fn of quiet) x[fn] = () => {};
  await page.render({ canvasContext: x, viewport: vp, transform: [1, 0, 0, 1, -ox, -oy], background: 'rgba(0,0,0,0)' }).promise;
  for (const fn of [...quiet, 'drawImage']) delete x[fn];
  if (!hit) await page.render({ canvasContext: x, viewport: vp, transform: [1, 0, 0, 1, -ox, -oy] }).promise;
  return c;
}
// What shows of a picture may be less than the picture: find the part that does.
async function trueRect(p) {
  if (p.shown) return p.shown; const page = await pdf.getPage(p.n), v = page.getViewport({ scale: 1 }), s = 420 / Math.max(p.w * v.width, p.h * v.height), c = await drawPart(p, p, s), w = c.width, h = c.height, d = c.getContext('2d').getImageData(0, 0, w, h).data;
  let a = w, b = h, e = -1, f = -1; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 128) { if (x < a) a = x; if (x > e) e = x; if (y < b) b = y; if (y > f) f = y; }
  if (e < 0) return p.shown = { x: p.x, y: p.y, w: p.w, h: p.h }; const snap = (lo, hi, n) => [lo <= 1 ? 0 : lo / n, hi >= n - 2 ? 1 : (hi + 1) / n], [x0, x1] = snap(a, e, w), [y0, y1] = snap(b, f, h);
  return p.shown = { x: p.x + x0 * p.w, y: p.y + y0 * p.h, w: (x1 - x0) * p.w, h: (y1 - y0) * p.h };
}
async function drawPhoto(p) {
  const r = await trueRect(p), q = p.mate ? await trueRect(p.mate) : null, page = await pdf.getPage(p.n), v = page.getViewport({ scale: 1 }), dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = r.w * v.width, h = r.h * v.height, w2 = q ? q.w * (await pdf.getPage(p.mate.n)).getViewport({ scale: 1 }).width : 0;
  let s = Math.min(screen.width * dpr / (w + w2), screen.height * dpr / h); s = Math.min(s, Math.sqrt(24e6 / ((w + w2) * h)));
  const a = await drawPart(p, r, s); if (!q) return a;
  const b = await drawPart(p.mate, q, s), c = document.createElement('canvas'); c.width = a.width + b.width; c.height = a.height; const x = c.getContext('2d'); x.drawImage(b, a.width, 0, b.width, a.height); x.drawImage(a, 0, 0); return c;
}
async function showPhoto(it) {
  const run = ++shRun, box = $('photoBox'); let el, pano = null; show.it = it; if (show.pano) { show.pano.stop(); show.pano = null; }
  try {
    if (it.pano) { pano = buildPano(it.pano, it.cfg, true); el = pano.el; }
    else if (it.video) { el = document.createElement('video'); el.src = it.video; el.controls = true; el.loop = it.loop; el.muted = !it.sound; el.playsInline = true; el.autoplay = true; }
    else if (it.url) { el = new Image(); el.alt = ''; el.draggable = false; el.src = it.url; await el.decode().catch(() => {}); }
    else { el = await drawPhoto(it); el.setAttribute('role', 'img'); el.setAttribute('aria-label', 'Photo from page ' + it.n); }
  } catch (e) { console.error(e); }
  if (run !== shRun || !show) return; if (!el) { closePhoto(); toast('That photo could not be shown'); return; }
  box.replaceChildren(el); if (pano) { show.pano = pano; pano.start(); } $('photoSay').textContent = it.video ? '' : it.mate ? 'Pages ' + it.n + ' and ' + it.mate.n : 'Page ' + it.n; wakePhoto();
}
const samePic = (a, b) => a.n === b.n && a.idx === b.idx && (a.s || 0) === (b.s || 0);
async function openPhoto(n, test) {
  if (show || !pdf || editMode) return; const bi = book.findIndex(P => P.n === n), run = ++shRun; if (bi < 0) return;
  show = { list: [], at: 0 }; let list; try { list = await spreadPics(bi); } catch (e) { console.error(e); list = []; }
  if (run !== shRun || !show) return; const at = list.findIndex(test); if (at < 0) { show = null; return; }
  show = { list, at, from: bi }; setAuto(false); book.forEach(stopVideos); $('photo').hidden = false; $('photoBox').replaceChildren(); $('photoSay').textContent = ''; document.body.classList.add('showing'); $('photo').tabIndex = -1; $('photo').focus({ preventScroll: true });
  if (!isFull()) { const el = document.documentElement, r = el.requestFullscreen || el.webkitRequestFullscreen; if (r) { shFull = true; try { Promise.resolve(r.call(el)).catch(() => { shFull = false; }); } catch (e) { shFull = false; } } }
  await showPhoto(list[at]); sayEnds();
}
// The next photo, going on to the pages after when these two have no more.
async function findPhoto(dir) {
  const here = show, doc = pdf; let at = show.at + dir; if (show.list[at]) return { list: show.list, at };
  const step = i => one ? dir : dir > 0 ? (i ? 2 : 1) : (i === 1 ? -1 : -2);
  for (let i = show.list[0].i + step(show.list[0].i); i >= 0 && i < book.length; i += step(i)) {
    if (show !== here || pdf !== doc) return null; /* closed, or another PDF opened */ const list = await spreadPics(i); if (list.length) return { list, at: dir > 0 ? 0 : list.length - 1 }; }
  return null;
}
async function stepPhoto(dir) {
  if (!show || show.busy || !show.list.length) return; const here = show; here.busy = true;
  try { const to = await findPhoto(dir); if (show !== here) return; if (to) { show.list = to.list; show.at = to.at; await showPhoto(to.list[to.at]); } } catch (e) { console.error(e); }
  here.busy = false; if (show === here) sayEnds();
}
async function sayEnds() { const here = show; if (!here || !here.list.length) return; const at = here.at, list = here.list; try { const [a, b] = [await findPhoto(-1), await findPhoto(1)]; if (show === here && here.at === at && here.list === list) { $('photoPrev').disabled = !a; $('photoNext').disabled = !b; } } catch (e) {} }
function closePhoto() {
  if (!show) return; const it = show.it, from = show.from; if (show.pano) show.pano.stop(); show = null; shRun++; $('photo').hidden = true; $('photoBox').replaceChildren(); document.body.classList.remove('showing'); clearTimeout(shIdle);
  if (shFull && isFull()) leaveFull(); shFull = false;
  if (it && flip) { if (!visibleIdx().includes(book.findIndex(P => P.n === it.n))) { flip.turnToPage(it.i); settle(); } else if (from != null) settle(); }
}
function wakePhoto() { $('photo').classList.remove('idle'); clearTimeout(shIdle); shIdle = setTimeout(() => $('photo').classList.add('idle'), 2200); }
// Which photo is under the pointer? The outer edge of a page is left for turning it.
function photoAt(x, y) {
  if (!photoOn || editMode || !flip) return null;
  for (const i of visibleIdx()) {
    const P = book[i]; if (!P || P.n == null || !P.rendered) continue; const r = P.inner.getBoundingClientRect(); if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
    const u = (x - r.left) / r.width, v = (y - r.top) / r.height; if (one ? u < .06 || u > .94 : i % 2 ? u < .06 : u > .94) return null;
    const m = P.images.filter(q => q.w * q.h >= PHMIN && u >= q.x && u <= q.x + q.w && v >= q.y && v <= q.y + q.h).pop(); return m ? { n: P.n, idx: m.idx } : null;
  }
  return null;
}
function bigButton(P, bi) {
  const b = document.createElement('button'); b.className = 'phbtn'; b.title = 'Fill the screen with this photo'; b.setAttribute('aria-label', b.title); b.innerHTML = EXPAND; b.style[lefty(bi) ? 'left' : 'right'] = '14px';
  for (const ev of ['mousedown', 'touchstart', 'pointerdown']) b.addEventListener(ev, e => e.stopPropagation());
  b.addEventListener('click', e => { e.stopPropagation(); openPhoto(P.n, q => q.n === P.n && q.w * q.h > MAX_AREA || q.mate && q.mate.n === P.n && q.mate.w * q.mate.h > MAX_AREA); }); P.el.appendChild(b);
}

// ---------- links ----------
function goToPdfPage(n) {
  if (!flip) return;
  n = Math.max(1, Math.min(pdf.numPages, +n || 1));
  const bi = book.findIndex(P => P.n === n); if (bi < 0) return;
  if (visibleIdx().includes(bi)) return;
  const cur = flip.getCurrentPageIndex();
  if (Math.abs(bi - cur) <= 2) flip.flip(bi);        // the next spread: turn the page
  else { flip.turnToPage(bi); settle(); }            // further away: jump straight there
}
async function followLink(tg) {
  if (tg.url) { const u = safeUrl(tg.url); if (u) window.open(u, '_blank', 'noopener,noreferrer'); else toast('LuxFolio only opens links to web pages and email'); return; }
  try {
    const n = await destPage(pdf, tg.dest); if (n > 0) goToPdfPage(n);
  } catch (e) { console.error(e); }
}

// ---------- animation ----------
function startState(s) {
  if (!animates(s.n, s.idx)) return { t: 'none', o: 1 };
  let eff = effectFor(s.n, s.idx), r = s.r;
  if (eff === 'auto') { const cx = r.x + r.w / 2; eff = Math.abs(cx - 0.5) < 0.04 ? s.side : (cx < 0.5 ? 'left' : 'right'); }
  switch (eff) {
    case 'left':   return { t: `translateX(${-((r.x + r.w) / r.w * 100 + 4)}%)`, o: 1 };
    case 'right':  return { t: `translateX(${(1 - r.x) / r.w * 100 + 4}%)`, o: 1 };
    case 'top':    return { t: `translateY(${-((r.y + r.h) / r.h * 100 + 4)}%)`, o: 1 };
    case 'bottom': return { t: `translateY(${(1 - r.y) / r.h * 100 + 4}%)`, o: 1 };
    case 'zoom':   return { t: 'scale(.55)', o: 0 };
    default:       return { t: 'none', o: 0 };   // fade
  }
}
// Once the pictures have landed, show the page exactly as exported (true stacking: text and effects
// over pictures) and hide the moving copies. Videos and slideshows stay on their own layer.
function showFull(P, on) {
  if (!P || !P.nolift) return;
  P.full.style.visibility = on ? 'visible' : 'hidden';
  if (P.sharp) P.sharp.style.visibility = P.full.style.visibility;
  P.nolift.style.visibility = on ? 'hidden' : 'visible';
  for (const s of P.sprites) if (!s.video && !s.reel && !s.pano) s.el.style.visibility = on ? 'hidden' : 'visible';
}
const effCache = new WeakMap();
function isSoftEffect(img) {
  if (!img || typeof img !== 'object') return false;
  // canvases are scratch surfaces the PDF engine reuses for different images, so only cache bitmaps
  const cacheable = typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap;
  if (cacheable && effCache.has(img)) return effCache.get(img);
  let soft = false;
  try {
    const s = 48, c = document.createElement('canvas'); c.width = c.height = s;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, s, s);
    const d = x.getImageData(0, 0, s, s).data; let vis = 0, solid = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 8) { vis++; if (d[i] >= 245) solid++; }
    soft = vis > 0 && solid / vis < 0.5;   // mostly semi-transparent: a shadow or glow, not a picture
  } catch (e) {}
  if (cacheable) effCache.set(img, soft);
  return soft;
}
function resetPage(P) {
  if (!P) return;
  P.played = false;
  clearTimeout(P.settleT); showFull(P, false);
  stopVideos(P);
  P.sprites.forEach(s => { if (s.video) { try { s.video.currentTime = 0; } catch (e) {} } });
  for (const s of P.sprites) { const st = startState(s); s.el.style.transition = 'none'; s.el.style.transform = st.t; s.el.style.opacity = st.o; }
}
function playPage(P, instant) {
  if (!P || P.played || !P.rendered) return;
  P.played = true;
  const d = settings.duration;
  let end = 0;
  for (const s of P.sprites) {
    void s.el.offsetWidth;
    const delay = s.order * settings.stagger + (+(settings.pics[key(s.n, s.idx)] || {}).delay || 0);
    s.el.style.transition = instant ? 'none'
      : `transform ${d}s cubic-bezier(.16,.84,.3,1) ${delay}s, opacity ${d * 0.8}s ease ${delay}s`;
    s.el.style.transform = 'none'; s.el.style.opacity = 1;
    if (!s.video && !s.reel && !s.pano) end = Math.max(end, delay + d);
    if (s.pano) { clearTimeout(s.vt); s.vt = setTimeout(() => s.pano.start(), instant ? 0 : (delay + d) * 1000); }
    if (s.reel) { const R = s.reel; clearTimeout(s.vt); s.vt = setTimeout(() => reelStart(R), instant ? 0 : (delay + settings.duration) * 1000); }
    if (s.video) {
      const v = s.video;
      clearTimeout(s.vt);
      s.vt = setTimeout(() => {
        v.muted = !s.sound;
        v.play().then(() => { if (s.btn) s.btn.textContent = v.muted ? '🔇' : '🔊'; })
          .catch(() => { v.muted = true; if (s.btn) s.btn.textContent = '🔇'; v.play().catch(() => {}); });   // browsers block sound until the reader clicks
      }, instant ? 0 : delay * 1000);
    }
  }
  clearTimeout(P.settleT);
  if (instant) showFull(P, true); else P.settleT = setTimeout(() => showFull(P, true), end * 1000 + 80);
}
function replayVisible() {
  const vis = visibleIdx().map(i => book[i]);
  vis.forEach(resetPage);
  requestAnimationFrame(() => requestAnimationFrame(() => vis.forEach(P => playPage(P, false))));
}
function rerender(filter, preview) {   // pages not drawn yet are drawn when they are reached
  book.forEach((P, i) => { if (P.n != null && (P.rendered || P.rendering) && (!filter || filter(P))) { P.rendered = false; P.rendering = false; renderPage(i, preview); } });
}

// ---------- edit mode ----------
function drawBoxes(P) {
  P.inner.querySelectorAll('.ibox').forEach(b => b.remove());
  if (!editMode || !P.rendered) return;
  P.images.forEach((m, j) => {
    const sp = P.sprites.find(s => s.idx === m.idx), r = sp ? sp.r : m;
    const b = document.createElement('div');
    b.className = 'ibox' + (animates(P.n, m.idx) ? '' : ' off') + (selected && selected.n === P.n && selected.idx === m.idx ? ' sel' : '');
    Object.assign(b.style, { left: r.x * 100 + '%', top: r.y * 100 + '%', width: r.w * 100 + '%', height: r.h * 100 + '%' });
    b.innerHTML = '<span>' + (slidesOf(P.n, m.idx) ? '🖼 ' : videoOf(P.n, m.idx) ? (videoOf(P.n, m.idx).pano ? '🧭 ' : '🎬 ') : '') + (j + 1) + '</span>';
    const stop = e => e.stopPropagation();
    ['mousedown', 'touchstart', 'pointerdown'].forEach(ev => b.addEventListener(ev, stop));
    b.addEventListener('click', e => { e.stopPropagation(); selected = { n: P.n, idx: m.idx, num: j + 1 }; syncPanel(); book.forEach(drawBoxes); });
    P.inner.appendChild(b);
  });
}
function fillSelect(sel, withDefault) {
  sel.innerHTML = (withDefault ? '<option value="">Use default</option>' : '') +
    Object.entries(EFFECTS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
}
function syncPanel() {
  if (!selected) $('slideCol').hidden = true;
  $('defEffect').value = settings.effect;
  $('speed').value = settings.duration; $('speedVal').textContent = settings.duration.toFixed(1) + ' s';
  $('stagger').value = settings.stagger; $('staggerVal').textContent = settings.stagger.toFixed(2) + ' s';
  $('selNone').hidden = !!selected; $('selBox').hidden = !selected;
  if (selected) {
    const p = settings.pics[key(selected.n, selected.idx)] || {};
    $('selName').textContent = 'Page ' + selected.n + ', picture ' + selected.num;
    $('selEffect').value = p.effect || ''; $('selDelay').value = p.delay || 0;
    const sl = p.slides;
    $('slideCol').hidden = false;
    $('selSlides').textContent = sl ? (sl.count + 1) + ' (your picture + ' + sl.count + ')' : 'None';
    $('slDelBtn').hidden = !sl; $('slOpts').hidden = !sl;
    $('slAddBtn').textContent = sl ? '🖼 Change images…' : '🖼 Replace with slideshow…';
    if (sl) {
      $('slEvery').value = sl.every || 3; $('slTrans').value = sl.transition || 'slide';
      const names = ['Your picture', ...(sl.names || [])];
      const sig = selKey() + '|' + names.join('|'), box = $('slideLinks');
      if (box.dataset.sig === sig) {   // same images: just refresh values, never replace a box being typed in
        box.querySelectorAll('input').forEach(inp => { if (inp !== document.activeElement) inp.value = (sl.links || [])[+inp.dataset.j] || ''; });
      } else {
      box.dataset.sig = sig;
      $('slideLinks').innerHTML = names.map((nm, j) => `<div class="row"><span>${j + 1}. ${nm.replace(/[<>&"]/g, '')}</span><input type="number" min="1" max="${pdf.numPages}" data-j="${j}" value="${Math.max(0, Math.round(+(sl.links || [])[j] || 0)) || ''}" style="width:64px" placeholder="—"></div>`).join('');
      $('slideLinks').querySelectorAll('input').forEach(inp => inp.onchange = () => updateVideo(q => {
        const links = (q.slides.links || []).slice(); const v = parseInt(inp.value, 10);
        links[+inp.dataset.j] = v >= 1 && v <= pdf.numPages ? v : null; q.slides = Object.assign({}, q.slides, { links });
      }));
      }
    }
    const v = p.video && !p.video.pano ? p.video : null, w = p.video && p.video.pano ? p.video : null;
    $('selVid').textContent = v ? v.name : 'None — the still picture is shown';
    $('vidDelBtn').hidden = !v; $('vidOpts').hidden = !v;
    $('vidAddBtn').textContent = v ? '🎬 Change video…' : '🎬 Replace with video…';
    $('selPan').textContent = w ? w.name : 'None'; $('panDelBtn').hidden = !w; $('panOpts').hidden = !w; $('panAddBtn').textContent = w ? '🧭 Change panorama…' : '🧭 Replace with 360° panorama…';
    if (w) { $('panYaw').value = +w.yaw || 0; $('panYawVal').textContent = (+w.yaw || 0) + '°'; $('panSpin').checked = w.spin !== false; }
    if (v) { $('vidSound').checked = !!v.sound; $('vidLoop').checked = v.loop !== false; }
  }
  sayEdit();
}
function setPic(field, value) {
  if (!selected) return;
  const k = key(selected.n, selected.idx), p = Object.assign({}, settings.pics[k]);
  if (value === '' || value === 0) delete p[field]; else p[field] = value;
  if (Object.keys(p).length) settings.pics[k] = p; else delete settings.pics[k];
  save();
  const n = selected.n;
  if (field === 'effect') rerender(P => P.n === n, true); else replayVisible();
}
// What things were like when the editor was opened, so that everything done since can be taken back.
let before = null;
const sameAs = s => JSON.stringify({ ...s, at: 0 });
function editChanged() { return !!before && (sameAs(settings) !== before.settings || before.media.size > 0 || JSON.stringify(animBase || null) !== before.base); }
function sayEdit() {
  if (!editMode) return; $('editCancel').hidden = !editChanged(); $('editWhat').textContent = docTitle;
  const same = animBase && animBase.effect && ['effect', 'duration', 'stagger'].every(f => animBase[f] === settings[f]);
  $('baseBtn').textContent = same ? 'Used for every PDF ✓' : 'Use these for every PDF'; $('baseBtn').disabled = !!same; $('baseOff').hidden = !(animBase && animBase.effect);
  $('carry').hidden = !earlier();
}
function toggleEdit(force) {
  if (shared || !pdf || (docPriv && force !== true)) return;
  const on = force === true ? false : !editMode; if (on === editMode) return;
  if (on) before = { raw: localStorage.getItem(storeKey + splitKey(split)), settings: sameAs(settings), base: JSON.stringify(animBase || null), media: new Map(), key: storeKey + splitKey(split) };
  leaveEdit(on); syncPanel();
  const keep = flip ? flip.getCurrentPageIndex() : 0;
  requestAnimationFrame(() => buildBook(keep));
}
function leaveEdit(on) {
  const changed = !on && editChanged(); editMode = !!on; $('panel').hidden = !on; document.body.classList.toggle('editing', editMode);
  if (!on) { selected = null; before = null; if (changed) syncNotes(!noteAsked); }
}
async function cancelEdit() {
  const b = before; if (!editMode || !b) return;
  for (const [k, blob] of b.media) await idbDo('readwrite', s => blob ? s.put(blob, k) : s.delete(k)).catch(console.error);
  freshNotes(); for (const k of b.media.keys()) delete nb.mn[k]; keepNotes();
  try { if (b.raw == null) localStorage.removeItem(b.key); else localStorage.setItem(b.key, JSON.stringify({ ...JSON.parse(b.raw), at: Date.now() })); } catch (e) { console.error(e); }
  keepBase(JSON.parse(b.base) ? { ...JSON.parse(b.base), at: Date.now() } : animBase ? { at: Date.now() } : null);
  settings = load(); $('animOn').checked = settings.enabled; forgetVideoURLs(); before = { ...b, settings: sameAs(settings), media: new Map(), base: JSON.stringify(animBase || null) };
  keepNotes(); listsChanged(); toggleEdit(); syncNotes(!noteAsked); toast('Your changes have been taken back');
}
function keepBase(b) { animBase = b || undefined; if (b) setPref('animDef', JSON.stringify(b)); else if (!shared) localStorage.removeItem('fbanim:animDef'); }
// Videos and slideshow pictures: every change goes through here, so that it can be taken back and copied to the LuxFolio folder.
async function setMedia(k, blob) {
  if (before && !before.media.has(k)) before.media.set(k, await idbDo('readonly', s => s.get(k)).catch(() => null) || null);
  freshNotes(); if (blob) nb.mn[k] = 1; else delete nb.mn[k]; keepNotes();
  await idbDo('readwrite', s => blob ? s.put(blob, k) : s.delete(k));
}
// The same PDF saved again has a new size, so it starts afresh. Offer what was set up for the last one.
function earlier() {
  if (!storeKey || shared || docPriv || Object.keys(settings.pics).length) return null;
  const m = /^(fbanim:[^]+):\d+$/.exec(storeKey), tail = splitKey(split); if (!m) return null; let best = null;
  for (const [k, s] of Object.entries(localAnim())) if (k !== storeKey + tail && k.startsWith(m[1] + ':') && /^\d+(:s\d)?$/.test(k.slice(m[1].length + 1)) && (k.match(/:s\d$/) || [''])[0] === tail && Object.keys(s.pics).length && (!best || s.at > best.s.at)) best = { k, s };
  return best;
}
$('carryBtn').onclick = async () => {
  const e = earlier(); if (!e) return; const to = storeKey + splitKey(split);
  for (const [f, p] of Object.entries(e.s.pics)) for (const t of p.video ? [''] : Array.from({ length: (p.slides || {}).count || 0 }, (_, i) => '#s' + i)) { const b = await mediaBlob(e.k, f + t, p); if (b) await setMedia(to + '|' + f + t, b); }
  settings = Object.assign(defaults(), JSON.parse(JSON.stringify(e.s))); save(); $('animOn').checked = settings.enabled; forgetVideoURLs(); syncPanel(); rerender(null, true); book.forEach(drawBoxes); toast('Brought across. Check each page, in case pictures have moved.');
};
$('editDone').onclick = () => toggleEdit(true);
$('editCancel').onclick = () => cancelEdit().catch(console.error);
$('baseBtn').onclick = () => { keepBase({ at: Date.now(), effect: settings.effect, duration: settings.duration, stagger: settings.stagger }); save(); sayEdit(); toast('Every PDF you haven’t edited will now use these'); };
$('baseOff').onclick = () => { save(); keepBase({ at: Date.now() }); listsChanged(); sayEdit(); toast('PDFs you haven’t edited are back to the usual animations'); };

// ---------- files ----------
function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const safeName = s => (s || 'flipbook').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim() || 'flipbook';
function toB64(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); const b = btoa(s); if (b.length !== Math.ceil(bytes.length / 3) * 4) throw new Error('too big to convert'); return b; }
function fromB64(b) { const s = atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }

function blobToDataURL(b) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(b); }); }
// A browser cannot hold a much longer piece of text than this makes, and beyond it quietly gives an empty one.
const SHAREMAX = 350 * 1048576;
async function saveShareable() {
  if (!pdf) return;
  const videos = {}; let vbytes = 0, lost = 0; const tooBig = () => { if (pdfBytes.length + vbytes <= SHAREMAX) return false; toast('Too big for a shareable copy: the PDF and anything added to it can be up to 350 MB'); return true; };
  if (tooBig()) return;
  for (const [k, p] of Object.entries(settings.pics)) {
    if (!p.video) continue;
    try { let b = await mediaBytes(k, k, vidURLs.get(k)); if (b && p.video.pano) b = await plainJpeg(b); if (!b) { lost++; continue; } vbytes += b.size; if (tooBig()) return; videos[k] = await blobToDataURL(b); } catch (e) { console.error(e); lost++; }
  }
  const slides = {};
  for (const [k, p] of Object.entries(settings.pics)) {
    if (!p.slides) continue;
    try { const urls = await slideImageURLs(k, p.slides.count); slides[k] = [];
      for (let i = 0; i < p.slides.count; i++) { let b = await mediaBytes(k, k + '#s' + i, urls[i]); if (b) b = await plainJpeg(b); if (!b) { lost++; continue; } vbytes += b.size; if (tooBig()) return; slides[k].push(await blobToDataURL(b)); } } catch (e) { console.error(e); lost++; }
  }
  if (Object.keys(videos).length || Object.keys(slides).length) toast('Adding videos, panoramas and slideshow images, ' + (vbytes / 1048576).toFixed(1) + ' MB…');
  // Only what a reader needs: no file names, no history, no searches, no reading position.
  const clean = JSON.parse(JSON.stringify(settings));
  delete clean.at; for (const p of Object.values(clean.pics)) { if (p.video) { p.video.name = p.video.pano ? 'Panorama' : 'Video'; delete p.video.v; } if (p.slides) { delete p.slides.names; delete p.slides.v; } }
  if (lost && !confirm(lost + (lost === 1 ? ' video or slideshow picture' : ' videos or slideshow pictures') + ' could not be found or read, so the copy would be without ' + (lost === 1 ? 'it' : 'them') + '. Choosing your LuxFolio folder under Folders in Settings may bring ' + (lost === 1 ? 'it' : 'them') + ' back. Make the copy anyway?')) return;
  const data = { theme, name: safeName(docTitle) + '.pdf', backCover: $('backCover').checked, finish, binding, cloth, backing, pages: pageMode, photo: photoOn, sound: soundOn, auto: { every: autoEvery, loop: autoLoop }, settings: clean, split, videos, slides, pdf: toB64(pdfBytes) };
  const tag = '<script id="embedded" type="application/json">' + JSON.stringify(data).replace(/</g, '\\u003c') + '<\/script>\n';
  const close = '</' + 'body>', pos = SOURCE.lastIndexOf(close);
  const out = new Blob([SOURCE.slice(0, pos) + tag + SOURCE.slice(pos)], { type: 'text/html' });
  download(out, safeName(docTitle) + ' flipbook.html');
  toast('Shareable copy saved to your downloads (' + (out.size / 1048576).toFixed(1) + ' MB)');
}

// ---------- light and dark ----------
let theme = document.documentElement.classList.contains('light') ? 'light' : 'dark';
function setTheme(t, keep) {
  theme = t === 'light' ? 'light' : 'dark'; document.documentElement.classList.toggle('light', theme === 'light');
  const say = theme === 'light' ? 'Switch to the dark theme' : 'Switch to the light theme'; for (const id of ['themeBtn', 'themeBtn2']) { $(id).title = say + ' (L)'; $(id).setAttribute('aria-label', say); }
  if (keep !== false) setPref('theme', theme);
}
setTheme(theme, false);
$('themeBtn').onclick = $('themeBtn2').onclick = e => { setTheme(theme === 'light' ? 'dark' : 'light'); e.currentTarget.blur(); if (cover) parent.postMessage({ lux: 'theme', t: theme }, '*'); else tellGuide({ lux: 'theme', t: theme }); };

// ---------- the Guide button ----------
// Shows the guide, or a PDF of your choice, over whatever is open, at once. H does the same, and is the only way back.
// The guide is a second copy of this viewer in a frame, loaded in advance: it has its own pages, search and toolbar,
// knows nothing about what is underneath, and records nothing.
const GKEY = 'guide|pdf'; let covered = false, realTitle = document.title, guideTitle = 'LuxFolio guide', guideLayer = null, guideFrame = null, guideReady = false, guideURL = '', ownGuide = null;
function setTitle(t) { realTitle = t; if (!covered) document.title = t; }
function tellGuide(m, move) { if (guideReady && guideFrame) guideFrame.contentWindow.postMessage(m, '*', move || []); }
async function sendGuide() {
  const own = ownGuide, bytes = own ? await own.blob.arrayBuffer() : fromB64($('guidepdf').textContent.trim()).buffer;
  if (own === ownGuide) tellGuide({ lux: 'open', name: own ? own.name : 'LuxFolio guide.pdf', page: own ? 1 : 2, bytes }, [bytes]);
}
function loadGuide() {
  if (!guideLayer) { guideLayer = document.createElement('div'); guideLayer.id = 'coverLayer'; guideLayer.className = 'off'; guideLayer.inert = true; document.body.appendChild(guideLayer); }
  if (guideFrame) return;
  const tag = '<script id="embedded" type="application/json">' + JSON.stringify({ cover: true, theme, finish, sound: soundOn }) + '<\/script>\n', close = '</' + 'body>', pos = SOURCE.lastIndexOf(close);
  guideURL = URL.createObjectURL(new Blob([SOURCE.slice(0, pos) + tag + SOURCE.slice(pos)], { type: 'text/html' }));
  guideFrame = document.createElement('iframe'); guideFrame.title = 'Guide'; guideFrame.allow = 'fullscreen'; guideFrame.src = guideURL; guideLayer.appendChild(guideFrame);
}
window.addEventListener('message', e => {
  const m = e.data; if (cover || !guideFrame || e.source !== guideFrame.contentWindow || !m || !m.lux) return;
  if (m.lux === 'ready') { guideReady = true; URL.revokeObjectURL(guideURL); sendGuide().catch(console.error); if (covered) guideFrame.focus(); }
  else if (m.lux === 'title') { guideTitle = String(m.t); if (covered) document.title = guideTitle; }
  else if (m.lux === 'theme') setTheme(m.t);
  else if (m.lux === 'back') uncover();
});
const underneath = () => [...document.body.children].filter(c => c !== guideLayer && c.tagName !== 'SCRIPT');
function coverUp() {
  if (covered || shared) return;
  loadGuide(); covered = true; guideLayer.className = ''; guideLayer.inert = false; document.title = guideTitle;   // first, so nothing is left on show
  if ($('clearDlg').open) $('clearDlg').close(); if ($('whereDlg').open) $('whereDlg').close();
  showMenu(false); closeNote(); setAuto(false); book.forEach(stopVideos);
  if (document.activeElement) document.activeElement.blur();
  for (const c of underneath()) c.inert = true;
  if (guideReady) guideFrame.focus();
}
function uncover() {
  if (!covered) return;
  covered = false; for (const c of underneath()) c.inert = false;
  guideLayer.className = 'off'; guideLayer.inert = true; document.title = realTitle; window.focus();
  tellGuide({ lux: 'reset' });
  for (const i of visibleIdx()) { const P = book[i]; if (P && P.played && (P.sprites || []).some(s => s.video || s.reel || s.pano)) { resetPage(P); playPage(P, true); } }
}
window.addEventListener('keydown', e => {
  const t = e.target, typing = t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && /^(text|search)$/.test(t.type)));
  if (/^h$/i.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey && !(typing && !covered)) {
    if (shared && !cover) return;
    e.preventDefault(); e.stopImmediatePropagation(); if (e.repeat) return;
    if (cover) parent.postMessage({ lux: 'back' }, '*'); else if (covered) uncover(); else coverUp();
  } else if (covered) e.stopImmediatePropagation();
}, true);
$('guideBtn').onclick = () => { $('guideBtn').blur(); if (!cover) coverUp(); };
// What the copy in the frame does.
function beGuide(d) {
  cover = shared = true; document.body.classList.add('shared', 'cover'); showSide('', false); setFinish(d.finish, false); setSound(d.sound !== false, false);
  let g = null;
  const show = async () => {
    const snd = soundOn; soundOn = false; await openBytes(g.bytes, g.name, null); if (g.page > 1 && flip) { flip.turnToPage(g.page - 1); settle(); }
    parent.postMessage({ lux: 'title', t: docTitle + (/luxfolio/i.test(docTitle) ? '' : ' – LuxFolio Viewer') }, '*'); setTimeout(() => { soundOn = snd; }, 600);
  };
  window.addEventListener('message', e => {
    const m = e.data; if (e.source !== parent || !m) return;
    if (m.lux === 'open') { g = { name: String(m.name), page: m.page, bytes: new Uint8Array(m.bytes) }; show(); }
    else if (m.lux === 'theme') setTheme(m.t, false);
    else if (m.lux === 'reset' && g) {
      showLibrary(false); showMenu(false); showSide('', false); showZoom(false); setAuto(false);
      if (pdfBytes !== g.bytes) show(); else if (flip) { flip.turnToPage(g.page - 1); settle(); }
    }
  });
  parent.postMessage({ lux: 'ready' }, '*');
}
function sayGuide() { $('guideSay').textContent = ownGuide ? 'The Guide button opens “' + ownGuide.name + '”. LuxFolio keeps its own copy of it in this browser.' : 'The Guide button opens the LuxFolio guide.'; $('guideOwn').hidden = !ownGuide; }
async function startGuide() {
  sayGuide();
  try { const g = await idbDo('readonly', s => s.get(GKEY)); if (g && g.blob && g.name) ownGuide = g; } catch (e) {}
  sayGuide(); setTimeout(() => window.requestIdleCallback ? requestIdleCallback(loadGuide, { timeout: 8000 }) : loadGuide(), 5000);   // ready before it is needed, but not in the way of opening a magazine
}
$('guidePick').onclick = () => $('guideInput').click();
$('guideInput').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  if (f.size > 150 * 1048576) { toast('That PDF is too big for the Guide button. Please choose one under 150 MB.'); return; }
  try {
    const b = await f.arrayBuffer(); if (!String.fromCharCode(...new Uint8Array(b, 0, Math.min(1024, b.byteLength))).includes('%PDF')) { toast('That is not a PDF'); return; }
    const g = { name: f.name, blob: new Blob([b], { type: 'application/pdf' }) }; await idbDo('readwrite', s => s.put(g, GKEY)); ownGuide = g;
  } catch (x) { console.error(x); toast('That PDF could not be kept'); return; }
  sayGuide(); sendGuide().catch(console.error); toast('The Guide button now opens “' + f.name + '”');
};
$('guideOwn').onclick = async () => { ownGuide = null; try { await idbDo('readwrite', s => s.delete(GKEY)); } catch (e) {} sayGuide(); sendGuide().catch(console.error); toast('The Guide button opens the LuxFolio guide'); };

// ---------- wiring ----------
fillSelect($('selEffect'), true); fillSelect($('defEffect'), false);
$('fileInput').onchange = e => { openFile(e.target.files[0]); e.target.value = ''; };
$('prevArrow').onclick = () => flip && flip.flipPrev();
$('nextArrow').onclick = () => flip && flip.flipNext();
$('backCover').onchange = () => { if (pdf) buildBook(0); };
for (const b of $('splitGrp').children) b.onclick = () => chooseLayout(+b.dataset.split);
$('pagesBtn').onclick = () => { setPages({ a: '1', 1: '2', 2: 'a' }[pageMode]); toast(pageMode === 'a' ? 'Two pages when the screen is wide, one when it is upright' : pageMode === '1' ? 'One page at a time' : 'Two pages side by side'); };
$('homeBtn').onclick = () => { $('homeBtn').blur(); if (shared) return; if (pdf && !document.body.classList.contains('library')) showLibrary(true); };
$('closeBtn').onclick = closeDoc;
$('animOn').onchange = e => { settings.enabled = e.target.checked; save(); rerender(); book.forEach(drawBoxes); };
$('editBtn').onclick = () => toggleEdit();
$('shareBtn').onclick = () => saveShareable().catch(e => { console.error(e); toast('The shareable copy could not be made'); });
$('thumbsBtn').onclick = () => showSide(side === 'thumbs' ? '' : 'thumbs');
$('tocBtn').onclick = () => showSide(side === 'toc' ? '' : 'toc');
$('findBtn').onclick = () => showSide(side === 'find' ? '' : 'find');
$('notesBtn').onclick = () => { if (!shared && !docPriv) showSide(side === 'notes' ? '' : 'notes'); };
$('thumbsClose').onclick = () => showSide('');
try { const m = localStorage.getItem('fbanim:side'); if (m === 'thumbs' || m === 'toc' || m === 'notes') showSide(m, false); } catch (e) {}
$('btnPrev').onclick = () => flip && flip.flipPrev();
$('btnNext').onclick = () => flip && flip.flipNext();
$('btnFront').onclick = () => { if (flip) { flip.turnToPage(0); settle(); } };
$('btnBack').onclick = () => { if (flip) { flip.turnToPage(book.length - 1); settle(); } };
const switchBinding = b => { if (shared && !cover) return; setBinding(b); if (flip) buildBook(flip.getCurrentPageIndex()); };
document.querySelectorAll('[data-bind]').forEach(b => b.onclick = () => switchBinding(b.dataset.bind));
$('pickBook').onclick = () => pickDefault('book');
for (const [c, name] of CLOTHS) { const b = document.createElement('button'); b.dataset.c = c; b.title = name; b.setAttribute('aria-label', name); if (isHex(c)) b.style.background = c; b.onclick = () => setCloth(c); $('clothPick').appendChild(b); }
{ const l = document.createElement('label'), i = document.createElement('input'); l.title = 'Choose your own colour'; i.type = 'color'; i.setAttribute('aria-label', 'Choose your own colour'); i.value = '#17384a'; i.oninput = () => setCloth(i.value); l.appendChild(i); $('clothPick').appendChild(l); }
document.querySelectorAll('[data-back]').forEach(b => b.onclick = () => setBacking(b.dataset.back));
$('pickMag').onclick = () => pickDefault('magazine');
document.querySelectorAll('[data-fin]').forEach(b => b.onclick = () => setFinish(b.dataset.fin));
window.addEventListener('pointerdown', e => { downAt = { x: e.clientX, y: e.clientY }; }, true); window.addEventListener('pointerup', e => { lastTap = { x: e.clientX, y: e.clientY }; }, true);
$('stage').addEventListener('click', e => {
  if (!downAt || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 6 || !e.target.closest('.page') || e.target.closest('button, .plink, .slide.link, a')) return;
  const m = photoAt(e.clientX, e.clientY); if (!m) return; const reel = e.target.closest('.reel'), s = reel && reel._R ? reel._R.i : 0;
  openPhoto(m.n, q => q.n === m.n && q.idx === m.idx && (q.s || 0) === s || q.mate && q.mate.n === m.n && q.mate.idx === m.idx);
});
$('photoPrev').onclick = e => { e.stopPropagation(); stepPhoto(-1); }; $('photoNext').onclick = e => { e.stopPropagation(); stepPhoto(1); }; $('photoX').onclick = e => { e.stopPropagation(); closePhoto(); };
{ let sx = null; const ph = $('photo'); ph.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' || e.buttons) wakePhoto(); });
  ph.addEventListener('pointerdown', e => { wakePhoto(); sx = e.target.closest('button, video, .pano') ? null : { x: e.clientX, y: e.clientY }; });
  ph.addEventListener('pointerup', e => { if (!sx) return; const dx = e.clientX - sx.x, dy = e.clientY - sx.y; sx = null; if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) stepPhoto(dx < 0 ? 1 : -1); else if (Math.hypot(dx, dy) < 8) setTimeout(closePhoto); });
  ph.addEventListener('wheel', e => { e.preventDefault(); if (show && show.pano) { show.pano.zoom(Math.exp(Math.max(-150, Math.min(150, e.deltaY * (e.deltaMode === 1 ? 33 : 1))) * .0012)); wakePhoto(); return; } const now = Date.now(); if (now - wheelT < 350 || Math.abs(e.deltaY) < 8) return; wheelT = now; stepPhoto(e.deltaY > 0 ? 1 : -1); }, { passive: false }); }
for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, () => { if (show && shFull && !isFull()) { shFull = false; closePhoto(); } });
$('stage').addEventListener('mousemove', e => {
  $('stage').classList.toggle('onphoto', !e.buttons && !!e.target.closest('.page') && !e.target.closest('button, .plink, .pano') && !!photoAt(e.clientX, e.clientY));
  const r = $('stage').getBoundingClientRect();
  document.body.style.setProperty('--gx', (80 - (e.clientX - r.left) / r.width * 60) + '%');
});
$('openBtn').onclick = () => showLibrary(!document.body.classList.contains('library'));
// Close the PDF and go back to the opening screen. Its place, look and notes are kept as usual.
function closeDoc() {
  if (!pdf || shared) return; $('closeBtn').blur();
  openGen++; toneRun++; sharpRun++; clearTimeout(sharpT); aroundRun++;
  if (show) closePhoto(); if (editMode) { leaveEdit(false); syncPanel(); } if (!$('menu').hidden) showMenu(false);
  closeNote(); setAuto(false); showZoom(false); resetFind(); book.forEach(stopVideos); forgetVideoURLs();
  book.forEach(P => clearTimeout(P.settleT)); try { if (flip) flip.destroy(); } catch (e) {} flip = null; book = []; boardsNow = null; renderGen++; $('bookWrap').innerHTML = '';
  const old = pdf; pdf = null; try { old.destroy(); } catch (e) {} try { if (old.raw) old.raw.destroy(); } catch (e) {}
  pdfBytes = null; docHandle = null; storeKey = ''; docTitle = ''; fileName = ''; split = 0; wide = false; selected = null; settings = defaults();
  thumbPdf = null; thumbKey = ''; thumbCanvas = new Map(); thumbQueue = []; if (thumbWatch) thumbWatch.disconnect(); $('thumbList').innerHTML = ''; $('tocList').innerHTML = ''; $('docMeta').textContent = '';
  docPriv = false; document.body.classList.remove('private', 'loaded', 'hardback', 'one'); $('privTag').hidden = true; $('title').textContent = 'LuxFolio Viewer'; $('title').title = ''; setTitle('LuxFolio Viewer'); if (listsWait) syncNotes(false);
  $('backdrop').replaceChildren(); tone = null; setBinding(defLook.b, false); setCloth(defLook.c, false); setBacking(defLook.g, false); setPages('a', false);
  showLibrary(false); showRecents(); saySplit(); paintPick();
}
$('libClose').onclick = () => showLibrary(false);
$('chooseBtn').onclick = () => chooseFile();
$('favBtn').onclick = toggleDocFav;
$('tabRecent').onclick = () => setTab('recent');
$('tabFav').onclick = () => setTab('fav');
$('tabLib').onclick = () => setTab('lib');
$('libFind').oninput = e => { libQ = e.target.value.trim(); $('shelf').scrollTop = 0; if (libQ) libDir = ''; if (listTab !== 'lib') { listTab = 'lib'; showRecents(); openLib(false); } else drawLib(); };   // searching from Recent or Favourites goes to the library
$('libFind').onkeydown = e => { e.stopPropagation(); if (e.key === 'Escape') { if (e.target.value) { e.preventDefault(); e.target.value = libQ = ''; drawLib(); } else e.target.blur(); } };
$('libSort').value = ['az', 'rate'].includes(pref('libSort', 'new')) ? pref('libSort', 'new') : 'new'; $('libSort').onchange = e => { setPref('libSort', e.target.value); drawLib(); };
$('libHideNo').onclick = () => hideAsk(''); $('libHideYes').onclick = () => hideFolder(hideDir).catch(console.error);
$('libHide').onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); hideAsk(''); } };
document.addEventListener('pointerdown', e => { if (!$('libHide').hidden && !e.target.closest('#libHide')) hideAsk(''); });
const setCover = px => { document.body.style.setProperty('--cover', px + 'px'); fitSoon(); };
const setLibCover = px => document.body.style.setProperty('--lcover', px + 'px');
let sizeLib = null;   // the one slider sets the size for whichever list is showing
function sizeSlider(forLib) {
  if (sizeLib === forLib) return; sizeLib = forLib; const s = $('coverSize'), v = forLib ? +pref('libSize', 220) || 220 : +pref('coverSize', 420) || 420;
  s.min = forLib ? 120 : 160; s.max = forLib ? 560 : 800; s.value = v;
}
setCover(Math.max(160, Math.min(800, +pref('coverSize', 420) || 420))); setLibCover(Math.max(120, Math.min(560, +pref('libSize', 220) || 220))); sizeSlider(false);
$('coverSize').oninput = e => (sizeLib ? setLibCover : setCover)(e.target.value);
$('coverSize').onchange = e => setPref(sizeLib ? 'libSize' : 'coverSize', e.target.value);
$('findBox').oninput = () => { clearTimeout(findT); findT = setTimeout(runFind, 250); };
$('findBox').onkeydown = e => {
  if (e.key === 'Enter') { e.preventDefault(); if (hits.length) goHit(hitNow < 0 ? (e.shiftKey ? -1 : 0) : hitNow + (e.shiftKey ? -1 : 1)); }
  else if (e.key === 'Escape' && !e.target.value) showSide('');
};
$('soundBtn').onclick = () => { setSound(!soundOn); if (soundOn) { lastTurn = 0; playTurn(); } };
$('autoBtn').onclick = () => setAuto(!auto);
$('autoEvery').onchange = e => { autoEvery = Math.max(2, Math.min(120, +e.target.value || 6)); e.target.value = autoEvery; setPref('autoEvery', autoEvery); armAuto(); };
$('autoLoop').onchange = e => { autoLoop = e.target.checked; setPref('autoLoop', autoLoop ? '1' : '0'); };
// Parts of Settings that are only needed now and then are folded away. They share a name, so the browser keeps only one open. Folders unfolds by itself when it needs you.
let unfolded = false;
const foldersNeedYou = () => !!nb.i && !ndir || !!nproblem || inDownloads() || noHandle && lostDirs().length > 0;
for (const d of document.querySelectorAll('#menu details.sect')) d.querySelector('summary').onclick = () => { if (!d.open) setTimeout(() => { const m = $('menu'), t = d.getBoundingClientRect(), r = m.getBoundingClientRect(); if (t.top < r.top) m.scrollTop += t.top - r.top - 6; else if (t.bottom > r.bottom) m.scrollTop += Math.min(t.bottom - r.bottom + 12, t.top - r.top - 6); }); };
function showMenu(on) {
  $('menu').hidden = !on;
  if (on) {
    if (foldersNeedYou()) { if (!$('foldSect').open) $('foldSect').open = unfolded = true; } else if (unfolded) $('foldSect').open = unfolded = false;
  }
  if (on) {   // open right above its button, wherever that is on the screen
    const b = $('menuBtn').getBoundingClientRect(), w = $('menu').offsetWidth;
    $('menu').style.right = 'auto'; $('menu').style.left = Math.max(12, Math.min(innerWidth - w - 12, b.left + b.width / 2 - w / 2)) + 'px'; $('menu').style.bottom = innerHeight - b.top + 10 + 'px';
  }
  $('menuBtn').classList.toggle('on', on); $('menuBtn').setAttribute('aria-expanded', on); }
$('menuBtn').onclick = () => showMenu($('menu').hidden);
document.addEventListener('pointerdown', e => { if (!$('menu').hidden && !e.target.closest('#menu, #menuBtn, #clearDlg')) showMenu(false); }, true);
for (const b of ['editBtn', 'shareBtn']) $(b).addEventListener('click', () => showMenu(false));
function askClear() { showMenu(false); $('clrHist').checked = true; $('clrFavN').textContent = favKeys.size ? ' (' + favKeys.size + ')' : ''; $('clrRateN').textContent = Object.keys(rates).length ? ' (' + Object.keys(rates).length + ')' : ''; $('clrRate').checked = false; $('clrNotesN').textContent = countNotes() ? ' (' + countNotes() + ')' : ''; $('clrNotesSay').textContent = 'Every marked page and everything you wrote. This can\'t be undone.'; $('clrFileSay').hidden = !nb.i; $('clrFileSay').textContent = 'History, favourites, ratings, notes and animations you clear are removed from your LuxFolio file and folder too, and its backup copies are deleted.' + (ndir ? '' : ' You will be asked for the folder it is in.'); closeNote();
  $('clrLib').checked = false; $('clrNotes').checked = $('clrFav').checked = $('clrWork').checked = $('clrPrefs').checked = false; $('clrGo').disabled = false; $('clearDlg').showModal(); }
$('clearBtn').onclick = $('clearLink').onclick = askClear;
$('clrCancel').onclick = () => $('clearDlg').close();
for (const c of ['clrHist', 'clrFav', 'clrRate', 'clrNotes', 'clrLib', 'clrWork', 'clrPrefs']) $(c).onchange = () => { $('clrGo').disabled = !($('clrHist').checked || $('clrFav').checked || $('clrRate').checked || $('clrNotes').checked || $('clrLib').checked || $('clrWork').checked || $('clrPrefs').checked); };
$('clrGo').onclick = async () => {
  const rt = $('clrRate').checked, h = $('clrHist').checked, f = $('clrFav').checked, w = $('clrWork').checked, p = $('clrPrefs').checked, nt = $('clrNotes').checked, lc = $('clrLib').checked, hid = p && !!animBase; let left = false;
  $('clrGo').disabled = true;
  try {
    if (nt || f || h || hid || w || rt) left = !await reachFile();   // first, while the click still counts as permission
    if (!left) {
      if (f) await clearFavourites();
      if (rt) { rates = {}; privRate = null; keepRates(); paintRatesAll(); }
      if (h) await clearHistory();
      if (nt) await clearNotes();
      if (hid) { keepHidden({ at: Date.now(), list: [] }); keepFolders({ at: Date.now(), s: {} }); keepBase({ at: Date.now() }); }
      if (w) { if (editMode) leaveEdit(false); await clearWork(); freshNotes(); nb.mn = {}; keepNotes(); storeKey = null; if (animBase) keepBase({ at: Date.now() }); }   // the open PDF must not be saved back
      if ((f || h || hid || w || rt) && nb.i) { listsChanged(); await syncNotes(false); if (nproblem) throw new Error('could not update the file'); }
      if (nt || f || h || hid || w || rt) { await nq; await dropBackups(); }
    }
    if (lc || p) { await clearLib(); libLoaded = Promise.resolve(); }
    if (p && !(left && hid)) { for (const k of PREFS) localStorage.removeItem(k); for (const i of dirIds()) { delete dirs[i]; await idbDo('readwrite', s => s.delete(dirKey(i))); } await idbDo('readwrite', s => s.delete(GKEY)); }
  } catch (e) { console.error(e); $('clearDlg').close(); toast('Some of it could not be cleared. Please try again.'); return; }
  $('clearDlg').close();
  if (left) { toast((lc || (p && !hid) ? 'Only the rest was cleared. ' : 'Nothing was cleared. ') + 'Your LuxFolio file could not be reached, so its contents are still there.'); if (p || lc) setTimeout(() => location.reload(), 2600); return; }
  if (w || p || lc) location.reload(); else toast([h, f, nt, rt].filter(Boolean).length > 1 ? 'Cleared' : nt ? 'Bookmarks and notes cleared' : f ? 'Favourites cleared' : rt ? 'Ratings cleared' : 'History cleared');   // start afresh, so nothing still open can be saved back
};
$('rememberOn').onchange = async e => { remember = e.target.checked; setPref('remember', remember ? '1' : '0'); if (!remember) { await clearHistory(true).catch(console.error); if (nb.i) { listsChanged(); await syncNotes(true); if (!nproblem) await dropBackups(); } toast(nb.i && (nproblem || !ndir) ? 'History cleared here. Choose your LuxFolio folder under Folders in Settings to clear it from the file too.' : 'History cleared, and nothing more will be remembered'); } else { histPaused = false; savePage(+$('pageInput').value); } };
$('zoomBtn').onclick = () => showZoom(!zooming);
$('recN').value = recN; $('recFill').checked = recFill; $('recN').disabled = recFill;
$('recN').oninput = e => { const v = Math.round(+e.target.value); if (!(v >= 1)) return; recN = Math.min(RECMAX, v); setPref('recN', recN); fitRecents(); };
$('recN').onchange = e => { e.target.value = recN; };
$('allLists').checked = allLists; $('allLists').onchange = e => { allLists = e.target.checked; setPref('allLists', allLists ? '1' : '0'); showRecents(); showNotes(); };
$('recFill').onchange = e => { recFill = e.target.checked; setPref('recFill', recFill ? '1' : '0'); $('recN').disabled = recFill; fitRecents(); };
new ResizeObserver(() => { $('shelf').style.setProperty('--shelf', $('shelf').clientHeight + 'px'); fitSoon(); }).observe($('shelf'));
$('shelf').addEventListener('scroll', () => { $('toTop').hidden = $('shelf').scrollTop < 700; }, { passive: true });
$('toTop').onclick = () => { $('toTop').blur(); $('shelf').scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };
$('photoOn').checked = photoOn; $('photoOn').onchange = e => setPhotoOn(e.target.checked);
$('zoomClose').onclick = () => showZoom(false);
$('zoomIn').onclick = () => zoomStep(1);
$('zoomOut').onclick = () => zoomStep(-1);
$('zoomRange').oninput = e => zoomTo(e.target.value / 100);
$('zoomRange').addEventListener('keydown', e => { if (/^(Arrow|Page|Home|End)/.test(e.key)) e.stopPropagation(); });
$('zoomRange').addEventListener('pointerup', e => e.target.blur());
// While zoomed in, dragging moves the page about. The page-turn library must not see those
// mouse movements, or it would try to turn the page as well.
const onControls = t => t.closest && t.closest('#zoomBar, .navArrow, #drop, .pano');
for (const ev of ['mousedown', 'touchstart']) $('stage').addEventListener(ev, e => { if (zooming && zoom > 1 && !onControls(e.target)) e.stopPropagation(); }, { capture: true, passive: true });
for (const ev of ['mousemove', 'touchmove']) window.addEventListener(ev, e => { if (zooming && zoom > 1) e.stopPropagation(); }, { capture: true, passive: true });
let pan = null, panned = false;
// Two fingers zoom, towards the point between them, and move the page as they go. pinched stays set until every finger is
// off, and hides them all from the page-turn library, so that no page turns at the end of it.
const fingers = new Map(); let pinch = null, pinched = false;
const between = () => { const [a, b] = fingers.values(); return { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
function pinchStart() {
  pinch = { ...between(), z: zoom }; pinched = panned = true; pan = null; $('stage').classList.remove('panning');
  // the library has already seen the first finger: have it forget it, and put back a page that has begun to lift
  if (flip.ui) flip.ui.touchPoint = null; if (flip.getState() === 'user_fold') flip.getFlipController().stopMove(); flip.userStop({ x: 0, y: 0 }, true);
}
function pinchMove() {
  const m = between(), r = $('stage').getBoundingClientRect();
  if (!zooming) { if (m.d - pinch.d < 12) return; showZoom(true, 1.01); pinch = { ...m, z: zoom }; }
  const w = $('bookWrap'), ox = r.left + w.offsetLeft, oy = r.top + w.offsetTop; if (pinch.u == null) { pinch.u = (pinch.x - ox - zx) / zoom; pinch.v = (pinch.y - oy - zy) / zoom; }   // the spot being held
  zx += m.x - pinch.x; zy += m.y - pinch.y; pinch.x = m.x; pinch.y = m.y;
  zoomTo(pinch.z * m.d / pinch.d, m.x - r.left, m.y - r.top);
  // pages are kept in the middle while they still fit, which moves the spot a little: ease it back under the fingers
  zx += (m.x - ox - pinch.u * zoom - zx) * .3; zy += (m.y - oy - pinch.v * zoom - zy) * .3; zoomMove(false);
}
function fingerUp(id) {
  if (!fingers.delete(id) || !pinch || fingers.size > 1) return;
  pinch = null; if (zooming && zoom < 1.05) { showZoom(false); return; }
  const [f] = fingers; if (f && zooming) pan = { id: f[0], x: f[1].x, y: f[1].y, zx, zy };   // the finger still down carries on moving the page
}
for (const ev of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) window.addEventListener(ev, e => { if (!pinched) return; e.stopPropagation(); if (!e.touches.length) pinched = false; }, { capture: true, passive: true });
$('stage').addEventListener('pointerdown', e => {
  if (e.pointerType === 'touch' && flip && !onControls(e.target)) {
    if (e.isPrimary) { fingers.clear(); pinch = null; pinched = false; }
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (fingers.size === 2) pinchStart(); if (fingers.size > 1) return;
  }
  panned = false;
  if (!zooming || zoom <= 1 || e.button || onControls(e.target)) return;
  pan = { id: e.pointerId, x: e.clientX, y: e.clientY, zx, zy };
}, true);
$('stage').addEventListener('pointermove', e => {
  if (fingers.has(e.pointerId)) { fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pinch) { pinchMove(); return; } }
  if (!pan || e.pointerId !== pan.id) return;
  const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
  if (!panned) { if (Math.hypot(dx, dy) < 5) return; panned = true; $('stage').classList.add('panning'); try { $('stage').setPointerCapture(pan.id); } catch (x) {} }
  zx = pan.zx + dx; zy = pan.zy + dy; zoomMove(false);
}, true);
for (const ev of ['pointerup', 'pointercancel']) window.addEventListener(ev, e => { pan = null; $('stage').classList.remove('panning'); fingerUp(e.pointerId); }, true);
$('stage').addEventListener('click', e => { if (panned) { panned = false; e.stopPropagation(); e.preventDefault(); } }, true);   // a drag is not a click on a link
$('stage').addEventListener('dragstart', e => e.preventDefault());
// Full screen. The button changes to show it is on, and while it is on a second way out sits near the top of the
// screen, clear of the bottom edge, where a touch screen can miss a tap.
const isFull = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
function leaveFull() { const x = document.exitFullscreen || document.webkitExitFullscreen; if (x) try { Promise.resolve(x.call(document)).catch(() => {}); } catch (e) {} }
function enterFull() { const el = document.documentElement, r = el.requestFullscreen || el.webkitRequestFullscreen; if (r) try { Promise.resolve(r.call(el)).catch(() => {}); } catch (e) {} }
function paintFull() {
  const on = isFull(), b = $('fsBtn'); document.body.classList.toggle('full', on);
  b.title = on ? 'Leave full screen (F or Esc)' : 'Full screen (F)'; b.setAttribute('aria-label', on ? 'Leave full screen' : 'Full screen'); b.setAttribute('aria-pressed', on);
  $('fsExit').hidden = !on || (shFull && !!show);   // a picture shown full screen has its own ✕
}
$('fsBtn').onclick = () => isFull() ? leaveFull() : enterFull();
$('fsExit').onclick = e => { e.stopPropagation(); leaveFull(); };
for (const ev of ['mousedown', 'touchstart', 'pointerdown']) $('fsExit').addEventListener(ev, e => e.stopPropagation());
for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, paintFull);
$('selEffect').onchange = e => setPic('effect', e.target.value);
$('selDelay').onchange = e => setPic('delay', Math.max(0, +e.target.value || 0));
$('defEffect').onchange = e => { settings.effect = e.target.value; save(); rerender(null, true); };
$('speed').oninput = e => { settings.duration = +e.target.value; syncPanel(); save(); };
$('stagger').oninput = e => { settings.stagger = +e.target.value; syncPanel(); save(); };
$('speed').onchange = $('stagger').onchange = replayVisible;
$('replayBtn').onclick = replayVisible;
$('saveSetBtn').onclick = () => download(new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' }), safeName(docTitle) + ' animations.json');
$('loadSetBtn').onclick = () => $('settingsInput').click();
$('settingsInput').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { const d = JSON.parse(await f.text()); if (!d || typeof d !== 'object' || Array.isArray(d) || !('pics' in d || 'effect' in d)) throw new Error('not settings');
    const t = tidyAnim({ 'fbanim:x.pdf:1': Object.assign({}, d, { pics: d && typeof d.pics === 'object' && d.pics ? d.pics : {} }) })['fbanim:x.pdf:1']; if (!t) throw new Error('not settings');
    delete t.at; settings = Object.assign(defaults(), t); save(); $('animOn').checked = settings.enabled; syncPanel(); rerender(null, true); toast('Settings loaded'); }
  catch (err) { toast('That file is not a settings file'); }
};
function selKey() { return selected ? key(selected.n, selected.idx) : null; }
function updateVideo(fn) {
  const k = selKey(); if (!k) return;
  const p = Object.assign({}, settings.pics[k]); fn(p);
  if (Object.keys(p).length) settings.pics[k] = p; else delete settings.pics[k];
  save(); syncPanel(); const n = selected.n; rerender(P => P.n === n, true); book.forEach(drawBoxes);
}
$('slAddBtn').onclick = () => $('slidesInput').click();
$('slidesInput').onchange = async e => {
  const files = [...e.target.files]; e.target.value = ''; const k = selKey(); if (!files.length || !k) return;
  const old = (settings.pics[k] || {}).slides;
  await deleteSlides(k, old && old.count);
  if ((settings.pics[k] || {}).video) { if (vidURLs.has(k)) { URL.revokeObjectURL(vidURLs.get(k)); vidURLs.delete(k); } await setMedia(vkey(k), null).catch(() => {}); }
  const urls = []; let stored = true;
  for (let i = 0; i < files.length; i++) {
    const b = new Blob([files[i]], { type: files[i].type || 'image/jpeg' }); urls.push(URL.createObjectURL(b));
    try { await setMedia(vkey(k) + '#s' + i, b); } catch (err) { stored = false; }
  }
  if (!stored) toast('Slideshow added for this session only (the browser would not store it)');
  slideURLs.set(k, urls);
  updateVideo(p => { delete p.video;
    p.slides = { count: files.length, names: files.map(f => f.name), every: (old && old.every) || 3, transition: (old && old.transition) || 'slide', links: [], v: Date.now() }; });
};
$('slDelBtn').onclick = async () => {
  const k = selKey(); if (!k) return;
  await deleteSlides(k, ((settings.pics[k] || {}).slides || {}).count);
  updateVideo(p => { delete p.slides; });
};
$('slEvery').onchange = e => updateVideo(p => { if (p.slides) p.slides = Object.assign({}, p.slides, { every: Math.max(1, +e.target.value || 3) }); });
$('slTrans').onchange = e => updateVideo(p => { if (p.slides) p.slides = Object.assign({}, p.slides, { transition: e.target.value }); });
$('vidAddBtn').onclick = () => $('videoInput').click();
$('videoInput').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; const k = selKey(); if (!f || !k) return;
  const blob = new Blob([f], { type: f.type || 'video/mp4' });
  if (vidURLs.has(k)) URL.revokeObjectURL(vidURLs.get(k));
  vidURLs.set(k, URL.createObjectURL(blob));
  try { await setMedia(vkey(k), blob); }
  catch (err) { toast('Video added for this session only (the browser would not store it)'); }
  const oldS = (settings.pics[k] || {}).slides; if (oldS) await deleteSlides(k, oldS.count);
  updateVideo(p => { delete p.slides; p.video = { name: f.name, sound: false, loop: true, v: Date.now() }; });
};
$('panAddBtn').onclick = () => $('panoInput').click();
$('panoInput').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; const k = selKey(); if (!f || !k) return;
  const u = URL.createObjectURL(f), im = new Image(); im.src = u;
  try { await im.decode(); } catch (x) { URL.revokeObjectURL(u); toast('That picture could not be opened. Please choose a JPG, PNG or WebP.'); return; }
  if (Math.abs(im.naturalWidth / im.naturalHeight - 2) > .02) { URL.revokeObjectURL(u); toast('That isn’t a full 360° panorama. It needs to be exactly twice as wide as it is high.'); return; }
  const blob = new Blob([f], { type: f.type || 'image/jpeg' }); if (vidURLs.has(k)) URL.revokeObjectURL(vidURLs.get(k)); vidURLs.set(k, u);
  try { await setMedia(vkey(k), blob); } catch (err) { toast('Panorama added for this session only (the browser would not store it)'); }
  const oldS = (settings.pics[k] || {}).slides; if (oldS) await deleteSlides(k, oldS.count);
  updateVideo(p => { delete p.slides; p.video = { name: f.name, sound: false, loop: true, v: Date.now(), pano: 1, yaw: 0, spin: true }; });
};
$('panYaw').oninput = e => { $('panYawVal').textContent = e.target.value + '°'; };
$('panYaw').onchange = e => updateVideo(p => { if (p.video) p.video = Object.assign({}, p.video, { yaw: +e.target.value || 0 }); });
$('panSpin').onchange = e => updateVideo(p => { if (p.video) p.video = Object.assign({}, p.video, { spin: e.target.checked }); });
$('vidDelBtn').onclick = $('panDelBtn').onclick = async () => {
  const k = selKey(); if (!k) return;
  if (vidURLs.has(k)) { URL.revokeObjectURL(vidURLs.get(k)); vidURLs.delete(k); }
  try { await setMedia(vkey(k), null); } catch (e) {}
  updateVideo(p => { delete p.video; });
};
$('vidSound').onchange = e => updateVideo(p => { if (p.video) p.video = Object.assign({}, p.video, { sound: e.target.checked }); });
$('vidLoop').onchange = e => updateVideo(p => { if (p.video) p.video = Object.assign({}, p.video, { loop: e.target.checked }); });
$('resetSetBtn').onclick = async () => { if (!confirmReset()) return;
  for (const [k, p] of Object.entries(settings.pics)) if (p.slides) await deleteSlides(k, p.slides.count);
  for (const [k, p] of Object.entries(settings.pics)) if (p.video) { await setMedia(vkey(k), null).catch(() => {}); if (vidURLs.has(k)) { URL.revokeObjectURL(vidURLs.get(k)); vidURLs.delete(k); } }
  settings = defaults(); if (!docPriv && storeKey) { localStorage.removeItem(storeKey + splitKey(split)); listsChanged(1500); } $('animOn').checked = true; selected = null; syncPanel(); rerender(null, true); book.forEach(drawBoxes); };
function confirmReset() { return window.confirm('Reset every picture to the default animation? Any videos, panoramas and slideshows you added will be removed.'); }

$('pageInput').addEventListener('keydown', e => {
  if (e.key !== 'Enter' || !flip) return;
  const n = Math.max(1, Math.min(pdf.numPages, parseInt(e.target.value, 10) || 1));
  const bi = book.findIndex(P => P.n === n);
  flip.turnToPage(bi); settle(); e.target.blur();
});
document.addEventListener('keydown', e => {
  const ae = document.activeElement, lib = document.body.classList.contains('library');
  if ($('clearDlg').open || $('whereDlg').open) return;
  if (show) {
    if (e.ctrlKey || e.metaKey || e.altKey) return; if (e.key === 'Escape') closePhoto(); else if (['ArrowRight', 'PageDown', ' '].includes(e.key) && ae.tagName !== 'BUTTON' || e.key === 'ArrowRight') { e.preventDefault(); wakePhoto(); stepPhoto(1); } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); wakePhoto(); stepPhoto(-1); }
    return;
  }
  if (e.key === 'Escape' && !$('note').hidden) { closeNote(true); return; }
  if (e.key === 'Escape' && !$('menu').hidden) { showMenu(false); return; }
  if (/^[0-5]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey && ae && ae.closest && ae.closest('.rcard') && !shared) { const c = ae.closest('.rcard'); if (c.dataset.key) { setRate(c.dataset.key, +e.key); return; } }
  if (e.key === 'Escape' && !$('rateMenu').hidden) { rateMenu(false); return; }
  if ((lib || !flip) && /^l$/i.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey && !/INPUT|SELECT|TEXTAREA/.test(ae.tagName)) { $('themeBtn').click(); return; }   // on the opening screen too
  if (lib) { if (e.key === 'Escape') { if (!$('libHide').hidden) hideAsk(''); else showLibrary(false); } return; }
  if (e.key === 'Escape' && editMode && !zooming && !isFull()) { if (ae && $('panel').contains(ae)) ae.blur(); toggleEdit(true); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && flip) { e.preventDefault(); if (side === 'find') { $('findBox').focus(); $('findBox').select(); } else showSide('find'); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;   // leave the browser's own shortcuts alone
  if (!flip || /SELECT|TEXTAREA/.test(ae.tagName) || (ae.tagName === 'INPUT' && !/checkbox|range/.test(ae.type))) return;
  if (e.key === 'ArrowRight' || e.key === 'PageDown') flip.flipNext();
  else if (e.key === 'ArrowLeft' || e.key === 'PageUp') flip.flipPrev();
  else if (e.key === 'Home') { flip.turnToPage(0); settle(); }
  else if (e.key === 'End') { flip.turnToPage(book.length - 1); settle(); }
  else if (e.key === 'f' || e.key === 'F') $('fsBtn').click();
  else if (e.key === 'e' || e.key === 'E') toggleEdit();
  else if (e.key === 'r' || e.key === 'R') replayVisible();
  else if (e.key === 'g' || e.key === 'G') setFinish(finish === 'glossy' ? 'matte' : 'glossy');
  else if (e.key === 'm' || e.key === 'M') switchBinding(binding === 'magazine' ? 'book' : 'magazine');
  else if (e.key === 's' || e.key === 'S' || e.key === '/') { e.preventDefault(); $('findBtn').click(); }
  else if (e.key === 'l' || e.key === 'L') $('themeBtn').click();
  else if (e.key === 'p' || e.key === 'P') $('autoBtn').click();
  else if ((e.key === 'v' || e.key === 'V') && !shared) $('favBtn').click();
  else if (/^[0-5]$/.test(e.key) && !shared && storeKey) setRate(storeKey, +e.key);
  else if ((e.key === 'b' || e.key === 'B') && !shared) { e.preventDefault(); $('markBtn').click(); }
  else if ((e.key === 'n' || e.key === 'N') && !shared) $('notesBtn').click();
  else if ((e.key === 'o' || e.key === 'O') && (!shared || cover)) $('openBtn').click();
  else if (e.key === 't' || e.key === 'T') $('thumbsBtn').click();
  else if (e.key === 'd' || e.key === 'D') $('pagesBtn').click();
  else if (e.key === 'z' || e.key === 'Z') { if (!e.ctrlKey && !e.metaKey) $('zoomBtn').click(); }
  else if (e.key === 'Escape') showZoom(false);
  else if ((e.key === '+' || e.key === '=') && !e.ctrlKey && !e.metaKey) zoomStep(1);
  else if (e.key === '-' && !e.ctrlKey && !e.metaKey) zoomStep(-1);
  else if ((e.key === 'c' || e.key === 'C') && !e.ctrlKey && !e.metaKey && !$('tocBtn').hidden) $('tocBtn').click();
});
let wheelT = 0;
$('stage').addEventListener('wheel', e => {
  if (!flip || e.target.closest('#drop')) return; e.preventDefault();
  if (zooming || e.ctrlKey) {   // the wheel zooms towards the pointer; Ctrl+wheel or a trackpad pinch starts it
    const r = $('stage').getBoundingClientRect(), dy = e.deltaY * (e.deltaMode === 1 ? 33 : 1);
    if (!zooming) { if (dy > 0) return; showZoom(true, 1.01); }
    zoomTo(zoom * Math.exp(-Math.max(-150, Math.min(150, dy)) * (e.ctrlKey && Math.abs(dy) < 40 ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
    return;
  }
  const now = Date.now(); if (now - wheelT < 450) return; wheelT = now;
  e.deltaY > 0 ? flip.flipNext() : flip.flipPrev();
}, { passive: false });

const drop = $('drop');
['dragenter', 'dragover'].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); if (shared && !cover) return; drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(ev => document.addEventListener(ev, e => {
  e.preventDefault(); if (ev === 'dragleave' && e.relatedTarget) return;
  drop.classList.remove('over');
}));
document.addEventListener('drop', async e => {
  if (shared && !cover) return;
  const file = e.dataTransfer.files[0], it = e.dataTransfer.items && e.dataTransfer.items[0];
  let h = null; try { const hp = it && it.getAsFileSystemHandle && it.getAsFileSystemHandle(); if (hp) h = await hp; } catch (x) {}
  openFile(file, h && h.kind === 'file' ? h : null);
});

let rT;
// Rebuild when the reading area changes size: window resizes, or the editor panel growing or shrinking.
let lastStage = '';
new ResizeObserver(() => {
  const st = $('stage'), sz = st.clientWidth + 'x' + st.clientHeight;
  if (sz === lastStage || show) return; lastStage = sz;
  clearTimeout(rT); rT = setTimeout(() => { if (flip) buildBook(flip.getCurrentPageIndex()); if (!$('note').hidden) placeNote(); }, 200);
}).observe($('stage'));

// A shareable copy carries its PDF and settings inside it and opens straight to the book.
document.addEventListener('DOMContentLoaded', () => {
  const emb = $('embedded');
  setFinish(finish, false); setBinding(binding, false); setCloth(cloth, false); setBacking(backing, false); setPages('a', false); setPhotoOn(photoOn, false); setSound(soundOn, false);
  $('autoEvery').value = autoEvery; $('autoLoop').checked = autoLoop; $('rememberOn').checked = remember;
  if (!emb) { syncPanel(); showRecents(); startNotes().catch(console.error); startGuide().catch(console.error); return; }
  try {
    const d = JSON.parse(emb.textContent); setTheme(d.theme, false);
    if (d.cover) { beGuide(d); return; }
    shared = true; document.body.classList.add('shared'); showSide('', false);
    settings = Object.assign(defaults(), d.settings || {});
    const fromDataURL = du => new Blob([fromB64(du.slice(du.indexOf(',') + 1))], { type: du.slice(5, du.indexOf(';')) || 'image/jpeg' });
    for (const [k, list] of Object.entries(d.slides || {})) slideURLs.set(k, list.map(du => URL.createObjectURL(fromDataURL(du))));
    for (const [k, du] of Object.entries(d.videos || {})) {
      const comma = du.indexOf(','), mime = du.slice(5, du.indexOf(';'));
      vidURLs.set(k, URL.createObjectURL(new Blob([fromB64(du.slice(comma + 1))], { type: mime || 'video/mp4' })));
    }
    setFinish(d.finish || 'glossy', false); setBinding(d.binding || 'book', false); setCloth(d.cloth, false); setBacking(d.backing, false); setPages(d.pages, false); setPhotoOn(d.photo !== false, false); setSound(d.sound !== false, false);
    if (d.auto) { autoEvery = d.auto.every || 6; autoLoop = d.auto.loop !== false; $('autoEvery').value = autoEvery; $('autoLoop').checked = autoLoop; }
    $('backCover').checked = d.backCover !== false;
    openBytes(fromB64(d.pdf), d.name, null, [1, 2].includes(d.split) ? d.split : 0);
  } catch (e) { console.error(e); }
});
})();
