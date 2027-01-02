window.MV = window.MV || {}; window.MV.base = '2026.12.25-v2-525';   // versión: debe coincidir con app.js (se controla al iniciar)
/* [base.js] Estado, helpers, ajustes, borrador, íconos, avisos (toasts). Parte de la lógica principal; se carga en el orden de index.html. */
/* Medidor de Terrenos - Lógica principal
   Reorganizado: estado, helpers, UI, mapa, mediciones, POIs, GPS, persistencia
*/

lucide.createIcons();

// ========== STATE ==========
let map, tileLayer;
/* v2-521: en qué teléfono corre. Solo para textos de ayuda y para lo que Android tiene y el iPhone no (botón Atrás, instalar); las funciones se detectan una por una, no por la marca */
const IS_ANDROID = /Android/i.test(navigator.userAgent);
const byOS = (ios, android) => IS_ANDROID ? android : ios;
let mode = 'polygon';
let themeColor = '#3ecf7e';

/** Color de texto legible: los colores muy oscuros (negro) se muestran en blanco */
function labelLuminance(color) {
  const hex = String(color || '#3ecf7e').replace('#', '');
  const full = hex.length === 3 ? hex.split('').map(c => c + c).join('') : hex;
  const n = parseInt(full, 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return { r, g, b, lum: (0.299 * r + 0.587 * g + 0.114 * b) / 255 };
}
/** Mismo tono, más oscuro (k = 0..1 del brillo original) */
function darkenColor(color, k) {
  const { r, g, b } = labelLuminance(color);
  const h = (v) => Math.round(v * k).toString(16).padStart(2, '0');
  return '#' + h(r) + h(g) + h(b);
}
/** v2-431: punto donde «nace» el nombre de una medición: centro real de la figura (no el promedio de vértices ni el vértice del medio).
 *  Polígono: centro de masa (si cae afuera, un punto interior); línea: la mitad del largo recorrido. Vale para cualquier forma, también las largas y angostas. */
function nameAnchor(pts, isPoly) {
  try {
    if (isPoly && pts.length >= 3) {
      const co = pts.map(p => [p.lng, p.lat]); co.push(co[0]);
      const poly = turf.polygon([co]);
      let c = turf.centerOfMass(poly);
      if (!turf.booleanPointInPolygon(c, poly)) c = turf.pointOnFeature(poly);
      return L.latLng(c.geometry.coordinates[1], c.geometry.coordinates[0]);
    }
    if (pts.length >= 2) {
      const line = turf.lineString(pts.map(p => [p.lng, p.lat]));
      const len = turf.length(line);
      if (len > 0) { const c = turf.along(line, len / 2); return L.latLng(c.geometry.coordinates[1], c.geometry.coordinates[0]); }
    }
  } catch (e) {}
  return pts[Math.floor(pts.length / 2)];
}
function labelTextColor(color) {
  return labelLuminance(color).lum < 0.22 ? '#ffffff' : (color || '#3ecf7e');
}
function applyLabelTint(color, inspect = false) {
  // Texto siempre blanco sobre un halo negro neutro (se lee con cualquier color de elemento o de mapa)
  const center = 'rgba(0,0,0,0.7)';
  const mid = 'rgba(0,0,0,0.35)';
  const text = '#ffffff';
  const root = document.documentElement.style;
  if (inspect) {
    root.setProperty('--inspect-label-center', center);
    root.setProperty('--inspect-label-mid', mid);
    root.setProperty('--inspect-label-text', text);
  } else {
    root.setProperty('--label-center', center);
    root.setProperty('--label-mid', mid);
    root.setProperty('--label-text', text);
  }
}
let points = [];
let undoHistory = [];
let historyIndex = -1;
let markers = [];
let midMarkers = [];
let labels = [];
let kinkMarkers = [];
let polyLayer = null;
let lineLayer = null;
let guideLine = null;
let touchDot = null;
let saved = [];
let dragging = false;
let dragIndex = -1;
let currentTiles = 'esri';
let lockedLayers = [];
let editingId = null;
let poiEditId = null;   // v2-335: POI que se está editando en el panel (mismo panel que «Ubicar POI»)
let liveLabels = [];
let inspectLayers = [];
let inspectItem = null;
let inspectShowSegs = true;
let inspectShowBearings = false;
let inspectShowPoints = false;     // superficies: puntos numerados P1, P2… (vista por defecto al consultar)
let inspectShowAngles = false;
let inspectStraight = false;   // distancia recta: no tiene ángulos que mostrar
let inspectShowCoords = false;
let inspectShowContours = false;
let inspectShowAlts = false, altTok = 0;
/** Mide el ancho real (px) de una etiqueta antes de ponerla en el mapa */
function measureLabelPx(html) {
  const m = document.createElement('div');
  m.className = 'inspect-angle-text';
  m.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;transform:none;width:max-content';
  m.innerHTML = html;
  document.body.appendChild(m);
  const w = Math.ceil(m.getBoundingClientRect().width) + 2;
  m.remove();
  return w;
}
let infoMin = false;   // panel de Consulta achicado (solo título): se mantiene mientras dure la sesión
let isLocked = false;
let drawingActive = false; // solo se agregan puntos tras pulsar Nueva (o al editar)
let lastPauseToastAt = 0; // evita spam de toasts al tocar el mapa en pausa
let clearConfirmOpen = false;
let closePromptOpen = false;
let closeMagnet = null;
let gpsWatchId = null;
let trackMode = false;
let trackEditing = false;   // v2-345: se está editando un recorrido grabado ya guardado (panel propio, sin botones de grabar)
let trackStarted = false;  // hubo grabación en este recorrido
let trackEnded = false;    // se tocó Detener (ya no se puede reanudar)
let lastGpsPoint = null;
let userLocMarker = null;
let userLocAcc = null, userLocT = 0;   // precisión (m) y momento de la última ubicación recibida
let userAccCircle = null;
let userLocWatchId = null;
/** Último estado conocido del GPS (se muestra en Ajustes → Brújula y GPS) */
const gpsStatus = { t: 0, acc: null, altAcc: null, speed: null, heading: null, err: 0, errT: 0 };
function noteGpsStatus(c) {
  gpsStatus.t = Date.now(); gpsStatus.err = 0;
  gpsStatus.acc = (typeof c.accuracy === 'number' && isFinite(c.accuracy)) ? c.accuracy : null;
  gpsStatus.altAcc = (typeof c.altitudeAccuracy === 'number' && isFinite(c.altitudeAccuracy)) ? c.altitudeAccuracy : null;
  gpsStatus.speed = (typeof c.speed === 'number' && isFinite(c.speed) && c.speed >= 0) ? c.speed : null;
  gpsStatus.heading = (typeof c.heading === 'number' && isFinite(c.heading)) ? c.heading : null;
}
function noteGpsError(err) {
  gpsStatus.err = (err && err.code) || 9; gpsStatus.errT = Date.now();
  // v2-522: con el permiso rechazado el seguimiento queda muerto aunque después se conceda: se suelta, para que el próximo intento arranque uno nuevo
  if (gpsStatus.err === 1 && userLocWatchId !== null) { try { navigator.geolocation.clearWatch(userLocWatchId); } catch (e) {} userLocWatchId = null; }
}
/* v2-522: el iPhone manda el sensor sin parar; Android solo cuando el teléfono se mueve. Quieto, el último dato sigue valiendo */
const sensorFresh = (t, ms) => IS_ANDROID || Date.now() - t < ms;
let pois = [];
let poiLayers = [];
let poiMode = false;
let pendingPoi = null;
let editingPoiId = null;
let poiColor = '#f59e0b';
let poiSession = [];
let poiSessionRedo = [];
let navPoi = null;
window.navActive = () => !!navPoi;
/* v2-469: ahorro de batería. Tras unos segundos sin tocar la pantalla, las revisiones internas de la interfaz se espacian; al primer toque vuelven a su ritmo.
   No afecta al GPS, a la grabación, a la navegación ni a la brújula. */
let uiTouchT = Date.now();
['pointerdown', 'pointermove', 'pointerup', 'touchstart', 'keydown', 'input', 'wheel'].forEach(ev => window.addEventListener(ev, () => { uiTouchT = Date.now(); if (document.body.classList.contains('calm')) document.body.classList.remove('calm'); }, { capture: true, passive: true }));
document.addEventListener('visibilitychange', () => { uiTouchT = Date.now(); });
setInterval(() => { document.body.classList.toggle('calm', Date.now() - uiTouchT > 10000); }, 2000);
/** Cambian texto o clase solo si hace falta y sin reemplazar nodos. Importa en lo que se actualiza varias veces por segundo: con cada nodo nuevo
 *  o cambio de clase (aunque quede igual), Tailwind vuelve a revisar la página entera */
function setTxt(el, t) {
  if (!el) return; t = String(t);
  const c = el.firstChild;
  if (c && c.nodeType === 3 && !c.nextSibling) { if (c.nodeValue !== t) c.nodeValue = t; } else if (el.textContent !== t || c) el.textContent = t;
}
function setCls(el, name, on) { if (el && el.classList.contains(name) !== !!on) el.classList.toggle(name, !!on); }
/** v2-470: nombre propuesto para algo nuevo: el número que sigue a la cantidad que hay en SU lista. Si ya hay uno con ese nombre
 *  (pasa al borrar uno del medio), toma el siguiente libre */
function nextName(prefix, list) {
  const used = new Set((list || []).map(x => String(x.name || '').trim().toLowerCase()));
  let n = (list || []).length + 1;
  while (used.has((prefix + ' ' + n).toLowerCase())) n++;
  return prefix + ' ' + n;
}
const KIND_NAME = { polygon: 'Superficie', line: 'Distancia', track: 'Recorrido' };
function nextSavedName(kind) { return nextName(KIND_NAME[kind] || 'Medición', saved.filter(s => savedKindOf(s) === kind)); }
/** Devuelve una función que dice si toca revisar ahora: siempre con la pantalla en uso; cada «ms» en reposo */
function calmGate(ms) { let t = 0; return () => { const n = Date.now(); if (n - uiTouchT > 4000 && n - t < ms) return false; t = n; return true; }; }
let navLine = null, navCore = null;   // v2-465: cuerda de doble línea = trazo de color con un centro claro encima
let navLabel = null;
const NAV_ARRIVE_M = 15;     // a menos de esto se considera que ya estás en el POI

const OFFSET = 70;
let dragGrabOffsetX = 0;
let dragGrabOffsetY = 0;

const tiles = {
  esri:   { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', maxZoom: 22, nativeZoom: 18, name: 'Satélite', smart: true, attr: 'Imagery &copy; Esri, Maxar, Earthstar Geographics' },
  osm:    { url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', maxZoom: 22, nativeZoom: 19, name: 'Calles', attr: '&copy; OpenStreetMap contributors' }
};

// ========== HELPERS ==========
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function safeColor(c, fallback = '#3ecf7e') {
  return /^#[0-9a-fA-F]{6}$/.test(String(c || '')) ? c : fallback;
}

// Normaliza datos leídos del almacenamiento: tipos, colores, ids y coordenadas válidas
const safeId = (v) => { const t = String(v ?? '').replace(/[^\w.-]/g, ''); return t || (Date.now().toString() + Math.random().toString(16).slice(2)); };
const validLL = (p) => p && Number.isFinite(+p.lat) && Number.isFinite(+p.lng) && Math.abs(+p.lat) <= 90 && Math.abs(+p.lng) <= 180;
function sanitizeSaved(s) {
  if (!s || !Array.isArray(s.points)) return null;
  s.points = s.points.filter(validLL).map(p => ({ lat: +p.lat, lng: +p.lng }));
  if (s.points.length < 2) return null;
  s.id = safeId(s.id);
  s.mode = s.mode === 'line' ? 'line' : 'polygon';
  if (s.mode === 'polygon' && s.points.length < 3) s.mode = 'line';
  s.track = s.mode === 'line' && s.track === true;   // recorrido grabado (se lista aparte de las distancias)
  s.color = safeColor(s.color);
  s.name = String(s.name ?? 'Medición').slice(0, 200);
  s.date = String(s.date ?? '').slice(0, 40);
  s.note = String(s.note ?? '').slice(0, 2000);
  return s;
}
function sanitizePoi(p) {
  if (!p || !validLL(p)) return null;
  p.lat = +p.lat; p.lng = +p.lng;
  p.id = safeId(p.id);
  p.color = safeColor(p.color, POI_DEFAULT_COLOR);
  p.name = String(p.name ?? 'POI').slice(0, 200);
  p.note = String(p.note ?? '').slice(0, 2000);
  p.size = POI_SIZES[p.size] ? p.size : 'm';   // cada POI conserva su propio tamaño
  if (p.ref !== undefined && p.ref !== null && isFinite(+p.ref) && Math.abs(+p.ref) < 9000) p.ref = +p.ref; else delete p.ref;   // hito de altitud: altura real conocida (m)
  return p;
}

// ========== AJUSTES / UNIDADES / COORDENADAS ==========
const SETTINGS_KEY = 'medidor_settings';
const GPS_STEPS = [1, 2, 3, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];   // distancia mínima entre puntos al grabar (m)
const SAT_ZOOMS = ['auto', '16', '17', '18'];
const POI_SIZES = { s: 0.72, m: 1, l: 1.4 };   // chico / actual / grande
const DEFAULT_SETTINGS = { units: 'metric', coords: 'dec', gpsMaxAcc: 20, gpsMinStep: 3, satZoom: 'auto', poiSize: 'm', elevOffset: 0, elevRefId: '', elevPending: '', contour: 'c10', exportDest: 'downloads', snapAdj: true, dimAfter: 60, planoModo: 'simple', showScale: true, showRecip: true, profSmooth: true, poiParkBox: true, poiHitoBox: true, poiLblZoom: false, poiGroup: true, showMira: true };
let settings = { ...DEFAULT_SETTINGS };
function loadSettings() {
  try {
    const r = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
    if (r && typeof r === 'object') {
      if (r.units === 'metric' || r.units === 'imperial') settings.units = r.units;
      if (['dec', 'dms', 'utm', 'gk'].includes(r.coords)) settings.coords = r.coords;
      if ([5, 10, 20, 30, 50].includes(+r.gpsMaxAcc)) settings.gpsMaxAcc = +r.gpsMaxAcc;
      if (isFinite(+r.gpsMinStep) && +r.gpsMinStep >= 1 && +r.gpsMinStep <= 10000) settings.gpsMinStep = +r.gpsMinStep;
      if (SAT_ZOOMS.includes(String(r.satZoom))) settings.satZoom = String(r.satZoom);
      if (POI_SIZES[r.poiSize]) settings.poiSize = r.poiSize;
      if (CONTOUR_DENS[r.contour]) settings.contour = r.contour;
      if (r.exportDest === 'downloads' || r.exportDest === 'ask') settings.exportDest = r.exportDest;
      if (typeof r.snapAdj === 'boolean') settings.snapAdj = r.snapAdj;
      ['showScale', 'showRecip', 'profSmooth', 'poiParkBox', 'poiHitoBox', 'poiLblZoom', 'poiGroup', 'showMira'].forEach(k => { if (typeof r[k] === 'boolean') settings[k] = r[k]; });
      if (r.planoModo === 'simple' || r.planoModo === 'clasico') settings.planoModo = r.planoModo;
      if ([0, 30, 60, 120, 300].includes(r.dimAfter)) settings.dimAfter = r.dimAfter;
      if (isFinite(+r.elevOffset) && Math.abs(+r.elevOffset) <= 300) settings.elevOffset = +r.elevOffset;
      if (typeof r.elevRefId === 'string') settings.elevRefId = r.elevRefId.slice(0, 60);
      if (typeof r.elevPending === 'string') settings.elevPending = r.elevPending.slice(0, 60);
    }
  } catch (e) {}
}
function saveSettings() { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) {} }

const FT = 3.280839895, MI = 1609.344, ACRE = 4046.8564224, FT2 = 10.763910417;
const nf2 = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });
const nf0 = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });
const isImp = () => settings.units === 'imperial';
/** Distancia corta para etiquetas: 250 m / 1,20 km  ·  820 ft / 0,85 mi */
/** Velocidad en m/s → texto (km/h o mph); null = sin dato */
function fmtSpeed(v) {
  if (v === null || v === undefined || !isFinite(v)) return '—';
  if (v < 0.3) v = 0;            // por debajo de ~1 km/h es ruido del GPS
  return isImp() ? `${(v * 2.23694).toFixed(1)} mph` : `${(v * 3.6).toFixed(1)} km/h`;
}
function fmtLenShort(m) {
  if (isImp()) { const mi = m / MI; return mi >= 0.5 ? mi.toFixed(2) + ' mi' : Math.round(m * FT) + ' ft'; }
  return m >= 1000 ? (m / 1000).toFixed(2) + ' km' : Math.round(m) + ' m';
}
/** Largo de un lado (etiquetas de «Lados»): 1 decimal. 250,3 m / 1.20 km · 820.5 ft / 0.85 mi */
function fmtSideLen(m) {
  if (isImp()) { const mi = m / MI; return mi >= 0.5 ? mi.toFixed(2) + ' mi' : (m * FT).toFixed(1) + ' ft'; }
  return m >= 1000 ? (m / 1000).toFixed(2) + ' km' : m.toFixed(1) + ' m';
}
function fmtAcc(m) { return isImp() ? Math.round(m * FT) + ' ft' : Math.round(m) + ' m'; }
const lenMain = (m) => isImp() ? { v: m / MI, u: 'mi' } : { v: m / 1000, u: 'km' };
const lenSub = (m) => isImp() ? `${nf0.format(m * FT)} ft` : `${nf0.format(m)} m`;
const areaMain = (a) => isImp() ? { v: a / ACRE, u: 'ac' } : { v: a / 10000, u: 'ha' };
const areaSub = (a) => isImp() ? `${nf0.format(a * FT2)} ft²` : `${nf0.format(a)} m²`;

