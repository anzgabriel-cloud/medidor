window.MV = window.MV || {}; window.MV.altitud = '2026.12.25-v2-476';   // versión: debe coincidir con app.js (se controla al iniciar)
/* [altitud.js] Altitud s.n.m., perfil y curvas de nivel. Parte de la lógica principal; se carga en el orden de index.html. */
// ========== ALTITUD (s.n.m.) y PERFIL ==========
// Fuente: mosaicos de terreno de AWS (Terrarium, ≈30 m, interpolación bilineal); respaldos: Copernicus GLO-90 (90 m) vía Open-Meteo y Open Topo Data (SRTM).
// Es un modelo de superficie: precisión de varios metros y, bajo monte, incluye la copa de los árboles.
const ELEV_CACHE_KEY = 'medidor_elev_v3';   // v3: nueva fuente (AWS ≈30 m); se descartan las alturas guardadas con la fuente anterior
let elevCache = null;
const elevStamp = (p) => elevKey(p) + '|' + (+settings.elevOffset || 0);   // la altura guardada en un POI vale solo con la calibración con que se calculó
const elevKey = (ll) => (+ll.lat).toFixed(4) + ',' + (+ll.lng).toFixed(4); // ≈ 11 m
function loadElevCache() {
  if (elevCache) return;
  try { localStorage.removeItem('medidor_elev_v2'); } catch (e) {}
  try { elevCache = JSON.parse(localStorage.getItem(ELEV_CACHE_KEY)) || {}; } catch (e) { elevCache = {}; }
}
function saveElevCache() {
  try {
    const keys = Object.keys(elevCache);
    if (keys.length > 4000) keys.slice(0, keys.length - 4000).forEach(k => delete elevCache[k]);
    localStorage.setItem(ELEV_CACHE_KEY, JSON.stringify(elevCache));
  } catch (e) {}
}
const elevConv = (m) => isImp() ? m * FT : m;
const elevUnit = () => isImp() ? 'ft' : 'm';
const fmtElev = (m) => `${nf0.format(elevConv(m))} ${elevUnit()}`;