// Proyección Transversal de Mercator (serie de Krüger, WGS84)
function tmForward(lat, lng, lon0, k0, fe) {
  const a = 6378137, f = 1 / 298.257223563, n = f / (2 - f);
  const A = a / (1 + n) * (1 + n * n / 4 + n ** 4 / 64 + n ** 6 / 256);
  const al = [n / 2 - 2 * n ** 2 / 3 + 5 * n ** 3 / 16, 13 * n ** 2 / 48 - 3 * n ** 3 / 5, 61 * n ** 3 / 240];
  const phi = lat * Math.PI / 180, dl = (lng - lon0) * Math.PI / 180;
  const c = 2 * Math.sqrt(n) / (1 + n);
  const t = Math.sinh(Math.atanh(Math.sin(phi)) - c * Math.atanh(c * Math.sin(phi)));
  const xi0 = Math.atan2(t, Math.cos(dl));
  const eta0 = Math.asinh(Math.sin(dl) / Math.sqrt(t * t + Math.cos(dl) ** 2));
  let xi = xi0, eta = eta0;
  for (let j = 1; j <= 3; j++) {
    xi += al[j - 1] * Math.sin(2 * j * xi0) * Math.cosh(2 * j * eta0);
    eta += al[j - 1] * Math.cos(2 * j * xi0) * Math.sinh(2 * j * eta0);
  }
  return { E: fe + k0 * A * eta, N: k0 * A * xi, A };
}
function toUTM(lat, lng) {
  const zone = Math.min(60, Math.max(1, Math.floor((lng + 180) / 6) + 1));
  const r = tmForward(lat, lng, zone * 6 - 183, 0.9996, 500000);
  const N = r.N + (lat < 0 ? 10000000 : 0);
  const band = 'CDEFGHJKLMNPQRSTUVWXX'[Math.min(20, Math.max(0, Math.floor((lat + 80) / 8)))];
  return { zone, band, E: r.E, N };
}
function toGaussKruger(lat, lng) {
  const faja = Math.min(7, Math.max(1, Math.round((lng + 72) / 3) + 1));
  const r = tmForward(lat, lng, -72 + 3 * (faja - 1), 1, faja * 1000000 + 500000);
  return { faja, Y: r.E, X: r.N + r.A * Math.PI / 2 }; // origen de latitud en el polo sur
}
function dmsStr(v, pos, neg) {
  const h = v >= 0 ? pos : neg; v = Math.abs(v);
  let d = Math.floor(v), m = Math.floor((v - d) * 60), sec = Math.round((((v - d) * 60) - m) * 60 * 100) / 100;
  if (sec >= 60) { sec -= 60; m++; }
  if (m >= 60) { m -= 60; d++; }
  return `${d}°${String(m).padStart(2, '0')}'${sec.toFixed(2).padStart(5, '0')}"${h}`;
}
/** Coordenada en dos líneas, según el formato elegido */
function fmtCoordLines(lat, lng) {
  lat = +lat; lng = +lng;
  if (settings.coords === 'dms') return [dmsStr(lat, 'N', 'S'), dmsStr(lng, 'E', 'O')];
  if (settings.coords === 'utm') {
    const u = toUTM(lat, lng);
    return [`${u.zone}${u.band}  ${nf0.format(u.E).replace(/\./g, ' ')} E`, `${nf0.format(u.N).replace(/\./g, ' ')} N`];
  }
  if (settings.coords === 'gk') {
    const g = toGaussKruger(lat, lng);
    return [`X ${nf0.format(g.X).replace(/\./g, ' ')}`, `Y ${nf0.format(g.Y).replace(/\./g, ' ')} (faja ${g.faja})`];
  }
  return [lat.toFixed(6), lng.toFixed(6)];
}
function fmtCoord(lat, lng) {
  const l = fmtCoordLines(lat, lng);
  return settings.coords === 'dec' ? `${l[0]}, ${l[1]}` : `${l[0]}  ·  ${l[1]}`;
}