// --- Mosaicos de terreno AWS (Terrarium): altura = R·256 + G + B/256 − 32768, interpolada entre los 4 píxeles vecinos ---
const DEM_Z = 12;                        // ≈30 m por píxel en nuestra latitud: coincide con la resolución real del dato de base
const demTiles = new Map();              // mosaicos decodificados en memoria (se conservan los últimos ~48)
function demTile(x, y) {
  const k = x + '/' + y;
  if (demTiles.has(k)) { const p = demTiles.get(k); demTiles.delete(k); demTiles.set(k, p); return p; }
  const p = new Promise((resolve) => {
    const im = new Image(); im.crossOrigin = 'anonymous';
    const t = setTimeout(() => { im.src = ''; resolve(null); }, 9000);
    im.onload = () => {
      clearTimeout(t);
      try {
        const c = document.createElement('canvas'); c.width = c.height = 256;
        const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0);
        resolve(g.getImageData(0, 0, 256, 256).data);
      } catch (e) { resolve(null); }
    };
    im.onerror = () => { clearTimeout(t); resolve(null); };
    im.src = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${DEM_Z}/${x}/${y}.png`;
  });
  demTiles.set(k, p);
  if (demTiles.size > 48) demTiles.delete(demTiles.keys().next().value);
  p.then(d => { if (d) p.data = d; else demTiles.delete(k); });   // los fallos no se recuerdan: se reintentan
  return p;
}
async function demPixel(px, py) {
  const n = 1 << DEM_Z;
  px = ((px % (n * 256)) + n * 256) % (n * 256);
  py = Math.min(Math.max(py, 0), n * 256 - 1);
  const d = await demTile(Math.floor(px / 256), Math.floor(py / 256));
  if (!d) return null;
  const o = ((py % 256) * 256 + (px % 256)) * 4;
  return d[o] * 256 + d[o + 1] + d[o + 2] / 256 - 32768;
}
async function demHeights(chunk) {
  const out = [];
  for (const c of chunk) {
    const s = Math.sin(c.lat * Math.PI / 180);
    const X = ((c.lng + 180) / 360) * 256 * (1 << DEM_Z) - 0.5;
    const Y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256 * (1 << DEM_Z) - 0.5;
    const x0 = Math.floor(X), y0 = Math.floor(Y), fx = X - x0, fy = Y - y0;
    const [a, b, cc, d] = await Promise.all([demPixel(x0, y0), demPixel(x0 + 1, y0), demPixel(x0, y0 + 1), demPixel(x0 + 1, y0 + 1)]);
    if ([a, b, cc, d].some(v => v === null || !isFinite(v))) return null;   // algún mosaico no llegó: se usa la otra fuente
    const h = a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + cc * (1 - fx) * fy + d * fx * fy;
    if (h < -500 || h > 9000) return null;                                    // valor imposible: dato dudoso
    out.push(h);
  }
  return out;
}
/** v2-461: altura al instante si los mosaicos ya están en memoria; null si falta alguno (sin pedir nada a la red) */
function demNow(ll) {
  const n = 256 * (1 << DEM_Z), s = Math.sin(ll.lat * Math.PI / 180);
  const X = ((ll.lng + 180) / 360) * n - 0.5, Y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n - 0.5;
  const x0 = Math.floor(X), y0 = Math.floor(Y), fx = X - x0, fy = Y - y0;
  const px = (x, y) => {
    x = ((x % n) + n) % n; y = Math.min(Math.max(y, 0), n - 1);
    const t = demTiles.get(Math.floor(x / 256) + '/' + Math.floor(y / 256)); if (!t || !t.data) return NaN;
    const o = ((y % 256) * 256 + (x % 256)) * 4; return t.data[o] * 256 + t.data[o + 1] + t.data[o + 2] / 256 - 32768;
  };
  const h = px(x0, y0) * (1 - fx) * (1 - fy) + px(x0 + 1, y0) * fx * (1 - fy) + px(x0, y0 + 1) * (1 - fx) * fy + px(x0 + 1, y0 + 1) * fx * fy;
  return isFinite(h) ? h : null;
}
/** Altitud del centro del mapa en la tarjeta de la mira. En una zona ya cargada cambia al mover el mapa; en una zona nueva
 *  se pide recién cuando el mapa se detiene (un solo pedido por zona, sin reintentos). El resto de la tarjeta nunca la espera. */
const miraElev = { key: '', t: 0, busy: '', failKey: '', failT: 0 };
function updateMiraElev() {
  const el = document.getElementById('miraAlt');
  if (!el || !map || !document.body.classList.contains('mira-on')) return;
  const c = map.getCenter().wrap(), p = { lat: +c.lat.toFixed(4), lng: +c.lng.toFixed(4) }, key = elevKey(p), now = Date.now(), st = miraElev;
  const put = (s) => { s = 'Alt. ' + s; setTxt(el, s); };
  if (key !== st.key) { st.key = key; st.t = now; }
  loadElevCache();
  let h = typeof elevCache[key] === 'number' ? elevCache[key] : demNow(p);
  if (h !== null) { put(fmtElev(h + (+settings.elevOffset || 0)).replace(/^-/, '−')); return; }
  if (st.failKey === key && now - st.failT < 20000) { put('—'); return; }
  put('…');
  if (st.busy || now - st.t < 450) return;
  st.busy = key;
  demHeights([p]).then(() => demNow(p) !== null, () => false).then(ok => { st.busy = ''; if (!ok) { st.failKey = key; st.failT = Date.now(); } updateMiraElev(); });
}
async function requestElevations(chunk) {
  requestElevations.fatal = false;
  if (navigator.onLine === false) return null;
  try { const dem = await demHeights(chunk); if (dem && dem.length === chunk.length) return dem; } catch (e) { /* se prueba con las otras fuentes */ }
  let rechazado = 0;
  const get = async (url, parse) => {
    for (let intento = 0; intento < 2; intento++) {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 9000);
      try {
        const r = await fetch(url, { signal: ctl.signal });
        if (r.ok) return parse(await r.json());
        if (r.status >= 400 && r.status < 500 && r.status !== 429) { rechazado++; return null; } // pedido inválido: reintentar no sirve
      } catch (e) { /* corte de red o tiempo agotado: se reintenta una vez */ } finally { clearTimeout(t); }
      if (intento === 0) await new Promise(res => setTimeout(res, 800));
    }
    return null;
  };
  const lat = chunk.map(c => c.lat).join(','), lng = chunk.map(c => c.lng).join(',');
  let v = await get(`https://api.open-meteo.com/v1/elevation?latitude=${lat}&longitude=${lng}`,
    j => Array.isArray(j.elevation) ? j.elevation : null);
  const allZero = (x) => x.every(n => n === 0);
  if (v && v.length === chunk.length && !allZero(v)) return v;
  const dudoso = (v && v.length === chunk.length) ? v : null;   // todo en 0 m: puede ser mar real o una respuesta fallida; se verifica con la otra fuente
  const locs = chunk.map(c => c.lat + ',' + c.lng).join('|');
  v = await get(`https://api.opentopodata.org/v1/srtm30m?locations=${locs}`,
    j => Array.isArray(j.results) ? j.results.map(r => r.elevation) : null);
  if (v && v.length === chunk.length && v.some(n => typeof n === 'number' && n !== 0)) return v;
  if (dudoso) { dudoso.doubtful = true; return dudoso; }
  requestElevations.fatal = rechazado >= 2;   // las dos fuentes rechazaron el pedido: repetirlo no sirve
  return (v && v.length === chunk.length) ? v : null;
}
/** Altitudes (m) de una lista de puntos; null donde no se pudo obtener (sin conexión, etc.) */
async function fetchElevations(lls, opts) {
  loadElevCache();
  const out = new Array(lls.length).fill(null);
  const idx = new Map(), need = [];
  lls.forEach((ll, i) => {
    const k = elevKey(ll);
    if (typeof elevCache[k] === 'number') { out[i] = elevCache[k]; return; }
    if (!idx.has(k)) { idx.set(k, []); need.push({ k, lat: +(+ll.lat).toFixed(4), lng: +(+ll.lng).toFixed(4) }); }
    idx.get(k).push(i);
  });
  const wait = (ms) => new Promise(res => setTimeout(res, ms));
  const apply = (chunk, vals) => {
    if (vals.doubtful) out.doubtful = true;
    chunk.forEach((c, j) => {
      const v = vals[j];
      if (typeof v === 'number' && isFinite(v)) { if (!vals.doubtful) elevCache[c.k] = v; idx.get(c.k).forEach(i => { out[i] = v; }); }
    });
  };
  let failed = [];
  for (let s = 0; s < need.length; s += 100) {
    const chunk = need.slice(s, s + 100);
    if (s) await wait(350);   // pausa entre pedidos: los servicios gratuitos cortan si se piden muy seguido
    const vals = await requestElevations(chunk);
    if (!vals) { if (!requestElevations.fatal) failed.push(chunk); if (navigator.onLine === false) break; continue; }   // un tramo que falla no arruina los demás
    apply(chunk, vals);
  }
  for (let pass = 0; pass < 2 && failed.length; pass++) {   // reintento de los tramos que fallaron, con más espera
    await wait(1500 * (pass + 1));
    const again = [];
    for (const chunk of failed) {
      const vals = await requestElevations(chunk);
      if (vals) apply(chunk, vals); else if (!requestElevations.fatal) again.push(chunk);
      await wait(350);
    }
    failed = again;
  }
  if (need.length) saveElevCache();
  const off = (opts && opts.raw) ? 0 : (+settings.elevOffset || 0);   // corrección de Ajustes: se suma al valor del modelo, sin tocar la caché
  if (off) for (let i = 0; i < out.length; i++) if (typeof out[i] === 'number') out[i] += off;
  return out;
}
function itemSig(item) {
  const str = 'o' + (+settings.elevOffset || 0) + '|' + item.mode + '|' + item.points.map(p => (+p.lat).toFixed(6) + ',' + (+p.lng).toFixed(6)).join(';');
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return String(h);
}

/** Superficie: puntos de muestra = vértices + malla interior uniforme (la media de la malla pesa por área) */
function polygonElevStats(item) {
  const lls = item.points.map(p => L.latLng(p.lat, p.lng));
  const ring = lls.map(p => [p.lng, p.lat]); ring.push(ring[0]);
  let inner = [];
  let extra = [];
  try {
    const poly = turf.polygon([ring]);
    const pof = turf.pointOnFeature(poly).geometry.coordinates;
    extra.push(L.latLng(pof[1], pof[0]));
    const room = Math.max(0, 100 - lls.length - 1);
    if (room >= 4) {
      const cell = Math.max(30, Math.sqrt(turf.area(poly) / Math.min(room, 64)));
      const grid = turf.pointGrid(turf.bbox(poly), cell / 1000, { units: 'kilometers', mask: poly }).features;
      const step = Math.max(1, Math.ceil(grid.length / room));
      for (let i = 0; i < grid.length; i += step) inner.push(L.latLng(grid[i].geometry.coordinates[1], grid[i].geometry.coordinates[0]));
    }
  } catch (e) {}
  return { lls, inner, extra };
}
async function getItemElev(item) {
  const sig = itemSig(item);
  if (item.elev && item.elev.sig === sig) return item.elev;
  const { lls, inner, extra } = polygonElevStats(item);
  const all = lls.concat(extra, inner);
  const z = await fetchElevations(all);
  const ok = z.filter(v => v !== null);
  if (!ok.length) return null;
  const zi = z.slice(lls.length + extra.length).filter(v => v !== null);
  const zb = z.slice(0, lls.length + extra.length).filter(v => v !== null);
  const base = zi.length >= 3 ? zi : zb;             // malla interior si hay; si no, vértices
  const mean = base.reduce((a, b) => a + b, 0) / base.length;
  item.elev = { sig, mean, min: Math.min(...ok), max: Math.max(...ok), n: ok.length };
  persist();
  return item.elev;
}


// ========== CURVAS DE NIVEL (solo superficies grandes) ==========
// Se arma una grilla de alturas del modelo de terreno sobre la superficie y se trazan las líneas de igual altura (marching squares).
// Es una referencia del relieve: el modelo tiene ~30 m de resolución, por eso solo se ofrece desde cierto tamaño.
const CONTOUR_MIN_AREA = 5000;       // 5.000 m²
const CONTOUR_DENS = { c2: 2, c5: 5, c10: 10, c20: 20, c30: 30, c50: 50, c70: 70, c100: 100 };   // v2-476: una curva cada tantos metros (se quitaron «pocas», «normal» y «muchas»; quien las tenía pasa al valor de fábrica)
const CONTOUR_MAX_LEVELS = 80;   // si saldrían más curvas que éstas se usa un paso mayor
const CONTOUR_STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500];
const contourCache = new Map();
let contourLayers = [], contourToken = 0;
/** Cartel con reloj de arena girando mientras se calculan las curvas de nivel (en superficies grandes tarda unos segundos) */
function setContourBusy(on) {
  let el = document.getElementById('contourBusy');
  if (!on) { if (el) el.classList.add('hidden'); return; }
  if (!el) {
    el = document.createElement('div'); el.id = 'contourBusy'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite');
    el.innerHTML = '<svg class="cb-glass" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 22h14M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/></svg><span>Creando curvas de nivel…</span>';
    document.body.appendChild(el);
  }
  el.classList.remove('hidden');
}
function contourEligible(item) {
  if (!item || item.mode !== 'polygon' || !item.points || item.points.length < 3) return false;
  try { const c = item.points.map(p => [p.lng, p.lat]); c.push(c[0]); return turf.area(turf.polygon([c])) >= CONTOUR_MIN_AREA; } catch (e) { return false; }
}
function clearContours() {
  contourToken++;
  setContourBusy(false);
  contourLayers.forEach(l => { try { map.removeLayer(l); } catch (e) {} });
  contourLayers = [];
  const r = document.getElementById('infoRelief');
  if (r) { r.classList.add('hidden'); r.innerHTML = ''; }
}
/** Curvas de un polígono (puro: recibe alturas ya leídas). xy en metros locales respecto de (lat0, lng0). */
function buildContours(ringXY, nx, ny, x0, y0, dx, dy, z) {
  const inside = (x, y) => { let c = false; for (let i = 0, j = ringXY.length - 1; i < ringXY.length; j = i++) { const a = ringXY[i], b = ringXY[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  const Z = (i, j) => z[j * nx + i];
  let mn = Infinity, mx = -Infinity, sSum = 0, sN = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (!inside(x0 + i * dx, y0 + j * dy)) continue;
    const v = Z(i, j); if (v < mn) mn = v; if (v > mx) mx = v;
    const gx = (Z(Math.min(nx - 1, i + 1), j) - Z(Math.max(0, i - 1), j)) / ((Math.min(nx - 1, i + 1) - Math.max(0, i - 1)) * dx);
    const gy = (Z(i, Math.min(ny - 1, j + 1)) - Z(i, Math.max(0, j - 1))) / ((Math.min(ny - 1, j + 1) - Math.max(0, j - 1)) * dy);
    sSum += Math.hypot(gx, gy); sN++;
  }
  if (!sN) return null;
  const range = mx - mn, slope = sSum / sN * 100;
  const out = { min: mn, max: mx, slope, levels: [], step: 0, flat: false };
  if (range < 3) { out.flat = true; return out; }
  let step = CONTOUR_DENS[settings.contour] || 10;   // metros entre curvas, elegidos en Ajustes
  if (range / step > CONTOUR_MAX_LEVELS) {   // demasiadas curvas: paso mayor que dé 80 o menos
    step = CONTOUR_STEPS.find(s => range / s <= CONTOUR_MAX_LEVELS) || CONTOUR_STEPS[CONTOUR_STEPS.length - 1];
    out.capped = true;
  } else if (Math.ceil(mn / step) * step > mx) {   // v2-476: ninguna curva cae en este terreno (poco desnivel): el paso mayor que dé al menos dos
    step = CONTOUR_STEPS.filter(s => s < step && Math.floor(mx / s) - Math.ceil(mn / s) >= 1).pop() || 1;
    out.reduced = true;
  }
  out.step = step;
  const clip = (ax, ay, bx, by) => {   // recorta el segmento al polígono
    const ts = [0, 1], ddx = bx - ax, ddy = by - ay;
    for (let i = 0, j = ringXY.length - 1; i < ringXY.length; j = i++) {
      const p = ringXY[j], q = ringXY[i], ex = q[0] - p[0], ey = q[1] - p[1];
      const den = ddx * ey - ddy * ex; if (Math.abs(den) < 1e-12) continue;
      const t = ((p[0] - ax) * ey - (p[1] - ay) * ex) / den, u = ((p[0] - ax) * ddy - (p[1] - ay) * ddx) / den;
      if (t > 0 && t < 1 && u >= 0 && u <= 1) ts.push(t);
    }
    ts.sort((m, n) => m - n);
    const pieces = [];
    for (let k = 0; k < ts.length - 1; k++) {
      if (ts[k + 1] - ts[k] < 1e-9) continue;
      const tm = (ts[k] + ts[k + 1]) / 2;
      if (inside(ax + ddx * tm, ay + ddy * tm)) pieces.push([[ax + ddx * ts[k], ay + ddy * ts[k]], [ax + ddx * ts[k + 1], ay + ddy * ts[k + 1]]]);
    }
    return pieces;
  };
  for (let v = Math.ceil(mn / step) * step; v <= mx; v += step) {
    const L0 = v + 1e-6, segs = [];
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const z00 = Z(i, j), z10 = Z(i + 1, j), z11 = Z(i + 1, j + 1), z01 = Z(i, j + 1);
      const b00 = z00 >= L0, b10 = z10 >= L0, b11 = z11 >= L0, b01 = z01 >= L0;
      if (b00 === b10 && b10 === b11 && b11 === b01) continue;
      const X = x0 + i * dx, Y = y0 + j * dy;
      const cross = (e) => {
        if (e === 0) return b00 !== b10 ? [X + dx * (L0 - z00) / (z10 - z00), Y] : null;
        if (e === 1) return b10 !== b11 ? [X + dx, Y + dy * (L0 - z10) / (z11 - z10)] : null;
        if (e === 2) return b01 !== b11 ? [X + dx * (L0 - z01) / (z11 - z01), Y + dy] : null;
        return b00 !== b01 ? [X, Y + dy * (L0 - z00) / (z01 - z00)] : null;
      };
      const E = [cross(0), cross(1), cross(2), cross(3)];
      const have = [0, 1, 2, 3].filter(e => E[e]);
      if (have.length === 2) segs.push([E[have[0]], E[have[1]]]);
      else if (have.length === 4) {
        const avg = (z00 + z10 + z11 + z01) / 4;
        if ((avg >= L0) === b00) { segs.push([E[0], E[1]]); segs.push([E[2], E[3]]); } else { segs.push([E[0], E[3]]); segs.push([E[1], E[2]]); }
      }
    }
    const kept = [];
    segs.forEach(s => clip(s[0][0], s[0][1], s[1][0], s[1][1]).forEach(p => kept.push(p)));
    if (kept.length) out.levels.push({ v, segs: kept });
  }
  const few = out.levels.length <= 5;
  out.levels.forEach(l => { l.index = few || Math.abs(l.v / (step * 5) - Math.round(l.v / (step * 5))) < 1e-9; });
  return out;
}
async function computeContours(item) {
  const sig = itemSig(item) + '|' + settings.contour;
  if (contourCache.has(sig)) return contourCache.get(sig);
  const pts = item.points;
  const lat0 = pts.reduce((s, p) => s + p.lat, 0) / pts.length, lng0 = pts.reduce((s, p) => s + p.lng, 0) / pts.length;
  const kLat = 111320, kLng = 111320 * Math.cos(lat0 * Math.PI / 180);
  const ringXY = pts.map(p => [(p.lng - lng0) * kLng, (p.lat - lat0) * kLat]);
  const xs = ringXY.map(p => p[0]), ys = ringXY.map(p => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const side = Math.max(x1 - x0, y1 - y0);
  const grid = (cell) => {
    const nx = Math.max(3, Math.ceil((x1 - x0) / cell) + 1), ny = Math.max(3, Math.ceil((y1 - y0) / cell) + 1);
    const dx = (x1 - x0) / (nx - 1), dy = (y1 - y0) / (ny - 1), lls = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) lls.push({ lat: lat0 + (y0 + j * dy) / kLat, lng: lng0 + (x0 + i * dx) / kLng });
    return { nx, ny, dx, dy, lls };
  };
  let g = grid(Math.max(25, side / 60)), z = null, coarse = false;
  try { z = await demHeights(g.lls); } catch (e) { z = null; }
  const off = +settings.elevOffset || 0;
  if (z) z = z.map(v => v + off);
  else {   // sin mosaicos de terreno: se usa una grilla más gruesa con las otras fuentes
    g = grid(Math.max(40, side / 19)); coarse = true;
    const r = await fetchElevations(g.lls.map(l => L.latLng(l.lat, l.lng)));
    if (r.some(v => v === null)) return null;
    z = r;
  }
  const res = buildContours(ringXY, g.nx, g.ny, x0, y0, g.dx, g.dy, z);
  if (!res) return null;
  res.coarse = coarse; res.cell = Math.round(Math.max(g.dx, g.dy));
  const toLL = (p) => [lat0 + p[1] / kLat, lng0 + p[0] / kLng];
  res.levels.forEach(l => { l.ll = l.segs.map(s => [toLL(s[0]), toLL(s[1])]); delete l.segs; });
  contourCache.set(sig, res);
  if (contourCache.size > 12) contourCache.delete(contourCache.keys().next().value);
  return res;
}
/** Dibuja las curvas ya calculadas; las etiquetas de las maestras van en el tramo más cercano a "c" */
function paintContours(res, c) {
  const n0 = (m) => nf0.format(elevConv(m));
  const dim = (col, w, o, v) => L.polyline(v.ll, { color: col, weight: w, opacity: o, interactive: false, lineCap: 'round', lineJoin: 'round', smoothFactor: 0 }).addTo(map);
  res.levels.forEach(l => {
    contourLayers.push(dim(l.index ? '#d97706' : '#f59e0b', l.index ? 2 : 1, l.index ? 0.95 : 0.75, l));
    if (!l.index) return;
    let best = null, bd = Infinity;
    l.ll.forEach(s => { const m = [(s[0][0] + s[1][0]) / 2, (s[0][1] + s[1][1]) / 2]; const d = Math.hypot(m[0] - c.lat, m[1] - c.lng); if (d < bd) { bd = d; best = m; } });
    if (best) contourLayers.push(L.marker(best, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'contour-lbl-wrap', html: `<span class="contour-lbl">${n0(l.v)}</span>`, iconSize: [0, 0] }) }).addTo(map));
  });
}
// Anillos: la superficie del círculo (polígono de 72 lados) se trata como una superficie
const RING_CONTOUR_MAX = 30000;   // radio máximo (m): más allá la grilla del modelo de terreno resulta muy pesada
function ringContourEligible(a) { return !!a && a.r * a.r * Math.PI >= CONTOUR_MIN_AREA && a.r <= RING_CONTOUR_MAX; }
function ringItem(a) {
  const f = turf.circle([a.lng, a.lat], a.r / 1000, { steps: 72, units: 'kilometers' });
  return { mode: 'polygon', points: f.geometry.coordinates[0].slice(0, -1).map(c => ({ lat: c[1], lng: c[0] })) };
}
async function showRingContours(a, onInfo) {
  const tok = ++contourToken;
  contourLayers.forEach(l => { try { map.removeLayer(l); } catch (e) {} }); contourLayers = [];
  setContourBusy(true);
  let res = null;
  try { res = await computeContours(ringItem(a)); } catch (e) { res = null; }
  if (tok === contourToken) setContourBusy(false);
  if (tok !== contourToken) return;   // se cerró la consulta o se apagó el interruptor
  if (!res) { onInfo('No se pudo obtener el relieve (se necesita conexión la primera vez).', false); return; }
  const unit = elevUnit(), n0 = (m) => nf0.format(elevConv(m));
  const rel = `Desnivel ${n0(res.max - res.min)} ${unit} (${n0(res.min)}–${n0(res.max)}) · Pend. media ${nf0.format(res.slope)}% (${nf0.format(Math.atan(res.slope / 100) * 180 / Math.PI)}°)`;
  if (res.flat) { onInfo(`${rel}\nRelieve insuficiente: el desnivel es menor que el error del modelo.`, true); return; }
  paintContours(res, { lat: a.lat, lng: a.lng });
  onInfo(`Curvas cada ${n0(res.step)} ${unit}${res.coarse ? ' (resolución reducida)' : ''}${res.capped ? ' (paso ampliado: demasiadas curvas)' : ''}${res.reduced ? ' (paso reducido: poco desnivel)' : ''}\n${rel}`, true);
}
async function showContours(item) {
  if (!item || !contourEligible(item)) return;
  const tok = ++contourToken;
  contourLayers.forEach(l => { try { map.removeLayer(l); } catch (e) {} }); contourLayers = [];
  const box = document.getElementById('infoRelief');
  const say = (html) => { if (box) { box.innerHTML = html; box.classList.remove('hidden'); } };
  say('<span class="text-slate-400">Calculando curvas de nivel…</span>');
  setContourBusy(true);
  let res = null;
  try { res = await computeContours(item); } catch (e) { res = null; }
  if (tok === contourToken) setContourBusy(false);
  if (tok !== contourToken || inspectItem !== item) return;   // se cerró la consulta o se apagó el interruptor
  if (!res) { say('<span class="text-amber-300">No se pudo obtener el relieve (se necesita conexión la primera vez).</span>'); inspectShowContours = false; updateInfoToggleUI(); return; }
  const unit = elevUnit(), n0 = (m) => nf0.format(elevConv(m));
  const rel = `Desnivel <b>${n0(res.max - res.min)} ${unit}</b> (${n0(res.min)}–${n0(res.max)}) · Pend. media <b>${nf0.format(res.slope)}%</b> (${nf0.format(Math.atan(res.slope / 100) * 180 / Math.PI)}°)`;
  if (res.flat) { say(`${rel}<br><span class="text-slate-400">Relieve insuficiente: el desnivel es menor que el error del modelo.</span>`); return; }
  let cen; try { const f = turf.pointOnFeature(turf.polygon([item.points.map(p => [p.lng, p.lat]).concat([[item.points[0].lng, item.points[0].lat]])])).geometry.coordinates; cen = { lat: f[1], lng: f[0] }; } catch (e) { cen = item.points[0]; }
  paintContours(res, cen);
  say(`Cada <b>${n0(res.step)} ${unit}</b>${res.coarse ? ' <span class="text-slate-400">(resolución reducida)</span>' : ''}${res.capped ? ' <span class="text-slate-400">(paso ampliado: demasiadas curvas)</span>' : ''}${res.reduced ? ' <span class="text-slate-400">(paso reducido: poco desnivel)</span>' : ''} · ${rel}`);
}