/** Escala del mapa: barra de hasta 100 px con un largo «redondo» (1, 2, 5 × 10ⁿ), en la unidad elegida en Ajustes */
function updateMapScale() {
  const box = document.getElementById('mapScale'), txt = document.getElementById('mapScaleTxt'), bar = document.getElementById('mapScaleBar');
  if (!box || !txt || !bar || !map) return;
  if (settings.showScale === false) { box.classList.remove('on'); return; }
  const MAXPX = 100, sz = map.getSize(), y = sz.y / 2;
  const m100 = map.distance(map.containerPointToLatLng([sz.x / 2 - MAXPX / 2, y]), map.containerPointToLatLng([sz.x / 2 + MAXPX / 2, y]));
  if (!(m100 > 0) || !isFinite(m100)) return;
  const nice = (v) => { const p = Math.pow(10, Math.floor(Math.log10(v))), f = v / p; return (f >= 5 ? 5 : f >= 2 ? 2 : 1) * p; };
  const put = (n, unit, meters) => { box.classList.add('on'); bar.style.width = Math.round(MAXPX * meters / m100) + 'px'; txt.textContent = `${n} ${unit}`; };
  if (isImp()) {
    const ft = m100 * FT;
    if (ft >= 5280) { const mi = nice(m100 / MI); put(mi, 'mi', mi * MI); return; }
    const n = nice(ft); put(n, 'ft', n / FT); return;
  }
  if (m100 >= 1000) { const km = nice(m100 / 1000); put(km, 'km', km * 1000); return; }
  const n = nice(m100); put(n, 'm', n);
}

/** Declinación en la tarjeta de rumbo: la de tu ubicación. Sin GPS, la del centro del mapa (mira).
 *  v2-455: la mira fija en el centro del mapa tiene su propia tarjeta (#miraCard), con las coordenadas y la declinación de ese punto */