/** Línea/recorrido: muestras equiespaciadas a lo largo del trazado (≤ 400) */
function lineSamples(lls) {
  const cum = [0];
  for (let i = 1; i < lls.length; i++) cum.push(cum[i - 1] + lls[i - 1].distanceTo(lls[i]));
  const total = cum[cum.length - 1];
  if (!(total >= 1)) return null;
  const n = Math.min(400, Math.max(2, Math.ceil(total / 50) + 1));   // hasta 400 muestras (se piden de a 100): en trazados largos no se pierden las cumbres
  const out = [];
  let seg = 1;
  for (let k = 0; k < n; k++) {
    const d = total * k / (n - 1);
    while (seg < cum.length - 1 && cum[seg] < d) seg++;
    const a = lls[seg - 1], b = lls[seg];
    const t = Math.min(1, Math.max(0, (d - cum[seg - 1]) / ((cum[seg] - cum[seg - 1]) || 1)));
    out.push({ d, ll: L.latLng(a.lat + (b.lat - a.lat) * t, a.lng + (b.lng - a.lng) * t) });
  }
  return { samples: out, total };
}
/** Perfil suavizado: promedio móvil de ≈300 m (el modelo de terreno tiene celdas de ≈30 m y mide copas y techos, lo que mete picos falsos). Los extremos del trazado quedan con su valor exacto. */
function profView(p) {
  if (!p || !p.z || p.z.length < 5 || settings.profSmooth === false) return p;
  const n = p.z.length, step = (p.total || p.d[n - 1] || 1) / (n - 1);
  const half = Math.min(3, Math.round(150 / Math.max(step, 1)));
  if (half < 1) return p;
  const z = p.z.map((v, i) => {
    if (i === 0 || i === n - 1) return v;
    const h = Math.min(half, i, n - 1 - i); let s = 0;
    for (let j = i - h; j <= i + h; j++) s += p.z[j];
    return s / (2 * h + 1);
  });
  return Object.assign({}, p, { z, smoothed: true });
}
function profileStats(z) {
  // Subida/bajada sobre serie suavizada (media móvil de 3) para no inflar el ruido del modelo
  const zs = z.map((v, i) => { if (i === 0 || i === z.length - 1) return v; const w = z.slice(i - 1, i + 2); return (w[0] + w[1] + w[2]) / 3; });
  let up = 0, down = 0;
  for (let i = 1; i < zs.length; i++) { const d = zs[i] - zs[i - 1]; if (d > 0) up += d; else down -= d; }
  return { min: Math.min(...z), max: Math.max(...z), start: z[0], end: z[z.length - 1], up, down };
}
async function getItemProfile(item) {
  const sig = itemSig(item);
  if (item.prof && item.prof.sig === sig && item.prof.v === 3) return item.prof;   // v3: recalcula perfiles guardados con ceros erróneos
  const smp = lineSamples(item.points.map(p => L.latLng(p.lat, p.lng)));
  if (!smp) return null;
  const z = await fetchElevations(smp.samples.map(s => s.ll));
  if (z.every(v => v === null)) return null;
  // huecos sueltos: se interpolan con los vecinos; si el hueco es largo, el perfil queda marcado como incompleto
  let incomplete = false;
  for (let i = 0; i < z.length; i++) {
    if (z[i] !== null) continue;
    let a = i - 1; while (a >= 0 && z[a] === null) a--;
    let b = i + 1; while (b < z.length && z[b] === null) b++;
    if (b - a - 1 > 4) incomplete = true;
    z[i] = a < 0 ? z[b] : b >= z.length ? z[a] : z[a] + (z[b] - z[a]) * (i - a) / (b - a);
  }
  const prof = { sig, v: 3, d: smp.samples.map(s => Math.round(s.d)), z: z.map(v => Math.round(v * 10) / 10), total: smp.total };
  if (incomplete) prof.incomplete = true;
  if (z.doubtful || incomplete) return prof;   // respuesta dudosa (todo 0 m sin confirmar): se muestra pero no se guarda
  item.prof = prof;
  persist();
  return item.prof;
}

const elevMsg = (t) => `<div class="text-[10px] text-slate-400 uppercase">Altitud s.n.m.</div><div class="text-[11px] text-slate-500">${t}</div>`;
const elevFail = '<span>No disponible sin conexión.</span> <button id="infoElevRetry" class="underline text-amber-300">Reintentar</button>';
function setInfoElev(html, itemOrPoi, retry) {
  if (inspectItem !== itemOrPoi && inspectPoi !== itemOrPoi) return;   // ya se cerró o se abrió otra consulta
  const el = document.getElementById('infoElev');
  if (!el) return;
  el.innerHTML = html;
  const r = document.getElementById('infoElevRetry');
  if (r && retry) r.onclick = retry;
  lucide.createIcons();
}
let inspectPoi = null;
function loadInfoElevForItem(item) {
  setInfoElev(elevMsg('Calculando…'), item);
  const retry = () => loadInfoElevForItem(item);
  if (item.mode === 'polygon') {
    getItemElev(item).then(e => {
      if (!e) return setInfoElev(elevMsg(elevFail), item, retry);
      setInfoElev(`<div class="text-[10px] text-slate-400 uppercase">Altitud media</div>
        <div class="text-base font-bold text-amber-300">${fmtElev(e.mean)} <span class="text-[10px] font-normal text-amber-200/70">s.n.m.</span></div>
        <div class="text-[11px] text-slate-500">${fmtElev(e.min).replace(/\s*m$/, '')}–${fmtElev(e.max)}</div>`, item);
    });
  } else {
    getItemProfile(item).then(p => {
      if (!p) return setInfoElev(elevMsg(elevFail), item, retry);
      const st = profileStats(profView(p).z);
      setInfoElev(`<div class="text-[10px] text-slate-400 uppercase">Altitud s.n.m.</div>
        <div class="text-sm font-bold text-amber-300 whitespace-nowrap">${fmtElev(st.start).replace(/\s*(m|ft)$/, '')} → ${fmtElev(st.end)}</div>
        <div class="text-[11px] text-slate-500 whitespace-nowrap">+${fmtElev(st.up).replace(/\s*(m|ft)$/, '')} · −${fmtElev(st.down)}</div>`, item);
    });
  }
}
function loadInfoElevForPoi(p) {
  const key = elevStamp(p);
  if (typeof p.ref === 'number') {   // hito de altitud: se muestra la altura fijada, sin la corrección de la referencia
    setInfoElev(`<div class="text-[10px] text-slate-400 uppercase">Altitud s.n.m.</div><div class="text-base font-bold text-amber-300">${fmtElev(p.ref)}</div>`, p);
    return;
  }
  if (typeof p.elev === 'number' && p.elevAt === key) {
    const rh = settings.elevRefId && pois.find(q => q.id === settings.elevRefId && typeof q.ref === 'number');
    const rtag = `<div class="text-[10px] text-slate-500 leading-tight" style="max-width:12rem">${rh ? 'Ref.: ▲ ' + escapeHtml(rh.name) : 'Sin referencia: altura del modelo de terreno'}</div>`;
    setInfoElev(`<div class="text-[10px] text-slate-400 uppercase">Altitud s.n.m.</div><div class="text-base font-bold text-amber-300">${fmtElev(p.elev)}</div>${rtag}`, p);
    return;
  }
  setInfoElev(elevMsg('Calculando…'), p);
  fetchElevations([L.latLng(p.lat, p.lng)]).then(v => {
    if (v[0] === null) return setInfoElev(elevMsg(elevFail), p, () => loadInfoElevForPoi(p));
    p.elev = v[0]; p.elevAt = key;
    persistPois(); renderPoiList();
    loadInfoElevForPoi(p);
  });
}