const DECL_IC_MAP = '<svg class="dc-ic dc-mira" viewBox="0 0 16 16" fill="none" stroke="currentColor" role="img" aria-label="Centro del mapa"><circle cx="8" cy="8" r="5.2" stroke="#F5B800" stroke-width="1.5"/><path d="M8 .6v4.2M8 11.2v4.2M.6 8h4.2M11.2 8h4.2" stroke="#F5B800" stroke-width="1.4"/><circle cx="8" cy="8" r="1.15" fill="#F5B800" stroke="none"/></svg>';
const declNum = (d) => `${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(1).replace('.', ',')}°`;
let declLastHtml = '';
function updateMapDecl() {
  const el = document.getElementById('ccDecl');
  try { updateMiraCard(); } catch (e) {}
  if (!el || typeof map === 'undefined' || !map || typeof magneticDeclination !== 'function') return;
  const me = typeof userLL === 'function' ? userLL() : null, c = map.getCenter();
  const mapTxt = declNum(magneticDeclination(c.lat, c.lng)), meTxt = me ? declNum(magneticDeclination(me.lat, me.lng)) : '';
  // v2-477: la flecha azul («tu ubicación») encabeza la tarjeta; la mira aparece acá solo si no hay GPS y la declinación es la del centro del mapa
  const html = '<span class="cc-k">Decl.</span>' + (me ? `<span>${meTxt}</span>` : `<span class="dc-i">${DECL_IC_MAP}${mapTxt}</span>`);
  if (html === declLastHtml) return;
  declLastHtml = html; el.innerHTML = html;
}
let miraLastTxt = '';
function updateMiraCard() {
  const box = document.getElementById('miraTxt');
  if (!box || typeof map === 'undefined' || !map || typeof magneticDeclination !== 'function') return;
  const c = map.getCenter(), l = fmtCoordLines(c.lat, c.lng), d = declNum(magneticDeclination(c.lat, c.lng)), k = l.join('|') + d;
  try { updateMiraElev(); } catch (e) {}
  if (k === miraLastTxt) return;
  miraLastTxt = k;
  setTxt(box.children[0], l[0]); setTxt(box.children[1], l[1].replace(/ \(faja \d\)$/, ''));   // en Gauss-Krüger la faja ya es la primera cifra de Y
  setTxt(document.getElementById('miraDecl'), d);
}
(function () { let t = 0; const h = () => { if (typeof map !== 'undefined' && map && map.on) { map.on('move zoomend', updateMapDecl); updateMapDecl(); } else if (t++ < 100) setTimeout(h, 100); }; h(); })();

/** Refresca todo lo que muestra unidades o coordenadas */
/** Nombres de POI según el zoom (opción de Ajustes): lejos ninguno, al acercar van apareciendo */
function updatePoiLblZoom() {
  const on = settings.poiLblZoom === true;
  document.body.classList.toggle('poi-lbl-zoom', on);
  if (!on || typeof map === 'undefined' || !map || !map.getZoom) return;
  const z = map.getZoom();
  const op = Math.max(0, Math.min(1, (z - 13.5) / 2.5));   // 0 hasta zoom 13,5 · pleno desde 16
  document.body.style.setProperty('--poiLblOp', op.toFixed(2));
  document.body.classList.toggle('poi-lbl-none', op <= 0.02);
}
(function () { let t = 0; const h = () => { if (typeof map !== 'undefined' && map && map.on) { map.on('zoom zoomend', updatePoiLblZoom); updatePoiLblZoom(); } else if (t++ < 100) setTimeout(h, 100); }; h(); })();

function applySettings() {
  try {
    const b = document.body.classList;
    const hb = document.documentElement.classList;
    hb.toggle('no-scale', settings.showScale === false); hb.toggle('no-poi-park', settings.poiParkBox === false); hb.toggle('no-poi-hito', settings.poiHitoBox === false);
    b.toggle('no-scale', settings.showScale === false); b.toggle('no-poi-park', settings.poiParkBox === false); b.toggle('no-poi-hito', settings.poiHitoBox === false);
    if (typeof compassLastTxt !== 'undefined') { compassLastTxt = ''; try { renderCompass(); } catch (e) {} }
    try { updateNavLabel(); } catch (e) {}
    try { updatePoiLblZoom(); } catch (e) {}
    try { updateMapDecl(); } catch (e) {}
  } catch (e) {}
  try { updateMapScale(); } catch (e) {}
  try { if (points.length) redraw(); else updateMetrics(0, 0); } catch (e) {}
  try { updatePoiCenterCoords(); } catch (e) {}
  try { if (!document.getElementById('poiDrawer').classList.contains('hidden')) renderPoiList(); } catch (e) {}
  try {
    if (inspectItem) {
      const f = [inspectShowSegs, inspectShowBearings, inspectShowAngles, inspectShowCoords, inspectShowPoints];
      showMeasurementInfo(inspectItem);
      [inspectShowSegs, inspectShowBearings, inspectShowAngles, inspectShowCoords, inspectShowPoints] = f;
      updateInfoToggleUI();
      refreshInspectOverlays();
    }
  } catch (e) {}
}