// ----- Perfil de altura (gráfico) -----
function openProfile(item) {
  const modal = document.getElementById('profileModal');
  document.getElementById('profileTitle').textContent = item.name || 'Perfil de altura';
  const body = document.getElementById('profileBody');
  body.innerHTML = '<div class="prof-loading py-10 flex flex-col items-center gap-2 text-xs text-amber-200"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/></svg><span>Calculando perfil…</span></div>';
  modal.classList.remove('hidden');
  lucide.createIcons();
  getItemProfile(item).then(p => {
    if (modal.classList.contains('hidden')) return;
    if (!p) { body.innerHTML = '<div class="py-10 text-center text-xs text-slate-400">No hay datos de altura (se necesita conexión la primera vez).</div>'; return; }
    drawProfile(body, item, p);
  });
}
function closeProfile() { document.getElementById('profileModal')?.classList.add('hidden'); }
/** Distancias del gráfico con el formato del país (coma decimal). Si el trazado es largo, todas van en km (o mi), incluido el 0 del inicio */
function fmtAxisLen(m, total) {
  if (isImp()) {
    if (total / MI < 0.5) return fmtLenShort(m);
    return new Intl.NumberFormat('es-AR', { maximumFractionDigits: total / MI >= 100 ? 0 : 2 }).format(m / MI) + ' mi';
  }
  if (total < 1000) return fmtLenShort(m);
  const km = m / 1000;
  return new Intl.NumberFormat('es-AR', { maximumFractionDigits: total / 1000 >= 100 ? 0 : 2 }).format(km) + ' km';
}
/** Color del gráfico de perfil: si el color de la medición es muy oscuro, se mezcla con blanco para que se distinga del fondo */
function profileInk(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return hex;
  const n = parseInt(m[1], 16), c = [n >> 16 & 255, n >> 8 & 255, n & 255];
  const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const lum = 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  if (lum >= 0.12) return hex;
  const t = Math.min(0.9, 0.55 + (0.12 - lum) * 3);
  return '#' + c.map(v => Math.round(v + (255 - v) * t).toString(16).padStart(2, '0')).join('');
}
/** Vértices del trazado más cercanos a las cumbres y valles del perfil. Devuelve [{ i: índice del vértice, d: distancia, z: altura (m), hi: cumbre }] ordenados por distancia (máx. 8; la más alta y la más baja siempre) */
function profileKeyVertices(item, p) {
  const pts = item.points || [];
  if (pts.length < 2 || !p.z || p.z.length < 3) return [];
  const lls = pts.map(q => L.latLng(q.lat, q.lng));
  const cum = [0]; for (let i = 1; i < lls.length; i++) cum.push(cum[i - 1] + lls[i - 1].distanceTo(lls[i]));
  const tot = cum[cum.length - 1] || 1, sc = (p.total || tot) / tot;
  const n = p.z.length;
  const zs = p.z.map((v, i) => { const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1); let s = 0; for (let j = a; j <= b; j++) s += p.z[j]; return s / (b - a + 1); });
  const zmin = Math.min(...zs), zmax = Math.max(...zs), range = zmax - zmin;
  if (range < 3) return [];   // terreno prácticamente plano: no hay cumbres ni valles que marcar
  const h = Math.max(range * 0.12, 2);   // un cambio de altura menor a esto no cuenta como cumbre o valle
  // recorrido en zigzag: se confirma una cumbre o un valle cuando el perfil se aparta h del extremo
  const ex = []; let hi = 0, lo = 0, dir = 0;   // dir: 0 sin definir · 1 subiendo (sigue la cumbre) · −1 bajando (sigue el valle)
  for (let i = 1; i < n; i++) {
    if (zs[i] > zs[hi]) hi = i;
    if (zs[i] < zs[lo]) lo = i;
    if (dir === 0) {
      if (zs[i] - zs[lo] >= h) { ex.push({ s: lo, hi: false }); dir = 1; hi = i; }
      else if (zs[hi] - zs[i] >= h) { ex.push({ s: hi, hi: true }); dir = -1; lo = i; }
    } else if (dir === 1) {
      if (zs[hi] - zs[i] >= h) { ex.push({ s: hi, hi: true }); dir = -1; lo = i; }
    } else if (zs[i] - zs[lo] >= h) { ex.push({ s: lo, hi: false }); dir = 1; hi = i; }
  }
  if (dir === 1) ex.push({ s: hi, hi: true }); else if (dir === -1) ex.push({ s: lo, hi: false });
  let gHi = 0, gLo = 0; for (let i = 1; i < n; i++) { if (zs[i] > zs[gHi]) gHi = i; if (zs[i] < zs[gLo]) gLo = i; }
  if (!ex.some(e => e.s === gHi)) ex.push({ s: gHi, hi: true });
  if (!ex.some(e => e.s === gLo)) ex.push({ s: gLo, hi: false });
  for (let k = ex.length - 1; k >= 0; k--) if ((ex[k].s === 0 || ex[k].s === n - 1) && ex[k].s !== gHi && ex[k].s !== gLo) ex.splice(k, 1);   // el inicio y el final no son cumbres ni valles por sí mismos
  ex.sort((a, b) => a.s - b.s);
  ex.forEach((e, k) => {   // relevancia: cuánto se aparta de los extremos vecinos (la más alta y la más baja, siempre)
    const nb = [ex[k - 1], ex[k + 1]].filter(Boolean).map(o => Math.abs(zs[o.s] - zs[e.s]));
    e.prom = (e.s === gHi || e.s === gLo) ? Infinity : (nb.length ? Math.min(...nb) : 0);
  });
  const keep = ex.sort((a, b) => b.prom - a.prom).slice(0, 8);
  const seen = new Set(), out = [];
  keep.forEach(e => {
    const ds = p.d[e.s]; let bj = 0, bd = Infinity;
    for (let j = 0; j < cum.length; j++) { const dd = Math.abs(cum[j] * sc - ds); if (dd < bd) { bd = dd; bj = j; } }
    if (seen.has(bj)) return; seen.add(bj);
    const dv = cum[bj] * sc;
    let k = 0; while (k < n - 1 && p.d[k + 1] <= dv) k++;
    const k2 = Math.min(n - 1, k + 1), f = p.d[k2] > p.d[k] ? (dv - p.d[k]) / (p.d[k2] - p.d[k]) : 0;
    out.push({ i: bj, d: dv, z: p.z[k] + (p.z[k2] - p.z[k]) * Math.min(1, Math.max(0, f)), hi: e.hi });
  });
  return out.sort((a, b) => a.d - b.d);
}
function drawProfile(body, item, p) {
  p = profView(p);
  const W = 340, H = 180, l = 40, r = 10, t = 12, b = 24;
  const zs = p.z.map(elevConv);
  let zmin = Math.min(...zs), zmax = Math.max(...zs);
  if (zmax - zmin < 4) { const c = (zmax + zmin) / 2; zmin = c - 2; zmax = c + 2; }
  const dmin = zmin, dmax = zmax;
  const pad = (zmax - zmin) * 0.08; zmin -= pad; zmax += pad;
  if (dmin >= 0 && zmin < 0) zmin = 0;     // el eje no baja de 0 si no hay datos bajo el nivel del mar (el mar es 0 m, no -361)
  if (dmax <= 0 && zmax > 0) zmax = 0;
  const total = p.total || p.d[p.d.length - 1] || 1;
  const X = (d) => l + (d / total) * (W - l - r);
  const Y = (z) => t + (1 - (z - zmin) / (zmax - zmin)) * (H - t - b);
  const pts = p.d.map((d, i) => [X(d), Y(zs[i])]);
  const line = pts.map((q, i) => (i ? 'L' : 'M') + q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join(' ');
  const area = `${line} L${X(total).toFixed(1)} ${H - b} L${l} ${H - b} Z`;
  const color = profileInk(safeColor(item.color, '#f59e0b'));   // un color muy oscuro (negro, azul noche) se aclara para que se vea sobre el fondo negro
  const yTicks = [0, 0.5, 1].map(f => zmin + (zmax - zmin) * f);
  const grid = yTicks.map(v => `<line x1="${l}" x2="${W - r}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="#334155" stroke-width="0.6" stroke-dasharray="3 3"/>
    <text x="${l - 4}" y="${(Y(v) + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="#94a3b8">${nf0.format(v)}</text>`).join('');
  const xTicks = [0, 0.5, 1].map((f, i) => `<text x="${X(total * f).toFixed(1)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === 2 ? 'end' : 'middle'}" font-size="9" fill="#94a3b8">${escapeHtml(fmtAxisLen(total * f, total))}</text>`).join('');
  const st = profileStats(p.z);
  // Puntos (vértices) clave: el vértice más cercano a cada cumbre y a cada valle del trazado (la más alta y la más baja siempre), para ubicarlos en el recorrido
  const keys = profileKeyVertices(item, p);
  const manyV = (item.points || []).length > 150;   // en un recorrido grabado con cientos de puntos no se numeran: se rotula con la altura
  const keyTxt = (k) => manyV ? nf0.format(elevConv(k.z)) : 'P' + (k.i + 1);
  const keyMarks = keys.map(k => {
    const cx = X(k.d), cy = Y(elevConv(k.z)), hi = k.hi, c = hi ? '#fda4af' : '#7dd3fc';
    const ly = hi ? cy - 7 : (cy + 14 > H - b - 2 ? cy - 7 : cy + 14);
    const anc = cx < l + 14 ? 'start' : cx > W - r - 14 ? 'end' : 'middle';
    return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3.6" fill="${c}" stroke="#020617" stroke-width="1.2"/>
      <text x="${cx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${anc}" font-size="9.5" font-weight="700" fill="#fff" stroke="#020617" stroke-width="2.6" paint-order="stroke" stroke-linejoin="round">${keyTxt(k)}</text>`;
  }).join('');
  const keyChips = keys.length ? `<div class="text-[9px] text-slate-400 uppercase mt-2">Puntos clave del trayecto <span class="normal-case">· vértice más cercano a cada cumbre (▲) y valle (▼)</span></div>
    <div class="flex flex-wrap gap-1.5 mt-1">${keys.map((k, n) => `<button type="button" class="prof-key" data-k="${n}"><span class="${k.hi ? 'text-rose-300' : 'text-sky-300'}">${k.hi ? '▲' : '▼'}</span> ${manyV ? '' : '<b>P' + (k.i + 1) + '</b> · '}<b>${escapeHtml(fmtElev(k.z))}</b> · ${escapeHtml(fmtAxisLen(k.d, total))}</button>`).join('')}</div>` : '';
  const stat = (cap, val, cls) => `<div class="bg-slate-950/80 rounded-lg p-2 border border-slate-800 text-center"><div class="text-[9px] text-slate-400 uppercase">${cap}</div><div class="text-xs font-bold ${cls}">${val}</div></div>`;
  body.innerHTML = `
    <div id="profReadout" class="text-[11px] text-slate-300 h-4 mb-1 font-mono">Deslizá el dedo sobre el gráfico</div>${p.smoothed ? `<div class="text-[10px] text-slate-500 mb-1">Perfil suavizado (≈300 m). Se cambia en Ajustes.</div>` : ""}
    <svg id="profSvg" viewBox="0 0 ${W} ${H}" class="w-full rounded-lg bg-slate-950 border border-slate-800" style="touch-action:none">
      <defs><linearGradient id="profGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${color}" stop-opacity=".55"/><stop offset="100%" stop-color="${color}" stop-opacity=".05"/></linearGradient></defs>
      ${grid}${xTicks}
      <path d="${area}" fill="url(#profGrad)"/>
      <path d="${line}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>
      ${keyMarks}
      <line id="profCur" x1="0" x2="0" y1="${t}" y2="${H - b}" stroke="#fff" stroke-width="1" visibility="hidden"/>
      <circle id="profDot" r="4" fill="#fff" stroke="${color}" stroke-width="2" visibility="hidden"/>
    </svg>
    <div class="text-[9px] text-slate-500 mt-1">Altura en ${elevUnit()} s.n.m. · distancia a lo largo del trazado</div>
    ${keyChips}
    <div class="grid grid-cols-4 gap-1.5 mt-2">
      ${stat('Mínima', fmtElev(st.min), 'text-sky-300')}${stat('Máxima', fmtElev(st.max), 'text-rose-300')}
      ${stat('Subida', '+' + fmtElev(st.up), 'text-emerald-300')}${stat('Bajada', '−' + fmtElev(st.down), 'text-amber-300')}
    </div>
    <p class="text-[10px] text-slate-500 mt-2 leading-snug">Datos: modelo digital de elevación de mosaicos de terreno de AWS (Terrarium, celdas de ≈30 m); si no responde, Copernicus (90 m) vía Open-Meteo y, como último respaldo, SRTM (30 m) vía OpenTopoData. Es un modelo de superficie global, no un relevamiento: incluye techos y copas de árboles, no capta detalles menores a ~30 m (terrazas, desniveles chicos) y en espejos de agua o zonas urbanas puede desviarse varios metros. Tomalo como orientativo.</p>`;
  if (p.incomplete) body.insertAdjacentHTML('afterbegin', '<div class="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/40 rounded-lg px-2 py-1.5 mb-2">Faltan datos de altura en parte del trazado (el servicio no respondió) y esos tramos están estimados en línea recta. Cerrá y volvé a abrir “Ver perfil” para reintentar.</div>');
  const svg = document.getElementById('profSvg');
  const cur = document.getElementById('profCur'), dot = document.getElementById('profDot'), ro = document.getElementById('profReadout');
  const move = (ev) => {
    const rect = svg.getBoundingClientRect();
    const x = (ev.clientX - rect.left) / rect.width * W;
    const d = Math.min(total, Math.max(0, (x - l) / (W - l - r) * total));
    show(nearestSample(d));
  };
  const nearestSample = (d) => {
    let i = 0; while (i < p.d.length - 1 && p.d[i + 1] <= d) i++;
    if (i < p.d.length - 1 && d - p.d[i] > p.d[i + 1] - d) i++;
    return i;
  };
  const show = (i) => {
    cur.setAttribute('x1', pts[i][0]); cur.setAttribute('x2', pts[i][0]); cur.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', pts[i][0]); dot.setAttribute('cy', pts[i][1]); dot.setAttribute('visibility', 'visible');
    const j = Math.min(p.d.length - 1, i + 1), k = Math.max(0, i - 1);
    const run = p.d[j] - p.d[k];
    const slope = run > 0 ? (p.z[j] - p.z[k]) / run * 100 : 0;
    ro.classList.add('prof-live');   // dato medido: en blanco
    ro.textContent = `${fmtAxisLen(p.d[i], total)} · ${fmtElev(p.z[i])} · pendiente ${slope >= 0 ? '+' : '−'}${Math.abs(slope).toFixed(0)}%`;
  };
  body.querySelectorAll('.prof-key').forEach(btn => { btn.onclick = () => show(nearestSample(keys[+btn.dataset.k].d)); });   // tocar un punto clave lleva el cursor ahí
  svg.onpointerdown = (ev) => { svg.setPointerCapture?.(ev.pointerId); move(ev); };
  svg.onpointermove = move;
}
function initProfileUI() {
  document.getElementById('profileCloseBtn').onclick = closeProfile;
  document.getElementById('profileModal').onclick = (e) => { if (e.target.id === 'profileModal') closeProfile(); };
}