function refreshSettingsUI() {
  document.querySelectorAll('.set-units').forEach(b => {
    const on = b.dataset.units === settings.units;
    b.className = 'set-units py-2 rounded-xl text-xs font-bold border ' +
      (on ? 'bg-emerald-600 text-white border-emerald-500' : 'bg-slate-800 text-slate-300 border-slate-600');
  });
  document.getElementById('setCoords').value = settings.coords;
  const c = map ? map.getCenter() : { lat: -38.95, lng: -68.06 };
  document.getElementById('setCoordsExample').textContent = 'Ej. centro del mapa: ' + fmtCoord(c.lat, c.lng);
  const ov = getDeclOverride();
  // v2-429: misma referencia que la etiqueta de la brújula: tu ubicación (GPS) y, si no hay, el centro del mapa
  const dl = (typeof userLL === 'function' && userLL()) || c;
  const est = (() => { const o = ov; setDeclOverride(null); const v = magneticDeclination(dl.lat, dl.lng); if (o !== null) setDeclOverride(o); return v; })();
  // El teclado numérico del iPhone no tiene signo: se escribe el valor y se elige Este (+) u Oeste (−)
  if (ov !== null) declSign = ov < 0 ? -1 : 1;
  else declSign = est < 0 ? -1 : 1;          // por defecto, el sentido de la declinación calculada para el lugar
  document.getElementById('setDecl').value = ov === null ? '' : (ov < 0 ? '−' : '+') + String(Math.abs(ov)).replace('.', ',');
  document.getElementById('setDecl').placeholder = `Auto: ${Math.abs(est).toFixed(1).replace('.', ',')}° ${est < 0 ? 'O' : 'E'}`;
  updateDeclSignUI();
  const dmEl = document.getElementById('setDeclMap'); if (dmEl) dmEl.textContent = fmtDecl(magneticDeclination(c.lat, c.lng)) + (ov !== null ? ' (valor manual en uso)' : '');
  document.getElementById('setDeclHint').textContent = ov === null
    ? (typeof wmmDeclination === 'function'
      ? `Calculada con el modelo WMM2025 (NOAA/BGS): ${fmtDecl(est)}. Precisión típica de medio grado; vale hasta fines de 2029. Si tenés el valor medido del lugar, escribilo y elegí Este u Oeste.`
      : `Usando estimación aproximada: ${fmtDecl(est)} (puede tener varios grados de error). Escribí el valor real del lugar (NOAA/NCEI) y elegí Este u Oeste.`)
    : `Valor manual en uso: ${fmtDecl(ov)}. ${typeof wmmDeclination === 'function' ? 'El modelo WMM2025' : 'La estimación'} aquí daría ${fmtDecl(est)}.`;
  const accSel = document.getElementById('setGpsAcc'), stepSel = document.getElementById('setGpsStep');
  const u = (m) => isImp() ? `${Math.round(m * FT).toLocaleString('es-AR')} ft` : `${m.toLocaleString('es-AR')} m`;
  accSel.innerHTML = [5, 10, 20, 30, 50].map(v => `<option value="${v}">±${u(v)}</option>`).join('');
  stepSel.innerHTML = GPS_STEPS.map(v => `<option value="${v}">${u(v)}</option>`).join('');
  accSel.value = String(settings.gpsMaxAcc);
  if (!GPS_STEPS.includes(+settings.gpsMinStep)) stepSel.insertAdjacentHTML('beforeend', `<option value="${settings.gpsMinStep}">${u(settings.gpsMinStep)}</option>`);
  stepSel.value = String(settings.gpsMinStep);
  syncTrackStep();
  const sz = document.getElementById('setSatZoom'); if (sz) sz.value = settings.satZoom;
  const cd = document.getElementById('setContour'); if (cd) cd.value = settings.contour;
  const xd = document.getElementById('setExportDest'); if (xd) xd.value = settings.exportDest === 'ask' ? 'ask' : 'downloads';
  const sn = document.getElementById('setSnap'); if (sn) sn.value = settings.snapAdj === false ? 'off' : 'on';
  [['setShowScale','showScale'],['setShowRecip','showRecip'],['setProfSmooth','profSmooth'],['setPoiPark','poiParkBox'],['setPoiHito','poiHitoBox'],['setPoiLblZoom','poiLblZoom'],['setPoiGroup','poiGroup'],['setShowMira','showMira']].forEach(([id,k]) => { const e = document.getElementById(id); if (e) e.value = settings[k] === false ? 'off' : 'on'; });
  const dm = document.getElementById('setDim'); if (dm) dm.value = String(settings.dimAfter);
  const st = document.getElementById('setSatStatus'); if (st) st.textContent = satStatusText();
}
let declSign = -1;
const fmtDecl = (v) => `${declNum(v)} (${v < 0 ? 'Oeste' : 'Este'})`;
function updateDeclSignUI() {
  const manual = getDeclOverride() !== null;
  // Modo automático: se colorea "Auto". Modo manual: se colorea Este (+) u Oeste (−).
  document.querySelectorAll('.set-decl-sign').forEach(b => {
    const on = manual && +b.dataset.declSign === declSign;
    b.className = 'set-decl-sign px-2.5 py-2 rounded-xl text-xs font-bold border ' +
      (on ? 'bg-emerald-600 text-white border-emerald-500' : 'bg-slate-800 text-slate-300 border-slate-600');
  });
  const auto = document.getElementById('setDeclAuto');
  if (auto) auto.className = 'px-3 py-2 rounded-xl text-xs font-semibold border ' +
    (!manual ? 'bg-emerald-600 text-white border-emerald-500' : 'bg-slate-800 text-slate-200 border-slate-600');
}
/** Aplica lo escrito en el campo de declinación junto con el sentido elegido (Este +, Oeste −) */
function applyDeclInput() {
  const input = document.getElementById('setDecl');
  let t = input.value.trim().replace(',', '.').replace('−', '-');
  if (t === '' || t === '+' || t === '-') { setDeclOverride(null); refreshSettingsUI(); applySettings(); return; }
  if (t[0] === '-') declSign = -1;           // con teclado externo también se acepta el signo
  else if (t[0] === '+') declSign = 1;
  let v = parseFloat(t.replace(/^[-+]/, ''));
  v = declSign * Math.abs(v);
  if (!Number.isFinite(v) || Math.abs(v) > 40) {
    toast({ type: 'error', title: 'Valor inválido', message: 'Ingresá un número entre 0 y 40 y elegí Este u Oeste.' });
    return refreshSettingsUI();
  }
  setDeclOverride(v);
  refreshSettingsUI(); applySettings();
}
function openSettings() { const sv = document.getElementById('setVersion'); if (sv) sv.textContent = APP_VERSION.replace(/^\d{4}\.\d{2}\.\d{2}-/, ''); refreshSettingsUI(); refreshBackupUI(); refreshTileInfo(); document.getElementById('settingsModal').classList.remove('hidden'); }
function closeSettings() { document.getElementById('settingsModal').classList.add('hidden'); }
function initSettingsUI() {
  document.getElementById('settingsBtn').onclick = openSettings;
  document.getElementById('closeSettingsBtn').onclick = closeSettings;
  // Ajustes en menús desplegables: se abre uno por vez y queda arriba, descontando el encabezado fijo
  const accs = Array.from(document.querySelectorAll('#settingsModal .set-acc'));
  accs.forEach(d => d.addEventListener('toggle', () => {
    if (!d.open) return;
    accs.forEach(o => { if (o !== d) o.open = false; });
    const box = document.getElementById('settingsModal').firstElementChild, st = document.getElementById('setSticky');
    if (!box) return;
    setTimeout(() => {
      const top = d.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - (st ? st.offsetHeight : 0) - 8;
      box.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }, 60);
  }));
  document.getElementById('settingsModal').onclick = (e) => { if (e.target.id === 'settingsModal') closeSettings(); };
  document.querySelectorAll('.set-units').forEach(b => b.onclick = () => {
    settings.units = b.dataset.units; saveSettings(); refreshSettingsUI(); applySettings();
  });
  document.getElementById('setCoords').onchange = (e) => {
    settings.coords = e.target.value; saveSettings(); refreshSettingsUI(); applySettings();
  };
  document.getElementById('setDecl').onchange = applyDeclInput;
  document.querySelectorAll('.set-decl-sign').forEach(b => b.onclick = () => {
    declSign = +b.dataset.declSign;
    const inp = document.getElementById('setDecl');
    const cur = inp.value.trim().replace(/^[-−+]/, '');
    if (cur !== '') { inp.value = (declSign < 0 ? '−' : '+') + cur; applyDeclInput(); }   // cambia el signo del número ya escrito
    else { inp.value = declSign < 0 ? '−' : '+'; inp.focus(); updateDeclSignUI(); }   // campo vacío: queda el signo elegido, falta el número
  });
  document.getElementById('setDeclAuto').onclick = () => { setDeclOverride(null); refreshSettingsUI(); applySettings(); };
  // Altitud: la única calibración es un POI «hito de altitud» (se crea desde un POI nuevo); acá solo se muestra el estado
  const refreshElevUI = () => {
    const o = +settings.elevOffset || 0;
    const hito = settings.elevRefId && pois.find(q => q.id === settings.elevRefId && typeof q.ref === 'number');
    const pend = settings.elevPending && pois.find(q => q.id === settings.elevPending);
    document.getElementById('setElevHint').textContent = (hito
      ? `Hito activo: «${hito.name}» (${hito.ref} m). Corrección ${o > 0 ? '+' : ''}${o} m sobre las alturas del modelo${o === 0 ? ' (el modelo ya coincide con el hito)' : ''}.`
      : 'Sin hito de altitud: se muestran las alturas del modelo tal cual.')
      + (pend ? ` ⚠ Falta aplicar «${pend.name}»: se hará solo cuando haya conexión.` : '');
    const on = !!hito;   // (antes dependía de que la corrección fuera distinta de 0: con corrección 0 el hito activo parecía no existir)
    document.getElementById('setHitoGo').classList.toggle('hidden', !on);
    document.getElementById('setHitoDel').classList.toggle('hidden', !on);
    document.getElementById('setHitoNew').textContent = on ? 'Crear otro hito de altitud' : 'Crear hito de altitud';
  };
  window.MVrefreshElev = refreshElevUI;
  refreshElevUI();
  document.getElementById('setHitoNew').onclick = () => {
    if (navPoi) return toast({ type: 'info', title: 'Estás navegando', message: 'Detené la navegación antes de crear un hito.', duration: 3000 });
    if (hasPendingWork()) return toast({ type: 'info', title: 'Medición en curso', message: 'Guardala o cancelala antes de crear un hito.', duration: 3000 });
    closeSettings();
    if (typeof hideMeasurementInfo === 'function') hideMeasurementInfo();
    if (document.getElementById('viewMedirBtn').getAttribute('aria-pressed') !== 'true') document.getElementById('viewMedirBtn').click();
    if (!poiMode) document.getElementById('modePoiBtn').click();
    { const hr = document.getElementById('editPoiHito'); if (hr) { hr.checked = true; hr.dispatchEvent(new Event('change', { bubbles: true })); } }   // el panel «Ubicar POI» queda en «Hito de altitud»
    toast({ type: 'info', title: 'Hito de altitud', message: 'Poné la mira justo en el punto de altura conocida y tocá [+] para ubicarlo.', duration: 7000 });
  };
  document.getElementById('setHitoGo').onclick = () => { const h = pois.find(q => q.id === settings.elevRefId); if (h) { closeSettings(); map.flyTo([h.lat, h.lng], Math.max(map.getZoom(), 17), { duration: 0.8 }); } };
  document.getElementById('setHitoDel').onclick = async () => {
    const h = pois.find(q => q.id === settings.elevRefId); if (!h) return;
    const ok = await confirmToast({ title: '¿Quitar el hito de altitud?', message: `Se elimina el POI «${h.name}» y las alturas vuelven a las del modelo.`, confirmLabel: 'Quitar hito', danger: true });
    if (ok) deletePoi(h.id);
  };
  document.getElementById('setGpsAcc').onchange = (e) => { settings.gpsMaxAcc = +e.target.value; saveSettings(); };
  document.getElementById('setGpsStep').onchange = (e) => { settings.gpsMinStep = +e.target.value; saveSettings(); syncTrackStep(); };
  document.getElementById('setDim').onchange = (e) => { settings.dimAfter = +e.target.value; saveSettings(); dimReset(); };
  document.getElementById('setExportDest').onchange = (e) => { settings.exportDest = e.target.value === 'ask' ? 'ask' : 'downloads'; saveSettings(); };
  [['setShowScale','showScale'],['setShowRecip','showRecip'],['setProfSmooth','profSmooth'],['setPoiPark','poiParkBox'],['setPoiHito','poiHitoBox'],['setPoiLblZoom','poiLblZoom'],['setPoiGroup','poiGroup'],['setShowMira','showMira']].forEach(([id,k]) => { const e = document.getElementById(id); if (e) e.onchange = () => { settings[k] = e.value !== 'off'; saveSettings(); applySettings(); }; });
  document.getElementById('setSnap').onchange = (e) => { settings.snapAdj = e.target.value !== 'off'; saveSettings(); };
  document.getElementById('setContour').onchange = (e) => {
    if (CONTOUR_DENS[e.target.value]) settings.contour = e.target.value;
    saveSettings();
    if (inspectShowContours) { inspectShowContours = false; clearContours(); updateInfoToggleUI(); }   // se vuelven a pedir con la densidad nueva
  };
  document.getElementById('setSatZoom').onchange = (e) => {
    settings.satZoom = e.target.value; saveSettings();
    if (currentTiles === 'esri' && map && tileLayer) { map.removeLayer(tileLayer); tileLayer = makeTileLayer(tiles.esri).addTo(map); }
  };
  const sTips = document.getElementById('setTipsReset');
  if (sTips) sTips.onclick = () => { resetTips(); toast({ type: 'success', title: 'Avisos restablecidos', message: 'Vuelven a mostrarse los avisos que habías ocultado.', duration: 2500 }); };
  document.getElementById('setReset').onclick = () => {
    settings = { ...DEFAULT_SETTINGS }; saveSettings(); setDeclOverride(null);
    refreshSettingsUI(); applySettings();
    toast({ type: 'success', title: 'Ajustes restablecidos', duration: 1800 });
  };
}

// ========== BORRADOR AUTOMÁTICO ==========
const DRAFT_KEY = 'medidor_draft';
let draftTimer = null;
let draftPending = false; // mientras se decide si recuperar, no se toca el borrador guardado
function readDraft() {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
    if (!d || !Array.isArray(d.points)) return null;
    const pts = d.points.filter(p => p && Number.isFinite(+p.lat) && Number.isFinite(+p.lng) && Math.abs(+p.lat) <= 90 && Math.abs(+p.lng) <= 180)
                        .map(p => ({ lat: +p.lat, lng: +p.lng }));
    if (pts.length < 2) return null;
    return { points: pts, mode: d.mode === 'line' ? 'line' : 'polygon', color: safeColor(d.color), editingId: d.editingId || null, ts: +d.ts || 0 };
  } catch (e) { return null; }
}
function saveDraft() {
  draftTimer = null;
  if (draftPending) return;
  try {
    if (isLocked || poiMode) return; // no pisar el borrador mientras se consulta o se cargan POI
    if (points.length < 2) { localStorage.removeItem(DRAFT_KEY); return; }
    localStorage.setItem(DRAFT_KEY, JSON.stringify({
      points: points.map(p => ({ lat: p.lat, lng: p.lng })),
      mode, color: themeColor, editingId: editingId || null, ts: Date.now()
    }));
  } catch (e) {}
}
function scheduleDraftSave() {
  if (draftPending) return;
  clearTimeout(draftTimer);
  draftTimer = setTimeout(saveDraft, 600);
}
function clearDraft() {
  clearTimeout(draftTimer); draftTimer = null;
  try { localStorage.removeItem(DRAFT_KEY); } catch (e) {}
}
function agoText(ts) {
  if (!ts) return '';
  const min = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (min < 1) return 'hace un momento';
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} días`;
}
function restoreDraft(d) {
  const item = d.editingId ? saved.find(s => s.id === d.editingId) : null;
  if (item) { editingId = item.id; editMetaFor = null; removeLockedLayer(item.id); } else { editingId = null; }
  isLocked = false;
  setDrawingActive(true);
  updateLockUI();
  setMode(d.mode);
  themeColor = d.color;
  document.documentElement.style.setProperty('--theme-color', themeColor);
  applyLabelTint(themeColor);
  document.querySelectorAll('.color-swatch').forEach(b => b.classList.toggle('active', b.dataset.color === themeColor));
  points = d.points.map(p => L.latLng(p.lat, p.lng));
  rebuildMarkers();
  redraw();
  resetHistory();
  pushHistory();
  map.fitBounds(L.latLngBounds(points.map(p => [p.lat, p.lng])), { padding: [60, 60], maxZoom: 18 });
}
function checkDraft() {
  const d = readDraft();
  if (!d) { draftPending = false; clearDraft(); return; }
  draftPending = true;
  const item = d.editingId ? saved.find(s => s.id === d.editingId) : null;
  const kind = d.mode === 'polygon' ? 'superficie' : 'distancia';
  document.getElementById('draftModalText').textContent =
    `Quedó una medición de ${kind} con ${d.points.length} puntos ${agoText(d.ts)}` +
    (item ? `, editando "${item.name}"` : '') + '. ¿Querés recuperarla?';
  const modal = document.getElementById('draftModal');
  modal.classList.remove('hidden');
  document.getElementById('draftRestoreBtn').onclick = () => {
    modal.classList.add('hidden');
    draftPending = false;
    restoreDraft(d);
    toast({ type: 'success', title: 'Medición recuperada', message: 'Revisala y tocá Guardar cuando termines.', duration: 3000 });
  };
  document.getElementById('draftDiscardBtn').onclick = () => {
    modal.classList.add('hidden');
    draftPending = false;
    clearDraft();
  };
}
// iOS puede descartar la pestaña al pasar a segundo plano: guardar en ese momento
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { clearTimeout(draftTimer); saveDraft(); } });
window.addEventListener('pagehide', () => { clearTimeout(draftTimer); saveDraft(); });

// ========== ICONS ==========
function vertexIcon(dr = false, locked = false, selected = false) {
  let cls = 'vertex-marker';
  if (dr) cls += ' dragging';
  else if (locked) cls += ' locked';
  else if (gpsWatchId !== null) cls += ' recording';
  const recording = !dr && !locked && gpsWatchId !== null;
  const sel = selected && !dr;
  if (sel) cls += ' selected';
  return L.divIcon({
    className: cls,
    iconSize: dr ? [64, 64] : (sel ? [40, 40] : (recording ? [10, 10] : [22, 22])),
    iconAnchor: dr ? [32, 32] : (sel ? [20, 20] : (recording ? [5, 5] : [11, 11]))
  });
}

// ========== BORRAR UN PUNTO (tocar para seleccionar → botón "Borrar punto") ==========
let selectedVertex = -1;
let dragOrig = null, dragT0 = 0, dragTravel = 0, dragClient0 = null;
const TAP_MAX_PX = 6, TAP_MAX_MS = 450;
const minPointsFor = () => mode === 'polygon' ? 3 : 2;
function canSelectVertex() {
  if (isLocked || poiMode || appView === 'ver') return false;
  // Recorrido grabado (detenido o en pausa, sin guardar): se pueden borrar puntos; mientras graba, no
  if (trackMode) return gpsWatchId === null && points.length > 0;
  return drawingActive;
}
function positionVertexBtn() {
  const btn = document.getElementById('vertexDelBtn');
  if (!btn) return;
  if (selectedVertex < 0 || !points[selectedVertex]) { btn.classList.add('hidden'); return; }
  const rect = map.getContainer().getBoundingClientRect();
  const pt = map.latLngToContainerPoint(points[selectedVertex]);
  const x = Math.min(window.innerWidth - 80, Math.max(80, rect.left + pt.x));
  let y = rect.top + pt.y - 56;                  // arriba del punto
  if (y < 200) y = rect.top + pt.y + OFFSET + 30 + 34 + 8;   // si queda bajo la barra superior: debajo de la etiqueta «Mover» (que ocupa de OFFSET+30 a OFFSET+64 px bajo el punto), sin pisarla
  btn.style.left = x + 'px';
  btn.style.top = y + 'px';
  btn.classList.remove('hidden');
  const tooFew = points.length <= minPointsFor();
  btn.classList.toggle('opacity-60', tooFew);
}
let vertexSelT = 0;
function selectVertex(idx) {
  if (selectedVertex !== idx) vertexSelT = Date.now();
  selectedVertex = idx;
  markers.forEach((m, i) => m.setIcon(vertexIcon(false, isLocked, i === idx)));
  try { updateEndBadges(); } catch (e) {}
  positionVertexBtn();
  try { updatePinnedHandle(); } catch (e) {}
}
function deselectVertex() {
  if (selectedVertex < 0) return;
  selectedVertex = -1;
  // si hay un arrastre en curso, el punto arrastrado conserva su ícono de arrastre
  markers.forEach((m, i) => m.setIcon(vertexIcon(dragging && i === dragIndex, isLocked, false)));
  try { updateEndBadges(); } catch (e) {}
  positionVertexBtn();
  try { updatePinnedHandle(); } catch (e) {}
}
function deleteSelectedVertex() {
  const idx = selectedVertex;
  if (idx < 0 || !points[idx] || !canSelectVertex()) return;
  if (points.length <= minPointsFor()) {
    toast({ type: 'warning', title: mode === 'polygon' ? 'Mínimo 3 puntos' : 'Mínimo 2 puntos', message: mode === 'polygon' ? 'Una superficie necesita al menos 3 puntos.' : 'Una distancia necesita al menos 2 puntos.', duration: 2200 });
    return;
  }
  points.splice(idx, 1);
  rebuildMarkers();          // también quita la selección
  redraw();
  pushHistory();
  updateClearBtnState();
  toast({ type: 'info', title: 'Punto borrado', message: 'Podés recuperarlo con Deshacer.', duration: 1600 });
}
const midIcon = L.divIcon({ className: 'midpoint-marker', iconSize: [18, 18], iconAnchor: [9, 9] });
const touchIcon = L.divIcon({ className: 'touch-dot', html: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2v20M2 12h20M12 2l-3.5 3.5M12 2l3.5 3.5M12 22l-3.5-3.5M12 22l3.5-3.5M2 12l3.5-3.5M2 12l3.5 3.5M22 12l-3.5-3.5M22 12l-3.5 3.5"/></svg>', iconSize: [28, 28], iconAnchor: [14, 14] });   // icono «mover» dentro del aro de la manija
const kinkIcon = L.divIcon({ className: 'kink-marker', iconSize: [22, 22], iconAnchor: [11, 11] });

// ========== TOASTS ==========
// Avisos informativos / consejos: se les puede tildar «No volver a mostrar». Los de advertencia, error, confirmación y peligro no (siempre salen).
const TIP_RE = /^(Escala|Pendientes y ángulos|Modo POI|Modo recorrido|Medición en pausa|Grabación en pausa|Recorrido detenido|Nueva medición|Hito de altitud|Centrando mapa|Edición activa|Brújula (lista|asentándose|imprecisa)|Navegando|Un punto cada|Grabando: un punto cada|Queda como recorrido|Pegá manualmente|Buscando ubicación|Medición recuperada)/;
const TIPS_KEY = 'medidor_avisos_off';
let tipsOff = null;
function loadTipsOff() { if (tipsOff) return tipsOff; try { tipsOff = new Set(JSON.parse(localStorage.getItem(TIPS_KEY)) || []); } catch (e) { tipsOff = new Set(); } return tipsOff; }
function saveTipsOff() { try { localStorage.setItem(TIPS_KEY, JSON.stringify([...tipsOff])); } catch (e) {} }
const tipKey = (title) => String(title).replace(/[0-9.,]+/g, '#').replace(/\s+/g, ' ').trim().slice(0, 60);
function resetTips() { tipsOff = new Set(); saveTipsOff(); }
/** Avisos breves: los de confirmación (guardado, borrado, copiado…) quedan en una línea y 1,5 s; los demás se acortan y su duración sale del largo del texto.
 *  Los instructivos (los que se pueden tildar «No volver a mostrar») no se tocan. */
const TOAST_MSG = {   // título → mensaje corto (''= sin mensaje)
  'Estás navegando': 'Detenela primero.', 'Punto borrado': '', 'Medición cancelada': '', 'Calibración quitada': '', 'Referencia quitada': '', 'Navegación cancelada': '', 'Medición en curso': 'Guardala o cancelala primero.', 'Valor inválido': 'Número de 0 a 40 y Este/Oeste.',
  'Sin coordenadas': 'No parece una coordenada.', 'Ya estás aquí': '', 'Falta la altura real': 'Escribila en metros.', 'Faltan alturas': 'Sin conexión.',
  'No se pudo guardar': 'Almacenamiento lleno.', 'No se pudo leer el portapapeles': 'Pegá a mano en el campo.', 'Nada para exportar': '', 'Sin superficies': '',
  'Sin planos': '', 'No hay datos': '', 'Error al importar': 'Archivo no válido.', 'Error al importar planos': 'Archivo no válido.', 'Archivo demasiado grande': 'Máximo 25 MB.',
  'Sensor no disponible': 'Se usará el GPS.', 'Sin permiso del sensor': 'Rumbo por GPS al moverte.', 'Señal GPS débil': 'Sigue grabando.',
  'Se perdió un tramo': 'Pantalla apagada: se unió en línea recta.', 'Datos dañados': 'Hay copia de respaldo.', 'Hay algo sin terminar': 'Guardalo o descartalo primero.',
  'Muy pocos puntos': '', 'Mínimo 3 puntos': '', 'Mínimo 2 puntos': '', 'Grabación en curso': 'Detenela primero.', 'Medición bloqueada': 'Tocá Editar.',
  'GPS no disponible': 'Sin geolocalización.', 'Referencia SIN aplicar': 'Sin conexión: siguen las alturas anteriores.'
};
const TOAST_KEEP_MSG = /^(Importado|Exportado|Ruta guardada|Anillo guardado|Exportado a CAD|Planos importados|Alturas calibradas|Mosaicos borrados|Ruta sin guardar recuperada)/;   // el dato del mensaje importa
function briefToast(o) {
  const t = String(o.title || '');
  if (o.actions && o.actions.length) return o;
  if (TIP_RE.test(t) || !t || o.duration === 0 || /^Actualización incompleta/.test(t)) return o;
  if (Object.prototype.hasOwnProperty.call(TOAST_MSG, t)) o.message = TOAST_MSG[t];
  else if (/^Referencia sin aplicar/.test(t)) o.message = 'El modelo difiere del hito.';
  else if (o.type === 'success' && !TOAST_KEEP_MSG.test(t)) o.message = '';
  const len = t.length + String(o.message || '').length;
  const cap = Math.min(5000, Math.max(1400, 1000 + len * 40)) + (o.type === 'error' ? 1500 : 0);
  o.duration = o.type === 'success' && !o.message ? Math.min(o.duration || 3500, 1500) : Math.min(o.duration || 3500, cap);
  return o;
}
/** Último toque en pantalla: los avisos de una línea aparecen junto a donde pasó el hecho (donde tocaste, o sobre el POI), no abajo de todo */
let lastTapXY = null;
document.addEventListener('pointerup', e => { lastTapXY = { x: e.clientX, y: e.clientY, t: Date.now() }; }, true);
function toastAnchor(at) {
  try {
    if (at && typeof at.lat === 'number' && map) { const p = map.latLngToContainerPoint([at.lat, at.lng]), r = map.getContainer().getBoundingClientRect(); if (p.x >= 0 && p.y >= 0 && p.x <= r.width && p.y <= r.height) return { x: r.left + p.x, y: r.top + p.y - 24 }; }
    if (lastTapXY && Date.now() - lastTapXY.t < 2500) return { x: lastTapXY.x, y: lastTapXY.y };
  } catch (e) {}
  // v2-398: sin toque reciente (aviso del GPS, de un temporizador…): sobre el centro del mapa, donde está la mirada, y no abajo del todo
  return { x: window.innerWidth / 2, y: Math.round(window.innerHeight * 0.42), center: true };
}
function toast(opts) {
  const atRef = opts && opts.at;
  let { type = 'info', title = '', message = '', duration = 3500, actions = [], autoClose = false } = briefToast(Object.assign({}, opts));
  const container = document.getElementById('toastContainer');
  const canHide = !actions.length && !!message && TIP_RE.test(String(title));   // v2-398: la casilla «No volver a mostrar» es solo de los avisos instructivos (con texto); una confirmación de una línea no la lleva
  const tk = canHide ? tipKey(title) : '';
  if (canHide && loadTipsOff().has(tk)) return document.createElement('div');   // ya pidió no verlo más
  if (!actions.length) {
    [...container.children].forEach(c => { if (!c.classList.contains('toast-act')) c.remove(); });   // un aviso común no tapa uno con botones (elegir app de ruta, guardar el punto buscado…)
  }
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  const iconName = { success: 'check-circle-2', warning: 'alert-triangle', error: 'alert-circle', info: 'info' }[type] || 'info';
  const icon = document.createElement('i');
  icon.setAttribute('data-lucide', iconName);
  icon.className = 'toast-icon';
  el.appendChild(icon);
  const body = document.createElement('div');
  body.className = 'toast-body';
  if (title) {
    const t = document.createElement('div');
    t.className = 'toast-title';
    t.textContent = title;
    body.appendChild(t);
  }
  if (message) {
    const m = document.createElement('div');
    m.textContent = message;
    body.appendChild(m);
  }
  if (actions.length) {
    const wrap = document.createElement('div');
    wrap.className = 'toast-actions';
    actions.forEach(a => {
      const btn = document.createElement('button');
      if (a.close || /^cancelar$/i.test(String(a.label).trim())) {   // «Cancelar» = el mismo botón de cerrar de toda la app, arriba a la derecha del aviso
        const xb = document.createElement('button'); xb.type = 'button'; xb.className = 'x-close toast-xc';
        xb.setAttribute('aria-label', a.label); xb.title = a.label;
        xb.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19"/></svg>';
        xb.onclick = () => { dismissToast(el); a.onClick && a.onClick(); };
        el._xBtn = xb; return;
      }
      btn.className = `toast-btn ${a.style === 'danger' ? 'toast-btn-danger' : a.style === 'secondary' ? 'toast-btn-secondary' : 'toast-btn-primary'}${a.cls ? ' ' + a.cls : ''}`;
      if (a.svg) { btn.innerHTML = `<span class="toast-ico">${a.svg}</span>`; btn.appendChild(document.createTextNode(a.label)); } else if (a.icon) { btn.innerHTML = `<span class="toast-ico"><i data-lucide="${a.icon}"></i></span>`; btn.appendChild(document.createTextNode(a.label)); } else btn.textContent = a.label;
      btn.onclick = () => { dismissToast(el); a.onClick && a.onClick(); };
      wrap.appendChild(btn);
    });
    if (wrap.children.length) body.appendChild(wrap);
    el.classList.add('toast-act');   // clase propia (no :has, que los iPhone viejos no entienden): los botones deben poder tocarse
  }
  if (canHide) {
    const lab = document.createElement('label'); lab.className = 'toast-hide';
    const cb = document.createElement('input'); cb.type = 'checkbox';
    const sp = document.createElement('span'); sp.textContent = 'No volver a mostrar este aviso';
    lab.appendChild(cb); lab.appendChild(sp); body.appendChild(lab);
    cb.onchange = () => { if (cb.checked) { loadTipsOff().add(tk); saveTipsOff(); } else { loadTipsOff().delete(tk); saveTipsOff(); } clearTimeout(el._t); if (cb.checked) setTimeout(() => dismissToast(el), 700); };
    el.classList.add('toast-tip');
    duration = Math.max(duration, 5000);
  }
  el.appendChild(body);
  if (el._xBtn) { el.classList.add('toast-hasx'); el.appendChild(el._xBtn); }
  container.appendChild(el);
  lucide.createIcons();
  if (!actions.length && !canHide && duration > 0 && String(message).length <= 90) {   // v2-398 (los textos largos van abajo, ancho completo): todo aviso breve (con o sin texto debajo del título) sale junto al lugar del hecho, con el mismo formato
    const an = toastAnchor(atRef);
    if (an) {
      el.classList.add('toast-at'); if (message) el.classList.add('toast-at-msg');
      const w = el.offsetWidth, h = el.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
      let y = an.center ? an.y - h / 2 : an.y - h - 22; if (!an.center && y < 70) y = an.y + 30;
      y = Math.min(Math.max(y, 8), vh - h - 8);
      el.style.left = Math.round(Math.min(Math.max(an.x - w / 2, 8), vw - w - 8)) + 'px';
      el.style.top = Math.round(y) + 'px';
    }
  }
  if (duration > 0 && (!actions.length || autoClose)) el._t = setTimeout(() => dismissToast(el), duration);
  return el;
}
function dismissToast(el) {
  if (!el || !el.parentNode) return;
  el.classList.add('leaving');
  setTimeout(() => el.remove(), 200);
}
/** Confirmación única para BORRAR algo (mediciones, POI, rutas, anillos, planos): mismo título, texto y botón con tacho en toda la app */
function confirmDelete(what) {
  return confirmToast({ title: 'Confirmar borrar', message: 'Se va a borrar ' + what + '. No se puede deshacer.', confirmLabel: 'Borrar', confirmIcon: 'trash-2', danger: true });
}
window.confirmDelete = confirmDelete;

function confirmToast({ title, message = '', confirmLabel = 'Confirmar', cancelLabel = 'Cancelar', danger = false, confirmIcon = '' }) {
  return new Promise(resolve => {
    let resolved = false;
    const done = (v) => { if (!resolved) { resolved = true; resolve(v); } };
    const el = toast({ type: danger ? 'warning' : 'info', title, message, duration: 0,
      actions: [
        { label: cancelLabel, style: 'secondary', onClick: () => done(false) },
        { label: confirmLabel, style: danger ? 'danger' : 'primary', icon: confirmIcon || undefined, onClick: () => done(true) }
      ]
    });
    if (el) {
      el.style.position = 'fixed';
      el.style.left = '10px';
      el.style.right = '10px';
      el.style.bottom = 'calc(env(safe-area-inset-bottom, 0px) + 10px)';   // mismo lugar que el resto de los avisos
      el.style.zIndex = '90';
      el.style.width = 'auto'; el.style.boxSizing = 'border-box';   // con left+right fijos, width:100% se salía por la derecha
      document.body.appendChild(el);
    }
    setTimeout(() => done(false), 20000);
  });
}

/* v2-497: toque de vibración. Android: navigator.vibrate. iPhone: Safari no lo tiene, pero su interruptor nativo (input switch, iOS 18+) da un toque al cambiar; se usa uno oculto.
   En el iPhone depende de que Safari lo acepte en ese momento (pide un toque reciente de la persona), así que puede no sentirse siempre. */
let tickEl = null;
function tick(ms) {
  try {
    if (navigator.vibrate) { navigator.vibrate(ms || 12); return; }
    if (!('switch' in HTMLInputElement.prototype)) return;
    if (!tickEl) {
      tickEl = document.createElement('label'); tickEl.setAttribute('aria-hidden', 'true'); tickEl.style.display = 'none';
      const i = document.createElement('input'); i.type = 'checkbox'; i.setAttribute('switch', ''); i.tabIndex = -1; tickEl.appendChild(i);
      tickEl.addEventListener('click', (e) => e.stopPropagation()); document.body.appendChild(tickEl);
    }
    tickEl.click();
  } catch (e) {}
}
