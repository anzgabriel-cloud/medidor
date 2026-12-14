/* Medidor de Terrenos - Lógica principal
   Reorganizado: estado, helpers, UI, mapa, mediciones, POIs, GPS, persistencia
*/

lucide.createIcons();

// ========== STATE ==========
let map, tileLayer;
let mode = 'polygon';
let themeColor = '#00ff66';

/** Color de texto legible: los colores muy oscuros (negro) se muestran en blanco */
function labelLuminance(color) {
  const hex = String(color || '#00ff66').replace('#', '');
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
function labelTextColor(color) {
  return labelLuminance(color).lum < 0.22 ? '#ffffff' : (color || '#00ff66');
}
function applyLabelTint(color, inspect = false) {
  const { r, g, b, lum } = labelLuminance(color);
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
let trackStarted = false;  // hubo grabación en este recorrido
let trackEnded = false;    // se tocó Detener (ya no se puede reanudar)
let lastGpsPoint = null;
let userLocMarker = null;
let userAccCircle = null;
let userLocWatchId = null;
/** Último estado conocido del GPS (se muestra en Ajustes → GPS y medición) */
const gpsStatus = { t: 0, acc: null, altAcc: null, speed: null, heading: null, err: 0, errT: 0 };
function noteGpsStatus(c) {
  gpsStatus.t = Date.now(); gpsStatus.err = 0;
  gpsStatus.acc = (typeof c.accuracy === 'number' && isFinite(c.accuracy)) ? c.accuracy : null;
  gpsStatus.altAcc = (typeof c.altitudeAccuracy === 'number' && isFinite(c.altitudeAccuracy)) ? c.altitudeAccuracy : null;
  gpsStatus.speed = (typeof c.speed === 'number' && isFinite(c.speed) && c.speed >= 0) ? c.speed : null;
  gpsStatus.heading = (typeof c.heading === 'number' && isFinite(c.heading)) ? c.heading : null;
}
function noteGpsError(err) { gpsStatus.err = (err && err.code) || 9; gpsStatus.errT = Date.now(); }
let pois = [];
let poiLayers = [];
let poiMode = false;
let hitoFlow = false;   // se está creando un hito de altura desde Ajustes (formulario corto)
let pendingPoi = null;
let editingPoiId = null;
let poiColor = '#f59e0b';
let poiSession = [];
let poiSessionRedo = [];
let navPoi = null;
window.navActive = () => !!navPoi;
let navLine = null;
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
function safeColor(c, fallback = '#00ff66') {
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
  if (p.ref !== undefined && p.ref !== null && isFinite(+p.ref) && Math.abs(+p.ref) < 9000) p.ref = +p.ref; else delete p.ref;   // hito de altura: altura real conocida (m)
  return p;
}

// ========== AJUSTES / UNIDADES / COORDENADAS ==========
const SETTINGS_KEY = 'medidor_settings';
const GPS_STEPS = [1, 2, 3, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];   // distancia mínima entre puntos al grabar (m)
const SAT_ZOOMS = ['auto', '16', '17', '18'];
const POI_SIZES = { s: 0.72, m: 1, l: 1.4 };   // chico / actual / grande
const DEFAULT_SETTINGS = { units: 'metric', coords: 'dec', gpsMaxAcc: 20, gpsMinStep: 3, satZoom: 'auto', poiSize: 'm', elevOffset: 0, elevRefId: '', elevPending: '', contour: 'normal', snapAdj: true, dimAfter: 60 };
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
      if (typeof r.snapAdj === 'boolean') settings.snapAdj = r.snapAdj;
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
  const MAXPX = 100, sz = map.getSize(), y = sz.y / 2;
  const m100 = map.distance(map.containerPointToLatLng([sz.x / 2 - MAXPX / 2, y]), map.containerPointToLatLng([sz.x / 2 + MAXPX / 2, y]));
  if (!(m100 > 0) || !isFinite(m100)) return;
  const nice = (v) => { const p = Math.pow(10, Math.floor(Math.log10(v))), f = v / p; return (f >= 5 ? 5 : f >= 2 ? 2 : 1) * p; };
  const put = (n, unit, meters) => { bar.style.width = Math.round(MAXPX * meters / m100) + 'px'; txt.textContent = `${n} ${unit}`; };
  if (isImp()) {
    const ft = m100 * FT;
    if (ft >= 5280) { const mi = nice(m100 / MI); put(mi, 'mi', mi * MI); return; }
    const n = nice(ft); put(n, 'ft', n / FT); return;
  }
  if (m100 >= 1000) { const km = nice(m100 / 1000); put(km, 'km', km * 1000); return; }
  const n = nice(m100); put(n, 'm', n);
}

/** Refresca todo lo que muestra unidades o coordenadas */
function applySettings() {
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
  const est = (() => { const o = ov; setDeclOverride(null); const v = magneticDeclination(c.lat, c.lng); if (o !== null) setDeclOverride(o); return v; })();
  // El teclado numérico del iPhone no tiene signo: se escribe el valor y se elige Este (+) u Oeste (−)
  if (ov !== null) declSign = ov < 0 ? -1 : 1;
  else declSign = est < 0 ? -1 : 1;          // por defecto, el sentido de la declinación calculada para el lugar
  document.getElementById('setDecl').value = ov === null ? '' : (ov < 0 ? '−' : '+') + String(Math.abs(ov));
  document.getElementById('setDecl').placeholder = `Auto: ${Math.abs(est).toFixed(1)}° ${est < 0 ? 'O' : 'E'}`;
  updateDeclSignUI();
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
  const sn = document.getElementById('setSnap'); if (sn) sn.value = settings.snapAdj === false ? 'off' : 'on';
  const dm = document.getElementById('setDim'); if (dm) dm.value = String(settings.dimAfter);
  const st = document.getElementById('setSatStatus'); if (st) st.textContent = satStatusText();
}
let declSign = -1;
const fmtDecl = (v) => `${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(1)}° (${v < 0 ? 'Oeste' : 'Este'})`;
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
function openSettings() { refreshSettingsUI(); refreshBackupUI(); refreshTileInfo(); document.getElementById('settingsModal').classList.remove('hidden'); }
function closeSettings() { document.getElementById('settingsModal').classList.add('hidden'); }
function initSettingsUI() {
  document.getElementById('settingsBtn').onclick = openSettings;
  document.getElementById('closeSettingsBtn').onclick = closeSettings;
  // atajos de Ajustes: llevan al grupo (descontando el encabezado fijo)
  document.querySelectorAll('.set-chips [data-goto]').forEach(b => b.onclick = () => {
    const g = document.getElementById(b.dataset.goto), box = document.getElementById('settingsModal').firstElementChild, st = document.getElementById('setSticky');
    if (!g || !box) return;
    const top = g.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - (st ? st.offsetHeight : 0) - 6;
    box.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  });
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
  // Altitud: la única calibración es un POI «hito de altura» (se crea desde un POI nuevo); acá solo se muestra el estado
  const refreshElevUI = () => {
    const o = +settings.elevOffset || 0;
    const hito = settings.elevRefId && pois.find(q => q.id === settings.elevRefId && typeof q.ref === 'number');
    const pend = settings.elevPending && pois.find(q => q.id === settings.elevPending);
    document.getElementById('setElevHint').textContent = (hito
      ? `Hito activo: «${hito.name}» (${hito.ref} m). Corrección ${o > 0 ? '+' : ''}${o} m sobre las alturas del modelo${o === 0 ? ' (el modelo ya coincide con el hito)' : ''}.`
      : 'Sin hito de altura: se muestran las alturas del modelo tal cual.')
      + (pend ? ` ⚠ Falta aplicar «${pend.name}»: se hará solo cuando haya conexión.` : '');
    const on = !!hito;   // (antes dependía de que la corrección fuera distinta de 0: con corrección 0 el hito activo parecía no existir)
    document.getElementById('setHitoGo').classList.toggle('hidden', !on);
    document.getElementById('setHitoDel').classList.toggle('hidden', !on);
    document.getElementById('setHitoNew').textContent = on ? 'Crear otro hito de altura' : 'Crear hito de altura';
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
    hitoFlow = true;
    toast({ type: 'info', title: 'Hito de altura', message: 'Poné la mira justo en el punto de altura conocida y tocá [+] para ubicarlo.', duration: 7000 });
  };
  document.getElementById('setHitoGo').onclick = () => { const h = pois.find(q => q.id === settings.elevRefId); if (h) { closeSettings(); map.flyTo([h.lat, h.lng], Math.max(map.getZoom(), 17), { duration: 0.8 }); } };
  document.getElementById('setHitoDel').onclick = async () => {
    const h = pois.find(q => q.id === settings.elevRefId); if (!h) return;
    const ok = await confirmToast({ title: '¿Quitar el hito de altura?', message: `Se elimina el POI «${h.name}» y las alturas vuelven a las del modelo.`, confirmLabel: 'Quitar hito', danger: true });
    if (ok) deletePoi(h.id);
  };
  document.getElementById('setGpsAcc').onchange = (e) => { settings.gpsMaxAcc = +e.target.value; saveSettings(); };
  document.getElementById('setGpsStep').onchange = (e) => { settings.gpsMinStep = +e.target.value; saveSettings(); syncTrackStep(); };
  document.getElementById('setDim').onchange = (e) => { settings.dimAfter = +e.target.value; saveSettings(); dimReset(); };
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
  if (item) { editingId = item.id; removeLockedLayer(item.id); } else { editingId = null; }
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
  positionVertexBtn();
  try { updatePinnedHandle(); } catch (e) {}
}
function deselectVertex() {
  if (selectedVertex < 0) return;
  selectedVertex = -1;
  // si hay un arrastre en curso, el punto arrastrado conserva su ícono de arrastre
  markers.forEach((m, i) => m.setIcon(vertexIcon(dragging && i === dragIndex, isLocked, false)));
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
const TIP_RE = /^(Modo POI|Modo recorrido|Medición en pausa|Grabación en pausa|Recorrido detenido|Nueva medición|Hito de altura|Centrando mapa|Edición activa|Brújula (lista|asentándose|imprecisa)|Navegando|Un punto cada|Grabando: un punto cada|Queda como recorrido|Pegá manualmente|Buscando ubicación|Medición recuperada)/;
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
    if (lastTapXY && Date.now() - lastTapXY.t < 1500) return { x: lastTapXY.x, y: lastTapXY.y };
  } catch (e) {}
  return null;
}
function toast(opts) {
  const atRef = opts && opts.at;
  let { type = 'info', title = '', message = '', duration = 3500, actions = [], autoClose = false } = briefToast(Object.assign({}, opts));
  const container = document.getElementById('toastContainer');
  const canHide = !actions.length && TIP_RE.test(String(title));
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
      btn.className = `toast-btn ${a.style === 'danger' ? 'toast-btn-danger' : a.style === 'secondary' ? 'toast-btn-secondary' : 'toast-btn-primary'}${a.cls ? ' ' + a.cls : ''}`;
      btn.textContent = a.label;
      btn.onclick = () => { dismissToast(el); a.onClick && a.onClick(); };
      wrap.appendChild(btn);
    });
    body.appendChild(wrap);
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
  container.appendChild(el);
  lucide.createIcons();
  if (!actions.length && !canHide && !message && duration > 0) {   // aviso de una línea: se acerca al lugar del hecho
    const an = toastAnchor(atRef);
    if (an) {
      el.classList.add('toast-at');
      const w = el.offsetWidth, h = el.offsetHeight, vw = window.innerWidth;
      let y = an.y - h - 22; if (y < 70) y = an.y + 30;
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
function confirmToast({ title, message = '', confirmLabel = 'Confirmar', cancelLabel = 'Cancelar', danger = false }) {
  return new Promise(resolve => {
    let resolved = false;
    const done = (v) => { if (!resolved) { resolved = true; resolve(v); } };
    const el = toast({ type: danger ? 'warning' : 'info', title, message, duration: 0,
      actions: [
        { label: cancelLabel, style: 'secondary', onClick: () => done(false) },
        { label: confirmLabel, style: danger ? 'danger' : 'primary', onClick: () => done(true) }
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

// ========== INIT ==========
function init() {
  checkAppVersion();   // primero: si los archivos son de versiones distintas, avisa aunque algo más abajo falle
  loadSettings();
  draftPending = !!readDraft(); // protege el borrador hasta resolver si se recupera
  document.documentElement.style.setProperty('--theme-color', themeColor);
  applyLabelTint(themeColor);

  // Vista inicial: última conocida o BA; luego se centra en GPS si está disponible
  let startLat = -34.6037, startLng = -58.3816, startZoom = 15;
  try {
    const raw = localStorage.getItem('medidor_last_view');
    if (raw) {
      const v = JSON.parse(raw);
      if (typeof v.lat === 'number' && typeof v.lng === 'number') { startLat = v.lat; startLng = v.lng; }
      if (typeof v.zoom === 'number') startZoom = v.zoom;
    }
  } catch (e) {}

  map = L.map('map', { zoomControl: false, attributionControl: true, tapTolerance: 25, maxZoom: 22 })
    .setView([startLat, startLng], startZoom);
  map.attributionControl.setPrefix('');
  map.getContainer().addEventListener('pointerdown', () => { navUserTouchT = Date.now(); }, { passive: true });
  map.getContainer().addEventListener('wheel', () => { navUserTouchT = Date.now(); }, { passive: true });
  // Las superficies guardadas van en un plano propio, debajo de líneas, rutas y anillos: así el relleno de una superficie no tapa lo que hay dentro
  map.createPane('areaPane').style.zIndex = 395;
  // El punto azul del GPS y su flecha van en un plano propio, por encima de marcadores, etiquetas y mediciones
  { const np = map.createPane('navPane'); np.style.zIndex = 655; np.style.pointerEvents = 'none'; }   // la cuerda de navegación, justo debajo del punto GPS
  { const ap = map.createPane('armPane'); ap.style.zIndex = 670; ap.style.pointerEvents = 'none'; }   // mira/manija de edición: siempre por encima de cualquier punto
  { const up = map.createPane('userPane'); up.style.zIndex = 660; up.style.pointerEvents = 'none'; }
  // Capa de mapa: la primera vez satélite; después, la última que usaste (así no se cargan mosaicos de una capa que no usás)
  try { const s = localStorage.getItem('medidor_capa'); if (s && tiles[s]) currentTiles = s; } catch (e) {}
  tileLayer = makeTileLayer(tiles[currentTiles]).addTo(map);
  { const lt = document.getElementById('layerText'); if (lt) lt.textContent = tiles[currentTiles].name; }

  // Ubicación del dispositivo: punto azul + centrar al iniciar
  startUserLocationWatch(true);

  const saveMapView = () => {
    try {
      const c = map.getCenter();
      localStorage.setItem('medidor_last_view', JSON.stringify({ lat: c.lat, lng: c.lng, zoom: map.getZoom() }));
    } catch (e) {}
  };
  map.on('moveend', saveMapView);
  map.on('movestart', () => { mapWait.moving = true; startMapWait(); });    // vuelo / zoom / arrastre: todavía no se cuenta la espera
  map.on('moveend', () => { mapWait.moving = false; startMapWait(); });     // el mapa se detuvo: si faltan mosaicos, empieza a contar
  map.on('zoomend', saveMapView);

  map.on('click', (e) => {
    if (dragging || isLocked || closePromptOpen) return;
    if (selectedVertex >= 0) { deselectVertex(); return; }   // tocar el mapa solo quita la selección
    if (inspectItem) return;
    if (appView === 'ver') return; // modo Ver: el mapa no agrega puntos
    if (poiMode) {   // en Modo POI el punto se ubica solo con la mira (botón «Nuevo POI»), no tocando el mapa
      const now = Date.now();
      if (now - lastPauseToastAt > 2500) {
        lastPauseToastAt = now;
        toast({ type: 'info', title: 'Modo POI', message: 'Mové el mapa hasta que la mira quede sobre el punto y tocá «Nuevo POI».', duration: 2600 });
      }
      return;
    }
    if (trackMode) {
      const now = Date.now();
      if (now - lastPauseToastAt > 3500) {
        lastPauseToastAt = now;
        toast({ type: 'info', title: 'Modo recorrido', message: 'Los puntos se agregan solos al grabar. Tocá Iniciar grabación.', duration: 2200 });
      }
      return;
    }
    if (!drawingActive) {
      const now = Date.now();
      if (now - lastPauseToastAt > 2500) {
        lastPauseToastAt = now;
        toast({ type: 'info', title: 'Medición en pausa', message: 'Tocá «Nueva medición» para empezar a agregar puntos.', duration: 2200 });
      }
      return;
    }
    const sp = snapToNeighbors(e.latlng);
    if (sp) flashSnapMagnet(sp);
    addPoint(sp || e.latlng);
  });

  map.on('zoomend', () => {
    if (inspectItem) refreshInspectOverlays();
    else if (points.length >= 2 && !dragging) redraw();
  });
  map.on('moveend', () => {
    if (inspectItem) refreshInspectOverlays();
  });
  hookHandleTouch();
  map.on('move zoom', () => { if (selectedVertex >= 0) positionVertexBtn(); if (navLabel) updateNavLabel(); });
  document.getElementById('vertexDelBtn').onclick = deleteSelectedVertex;
  document.getElementById('compassBtn').onclick = enableCompassSensor;
  // iPhone: el permiso del sensor solo se puede pedir desde un toque, pero no hace falta que sea en la brújula:
  // se pide con el primer toque en cualquier parte de la app (una sola vez por apertura).
  if (compassNeedsTap()) {
    const askOnce = (e) => {
      if (e.target && e.target.closest && e.target.closest('#compassBtn')) return;   // ese toque ya lo atiende el botón de la brújula
      document.removeEventListener('touchend', askOnce, true);
      document.removeEventListener('click', askOnce, true);
      if (!compassAsked) enableCompassSensor();
    };
    document.addEventListener('touchend', askOnce, true);
    document.addEventListener('click', askOnce, true);
  }
  document.querySelectorAll('#poiSizeRow [data-poi-size]').forEach(b => b.onclick = () => {
    settings.poiSize = b.dataset.poiSize; saveSettings(); refreshPoiSizeUI();   // solo afecta a los POI que crees después
  });
  refreshPoiSizeUI();
  // Buscadores de las listas: con una × para vaciar el campo (aparece solo si hay texto)
  const bindSearchClear = (inputId, btnId, setFilter, render) => {
    const inp = document.getElementById(inputId), btn = document.getElementById(btnId);
    if (!inp || !btn) return;
    const sync = () => btn.classList.toggle('hidden', !inp.value);
    inp.oninput = () => { setFilter(inp.value); sync(); render(); };
    btn.onclick = (e) => { e.preventDefault(); e.stopPropagation(); inp.value = ''; setFilter(''); sync(); render(); inp.focus(); };
    sync();
  };
  // Sin zoom de pellizco sobre la interfaz (iOS ignora user-scalable=no): el pellizco solo vale dentro del mapa
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(ev => document.addEventListener(ev, e => {
    if (!(e.target && e.target.closest && e.target.closest('#map'))) e.preventDefault();
  }, { passive: false }));
  document.addEventListener('touchmove', e => {
    if (e.touches && e.touches.length > 1 && !(e.target && e.target.closest && e.target.closest('#map'))) e.preventDefault();
  }, { passive: false });
  // Teclado de iOS: con pocos resultados quedaban detrás del teclado → se sube el panel y se ve la lista junto al campo de búsqueda
  const kbInset = () => { const vv = window.visualViewport; return vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0; };
  const fitKb = () => {
    const k = kbInset();
    document.documentElement.style.setProperty('--kb', k + 'px');
    ['poiDrawer', 'savedDrawer'].forEach(id => { const d = document.getElementById(id); if (d && !d.classList.contains('hidden')) d.style.setProperty('--kb', k + 'px'); d.classList.toggle('kb-open', k > 80); });
  };
  if (window.visualViewport) { visualViewport.addEventListener('resize', fitKb); visualViewport.addEventListener('scroll', fitKb); }
  ['poiSearch', 'savedSearch'].forEach(id => { const el = document.getElementById(id); if (el) { el.addEventListener('focus', () => setTimeout(fitKb, 350)); el.addEventListener('blur', () => setTimeout(fitKb, 350)); } });
  bindSearchClear('poiSearch', 'poiSearchClear', v => { poiFilter = v; }, () => renderPoiList());
  bindSearchClear('savedSearch', 'savedSearchClear', v => { savedFilter = v; }, () => renderSaved());
  const swS = document.getElementById('swScale'); if (swS) swS.onclick = () => setCompassScale(compassScale === 2 ? 1 : 2);
  const swN = document.getElementById('swNorth'); if (swN) swN.onclick = () => setCompassNorth(compassNorth === 'M' ? 'V' : 'M');
  // Con la app en segundo plano se suelta el sensor de movimiento
  document.addEventListener('visibilitychange', () => {
    const el = document.getElementById('fixedCompass');
    compassActive(!document.hidden && !!el && !el.classList.contains('hidden'));
  });
  window.addEventListener('resize', positionFixedCompass);
  const topBar = document.querySelector('header');
  if (topBar && window.ResizeObserver) new ResizeObserver(positionFixedCompass).observe(topBar);

  map.on('move zoom', () => { try { if (selectedVertex >= 0 && !dragging) updatePinnedHandle(); } catch (e) {} });
  window.addEventListener('pointermove', onPointerMove, { passive: false, capture: true });
  window.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });
  window.addEventListener('pointerup', endDrag, { capture: true });
  window.addEventListener('pointercancel', endDrag, { capture: true });
  window.addEventListener('touchend', endDrag, { capture: true });
  window.addEventListener('mouseup', endDrag, { capture: true });
  window.addEventListener('touchcancel', endDrag, { capture: true });
  const retryElevPending = () => {
    const id = settings.elevPending; if (!id) return;
    const p = pois.find(q => q.id === id && typeof q.ref === 'number');
    if (!p) { settings.elevPending = ''; saveSettings(); try { refreshOpenElev(); } catch (e) {} return; }
    applyHito(p);
  };
  window.addEventListener('online', retryElevPending);
  setTimeout(retryElevPending, 5000);
  window.addEventListener('beforeunload', stopGpsTracking);
  window.addEventListener('pagehide', stopGpsTracking);

  document.getElementById('modePolyBtn').onclick = () => { if (!isLocked) setMode('polygon'); };
  document.getElementById('modeLineBtn').onclick = () => { if (!isLocked) setMode('line'); };
  document.getElementById('modePoiBtn').onclick = () => { if (!isLocked) enterPoiMode(); };
  document.getElementById('modeTrackBtn').onclick = enterTrackMode;
  document.getElementById('trackPauseBtn').onclick = () => {
    const ph = trackPhase();
    if (ph === 'rec') {
      stopGpsTracking({ keepMode: true, noClose: true });
      toast({ type: 'info', title: 'Grabación en pausa', message: 'Tocá Reanudar para seguir sumando puntos.', duration: 2200 });
    } else if (ph === 'paused') startGpsRecording();
  };
  document.getElementById('trackStopBtn').onclick = () => {
    const ph = trackPhase();
    if (ph !== 'rec' && ph !== 'paused') return;
    if (points.length < 2) {   // sin puntos suficientes no hay nada que guardar: se descarta y queda listo para grabar de nuevo
      const n = points.length;
      clearActiveMeasurement({ keepDrawing: false });
      enterTrackMode();
      toast({ type: 'warning', title: 'Recorrido sin puntos suficientes', duration: 8000,
        message: `${n ? 'Solo se registró 1 punto' : 'No se registró ningún punto'}: hay que moverse más de ${fmtAcc(settings.gpsMinStep)} entre puntos y con señal mejor que ±${fmtAcc(settings.gpsMaxAcc)}. Se descartó; tocá + para grabar de nuevo.` });
      return;
    }
    trackEnded = true;
    if (ph === 'rec') stopGpsTracking({ keepMode: true });
    else { refreshTrackBar(); updateSessionButtons(); }
    toast({ type: 'info', title: 'Recorrido detenido', message: 'Guardalo o empezá una nueva medición.', duration: 2400 });
  };
  document.getElementById('undoBtn').onclick = undo;
  document.getElementById('redoBtn').onclick = redo;
  document.getElementById('clearBtn').onclick = () => {
    if (clearConfirmOpen) return;
    if (isLocked) {
      const now = Date.now();
      if (now - lastPauseToastAt > 3500) {
        lastPauseToastAt = now;
        toast({ type: 'warning', title: 'Medición bloqueada', message: 'Entrá en Editar para modificarla.' });
      }
      return;
    }
    if (!points.length && !(poiMode && poiSession.length)) return;
    clearConfirmOpen = true;
    const poiClear = poiMode && poiSession.length > 0;
    confirmToast({
      title: poiClear ? '¿Limpiar POI de esta sesión?' : '¿Limpiar medición?',
      message: poiClear ? 'Se borrarán los POI colocados ahora.' : 'Se borrarán todos los puntos actuales.',
      confirmLabel: 'Limpiar',
      danger: true
    }).then(ok => {
        clearConfirmOpen = false;
        if (!ok) return;
        if (poiClear) clearPoiSession();
        else {
          const wasTrack = trackMode;
          clearActiveMeasurement({ keepDrawing: drawingActive });
          if (wasTrack) enterTrackMode();   // borrar lo grabado deja el modo Recorrido listo para grabar de nuevo (no pasa a Distancia)
        }
      });
  };
  document.getElementById('saveBtn').onclick = () => {
    pulseButton('saveBtn');
    // En recorrido: si se está grabando, Guardar detiene la grabación y abre el guardado
    if (trackMode && gpsWatchId !== null && points.length >= 2) stopGpsTracking({ keepMode: true });
    openSaveModal();
  };
  document.getElementById('newBtn').onclick = () => {
    if (isLocked) return toast({ type: 'warning', title: 'Medición bloqueada', message: 'Entrá en Editar para modificarla.' });
    if (trackMode) return newTrack();
    if (drawingActive && !editingId) {   // [+] activo: se desactiva (si hay puntos, pide confirmar el descarte)
      if (points.length) { document.getElementById('clearBtn').onclick(); return; }
      setDrawingActive(false);
      toast({ type: 'info', title: 'Medición cancelada', message: 'Podés elegir otra herramienta.', duration: 1800 });
      return;
    }
    stopGpsTracking();
    clearActiveMeasurement({ keepDrawing: true });
    setDrawingActive(true);
    pulseButton('newBtn');
    toast({ type: 'success', title: 'Nueva medición', message: 'Tocá el mapa para agregar puntos.', duration: 2200 });
  };
  document.getElementById('layerBtn').onclick = cycleLayer;
  document.getElementById('locateBtn').onclick = locateMe;
  document.getElementById('savedBtn').onclick = () => openSaved();
  document.getElementById('poiBtn').onclick = openPoiDrawer;
  document.getElementById('poiPlaceHeaderBtn').onclick = () => {
    if (!poiMode || !map) return;
    pulseButton('poiPlaceHeaderBtn');
    const ll = poiAimLatLng();
    const el = document.getElementById('poiCrosshair');
    const r = el ? el.getBoundingClientRect() : null;
    if (r && r.width) {
      const pin = document.createElement('div');
      pin.className = 'poi-drop';
      const pk = poiK(settings.poiSize);   // cae con el tamaño elegido
      const pw = Math.round(22 * pk), ph = Math.round(34 * pk);
      pin.style.left = (r.left + r.width / 2 - pw / 2) + 'px';
      pin.style.top = (r.top + r.height / 2 - ph) + 'px';
      const _fc = safeColor(poiColor, '#f59e0b'), _light = labelLuminance(_fc).lum >= 0.72, _edge = _light ? '#111827' : '#fff', _dot = _light ? '#000' : '#fff';   // colores claros: borde oscuro y punto negro (igual que el POI ya colocado)
      if (hitoFlow) {   // hito de altura: cae el triángulo, con el punto central sobre la coordenada
        const tw = Math.round(28 * pk), fill = safeColor(poiColor, '#f59e0b');
        pin.style.left = (r.left + r.width / 2 - tw / 2) + 'px';
        pin.style.top = (r.top + r.height / 2 - Math.round(tw * 0.61)) + 'px';
        pin.innerHTML = `<svg viewBox="0 0 28 28" width="${tw}" height="${tw}"><path d="M14 2.6 L26 24.6 L2 24.6 Z" fill="${fill}" stroke="${_edge}" stroke-width="2" stroke-linejoin="round"/></svg>`;
      } else
        pin.innerHTML = `<svg viewBox="0 0 22 34" width="${pw}" height="${ph}"><path d="M11 33.2 C11 33.2 1.4 20.2 1.4 12.4 C1.4 6.4 5.6 1.6 11 1.6 C16.4 1.6 20.6 6.4 20.6 12.4 C20.6 20.2 11 33.2 11 33.2 Z" fill="${safeColor(poiColor, '#f59e0b')}" stroke="${_edge}" stroke-width="${_light ? 2 : 1.6}" stroke-linejoin="round"/><circle cx="11" cy="12.2" r="${_light ? 3.5 : 3.2}" fill="${_dot}"/></svg>`;
      document.body.appendChild(pin);
      setTimeout(() => pin.remove(), 1500);
    }
    setTimeout(() => openPoiModal(ll), 880);
  };
  document.getElementById('poiDoneBtn').onclick = () => {
    if (!poiMode || !poiSession.length) return;
    // Cierra la serie: los POI quedan guardados, se bloquean deshacer/rehacer/borrar y se liberan las demás herramientas
    const n = poiSession.length;
    poiSession = []; poiSessionRedo = [];
    updateUndoRedoUI();
    document.getElementById('poiDoneBtn').disabled = true;
    toast({ type: 'success', title: n === 1 ? 'POI guardado' : n + ' POI guardados', message: 'Podés ubicar otros o elegir otra herramienta.', duration: 2000 });
  };
  map.on('move', updatePoiCenterCoords);
  map.on('move zoom moveend', updateMapScale); updateMapScale();
  map.on('zoom', updatePoiCenterCoords);
document.getElementById('closePoiBtn').onclick = (e) => { e.preventDefault(); e.stopPropagation(); document.getElementById('poiDrawer').classList.add('hidden'); if (window.reopenFolder) window.reopenFolder(); };
  document.getElementById('poiDrawer').onclick = (e) => { if (e.target.id === 'poiDrawer') { document.getElementById('poiDrawer').classList.add('hidden'); } };
  const poiPanel = document.getElementById('poiDrawerPanel');
  if (poiPanel) poiPanel.onclick = (e) => e.stopPropagation();
  document.getElementById('cancelPoiBtn').onclick = () => {
    if (pendingPoi && gotoMarker && !editingPoiId) { const g = gotoMarker.getLatLng(); if (Math.abs(g.lat - pendingPoi.lat) < 1e-9 && Math.abs(g.lng - pendingPoi.lng) < 1e-9) clearGotoMarker(); }   // cancelar el alta también quita la marca de búsqueda
    pendingPoi = null;
    editingPoiId = null;
    document.getElementById('poiModal').classList.add('hidden');
    if (poiMode) setPoiAim(true);
  };
  document.querySelectorAll('.poi-color').forEach(btn => {
    btn.onclick = () => {
      poiColor = btn.dataset.color;
      document.querySelectorAll('.poi-color').forEach(b => { b.style.borderColor = b === btn ? '#fff' : 'rgba(255,255,255,.4)'; b.classList.toggle('active', b === btn); });
    };
  });
  document.getElementById('confirmPoiBtn').onclick = confirmPoi;
  document.getElementById('deletePoiBtn').onclick = () => {
    if (!editingPoiId) return;
    const id = editingPoiId;
    editingPoiId = null;
    pendingPoi = null;
    document.getElementById('poiModal').classList.add('hidden');
    deletePoi(id);
  };
  document.getElementById('closeSavedBtn').onclick = (e) => { e.preventDefault(); e.stopPropagation(); document.getElementById('savedDrawer').classList.add('hidden'); if (window.reopenFolder) window.reopenFolder(); };
  document.getElementById('savedDrawer').onclick = (e) => { if (e.target.id === 'savedDrawer') { document.getElementById('savedDrawer').classList.add('hidden'); } };
  const savedPanel = document.getElementById('savedDrawerPanel');
  if (savedPanel) savedPanel.onclick = (e) => e.stopPropagation();
  document.getElementById('cancelSaveBtn').onclick = () => { window.MedidorSaveHook = null; hideSaveColorRow(); document.getElementById('saveModal').classList.add('hidden'); };
  document.getElementById('confirmSaveBtn').onclick = confirmSave;
  document.getElementById('poiNameClear').onclick = (e) => {
    e.preventDefault(); e.stopPropagation();
    const i = document.getElementById('poiNameInput');
    if (i) { i.value = ''; i.focus(); }
  };
  document.getElementById('saveNameClear').onclick = (e) => {
    e.preventDefault(); e.stopPropagation();
    const i = document.getElementById('saveNameInput');
    if (i) { i.value = ''; i.focus(); }
  };
  document.getElementById('infoCloseBtn').onclick = hideMeasurementInfo;
  document.getElementById('infoMenuBtn').onclick = openInfoMenu;
  document.getElementById('infoBackdrop').onclick = hideMeasurementInfo;
  document.getElementById('infoToggleSegs').onclick = () => {
    inspectShowSegs = true; inspectShowBearings = false; inspectShowAngles = false; inspectShowCoords = false; inspectShowPoints = false; inspectShowAlts = false;
    updateInfoToggleUI(); refreshInspectOverlays();
  };
  document.getElementById('infoToggleBearings').onclick = () => {
    inspectShowSegs = false; inspectShowBearings = true; inspectShowAngles = false; inspectShowCoords = false; inspectShowPoints = false; inspectShowAlts = false;
    updateInfoToggleUI(); refreshInspectOverlays();
  };
  document.getElementById('infoTogglePoints').onclick = () => {
    inspectShowSegs = false; inspectShowBearings = false; inspectShowAngles = false; inspectShowCoords = false; inspectShowPoints = true; inspectShowAlts = false;
    updateInfoToggleUI(); refreshInspectOverlays();
  };
  document.getElementById('infoToggleAngles').onclick = () => {
    if (inspectStraight) return;
    inspectShowSegs = false; inspectShowBearings = false; inspectShowAngles = true; inspectShowCoords = false; inspectShowPoints = false; inspectShowAlts = false;
    updateInfoToggleUI(); refreshInspectOverlays();
  };
  document.getElementById('infoToggleCoords').onclick = () => {
    inspectShowSegs = false; inspectShowBearings = false; inspectShowAngles = false; inspectShowCoords = true; inspectShowPoints = false; inspectShowAlts = false;
    updateInfoToggleUI(); refreshInspectOverlays();
  };
  (function () {   // manija del panel: toque o deslizar hacia abajo/arriba
    const g = document.getElementById('infoGrab'), card = g && g.parentElement;
    if (!g) return;
    const apply = (min) => { infoMin = !!min; card.classList.toggle('info-min', infoMin); g.setAttribute('aria-expanded', String(!infoMin)); };
    g.onclick = () => apply(!infoMin);
    let y0 = null;
    g.addEventListener('touchstart', (e) => { y0 = e.touches[0].clientY; }, { passive: true });
    g.addEventListener('touchmove', (e) => { if (y0 === null) return; const dy = e.touches[0].clientY - y0; if (dy > 24) { apply(true); y0 = null; } else if (dy < -24) { apply(false); y0 = null; } e.preventDefault(); }, { passive: false });
    g.addEventListener('touchend', () => { y0 = null; });
    window.applyInfoMin = () => apply(infoMin);
  })();
  document.getElementById('infoToggleAlts').onclick = () => {
    inspectShowAlts = !inspectShowAlts;
    // las etiquetas de altitud ya llevan el número de punto: reemplazan a las demás y, al apagarlas, vuelven los puntos
    inspectShowSegs = false; inspectShowBearings = false; inspectShowAngles = false; inspectShowCoords = false; inspectShowPoints = !inspectShowAlts;
    updateInfoToggleUI(); refreshInspectOverlays();
  };
  document.getElementById('infoToggleContours').onclick = () => {
    inspectShowContours = !inspectShowContours;
    updateInfoToggleUI();
    if (inspectShowContours) showContours(inspectItem); else clearContours();
  };
  const copyCoordsBtn = document.getElementById('infoCopyCoordsBtn');
  if (copyCoordsBtn) copyCoordsBtn.onclick = (e) => {   // un punto por línea, decimal
    if (!inspectItem || !inspectItem.points) return;
    copyToClipboard(inspectItem.points.map(p => `${(+p.lat).toFixed(6)}, ${(+p.lng).toFixed(6)}`).join('\n'), e.currentTarget);
  };
  document.getElementById('exportBtn').onclick = exportBackup;
  document.getElementById('importInput').onchange = importBackup;
  document.querySelectorAll('.bk-fmt').forEach(b => b.onclick = () => setBackupFmt(b.dataset.fmt));
  document.querySelectorAll('.north-pick').forEach(b => b.onclick = () => setCompassNorth(b.dataset.north));
  syncNorthUI();
  document.querySelectorAll('.lbl-pick').forEach(b => b.onclick = () => setLabelMode(b.dataset.lbl));
  syncLabelUI();
  document.querySelectorAll('#folderMenu .fm-eye').forEach(e => {
    const toggle = (ev) => { ev.stopPropagation(); ev.preventDefault(); setKindHidden(e.dataset.kind, !hiddenKinds.has(e.dataset.kind)); };
    e.onclick = toggle;
    e.onkeydown = (ev) => { if (ev.key === 'Enter' || ev.key === ' ') toggle(ev); };
  });
  syncKindEyes();
  { const ep = document.getElementById('exportPlanosBtn'); if (ep) ep.onclick = exportPlanos; }
  document.getElementById('tileClearSat').onclick = () => clearTileCache('sat');
  document.getElementById('tileClearOsm').onclick = () => clearTileCache('osm');
  document.getElementById('tileClearDem').onclick = () => clearTileCache('dem');
  document.getElementById('dataResetBtn').onclick = resetAllData;

  document.querySelectorAll('.color-swatch').forEach(btn => {
    btn.onclick = () => {
      if (isLocked) return toast({ type: 'warning', title: 'Medición bloqueada', message: 'Entrá en Editar para cambiar el estilo.' });
      document.querySelectorAll('.color-swatch').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      if (poiMode) {
        poiColor = btn.dataset.color;
        themeColor = btn.dataset.color;
        document.documentElement.style.setProperty('--theme-color', themeColor);   // los puntos de la próxima medición salen del color elegido
        applyLabelTint(themeColor);
      } else {
        themeColor = btn.dataset.color;
        poiColor = btn.dataset.color;
        document.documentElement.style.setProperty('--theme-color', themeColor);
        applyLabelTint(themeColor);
        redraw();
      }
    };
  });

  const searchInput = document.getElementById('searchInput');
  const clearBtn = document.getElementById('clearSearchBtn');
  const searchBox = document.getElementById('searchResults');
  const pasteBtn = document.getElementById('pasteSearchBtn');
  // Pegar coordenadas: el navegador no permite saber qué hay copiado sin que lo toques, así que el botón está siempre y valida al tocarlo
  pasteBtn.onclick = async () => {
    let t = '';
    try { t = (await navigator.clipboard.readText()) || ''; } catch (e) {
      toast({ type: 'info', title: 'No se pudo leer el portapapeles', message: 'Permití «Pegar» cuando el iPhone lo pregunte, o pegá a mano en el campo.', duration: 3000 });
      return;
    }
    t = t.trim();
    if (!t || !parseSearchCoords(t)) {
      toast({ type: 'info', title: 'Sin coordenadas', message: 'Lo copiado no parece una coordenada.', duration: 2200 });
      return;
    }
    searchInput.value = t.slice(0, 200);
    clearBtn.classList.remove('hidden'); pasteBtn.classList.add('hidden');
    showCoordResult(parseSearchCoords(t));
  };
  let searchTimer = null;
  searchInput.oninput = () => {
    const q = searchInput.value.trim();
    clearBtn.classList.toggle('hidden', !q);
    pasteBtn.classList.toggle('hidden', !!q);
    clearTimeout(searchTimer);
    if (!q) { searchSeq++; showSearchHist(); return; }
    if (q.length < 3) { searchSeq++; searchBox.classList.add('hidden'); return; }
    searchTimer = setTimeout(() => doSearch(q), 600);
  };
  // Con el campo vacío, al tocarlo se ofrecen las búsquedas recientes
  searchInput.addEventListener('focus', () => { if (!searchInput.value.trim()) showSearchHist(); });
  searchInput.addEventListener('click', () => { if (!searchInput.value.trim() && searchBox.classList.contains('hidden')) showSearchHist(); });
  searchInput.onkeydown = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = searchInput.value.trim();
    clearTimeout(searchTimer);
    if (q.length >= 2) { searchInput.blur(); doSearch(q); }
  };
  clearBtn.onclick = () => {
    searchInput.value = '';
    searchSeq++;
    clearBtn.classList.add('hidden');
    pasteBtn.classList.remove('hidden');
    searchBox.classList.add('hidden');
    clearGotoMarker();
    searchInput.focus();   // queda listo para escribir (y muestra las búsquedas recientes)
  };
  // Tocar fuera del buscador cierra la lista de resultados
  document.addEventListener('pointerdown', (e) => {
    if (!searchBox.classList.contains('hidden') && !searchInput.closest('.relative').contains(e.target)) searchBox.classList.add('hidden');
  });
  initCoordUI();
  initProfileUI();

  loadSaved();
  loadPois();
  initSettingsUI();
  applySettings();
  updateLockUI();
  setTimeout(checkDraft, 700);

  setDrawingActive(false);
  updateLockUI();
  document.getElementById('viewVerBtn').onclick = () => onViewSwitch('ver');
  document.getElementById('viewMedirBtn').onclick = () => onViewSwitch('medir');
  document.getElementById('viewHintOk').onclick = () => hideViewHint(true);
  applyAppView(); // arranca en Ver
  setTimeout(checkBackupReminder, 3500);
  requestPersistentStorage();
  setTimeout(showViewHint, 900);
  updateModeTheme();
}

// ========== LOCK UI ==========
/** Detecta archivos de distintas versiones (p. ej. se subió app.js nuevo pero no index.html) */
function checkAppVersion() {
  try {
    const html = document.querySelector('meta[name="app-version"]')?.content || '';
    const css = getComputedStyle(document.documentElement).getPropertyValue('--app-version').replace(/["'\s]/g, '');
    const bad = [];
    if (html !== APP_VERSION) bad.push('index.html');
    if (css !== APP_VERSION) bad.push('styles.css');
    if (typeof BACKUP_VERSION === 'undefined' || BACKUP_VERSION !== APP_VERSION) bad.push('backup.js');
    if (typeof wmmDeclination !== 'function') bad.push('wmm.js');
    ['tiras', 'rutas', 'anillos', 'tarjetas', 'planos'].forEach(n => { if (!window.MV || window.MV[n] !== APP_VERSION) bad.push(n + '.js'); });
    if (bad.length) {
      toast({ type: 'warning', title: 'Actualización incompleta', message: `Falta actualizar ${bad.join(' y ')} (la app es ${APP_VERSION}). Subí todos los archivos de la app juntos y recargá.`, duration: 15000 });
    }
  } catch (e) {}
}

/** Al editar una medición guardada, el título del panel dice «Editar …» y el nombre de la medición (en vez de «Medir …») */
function syncEditTitle() {
  const mc = document.getElementById('mainControls'), pt = document.getElementById('panelTitle');
  if (!mc || !pt) return;
  const it = editingId ? saved.find(s => s.id === editingId) : null;
  if (it) { mc.setAttribute('data-editing', '1'); pt.setAttribute('data-edit-name', it.name || ''); }
  else { mc.removeAttribute('data-editing'); pt.removeAttribute('data-edit-name'); }
}
function updateSaveBtnLabel() {
  syncEditTitle();
  const label = document.getElementById('saveBtnLabel');
  const btn = document.getElementById('saveBtn');
  if (!label || !btn) return;
  if (editingId) {
    label.textContent = 'Guardar cambios';
    btn.setAttribute('aria-label', 'Guardar cambios');
    btn.title = 'Guardar los cambios de esta medición';
  } else {
    label.textContent = 'Guardar medición';
    btn.setAttribute('aria-label', 'Guardar medición');
    btn.title = 'Guardar medición';
  }
}

function updateLockUI() {
  if (typeof deselectVertex === 'function') deselectVertex();
  // Nueva siempre habilitada (sirve para arrancar o reiniciar)
  ['modePolyBtn', 'modeLineBtn'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.disabled = isLocked;
  });
  const newBtn = document.getElementById('newBtn');
  if (newBtn) newBtn.disabled = false;
  document.querySelectorAll('.color-swatch').forEach(b => b.disabled = isLocked);
  updateSaveBtnLabel();
  updateClearBtnState();
  updateSessionButtons();
  updateUndoRedoUI();
  updateDrawingUI();
}

/** Guardar y recorrido GPS: solo activos con medición iniciada (Nueva o Editar) */
function updateSessionButtons() {
  try { updateLiveBadge(); } catch (e) {}
  const saveBtn = document.getElementById('saveBtn');
  const gpsBtn = document.getElementById('modeTrackBtn');
  if (saveBtn) {
    const recording = trackMode && gpsWatchId !== null;
    const canSave = !isLocked && points.length >= 2 && (drawingActive || trackMode) && !recording;
    saveBtn.disabled = !canSave;
    saveBtn.title = canSave
      ? (editingId ? 'Guardar los cambios de esta medición' : 'Guardar medición')
      : (recording ? 'Pausá o detené la grabación para guardar' : 'Agregá al menos 2 puntos para guardar');
    saveBtn.classList.toggle('opacity-35', !canSave);
  }
  updateTrackButtons();
  if (gpsBtn && gpsWatchId === null) {
    gpsBtn.disabled = isLocked;
    gpsBtn.title = isLocked
      ? 'Medición bloqueada'
      : 'Grabar recorrido GPS (agrega puntos al caminar)';
    gpsBtn.classList.toggle('opacity-35', isLocked);
  }
}

/** Tacho: solo activo si hay puntos de una medición en curso (sin guardar) */
function updateClearBtnState() {
  const clearBtn = document.getElementById('clearBtn');
  if (!clearBtn) return;
  const canClear = !isLocked && (points.length > 0 || (poiMode && poiSession.length > 0));
  clearBtn.disabled = !canClear;
  clearBtn.title = canClear
    ? (poiMode ? 'Limpiar los POI de esta sesión' : 'Limpiar la medición en curso')
    : (poiMode ? 'No hay POI de esta sesión' : 'Solo borra la medición en curso (no hay puntos)');
  clearBtn.classList.toggle('opacity-35', !canClear);
}

// ========== DRAG ==========
function startDrag(index, e) {
  if (e.type === 'touchstart' || (e.type === 'pointerdown' && e.pointerType === 'touch')) lastTouchEvT = Date.now();
  if (e.type === 'mousedown' && Date.now() - lastTouchEvT < 800) { e.preventDefault(); e.stopPropagation(); return; }
  if (isLocked || appView === 'ver') { e.preventDefault(); e.stopPropagation(); return; }
  e.preventDefault(); e.stopPropagation();
  if (e.stopImmediatePropagation) e.stopImmediatePropagation();
  if (!dragging) {   // el mismo toque dispara pointerdown, touchstart y mousedown: registrar solo el primero
    dragOrig = points[index] ? L.latLng(points[index].lat, points[index].lng) : null;
    dragT0 = performance.now(); dragTravel = 0;
    const t0 = e.touches ? e.touches[0] : e;
    dragClient0 = t0 && t0.clientX != null ? { x: t0.clientX, y: t0.clientY } : null;
  }
  dragging = true;
  dragIndex = index;
  document.body.classList.add('is-dragging');
  map.dragging.disable(); map.touchZoom.disable(); map.doubleClickZoom.disable(); map.scrollWheelZoom.disable();
  if (markers[index]) markers[index].setIcon(vertexIcon(true));
  const touch = e.touches ? e.touches[0] : e;
  if (touch && touch.clientX != null && points[index]) {
    const rect = map.getContainer().getBoundingClientRect();
    const touchX = touch.clientX - rect.left;
    const touchY = touch.clientY - rect.top;
    const markerPx = map.latLngToContainerPoint(points[index]);
    dragGrabOffsetX = markerPx.x - touchX;
    dragGrabOffsetY = markerPx.y - touchY;
    // El punto NO se mueve al tocarlo: aparece la manija (abajo del punto) y el arrastre empieza recién cuando el dedo llega a ella
    dragArmed = true; dragAnchor = null;
    showArmHandle();
    updateLiveSegmentLabels();
  }
}
let dragArmed = false, armRing = null, fromHandle = false, armLabel = null, lastTouchEvT = 0;
const DRAG_GAIN = 0.6;   // la mira recorre ~60 % de lo que se mueve el dedo (el 40 % restante es «freno» para tener control)
let dragAnchor = null;     // { fx, fy, vx, vy }: dedo y punto (px) al empezar el arrastre
const ARM_R = 30;   // px: radio de la manija
function armPos(i) { const mp = map.latLngToContainerPoint(points[i == null ? dragIndex : i]); return { x: mp.x, y: mp.y + OFFSET, mx: mp.x, my: mp.y }; }
function showArmHandle(idx) {
  if (idx == null) idx = dragIndex;
  if (idx < 0 || !points[idx]) return;
  const h = armPos(idx), hl = map.containerPointToLatLng(L.point(h.x, h.y));
  if (!armRing) armRing = L.circleMarker(hl, { radius: 24, color: themeColor, weight: 2.5, opacity: 0.95, fillColor: themeColor, fillOpacity: 0.18, dashArray: '4,4', interactive: false, pane: 'armPane' }).addTo(map);
  else armRing.setLatLng(hl);
  if (!guideLine) guideLine = L.polyline([points[idx], hl], { color: themeColor, weight: 1.5, opacity: 0.55, dashArray: '3,3', interactive: false, pane: 'armPane' }).addTo(map);
  else guideLine.setLatLngs([points[idx], hl]);
  if (!touchDot) touchDot = L.marker(hl, { icon: touchIcon, interactive: false, pane: 'armPane' }).addTo(map);
  else touchDot.setLatLng(hl);
}
/** Empieza el arrastre: el aro de la manija se queda (acompaña al punto); solo se va la etiqueta */
function holdArmRing() { dragArmed = false; if (armLabel) { map.removeLayer(armLabel); armLabel = null; } }
function clearArmHandle() { dragArmed = false; if (armRing) { map.removeLayer(armRing); armRing = null; } if (armLabel) { map.removeLayer(armLabel); armLabel = null; } }
/** Manija fija: con un punto seleccionado la manija queda a la vista; se puede levantar el dedo y volver a tocar la manija para arrastrar */
function updatePinnedHandle() {
  if (dragging) return;
  if (selectedVertex >= 0 && points[selectedVertex] && canSelectVertex()) showArmHandle(selectedVertex);
  else if (!dragging) { clearArmHandle(); if (guideLine) { map.removeLayer(guideLine); guideLine = null; } if (touchDot) { map.removeLayer(touchDot); touchDot = null; } }
}
function hookHandleTouch() {
  const begin = (e) => {
    if (e.type === 'touchstart' || (e.type === 'pointerdown' && e.pointerType === 'touch')) lastTouchEvT = Date.now();
    if (e.type === 'mousedown' && Date.now() - lastTouchEvT < 800) return;   // mouse «emulado» tras un toque: no vuelve a empezar un arrastre
    if (dragging) { if (fromHandle && e.type === 'touchstart') e.preventDefault(); return; }   // mismo toque: corta el mouse emulado
    if (selectedVertex < 0 || !points[selectedVertex] || !canSelectVertex()) return;
    const t = e.touches ? e.touches[0] : e;
    if (!t || t.clientX == null) return;
    const rect = map.getContainer().getBoundingClientRect();
    const x = t.clientX - rect.left, y = t.clientY - rect.top;
    const h = armPos(selectedVertex);
    const dh = Math.hypot(x - h.x, y - h.y);
    if (dh > ARM_R + 12) return;
    const onRing = dh <= 26;   // dentro del aro la manija siempre gana, aunque haya puntos debajo
    // otro punto más cerca del dedo que la manija: ese toque es para el punto, no para la manija
    for (let i = 0; i < points.length && !onRing; i++) { if (i === selectedVertex) continue; const q = map.latLngToContainerPoint(points[i]); const dv = Math.hypot(x - q.x, y - q.y); if (dv < 24 && dv < dh) return; }
    e.preventDefault(); e.stopPropagation(); if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    dragIndex = selectedVertex;
    dragOrig = L.latLng(points[dragIndex].lat, points[dragIndex].lng);
    dragT0 = performance.now(); dragTravel = 0; dragClient0 = { x: t.clientX, y: t.clientY };
    dragging = true; dragArmed = false; fromHandle = true;
    document.body.classList.add('is-dragging');
    map.dragging.disable(); map.touchZoom.disable(); map.doubleClickZoom.disable(); map.scrollWheelZoom.disable();
    if (markers[dragIndex]) markers[dragIndex].setIcon(vertexIcon(true));
    dragGrabOffsetX = h.mx - x; dragGrabOffsetY = h.my - y;   // el punto queda donde está: sin salto
    dragAnchor = { fx: x, fy: y, vx: h.mx, vy: h.my };
    holdArmRing();
    updateDragVisuals(x, y, points[dragIndex]);
    updateLiveSegmentLabels();
    try { navigator.vibrate && navigator.vibrate(12); } catch (er) {}
  };
  const c = map.getContainer();
  ['pointerdown', 'touchstart', 'mousedown'].forEach(ev => c.addEventListener(ev, begin, { capture: true, passive: false }));
}
function updateDragVisuals(touchX, touchY, targetLatLng) {
  // Con el arrastre amortiguado (DRAG_GAIN) el dedo se aleja del punto; la guía no lo sigue: queda siempre a OFFSET px debajo del punto (sin efecto elástico)
  const tp = map.latLngToContainerPoint(targetLatLng);
  const finger = map.containerPointToLatLng(L.point(tp.x, tp.y + OFFSET));
  if (!guideLine) {
    guideLine = L.polyline([finger, targetLatLng], { color: themeColor, weight: 1.5, opacity: 0.45, dashArray: '3,3', interactive: false }).addTo(map);
  } else {
    guideLine.setLatLngs([finger, targetLatLng]);
    guideLine.setStyle({ color: themeColor });
  }
  if (!touchDot) touchDot = L.marker(finger, { icon: touchIcon, interactive: false, pane: 'armPane' }).addTo(map);
  else touchDot.setLatLng(finger);
  if (armRing) armRing.setLatLng(finger);   // el aro de la manija sigue visible durante el arrastre
}
function onPointerMove(e) { if (!dragging) return; e.preventDefault(); moveVertex(e.clientX, e.clientY); }
function onTouchMove(e) { if (!dragging || !e.touches.length) return; e.preventDefault(); moveVertex(e.touches[0].clientX, e.touches[0].clientY); }
function moveVertex(clientX, clientY) {
  if (dragIndex < 0 || dragIndex >= points.length) return;
  if (dragClient0) dragTravel = Math.max(dragTravel, Math.hypot(clientX - dragClient0.x, clientY - dragClient0.y));
  if (selectedVertex >= 0 && dragTravel >= TAP_MAX_PX) deselectVertex();   // ya es un arrastre: fuera la etiqueta roja
  const rect = map.getContainer().getBoundingClientRect();
  const x = clientX - rect.left, y = clientY - rect.top;
  if (dragArmed) {
    const h = armPos();
    if (Math.hypot(x - h.x, y - h.y) > ARM_R) return;   // todavía no llegó a la manija: el punto no se mueve
    // llegó: el punto queda exactamente donde está (sin salto) y desde acá acompaña al dedo
    dragGrabOffsetX = h.mx - x; dragGrabOffsetY = h.my - y;
    dragAnchor = { fx: x, fy: y, vx: h.mx, vy: h.my };
    holdArmRing();
    try { navigator.vibrate && navigator.vibrate(12); } catch (e) {}
  }
  let target = dragAnchor
    ? map.containerPointToLatLng(L.point(dragAnchor.vx + (x - dragAnchor.fx) * DRAG_GAIN, dragAnchor.vy + (y - dragAnchor.fy) * DRAG_GAIN))
    : map.containerPointToLatLng(L.point(x + dragGrabOffsetX, y + dragGrabOffsetY));
  const snapTo = (mode === 'polygon' || mode === 'line') ? snapToNeighbors(target) : null;   // imán a los vértices y lados de otras mediciones
  let closeSnap = null;   // imán de cierre: el extremo se PEGA exacto al otro extremo (modo distancia)
  if (!snapTo && mode === 'line' && points.length >= 3 && (dragIndex === 0 || dragIndex === points.length - 1)) {
    const other = dragIndex === 0 ? points[points.length - 1] : points[0];
    if (target.distanceTo(other) <= closeThresholdMeters()) { closeSnap = L.latLng(other.lat, other.lng); target = closeSnap; }
  }
  if (snapTo) target = snapTo;
  if (closeSnap && !closeSnapWas) { try { navigator.vibrate && navigator.vibrate(18); } catch (e) {} }
  closeSnapWas = !!closeSnap;
  points[dragIndex] = target;
  markers[dragIndex].setLatLng(target);
  updateDragVisuals(x, y, target);
  updateGeometry();
  updateLiveSegmentLabels();
  // Imán visual al acercar un extremo al otro en modo distancia
  if (snapTo) showCloseMagnet(snapTo);
  else if (closeSnap) showCloseMagnet(closeSnap, true);
  else hideCloseMagnet();
}
let closeSnapWas = false;
function endDrag(ev) {
  if (!dragging) return;
  const cancelled = ev && /cancel/.test(ev.type || '');
  const armedLeft = dragArmed;
  const fromH = fromHandle; fromHandle = false;   // tocó el punto, apareció la manija y levantó el dedo sin llegar a ella
  const wasTap = !cancelled && dragIndex >= 0 && (armedLeft || (dragTravel < TAP_MAX_PX && performance.now() - dragT0 < TAP_MAX_MS)) && canSelectVertex();
  if (wasTap && dragOrig && points[dragIndex]) {   // un toque no debe mover el punto: se restituye la posición original
    points[dragIndex] = dragOrig;
    if (markers[dragIndex]) markers[dragIndex].setLatLng(dragOrig);
  }
  dragging = false;
  document.body.classList.remove('is-dragging');
  map.dragging.enable(); map.touchZoom.enable(); map.doubleClickZoom.enable(); map.scrollWheelZoom.enable();
  if (dragIndex >= 0 && markers[dragIndex]) markers[dragIndex].setIcon(vertexIcon(false));
  clearArmHandle();
  if (guideLine) { map.removeLayer(guideLine); guideLine = null; }
  if (touchDot) { map.removeLayer(touchDot); touchDot = null; }
  clearLiveSegmentLabels();
  hideCloseMagnet();
  closeSnapWas = false;
  const endedIndex = dragIndex;
  const last = undoHistory[historyIndex];
  const current = snapshotPoints();
  const moved = !last || JSON.stringify(last) !== JSON.stringify(current);
  dragIndex = -1;
  redraw();
  if (moved) pushHistory();
  if (wasTap) {
    if (fromH) selectVertex(endedIndex);   // toque sobre la manija fija: sigue seleccionado
    else if (armedLeft && dragTravel >= TAP_MAX_PX) selectVertex(endedIndex);   // quedó seleccionado y con la manija a la vista
    else if (selectedVertex === endedIndex) { if (Date.now() - vertexSelT > 500) deleteSelectedVertex(); }   // (medio segundo de margen: un doble toque rápido no borra)
    else selectVertex(endedIndex);   // (tocar de nuevo el círculo rojo con la X = borrar)
    return;
  }
  // Tras un arrastre real el punto queda seleccionado y la manija sigue activa para seguir editando; se cierra tocando en otro lado
  if (!cancelled && endedIndex >= 0 && points[endedIndex] && canSelectVertex()) { selectVertex(endedIndex); vertexSelT = Date.now(); }
  else if (selectedVertex >= 0) deselectVertex();
  // Imán de cierre: último o primer punto cerca del otro extremo en modo distancia
  if (mode === 'line' && points.length >= 3 && (endedIndex === points.length - 1 || endedIndex === 0)) {
    const a = points[0];
    const b = points[points.length - 1];
    if (a.distanceTo(b) <= closeThresholdMeters()) offerClosePolygon();
    else hintNearEnds();
  }
}
/** Extremos a ≤10 m sin estar pegados: explica cómo cerrar el polígono (máx. una vez cada 15 s) */
let hintNearT = 0;
function hintNearEnds() {
  if (mode !== 'line' || points.length < 3 || (gpsWatchId !== null && trackMode)) return;
  const d = points[0].distanceTo(points[points.length - 1]);
  if (d > 10 || Date.now() - hintNearT < 15000) return;
  hintNearT = Date.now();
  toast({ type: 'info', title: `Los extremos están a ${d < 1 ? d.toFixed(1) : Math.round(d)} m`,
    message: '¿Querés cerrar un polígono? Arrastrá el último punto hasta «pegarlo» con el primer punto de inicio: cuando aparezca el círculo ámbar y se pegue, soltalo y elegí «Cerrar polígono».', duration: 9000 });
}

// ========== LIVE LABELS ==========
function clearLiveSegmentLabels() { liveLabels.forEach(l => map.removeLayer(l)); liveLabels = []; }
/** Factor de tamaño de las medidas vivas (mientras se arrastra): crecen al acercar el zoom */
const liveK = () => Math.max(1.15, Math.min(1.75, 1.15 * Math.pow(1.1, map.getZoom() - 15)));
function updateLiveSegmentLabels() {
  clearLiveSegmentLabels();
  const n = points.length;
  if (n < 2 || dragIndex < 0 || dragIndex >= n) return;
  const closed = mode === 'polygon' && n >= 3;

  // Distancias de segmentos adyacentes al vértice arrastrado
  const segments = [];
  if (closed) {
    segments.push([(dragIndex - 1 + n) % n, dragIndex]);
    segments.push([dragIndex, (dragIndex + 1) % n]);
  } else {
    if (dragIndex > 0) segments.push([dragIndex - 1, dragIndex]);
    if (dragIndex < n - 1) segments.push([dragIndex, dragIndex + 1]);
  }
  // Lados que no cambian: referencia en gris para comparar con los lados vivos
  const segCount = closed ? n : n - 1;
  for (let i = 0; i < segCount; i++) {
    const j = (i + 1) % n;
    if (i === dragIndex || j === dragIndex) continue;
    const a = points[i], b = points[j];
    const aPx = map.latLngToContainerPoint(a), bPx = map.latLngToContainerPoint(b);
    const dx = bPx.x - aPx.x, dy = bPx.y - aPx.y;
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len < 46) continue;      // lado demasiado corto en pantalla: la etiqueta no entra
    const labelPx = L.point((aPx.x + bPx.x) / 2 + (-dy / len) * 16 * liveK(), (aPx.y + bPx.y) / 2 + (dx / len) * 16 * liveK());
    liveLabels.push(L.marker(map.containerPointToLatLng(labelPx), {
      icon: L.divIcon({ className: 'dist-label-fixed', html: `<span style="font-size:${(12.5 * liveK()).toFixed(1)}px">${fmtLenShort(a.distanceTo(b))}</span>`, iconSize: [Math.round(70 * liveK()), Math.round(22 * liveK())], iconAnchor: [Math.round(35 * liveK()), Math.round(11 * liveK())] }),
      interactive: false, zIndexOffset: 900
    }).addTo(map));
  }
  segments.forEach(([i, j]) => {
    const a = points[i], b = points[j];
    const dist = a.distanceTo(b);
    const distTxt = fmtLenShort(dist);
    let html = distTxt;
    let iconW = Math.round(70 * liveK()), iconH = Math.round(22 * liveK());
    html = `<span style="font-size:${(13 * liveK()).toFixed(1)}px">${distTxt}</span>`;
    if (mode === 'line') {
      const brg = trueBearing(a, b);
      const decl = magneticDeclination((a.lat + b.lat) / 2, (a.lng + b.lng) / 2);
      const mag = magneticBearing(brg, decl);
      const brgShown = compassNorth === 'M' ? mag : brg;    // el norte elegido en Ajustes
      html = `<span style="line-height:1.2;display:block;text-align:center"><span style="font-size:${(14 * liveK()).toFixed(1)}px">${distTxt}</span><br><span style="font-size:${(13 * liveK()).toFixed(1)}px;color:#fbbf24;font-weight:800">${brg0(brgShown)}° ${compassNorth === 'M' ? 'M' : 'V'}</span></span>`;
      iconW = Math.round(96 * liveK()); iconH = Math.round(42 * liveK());
    }
    const aPx = map.latLngToContainerPoint(a), bPx = map.latLngToContainerPoint(b);
    const midPx = L.point((aPx.x + bPx.x) / 2, (aPx.y + bPx.y) / 2);
    const dx = bPx.x - aPx.x, dy = bPx.y - aPx.y;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    const labelPx = L.point(midPx.x + (-dy / len) * 22 * liveK(), midPx.y + (dx / len) * 22 * liveK());
    const labelLL = map.containerPointToLatLng(labelPx);
    const marker = L.marker(labelLL, {
      icon: L.divIcon({ className: 'dist-label-live', html, iconSize: [iconW, iconH], iconAnchor: [iconW / 2, iconH / 2] }),
      interactive: false, zIndexOffset: 1000
    }).addTo(map);
    liveLabels.push(marker);
  });

  // Ángulos de los vértices involucrados (el arrastrado + vecinos)
  if (n < 3) return;
  const angleIdxs = new Set([dragIndex]);
  if (closed) {
    angleIdxs.add((dragIndex - 1 + n) % n);
    angleIdxs.add((dragIndex + 1) % n);
  } else {
    if (dragIndex > 0) angleIdxs.add(dragIndex - 1);
    if (dragIndex < n - 1) angleIdxs.add(dragIndex + 1);
  }
  const ccwLive = closed ? polygonIsCCW(points) : true;

  angleIdxs.forEach(i => {
    // Ángulo interior real (puede superar 180° en vértices cóncavos)
    const info = vertexAngleInfo(points, i, closed, ccwLive);
    if (!info) return;
    const ang = info.deg;
    const prev = closed ? points[(i - 1 + n) % n] : (i > 0 ? points[i - 1] : null);
    const next = closed ? points[(i + 1) % n] : (i < n - 1 ? points[i + 1] : null);
    if (!prev || !next) return;

    const vPx = map.latLngToContainerPoint(points[i]);
    const pPx = map.latLngToContainerPoint(prev);
    const nPx = map.latLngToContainerPoint(next);
    const g = angleArcGeometry(vPx, pPx, nPx, ang);

    // Etiqueta sobre la bisectriz del arco (lado interior)
    const isMain = i === dragIndex;
    const offset = isMain ? 36 : 28;
    const labelPx = L.point(vPx.x + Math.cos(g.mid) * offset, vPx.y + Math.sin(g.mid) * offset);
    const labelLL = map.containerPointToLatLng(labelPx);
    const kA = liveK();
    const txt = `<span style="font-size:${((isMain ? 12 : 11) * kA).toFixed(1)}px">${ang.toFixed(1)}°</span>`;
    const marker = L.marker(labelLL, {
      icon: L.divIcon({
        className: 'angle-label-live',
        html: txt,
        iconSize: [Math.round((isMain ? 56 : 48) * kA), Math.round((isMain ? 24 : 20) * kA)],
        iconAnchor: [Math.round((isMain ? 28 : 24) * kA), Math.round((isMain ? 12 : 10) * kA)]
      }),
      interactive: false,
      zIndexOffset: isMain ? 1100 : 1050
    }).addTo(map);
    liveLabels.push(marker);

    // Arco visual solo en el vértice que se arrastra
    if (isMain) {
      const ARC_R = 22;
      const steps = Math.max(6, Math.ceil(Math.abs(g.sweep) * 10 / Math.PI));
      const arcLatLngs = [];
      for (let s = 0; s <= steps; s++) {
        const angR = g.a1 + g.sweep * (s / steps);
        const px = L.point(vPx.x + Math.cos(angR) * ARC_R, vPx.y + Math.sin(angR) * ARC_R);
        arcLatLngs.push(map.containerPointToLatLng(px));
      }
      const arc = L.polyline(arcLatLngs, {
        color: '#fbbf24', weight: 2, opacity: 0.9, interactive: false, lineCap: 'round'
      }).addTo(map);
      liveLabels.push(arc);
    }
  });
}

// ========== BEARING / DECLINATION ==========
/** Rumbo geodésico (norte verdadero), 0–360° */
function trueBearing(from, to) {
  const lat1 = from.lat * Math.PI / 180;
  const lat2 = to.lat * Math.PI / 180;
  const dLng = (to.lng - from.lng) * Math.PI / 180;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

/**
 * Declinación magnética (°). Este positivo = este.
 * Si el usuario cargó un valor manual (Ajustes), se usa ese.
 * Si no, se calcula con el modelo WMM2025 (wmm.js, sin conexión, válido hasta fines de 2029).
 * Si wmm.js no cargó, queda como respaldo una ESTIMACIÓN regional muy gruesa ajustada a
 * Buenos Aires (~ -9,5°) que lejos de allí puede errar varios grados.
 */
const DECL_KEY = 'medidor_decl_override';
function getDeclOverride() {
  try {
    const v = parseFloat(localStorage.getItem(DECL_KEY));
    return Number.isFinite(v) && Math.abs(v) <= 40 ? v : null;
  } catch (e) { return null; }
}
function setDeclOverride(v) {
  try {
    if (v === null) localStorage.removeItem(DECL_KEY);
    else localStorage.setItem(DECL_KEY, String(v));
  } catch (e) {}
}
function magneticDeclination(lat, lng) {
  const manual = getDeclOverride();
  if (manual !== null) return manual;
  if (typeof wmmDeclination === 'function') return wmmDeclination(lat, lng);
  if (lat >= -56 && lat <= -20 && lng >= -75 && lng <= -48) {
    const dLat = lat + 34.6;
    const dLng = lng + 58.4;
    return -9.5 + 0.18 * dLat - 0.06 * dLng - 0.004 * dLat * dLat;
  }
  return -10 * Math.sin(lng * Math.PI / 180) * Math.cos(lat * Math.PI / 180);
}

function magneticBearing(trueBrg, decl) {
  // Magnético = Verdadero − declinación (declinación este = positiva)
  return (trueBrg - decl + 360) % 360;
}

function brg0(deg) { return String(Math.round((((deg % 360) + 360) % 360)) % 360); }

function bearingCardinal(deg) {
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'];
  const idx = Math.round(deg / 22.5) % 16;
  return dirs[idx];
}

// ========== HISTORY ==========
function snapshotPoints() { return points.map(p => ({ lat: p.lat, lng: p.lng })); }
function pushHistory() {
  undoHistory = undoHistory.slice(0, historyIndex + 1);
  undoHistory.push(snapshotPoints());
  historyIndex = undoHistory.length - 1;
  if (undoHistory.length > 50) { undoHistory.shift(); historyIndex--; }
  updateUndoRedoUI();
}
function applySnapshot(snap) {
  points = (snap || []).map(p => L.latLng(p.lat, p.lng));
  rebuildMarkers();
  redraw();
  updateUndoRedoUI();
}
function undo() {
  if (isLocked) return;
  if (poiMode) return undoPoi();
  if (historyIndex <= 0) { if (historyIndex === 0) { historyIndex = -1; applySnapshot([]); } return; }
  historyIndex--;
  applySnapshot(undoHistory[historyIndex]);
}
function redo() {
  if (isLocked) return;
  if (poiMode) return redoPoi();
  if (historyIndex >= undoHistory.length - 1) return;
  historyIndex++;
  applySnapshot(undoHistory[historyIndex]);
}
function resetHistory() { undoHistory = []; historyIndex = -1; updateUndoRedoUI(); }
function updateUndoRedoUI() {
  const undoBtn = document.getElementById('undoBtn');
  const redoBtn = document.getElementById('redoBtn');
  if (poiMode) {
    const canUndo = !isLocked && poiSession.length > 0;
    const canRedo = !isLocked && poiSessionRedo.length > 0;
    if (undoBtn) {
      undoBtn.disabled = !canUndo;
      undoBtn.title = canUndo ? 'Deshacer último POI' : 'Nada para deshacer';
      undoBtn.style.opacity = canUndo ? '1' : '0.35';
    }
    if (redoBtn) {
      redoBtn.disabled = !canRedo;
      redoBtn.title = canRedo ? 'Rehacer POI' : 'Nada para rehacer';
      redoBtn.style.opacity = canRedo ? '1' : '0.35';
    }
    updateClearBtnState();
    return;
  }
  // Solo con medición en curso (puntos o historial de la sesión activa)
  const inSession = drawingActive || points.length > 0 || undoHistory.length > 0;
  const canUndo = !isLocked && inSession && historyIndex >= 0 &&
    (historyIndex > 0 || (undoHistory[0] && undoHistory[0].length > 0));
  const canRedo = !isLocked && inSession && historyIndex < undoHistory.length - 1;
  if (undoBtn) {
    undoBtn.disabled = !canUndo;
    undoBtn.title = canUndo ? 'Deshacer' : 'Nada para deshacer';
    undoBtn.style.opacity = canUndo ? '1' : '0.35';
  }
  if (redoBtn) {
    redoBtn.disabled = !canRedo;
    redoBtn.title = canRedo ? 'Rehacer' : 'Nada para rehacer';
    redoBtn.style.opacity = canRedo ? '1' : '0.35';
  }
}

// ========== POINTS ==========
function addPoint(latlng, insertAt = null) {
  if (isLocked) return;
  if (!drawingActive && !(trackMode && gpsWatchId !== null)) return;
  if (insertAt !== null) points.splice(insertAt, 0, latlng);
  else points.push(latlng);
  // Grabando por GPS se agrega al final: alcanza con sumar el marcador nuevo (rehacerlos todos crece con el cuadrado de los puntos)
  if (insertAt === null && gpsWatchId !== null && markers.length === points.length - 1) markers.push(makeVertexMarker(latlng, points.length - 1));
  else rebuildMarkers();
  redraw();
  pushHistory();
  updateClearBtnState();
  // Imán de cierre solo al agregar al final en modo distancia
  if (insertAt === null && mode === 'line' && points.length >= 3) {
    const last = points[points.length - 1];
    if (gpsWatchId !== null && trackMode) {
      // Grabando por GPS: solo cuenta como "volver al inicio" si de verdad se alejó y regresó (ver recLoopReady)
      const d = last.distanceTo(points[0]), thr = recCloseMeters();
      if (points.length <= 3) { recMaxFromStart = 0; recCloseArmed = true; }
      if (d > recMaxFromStart) recMaxFromStart = d;
      if (d > thr * 2) recCloseArmed = true;
      if (recCloseArmed && recMaxFromStart >= thr * 2.5 && d <= thr) { recCloseArmed = false; offerClosePolygon(); }
    } else if (last.distanceTo(points[0]) <= closeThresholdMeters()) offerClosePolygon();
    else hintNearEnds();
  }
}

// Cierre de polígono al grabar un recorrido: distancias fijas en metros (no dependen del zoom) para que el GPS recién
// estabilizado o una caminata en línea recta no disparen el aviso.
let recMaxFromStart = 0, recCloseArmed = true;
function recCloseMeters() { return Math.min(100, Math.max(15, 3 * (+settings.gpsMinStep || 3))); }
/** ¿El recorrido se alejó del inicio y volvió cerca? Se calcula sobre todos los puntos */
function recLoopReady() {
  if (points.length < 4) return false;
  const thr = recCloseMeters();
  let far = 0;
  for (let i = 1; i < points.length; i++) { const d = points[i].distanceTo(points[0]); if (d > far) far = d; }
  return far >= thr * 2.5 && points[points.length - 1].distanceTo(points[0]) <= thr;
}
/** Más permisivo, para cuando el recorrido ya se detuvo: ¿terminó cerca del inicio respecto de lo que caminó? (lotes chicos, GPS con poca precisión) */
function recLoopLoose() {
  if (points.length < 4) return false;
  let L2 = 0;
  for (let i = 1; i < points.length; i++) L2 += points[i].distanceTo(points[i - 1]);
  const d = points[points.length - 1].distanceTo(points[0]);
  return L2 >= 3 * recCloseMeters() && d <= Math.max(recCloseMeters(), 0.15 * L2);
}
const CLOSE_HOWTO = 'Para medirlo como superficie: arrastrá el último punto hasta ponerlo encima del primero (aparece un círculo ámbar, el imán) y soltá; la app te pregunta si cerrar. Si querés dejarlo como recorrido, tocá Guardar.';

/** Imán entre mediciones: si el punto cae cerca de un vértice (o, si no, de un lado) de otra medición guardada y visible, lo pega ahí */
const SNAP_PX = 18;
function snapToNeighbors(ll) {
  if (!map || settings.snapAdj === false || !ll) return null;
  const pt = map.latLngToContainerPoint(ll);
  let bestV = null, dV = SNAP_PX, bestE = null, dE = SNAP_PX * 0.75;
  for (const it of saved) {
    if (it.id === editingId || it.visible === false || !it.points || it.points.length < 1) continue;
    const kind = savedKindOf(it);
    if ((kind !== 'polygon' && kind !== 'line' && kind !== 'track') || hiddenKinds.has(kind)) continue;
    const pp = it.points.map(p => map.latLngToContainerPoint([p.lat, p.lng]));
    pp.forEach((q, i) => { const d = pt.distanceTo(q); if (d < dV) { dV = d; bestV = it.points[i]; } });
    const n = pp.length, m = kind === 'polygon' ? n : n - 1;
    for (let i = 0; i < m; i++) {
      const c = L.LineUtil.closestPointOnSegment(pt, pp[i], pp[(i + 1) % n]);
      const d = pt.distanceTo(c);
      if (d < dE) { dE = d; bestE = map.containerPointToLatLng(c); }
    }
  }
  if (bestV) return L.latLng(bestV.lat, bestV.lng);
  return bestE;
}
let snapFlashT = null;
function flashSnapMagnet(at) {
  showCloseMagnet(at);
  clearTimeout(snapFlashT);
  snapFlashT = setTimeout(hideCloseMagnet, 700);
}
/** Distancia (m) equivalente a ~32 px en el zoom actual — imán de cierre */
function closeThresholdMeters() {
  if (!map) return 8;
  const c = map.getCenter();
  const a = map.latLngToContainerPoint(c);
  const b = map.containerPointToLatLng(L.point(a.x + 32, a.y));
  return Math.max(4, c.distanceTo(b));
}

function showCloseMagnet(at, strong) {
  const st = strong ? { radius: 22, weight: 4, opacity: 1, fillOpacity: 0.4 } : { radius: 18, weight: 2, opacity: 0.95, fillOpacity: 0.18 };
  if (!closeMagnet) {
    closeMagnet = L.circleMarker(at, Object.assign({ color: '#fbbf24', fillColor: '#fbbf24', interactive: false }, st)).addTo(map);
  } else {
    closeMagnet.setLatLng(at);
    closeMagnet.setStyle(st); closeMagnet.setRadius(st.radius);
  }
}
function hideCloseMagnet() {
  if (closeMagnet) { map.removeLayer(closeMagnet); closeMagnet = null; }
}

async function offerClosePolygon() {
  if (closePromptOpen || mode !== 'line' || points.length < 3) return;
  closePromptOpen = true;
  hideCloseMagnet();
  const rec = trackMode;   // viene de un recorrido grabado por GPS
  const stopped = rec && gpsWatchId === null;   // la grabación ya está detenida
  const ok = await confirmToast({
    title: rec ? '¿Cerrar superficie?' : '¿Cerrar polígono?',
    message: stopped ? 'El recorrido termina cerca del punto de partida. ¿Querés cerrarlo y pasar a Superficie para medir el área y guardarla? Si no, queda como recorrido.'
           : rec ? 'Volviste cerca del punto de partida. Si cerrás, se detiene la grabación y pasás a Superficie para medirla y guardarla.'
                 : 'El extremo está cerca del inicio. ¿Querés cerrar polígono y pasar a Superficie?',
    confirmLabel: rec ? 'Cerrar superficie' : 'Cerrar polígono',
    cancelLabel: stopped ? 'Dejar como recorrido' : rec ? 'Seguir grabando' : 'Seguir en modo distancia'
  });
  closePromptOpen = false;
  if (!ok && stopped && mode === 'line') toast({ type: 'info', title: 'Queda como recorrido', message: CLOSE_HOWTO, duration: 10000 });
  if (!ok || mode !== 'line' || points.length < 3) return;
  // Quitar el punto casi coincidente con el inicio para no dejar un segmento de 0 m
  const last = points[points.length - 1];
  if (last.distanceTo(points[0]) <= (rec ? recCloseMeters() : closeThresholdMeters())) points.pop();
  if (points.length < 3) return;
  rebuildMarkers();
  setMode('polygon');
  setDrawingActive(true);   // la superficie queda como una medición en curso: se puede editar y guardar (sin esto, Guardar quedaba apagado y todo bloqueado)
  pushHistory();
  toast({ type: 'success', title: 'Polígono cerrado', message: 'Pasó a modo Superficie.', duration: 2200 });
}
/** Crea (y agrega al mapa) el marcador del vértice `idx` con sus manejadores de arrastre */
function makeVertexMarker(ll, idx) {
  const m = L.marker(ll, { icon: vertexIcon(false, isLocked), draggable: false, keyboard: false }).addTo(map);
  const attachHandlers = () => {
    const iconEl = m.getElement();
    if (!iconEl) return;
    iconEl.style.touchAction = 'none';
    const handler = (e) => startDrag(idx, e);
    iconEl.addEventListener('pointerdown', handler, { passive: false });
    iconEl.addEventListener('touchstart', handler, { passive: false });
    iconEl.addEventListener('mousedown', handler, { passive: false });
  };
  // getElement() puede ser null justo después de addTo; reintentar en el próximo frame
  if (m.getElement()) attachHandlers();
  else {
    m.once('add', () => requestAnimationFrame(attachHandlers));
    requestAnimationFrame(attachHandlers);
  }
  return m;
}
function rebuildMarkers() {
  selectedVertex = -1; positionVertexBtn();
  try { updatePinnedHandle(); } catch (e) {}   // sin selección no queda manija, línea ni punto flotando (ej. tras «Borrar punto», deshacer, limpiar)
  markers.forEach(m => map.removeLayer(m));
  markers = [];
  points.forEach((ll, idx) => markers.push(makeVertexMarker(ll, idx)));
}

// ========== DRAW ==========
function updateGeometry() {
  // En distancia/recorrido la polilínea se reutiliza (setLatLngs) en lugar de quitarla y crearla en cada punto
  const reuse = mode === 'line' && !!lineLayer && !polyLayer && points.length >= 2;
  if (polyLayer) map.removeLayer(polyLayer);
  if (lineLayer && !reuse) map.removeLayer(lineLayer);
  polyLayer = null;
  if (!reuse) lineLayer = null;
  if (points.length < 2) { updateMetrics(0, 0); clearKinkMarkers(); updateSelfIntersectWarning(false); return; }
  if (mode === 'polygon') {
    lineLayer = L.polyline(points, { color: themeColor, weight: 3 }).addTo(map);
    if (points.length >= 3) polyLayer = L.polygon(points, { color: themeColor, fillColor: themeColor, fillOpacity: 0.22, weight: 3 }).addTo(map);
    calcPolygon();
  } else {
    if (reuse) lineLayer.setLatLngs(points).setStyle({ color: themeColor, weight: 3 });
    else lineLayer = L.polyline(points, { color: themeColor, weight: 3 }).addTo(map);
    calcLine();
  }
}
function redraw() {
  try { syncLineBusy(); } catch (e) {}
  try { if (!dragging && (selectedVertex >= points.length || (selectedVertex < 0 && (armRing || guideLine || touchDot)))) { if (selectedVertex >= points.length) selectedVertex = -1; positionVertexBtn(); updatePinnedHandle(); } } catch (e) {}   // red de seguridad: nada flotando sin selección
  scheduleDraftSave();
  midMarkers.forEach(m => map.removeLayer(m));
  labels.forEach(l => map.removeLayer(l));
  midMarkers = []; labels = [];
  updateGeometry();
  const n = points.length;
  updateClearBtnState();
  updateSessionButtons();
  if (n < 2) return;
  // Durante la grabación GPS: solo la línea y puntos chicos, sin etiquetas
  if (gpsWatchId !== null) return;
  const segmentCount = (mode === 'polygon' && n >= 3) ? n : n - 1;
  for (let i = 0; i < segmentCount; i++) {
    const a = points[i], b = points[(i + 1) % n];
    const dist = a.distanceTo(b);
    const aPx = map.latLngToContainerPoint(a), bPx = map.latLngToContainerPoint(b);
    const midPx = L.point((aPx.x + bPx.x) / 2, (aPx.y + bPx.y) / 2);
    const dx = bPx.x - aPx.x, dy = bPx.y - aPx.y;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    const labelPx = L.point(midPx.x + (-dy / len) * 18, midPx.y + (dx / len) * 18);
    const labelLL = map.containerPointToLatLng(labelPx);
    const midLL = map.containerPointToLatLng(midPx);
    const distTxt = fmtLenShort(dist);
    const zDraw = map.getZoom();
    const scaleDraw = Math.pow(1.18, zDraw - 15);
    const fontDraw = Math.max(10, Math.min(22, 11.5 * scaleDraw));
    let html, iconW, iconH;
    if (mode === 'line') {
      const brg = trueBearing(a, b);
      const decl = magneticDeclination((a.lat + b.lat) / 2, (a.lng + b.lng) / 2);
      const mag = magneticBearing(brg, decl);
      const brgShown = compassNorth === 'M' ? mag : brg;     // el norte elegido en Ajustes (V o M)
      html = `<span style="font-size:${(fontDraw * 1.15).toFixed(1)}px;line-height:1.2">${distTxt}<br><span style="font-size:${(fontDraw * 1.05).toFixed(1)}px;color:#fbbf24;font-weight:800">${brg0(brgShown)}° ${compassNorth === 'M' ? 'M' : 'V'}</span></span>`;
      iconW = Math.round(fontDraw * 6);
      iconH = Math.round(fontDraw * 3.2);
    } else {
      html = `<span style="font-size:${fontDraw}px">${distTxt}</span>`;
      iconW = Math.round(fontDraw * 4.2);
      iconH = Math.round(fontDraw * 1.5);
    }
    const label = L.marker(labelLL, {
      icon: L.divIcon({
        className: 'dist-label',
        html,
        iconSize: [iconW, iconH],
        iconAnchor: [Math.round(iconW / 2), Math.round(iconH / 2)]
      }),
      interactive: false
    }).addTo(map);
    labels.push(label);
    if (!isLocked && appView === 'medir') {
      const mid = L.marker(midLL, { icon: midIcon }).addTo(map);
      mid.on('click', (e) => { L.DomEvent.stopPropagation(e); if (isLocked) return; addPoint(midLL, i + 1); });
      midMarkers.push(mid);
    }
  }
}
function calcPolygon() {
  if (points.length < 3) {
    updateMetrics(0, points.length === 2 ? points[0].distanceTo(points[1]) : 0);
    updateSelfIntersectWarning(false);
    clearKinkMarkers();
    return;
  }
  try {
    const coords = points.map(p => [p.lng, p.lat]);
    coords.push(coords[0]);
    const area = turf.area(turf.polygon([coords]));
    let perim = 0;
    for (let i = 0; i < points.length; i++) perim += points[i].distanceTo(points[(i + 1) % points.length]);
    updateMetrics(area, perim);
    const kinks = turf.kinks(turf.polygon([coords]));
    if (kinks && kinks.features && kinks.features.length > 0) {
      updateSelfIntersectWarning(true);
      drawKinkMarkers(kinks.features);
    } else {
      updateSelfIntersectWarning(false);
      clearKinkMarkers();
    }
  } catch (e) { updateMetrics(0, 0); }
}
function calcLine() {
  let d = 0;
  for (let i = 0; i < points.length - 1; i++) d += points[i].distanceTo(points[i + 1]);
  updateMetrics(0, d);
  updateSelfIntersectWarning(false);
  clearKinkMarkers();
}
// Medidas en vivo: números flotantes en un costado de la pantalla (solo al crear/editar)
const SHOW_LIVE_READOUT = false;   // true = vuelve a mostrar los números flotantes del costado derecho
let liveArea = 0, liveDist = 0;
function removeLiveBadge() { document.getElementById('liveReadout')?.classList.remove('on'); }
const lrItem = (cap, val, sub) =>
  `<div class="lr-item"><div class="lr-cap">${cap}</div><div class="lr-val">${val}</div>${sub ? `<div class="lr-sub">${sub}</div>` : ''}</div>`;
function clearReadoutTint(el) { el.style.removeProperty('--label-center'); el.style.removeProperty('--label-mid'); }

// ========== TARJETA DE MEDIDAS (nueva medición / edición / recorrido) ==========
// Una sola fila, arriba a la izquierda, bajo la barra superior: superficie, perímetro y altitud media s.n.m.
let mcElev = { sig: '', text: '…', timer: null };
function measureElevSig() { return (trackMode ? 'track' : mode) + '|' + points.map(p => p.lat.toFixed(5) + ',' + p.lng.toFixed(5)).join(';'); }
/** Altitud media de lo que se está midiendo (se pide con una pausa para no consultar en cada movimiento del dedo) */
function scheduleMeasureElev(sig) {
  if (mcElev.sig === sig) return;
  mcElev.sig = sig; mcElev.text = '…';
  clearTimeout(mcElev.timer);
  const poly = !trackMode && mode === 'polygon';
  if (points.length < (poly ? 3 : 2)) { mcElev.text = '—'; return; }
  const pts = points.map(p => L.latLng(p.lat, p.lng));
  mcElev.timer = setTimeout(async () => {
    let txt = '—';
    try {
      let vals;
      if (poly) {
        const { lls, inner, extra } = polygonElevStats({ points: pts });
        const z = await fetchElevations(lls.concat(extra, inner));
        const zi = z.slice(lls.length + extra.length).filter(v => v !== null);
        const zb = z.slice(0, lls.length + extra.length).filter(v => v !== null);
        vals = zi.length >= 3 ? zi : zb;
      } else {
        const smp = lineSamples(pts);
        vals = smp ? (await fetchElevations(smp.samples.map(x => x.ll))).filter(v => v !== null) : [];
      }
      if (vals && vals.length) txt = fmtElev(vals.reduce((a, b) => a + b, 0) / vals.length);
    } catch (e) {}
    if (mcElev.sig !== sig) return;      // mientras tanto cambió la medición
    mcElev.text = txt;
    renderMeasureCard();
  }, 900);
}
function removeMeasureCard() { document.getElementById('measureCard')?.classList.remove('on'); }
setInterval(() => {   // el tiempo de grabación avanza solo, sin esperar a un punto nuevo
  const t = document.getElementById('mcTime');
  if (t && gpsLive.recStart) t.textContent = dimClock((gpsLive.recMs + Date.now() - gpsLive.recStart) / 1000);
}, 1000);
function renderMeasureCard() {
  const el = document.getElementById('measureCard');
  if (!el) return;
  const info = document.getElementById('infoPanel');
  const infoOpen = !!(info && !info.classList.contains('hidden'));
  const recording = gpsWatchId !== null;
  const active = (drawingActive || trackMode || !!editingId) && !infoOpen && !poiMode && (appView === 'medir' || recording);
  const poly = !trackMode && mode === 'polygon';
  if (!active || points.length < (poly ? 3 : 2) && !(trackMode && recording && points.length >= 1)) { removeMeasureCard(); return; }
  const cell = (cap, val, cls) => `<div class="mc-cell"><div class="mc-cap">${cap}</div><div class="mc-val ${cls || ''}">${val}</div></div>`;
  let html;
  if (poly) {
    const am = areaMain(liveArea);
    html = cell('Superficie', `${nf2.format(am.v)} ${am.u}`) + cell('Perímetro', fmtLenShort(liveDist));
  } else {
    html = cell(trackMode ? 'Recorrido' : 'Largo', fmtLenShort(liveDist));
    if (trackMode) {
      const secs = (gpsLive.recMs + (gpsLive.recStart ? Date.now() - gpsLive.recStart : 0)) / 1000;
      html += cell('Velocidad', fmtSpeed(gpsLive.speed), 'mc-spd');
      if (secs > 5 && liveDist > 0) html += cell('Prom.', fmtSpeed(liveDist / secs));
    }
  }
  scheduleMeasureElev(measureElevSig());
  // grabando: la altura media va en una segunda fila (en una sola no entra en pantallas angostas)
  if (trackMode) {
    const tsecs = (gpsLive.recMs + (gpsLive.recStart ? Date.now() - gpsLive.recStart : 0)) / 1000;
    html = '<div class="mc-row">' + html + '</div><div class="mc-row mc-row2">' + cell('Tiempo', `<span id="mcTime">${dimClock(tsecs)}</span>`, 'mc-time') + cell('Alt. media', mcElev.text, 'mc-alt') + '</div>';
  }
  else {
    html += cell('Alt. media', mcElev.text, 'mc-alt');
    if (poly && liveSelfIntersect) html += cell('Atención', 'Se cruza', 'mc-warn');
    html = '<div class="mc-row">' + html + '</div>';
  }
  el.innerHTML = html;
  el.classList.add('on');
  positionMeasureCard();
  setTimeout(positionMeasureCard, 300);   // el panel puede estar todavía acomodándose
}
/** La tarjeta de medidas va pegada arriba del panel de acción (alineada a su borde derecho y sin pasarse de su ancho) */
function positionMeasureCard() {
  const el = document.getElementById('measureCard');
  const tb = document.getElementById('bottomToolbar');
  if (!el || !tb) return;
  const r = tb.getBoundingClientRect();
  if (!r.width) return;
  el.style.top = 'auto';
  el.style.bottom = Math.round(window.innerHeight - r.top + 6) + 'px';
  el.style.left = 'auto';
  el.style.right = Math.round(document.documentElement.clientWidth - r.right) + 'px';   // pegada al borde derecho del panel
  el.style.maxWidth = Math.round(r.width) + 'px';
}
(function watchMeasureCardAnchor() {
  const tb = document.getElementById('bottomToolbar');
  if (tb && window.ResizeObserver) new ResizeObserver(() => positionMeasureCard()).observe(tb);
  window.addEventListener('resize', positionMeasureCard);
})();

function updateLiveBadge() {
  const el = document.getElementById('liveReadout');
  if (!el) return;
  updateViewSwitchUI();
  if (!SHOW_LIVE_READOUT) { removeLiveBadge(); renderMeasureCard(); return; }   // en lugar de los números flotantes: tarjeta compacta arriba
  const info = document.getElementById('infoPanel');
  const infoOpen = !!(info && !info.classList.contains('hidden'));
  const recording = gpsWatchId !== null;
  const active = (drawingActive || trackMode || !!editingId) && !infoOpen && !poiMode && (appView === 'medir' || recording);
  if (!active || (points.length < 2 && !(trackMode && recording))) {
    clearReadoutTint(el); removeLiveBadge(); return;
  }
  clearReadoutTint(el);
  const item = lrItem;
  const bearingItem = (brg, ref) => {
    if (brg === null || !ref) return item('Rumbo', '—');
    const mag = magneticBearing(brg, magneticDeclination(ref.lat, ref.lng));
    return item('Rumbo', `${brg0(brg)}° V`, `${brg0(mag)}° M · ${bearingCardinal(brg)}`);
  };
  let html;
  if (trackMode) {
    const n = points.length;
    const speedTxt = (v) => v === null ? '—' : (isImp() ? `${(v * 2.23694).toFixed(1)} mph` : `${(v * 3.6).toFixed(1)} km/h`);
    // Rumbo: el del GPS en marcha; si no, el del último tramo
    let brg = gpsLive.heading;
    if (brg === null && n >= 2) brg = trueBearing(points[n - 2], points[n - 1]);
    const brgHtml = bearingItem(brg, n >= 1 ? points[n - 1] : null);
    const secs = (gpsLive.recMs + (gpsLive.recStart ? Date.now() - gpsLive.recStart : 0)) / 1000;
    const avg = secs > 5 && liveDist > 0 ? liveDist / secs : null;
    html = item('Recorrido', fmtLenShort(liveDist))
      + brgHtml
      + item('Tiempo', dimClock(secs))
      + item('Velocidad', speedTxt(gpsLive.speed), avg !== null ? `prom. ${speedTxt(avg)}` : '')
      + (gpsLive.msg ? item('GPS', gpsLive.msg) : '');
  } else if (mode === 'polygon' && points.length >= 3) {
    const am = areaMain(liveArea);
    html = item('Superficie', `${nf2.format(am.v)} ${am.u}`, areaSub(liveArea)) + item('Perímetro', fmtLenShort(liveDist));
    if (liveSelfIntersect) {
      html += '<div class="lr-item lr-warn"><div class="lr-cap">Atención</div><div class="lr-val">Se cruza</div><div class="lr-sub">la superficie puede ser incorrecta</div></div>';
    }
  } else {
    html = item(mode === 'polygon' ? 'Distancia' : 'Largo', fmtLenShort(liveDist));
    if (mode === 'line' && points.length >= 2) {
      // Rumbo del último tramo (verdadero y magnético)
      html += bearingItem(trueBearing(points[points.length - 2], points[points.length - 1]), points[points.length - 1]);
    }
  }
  el.innerHTML = html;
  el.classList.add('on');
}
function updateMetrics(areaM2, distM) {
  liveArea = areaM2; liveDist = distM;
  updateLiveBadge();
}
const APP_VERSION = '2026.12.05-v2-271';
let liveSelfIntersect = false; // el polígono se cruza a sí mismo (los marcadores rojos ya lo señalan)
function updateSelfIntersectWarning(show) {
  const v = !!show;
  if (v === liveSelfIntersect) return;
  liveSelfIntersect = v;
  updateLiveBadge();
}
function drawKinkMarkers(features) {
  clearKinkMarkers();
  features.forEach(f => {
    if (!f.geometry || !f.geometry.coordinates) return;
    const [lng, lat] = f.geometry.coordinates;
    kinkMarkers.push(L.marker([lat, lng], { icon: kinkIcon, interactive: false }).addTo(map));
  });
}
function clearKinkMarkers() {
  kinkMarkers.forEach(m => map.removeLayer(m));
  kinkMarkers = [];
}

// ========== SAVED LAYERS (read-only) ==========
function formatDist(m) {
  return fmtLenShort(m);
}

function computeItemStats(item) {
  const latlngs = item.points.map(p => L.latLng(p.lat, p.lng));
  const n = latlngs.length;
  const segs = [];
  const isPoly = item.mode === 'polygon' && n >= 3;
  const segCount = isPoly ? n : n - 1;
  let total = 0;
  for (let i = 0; i < segCount; i++) {
    const a = latlngs[i], b = latlngs[(i + 1) % n];
    const d = a.distanceTo(b);
    total += d;
    segs.push(d);
  }
  let area = 0;
  if (isPoly) {
    try {
      const coords = latlngs.map(p => [p.lng, p.lat]);
      coords.push(coords[0]);
      area = turf.area(turf.polygon([coords]));
    } catch (e) {}
  }
  return { latlngs, segs, total, area, isPoly };
}

function clearInspectLayers() {
  inspectLayers.forEach(l => map.removeLayer(l));
  inspectLayers = [];
  hideFixedCompass();
}

/** Orientación del polígono: true = antihorario (en plano local, x=este, y=norte) */
function polygonIsCCW(latlngs) {
  const n = latlngs.length;
  if (n < 3) return true;
  const lat0 = latlngs[0].lat, lng0 = latlngs[0].lng;
  const k = Math.cos(lat0 * Math.PI / 180);
  let s = 0;
  for (let i = 0; i < n; i++) {
    const a = latlngs[i], b = latlngs[(i + 1) % n];
    const ax = (a.lng - lng0) * k, ay = a.lat - lat0;
    const bx = (b.lng - lng0) * k, by = b.lat - lat0;
    s += ax * by - bx * ay;
  }
  return s >= 0;
}

/**
 * Ángulo en el vértice i, calculado con rumbos geodésicos.
 * - Polígono cerrado: ángulo INTERIOR real (0–360°; >180° = vértice cóncavo/reflejo).
 * - Línea abierta: ángulo geométrico entre tramos (0–180°).
 * Devuelve null si falta un vecino o hay puntos coincidentes.
 */
function vertexAngleInfo(latlngs, i, closed, ccw) {
  const n = latlngs.length;
  if (n < 3) return null;
  const prev = closed ? latlngs[(i - 1 + n) % n] : (i > 0 ? latlngs[i - 1] : null);
  const curr = latlngs[i];
  const next = closed ? latlngs[(i + 1) % n] : (i < n - 1 ? latlngs[i + 1] : null);
  if (!prev || !next) return null;
  const R = 111320, k = Math.cos(curr.lat * Math.PI / 180);
  const d = (p) => Math.hypot((p.lng - curr.lng) * R * k, (p.lat - curr.lat) * R);
  if (d(prev) < 0.01 || d(next) < 0.01) return null;
  const bP = trueBearing(curr, prev), bN = trueBearing(curr, next);
  const swing = (((bN - bP) % 360) + 360) % 360; // giro antihorario de "siguiente" a "anterior"
  if (!closed) return { deg: swing > 180 ? 360 - swing : swing, reflex: false };
  const isCCW = (ccw === undefined) ? polygonIsCCW(latlngs) : ccw;
  const deg = isCCW ? swing : 360 - swing;
  return { deg, reflex: deg > 180 };
}

/** Geometría del arco en pantalla (Mercator es conforme: los ángulos se conservan). */
function angleArcGeometry(vPx, pPx, nPx, deg) {
  const a1 = Math.atan2(pPx.y - vPx.y, pPx.x - vPx.x);
  const a2 = Math.atan2(nPx.y - vPx.y, nPx.x - vPx.x);
  let sweep = a2 - a1;
  while (sweep <= -Math.PI) sweep += 2 * Math.PI;
  while (sweep > Math.PI) sweep -= 2 * Math.PI;
  if (deg > 180) sweep = sweep > 0 ? sweep - 2 * Math.PI : sweep + 2 * Math.PI;
  return { a1, sweep, mid: a1 + sweep / 2 };
}

// ---- Brújula fija (esquina superior derecha, bajo la barra de arriba) mientras hay una Consulta abierta ----
const COMPASS_SIZE = 66;   // píxeles del círculo en 1× (2× = el doble)
const COMPASS_SCALE_KEY = 'medidor_compass_scale';
let compassScale = 1;
try { const v = parseInt(localStorage.getItem(COMPASS_SCALE_KEY), 10); if (v >= 2) compassScale = 2; } catch (e) {}   // solo 1× y 2× (un 3× guardado antes pasa a 2×)
function applyCompassScale() {
  const px = Math.min(COMPASS_SIZE * compassScale, Math.floor(window.innerWidth * 0.5));
  const svg = document.getElementById('compassSvg');
  if (svg) { svg.setAttribute('width', px); svg.setAttribute('height', Math.round(px * 1.25)); }
  const cap = document.getElementById('compassCaption');
  const stemW = 0.85 * px / 64 + 1;   // +1 px de espesor: la línea y el borde de la etiqueta se ven como una sola pieza
  if (cap) cap.style.borderWidth = stemW.toFixed(2) + 'px';
  const stem = document.getElementById('compassStem'); if (stem) stem.setAttribute('stroke-width', (stemW * 64 / px).toFixed(3));
  //   // mismo grosor que la línea vertical: flecha, línea y etiqueta se ven como una sola pieza   // el dibujo es 64×80: flecha arriba, línea abajo
  const sw = document.getElementById('swScale');
  if (sw) { sw.dataset.pos = compassScale === 2 ? '1' : '0'; sw.setAttribute('aria-checked', compassScale === 2 ? 'true' : 'false'); }
}
function setCompassScale(n) {
  compassScale = n === 2 ? 2 : 1;
  try { localStorage.setItem(COMPASS_SCALE_KEY, String(compassScale)); } catch (e) {}
  applyCompassScale(); positionFixedCompass();
}
function positionFixedCompass() {
  const el = document.getElementById('fixedCompass');
  if (!el || el.classList.contains('hidden')) return;
  // La brújula va arriba a la derecha
  el.style.top = 'max(12px, env(safe-area-inset-top, 12px))'; el.style.right = '12px';
  document.documentElement.style.setProperty('--compass-w', Math.round(el.getBoundingClientRect().width + 24) + 'px');   // ancho que la tarjeta de medidas debe dejar libre
}
// La brújula es permanente.
// El aro toma el color de la medición consultada (gris si no hay ninguna).
function syncFixedCompass() {
  const el = document.getElementById('fixedCompass');
  if (!el) return;
  const show = true;
  el.classList.toggle('hidden', !show);
  const ring = document.getElementById('fixedCompassRing');
  if (ring) ring.setAttribute('stroke', inspectItem ? safeColor(inspectItem.color) : '#94a3b8');
  if (show) { applyCompassScale(); positionFixedCompass(); }
  compassActive(show);
}

// ========== BRÚJULA ==========
// La flecha verde, su línea y la etiqueta quedan fijas (hacia donde mirás); la rosa de los vientos gira debajo para
// mostrar dónde está el norte. El mapa no rota. Fuente: sensor del teléfono (corregido por declinación) y, si te movés
// rápido, el rumbo del GPS. Etiqueta: rumbo verdadero (V) · magnético (M) · punto cardinal.
let compassNorth = 'V';   // norte al que apunta la rosa: 'V' verdadero | 'M' magnético
try { if (localStorage.getItem('medidor_norte') === 'M') compassNorth = 'M'; } catch (e) {}
function setCompassNorth(n) {
  compassNorth = n === 'M' ? 'M' : 'V';
  try { localStorage.setItem('medidor_norte', compassNorth); } catch (e) {}
  syncNorthUI(); compassLastTxt = ''; renderCompass(); try { updateNavLabel(); } catch (e) {}
  // paneles de consulta abiertos (POI, mediciones): resalta el rumbo elegido sin cerrarlos
  document.querySelectorAll('.cap-grid:not(.cap-one) .cap-n').forEach(el => el.classList.toggle('on', el.textContent.trim().endsWith(' ' + compassNorth)));
  try { if (inspectItem) refreshInspectOverlays(); } catch (e) {}
}
// Etiquetas en el mapa: 'on' | 'ghost' (translúcido) | 'off'
let labelMode = 'on';
try { const v = localStorage.getItem('medidor_etiquetas'); if (v === 'ghost' || v === 'off') labelMode = v; } catch (e) {}
function setLabelMode(m) {
  labelMode = (m === 'ghost' || m === 'off') ? m : 'on';
  try { localStorage.setItem('medidor_etiquetas', labelMode); } catch (e) {}
  syncLabelUI();
}
function syncLabelUI() {
  document.body.classList.toggle('lbl-ghost', labelMode === 'ghost');
  document.body.classList.toggle('lbl-off', labelMode === 'off');
  document.querySelectorAll('.lbl-pick').forEach(b => b.setAttribute('aria-pressed', b.dataset.lbl === labelMode ? 'true' : 'false'));
}
function syncNorthUI() {
  const swN = document.getElementById('swNorth');
  if (swN) { swN.dataset.pos = compassNorth === 'M' ? '1' : '0'; swN.setAttribute('aria-checked', compassNorth === 'M' ? 'true' : 'false'); }
  document.querySelectorAll('.north-pick').forEach(b => b.setAttribute('aria-pressed', b.dataset.north === compassNorth ? 'true' : 'false'));
}
let compassSensor = { h: null, t: 0, acc: null };     // rumbo verdadero según el sensor
let compassGps = { h: null, speed: 0, t: 0 };
let compassShown = 0, compassSeeded = false, compassTimer = null, compassOn = false, compassLastTxt = '';
const wrap360 = (d) => ((d % 360) + 360) % 360;
const shortDiff = (from, to) => { let d = wrap360(to - from); if (d > 180) d -= 360; return d; };

let gpsSpeed = { v: null, t: 0 }, gpsPrevFix = null;
/** Velocidad (m/s) del último fijo: la del GPS si existe; si no, desplazamiento / tiempo entre fijos (con zona muerta por el ruido) */
function noteGpsSpeed(c) {
  const now = Date.now();
  let v = (typeof c.speed === 'number' && isFinite(c.speed) && c.speed >= 0) ? c.speed : null;
  if (v === null && gpsPrevFix) {
    const dt = (now - gpsPrevFix.t) / 1000;
    if (dt >= 0.8 && dt <= 15) {
      const d = L.latLng(gpsPrevFix.lat, gpsPrevFix.lng).distanceTo(L.latLng(c.latitude, c.longitude));
      v = d < Math.max(3, (c.accuracy || 0) * 0.6) ? 0 : d / dt;
    }
  }
  gpsPrevFix = { lat: c.latitude, lng: c.longitude, t: now };
  gpsSpeed = { v, t: now };
  // «En marcha» con histéresis: hacen falta 3 fijos seguidos rápidos y buenos para empezar a seguirte, y 2 lentos para dejar de hacerlo.
  // Un fijo suelto con velocidad falsa (pasa con el teléfono quieto y mala señal) ya no recentra el mapa.
  const sp = v || 0, good = !c.accuracy || c.accuracy <= 65;
  if (sp >= 1.8 && good) { if (!movFast) movStart = { lat: c.latitude, lng: c.longitude }; movFast++; movSlow = 0; } else if (sp < 1) { movSlow++; movFast = 0; } else movFast = 0;
  // Además de la velocidad, hace falta un desplazamiento real (≥ 25 m desde que empezó la racha): con el teléfono quieto, el ruido del GPS no hace «viajar» al mapa.
  const realMove = movStart && L.latLng(movStart.lat, movStart.lng).distanceTo(L.latLng(c.latitude, c.longitude)) >= 25;
  if (movFast >= 3 && (realMove || movingFlag)) movingFlag = true; else if (movSlow >= 2) movingFlag = false;
}
let movFast = 0, movSlow = 0, movingFlag = false, movStart = null;
const isTravelling = () => movingFlag && Date.now() - gpsSpeed.t < 8000;
const navSpeed = () => (Date.now() - gpsSpeed.t < 8000 ? gpsSpeed.v : null);
function noteGpsHeading(c) {
  const sp = (typeof c.speed === 'number' && isFinite(c.speed)) ? c.speed : 0;
  const h = (typeof c.heading === 'number' && isFinite(c.heading)) ? c.heading : null;
  compassGps = { h, speed: sp, t: Date.now() };
}
function onDeviceOrientation(e) {
  let h = null;
  if (typeof e.webkitCompassHeading === 'number' && isFinite(e.webkitCompassHeading)) h = e.webkitCompassHeading;   // iOS (norte magnético)
  else if (e.absolute === true && typeof e.alpha === 'number') h = wrap360(360 - e.alpha);                          // Android (norte magnético)
  if (h === null) return;
  const ll = userLL() || (map && map.getCenter ? map.getCenter() : { lat: -34.6, lng: -58.4 });
  const acc = (typeof e.webkitCompassAccuracy === 'number') ? e.webkitCompassAccuracy : null;   // iOS: error estimado en grados (-1 = sin calibrar)
  const beta = (typeof e.beta === 'number' && isFinite(e.beta)) ? e.beta : null;   // inclinación: 0 = plano boca arriba, 90 = vertical
  compassSensor = { h: wrap360(h + magneticDeclination(ll.lat, ll.lng)), t: Date.now(), acc, beta };   // verdadero = magnético + declinación (Este +)
}
// Sensor dudoso: sin calibrar, o teléfono en una posición donde el iPhone puede dar el rumbo invertido (pantalla hacia abajo / boca abajo)
const sensorPoor = () => (compassSensor.acc !== null && (compassSensor.acc < 0 || compassSensor.acc > 40)) ||
  (compassSensor.beta !== null && compassSensor.beta !== undefined && (compassSensor.beta > 115 || compassSensor.beta < -25));
/** Brújula «asentándose»: el iPhone informa un error grande (> 20°) o sin calibrar. Se avisa al empezar a navegar o grabar,
 *  y se marca el aro de la brújula en ámbar. Entra tras 3 s seguidos con error alto y sale cuando baja a 15° o menos. */
const compassSettle = { on: false, since: 0, toasted: 0, announced: false };
function compassBadNow() {
  const a = compassSensor.acc;
  if (a === null || a === undefined || !(compassSensor.h !== null && Date.now() - compassSensor.t < 3000)) return null;
  return a < 0 || a > 20 ? true : (a <= 15 ? false : null);   // 15–20°: zona intermedia, mantiene el estado
}
function updateCompassSettle() {
  const now = Date.now(), bad = compassBadNow();
  const st = compassSettle;
  if (bad === true) {
    if (!st.since) st.since = now;
    if (!st.on && now - st.since >= 3000) st.on = true;
  } else if (bad === false) {
    st.since = 0;
    if (st.on) {
      st.on = false;
      if (st.announced) { st.announced = false; toast({ type: 'success', title: 'Brújula lista', message: 'Ya se asentó: el rumbo es confiable.', duration: 2500 }); }
    }
  }
  const svg = document.getElementById('compassSvg');
  // «respira» tanto al asentarse (error alto sostenido) como cuando el sensor es dudoso (sin calibrar o teléfono en posición rara)
  let poorNow = false; try { const hp = pickHeading(); poorNow = !!(hp && hp.poor); } catch (e) {}
  if (svg) svg.classList.toggle('settling', st.on || poorNow);
  // Aviso (una vez cada 10 min) solo si estás navegando a un POI o grabando
  if (st.on && !st.announced && (navPoi || gpsWatchId !== null) && now - st.toasted > 600000) {
    st.announced = true; st.toasted = now;
    toast({ type: 'warning', title: 'Brújula asentándose', message: 'Mové el teléfono dibujando un 8 en el aire. Hasta que mejore, la flecha puede estar corrida unos grados.', duration: 9000 });
  }
}
/** Rumbo a mostrar: el sensor del teléfono; el GPS solo como respaldo si el sensor no da datos */
let fastGps = false;
function pickHeading() {
  const now = Date.now();
  const gpsOk = compassGps.h !== null && now - compassGps.t < 5000;
  const senOk = compassSensor.h !== null && now - compassSensor.t < 3000;
  // La flecha indica hacia dónde apunta el teléfono (aunque camines en otro sentido): manda siempre el sensor.
  // El rumbo del GPS es la dirección de desplazamiento y solo sirve de respaldo cuando el sensor no da datos.
  // En vehículo (≥ 8 m/s ≈ 29 km/h, y hasta bajar de 5 m/s) manda el rumbo de marcha del GPS: el sensor magnético se desvía
  // por la chapa y la electrónica del auto, y a esa velocidad el frente del vehículo coincide con el desplazamiento.
  if (gpsOk) {
    if (compassGps.speed >= 8) fastGps = true; else if (compassGps.speed < 5) fastGps = false;
  } else fastGps = false;
  if (fastGps) { return { h: compassGps.h, src: 'GPS' }; }
  if (senOk) { return { h: compassSensor.h, src: 'sensor', poor: sensorPoor() }; }
  if (gpsOk && compassGps.speed >= 1) { return { h: compassGps.h, src: 'GPS' }; }
  return null;
}
/** En iPhone el sensor de movimiento pide un permiso que solo se puede pedir con un toque */
const compassNeedsTap = () => { const D = window.DeviceOrientationEvent; return !!(D && typeof D.requestPermission === 'function') && compassSensor.h === null; };
function renderCompass() {
  const rose = document.getElementById('compassRose');
  const cap = document.getElementById('compassCaption');
  if (!rose || !cap) return;
  let txt;
  const p = pickHeading();
  if (p) {
    if (!compassSeeded) { compassShown = p.h; compassSeeded = true; }   // la primera vez, directo al rumbo (sin giro de arranque)
    const ll = userLL() || (map && map.getCenter ? map.getCenter() : { lat: -34.6, lng: -58.4 });
    const mag = magneticBearing(p.h, magneticDeclination(ll.lat, ll.lng));
    const target = compassNorth === 'M' ? mag : p.h;   // la rosa gira según el norte elegido
    compassShown = wrap360(compassShown + shortDiff(compassShown, target) * 0.3);   // suaviza el temblor
    rose.setAttribute('transform', `rotate(${(-compassShown).toFixed(1)} 32 32)`);
    const rv = wrap360(p.h + 180), rm = wrap360(mag + 180);   // rumbo recíproco (opuesto)
    txt = capGrid(`${brg0(p.h)}° V`, `${brg0(mag)}° M`, bearingCardinal(p.h) + (p.src === 'GPS' ? ' <span class="gps-live">GPS</span>' : ''), `${brg0(rv)}° V`, `${brg0(rm)}° M`, true);
  } else txt = compassNeedsTap() ? 'Tocá la brújula' : 'Sin rumbo…';
  if (txt !== compassLastTxt) { cap.innerHTML = txt; compassLastTxt = txt; }
  try { updateCompassSettle(); } catch (e) {}
  updateNavArrow();   // la flecha de rumbo está siempre (con GPS y rumbo disponibles), no solo al navegar
}
/** Enciende o apaga el sensor y el refresco (solo mientras la brújula está en modo rumbo y a la vista) */
function compassActive(on) {
  if (on === compassOn) return;
  compassOn = on;
  if (on) {
    window.addEventListener('deviceorientation', onDeviceOrientation);
    window.addEventListener('deviceorientationabsolute', onDeviceOrientation);
    compassTimer = setInterval(renderCompass, 100);
  } else {
    window.removeEventListener('deviceorientation', onDeviceOrientation);
    window.removeEventListener('deviceorientationabsolute', onDeviceOrientation);
    clearInterval(compassTimer); compassTimer = null;
  }
}
let compassAsked = false;   // ya se pidió el permiso del sensor en esta apertura
async function enableCompassSensor() {
  compassAsked = true;
  // iOS pide un permiso explícito para el sensor de movimiento y solo se puede pedir desde un toque
  const D = window.DeviceOrientationEvent;
  if (D && typeof D.requestPermission === 'function') {
    try {
      const r = await D.requestPermission();
      if (r !== 'granted') toast({ type: 'warning', title: 'Sin permiso del sensor', message: 'El rumbo se tomará del GPS cuando te muevas. Para usar el sensor: Ajustes del iPhone → Safari → Movimiento y orientación.', duration: 7000 });
    } catch (e) {
      toast({ type: 'warning', title: 'Sensor no disponible', message: 'El rumbo se tomará del GPS cuando te muevas.', duration: 5000 });
    }
  }
  renderCompass();
}
function showFixedCompass() { syncFixedCompass(); }
function hideFixedCompass() { syncFixedCompass(); }

function refreshInspectOverlays() {
  clearInspectLayers();
  if (!inspectItem) return;
  const item = inspectItem;
  const stats = computeItemStats(item);
  const color = item.color || '#00ff66';
  document.documentElement.style.setProperty('--inspect-color', color);
  applyLabelTint(color, true);
  const latlngs = stats.latlngs;
  const n = latlngs.length;
  showFixedCompass();

  if (inspectShowSegs || inspectShowBearings) {
    const z = map.getZoom();
    const scale = Math.pow(1.18, z - 15);
    const fontPx = Math.max(8.5, Math.min(12, 8.5 * scale));   // mismo tamaño que puntos y altitud
    const segCount = stats.isPoly ? n : n - 1;
    for (let i = 0; i < segCount; i++) {
      const a = latlngs[i], b = latlngs[(i + 1) % n];
      const aPx = map.latLngToContainerPoint(a), bPx = map.latLngToContainerPoint(b);
      const midPx = L.point((aPx.x + bPx.x) / 2, (aPx.y + bPx.y) / 2);
      const dx = bPx.x - aPx.x, dy = bPx.y - aPx.y;
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      const labelPx = L.point(midPx.x + (-dy / len) * 10, midPx.y + (dx / len) * 10);
      const labelLL = map.containerPointToLatLng(labelPx);

      let html, iconW, iconH;
      if (inspectShowBearings) {
        const brg = trueBearing(a, b);
        const decl = magneticDeclination((a.lat + b.lat) / 2, (a.lng + b.lng) / 2);
        const mag = magneticBearing(brg, decl);
        const shown = compassNorth === 'M' ? mag : brg;    // el norte elegido en Ajustes
        html = `<span style="font-size:${(fontPx * 1.1).toFixed(1)}px;line-height:1.2;color:#fbbf24;font-weight:800">${brg0(shown)}° ${compassNorth === 'M' ? 'M' : 'V'}</span>`;
        iconW = Math.round(fontPx * 4.6);
        iconH = Math.round(fontPx * 1.7);
      } else if (stats.isPoly) {
        // superficie: el lado indica entre qué puntos está (P1–P2)
        html = `<span style="font-size:${fontPx}px;line-height:1.15;display:block;text-align:center">${formatDist(stats.segs[i])}<br><span style="font-size:${Math.max(7, fontPx * 0.8)}px;opacity:.85">P${i + 1}–P${((i + 1) % n) + 1}</span></span>`;
        iconW = Math.round(fontPx * 4.6);
        iconH = Math.round(fontPx * 2.5);
      } else {
        html = `<span style="font-size:${fontPx}px">${formatDist(stats.segs[i])}</span>`;
        iconW = Math.round(fontPx * 4.2);
        iconH = Math.round(fontPx * 1.5);
      }

      const lab = L.marker(labelLL, {
        icon: L.divIcon({
          className: 'inspect-seg-label',
          html,
          iconSize: [iconW, iconH],
          iconAnchor: [Math.round(iconW / 2), Math.round(iconH / 2)]
        }),
        interactive: false, zIndexOffset: 2000
      }).addTo(map);
      inspectLayers.push(lab);
    }
  }

  if (inspectShowAngles) {
    const closed = stats.isPoly;
    const z = map.getZoom();
    const scale = Math.pow(1.18, z - 15);
    const ARC_R = Math.max(16, Math.min(56, 28 * scale));
    const fontPx = Math.max(8.5, Math.min(12, 8.5 * scale));   // mismo tamaño que puntos y altitud
    const ccw = closed ? polygonIsCCW(latlngs) : true;
    for (let i = 0; i < n; i++) {
      const info = vertexAngleInfo(latlngs, i, closed, ccw);
      if (!info) continue;
      const ang = info.deg;
      const prev = closed ? latlngs[(i - 1 + n) % n] : (i > 0 ? latlngs[i - 1] : null);
      const next = closed ? latlngs[(i + 1) % n] : (i < n - 1 ? latlngs[i + 1] : null);
      if (!prev || !next) continue;
      const vPx = map.latLngToContainerPoint(latlngs[i]);
      const pPx = map.latLngToContainerPoint(prev);
      const nPx = map.latLngToContainerPoint(next);
      const { a1, sweep } = angleArcGeometry(vPx, pPx, nPx, ang);
      const steps = Math.max(8, Math.ceil(Math.abs(sweep) * 12 / Math.PI));
      const arcLatLngs = [];
      for (let s = 0; s <= steps; s++) {
        const ang = a1 + sweep * (s / steps);
        const px = L.point(vPx.x + Math.cos(ang) * ARC_R, vPx.y + Math.sin(ang) * ARC_R);
        arcLatLngs.push(map.containerPointToLatLng(px));
      }
      // Arco: línea continua del color de la medición (oscurecido) y encima rayas blancas del mismo grosor; en los huecos se ve el color
      const aw = Math.max(1.5, Math.min(4, 2 * Math.pow(scale, 0.8) - 1));   // 1 px menos que antes
      const casing = L.polyline(arcLatLngs, { color: darkenColor(color, 0.5), weight: aw, opacity: 0.9, interactive: false, lineCap: 'butt' }).addTo(map);
      const arc = L.polyline(arcLatLngs, { color: '#fff', weight: aw, opacity: 0.95, dashArray: `${(aw * 2).toFixed(1)}, ${(aw * 1.8).toFixed(1)}`, interactive: false, lineCap: 'butt' }).addTo(map);
      inspectLayers.push(casing);
      inspectLayers.push(arc);
      const midAng = a1 + sweep / 2;
      const labelPx = L.point(vPx.x + Math.cos(midAng) * (ARC_R + fontPx), vPx.y + Math.sin(midAng) * (ARC_R + fontPx));
      const labelLL = map.containerPointToLatLng(labelPx);
      const lab = L.marker(labelLL, {
        icon: L.divIcon({
          className: 'inspect-angle-text',
          html: closed ? `<span style="font-size:${fontPx}px">P${i + 1} · ${ang.toFixed(1)}°</span>` : `<span style="font-size:${fontPx}px">${ang.toFixed(1)}°</span>`,
          iconSize: closed ? [Math.round(fontPx * 6), Math.round(fontPx * 1.5)] : [Math.round(fontPx * 3.6), Math.round(fontPx * 1.5)],
          iconAnchor: closed ? [Math.round(fontPx * 3), Math.round(fontPx * 0.75)] : [Math.round(fontPx * 1.8), Math.round(fontPx * 0.75)]
        }),
        interactive: false, zIndexOffset: 2000
      }).addTo(map);
      inspectLayers.push(lab);
    }
  }

  if (inspectShowPoints) {
    // Puntos numerados en el orden en que se crearon, hacia afuera de la superficie
    const z = map.getZoom();
    const scale = Math.pow(1.18, z - 15);
    const fontPx = Math.max(8.5, Math.min(12, 8.5 * scale));   // rótulos de punto: chicos; crecen al acercar, con tope
    let cPx = null;
    try {
      const coords = latlngs.map(p => [p.lng, p.lat]); coords.push(coords[0]);
      const c = turf.centroid(turf.polygon([coords]));
      cPx = map.latLngToContainerPoint(L.latLng(c.geometry.coordinates[1], c.geometry.coordinates[0]));
    } catch (e) {}
    latlngs.forEach((ll, vi) => {
      const vPx = map.latLngToContainerPoint(ll);
      let dx = 0, dy = -1;
      if (stats.isPoly && cPx) { dx = vPx.x - cPx.x; dy = vPx.y - cPx.y; const l = Math.sqrt(dx * dx + dy * dy) || 1; dx /= l; dy /= l; }
      else if (!stats.isPoly) {
        // línea: en los extremos, hacia afuera del trazado; en los intermedios, al costado
        const pv = vi > 0 ? map.latLngToContainerPoint(latlngs[vi - 1]) : null;
        const nx = vi < latlngs.length - 1 ? map.latLngToContainerPoint(latlngs[vi + 1]) : null;
        if (pv && nx) { dx = -(nx.y - pv.y); dy = nx.x - pv.x; }
        else if (nx) { dx = vPx.x - nx.x; dy = vPx.y - nx.y; }
        else if (pv) { dx = vPx.x - pv.x; dy = vPx.y - pv.y; }
        const l = Math.sqrt(dx * dx + dy * dy) || 1; dx /= l; dy /= l;
      }
      const off = 20 + fontPx * 0.4;
      const w = Math.round(fontPx * 2.6), hh = Math.round(fontPx * 1.7);
      inspectLayers.push(L.marker(map.containerPointToLatLng(L.point(vPx.x + dx * off, vPx.y + dy * off)), {
        icon: L.divIcon({ className: 'inspect-pt-label', html: `<span style="font-size:${fontPx}px">P${vi + 1}</span>`, iconSize: [w, hh], iconAnchor: [Math.round(w / 2), Math.round(hh / 2)] }),
        interactive: false, zIndexOffset: 2000
      }).addTo(map));
    });
  }

  const altTk = ++altTok;
  if (inspectShowAlts && stats.isPoly) {
    fetchElevations(latlngs.map(p => L.latLng(p.lat, p.lng))).then(vals => {
      if (altTk !== altTok || !inspectShowAlts || inspectItem !== item) return;   // llegó tarde: ya se cambió de vista
      const z = map.getZoom();
      const scale = Math.pow(1.18, z - 15);
      const fontPx = Math.max(8.5, Math.min(12, 8.5 * scale));   // altitud por punto: chica; crece al acercar, con tope
      let cPx = null;
      try { const co = latlngs.map(p => [p.lng, p.lat]); co.push(co[0]); const c = turf.centroid(turf.polygon([co])); cPx = map.latLngToContainerPoint(L.latLng(c.geometry.coordinates[1], c.geometry.coordinates[0])); } catch (e) {}
      latlngs.forEach((ll, vi) => {
        const v = vals[vi];
        const vPx = map.latLngToContainerPoint(ll);
        let dx = 0, dy = 1;
        if (cPx) { dx = cPx.x - vPx.x; dy = cPx.y - vPx.y; const l = Math.sqrt(dx * dx + dy * dy) || 1; dx /= l; dy /= l; }
        const inset = Math.min(26 * scale, (cPx ? Math.hypot(cPx.x - vPx.x, cPx.y - vPx.y) : 26) * 0.25);
        const hh = Math.round(fontPx * 1.6);
        const txt = typeof v === 'number' ? `${nf0.format(elevConv(v))}<small style="font-size:${(fontPx * 0.72).toFixed(1)}px;opacity:.9;font-weight:600;margin-left:3px">${isImp() ? 'ft s.n.m.' : 'msnm'}</small>` : '—';
        const altHtml = `<span style="font-size:${fontPx}px;line-height:1.2;white-space:nowrap"><b style="opacity:.85;margin-right:5px">P${vi + 1}</b>${txt}</span>`;
        const w = measureLabelPx(altHtml);   // ancho justo del texto (número + msnm): el fondo difuminado no sobra
        inspectLayers.push(L.marker(map.containerPointToLatLng(L.point(vPx.x + dx * inset, vPx.y + dy * inset)), {
          icon: L.divIcon({ className: 'inspect-angle-text', html: altHtml, iconSize: [w, hh], iconAnchor: [Math.round(w / 2), Math.round(hh / 2)] }),
          interactive: false, zIndexOffset: 2000
        }).addTo(map));
      });
      if (vals.some(x => typeof x !== 'number')) toast({ type: 'info', title: 'Faltan alturas', message: 'No se pudieron consultar algunas alturas (sin conexión).', duration: 3500 });
    });
  }

  if (inspectShowCoords) {
    const z = map.getZoom();
    const scale = Math.pow(1.18, z - 15);
    const fontPx = Math.max(8.5, Math.min(12, 8.5 * scale));   // mismo tamaño que puntos y altitud
    let centroidPx = null;
    if (stats.isPoly && n >= 3) {
      try {
        const coords = latlngs.map(p => [p.lng, p.lat]);
        coords.push(coords[0]);
        const c = turf.centroid(turf.polygon([coords]));
        centroidPx = map.latLngToContainerPoint(L.latLng(c.geometry.coordinates[1], c.geometry.coordinates[0]));
      } catch (e) {}
    }
    latlngs.forEach((ll, vi) => {
      const vPx = map.latLngToContainerPoint(ll);
      let labelPx = L.point(vPx.x, vPx.y - 14 * scale);
      if (centroidPx) {
        const vx = centroidPx.x - vPx.x, vy = centroidPx.y - vPx.y;
        const vlen = Math.sqrt(vx * vx + vy * vy) || 1;
        const inset = Math.min(22 * scale, vlen * 0.2);
        labelPx = L.point(vPx.x + (vx / vlen) * inset, vPx.y + (vy / vlen) * inset);
      }
      const ptTag = stats.isPoly ? `<b style="opacity:.9">P${vi + 1}</b><br>` : '';
      const html = `<span style="font-size:${fontPx}px;line-height:1.25;display:block;text-align:center">${ptTag}${fmtCoordLines(ll.lat, ll.lng).join('<br>')}</span>`;
      const lab = L.marker(map.containerPointToLatLng(labelPx), {
        icon: L.divIcon({
          className: 'inspect-angle-text',
          html,
          iconSize: [Math.round(fontPx * 8), Math.round(fontPx * (stats.isPoly ? 3.8 : 2.6))],
          iconAnchor: [Math.round(fontPx * 4), Math.round(fontPx * (stats.isPoly ? 1.9 : 1.3))]
        }),
        interactive: false, zIndexOffset: 2000
      }).addTo(map);
      inspectLayers.push(lab);
    });
  }
}

function updateInfoToggleUI() {
  const segBtn = document.getElementById('infoToggleSegs');
  const brgBtn = document.getElementById('infoToggleBearings');
  const angBtn = document.getElementById('infoToggleAngles');
  const coordBtn = document.getElementById('infoToggleCoords');
  const ptsBtn = document.getElementById('infoTogglePoints');
  const isPolyItem = !!(inspectItem && inspectItem.mode === 'polygon');
  const isLineItem = !!(inspectItem && inspectItem.mode === 'line');
  if (isPolyItem && inspectShowBearings) { inspectShowBearings = false; inspectShowPoints = true; }   // las superficies ya no muestran rumbos
  if (ptsBtn) { ptsBtn.style.display = (isPolyItem || isLineItem) ? '' : 'none'; ptsBtn.className = 'info-tg' + (inspectShowPoints ? ' on tg-pts' : ''); }
  if (brgBtn) brgBtn.style.display = isPolyItem ? 'none' : '';
  const segLbl = document.getElementById('infoSegsLabel'); if (segLbl) segLbl.textContent = 'Lados';
  const copyBtn = document.getElementById('infoCopyCoordsBtn');
  if (copyBtn) copyBtn.classList.add('hidden');   // copiar todas las coordenadas solo tiene sentido en POI (su propio panel)
  if (inspectStraight && inspectShowAngles) { inspectShowAngles = false; inspectShowSegs = true; }   // sin ángulos en una recta
  if (angBtn) { angBtn.disabled = inspectStraight; angBtn.title = inspectStraight ? 'Una distancia recta no tiene ángulos' : ''; }
  if (segBtn) segBtn.className = 'info-tg' + (inspectShowSegs ? ' on tg-segs' : '');
  if (brgBtn) brgBtn.className = 'info-tg' + (inspectShowBearings ? ' on tg-brg' : '');
  if (angBtn) angBtn.className = 'info-tg' + (inspectShowAngles ? ' on tg-ang' : '');
  if (coordBtn) coordBtn.className = 'info-tg' + (inspectShowCoords ? ' on tg-crd' : '');
  const cntBtn = document.getElementById('infoToggleContours'), cntRow = document.getElementById('infoContourRow'), altBtn = document.getElementById('infoToggleAlts');
  const elig = contourEligible(inspectItem);
  if (cntRow) cntRow.style.display = elig ? 'flex' : 'none';
  if (altBtn) { altBtn.style.display = isPolyItem ? '' : 'none'; altBtn.className = 'info-tg' + (inspectShowAlts ? ' on tg-alt' : ''); }
  if (cntBtn) { cntBtn.style.display = elig ? '' : 'none'; cntBtn.className = 'info-cnt-btn' + (inspectShowContours ? ' on' : ''); }

}

/** Fecha y hora de creación para las tarjetas de consulta (mediciones, POI, anillos, rutas): «Creado 9/12/2026 04:16» */
function createdTs(t) {
  if (!(+t > 0)) return '';
  const d = new Date(+t);
  return 'Creado ' + d.toLocaleDateString('es-AR') + ' ' + d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
}
/** Mediciones y POI nuevos usan la hora de creación como id (13 dígitos); los importados no: ahí solo se muestra la fecha guardada */
function createdOf(o, fallbackDate) {
  const m = /^(\d{13})$/.exec(String((o && o.id) || ''));
  if (m) return createdTs(+m[1]);
  return fallbackDate ? 'Fecha ' + fallbackDate : '';
}
function showMeasurementInfo(item) {
  if (navPoi) return;   // navegando a un POI: no se abren Consultas de mediciones (solo la del POI de destino)
  if (inspectItem !== item) flashShape(item);   // solo al seleccionar, no al refrescar la tarjeta
  if (inspectItem && inspectItem !== item) setLockedDots(inspectItem.id, false);
  inspectItem = item;
  setLockedDots(item.id, true);
  inspectStraight = false;
  inspectShowContours = false; clearContours();
  inspectShowAlts = false; altTok++;
  const polyItem = item.mode === 'polygon' || item.mode === 'line';
  inspectShowSegs = !polyItem;           // superficie y distancia abren mostrando los puntos numerados
  inspectShowPoints = polyItem;
  inspectShowBearings = false;
  inspectShowAngles = false;
  inspectShowCoords = false;
  const stats = computeItemStats(item);
  const fmt = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });
  const color = item.color || '#00ff66';
  setInfoActions(null, item);
  document.getElementById('infoColorDot').style.background = color;
  document.getElementById('infoName').textContent = item.name || 'Medición';
  document.getElementById('infoMeta').textContent = [`${stats.latlngs.length} puntos`, createdOf(item, item.date)].filter(Boolean).join(' · ');
  const noteBox = document.getElementById('infoNote');
  if (noteBox) { noteBox.textContent = item.note || ''; noteBox.classList.toggle('hidden', !item.note); }
  const metrics = document.getElementById('infoMetrics');
  let topHtml = '', bottomHtml = '';
  if (stats.isPoly) {
    topHtml = `
      <div class="flex-1 min-w-0">
        <div class="text-[10px] text-slate-400 uppercase">Superficie</div>
        <div class="text-base font-bold text-emerald-400">${fmt.format(areaMain(stats.area).v)} <span class="text-xs font-normal">${areaMain(stats.area).u}</span></div>
        <div class="text-[11px] text-slate-500">${areaSub(stats.area)}</div>
      </div>
      <div class="flex-1 min-w-0 pl-3 border-l-2 border-slate-700">
        <div class="text-[10px] text-slate-400 uppercase">Perímetro</div>
        <div class="text-base font-bold text-sky-400">${fmt.format(lenMain(stats.total).v)} <span class="text-xs font-normal">${lenMain(stats.total).u}</span></div>
        <div class="text-[11px] text-slate-500">${lenSub(stats.total)}</div>
      </div>
      <div id="infoElev" class="flex-1 min-w-0 pl-3 border-l-2 border-slate-700 text-[11px] text-slate-300"></div>`;
  } else {
    const pts = stats.latlngs;
    let straight = pts.length === 2;
    if (pts.length > 2) {
      straight = true;
      for (let i = 1; i < pts.length - 1; i++) {
        const a = trueBearing(pts[i], pts[i - 1]);
        const b = trueBearing(pts[i], pts[i + 1]);
        let diff = Math.abs(a - b);
        if (diff > 180) diff = 360 - diff;
        if (Math.abs(diff - 180) > 1.5) { straight = false; break; }
      }
    }
    inspectStraight = straight && pts.length >= 2;
    let bearingHtml = '';
    if (straight && pts.length >= 2) {
      const brg = trueBearing(pts[0], pts[pts.length - 1]);
      const decl = magneticDeclination((pts[0].lat + pts[pts.length - 1].lat) / 2, (pts[0].lng + pts[pts.length - 1].lng) / 2);
      const mag = magneticBearing(brg, decl);
      bearingHtml = `
        <div class="w-full mt-1.5 pt-1.5 border-t border-slate-800 flex items-center gap-3">
          <div class="text-[10px] text-slate-400 uppercase">Rumbo</div>
          ${capGrid(`${brg0(brg)}° V`, `${brg0(mag)}° M`, bearingCardinal(brg), `${brg0(wrap360(brg + 180))}° V`, `${brg0(wrap360(mag + 180))}° M`)}
        </div>`;
    }
    topHtml = `
      <div class="flex-1 min-w-0">
        <div class="text-[10px] text-slate-400 uppercase">Distancia</div>
        <div class="text-base font-bold text-sky-400">${fmt.format(lenMain(stats.total).v)} <span class="text-xs font-normal">${lenMain(stats.total).u}</span></div>
        <div class="text-[11px] text-slate-500">${lenSub(stats.total)}</div>
      </div>
      <div id="infoElev" class="flex-1 min-w-0 pl-3 border-l-2 border-slate-700 text-[11px] text-slate-300"></div>`;
    bottomHtml = bearingHtml;
  }
  // Una sola tarjeta: datos arriba y altitud abajo
  metrics.innerHTML = `<div class="col-span-2 bg-slate-950/80 rounded-xl px-2.5 py-2 border border-slate-800">
    <div class="flex items-start gap-3">${topHtml}</div>${bottomHtml}
  </div>`;
  inspectPoi = null;
  document.getElementById('infoToggles')?.classList.remove('hidden');
  loadInfoElevForItem(item);
  updateInfoToggleUI();
  refreshInspectOverlays();
  const main = document.getElementById('mainControls');
  if (main) main.classList.remove('hidden');
  updateModeTheme();
  document.getElementById('infoPanel').classList.remove('hidden');
  try { updateLiveBadge(); } catch (e) {}
  if (window.applyInfoMin) window.applyInfoMin();
  lucide.createIcons();
}

/** Copia texto al portapapeles y avisa con un cartelito junto al botón (con respaldo si el navegador no permite la API) */
async function copyToClipboard(text, anchor) {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; }
  catch (e) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
      document.body.appendChild(ta); ta.select();
      ok = document.execCommand('copy'); ta.remove();
    } catch (e2) {}
  }
  const r = anchor ? anchor.getBoundingClientRect() : { left: window.innerWidth / 2 - 40, top: window.innerHeight / 2 };
  const tip = document.createElement('div');
  tip.textContent = ok ? 'Copiado' : 'No se pudo copiar';
  tip.style.cssText = `position:fixed;left:${Math.max(8, Math.min(r.left, window.innerWidth - 130))}px;top:${Math.max(8, r.top - 32)}px;z-index:60;background:rgba(15,23,42,0.95);color:${ok ? '#fff' : '#fca5a5'};font-size:11px;font-weight:700;padding:4px 8px;border-radius:8px;border:1px solid rgba(255,255,255,0.25);pointer-events:none;`;
  document.body.appendChild(tip);
  setTimeout(() => tip.remove(), 1400);
  return ok;
}

/** Destello al seleccionar cualquier elemento (POI, superficie, distancia, recorrido, ruta, anillo): UN solo destello que se retira solo.
 *  flashGeo(capa) recibe una capa Leaflet vectorial ya creada (blanca, sin interacción) y la anima una vez. */
let selFlashLayer = null, selFlashT = 0;
function clearSelFlash() { clearTimeout(selFlashT); if (selFlashLayer && map) map.removeLayer(selFlashLayer); selFlashLayer = null; }
function flashGeo(layer) {
  clearSelFlash();
  if (!layer || !map) return;
  selFlashLayer = layer.addTo(map);
  selFlashT = setTimeout(clearSelFlash, 1100);
}
window.flashGeo = flashGeo;
function flashShape(item) {
  const ll = (item.points || []).map(q => [q.lat, q.lng]);
  if (ll.length < 2) return;
  const o = { color: '#fff', weight: 10, opacity: 1, fill: false, interactive: false, className: 'sel-flash', lineJoin: 'round', lineCap: 'round' };
  flashGeo(item.mode === 'polygon' && ll.length >= 3 ? L.polygon(ll, o) : L.polyline(ll, o));
}
function flashPoi(p) {
  clearSelFlash();
  if (!map) return;
  const k = poiK(p.size), D = Math.round(44 * k + 26), top = -Math.round(21.8 * k + D / 2);
  const c = safeColor(p.color, '#f59e0b');
  selFlashLayer = L.marker([p.lat, p.lng], {
    icon: L.divIcon({
      className: 'poi-flash',
      html: `<span class="ring" style="--pc:${c};width:${D}px;height:${D}px;left:${-D / 2}px;top:${top}px"></span>`,
      iconSize: [0, 0], iconAnchor: [0, 0]
    }),
    interactive: false, keyboard: false, zIndexOffset: 1100
  }).addTo(map);
  selFlashT = setTimeout(clearSelFlash, 1100);
}
function showPoiInfo(p) {
  flashPoi(p);
  clearInspectLayers();   // quita etiquetas y arcos de una medición consultada antes
  inspectItem = null;
  inspectPoi = p;
  syncFixedCompass();
  const color = safeColor(p.color, '#f59e0b');
  document.getElementById('infoColorDot').style.background = color;
  document.getElementById('infoName').textContent = p.name || 'POI';
  document.getElementById('infoMeta').textContent = [typeof p.ref === 'number' ? 'Hito de altura · ' + fmtElev(p.ref) + ' (referencia)' : 'Punto de interés', createdOf(p, '')].filter(Boolean).join(' · ');
  document.getElementById('infoNote')?.classList.add('hidden');
  setInfoActions(p, null);
  let distHtml = '<div class="text-[11px] text-slate-500">Sin ubicación</div>';
  let brgHtml = '';
  if (userLocMarker) {
    const from = userLocMarker.getLatLng();
    const dist = from.distanceTo(L.latLng(p.lat, p.lng));
    const txt = fmtLenShort(dist);
    distHtml = `<div class="text-lg font-bold text-sky-400">${txt}</div>`;
    // rumbo desde tu ubicación hasta el POI (V = verdadero, M = magnético) y su recíproco (del POI hacia vos)
    if (dist > 1) {
      const brg = trueBearing(from, L.latLng(p.lat, p.lng));
      const mag = magneticBearing(brg, magneticDeclination(from.lat, from.lng));
      brgHtml = `<div class="mt-1.5 pt-1.5 border-t border-slate-800 flex items-center gap-3">
        <div class="text-[10px] text-slate-400 uppercase">Rumbo</div>
        ${capGrid(`${brg0(brg)}° V`, `${brg0(mag)}° M`, bearingCardinal(brg), `${brg0(wrap360(brg + 180))}° V`, `${brg0(wrap360(mag + 180))}° M`)}
      </div>`;
    }
  }
  distHtml = distHtml.replace('text-lg', 'text-base');
  // Una sola tarjeta compacta: distancia | altitud | coordenadas
  document.getElementById('infoMetrics').innerHTML = `
    <div class="col-span-2 bg-slate-950/80 rounded-xl px-2.5 py-2 border border-slate-800">
     <div class="flex items-start gap-3">
      <div class="flex-none">
        <div class="text-[10px] text-slate-400 uppercase">Distancia</div>
        ${distHtml}
      </div>
      <div id="infoElev" class="flex-none min-w-0 pl-3 border-l-2 border-slate-700"></div>
     </div>${brgHtml}
     <div class="mt-1.5 pt-1.5 border-t border-slate-800 flex items-center justify-between gap-2">
        <div class="min-w-0">
          <div class="text-[10px] text-slate-400 uppercase">Coordenadas</div>
          <div class="flex flex-wrap" style="column-gap:1rem">${fmtCoordLines(p.lat, p.lng).map(t => `<div class="text-[11px] leading-snug font-mono text-slate-200">${escapeHtml(t)}</div>`).join('')}</div>
        </div>
        <div class="flex items-center gap-1.5 flex-none">
            <button id="infoCopyPoiCoords" type="button" class="flex items-center justify-center w-7 h-6 rounded-md border border-slate-600 bg-slate-800 text-sky-300 active:bg-slate-700" aria-label="Copiar coordenadas" title="Copiar coordenadas"><i data-lucide="copy" class="w-3.5 h-3.5"></i></button>
            <button id="infoSharePoiCoords" type="button" class="flex items-center justify-center w-7 h-6 rounded-md border border-slate-600 bg-slate-800 text-sky-300 active:bg-slate-700" aria-label="Compartir ubicación" title="Compartir ubicación"><i data-lucide="share-2" class="w-3.5 h-3.5"></i></button>
        </div>
     </div>
    </div>`;
  document.getElementById('infoCopyPoiCoords').onclick = (e) => copyToClipboard(`${(+p.lat).toFixed(6)}, ${(+p.lng).toFixed(6)}`, e.currentTarget);   // decimal: lo entiende cualquier mapa
  document.getElementById('infoSharePoiCoords').onclick = (e) => shareLatLng(p.lat, p.lng, e.currentTarget);
  loadInfoElevForPoi(p);
  document.getElementById('infoToggles')?.classList.add('hidden');
  const main = document.getElementById('mainControls');
  if (main) main.classList.add('hidden');
  document.getElementById('infoPanel').classList.remove('hidden');
  try { updateLiveBadge(); } catch (e) {}
  lucide.createIcons();
}

function hideMeasurementInfo() {
  clearSelFlash();
  closeInfoMenu();
  document.getElementById('infoPanel').classList.add('hidden');
  inspectPoi = null;
  try { updateLiveBadge(); } catch (e) {}
  document.getElementById('infoToggles')?.classList.remove('hidden');
  const main = document.getElementById('mainControls');
  if (main) main.classList.remove('hidden');
  updateModeTheme();
  clearInspectLayers();
  inspectShowContours = false; clearContours();
  if (inspectItem) setLockedDots(inspectItem.id, false);
  inspectItem = null;
  syncFixedCompass();
}

/** Selección por cercanía: si se tocan líneas/anillos superpuestos, se abre el que está más cerca del dedo (no el que está encima) */
window.MedidorPick = (function () {
  const entries = new Set();
  const segDist = (p, a, b) => {
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    let t = l2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2 : 0; t = Math.max(0, Math.min(1, t));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  };
  return {
    lineDist: (lls) => (map, pt) => {
      let best = Infinity, prev = null;
      for (const ll of lls) { const c = map.latLngToContainerPoint(ll); if (prev) best = Math.min(best, segDist(pt, prev, c)); prev = c; }
      return best;
    },
    ringDist: (lat, lng, r) => (map, pt) => {
      const c = map.latLngToContainerPoint([lat, lng]);
      const e = map.latLngToContainerPoint([lat, lng + r / (111320 * Math.max(0.05, Math.cos(lat * Math.PI / 180)))]);
      return Math.abs(Math.hypot(pt.x - c.x, pt.y - c.y) - Math.hypot(e.x - c.x, e.y - c.y));
    },
    add: (e) => { entries.add(e); return e; },
    pick: (ev, self) => {
      try {
        const map = self.map; if (!map || !ev || !ev.originalEvent) return self;
        const pt = map.mouseEventToContainerPoint(ev.originalEvent);
        let best = self, bd = self.d(map, pt);
        entries.forEach(e => {
          if (e === self) return;
          if (!e.map || !e.map.hasLayer(e.hit)) { entries.delete(e); return; }
          const d = e.d(e.map, pt);
          if (d < bd - 2 && d <= 18) { best = e; bd = d; }
        });
        return best;
      } catch (x) { return self; }
    }
  };
})();

function addLockedLayer(item) {
  removeLockedLayer(item.id);
  if (hiddenKinds.has(item.mode === 'polygon' ? 'polygon' : (item.track ? 'track' : 'line'))) { scheduleSharedEdges(); return; }   // tipo oculto con el ojo del menú de listas
  const latlngs = item.points.map(p => L.latLng(p.lat, p.lng));
  if (latlngs.length < 2) return;
  const color = item.color || '#00ff66';
  const layers = [];
  let polyForSort = null;
  const onShapeClick = (e) => {
    // La Consulta es solo de Modo vista. En Modo medición (o ubicando POI) las mediciones guardadas no interceptan el toque: pasa al mapa
    if (appView !== 'ver' || (drawingActive && !isLocked) || poiMode) {
      if (e.target instanceof L.Marker && e.originalEvent) {
        // los marcadores no propagan el clic al mapa: se reenvía
        map.fire('click', { latlng: map.mouseEventToLatLng(e.originalEvent), originalEvent: e.originalEvent });
      }
      return;
    }
    if (lineEntry) { const t = window.MedidorPick.pick(e, lineEntry); if (t !== lineEntry) { t.open(e); return; } }
    L.DomEvent.stopPropagation(e);
    if (e.originalEvent) e.originalEvent.stopPropagation();
    showMeasurementInfo(item);
  };
  let lineEntry = null;
  if (item.mode === 'polygon' && latlngs.length >= 3) {
    const poly = L.polygon(latlngs, { color, fillColor: color, fillOpacity: 0.18, weight: 2.5, interactive: true, pane: 'areaPane' }).addTo(map);
    poly.on('click', onShapeClick);
    layers.push(poly);
    polyForSort = poly;
  } else {
    const line = L.polyline(latlngs, { color, weight: 2.5, interactive: true }).addTo(map);
    line.on('click', onShapeClick);
    layers.push(line);
    // zona de toque ancha e invisible (como en rutas y anillos): se acierta sin apuntar justo sobre la línea
    const hit = L.polyline(latlngs, { color: '#000', weight: 26, opacity: 0.01, interactive: true, lineCap: 'round' }).addTo(map);
    hit.on('click', onShapeClick);
    layers.push(hit);
    lineEntry = window.MedidorPick.add({ map, hit, d: window.MedidorPick.lineDist(latlngs), open: (e) => { L.DomEvent.stopPropagation(e); if (e.originalEvent) e.originalEvent.stopPropagation(); showMeasurementInfo(item); } });
  }
  // Puntos de los vértices: en reposo las superficies y distancias se ven limpias; los puntos aparecen al abrir su Consulta
  const dots = [];
  const dotsOn = !!item.track || (inspectItem && inspectItem.id === item.id);
  latlngs.forEach(ll => {
    const d = L.circleMarker(ll, { radius: 5, color: '#fff', weight: 2, fillColor: color, fillOpacity: dotsOn ? 1 : 0, opacity: dotsOn ? 1 : 0, interactive: false }).addTo(map);
    dots.push(d); layers.push(d);
  });
  try {
    let labelLL;
    if (item.mode === 'polygon' && latlngs.length >= 3) {
      const coords = latlngs.map(p => [p.lng, p.lat]);
      coords.push(coords[0]);
      const center = turf.centroid(turf.polygon([coords]));
      labelLL = L.latLng(center.geometry.coordinates[1], center.geometry.coordinates[0]);
    } else {
      labelLL = latlngs[Math.floor(latlngs.length / 2)];
    }
    const nameText = item.name || 'Medición';
    // Medir ancho real del texto para ajustar el tag
    let textW = Math.max(40, nameText.length * 6.2);
    try {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.font = '700 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
        textW = Math.ceil(ctx.measureText(nameText).width);
      }
    } catch (e) {}
    const padX = 14; // padding horizontal + borde
    const tagW = Math.min(220, Math.max(36, textW + padX));
    const tagH = 20;
    const nameIcon = L.divIcon({
      className: 'item-name-tag',
      html: `<div style="background:rgba(15,23,42,0.9);border:1px solid ${color === '#111827' ? '#94a3b8' : color};color:${labelTextColor(color)};font-size:10px;font-weight:700;padding:2px 6px;border-radius:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:${tagW}px;box-shadow:0 2px 8px rgba(0,0,0,0.5);pointer-events:auto;cursor:pointer;line-height:14px;">${escapeHtml(nameText)}</div>`,
      iconSize: [tagW, tagH],
      iconAnchor: [Math.round(tagW / 2), Math.round(tagH / 2)]
    });
    const nameMarker = L.marker(labelLL, { icon: nameIcon, interactive: true }).addTo(map);
    nameMarker.on('click', onShapeClick);
    layers.push(nameMarker);
  } catch (e) {}
  let areaM2 = 0;
  if (polyForSort) { try { areaM2 = computeItemStats(item).area || 0; } catch (e) {} }
  lockedLayers.push({ id: item.id, layers, poly: polyForSort, area: areaM2, dots: item.track ? null : dots });
  if (polyForSort) { reorderAreas(); scheduleSharedEdges(); }
}

/** Lados linderos: donde dos superficies visibles de distinto color comparten un lado (pegado con el imán), se dibuja una línea bicolor */
let sharedEdgeLayers = [], sharedEdgeT = null, sharedZoomHooked = false;
function pointInPts(ll, pts) {
  let ins = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.lat > ll.lat) !== (b.lat > ll.lat) && ll.lng < (b.lng - a.lng) * (ll.lat - a.lat) / (b.lat - a.lat) + a.lng) ins = !ins;
  }
  return ins;
}
function scheduleSharedEdges() { clearTimeout(sharedEdgeT); sharedEdgeT = setTimeout(rebuildSharedEdges, 60); }
function rebuildSharedEdges() {
  sharedEdgeLayers.forEach(l => { try { map.removeLayer(l); } catch (e) {} });
  sharedEdgeLayers = [];
  if (!map || settings.sharedEdges !== true) return;   // desactivado (v2-271): los linderos se dibujan como al principio, cada superficie con su color
  if (!sharedZoomHooked) { sharedZoomHooked = true; map.on('zoomend', scheduleSharedEdges); }
  const polys = lockedLayers.filter(e => e.poly && map.hasLayer(e.poly)).map(e => saved.find(it => it.id === e.id)).filter(it => it && it.mode === 'polygon' && it.visible !== false && !hiddenKinds.has('polygon') && it.points && it.points.length >= 3);
  if (polys.length < 2) return;
  const lat0 = polys[0].points[0].lat, kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540, TOL = 0.35;
  const xy = p => ({ x: p.lng * kx, y: p.lat * ky });
  const back = (x, y) => L.latLng(y / ky, x / kx);
  const edges = it => it.points.map((p, i) => [xy(p), xy(it.points[(i + 1) % it.points.length])]);
  for (let i = 0; i < polys.length; i++) for (let j = i + 1; j < polys.length; j++) {
    const A = polys[i], B = polys[j];
    const ca = safeColor(A.color), cb = safeColor(B.color);
    if (ca === cb) continue;
    const eb = edges(B);
    edges(A).forEach(([p, q]) => {
      const dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy);
      if (len < 0.3) return;
      const ux = dx / len, uy = dy / len;
      eb.forEach(([r, t]) => {
        const dr = Math.abs((r.x - p.x) * uy - (r.y - p.y) * ux), dt = Math.abs((t.x - p.x) * uy - (t.y - p.y) * ux);
        if (dr > TOL || dt > TOL) return;   // no colineal
        let a = (r.x - p.x) * ux + (r.y - p.y) * uy, b = (t.x - p.x) * ux + (t.y - p.y) * uy;
        if (a > b) { const w = a; a = b; b = w; }
        a = Math.max(a, 0); b = Math.min(b, len);
        if (b - a < 0.3) return;
        const ll = [back(p.x + ux * a, p.y + uy * a), back(p.x + ux * b, p.y + uy * b)];
        // Bicolor a lo largo del lado, 50/50: cada color corre en paralelo del lado de SU superficie
        const p1 = map.latLngToContainerPoint(ll[0]), p2 = map.latLngToContainerPoint(ll[1]);
        const dxp = p2.x - p1.x, dyp = p2.y - p1.y, lp = Math.hypot(dxp, dyp);
        if (lp < 1) return;
        const nx = -dyp / lp, ny = dxp / lp, OFF = 1.6;
        const mid = L.point((p1.x + p2.x) / 2, (p1.y + p2.y) / 2);
        const probe = map.containerPointToLatLng(L.point(mid.x + nx * 5, mid.y + ny * 5));
        const sgn = pointInPts(probe, A.points) ? 1 : -1;   // hacia dónde queda la superficie A
        const line = (col, sg) => L.polyline([
          map.containerPointToLatLng(L.point(p1.x + nx * OFF * sg, p1.y + ny * OFF * sg)),
          map.containerPointToLatLng(L.point(p2.x + nx * OFF * sg, p2.y + ny * OFF * sg))
        ], { color: col, weight: 3.2, opacity: 1, interactive: false, lineCap: 'butt' }).addTo(map);
        sharedEdgeLayers.push(line(ca, sgn), line(cb, -sgn));
      });
    });
  }
}

/** Superficies superpuestas: las más chicas quedan arriba, así una superficie pequeña dentro de otra grande se puede tocar */
function reorderAreas() {
  lockedLayers.filter(e => e.poly).sort((a, b) => b.area - a.area).forEach(e => { try { e.poly.bringToFront(); } catch (x) {} });
}

function setLockedDots(id, on) {
  const e = lockedLayers.find(l => l.id === id);
  if (!e || !e.dots) return;
  e.dots.forEach(d => d.setStyle({ opacity: on ? 1 : 0, fillOpacity: on ? 1 : 0 }));
}
function removeLockedLayer(id) {
  const entry = lockedLayers.find(l => l.id === id);
  if (entry) {
    entry.layers.forEach(l => map.removeLayer(l));
    lockedLayers = lockedLayers.filter(l => l.id !== id);
    scheduleSharedEdges();
  }
}

// --- Ver / ocultar por tipo (el ojo del menú de listas): no toca el "ojo" de cada medición, solo el filtro general ---
const HIDE_KEY = 'medidor_hidden_kinds';
let poiListKind = 'poi';   // la lista de POI y la de hitos de altura comparten el panel
let hiddenKinds = new Set((() => { try { const a = JSON.parse(localStorage.getItem(HIDE_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } })());
function syncKindEyes() {
  document.querySelectorAll('#folderMenu .fm-eye').forEach(e => {
    const off = hiddenKinds.has(e.dataset.kind);
    e.classList.toggle('off', off);
    e.setAttribute('aria-pressed', off ? 'false' : 'true');
    const b = e.closest('button'); if (b) b.classList.toggle('kind-off', off);
  });
  syncHiddenWarnings();
}
// Avisos de "hay algo oculto": punto ámbar en la carpeta (tipo oculto con el ojo general, o mediciones ocultas una por una),
// punto junto al nombre del tipo en el menú, y un aviso dentro de cada lista cuando su tipo está oculto en el mapa
const KIND_LABEL = { poi: 'Los POI', polygon: 'Las superficies', line: 'Las distancias', track: 'Los recorridos', free: 'Las rutas', ring: 'Los anillos', plano: 'Los planos', hito: 'Los hitos de altura' };
function itemsHiddenByKind() {
  const n = { poi: pois.filter(p => p.visible === false && typeof p.ref !== 'number').length, hito: pois.filter(p => p.visible === false && typeof p.ref === 'number').length, polygon: 0, line: 0, track: 0, free: 0, ring: 0, plano: 0 };
  saved.forEach(s => { if (s.visible === false) n[savedKindOf(s)]++; });
  try { n.free = window.MedidorRutas && MedidorRutas.hiddenN ? MedidorRutas.hiddenN() : 0; } catch (e) {}
  try { n.ring = window.MedidorAnillos && MedidorAnillos.hiddenN ? MedidorAnillos.hiddenN() : 0; } catch (e) {}
  try { n.plano = window.MedidorPlanos && MedidorPlanos.hiddenN ? MedidorPlanos.hiddenN() : 0; } catch (e) {}
  return n;
}
function syncHiddenWarnings() {
  if (document.hidden) return;
  const n = itemsHiddenByKind();
  let any = hiddenKinds.size > 0;
  const rows = { hito: 'fmHito', poi: 'fmPoi', polygon: 'fmPolygon', line: 'fmLine', track: 'fmTrack', free: 'fmFree', ring: 'fmRing', plano: 'fmPlano' };
  Object.keys(rows).forEach(k => {
    const b = document.getElementById(rows[k]); if (!b) return;
    b.classList.toggle('has-item-hidden', n[k] > 0 && !hiddenKinds.has(k));
    b.title = n[k] > 0 ? n[k] + ' oculto(s) en esta lista' : '';
    if (n[k] > 0) any = true;
  });
  const f = document.getElementById('tpFolder'); if (f) f.classList.toggle('has-hidden', any);
  // aviso dentro de cada lista
  const panels = [['poiDrawerPanel', poiListKind === 'hito' ? 'hito' : 'poi', 1], ['savedDrawerPanel', savedKind, 1], ['ringList', 'ring', 0], ['freeList', 'free', 0], ['planoList', 'plano', 0]];
  panels.forEach(([id, k, inner]) => {
    const el = document.getElementById(id); if (!el) return;
    let bn = el.querySelector(':scope > .kind-banner');
    const off = hiddenKinds.has(k);
    if (!bn) {
      bn = document.createElement('div'); bn.className = 'kind-banner';
      const head = el.firstElementChild; head.insertAdjacentElement('afterend', bn);
      bn.addEventListener('click', () => setKindHidden(bn.dataset.kind, false));
    }
    bn.dataset.kind = k;
    bn.style.display = off ? '' : 'none';
    bn.textContent = off ? KIND_LABEL[k] + ' están ocultos en el mapa (ojo del menú de listas). Tocá para mostrarlos.' : '';
    el.classList.toggle('kind-is-off', off);
  });
}
setInterval(syncHiddenWarnings, 1000);
function setKindHidden(k, hide) {
  if (hide) hiddenKinds.add(k); else hiddenKinds.delete(k);
  try { localStorage.setItem(HIDE_KEY, JSON.stringify([...hiddenKinds])); } catch (e) {}
  syncKindEyes();
  if (k === 'poi' || k === 'hito') renderPois();
  else if (k === 'free') { if (window.MedidorRutas && MedidorRutas.refresh) MedidorRutas.refresh(); }
  else if (k === 'ring') { if (window.MedidorAnillos && MedidorAnillos.refresh) MedidorAnillos.refresh(); }
  else if (k === 'plano') { if (window.MedidorPlanos && MedidorPlanos.refresh) MedidorPlanos.refresh(); }
  else refreshLockedLayers();
}
function refreshLockedLayers() {
  lockedLayers.forEach(e => e.layers.forEach(l => map.removeLayer(l)));
  lockedLayers = [];
  saved.forEach(item => { if (item.visible !== false) addLockedLayer(item); });
  scheduleSharedEdges();
}

/** Limpia solo la medición activa (no borra las guardadas) y desbloquea el editor */
function clearActiveMeasurement(opts = {}) {
  if (typeof deselectVertex === 'function') deselectVertex();
  clearDraft();
  stopGpsTracking();
  gpsLive.recMs = 0; gpsLive.recStart = null;
  hideMeasurementInfo();
  markers.forEach(m => map.removeLayer(m));
  midMarkers.forEach(m => map.removeLayer(m));
  labels.forEach(l => map.removeLayer(l));
  clearKinkMarkers();
  if (polyLayer) map.removeLayer(polyLayer);
  if (lineLayer) map.removeLayer(lineLayer);
  if (guideLine) map.removeLayer(guideLine);
  if (touchDot) map.removeLayer(touchDot);
  hideCloseMagnet();
  markers = []; midMarkers = []; labels = [];
  points = [];
  polyLayer = lineLayer = guideLine = touchDot = null;
  updateMetrics(0, 0);
  updateSelfIntersectWarning(false);
  resetHistory();

  // Si se estaba editando una medición guardada y se cancela, restaurarla en el mapa
  const wasEditing = editingId;
  editingId = null;
  isLocked = false;
  if (!opts.keepDrawing) setDrawingActive(false);
  else updateDrawingUI();
  updateLockUI();
  if (wasEditing) {
    const item = saved.find(s => s.id === wasEditing);
    if (item && item.visible !== false) {
      removeLockedLayer(item.id);
      addLockedLayer(item);
    }
  }
}

/** Marca el modo activo en el panel para que los botones de acción tomen su color */
function updateModeTheme() {
  try { syncLineBusy(); } catch (e) {}
  try { if (document.documentElement.style.getPropertyValue('--theme-color').trim() !== themeColor) { document.documentElement.style.setProperty('--theme-color', themeColor); applyLabelTint(themeColor); } } catch (e) {}   // el color de los puntos siempre sigue al color elegido
  const m = poiMode ? 'poi' : (trackMode ? 'track' : mode);
  const mc = document.getElementById('mainControls');
  mc?.setAttribute('data-mode', m);
  syncEditTitle();
  mc?.setAttribute('data-rec', (trackMode && gpsWatchId !== null) ? '1' : '0');
}
// ========== VISTA: Ver / Medir ==========
// Ver = mapa limpio, solo consulta. Medir = panel de medición. La app arranca en Ver.
let appView = 'ver';
/** Distancia o superficie sin guardar (nueva o en edición): se bloquean Buscar y las listas, que sacarían al usuario del modo y dan errores */
function lineBusy() { return (mode === 'line' || mode === 'polygon') && !poiMode && !trackMode && appView === 'medir' && (points.length > 0 || !!editingId); }
function syncLineBusy() { document.body.classList.toggle('line-busy', lineBusy()); }
function hasPendingWork() { return points.length > 0 || gpsWatchId !== null || !!editingId; }
function ensureMedir() { if (appView !== 'medir') { appView = 'medir'; applyAppView(); } }
function setAppView(v) {
  if (v === appView) return;
  if (v === 'ver') {
    if (poiMode) exitPoiMode(false);
    // Si no hay nada en curso, todo vuelve a reposo; si hay grabación o borrador, se conservan
    if (!hasPendingWork()) {
      if (trackMode) setMode('polygon');
      setDrawingActive(false);
    }
  }
  appView = v;
  applyAppView();
}
function updateViewSwitchUI() {
  const ver = document.getElementById('viewVerBtn'), med = document.getElementById('viewMedirBtn');
  if (!ver || !med) return;
  // El aspecto (3D naranja si está activo) lo define styles.css según aria-pressed
  ver.setAttribute('aria-pressed', appView === 'ver' ? 'true' : 'false');
  med.setAttribute('aria-pressed', appView === 'medir' ? 'true' : 'false');
  document.getElementById('viewMedirDot')?.classList.toggle('hidden', !(appView === 'ver' && hasPendingWork()));
}
// Aviso de bienvenida: explica los dos modos hasta que el usuario los usa o toca "Entendido"
const VIEW_HINT_KEY = 'medidor_view_hint';
let viewHintTimer = null;
function showViewHint() {
  try { if (localStorage.getItem(VIEW_HINT_KEY) === '1') return; } catch (e) {}
  document.getElementById('viewHint')?.classList.remove('hidden');
  document.getElementById('viewSwitch')?.classList.add('attention');
  lucide.createIcons();
  clearTimeout(viewHintTimer);
  viewHintTimer = setTimeout(() => hideViewHint(false), 14000);
}
function hideViewHint(learned) {
  clearTimeout(viewHintTimer);
  document.getElementById('viewHint')?.classList.add('hidden');
  document.getElementById('viewSwitch')?.classList.remove('attention');
  if (learned) { try { localStorage.setItem(VIEW_HINT_KEY, '1'); } catch (e) {} }
}
// Al cambiar de modo se cierra la ficha de datos que haya abierta
function onViewSwitch(v) {
  hideViewHint(true);
  const info = document.getElementById('infoPanel');
  if (info && !info.classList.contains('hidden')) hideMeasurementInfo();
  setAppView(v);
}
function applyAppView() {
  document.getElementById('mainControls')?.classList.toggle('view-only', appView === 'ver');
  updateViewSwitchUI();
  updateLiveBadge();
  syncFixedCompass();
  if (points.length) { try { rebuildMarkers(); redraw(); } catch (e) {} }
  updateModeTheme();
}

function setDrawingActive(on) {
  if (on) ensureMedir();
  drawingActive = !!on;
  updateDrawingUI();
  updateSessionButtons();
  updateModeTheme();
}

function updateDrawingUI() {
  updateModeTheme();
  const newBtn = document.getElementById('newBtn');
  if (newBtn) {
    if (drawingActive && !isLocked) {
      newBtn.classList.remove('bg-sky-500/20', 'text-sky-300', 'border-sky-500/40');
      newBtn.classList.add('bg-sky-500', 'text-white', 'border-sky-400', 'ring-2', 'ring-sky-400/40');
      newBtn.title = 'Medición activa · tocá de nuevo para cancelar';
    } else {
      newBtn.classList.add('bg-sky-500/20', 'text-sky-300', 'border-sky-500/40');
      newBtn.classList.remove('bg-sky-500', 'text-white', 'border-sky-400', 'ring-2', 'ring-sky-400/40');
      newBtn.title = 'Empezar una medición nueva (habilita tocar el mapa)';
    }
  }
  try {
    if (map && map.getContainer) {
      map.getContainer().style.cursor = (drawingActive && !isLocked) ? 'crosshair' : '';
    }
  } catch (e) {}
}

function pulseButton(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.add('btn-pulse');
  setTimeout(() => el.classList.remove('btn-pulse'), 450);
}

// ========== MODE ==========
function setMode(m) {
  if (typeof deselectVertex === 'function') deselectVertex();
  if (isLocked) return;
  if (gpsWatchId !== null) stopGpsTracking();
  else if (trackMode) { trackMode = false; setGpsBtnState(false); refreshTrackBar(); }
  if (poiMode) exitPoiMode(false);
  mode = m;
  const polyBtn = document.getElementById('modePolyBtn');
  const lineBtn = document.getElementById('modeLineBtn');
  const poiBtn = document.getElementById('modePoiBtn');
  const on = 'w-full flex items-center gap-2 py-2 px-2 rounded-lg text-xs font-bold text-white shadow min-h-[36px]';
  const off = 'w-full flex items-center gap-2 py-2 px-2 rounded-lg text-xs font-bold text-slate-300 bg-slate-800/70 border border-slate-600/50 min-h-[36px]';
  if (polyBtn) polyBtn.className = off;
  if (lineBtn) lineBtn.className = off;
  if (poiBtn) poiBtn.className = off;
  if (m === 'polygon') {
    polyBtn.className = on + ' bg-emerald-600';
  } else if (m === 'line') {
    lineBtn.className = on + ' bg-sky-600';
  }
  lucide.createIcons();
  updateModeTheme();
  redraw();
}

/** Recorrido en curso (grabando, en pausa o grabado sin guardar): se puede ubicar un POI sin cortarlo */
function trackSession() { return trackMode && (gpsWatchId !== null || points.length > 0); }
function enterPoiMode() {
  ensureMedir();
  if (isLocked) return;
  const keepTrack = trackSession();
  if (!keepTrack) {
    if (gpsWatchId !== null) stopGpsTracking();
    else if (trackMode) { trackMode = false; setGpsBtnState(false); refreshTrackBar(); }
  }
  poiMode = true;
  poiColor = themeColor;
  poiSession = [];
  poiSessionRedo = [];
  updateUndoRedoUI();
  const poiBtn = document.getElementById('modePoiBtn');
  const polyBtn = document.getElementById('modePolyBtn');
  const lineBtn = document.getElementById('modeLineBtn');
  const on = 'w-full flex items-center gap-2 py-2 px-2 rounded-lg text-xs font-bold text-white shadow min-h-[36px]';
  const off = 'w-full flex items-center gap-2 py-2 px-2 rounded-lg text-xs font-bold text-slate-300 bg-slate-800/70 border border-slate-600/50 min-h-[36px]';
  if (polyBtn) polyBtn.className = off;
  if (lineBtn) lineBtn.className = off;
  if (poiBtn) poiBtn.className = on + ' bg-amber-500 text-slate-950';
  if (keepTrack) { const tb = document.getElementById('modeTrackBtn'); if (tb) tb.className = off; }
  setPoiAim(true);
  updateModeTheme();
  const nb = document.getElementById('newBtn');
  if (nb) nb.disabled = true;
  const done = document.getElementById('poiDoneBtn');
  if (done) done.disabled = true;
}

function exitPoiMode(openList) {
  poiMode = false; hitoFlow = false;
  setPoiAim(false);
  const nb = document.getElementById('newBtn');
  if (nb) nb.disabled = false;
  updateModeTheme();
  if (trackSession()) {          // se vuelve al recorrido sin tocarlo
    setGpsBtnState(false);
    refreshTrackBar();
    return;
  }
  setMode(mode);
  if (openList !== false) { /* stay on map */ }
}


// ========== MOSAICOS SATELITALES: "Map data not yet available" ==========
// En algunas zonas Esri no tiene imagen a los zoom más altos y devuelve (con estado 200) un mosaico gris con ese texto.
// Se detecta ese mosaico y se reemplaza por el del nivel anterior, ampliado (así se puede seguir acercando).
/** ¿El mosaico (muestra de 32×32 px RGBA) es el gris liso del aviso? Casi todo gris neutro y claro, sin color de imagen */
function isPlaceholderSample(d) {
  const bins = new Array(32).fill(0);
  let neutral = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), lum = (r + g + b) / 3;
    n++;
    if (mx - mn <= 8 && lum >= 150) { neutral++; bins[Math.min(31, lum >> 3)]++; }   // el texto blanco también cuenta como gris neutro
  }
  if (!n || neutral / n < 0.92) return false;
  let top = 0, topBin = 0;
  bins.forEach((c, i) => { if (c > top) { top = c; topBin = i; } });
  const lumTop = topBin * 8 + 4;
  return top / n >= 0.5 && lumTop >= 170 && lumTop <= 235;   // fondo liso (la mayor parte del mosaico) y de gris medio-claro
}
/** Parte del mosaico `k` niveles más arriba que corresponde al mosaico (x,y) de abajo: origen y lado en px de un mosaico de 256 */
function parentCrop(x, y, k, size) {
  const f = Math.pow(2, k), side = size / f;
  return { px: Math.floor(x / f), py: Math.floor(y / f), sx: (((x % f) + f) % f) * side, sy: (((y % f) + f) % f) * side, side };
}
const SMART_MIN_Z = 13, SMART_MAX_UP = 8;
const satStats = { read: 0, blocked: 0, replaced: 0, failed: 0 };   // para mostrar en Ajustes si la detección funciona
function satStatusText() {
  if (settings.satZoom !== 'auto') return `Nivel fijo ${settings.satZoom}: no se pide imagen más allá de ese zoom.`;
  if (!satStats.read && !satStats.blocked) return 'Detección: sin datos todavía (acercate en el mapa satelital y volvé).';
  if (!satStats.read && satStats.blocked) return 'Detección: NO disponible (el servidor no deja leer los mosaicos). Elegí un nivel fijo.';
  return `Detección activa: ${satStats.read} mosaicos revisados, ${satStats.replaced} vacíos reemplazados${satStats.failed ? ', ' + satStats.failed + ' sin respaldo' : ''}.`;
}
// ---- Reloj de arena: si el mapa tarda en mostrar la imagen, se avisa que hay que esperar ----
// No depende de un solo aviso de Leaflet: mientras el mapa se mueve o carga, se revisa cada 250 ms cuántos mosaicos de la
// vista actual siguen sin llegar. Si hay mosaicos pendientes ~0,7 s seguidos (las pausas cortas no cuentan) aparece el reloj;
// se va cuando ya no queda ninguno. Si la red no responde, a los 25 s se rinde y no vuelve a molestar hasta que algo cargue.
const MAP_WAIT_SHOW_MS = 700, MAP_WAIT_GIVEUP_MS = 25000;
const mapWait = { timer: null, since: 0, calm: 0, shownAt: 0, gaveUp: false, moving: false };   // moving: el mapa está en vuelo/zoom/arrastre (no se cuenta la espera)
function pendingTiles(layer) {
  let n = 0;
  if (layer && layer._tiles) for (const k in layer._tiles) { const t = layer._tiles[k]; if (t.current && !t.loaded) n++; }
  return n;
}
function showMapLoading() { document.getElementById('mapLoading')?.classList.add('on'); }
function hideMapLoading() { document.getElementById('mapLoading')?.classList.remove('on'); mapWait.shownAt = 0; }
function mapWaitTick() {
  const n = pendingTiles(tileLayer), now = Date.now(), on = document.getElementById('mapLoading')?.classList.contains('on');
  if (mapWait.moving) { mapWait.since = 0; mapWait.calm = 0; if (on) hideMapLoading(); return; }   // se ve la animación: la espera empieza cuando el mapa se detiene
  if (n > 0) {
    mapWait.calm = 0;
    if (!mapWait.since) mapWait.since = now;
    if (!mapWait.gaveUp && now - mapWait.since >= MAP_WAIT_SHOW_MS) {
      if (!on) { showMapLoading(); mapWait.shownAt = now; }
      else if (mapWait.shownAt && now - mapWait.shownAt >= MAP_WAIT_GIVEUP_MS) { hideMapLoading(); mapWait.gaveUp = true; }
    }
  } else {
    mapWait.calm += 250;
    if (mapWait.calm >= 300) { mapWait.since = 0; mapWait.gaveUp = false; if (on) hideMapLoading(); }
    if (mapWait.calm >= 3000) stopMapWait();   // todo quieto: se apaga la revisión (no gasta batería)
  }
}
function startMapWait() { if (!mapWait.timer) { mapWait.calm = 0; mapWait.timer = setInterval(mapWaitTick, 250); } }
function stopMapWait() { clearInterval(mapWait.timer); mapWait.timer = null; mapWait.since = 0; hideMapLoading(); }
function watchTileLayer(layer) {
  layer.on('loading tileloadstart', startMapWait);
  layer.on('remove', () => { mapWait.since = 0; hideMapLoading(); });
  return layer;
}

let SmartTileLayer = null;
function makeTileLayer(t) { return watchTileLayer(makeTileLayerRaw(t)); }
function makeTileLayerRaw(t) {
  const native = (t.smart && settings.satZoom !== 'auto') ? +settings.satZoom : t.nativeZoom;   // hasta qué zoom pedir imagen real (más allá se amplía)
  const opts = { maxZoom: t.maxZoom, maxNativeZoom: native, attribution: t.attr, updateWhenZooming: false };   // updateWhenZooming:false: en vuelos largos (buscar un lugar lejano) no se piden mosaicos de los zoom intermedios
  if (!t.smart) {
    const lyr = L.tileLayer(t.url, opts);
    // mosaico fallido (red floja o servidor ocupado): hasta 2 reintentos con espera creciente
    lyr.on('tileerror', (e) => {
      const tile = e.tile; if (!tile) return;
      tile._retries = (tile._retries || 0) + 1;
      if (tile._retries > 2) return;
      const url = lyr.getTileUrl(e.coords);
      setTimeout(() => { if (tile.parentNode) tile.src = url; }, 1500 * tile._retries);
    });
    return lyr;
  }
  if (!SmartTileLayer) {
    SmartTileLayer = L.TileLayer.extend({
      createTile(coords, done) {
        const self = this;
        let finished = false;
        const end = (err, tile) => { if (finished) return; finished = true; done(err, tile); };
        const tile = L.TileLayer.prototype.createTile.call(this, coords, function (err, tl) {
          if (finished) return;
          if (err) {
            // el servidor no admite CORS: se reintenta sin él (sin detección de mosaico vacío)
            if (tile.crossOrigin && !tile._retry) { satStats.blocked++; tile._retry = true; tile.removeAttribute('crossorigin'); tile.src = self.getTileUrl(coords); return; }
            return end(err, tl);
          }
          if (tile._retry || coords.z < SMART_MIN_Z) return end(null, tl);
          self._replaceIfEmpty(tile, coords).then(() => end(null, tile), () => end(null, tile));
        });
        return tile;
      },
      _loadImg(z, x, y) {
        return new Promise((res, rej) => {
          const im = new Image(); im.crossOrigin = 'anonymous';
          im.onload = () => res(im); im.onerror = rej;
          im.src = L.Util.template(this._url, { x, y, z, s: this._getSubdomain({ x, y }), r: '' });   // ojo: getTileUrl usaría el zoom actual, no el del padre
        });
      },
      async _replaceIfEmpty(tile, coords) {
        try {
          const probe = (im) => { const c = document.createElement('canvas'); c.width = c.height = 32; const g = c.getContext('2d'); g.drawImage(im, 0, 0, 32, 32); return isPlaceholderSample(g.getImageData(0, 0, 32, 32).data); };
          if (!probe(tile)) { satStats.read++; return; }
          satStats.read++;
          const size = this.getTileSize().x;
          for (let k = 1; k <= SMART_MAX_UP && coords.z - k >= 1; k++) {
            const cr = parentCrop(coords.x, coords.y, k, size);
            const im = await this._loadImg(coords.z - k, cr.px, cr.py);
            if (probe(im)) continue;
            const c = document.createElement('canvas'); c.width = c.height = size;
            c.getContext('2d').drawImage(im, cr.sx, cr.sy, cr.side, cr.side, 0, 0, size, size);
            tile.src = c.toDataURL('image/jpeg', 0.9);
            satStats.replaced++;
            return;
          }
          satStats.failed++;
        } catch (e) { /* sin acceso a los píxeles: se deja el mosaico tal cual */ }
      }
    });
  }
  return new SmartTileLayer(t.url, Object.assign(opts, { crossOrigin: 'anonymous' }));
}

// ========== LAYERS / LOCATION / SEARCH ==========
function cycleLayer() {
  currentTiles = currentTiles === 'esri' ? 'osm' : 'esri';
  map.removeLayer(tileLayer);
  const t = tiles[currentTiles];
  tileLayer = makeTileLayer(t).addTo(map);
  document.getElementById('layerText').textContent = t.name;
  try { localStorage.setItem('medidor_capa', currentTiles); } catch (e) {}
}

function updateUserLocation(lat, lng, accuracy) {
  const ll = L.latLng(lat, lng);
  const acc = Math.max(8, Math.min(accuracy || 40, 200));
  if (!userLocMarker) {
    const icon = L.divIcon({
      className: '',
      html: '<div class="user-loc-wrap"><div class="user-loc-pulse"></div><div class="user-loc-dot"></div></div>',
      iconSize: [48, 48],
      iconAnchor: [24, 24]
    });
    userLocMarker = L.marker(ll, { icon, interactive: false, pane: 'userPane', zIndexOffset: 1500 }).addTo(map);
  } else {
    userLocMarker.setLatLng(ll);
  }
  if (navArrow) navArrow.setLatLng(ll);   // la flecha se mueve junto con el punto, en el mismo instante (no espera al reloj de la brújula)
  if (!userAccCircle) {
    userAccCircle = L.circle(ll, {
      radius: acc,
      color: '#4285F4',
      weight: 1,
      opacity: 0.35,
      fillColor: '#4285F4',
      fillOpacity: 0.12,
      interactive: false
    }).addTo(map);
  } else {
    userAccCircle.setLatLng(ll);
    userAccCircle.setRadius(acc);
  }
  try { refreshListsByDistance(); } catch (e) {}
}

/** Al navegar a un POI, el punto azul no debe salirse de la pantalla: si sale de la zona segura (sin tapar con los paneles),
 *  el mapa se corre lo mínimo para traerlo de vuelta. Si moviste el mapa vos, se espera unos segundos antes de volver a seguirte. */
let navUserTouchT = 0;
function keepUserInView(force) {
  if (!force && (dragging || selectedVertex >= 0 || (drawingActive && !trackMode))) return;   // editando/midiendo a mano: la pantalla no se va sola al punto GPS
  const recording = gpsWatchId !== null && trackMode;
  const moving = isTravelling();   // viajando (≥ ~5 km/h): el punto y la flecha se mantienen en el centro aunque no haya navegación ni grabación
  if (!(navPoi || recording || moving) || !userLocMarker || !map) return;
  if (Date.now() - navUserTouchT < 8000) return;
  try {
    if (recording || (moving && !navPoi)) {   // grabando: el punto GPS se mantiene centrado en la parte libre de la pantalla (entre la barra de arriba y los paneles de abajo)
      const sz = map.getSize(), tgt = L.point(sz.x / 2, (150 + (sz.y - 290)) / 2), cur = map.latLngToContainerPoint(userLocMarker.getLatLng());
      const d = cur.subtract(tgt);
      if (Math.abs(d.x) > 6 || Math.abs(d.y) > 6) map.panBy(d, { animate: true, duration: 0.8, easeLinearity: 0.5 });
      return;
    }
    // el panel de medición y la barra de datos ocupan más abajo: se deja más margen inferior
    map.panInside(userLocMarker.getLatLng(), { paddingTopLeft: [70, 150], paddingBottomRight: [40, recording ? 290 : 200], animate: true, duration: 0.6 });
  } catch (e) {}
}
function startUserLocationWatch(centerOnFirst) {
  if (!navigator.geolocation) return;
  let didCenter = !centerOnFirst;
  const onPos = (pos) => {
    const lat = pos.coords.latitude;
    const lng = pos.coords.longitude;
    const acc = pos.coords.accuracy || 40;
    noteGpsHeading(pos.coords);
    noteGpsSpeed(pos.coords);
    noteGpsStatus(pos.coords);
    updateUserLocation(lat, lng, acc);
    if (navPoi) updateNavLine();
    keepUserInView();
    if (!didCenter) {
      didCenter = true;
      map.flyTo([lat, lng], Math.max(map.getZoom(), 16), { duration: 1.0 });
      try {
        localStorage.setItem('medidor_last_view', JSON.stringify({ lat, lng, zoom: Math.max(map.getZoom(), 16) }));
      } catch (e) {}
    }
  };
  // Posición rápida inicial
  navigator.geolocation.getCurrentPosition(onPos, noteGpsError, {
    enableHighAccuracy: true, timeout: 12000, maximumAge: 60000
  });
  // Seguimiento suave del punto azul (independiente del track de medición)
  if (userLocWatchId === null) {
    userLocWatchId = navigator.geolocation.watchPosition(
      onPos,
      noteGpsError,
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 }
    );
  }
}

/** ¿El error de geolocalización obliga a detener la grabación? Solo el permiso rechazado (1) o la falta de contexto seguro.
 *  Señal no disponible (2) o tiempo agotado (3) son pasajeros: monte, cañadón, o quedarse quieto en iOS. */
function gpsErrorIsFatal(err) {
  return !!(err && err.code === 1);
}
function geoErrorInfo(err) {
  const secure = window.isSecureContext;
  const code = err && err.code;
  if (!secure) return 'La página no está en https: el navegador bloquea la ubicación.';
  if (code === 1) return 'Permiso rechazado (código 1). Revisá Ajustes del sitio web → Localización en Safari y Ajustes → Privacidad → Localización.';
  if (code === 2) return 'Ubicación no disponible (código 2): el iPhone no pudo calcularla. Probá al aire libre y con Localización activada.';
  if (code === 3) return 'Tiempo agotado (código 3): no hubo señal a tiempo. Probá de nuevo al aire libre.';
  return 'Error desconocido' + (err && err.message ? ': ' + err.message : '') + '.';
}
function locateMe() {
  if (!navigator.geolocation) return toast({ type: 'error', title: 'GPS no disponible', message: 'Tu navegador no soporta geolocalización.' });
  toast({ type: 'info', title: 'Centrando mapa…', message: 'Solo mueve la vista; no agrega puntos.', duration: 2000 });
  startUserLocationWatch(false);
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      updateUserLocation(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
      map.flyTo([pos.coords.latitude, pos.coords.longitude], 17, { duration: 1.1 });
    },
    (err) => toast({ type: 'error', title: 'No se pudo obtener la ubicación', message: geoErrorInfo(err), duration: 9000 }),
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 10000 }
  );
}

// ========== IR A COORDENADAS ==========
function tmInverse(E, Nrel, lon0, k0, fe) {
  const a = 6378137, f = 1 / 298.257223563, n = f / (2 - f);
  const A = a / (1 + n) * (1 + n * n / 4 + n ** 4 / 64 + n ** 6 / 256);
  const be = [n / 2 - 2 * n ** 2 / 3 + 37 * n ** 3 / 96, n ** 2 / 48 + n ** 3 / 15, 17 * n ** 3 / 480];
  const de = [2 * n - 2 * n ** 2 / 3 - 2 * n ** 3, 7 * n ** 2 / 3 - 8 * n ** 3 / 5, 56 * n ** 3 / 15];
  const xi = Nrel / (k0 * A), eta = (E - fe) / (k0 * A);
  let xi0 = xi, eta0 = eta;
  for (let j = 1; j <= 3; j++) {
    xi0 -= be[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    eta0 -= be[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  const chi = Math.asin(Math.sin(xi0) / Math.cosh(eta0));
  let phi = chi;
  for (let j = 1; j <= 3; j++) phi += de[j - 1] * Math.sin(2 * j * chi);
  const lam = Math.atan2(Math.sinh(eta0), Math.cos(xi0));
  return { lat: phi * 180 / Math.PI, lng: lon0 + lam * 180 / Math.PI };
}
function fromUTM(zone, south, E, N) {
  return tmInverse(E, N - (south ? 10000000 : 0), zone * 6 - 183, 0.9996, 500000);
}
function fromGaussKruger(faja, X, Y) {
  const A = 6378137 / (1 + (1 / 298.257223563) / (2 - 1 / 298.257223563)) *
    (1 + (((1 / 298.257223563) / (2 - 1 / 298.257223563)) ** 2) / 4 + (((1 / 298.257223563) / (2 - 1 / 298.257223563)) ** 4) / 64 + (((1 / 298.257223563) / (2 - 1 / 298.257223563)) ** 6) / 256);
  return tmInverse(Y, X - A * Math.PI / 2, -72 + 3 * (faja - 1), 1, faja * 1000000 + 500000);
}

/** Número tolerante: acepta coma o punto decimal. */
function parseDecimalStr(t) {
  t = String(t ?? '').trim().replace(/\s+/g, '').replace(',', '.');
  return /^\d+(\.\d+)?$/.test(t) ? parseFloat(t) : NaN;
}
/** Metros: acepta separadores de miles ("581.454", "581 454") y decimales ("581454,32"). */
function parseMetersStr(t) {
  t = String(t ?? '').trim().replace(/\s+/g, '');
  if (/^\d{1,3}([.,]\d{3})+$/.test(t)) t = t.replace(/[.,]/g, '');
  else if (t.includes(',') && t.includes('.')) {
    const dec = t.lastIndexOf(',') > t.lastIndexOf('.') ? ',' : '.';
    t = t.split(dec === ',' ? '.' : ',').join('').replace(dec, '.');
  } else t = t.replace(',', '.');
  return /^\d+(\.\d+)?$/.test(t) ? parseFloat(t) : NaN;
}
const isBlank = (t) => String(t ?? '').trim() === '';

/** v: valores de los campos (texto). Devuelve {empty} | {error} | {lat,lng}. */
function parseCoordForm(fmt, v) {
  const neg = (t) => /^\s*[-−–+]/.test(String(t ?? ''));
  if (fmt === 'dec') {
    if (isBlank(v.lat) && isBlank(v.lng)) return { empty: true };
    if (isBlank(v.lat) || isBlank(v.lng)) return { empty: true };
    if (neg(v.lat) || neg(v.lng)) return { error: 'Escribí el valor sin signo y elegí Norte/Sur y Este/Oeste.' };
    const la = parseDecimalStr(v.lat), lo = parseDecimalStr(v.lng);
    if (isNaN(la)) return { error: 'La latitud no es un número válido.' };
    if (isNaN(lo)) return { error: 'La longitud no es un número válido.' };
    if (la > 90) return { error: 'La latitud debe estar entre 0 y 90.' };
    if (lo > 180) return { error: 'La longitud debe estar entre 0 y 180.' };
    return { lat: (v.latH === 'S' ? -1 : 1) * la, lng: (v.lngH === 'O' ? -1 : 1) * lo };
  }
  if (fmt === 'dms') {
    const parts = (d, m, sec, name, max, h, hs) => {
      if (isBlank(d)) return { empty: true };
      if (neg(d) || neg(m) || neg(sec)) return { error: 'Escribí los valores sin signo y elegí el hemisferio.' };
      const dd = /^\d+$/.test(String(d).trim()) ? +d : NaN;
      const mm = isBlank(m) ? 0 : (/^\d+$/.test(String(m).trim()) ? +m : NaN);
      const ss = isBlank(sec) ? 0 : parseDecimalStr(sec);
      if (isNaN(dd)) return { error: `Los grados de la ${name} deben ser un número entero.` };
      if (isNaN(mm)) return { error: `Los minutos de la ${name} deben ser un número entero.` };
      if (isNaN(ss)) return { error: `Los segundos de la ${name} no son un número válido.` };
      if (dd > max) return { error: `Los grados de la ${name} deben estar entre 0 y ${max}.` };
      if (mm > 59) return { error: `Los minutos de la ${name} deben estar entre 0 y 59.` };
      if (ss >= 60) return { error: `Los segundos de la ${name} deben ser menores que 60.` };
      const val = dd + mm / 60 + ss / 3600;
      if (val > max) return { error: `La ${name} no puede superar ${max}°.` };
      return { val: (h === hs ? -1 : 1) * val };
    };
    const la = parts(v.latD, v.latM, v.latS, 'latitud', 90, v.latH, 'S');
    const lo = parts(v.lngD, v.lngM, v.lngS, 'longitud', 180, v.lngH, 'O');
    if (la.error) return la; if (lo.error) return lo;
    if (la.empty || lo.empty) return { empty: true };
    return { lat: la.val, lng: lo.val };
  }
  if (fmt === 'utm') {
    if (isBlank(v.E) || isBlank(v.N)) return { empty: true };
    const E = parseMetersStr(v.E), N = parseMetersStr(v.N);
    if (isNaN(E)) return { error: 'El valor Este no es un número válido.' };
    if (isNaN(N)) return { error: 'El valor Norte no es un número válido.' };
    if (E < 100000 || E > 900000) return { error: 'El Este UTM debe estar entre 100.000 y 900.000 m.' };
    const south = v.hemi === 'S';
    if (south && (N < 1000000 || N > 10000000)) return { error: 'En hemisferio Sur el Norte UTM debe estar entre 1.000.000 y 10.000.000 m.' };
    if (!south && (N < 0 || N > 9400000)) return { error: 'En hemisferio Norte el Norte UTM debe estar entre 0 y 9.400.000 m.' };
    const r = fromUTM(+v.zone, south, E, N);
    if (!isFinite(r.lat) || !isFinite(r.lng)) return { error: 'No se pudo convertir esa coordenada.' };
    return r;
  }
  if (fmt === 'gk') {
    if (isBlank(v.X) || isBlank(v.Y)) return { empty: true };
    const X = parseMetersStr(v.X), Y = parseMetersStr(v.Y), faja = +v.faja;
    if (isNaN(X)) return { error: 'El valor X (Norte) no es un número válido.' };
    if (isNaN(Y)) return { error: 'El valor Y (Este) no es un número válido.' };
    if (X < 3900000 || X > 8000000) return { error: 'X (Norte) debe estar entre 3.900.000 y 8.000.000 m.' };
    const y0 = faja * 1000000 + 500000;
    if (Y < y0 - 300000 || Y > y0 + 300000) return { error: `Y (Este) de la faja ${faja} debe estar entre ${nf0.format(y0 - 300000)} y ${nf0.format(y0 + 300000)} m. Incluí el primer dígito de la faja.` };
    const r = fromGaussKruger(faja, X, Y);
    if (!isFinite(r.lat) || !isFinite(r.lng)) return { error: 'No se pudo convertir esa coordenada.' };
    return r;
  }
  return { empty: true };
}

// Marcador temporal (resultado de búsqueda o de coordenadas)
let gotoMarker = null;
function clearGotoMarker() { if (gotoMarker) { map.removeLayer(gotoMarker); gotoMarker = null; } }
let gotoLabel = '', gotoIsPlace = false, gotoAskSeq = 0;
function showGotoMarker(lat, lng, label, opts = {}) {
  clearGotoMarker();
  gotoLabel = label; gotoIsPlace = !!opts.place;
  gotoMarker = L.marker([lat, lng], { icon: poiIcon(POI_DEFAULT_COLOR, 'm'), zIndexOffset: 1200 }).addTo(map);   // se ve como un POI (pin), todavía sin guardar
  gotoMarker.bindTooltip(escapeHtml(label), { permanent: true, direction: 'top', className: 'poi-label', offset: poiTipOffset('m') });
  gotoMarker.on('click', (e) => { L.DomEvent.stopPropagation(e); askGotoPoi(false); });   // tocar el pin: ¿guardar como POI o quitarlo?
  if (opts.ask) {   // al llegar al lugar buscado se pregunta una vez (si el mapa ya está ahí o no se mueve, igual a los 2,5 s)
    const token = ++gotoAskSeq;
    const fire = () => { if (token !== gotoAskSeq) return; gotoAskSeq++; if (gotoMarker) askGotoPoi(true); };
    map.once('moveend', fire); setTimeout(fire, 2500);
  }
}
/** Pregunta qué hacer con el marcador de búsqueda: guardarlo como POI ahí mismo, o (según cómo se llegó) dejarlo / quitarlo */
function askGotoPoi(auto) {
  if (!gotoMarker) return;
  const ll = gotoMarker.getLatLng();
  const name = gotoIsPlace ? gotoLabel : '';
  toast({
    type: 'info', title: name ? `«${name}»` : 'Punto marcado',
    message: 'Todavía no está guardado como POI.',
    duration: 0, autoClose: false,
    actions: [
      { label: 'Cancelar', style: 'secondary', onClick: () => clearGotoMarker() },
      { label: 'Navegar', style: 'secondary', onClick: () => startNavToPoi({ id: 'goto:tmp', name: name || 'Punto marcado', lat: ll.lat, lng: ll.lng, color: POI_DEFAULT_COLOR }) },
      { label: 'Guardar POI', style: 'primary', onClick: () => {
        openPoiModal(ll);
        if (name) { const inp = document.getElementById('poiNameInput'); if (inp) { inp.value = name; inp.select(); } }   // nombre del lugar buscado
      } }
    ]
  });
}

// ----- Campo general de coordenadas: acepta decimales y grados/minutos/segundos pegados o escritos -----
/** Devuelve { lat, lng } | { error } | { empty }. No adivina: si algo es dudoso, avisa. */
function parseCoordText(raw) {
  let t = String(raw == null ? '' : raw).trim();
  if (!t) return { empty: true };
  t = t.replace(/[−–—]/g, '-').replace(/[º˚]/g, '°').replace(/[′’‘`´]/g, "'").replace(/[″“”]/g, '"').replace(/''/g, '"')
       .replace(/[()\[\]]/g, ' ').replace(/\b(norte)\b/gi, 'N').replace(/\b(sur)\b/gi, 'S').replace(/\b(este)\b/gi, 'E').replace(/\b(oeste)\b/gi, 'O').trim();
  const num = (s) => parseFloat(String(s).replace(',', '.'));
  const letterFirst = /^[NSEOW]/i.test(t);
  const hemi = (c) => { c = (c || '').toUpperCase(); return c === 'N' || c === 'S' ? 'lat' : (c ? 'lng' : null); };
  const neg = (c, sign) => sign === '-' || /^[SOW]$/i.test(c || '');
  const items = [];
  if (/[°'"]/.test(t)) {
    // grados, minutos, segundos (minutos y segundos opcionales)
    const body = "(-)?\\s*(\\d+(?:[.,]\\d+)?)\\s*°\\s*(?:(\\d+(?:[.,]\\d+)?)\\s*'\\s*)?(?:(\\d+(?:[.,]\\d+)?)\\s*\"\\s*)?";
    const re = letterFirst ? new RegExp('([NSEOW])?\\s*' + body, 'gi') : new RegExp(body + '([NSEOW])?', 'gi');
    let m;
    while ((m = re.exec(t))) {
      const L = letterFirst ? m[1] : m[5], sign = letterFirst ? m[2] : m[1];
      const d = num(m[letterFirst ? 3 : 2]), mi = m[letterFirst ? 4 : 3] != null ? num(m[letterFirst ? 4 : 3]) : 0, se = m[letterFirst ? 5 : 4] != null ? num(m[letterFirst ? 5 : 4]) : 0;
      if (mi >= 60) return { error: 'Los minutos deben ser menores que 60.' };
      if (se >= 60) return { error: 'Los segundos deben ser menores que 60.' };
      let v = d + mi / 60 + se / 3600;
      if (neg(L, sign)) v = -v;
      items.push({ v, h: hemi(L) });
    }
  } else {
    // decimales: dos números, con signo o con letra de hemisferio
    const body = '([+-])?\\s*(\\d+(?:[.,]\\d+)?)';
    const re = letterFirst ? new RegExp('([NSEOW])?\\s*' + body, 'gi') : new RegExp(body + '\\s*([NSEOW])?', 'gi');
    let m;
    while ((m = re.exec(t))) {
      const L = letterFirst ? m[1] : m[3], sign = letterFirst ? m[2] : m[1];
      let v = num(m[letterFirst ? 3 : 2]);
      if (neg(L, sign)) v = -v;
      items.push({ v, h: hemi(L) });
    }
  }
  if (items.length !== 2) return { error: 'No lo reconozco. Escribí latitud y longitud (decimales o grados, minutos y segundos). Para UTM o Gauss-Krüger usá el formato de abajo.' };
  let [A, B] = items;
  if (A.h && B.h) { if (A.h === B.h) return { error: 'Las dos coordenadas son del mismo tipo (latitud o longitud).' }; if (A.h === 'lng') [A, B] = [B, A]; }
  else if (A.h || B.h) return { error: 'Poné la letra N/S/E/O en las dos coordenadas, o en ninguna.' };
  const lat = A.v, lng = B.v;
  if (Math.abs(lat) > 90) return { error: 'La latitud debe estar entre −90 y 90 (¿están invertidas latitud y longitud?).' };
  if (Math.abs(lng) > 180) return { error: 'La longitud debe estar entre −180 y 180.' };
  return { lat, lng };
}

let searchMode = 'place';   // (el formulario de coordenadas ya no existe: se escribe o pega todo en el campo de búsqueda)
function setSearchMode() { searchMode = 'place'; updateSearchLock(); }
/** Mientras el cursor está en el campo de búsqueda no se puede cambiar de modo */
function updateSearchLock() {
  const lock = document.activeElement === document.getElementById('searchInput');
  document.getElementById('viewSwitch')?.classList.toggle('locked', lock);
  ['viewVerBtn', 'viewMedirBtn'].forEach(id => { const b = document.getElementById(id); if (b) b.disabled = lock; });
  if (lock) hideViewHint(false);
}
function initCoordUI() {
  const si = document.getElementById('searchInput');
  si.addEventListener('focus', updateSearchLock);
  si.addEventListener('blur', () => setTimeout(updateSearchLock, 0));
}
/** Coordenadas escritas o pegadas en el campo de búsqueda: decimales, grados/minutos/segundos, UTM («UTM 19H 581454 5688352») y
 *  Gauss-Krüger («GK 2 5688592 2581487», X norte, Y este). Devuelve {lat,lng} | {error} | null (no parece una coordenada). */
function parseSearchCoords(raw) {
  const t = String(raw == null ? '' : raw).trim();
  if (!t) return null;
  let m = /^utm\s*(\d{1,2})\s*(sur|norte|[a-z])?\s+e?\s*([\d.,]+)\s+n?\s*([\d.,]+)$/i.exec(t);
  if (m) {
    const w = (m[2] || '').toUpperCase();
    let hemi = map && map.getCenter().lat < 0 ? 'S' : 'N';
    if (w === 'SUR' || w === 'S') hemi = 'S'; else if (w === 'NORTE' || w === 'N') hemi = 'N';
    else if (/^[C-M]$/.test(w)) hemi = 'S'; else if (/^[P-X]$/.test(w)) hemi = 'N';
    if (+m[1] < 1 || +m[1] > 60) return { error: 'La zona UTM debe estar entre 1 y 60.' };
    return parseCoordForm('utm', { zone: m[1], hemi, E: m[3], N: m[4] });
  }
  m = /^(?:gk|gauss(?:[\s-]*kr[uü]ger)?|posgar)\s*(?:faja\s*)?([1-7])\s+x?\s*([\d.,]+)\s+y?\s*([\d.,]+)$/i.exec(t);
  if (m) return parseCoordForm('gk', { faja: m[1], X: m[2], Y: m[3] });
  if (!looksLikeCoordinates(t)) return null;
  const r = parseCoordText(t);
  return r.empty ? null : r;
}
/** Resultado de una coordenada en la lista del buscador: «Ir al punto» y «Crear POI aquí» */
function showCoordResult(r) {
  const box = document.getElementById('searchResults');
  box.innerHTML = '';
  if (r.error) {
    const e = document.createElement('div'); e.className = 'p-3 text-xs text-center'; e.style.color = '#fca5a5'; e.textContent = r.error;
    box.appendChild(e); box.classList.remove('hidden'); return;
  }
  const { lat, lng } = r;
  const wrap = document.createElement('div'); wrap.className = 'p-3';
  const hd = document.createElement('div'); hd.className = 'text-[10px] uppercase tracking-wider mb-1'; hd.style.color = '#f5e6c8'; hd.textContent = 'Coordenadas interpretadas';
  const tx = document.createElement('div'); tx.className = 'text-xs font-mono text-white mb-2.5'; tx.style.whiteSpace = 'pre-line';
  tx.textContent = `${dmsStr(lat, 'N', 'S')}  ${dmsStr(lng, 'E', 'O')}\n${lat.toFixed(6)}, ${lng.toFixed(6)}`;
  const row = document.createElement('div'); row.className = 'flex gap-2';
  const mk = (label, primary, fn) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.className = 'flex-1 py-2.5 rounded-xl text-xs font-bold ' + (primary ? 'bg-amber-500 text-slate-950' : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'); b.onclick = fn; return b; };
  row.appendChild(mk('Crear POI aquí', false, () => { box.classList.add('hidden'); document.getElementById('searchInput').blur(); map.flyTo([lat, lng], 17, { duration: 1.1 }); openPoiModal(L.latLng(lat, lng)); }));
  row.appendChild(mk('Ir al punto', true, () => {
    box.classList.add('hidden'); document.getElementById('searchInput').blur();
    addSearchHist({ kind: 'coords', label: fmtCoord(lat, lng), q: '', lat, lng });
    showGotoMarker(lat, lng, fmtCoord(lat, lng));
    map.flyTo([lat, lng], 17, { duration: 1.1 });
  }));
  wrap.append(hd, tx, row); box.appendChild(wrap); box.classList.remove('hidden');
}

// ========== BÚSQUEDA DE LUGARES ==========
let searchSeq = 0;
function looksLikeCoordinates(q) {
  return /^[\d\s.,;:°'"′″\-+−NSEOWnseow]+$/.test(q) && (q.match(/\d+/g) || []).length >= 2;
}
// ----- Historial de búsquedas (recientes: se puede borrar uno o todo) -----
const SEARCH_HIST_KEY = 'medidor_search_hist', SEARCH_HIST_MAX = 15;
function loadSearchHist() {
  try {
    const a = JSON.parse(localStorage.getItem(SEARCH_HIST_KEY) || '[]');
    if (!Array.isArray(a)) return [];
    return a.filter(h => h && validLL(h) && typeof h.label === 'string').slice(0, SEARCH_HIST_MAX)
      .map(h => ({ kind: h.kind === 'coords' ? 'coords' : 'place', label: h.label.slice(0, 120), q: String(h.q || '').slice(0, 160), lat: +h.lat, lng: +h.lng }));
  } catch (e) { return []; }
}
function saveSearchHist(a) { try { localStorage.setItem(SEARCH_HIST_KEY, JSON.stringify(a.slice(0, SEARCH_HIST_MAX))); } catch (e) {} }
function addSearchHist(h) {
  if (!validLL(h)) return;
  const a = loadSearchHist().filter(x => !(Math.abs(x.lat - h.lat) < 1e-6 && Math.abs(x.lng - h.lng) < 1e-6));
  a.unshift(h);
  saveSearchHist(a);
}
/** Vacía el campo de búsqueda y deja la interfaz lista (sin texto colgado) */
function clearSearchField() {
  const si = document.getElementById('searchInput'); if (!si) return;
  si.value = ''; searchSeq++;
  document.getElementById('clearSearchBtn').classList.add('hidden');
  document.getElementById('pasteSearchBtn').classList.remove('hidden');
  si.blur();
}
function goSearchHist(h) {
  document.getElementById('searchResults').classList.add('hidden');
  document.getElementById('searchInput').blur();
  addSearchHist(h);   // vuelve al principio de la lista
  if (h.kind === 'place') showGotoMarker(h.lat, h.lng, h.label, { place: true, ask: true });
  else showGotoMarker(h.lat, h.lng, h.label);
  map.flyTo([h.lat, h.lng], h.kind === 'place' ? 16 : 17, { duration: 1.1 });
}
function showSearchHist() {
  const box = document.getElementById('searchResults');
  const a = loadSearchHist();
  box.innerHTML = '';
  box.appendChild(catChips());
  const head = document.createElement('div');
  head.className = 'sh-head';
  const t = document.createElement('span'); t.textContent = 'Búsquedas recientes';
  const clr = document.createElement('button'); clr.type = 'button'; clr.className = 'sh-clear'; clr.innerHTML = '<i data-lucide="trash-2" class="w-3.5 h-3.5"></i><span>Borrar historial</span>';
  clr.onclick = (e) => { e.stopPropagation(); saveSearchHist([]); box.classList.add('hidden'); };
  head.append(t, clr);
  if (a.length) box.appendChild(head);
  a.forEach((h, i) => {
    const row = document.createElement('div');
    row.className = 'sh-row';
    row.innerHTML = '<i data-lucide="' + (h.kind === 'coords' ? 'crosshair' : 'history') + '" class="w-4 h-4 text-amber-400 flex-shrink-0"></i><span class="sh-txt"><b></b><small></small></span><button type="button" class="sh-del" aria-label="Quitar de la lista"><i data-lucide="x" class="w-4 h-4"></i></button>';
    row.querySelector('b').textContent = h.label;
    const sm = row.querySelector('small');
    sm.textContent = h.kind === 'coords' ? 'Coordenadas' : (h.q && h.q !== h.label ? h.q : 'Lugar');
    row.onclick = () => goSearchHist(h);
    row.querySelector('.sh-del').onclick = (e) => { e.stopPropagation(); const l = loadSearchHist(); l.splice(i, 1); saveSearchHist(l); showSearchHist(); };
    box.appendChild(row);
  });
  lucide.createIcons();
  box.classList.remove('hidden');
}

async function doSearch(q) {
  const box = document.getElementById('searchResults');
  const info = (html) => { box.innerHTML = `<div class="p-3 text-xs text-slate-400 text-center">${html}</div>`; box.classList.remove('hidden'); };
  const pc = parseSearchCoords(q);
  if (pc) { showCoordResult(pc); return; }
  if (navigator.onLine === false) return info('Sin conexión: la búsqueda de lugares necesita internet.');
  const seq = ++searchSeq;
  info('Buscando…');
  try {
    const ctl = new AbortController();
    const tm = setTimeout(() => ctl.abort(), 10000);
    let data;
    try {
      // Primero lo que está dentro del mapa visible (calles, barrios, comercios por su nombre) y después el resto del mundo
      const vb = mapViewboxStr();
      const near = vb ? fetch(`https://nominatim.openstreetmap.org/search?format=json&accept-language=es&limit=8&bounded=1&viewbox=${vb}&q=${encodeURIComponent(q)}`, { signal: ctl.signal }).then(r => r.ok ? r.json() : []).catch(() => []) : Promise.resolve([]);
      const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&accept-language=es&limit=8${viewboxParam()}&q=${encodeURIComponent(q)}`, { signal: ctl.signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const far = await res.json();
      const inView = await near;
      const seenN = {};
      inView.forEach(it => { it._view = true; seenN[it.display_name] = 1; });
      data = inView.concat(far.filter(it => !seenN[it.display_name]));
    } finally { clearTimeout(tm); }
    if (seq !== searchSeq) return; // llegó una respuesta vieja
    const cat = catMatch(q);
    if (!data.length) {
      if (!cat) return info('Sin resultados. Probá con otro nombre o agregá la localidad.');
      box.innerHTML = ''; box.appendChild(catRow(cat)); lucide.createIcons(); box.classList.remove('hidden'); return;
    }
    box.innerHTML = '';
    if (cat) box.appendChild(catRow(cat));
    let lastView = null;
    data.forEach(item => {
      if (item._view !== lastView && data.some(x => x._view) && (item._view || lastView)) {
        const hd = document.createElement('div'); hd.className = 'sh-head'; hd.innerHTML = '<span></span>';
        hd.firstChild.textContent = item._view ? 'En el mapa visible' : 'En otros lugares';
        box.appendChild(hd);
      } else if (lastView === null && item._view) {
        const hd = document.createElement('div'); hd.className = 'sh-head'; hd.innerHTML = '<span></span>'; hd.firstChild.textContent = 'En el mapa visible'; box.appendChild(hd);
      }
      lastView = !!item._view;
      const div = document.createElement('div');
      div.className = 'p-2.5 text-xs text-slate-200 hover:bg-slate-800 cursor-pointer border-b border-slate-800/50 flex items-center gap-2';
      div.innerHTML = `<i data-lucide="map-pin" class="w-4 h-4 text-emerald-400 flex-shrink-0"></i><span class="truncate">${escapeHtml(item.display_name)}</span>`;
      div.onclick = () => {
        box.classList.add('hidden');
        const short = String(item.display_name).split(',')[0];
        addSearchHist({ kind: 'place', label: short, q: String(item.display_name).slice(0, 160), lat: +item.lat, lng: +item.lon });
        clearSearchField();   // el texto no queda "colgado" en el campo: queda en el historial
        showGotoMarker(+item.lat, +item.lon, short, { place: true, ask: true });
        map.flyTo([+item.lat, +item.lon], 16, { duration: 1.1 });
      };
      box.appendChild(div);
    });
    lucide.createIcons();
    box.classList.remove('hidden');
  } catch (e) {
    if (seq !== searchSeq) return;
    info('No se pudo conectar con el buscador (tardó demasiado o no hay señal). Probá de nuevo.');
  }
}

// ========== Búsqueda por rubro cerca (OpenStreetMap vía Overpass) ==========
const CAT_SEARCH = [
  { id: 'farm', label: 'Farmacias', one: 'Farmacia', tags: ['amenity=pharmacy'], kw: ['farmacia', 'farmacias'] },
  { id: 'fuel', label: 'Combustible', one: 'Estación de servicio', tags: ['amenity=fuel'], kw: ['nafta', 'combustible', 'estacion de servicio', 'estaciones de servicio', 'surtidor', 'gasolinera'] },
  { id: 'salud', label: 'Salud', one: 'Centro de salud', tags: ['amenity=hospital|clinic|doctors'], kw: ['hospital', 'hospitales', 'clinica', 'sanatorio', 'salita', 'centro de salud', 'guardia'] },
  { id: 'aloj', label: 'Alojamiento', one: 'Alojamiento', tags: ['tourism=hotel|hostel|guest_house|motel|chalet|apartment|camp_site'], kw: ['hotel', 'hoteles', 'hostel', 'alojamiento', 'hospedaje', 'cabanas', 'camping'] },
  { id: 'comida', label: 'Comida', one: 'Comida', tags: ['amenity=restaurant|cafe|fast_food|bar'], kw: ['restaurante', 'restaurantes', 'comer', 'parrilla', 'cafe', 'bar'] },
  { id: 'super', label: 'Almacén / Supermercado', one: 'Comercio', tags: ['shop=supermarket|convenience|general|greengrocer|bakery'], kw: ['supermercado', 'supermercados', 'almacen', 'autoservicio', 'panaderia'] },
  { id: 'ferre', label: 'Ferretería', one: 'Ferretería', tags: ['shop=hardware|doityourself|trade'], kw: ['ferreteria', 'ferreterias', 'corralon'] },
  { id: 'banco', label: 'Bancos / Cajeros', one: 'Banco / cajero', tags: ['amenity=bank|atm'], kw: ['banco', 'bancos', 'cajero', 'cajeros', 'atm'] },
  { id: 'taller', label: 'Taller / Gomería', one: 'Taller', tags: ['shop=car_repair|tyres|motorcycle|motorcycle_repair', 'craft=mechanic'], kw: ['taller', 'gomeria', 'mecanico', 'neumaticos', 'mecanica'] },
  { id: 'seg', label: 'Policía / Bomberos', one: 'Policía / Bomberos', tags: ['amenity=police|fire_station'], kw: ['policia', 'comisaria', 'bomberos', 'bombero', 'cuartel de bomberos', 'destacamento'] },
  { id: 'vet', label: 'Veterinarias', one: 'Veterinaria', tags: ['amenity=veterinary'], kw: ['veterinaria', 'veterinarias', 'veterinario', 'veterinarios'] },
  { id: 'escr', label: 'Escribanías', one: 'Escribanía', tags: ['office=notary'], kw: ['escribania', 'escribanias', 'escribano', 'escribanos', 'notaria'] },
  { id: 'muni', label: 'Municipalidad', one: 'Municipalidad', tags: ['amenity=townhall'], kw: ['municipalidad', 'municipalidades', 'municipio', 'intendencia', 'comuna', 'ayuntamiento'] }
];
const noAccent = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
function catMatch(q) { const n = noAccent(q); if (!n) return null; return CAT_SEARCH.find(c => c.kw.indexOf(n) >= 0) || null; }
/** Sesgo (no filtro) hacia el mapa visible para las búsquedas de lugares: lo cercano aparece primero */
/** Mapa visible como «oeste,norte,este,sur» (para limitar la búsqueda a lo que se ve); '' si el zoom es muy lejano */
function mapViewboxStr() {
  try {
    if (!map || map.getZoom() < 12) return '';
    const b = map.getBounds();
    return `${b.getWest().toFixed(5)},${b.getNorth().toFixed(5)},${b.getEast().toFixed(5)},${b.getSouth().toFixed(5)}`;
  } catch (e) { return ''; }
}
function viewboxParam() {
  try {
    if (!map || map.getZoom() < 8) return '';
    const b = map.getBounds();
    return `&viewbox=${b.getWest().toFixed(4)},${b.getNorth().toFixed(4)},${b.getEast().toFixed(4)},${b.getSouth().toFixed(4)}`;
  } catch (e) { return ''; }
}
function catRow(cat) {
  const div = document.createElement('div');
  div.className = 'p-2.5 text-xs font-bold text-amber-300 cursor-pointer border-b border-slate-800/50 flex items-center gap-2';
  div.innerHTML = '<i data-lucide="map-pin" class="w-4 h-4 text-amber-400 flex-shrink-0"></i><span class="truncate"></span>';
  div.querySelector('span').textContent = 'Ver ' + cat.label.toLowerCase() + ' en el mapa visible';
  div.onclick = () => searchCategory(cat);
  return div;
}
function catChips() {
  const wrap = document.createElement('div');
  wrap.className = 'cat-chips';
  const t = document.createElement('div'); t.className = 'sh-head'; t.innerHTML = '<span>Buscar en el mapa visible</span>';
  wrap.appendChild(t);
  const row = document.createElement('div'); row.className = 'cat-row';
  CAT_SEARCH.forEach(c => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'cat-chip'; b.textContent = c.label;
    b.onclick = (e) => { e.stopPropagation(); searchCategory(c); };
    row.appendChild(b);
  });
  wrap.appendChild(row);
  return wrap;
}
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
// Términos que entiende Nominatim (respaldo cuando Overpass no responde)
const CAT_NOM = { farm: ['pharmacy'], fuel: ['fuel', 'gas station'], salud: ['hospital', 'clinic'], aloj: ['hotel', 'hostel', 'guest house', 'camp site'], comida: ['restaurant', 'cafe'], super: ['supermarket', 'convenience'], ferre: ['hardware'], banco: ['bank', 'atm'], taller: ['car repair', 'tyres'], seg: ['police', 'fire station'], vet: ['veterinary'], escr: ['notary'], muni: ['town hall'] };
async function fetchJsonTo(url, opts, ms) {
  const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, { ...opts, signal: ctl.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally { clearTimeout(tm); }
}
async function searchCategory(cat) {
  const box = document.getElementById('searchResults');
  const info = (html) => { box.innerHTML = `<div class="p-3 text-xs text-slate-400 text-center">${html}</div>`; box.classList.remove('hidden'); };
  if (navigator.onLine === false) return info('Sin conexión: esta búsqueda necesita internet.');
  if (map.getZoom() < 11) return info('Acercá el mapa (zoom) a la zona donde querés buscar: la búsqueda se hace dentro de lo que ves.');
  const seq = ++searchSeq;
  info('Buscando ' + escapeHtml(cat.label.toLowerCase()) + ' en el mapa visible…');
  const b = map.getBounds(), ctr = map.getCenter();
  const bb = [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()].map(x => x.toFixed(5)).join(',');
  const parts = [];
  cat.tags.forEach(t => { const [k, v] = t.split('='); parts.push(`nwr["${k}"~"^(${v})$"](${bb});`); });
  const ql = `[out:json][timeout:15];(${parts.join('')});out center 120;`;
  let elements = null, via = '', lastErr = '';
  for (const ep of OVERPASS) {   // 1) Overpass (consulta por rubro exacta)
    try {
      const data = await fetchJsonTo(ep, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' }, body: 'data=' + encodeURIComponent(ql) }, 9000);
      if (data && Array.isArray(data.elements)) { elements = data.elements; break; }
      lastErr = 'respuesta vacía';
    } catch (e) { lastErr = String(e && e.message || e); }
    if (seq !== searchSeq) return;
  }
  if (elements === null) {   // 2) respaldo: buscador de lugares (Nominatim) limitado al mapa visible
    const vb = `${b.getWest().toFixed(5)},${b.getNorth().toFixed(5)},${b.getEast().toFixed(5)},${b.getSouth().toFixed(5)}`;
    const terms = CAT_NOM[cat.id] || [];
    try {
      const lists = await Promise.all(terms.map(t => fetchJsonTo(`https://nominatim.openstreetmap.org/search?format=json&accept-language=es&limit=40&bounded=1&viewbox=${vb}&q=${encodeURIComponent(t)}`, {}, 10000).catch(() => null)));
      if (lists.some(l => Array.isArray(l))) {
        elements = [];
        lists.forEach(l => (l || []).forEach(it => elements.push({ lat: +it.lat, lon: +it.lon, tags: { name: String(it.name || '').trim() || String(it.display_name || '').split(',')[0] } })));
        via = ' (por el buscador de lugares)';
      }
    } catch (e) { lastErr += ' / ' + String(e && e.message || e); }
  }
  if (seq !== searchSeq) return;
  const data = elements === null ? null : { elements };
  if (seq !== searchSeq) return;
  if (!data) return info('No se pudo consultar el mapa (sin señal o el servicio está ocupado). Probá de nuevo.<br><span class="text-[10px] text-slate-500">Detalle: ' + escapeHtml(lastErr || 'sin respuesta') + '</span>');
  const seen = {};
  const rows = (data.elements || []).map(e => {
    const lat = e.lat != null ? e.lat : (e.center && e.center.lat), lon = e.lon != null ? e.lon : (e.center && e.center.lon), tg = e.tags || {};
    if (lat == null || lon == null) return null;
    const name = tg.name || tg.brand || tg.operator || '';
    const addr = [tg['addr:street'], tg['addr:housenumber']].filter(Boolean).join(' ');
    return { lat, lon, name: name || cat.one, named: !!name, addr, d: ctr.distanceTo(L.latLng(lat, lon)) };
  }).filter(r => { if (!r) return false; const k = r.lat.toFixed(4) + r.lon.toFixed(4) + r.name; if (seen[k]) return false; seen[k] = 1; return true; });
  rows.sort((x, y) => (x.d - y.d));
  if (!rows.length) return info('No hay ' + escapeHtml(cat.label.toLowerCase()) + ' cargados en OpenStreetMap dentro de esta zona. Probá alejando un poco el mapa.');
  box.innerHTML = '';
  const hd = document.createElement('div'); hd.className = 'sh-head';
  hd.innerHTML = '<span></span>'; hd.firstChild.textContent = cat.label + ' · ' + rows.length + (rows.length >= 120 ? '+' : '') + ' en la zona' + via + ' · cercanos al centro del mapa';
  box.appendChild(hd);
  rows.slice(0, 40).forEach(r => {
    const div = document.createElement('div');
    div.className = 'sh-row';
    div.innerHTML = '<i data-lucide="map-pin" class="w-4 h-4 text-emerald-400 flex-shrink-0"></i><span class="sh-txt"><b></b><small></small></span>';
    div.querySelector('b').textContent = r.name;
    div.querySelector('small').textContent = (r.addr ? r.addr + ' · ' : '') + 'a ' + fmtLenShort(r.d) + ' del centro';
    div.onclick = () => {
      box.classList.add('hidden');
      showGotoMarker(r.lat, r.lon, r.name, { place: true, ask: true });
      map.flyTo([r.lat, r.lon], 17, { duration: 1.1 });
    };
    box.appendChild(div);
  });
  lucide.createIcons();
  box.classList.remove('hidden');
}

// ========== POIs ==========
const POI_DEFAULT_COLOR = '#f59e0b';

function poiAimLatLng() {
  const el = document.getElementById('poiCrosshair');
  if (!el || !map) return map.getCenter();
  const r = el.getBoundingClientRect();
  const mapR = map.getContainer().getBoundingClientRect();
  const x = (r.left + r.width / 2) - mapR.left;
  const y = (r.top + r.height / 2) - mapR.top;
  return map.containerPointToLatLng(L.point(x, y));
}

function updatePoiCenterCoords() {
  const el = document.getElementById('poiCenterCoords');
  if (!el || !map || !poiMode) return;
  const c = poiAimLatLng();
  el.textContent = fmtCoord(c.lat, c.lng);
}

// Compartir una ubicación (decimal + enlace de Google Maps; WhatsApp lo muestra como vista previa)
async function shareLatLng(lat, lng, anchor) {
  const la = (+lat).toFixed(6), lo = (+lng).toFixed(6);
  const text = `Ubicación: ${la}, ${lo}\nhttps://www.google.com/maps?q=${la},${lo}`;
  if (navigator.share) {
    try { await navigator.share({ text }); } catch (err) { /* el usuario canceló */ }
  } else copyToClipboard(text, anchor);
}

// Copiar / compartir las coordenadas de la mira (siempre en decimal, para que cualquier app las entienda)
(function () {
  const dec = () => { const c = poiAimLatLng(); return { lat: c.lat.toFixed(6), lng: c.lng.toFixed(6) }; };
  const cp = document.getElementById('poiCopyBtn'), sh = document.getElementById('poiShareBtn');
  if (cp) cp.onclick = (e) => { const d = dec(); copyToClipboard(`${d.lat}, ${d.lng}`, e.currentTarget); };
  if (sh) sh.onclick = (e) => { const c = poiAimLatLng(); shareLatLng(c.lat, c.lng, e.currentTarget); };
})();

function setPoiAim(on) {
  document.getElementById('poiCrosshair')?.classList.toggle('visible', on);
  document.getElementById('poiPlaceBar')?.classList.toggle('visible', on);
  ['newBtn', 'saveBtn'].forEach(id => {
    const b = document.getElementById(id);
    if (!b) return;
    b.disabled = poiMode;
    b.classList.toggle('opacity-35', poiMode);
  });
  const placeBtn = document.getElementById('poiPlaceHeaderBtn');
  if (placeBtn) {
    placeBtn.disabled = !poiMode;
    placeBtn.className = poiMode
      ? 'text-xs font-semibold bg-amber-500 text-slate-950 border border-amber-400 rounded-md inline-flex items-center justify-center gap-1 h-8 px-2 act-btn act-poi'
      : 'text-xs font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/40 rounded-md inline-flex items-center justify-center gap-1 h-8 px-2 act-btn act-poi';
    placeBtn.title = poiMode ? 'Ubicar el POI en la cruz' : 'Se activa en modo POI';
  }
  if (on) updatePoiCenterCoords();
  updateDrawingUI();
}

let poiEditSize = 'm';
function paintEditSize() { document.querySelectorAll('#poiEditSizeRow [data-edit-size]').forEach(b => b.setAttribute('aria-pressed', b.dataset.editSize === poiEditSize ? 'true' : 'false')); }
document.querySelectorAll('#poiEditSizeRow [data-edit-size]').forEach(b => b.addEventListener('click', () => { poiEditSize = b.dataset.editSize; paintEditSize(); }));
function openPoiModal(latlng, existing) {
  pendingPoi = latlng;
  editingPoiId = existing ? existing.id : null;
  const input = document.getElementById('poiNameInput');
  const note = document.getElementById('poiNoteInput');
  const title = document.getElementById('poiModalTitle');
  const hint = document.getElementById('poiModalHint');
  const coordsBox = document.getElementById('poiCoordsBox');
  const coordsText = document.getElementById('poiCoordsText');
  const delBtn = document.getElementById('deletePoiBtn');
  const confirmBtn = document.getElementById('confirmPoiBtn');
  const refChk = document.getElementById('poiRefChk'), refH = document.getElementById('poiRefH');
  if (refChk && refH) { const has = !!existing && typeof existing.ref === 'number'; refChk.checked = has; refH.value = has ? String(existing.ref) : '0'; document.getElementById('poiRefBox').classList.toggle('hidden', !has); }
  if (existing) {
    if (title) title.textContent = 'Editar POI';
    if (hint) { hint.textContent = 'Cambiá el nombre, el color o la nota.'; hint.classList.remove('hidden'); }
    if (input) input.value = existing.name || '';
    if (note) note.value = existing.note || '';
    poiColor = existing.color || poiColor;
    document.querySelectorAll('.poi-color').forEach(b => { const on = b.dataset.color === poiColor; b.style.borderColor = on ? '#fff' : 'rgba(255,255,255,.4)'; b.classList.toggle('active', on); });
    document.getElementById('poiColorLabel')?.classList.remove('hidden');
    document.getElementById('poiColorPicker')?.classList.remove('hidden');
    document.getElementById('poiColorPicker')?.classList.add('flex');
    setTimeout(() => { const sel = [...document.querySelectorAll('.poi-color')].find(b => b.dataset.color === poiColor), pl = document.getElementById('poiPalette'); if (sel && pl && sel.offsetLeft + sel.offsetWidth > pl.scrollLeft + pl.clientWidth) pl.scrollLeft = Math.max(0, sel.offsetLeft - 4); }, 60);
    poiEditSize = POI_SIZES[existing.size] ? existing.size : 'm'; paintEditSize();
    document.getElementById('poiSizeLabel')?.classList.remove('hidden');
    const sr = document.getElementById('poiEditSizeRow'); if (sr) { sr.classList.remove('hidden'); sr.classList.add('flex'); }
    if (delBtn) delBtn.classList.add('hidden');   // borrar se hace desde la consulta
    if (confirmBtn) confirmBtn.textContent = 'Guardar cambios';
  } else {
    if (title) title.textContent = 'Nuevo POI';
    if (hint) { hint.textContent = ''; hint.classList.add('hidden'); }   // POI nuevo: solo nombre y nota
    if (input) input.value = `POI ${pois.length + 1}`;
    if (note) note.value = '';
    document.getElementById('poiColorLabel')?.classList.add('hidden');
    document.getElementById('poiColorPicker')?.classList.add('hidden');
    document.getElementById('poiColorPicker')?.classList.remove('flex');
    document.getElementById('poiSizeLabel')?.classList.add('hidden');
    const sr2 = document.getElementById('poiEditSizeRow'); if (sr2) { sr2.classList.add('hidden'); sr2.classList.remove('flex'); }
    if (delBtn) delBtn.classList.add('hidden');
    if (confirmBtn) confirmBtn.textContent = 'Guardar POI';
  }
  const hf = hitoFlow && !existing; hitoFlow = false;
  document.getElementById('poiModal').classList.toggle('hito-flow', hf);
  if (hf) {
    if (title) title.textContent = 'Nuevo hito de altura';
    if (hint) { hint.textContent = 'Escribí la altura real de este punto, en metros sobre el nivel del mar.'; hint.classList.remove('hidden'); }
    if (input) input.value = 'Hito de altura';
    if (refChk) refChk.checked = true;
    document.getElementById('poiRefBox').classList.remove('hidden');
    if (confirmBtn) confirmBtn.textContent = 'Guardar hito';
  }
  if (title) {   // título: ícono de POI (ámbar) + texto crema + aclaración entre paréntesis
    const t = title.textContent.replace(/\s*\(Marca o Pin\)$/, '');
    const ic = hf ? '<svg viewBox="0 0 28 28" width="20" height="20" aria-hidden="true"><path d="M14 3L26 24H2z" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/></svg>'
      : '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>';
    title.innerHTML = '<span class="pm-ic">' + ic + '</span><span>' + escapeHtml(t) + '</span>' + (hf ? '' : '<span class="pm-sub">(Marca o Pin)</span>');
  }
  if (coordsBox) coordsBox.classList.add('hidden');   // sin coordenadas al crear/editar (se ven al consultar)
  if (coordsBox && coordsText && latlng) {
    coordsText.textContent = fmtCoord(latlng.lat, latlng.lng);
    coordsText.dataset.dec = `${latlng.lat.toFixed(6)}, ${latlng.lng.toFixed(6)}`;
  }
  document.getElementById('poiModal').classList.remove('hidden');
  setPoiAim(false);
  setTimeout(() => input && input.focus(), 50);
}

function confirmPoi() {
  if (!pendingPoi && !editingPoiId) return;
  const name = (document.getElementById('poiNameInput').value || '').trim() || `POI ${pois.length + 1}`;
  const note = (document.getElementById('poiNoteInput').value || '').trim();
  let refVal = null, hitoTarget = null;
  if (document.getElementById('poiRefChk').checked) {
    const h = parseFloat(String(document.getElementById('poiRefH').value).replace(',', '.').replace('−', '-'));
    if (!isFinite(h) || Math.abs(h) >= 9000) { toast({ type: 'info', title: 'Falta la altura real', message: 'Escribí la altura real de este hito en metros (0 si está al nivel del mar).', duration: 3200 }); return; }
    refVal = h;
  }
  if (editingPoiId) {
    const idx = pois.findIndex(p => p.id === editingPoiId);
    if (idx >= 0) {
      pois[idx] = { ...pois[idx], name, note, color: safeColor(poiColor, themeColor), size: POI_SIZES[poiEditSize] ? poiEditSize : (pois[idx].size || 'm') };
      if (refVal !== null) pois[idx].ref = refVal; else delete pois[idx].ref;
      hitoTarget = pois[idx];
    }
  } else if (pendingPoi) {
    const created = {
      id: Date.now().toString(),
      name,
      note,
      color: safeColor(poiColor || themeColor, '#00ff66'),
      lat: pendingPoi.lat,
      lng: pendingPoi.lng,
      size: settings.poiSize,      // el tamaño elegido vale solo para los POI nuevos
      visible: true
    };
    if (refVal !== null) created.ref = refVal;
    pois.push(created);
    hitoTarget = created;
    if (gotoMarker) { const g = gotoMarker.getLatLng(); if (Math.abs(g.lat - created.lat) < 1e-9 && Math.abs(g.lng - created.lng) < 1e-9) clearGotoMarker(); }   // el POI ya marca ese punto
    fetchElevations([L.latLng(created.lat, created.lng)]).then(v => {
      if (v[0] !== null) { created.elev = v[0]; created.elevAt = elevStamp(created); persistPois(); renderPoiList(); }
    });
    if (poiMode) {
      poiSession.push(created.id);
      poiSessionRedo = [];
      updateUndoRedoUI();
      const done = document.getElementById('poiDoneBtn');
      if (done) done.disabled = false;
    }
  }
  pendingPoi = null;
  editingPoiId = null;
  document.getElementById('poiModal').classList.add('hidden');
  persistPois();
  renderPois();
  if (poiMode) setPoiAim(true);
  if (hitoTarget && typeof hitoTarget.ref === 'number') applyHito(hitoTarget);
  else if (hitoTarget && hitoTarget.id === settings.elevRefId) { clearElevCalibration(); toast({ type: 'info', title: 'Calibración quitada', message: 'Ese POI ya no es un hito de altura.', duration: 3000 }); }
  else toast({ type: 'success', title: 'POI guardado', at: hitoTarget, duration: 2000 });
}
/** Altura del MODELO de terreno en el hito (sin corrección). Se guarda en el hito (refRaw) para poder recalcular sin conexión */
const rawTried = new Set();
async function hitoRaw(p) {
  const k = elevKey(p);
  if (typeof p.refRaw === 'number' && p.refRawK === k) return p.refRaw;
  const r = await fetchElevations([L.latLng(p.lat, p.lng)], { raw: true });
  const raw = r[0];
  if (typeof raw !== 'number') return null;
  if (!r.doubtful) { p.refRaw = raw; p.refRawK = k; persistPois(); }
  return raw;
}
/** Vuelve a mostrar con la referencia nueva lo que está abierto (Ajustes, Consulta, curvas de nivel) */
function refreshOpenElev() {
  try { window.MVrefreshElev && window.MVrefreshElev(); } catch (e) {}
  try {
    if (inspectPoi) loadInfoElevForPoi(inspectPoi);
    else if (inspectItem) { loadInfoElevForItem(inspectItem); if (inspectShowContours) { clearContours(); showContours(inspectItem); } }
  } catch (e) {}
}
/** Calibra todas las alturas con un hito: altura real conocida en esa coordenada. Devuelve true si se aplicó */
async function applyHito(p, opts) {
  const raw = await hitoRaw(p);
  if (typeof raw !== 'number') {
    settings.elevPending = p.id; saveSettings(); refreshOpenElev();
    toast({ type: 'warning', title: 'Referencia SIN aplicar', message: `No se pudo leer la altura del modelo en «${p.name}» (sin conexión). Las alturas siguen con la referencia anterior; se aplicará sola cuando vuelva la conexión.`, duration: 9000 });
    return false;
  }
  const off = Math.round((p.ref - raw) * 10) / 10;
  if (Math.abs(off) > 300) {
    if (settings.elevPending === p.id) { settings.elevPending = ''; saveSettings(); }
    toast({ type: 'warning', title: 'Referencia sin aplicar', message: `El modelo marca ${Math.round(raw)} m y el hito dice ${Math.round(p.ref)} m: ${Math.abs(Math.round(off))} m de diferencia. Revisá la altura escrita del hito (¿unidad o dígito?).`, duration: 9000 });
    return false;
  }
  const prevOff = +settings.elevOffset || 0, prevId = settings.elevRefId;
  settings.elevOffset = off; settings.elevRefId = p.id; settings.elevPending = ''; saveSettings();
  pois.forEach(q => { delete q.elev; delete q.elevAt; });
  persistPois(); renderPoiList();
  refreshOpenElev();
  const sg = (v) => (v > 0 ? '+' : '') + v;
  const was = prevId === p.id ? ` (antes ${sg(prevOff)} m)` : (prevId ? ' (cambió de referencia)' : '');
  toast({ type: 'success', title: 'Alturas calibradas', message: `Con el hito «${p.name}»: el modelo marca ${Math.round(raw)} m y el hito ${Math.round(p.ref * 10) / 10} m → corrección ${sg(off)} m${was}.`, duration: 8000 });
  return true;
}
function clearElevCalibration() {
  settings.elevOffset = 0; settings.elevRefId = ''; settings.elevPending = ''; saveSettings();
  pois.forEach(q => { delete q.elev; delete q.elevAt; });
  settings.elevPending = ''; saveSettings();
  persistPois(); renderPoiList();
  refreshOpenElev();
}

function undoPoi() {
  if (!poiSession.length) return;
  const id = poiSession.pop();
  const idx = pois.findIndex(p => p.id === id);
  if (idx >= 0) poiSessionRedo.push(pois.splice(idx, 1)[0]);
  persistPois();
  renderPois();
  updateUndoRedoUI();
  const done = document.getElementById('poiDoneBtn');
  if (done) done.disabled = poiSession.length === 0;
}
function redoPoi() {
  if (!poiSessionRedo.length) return;
  const p = poiSessionRedo.pop();
  pois.push(p);
  poiSession.push(p.id);
  persistPois();
  renderPois();
  updateUndoRedoUI();
  const done = document.getElementById('poiDoneBtn');
  if (done) done.disabled = poiSession.length === 0;
}
function clearPoiSession() {
  if (!poiSession.length) return;
  const ids = new Set(poiSession);
  if (navPoi && ids.has(navPoi.id)) stopNav();
  pois = pois.filter(p => !ids.has(p.id));
  poiSession = [];
  poiSessionRedo = [];
  persistPois();
  renderPois();
  updateUndoRedoUI();
  toast({ type: 'info', title: 'POI de la sesión eliminados', duration: 1600 });
}

function persistPois() {
  // La calibración de alturas solo existe mientras exista el POI hito que la originó (si falta, se quita)
  if ((+settings.elevOffset || 0) !== 0 || settings.elevRefId) {
    const h = settings.elevRefId && pois.find(q => q.id === settings.elevRefId && typeof q.ref === 'number');
    if (!h) { settings.elevOffset = 0; settings.elevRefId = ''; try { saveSettings(); } catch (e) {} pois.forEach(q => { delete q.elev; delete q.elevAt; }); refreshOpenElev(); }
  }
  try { localStorage.setItem('medidor_pois', JSON.stringify(pois)); } catch (e) { toast({ type: 'error', title: 'No se pudo guardar', message: 'El almacenamiento del navegador está lleno o bloqueado.' }); }
  syncPoiCounts();
  try { refreshBackupUI(); } catch (e) {}
}

function loadPois() {
  try {
    const raw = localStorage.getItem('medidor_pois');
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) throw new Error('formato');
        pois = parsed.map(sanitizePoi).filter(Boolean);
      } catch (err) {
        try { localStorage.setItem('medidor_pois_corrupto_' + Date.now(), raw); } catch (e2) {}
        pois = [];
      }
    }
  } catch (e) { pois = []; }
  persistPois();
  renderPois();
}

const poiK = (size) => POI_SIZES[size] || 1;
function hitoIcon(color, size) {
  const fill = safeColor(color, POI_DEFAULT_COLOR);
  const k = poiK(size), w = Math.round(28 * k);
  const light = labelLuminance(fill).lum >= 0.72;
  const edge = light ? '#374151' : '#fff';
  const svg = `<svg class="poi-pin" style="width:${w}px;height:${w}px" viewBox="0 0 28 28" xmlns="http://www.w3.org/2000/svg">
    <path d="M14 2.6 L26 24.6 L2 24.6 Z" fill="${fill}" stroke="${edge}" stroke-width="2" stroke-linejoin="round"/>
  </svg>`;
  return L.divIcon({ className: '', html: svg, iconSize: [w, w], iconAnchor: [Math.round(w / 2), Math.round(w * 0.61)] });   // el centro del punto marca la coordenada exacta
}
function poiIcon(color, size, ref) {
  if (ref) return hitoIcon(color, size);
  const fill = safeColor(color, POI_DEFAULT_COLOR);
  const k = poiK(size), w = Math.round(22 * k), h = Math.round(34 * k);
  // colores muy claros (blanco, amarillo…): contorno y centro gris oscuro, si no el pin se pierde
  const light = labelLuminance(fill).lum >= 0.72;
  const edge = light ? '#111827' : '#fff';
  const dotC = light ? '#000' : edge;   // colores claros: borde oscuro y punto negro (si no el pin parece un fantasma)
  const svg = `<svg class="poi-pin" style="width:${w}px;height:${h}px" viewBox="0 0 22 34" xmlns="http://www.w3.org/2000/svg">
    <path d="M11 33.2 C11 33.2 1.4 20.2 1.4 12.4 C1.4 6.4 5.6 1.6 11 1.6 C16.4 1.6 20.6 6.4 20.6 12.4 C20.6 20.2 11 33.2 11 33.2 Z" fill="${fill}" stroke="${edge}" stroke-width="${light ? 2 : 1.6}" stroke-linejoin="round"/>
    <circle cx="11" cy="12.2" r="${light ? 3.5 : 3.2}" fill="${dotC}"/>
  </svg>`;
  return L.divIcon({
    className: '',
    html: svg,
    iconSize: [w, h],
    iconAnchor: [Math.round(w / 2), h]
  });
}
const poiTipOffset = (size, ref) => ref ? [0, -Math.round(22 * poiK(size))] : [0, -Math.round(36 * poiK(size))];
/** Tamaño con el que se crean los POI nuevos (los ya colocados no cambian) */
function refreshPoiSizeUI() {
  document.querySelectorAll('#poiSizeRow [data-poi-size]').forEach(b => {
    const on = b.dataset.poiSize === settings.poiSize;
    b.className = 'h-8 rounded-md inline-flex items-center justify-center border ' + (on ? 'text-amber-400 border-amber-400' : 'bg-slate-800/70 text-slate-500 border-slate-600/50');
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

function renderPois() {
  poiLayers.forEach(l => map.removeLayer(l));
  poiLayers = [];
  pois.forEach(p => {
    if (p.visible === false) return;
    if (hiddenKinds.has(typeof p.ref === 'number' ? 'hito' : 'poi')) return;
    const marker = L.marker([p.lat, p.lng], { icon: poiIcon(p.color, p.size, typeof p.ref === 'number'), zIndexOffset: 1200 }).addTo(map);
    marker.bindTooltip(escapeHtml(p.name), { permanent: true, direction: 'top', className: 'poi-label', offset: poiTipOffset(p.size, typeof p.ref === 'number') });
    marker.on('click', (e) => {
      L.DomEvent.stopPropagation(e);
      if (poiMode) return;
      if (navPoi && navPoi.id !== p.id) return;   // navegando: solo se puede consultar el POI de destino
      if (appView !== 'ver') {          // la Consulta es solo de Modo vista; midiendo, el toque pasa al mapa
        if (drawingActive && !isLocked && e.originalEvent) map.fire('click', { latlng: map.mouseEventToLatLng(e.originalEvent), originalEvent: e.originalEvent });
        return;
      }
      showPoiInfo(p);
    });
    poiLayers.push(marker);
  });
  renderPoiList();
}

const normTxt = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
let poiFilter = '', savedFilter = '';
/** Filtra filas ya ordenadas por nombre (sin distinguir mayúsculas ni tildes) */
const applyFilter = (rows, q) => { const n = normTxt(q); return n ? rows.filter(r => normTxt(r.it.name).includes(n)) : rows; };
const isHito = (p) => typeof p.ref === 'number';
const listPois = () => pois.filter(p => poiListKind === 'hito' ? isHito(p) : !isHito(p));
function syncPoiCounts() {
  const nh = pois.filter(isHito).length, np = pois.length - nh;
  const b = document.getElementById('poiBadge'); if (b) b.textContent = np;
  const h = document.getElementById('fmHitoN'); if (h) h.textContent = nh;
  const bt = document.getElementById('poiBtn'); if (bt) bt.disabled = np === 0;
}
function renderPoiList() {
  const list = document.getElementById('poiList');
  if (!list) return;
  list.innerHTML = '';
  syncPoiCounts();
  const hitoK = poiListKind === 'hito', LP = listPois();
  if (!LP.length) {
    list.innerHTML = hitoK ? '<div class="text-center py-10 text-slate-500 text-xs px-4">Sin hitos de altura. Creá uno desde Ajustes → Altitud → «Crear hito de altura».</div>' : '<div class="text-center py-10 text-slate-500 text-xs">Sin puntos de interés</div>';
    return;
  }
  const rows = applyFilter(sortByProximity(LP, (p, ll) => ({ d: ll.distanceTo(L.latLng(p.lat, p.lng)), inside: false })), poiFilter);
  list.dataset.order = rows.map(r => r.it.id).join('|');
  if (!rows.length) { list.innerHTML = `<div class="text-center py-10 text-slate-500 text-xs">Sin resultados para «${escapeHtml(poiFilter)}»</div>`; return; }
  if (!userLL()) list.insertAdjacentHTML('beforeend', `<div class="text-[10px] text-slate-500 px-1 pb-1">${NO_GPS_HINT}</div>`);
  rows.forEach(({ it: p, dist }) => {
    const div = document.createElement('div');
    div.className = 'bg-slate-950 border border-slate-800 rounded-xl p-3';
    const navigating = navPoi && navPoi.id === p.id;
    const isVis = p.visible !== false;
    if (hitoK && !(typeof p.refRaw === 'number' && p.refRawK === elevKey(p)) && !rawTried.has(p.id)) { rawTried.add(p.id); hitoRaw(p).then(v => { if (typeof v === 'number') renderPoiList(); }).catch(() => {}); }
    const isRef = hitoK && settings.elevRefId === p.id;
    const midBtn = hitoK ? '' : `<button data-route="${p.id}" style="${IB_STYLE}" title="Ruta en auto (Apple Maps, Google Maps, Waze)" aria-label="Ruta en auto" class="${NAV_BTN_CLS} ri-btn"><span class="ri-svg">${ROUTE_ICON}</span></button><button data-nav="${p.id}" style="${IB_STYLE}" title="${navigating ? 'Dejar de navegar' : 'Navegar'}" aria-label="${navigating ? 'Dejar de navegar' : 'Navegar'}" class="${navigating ? NAV_ON_CLS : NAV_BTN_CLS}">${ICO.nav}</button>`;
    const refRow = hitoK ? `<button type="button" role="checkbox" aria-checked="${isRef ? 'true' : 'false'}" data-ref="${p.id}" class="ref-check"><span class="rc-box"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7"/></svg></span><span>${isRef ? 'Referencia de altura (tocá para quitar)' : 'Tildar para usar como referencia'}</span></button>` : '';
    div.innerHTML = `
      <div class="flex items-center gap-2">
        <span class="w-2.5 h-2.5 rounded-full flex-shrink-0" style="background:${safeColor(p.color, POI_DEFAULT_COLOR)}"></span>
        <div class="flex-1 min-w-0">
          <div class="font-bold text-xs truncate">${typeof p.ref === 'number' ? '▲ ' : ''}${escapeHtml(p.name)}${hitoK && settings.elevRefId === p.id ? ' <span class="text-emerald-400">· REFERENCIA</span>' : ''}</div>
          <div class="li-data text-[10px] text-slate-500">${escapeHtml(settings.coords === 'dec' ? (+p.lat).toFixed(5) + ', ' + (+p.lng).toFixed(5) : fmtCoord(p.lat, p.lng))}${typeof p.ref === 'number' ? ' · ' + fmtElev(p.ref) + ' s.n.m.' + ((typeof p.refRaw === 'number' && p.refRawK === elevKey(p)) ? ' · modelo ' + fmtElev(p.refRaw) + ' (corrección ' + (p.ref - p.refRaw >= 0 ? '+' : '−') + fmtElev(Math.abs(p.ref - p.refRaw)) + ')' : '') : ((typeof p.elev === 'number' && p.elevAt === elevStamp(p)) ? ' · ' + fmtElev(p.elev) + ' s.n.m.' : '')}${dist ? ' · <span data-dist="' + p.id + '" class="text-sky-400">' + distLabel(dist) + '</span>' : ''}</div>
        </div>
      </div>
      ${refRow}
      <div class="flex items-center gap-1.5 mt-2">
        <button data-vis="${p.id}" style="${IB_STYLE}" title="${isVis ? 'Visible: tocá para ocultar' : 'Oculto: tocá para mostrar'}" aria-label="${isVis ? 'Ocultar' : 'Mostrar'}" class="${isVis ? VIS_ON_CLS : VIS_OFF_CLS}">${isVis ? ICO.eye : ICO.eyeOff}</button>
        ${midBtn}
        <button data-go="${p.id}" style="${IB_STYLE}" title="Ir" aria-label="Ir" class="${GO_BTN_CLS}">${ICO.go}</button>
        <button data-edit="${p.id}" style="${IB_STYLE}" title="Editar" aria-label="Editar" class="${EDIT_CLS}">${ICO.edit}</button>
        <button data-del="${p.id}" style="${IB_STYLE}" class="${DEL_CLS}" title="Eliminar" aria-label="Eliminar"><i data-lucide="trash-2" class="w-5 h-5"></i></button>
      </div>`;
    list.appendChild(div);
    div.querySelector(`[data-vis="${p.id}"]`).onclick = () => {
      p.visible = !(p.visible !== false);
      persistPois();
      const sc = list.scrollTop;
      renderPois();                // redibuja el mapa y la lista
      list.scrollTop = sc;
    };
    div.querySelector(`[data-edit="${p.id}"]`).onclick = () => openPoiModal(L.latLng(p.lat, p.lng), p);
    if (hitoK) div.querySelector(`[data-ref="${p.id}"]`).onclick = async () => {
      const sc = list.scrollTop;
      if (settings.elevRefId === p.id) { clearElevCalibration(); toast({ type: 'info', title: 'Referencia quitada', message: 'Las alturas vuelven a las del modelo.', duration: 2500 }); }
      else await applyHito(p);
      renderPoiList(); list.scrollTop = sc;
    };
    else { div.querySelector(`[data-nav="${p.id}"]`).onclick = () => toggleNavPoi(p); div.querySelector(`[data-route="${p.id}"]`).onclick = () => openRouteApp(p.lat, p.lng, p.name); }
    div.querySelector(`[data-go="${p.id}"]`).onclick = () => goToPoi(p);
    div.querySelector(`[data-del="${p.id}"]`).onclick = () => confirmDeletePoi(p);
  });
  lucide.createIcons();
  syncNavButtons();
}

/** ¿Estás parado en este POI? (dentro del radio de llegada) */
function standingOnPoi(p) {
  const ll = userLL();
  return !!ll && ll.distanceTo(L.latLng(p.lat, p.lng)) < NAV_ARRIVE_M;
}
/** Cuadro de navegación bajo la brújula: rumbos (V, M, cardinal), recíprocos, distancia y velocidad */
function capGrid(v, m, third, rv, rm, onlyActive) {
  const nv = compassNorth === 'V' ? ' on' : '', nm = compassNorth === 'M' ? ' on' : '';
  if (onlyActive) {   // solo el rumbo del interruptor V/M
    const A = compassNorth === 'M' ? [m, rm] : [v, rv];
    return `<span class="cap-grid cap-one"><span class="cap-ar">↑</span><span class="cap-n on">${A[0]}</span><span class="cap-c">${third}</span>` +
      `<span class="cap-ar">↓</span><span class="cap-n on">${A[1]}</span><span class="cap-c"></span></span>`;
  }
  // dos flechas contrapuestas: ↑ rumbo, ↓ rumbo recíproco
  return `<span class="cap-grid"><span class="cap-ar">↑</span><span class="cap-n${nv}">${v}</span><span class="cap-n${nm}">${m}</span><span class="cap-c">${third}</span>` +
    `<span class="cap-ar">↓</span><span class="cap-n${nv}">${rv}</span><span class="cap-n${nm}">${rm}</span><span class="cap-c"></span></span>`;
}
/** Flecha de rumbo alrededor del punto azul del GPS: apunta hacia donde mirás. Siempre es azul (como el punto GPS);
 *  al navegar a un POI, cuando se alinea con la cuerda toma el color de la cuerda (el del POI) */
let navArrow = null, navBrg = null, arrowRot = null, poorToastT = 0;
function updateNavArrow() {
  if (!userLocMarker) { if (navArrow) { map.removeLayer(navArrow); navArrow = null; } return; }
  const p = pickHeading();
  if (!p) { if (navArrow) navArrow.getElement() && (navArrow.getElement().style.display = 'none'); return; }
  if (!navArrow) {
    const icon = L.divIcon({ className: 'nav-arrow-wrap', iconSize: [0, 0], html: '<div class="nav-arrow"><svg viewBox="0 0 64 64" width="76" height="76"><polygon points="32,5 41,22 32,18 23,22" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg></div>' });
    navArrow = L.marker(userLocMarker.getLatLng(), { icon, interactive: false, keyboard: false, pane: 'userPane', zIndexOffset: 850 }).addTo(map);
  } else navArrow.setLatLng(userLocMarker.getLatLng());
  const el = navArrow.getElement(); if (!el) return;
  el.style.display = '';
  const box = el.querySelector('.nav-arrow');
  // suavizado: camina por el camino más corto (350° → 10° no da la vuelta entera) y filtra el temblor del sensor
  if (arrowRot === null) arrowRot = p.h;
  arrowRot += shortDiff(wrap360(arrowRot), p.h) * (p.src === 'GPS' ? 0.6 : 0.3);
  box.style.transform = `translate(-50%,-50%) rotate(${arrowRot.toFixed(1)}deg)`;
  box.classList.toggle('poor', !!p.poor);   // brújula del teléfono sin calibrar: la flecha se ve apagada
  if (p.poor && Date.now() - poorToastT > 300000) {
    poorToastT = Date.now();
    toast({ type: 'warning', title: 'Brújula imprecisa', message: 'Calibrala moviendo el teléfono dibujando un 8 en el aire, lejos de metales e imanes.', duration: 6000 });
  }
  const aligned = !!navPoi && navBrg !== null && Math.abs(shortDiff(p.h, navBrg)) <= 10;
  box.style.setProperty('--nav-c', navPoi ? safeColor(navPoi.color, '#38bdf8') : '#4285F4');
  box.classList.toggle('aligned', aligned);
}
function updateNavLabel() {
  const box = document.getElementById('navBox');
  if (!box) return;
  if (!navPoi || !userLocMarker || !navLine) { removeNavLabel(); return; }
  const from = userLocMarker.getLatLng();
  const to = L.latLng(navPoi.lat, navPoi.lng);
  const brg = trueBearing(from, to);
  const mag = magneticBearing(brg, magneticDeclination(from.lat, from.lng));
  const html = capGrid(`${brg0(brg)}° V`, `${brg0(mag)}° M`, bearingCardinal(brg),
    `${brg0(wrap360(brg + 180))}° V`, `${brg0(wrap360(mag + 180))}° M`, true) +
    `<span class="nav-dist">${escapeHtml(fmtLenShort(from.distanceTo(to)))}<em>${escapeHtml(fmtSpeed(navSpeed()))}</em></span>` ;
  const body = box.querySelector('.nav-body');
  if (body.dataset.v !== html) { body.innerHTML = html; body.dataset.v = html; }
  box.style.borderColor = safeColor(navPoi.color, '#38bdf8');
  if (box.classList.contains('hidden')) box.classList.remove('hidden');
  navLabel = true; navBrg = brg; updateNavArrow();
}
function removeNavLabel() { navLabel = null; navBrg = null; updateNavArrow(); const b = document.getElementById('navBox'); if (b) b.classList.add('hidden'); }
(function () {
  const b = document.getElementById('navStopBtn');
  if (!b) return;
  const halt = (e) => { e.stopPropagation(); e.preventDefault(); stopNav(); renderPoiList(); toast({ type: 'info', title: 'Navegación cancelada', duration: 1400 }); };
  b.addEventListener('click', halt);
  b.addEventListener('pointerdown', (e) => e.stopPropagation());
})();
/** En el POI donde estás parado: "Navegar" queda desactivado (gris) e "Ir" dice "Ud está aquí" */
const SVG_ATTR = 'viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
const ICO = {
  eye: `<svg ${SVG_ATTR}><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>`,
  eyeOff: `<svg ${SVG_ATTR}><path d="M9.9 4.2A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-2.6 3.5M6.6 6.6C3.6 8.4 2 12 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M2 2l20 20"/></svg>`,
  nav: `<svg ${SVG_ATTR}><polygon points="3 11 22 2 13 21 11 13 3 11"/></svg>`,
  edit: `<svg ${SVG_ATTR}><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/></svg>`,
  go: `<svg ${SVG_ATTR}><circle cx="12" cy="12" r="10"/><path d="M22 12h-4M6 12H2M12 6V2M12 22v-4"/></svg>`
};
/** Ícono y color de cada tipo de elemento: los mismos que la columna de herramientas (se usan a la izquierda del título de las Consultas) */
const KIND_ICON = {
  poi: { c: '#fbbf24', h: '<i data-lucide="map-pin" class="w-5 h-5"></i>' },
  hito: { c: '#ffffff', h: `<svg ${SVG_ATTR}><path d="M12 4 L21 20 H3 Z"/></svg>` },
  polygon: { c: '#fbbf24', h: `<svg ${SVG_ATTR}><path d="M6 6.5L19 5l3 12.5L3 19z"/><circle cx="6" cy="6.5" r="1.6" fill="currentColor"/><circle cx="19" cy="5" r="1.6" fill="currentColor"/><circle cx="22" cy="17.5" r="1.6" fill="currentColor"/><circle cx="3" cy="19" r="1.6" fill="currentColor"/>` },
  line: { c: '#fbbf24', h: `<svg ${SVG_ATTR}><circle cx="5" cy="19" r="2"/><circle cx="19" cy="4" r="2"/><path d="M5.8 17.2L10 8l7.2-3.2"/><circle cx="10" cy="8" r="1.6" fill="currentColor"/></svg>` },
  track: { c: '#fbbf24', h: '<i data-lucide="route" class="w-5 h-5"></i>' },
  free: { c: '#fbbf24', h: `<svg ${SVG_ATTR}><circle cx="5.5" cy="18.5" r="2.8"/><path d="M8.3 18.5H15a3.4 3.4 0 0 0 0-6.8H11"/><path d="M8.5 11.7H6a2.5 2.5 0 0 1-2.5-2.5V8a2.5 2.5 0 0 1 2.5-2.5H15" stroke-dasharray="0 3.6"/><path d="M16.8 2.8L21.5 5.5L16.8 8.2z"/></svg>` },
  ring: { c: '#fbbf24', h: `<svg ${SVG_ATTR}><circle cx="12" cy="12" r="10"/><path d="M12 12h9" stroke-dasharray="0.01 3"/></svg>` }
};
window.MVkind = KIND_ICON;
const IB = 'flex-1 inline-flex items-center justify-center rounded-lg border ';
const IB_STYLE = 'height:40px';
const GO_BTN_CLS = IB + 'bg-slate-800 text-white border-slate-600';   // Ir: blanco
const NAV_BTN_CLS = IB + 'bg-slate-800 text-sky-400 border-slate-600';
const NAV_ON_CLS = IB + 'bg-slate-800 text-rose-400 border-slate-600';
const HERE_BTN_CLS = IB + 'bg-slate-800 text-slate-500 border-slate-700 opacity-60';
const VIS_ON_CLS = IB + 'vis-on bg-slate-800 text-white border-slate-600';
const VIS_OFF_CLS = IB + 'bg-slate-800 text-slate-500 border-slate-600';
const EDIT_CLS = IB + 'bg-slate-800 text-amber-300 border-slate-600';   // Editar: amarillo
const DEL_CLS = IB + 'bg-slate-800 text-red-400 border-slate-600';   // Borrar: rojo
window.MVui = { ICO, IB, IB_STYLE, EDIT_CLS, DEL_CLS, GO_BTN_CLS, VIS_ON_CLS, VIS_OFF_CLS };
function syncNavButtons() {
  document.querySelectorAll('#poiList [data-nav]').forEach(btn => {
    const p = pois.find(x => x.id === btn.dataset.nav);
    if (!p) return;
    const here = standingOnPoi(p);
    const navigating = !!(navPoi && navPoi.id === p.id);
    const navOff = here && !navigating;
    if ((btn.dataset.off === '1') !== navOff) {      // solo se toca el botón cuando cambia su estado
      btn.dataset.off = navOff ? '1' : '0';
      btn.disabled = navOff;
      btn.innerHTML = ICO.nav;
      btn.title = btn.ariaLabel = navigating ? 'Dejar de navegar' : 'Navegar';
      btn.className = navOff ? IB + 'bg-slate-800 text-slate-500 border-slate-700 opacity-60' : (navigating ? NAV_ON_CLS : NAV_BTN_CLS);
    }
    const go = btn.parentElement.querySelector('[data-go]');
    if (go && (go.dataset.off === '1') !== here) {
      go.dataset.off = here ? '1' : '0';
      go.disabled = here;
      go.innerHTML = ICO.go;
      go.title = go.ariaLabel = here ? 'Ud está aquí' : 'Ir';
      go.className = here ? HERE_BTN_CLS : GO_BTN_CLS;
    }
  });
}

function stopNav() {
  navPoi = null;
  setTimeout(updateLiveBadge, 0);
  if (navLine) { map.removeLayer(navLine); navLine = null; }
  removeNavLabel();
}

function startNavToPoi(p) {
  if (!p) return;
  if (standingOnPoi(p)) { toast({ type: 'info', title: 'Ya estás aquí', message: `Estás en «${p.name}».`, duration: 2200 }); return; }
  navPoi = p;
  document.getElementById('poiDrawer').classList.add('hidden');
  if (!userLocMarker) {
    toast({ type: 'info', title: 'Buscando ubicación', message: 'Esperá la señal GPS para trazar la cuerda.', duration: 2000 });
    startUserLocationWatch(true);
  } else {
    updateNavLine();
    navUserTouchT = 0; keepUserInView(true);
  }
  toast({ type: 'success', title: 'Navegando', message: `Hacia «${p.name}». Para cancelar tocá el botón rojo de la etiqueta.`, duration: 2600 });
}

function updateNavLine() {
  if (!navPoi || !userLocMarker) return;
  const from = userLocMarker.getLatLng();
  const to = L.latLng(navPoi.lat, navPoi.lng);
  const dist = from.distanceTo(to);
  const color = safeColor(navPoi.color, '#38bdf8');
  if (!navLine) {
    navLine = L.polyline([from, to], { color, weight: 3, dashArray: '8,6', interactive: false, pane: 'navPane' }).addTo(map);
  } else {
    navLine.setLatLngs([from, to]);
    navLine.setStyle({ color });
  }
  updateLiveBadge();   // rumbo y distancia en vivo en los números flotantes
  updateNavLabel();
  if (dist < NAV_ARRIVE_M) {
    toast({ type: 'success', title: 'Llegaste', message: `Estás en «${navPoi.name}».`, duration: 2500 });
    stopNav();
  }
}

async function confirmDeletePoi(p) {
  const ok = await confirmToast({
    title: '¿Eliminar POI?',
    message: `"${p.name}" se va a borrar. Esta acción no se puede deshacer.`,
    confirmLabel: 'Eliminar',
    danger: true
  });
  if (ok) deletePoi(p.id);
}
function toggleNavPoi(p) {
  if (navPoi && navPoi.id === p.id) { stopNav(); renderPoiList(); toast({ type: 'info', title: 'Navegación cancelada', duration: 1400 }); }
  else startNavToPoi(p);
}
function goToPoi(p) {
  map.flyTo([p.lat, p.lng], Math.max(map.getZoom(), 17), { duration: 0.8 });
  document.getElementById('poiDrawer').classList.add('hidden');
}
function deletePoi(id) {
  if (inspectPoi && inspectPoi.id === id) hideMeasurementInfo();
  if (navPoi && navPoi.id === id) stopNav();
  const wasRef = id === settings.elevRefId, gonePoi = pois.find(p => p.id === id);
  pois = pois.filter(p => p.id !== id);
  if (wasRef) clearElevCalibration();
  persistPois();
  renderPois();
  toast({ type: 'info', title: wasRef ? 'Hito eliminado: calibración quitada' : 'POI eliminado', at: gonePoi, duration: wasRef ? 3500 : 1600 });
}

function openPoiDrawer(kind) {
  poiListKind = kind === 'hito' ? 'hito' : 'poi';
  const h = poiListKind === 'hito', $q = (id) => document.getElementById(id);
  if ($q('poiDrawerTitle')) $q('poiDrawerTitle').textContent = h ? 'Altitud (hitos)' : 'Puntos de interés';
  if ($q('poiDrawerSub')) $q('poiDrawerSub').textContent = h ? 'Puntos de altura conocida' : 'Ordenados por cercanía a tu ubicación (GPS)';
  if ($q('poiDrawerHint')) $q('poiDrawerHint').textContent = h ? 'Elegí con ✓ el hito que usás como referencia: todas las alturas se ajustan a él. Podés tener varios, a distintas alturas, y cambiar de referencia cuando quieras.' : 'Tocá POI y después el mapa para agregar. Tocá un pin o Editar para cambiar nombre, ver coordenadas o eliminar. Los POI complementan las mediciones.';
  if ($q('poiSearch')) $q('poiSearch').placeholder = h ? 'Buscar hito por nombre' : 'Buscar POI por nombre';
  const ic = $q('poiDrawerIcon'); if (ic) { ic.innerHTML = `<i data-lucide="${h ? 'triangle' : 'map-pin'}" class="w-5 h-5 text-amber-400"></i>`; lucide.createIcons(); }
  renderPoiList();
  document.getElementById('poiDrawer').classList.remove('hidden');
}

// ========== SAVE / LOAD ==========
function openSaveModal() {
  window.MedidorSaveHook = null; hideSaveColorRow();   // rutas.js usa el mismo cuadro con su propio guardado
  if (!drawingActive && !trackMode) return;
  if (isLocked) return toast({ type: 'warning', title: 'Medición bloqueada', message: 'Entrá en Editar para modificarla.' });
  if (points.length < 2) return toast({ type: 'warning', title: 'Muy pocos puntos', message: 'Agregá al menos 2 puntos antes de guardar.' });
  if (trackMode && gpsWatchId !== null) return toast({ type: 'info', title: 'Grabación en curso', message: 'Detené la grabación antes de guardar.' });
  // Al editar: guardar cambios directo, sin modal
  const isTrack = trackMode;
  const existing = editingId ? saved.find(s => s.id === editingId) : null;
  // Al editar, el nombre actual queda cargado y se puede cambiar
  const noteEl = document.getElementById('saveNoteInput'); if (noteEl) noteEl.value = existing ? (existing.note || '') : '';
  document.getElementById('saveNameInput').value = existing ? existing.name : (isTrack ? `Recorrido ${saved.length + 1}` : `Medición ${saved.length + 1}`);
  const title = document.querySelector('#saveModal h3');
  if (title) title.textContent = existing ? 'Guardar cambios' : (isTrack ? 'Guardar recorrido' : 'Guardar Medición');
  const confirmBtn = document.getElementById('confirmSaveBtn');
  if (confirmBtn) confirmBtn.textContent = existing ? 'Guardar cambios' : 'Guardar';
  // Recorrido grabado nuevo: se pregunta si se simplifica el trazo (quitar puntos de los tramos rectos)
  const sr = document.getElementById('saveSimplifyRow');
  if (sr) {
    const pts0 = points.map(p => ({ lat: p.lat, lng: p.lng })), canSimp = isTrack && !existing && pts0.length > 2;
    sr.style.display = canSimp ? 'flex' : 'none';
    if (canSimp) {
      const n2 = simplifyTrack(pts0, simplifyEps()).length;
      document.getElementById('saveSimplifyInfo').textContent = n2 < pts0.length ? `Quita los puntos de los tramos rectos: ${pts0.length} → ${n2} puntos.` : 'No hay tramos rectos que simplificar.';
      document.getElementById('saveSimplify').checked = n2 < pts0.length;
    }
  }
  document.getElementById('saveModal').classList.remove('hidden');
}
function simplifyEps() { return Math.max(2, Math.min(5, (settings.gpsMaxAcc || 20) / 6)); }   // tolerancia chica: un tramo se reemplaza por una recta solo si se aparta menos de ~2–5 m

function hideSaveColorRow() { ['saveColorRow', 'saveStyleRow'].forEach(id => { const r = document.getElementById(id); if (r) r.style.display = 'none'; }); }

function confirmSave() {
  if (window.MedidorSaveHook) {      // guardado de una ruta a mano alzada (rutas.js)
    const hook = window.MedidorSaveHook; window.MedidorSaveHook = null; hideSaveColorRow();
    document.getElementById('saveModal').classList.add('hidden');
    const ne = document.getElementById('saveNoteInput');
    return hook(document.getElementById('saveNameInput').value.trim(), ne ? ne.value.trim() : '');
  }
  if (points.length < 2) return toast({ type: 'warning', title: 'Muy pocos puntos', message: 'Agregá al menos 2 puntos.' });
  const prev = editingId ? saved.find(s => s.id === editingId) : null;
  const name = document.getElementById('saveNameInput').value.trim() || (prev ? prev.name : `Medición ${saved.length + 1}`);
  document.getElementById('saveModal').classList.add('hidden');
  const noteEl = document.getElementById('saveNoteInput');
  commitSave(name, noteEl ? noteEl.value.trim() : '');
}

/** Simplifica un trazo grabado: quita los puntos intermedios de los tramos rectos (o casi: dentro de eps metros, por la oscilación del GPS). Siempre quedan el primero y el último. */
function simplifyTrack(pts, eps) {
  const n = pts.length; if (n < 3) return pts.slice();
  const lat0 = pts[0].lat * Math.PI / 180, kx = 111320 * Math.cos(lat0), ky = 110540;
  const X = pts.map(p => (p.lng - pts[0].lng) * kx), Y = pts.map(p => (p.lat - pts[0].lat) * ky);
  const keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [s, e] = stack.pop(); if (e - s < 2) continue;
    const dx = X[e] - X[s], dy = Y[e] - Y[s], len2 = dx * dx + dy * dy;
    let md = -1, mi = -1;
    for (let i = s + 1; i < e; i++) {
      let d;
      if (len2 < 1e-9) d = Math.hypot(X[i] - X[s], Y[i] - Y[s]);
      else { const t = Math.max(0, Math.min(1, ((X[i] - X[s]) * dx + (Y[i] - Y[s]) * dy) / len2)); d = Math.hypot(X[i] - (X[s] + t * dx), Y[i] - (Y[s] + t * dy)); }
      if (d > md) { md = d; mi = i; }
    }
    if (md > eps) { keep[mi] = 1; stack.push([s, mi], [mi, e]); }
  }
  return pts.filter((p, i) => keep[i]);
}

function commitSave(name, note) {
  if (points.length < 2) return toast({ type: 'warning', title: 'Muy pocos puntos', message: 'Agregá al menos 2 puntos.' });
  let pts = points.map(p => ({ lat: p.lat, lng: p.lng }));
  const rawN = pts.length;
  const simpOn = document.getElementById('saveSimplifyRow') && document.getElementById('saveSimplifyRow').style.display !== 'none' && document.getElementById('saveSimplify').checked;
  if (trackMode && !editingId && rawN > 2 && simpOn) pts = simplifyTrack(pts, simplifyEps());   // recorrido grabado: se descartan los puntos de los lados rectos
  const dropped = rawN - pts.length;
  let item;
  const wasEdit = !!editingId;
  const savedMode = mode;
  if (editingId) {
    const idx = saved.findIndex(s => s.id === editingId);
    if (idx >= 0) {
      saved[idx] = { ...saved[idx], name, note: note || '', mode: savedMode, color: safeColor(themeColor), date: new Date().toLocaleDateString('es-AR'), points: pts, visible: true };
      item = saved[idx];
    }
  }
  if (!item) {
    item = { id: Date.now().toString(), name, note: note || '', mode: savedMode, ...(savedMode === 'line' && trackMode ? { track: true } : {}), color: safeColor(themeColor), date: new Date().toLocaleDateString('es-AR'), points: pts, visible: true };
    saved.push(item);
  }
  persist();
  renderSaved();
  removeLockedLayer(item.id);
  addLockedLayer(item);
  const wasTrack = trackMode;
  clearActiveMeasurement();
  if (wasTrack) enterTrackMode();
  const badge = document.getElementById('savedBadge');
  badge.classList.add('scale-125');
  setTimeout(() => badge.classList.remove('scale-125'), 300);
  toast({
    type: 'success',
    title: wasEdit ? 'Cambios guardados' : 'Guardado',
    ...(dropped > 0 ? { type: 'info', message: `Trazo simplificado: ${rawN} → ${pts.length} puntos.` } : {})
  });
}

function persist() {
  try {
    localStorage.setItem('medidor_v2', JSON.stringify(saved));
    document.getElementById('savedBadge').textContent = saved.length;
    updateKindCounts();
    const btn = document.getElementById('savedBtn');
    if (btn) btn.disabled = saved.length === 0;
    try { refreshBackupUI(); } catch (e2) {}
  } catch (e) {
    toast({ type: 'error', title: 'No se pudo guardar', message: 'El almacenamiento del navegador está lleno o bloqueado.' });
  }
}

function loadSaved() {
  try {
    const raw = localStorage.getItem('medidor_v2');
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) throw new Error('formato');
        saved = parsed.map(sanitizeSaved).filter(Boolean);
      } catch (err) {
        // No pisar datos ilegibles: se resguardan antes de seguir
        try { localStorage.setItem('medidor_v2_corrupto_' + Date.now(), raw); } catch (e2) {}
        saved = [];
        setTimeout(() => toast({ type: 'error', title: 'Datos dañados', message: 'No se pudieron leer las mediciones guardadas. Se conservó una copia de respaldo en el navegador.', duration: 8000 }), 600);
      }
    }
  } catch (e) {}
  document.getElementById('savedBadge').textContent = saved.length;
  updateKindCounts();
  const btn = document.getElementById('savedBtn');
  if (btn) btn.disabled = saved.length === 0;
  setTimeout(() => refreshLockedLayers(), 300);
}

// Listas separadas por tipo: superficies, distancias y recorridos no se mezclan
const SAVED_KINDS = {
  polygon: { icon: 'pentagon', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="w-5 h-5"><path d="M6 6.5L19 5l3 12.5L3 19z"/><circle cx="6" cy="6.5" r="1.6" fill="currentColor"/><circle cx="19" cy="5" r="1.6" fill="currentColor"/><circle cx="22" cy="17.5" r="1.6" fill="currentColor"/><circle cx="3" cy="19" r="1.6" fill="currentColor"/></svg>', color: '#4ade80', title: 'Superficies', empty: 'Sin superficies guardadas', ph: 'Buscar superficie por nombre' },
  line: { icon: 'ruler', svg: '<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="19" r="2"/><circle cx="19" cy="4" r="2"/><path d="M5.8 17.2L10 8l7.2-3.2"/><circle cx="10" cy="8" r="1.6" fill="currentColor"/></svg>', color: '#38bdf8', title: 'Distancias', empty: 'Sin distancias guardadas', ph: 'Buscar distancia por nombre' },
  track: { icon: 'route', color: '#fb7185', title: 'Grabar recorridos', empty: 'Sin recorridos guardados', ph: 'Buscar recorrido por nombre' }
};
let savedKind = 'polygon';
const savedKindOf = (s) => s.mode === 'polygon' ? 'polygon' : (s.track ? 'track' : 'line');
const savedOfKind = () => saved.filter(s => savedKindOf(s) === savedKind);
function updateKindCounts() {
  Object.keys(SAVED_KINDS).forEach(k => {
    const n = document.getElementById('fm' + k[0].toUpperCase() + k.slice(1) + 'N');
    if (n) n.textContent = String(saved.filter(s => savedKindOf(s) === k).length);
  });
}
function openSaved(kind) {
  if (SAVED_KINDS[kind]) savedKind = kind;
  const K = SAVED_KINDS[savedKind];
  const h = document.getElementById('savedTitle'); if (h) h.textContent = K.title;
  const ic = document.getElementById('savedIcon');
  if (ic) { ic.style.color = K.color; ic.innerHTML = K.svg || `<i data-lucide="${K.icon}" class="w-5 h-5"></i>`; if (window.lucide) lucide.createIcons(); }
  const si = document.getElementById('savedSearch'); if (si) { si.placeholder = K.ph; si.value = ''; savedFilter = ''; }
  renderSaved();
  updateBackupInfo();
  document.getElementById('savedDrawer').classList.remove('hidden');
}

// ========== ORDEN POR CERCANÍA AL GPS ==========
// Distancia en metros de un punto a una poligonal (plano local; sobra precisión para distancias de campo)
function distToPathM(ll, pts, closed) {
  if (!pts.length) return Infinity;
  const k = Math.PI / 180, R = 6371008.8, c = Math.cos(ll.lat * k);
  const P = pts.map(p => [(p.lng - ll.lng) * k * R * c, (p.lat - ll.lat) * k * R]);   // el punto de consulta queda en (0,0)
  if (P.length === 1) return Math.hypot(P[0][0], P[0][1]);
  let best = Infinity;
  const n = closed ? P.length : P.length - 1;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = P[i], [x2, y2] = P[(i + 1) % P.length];
    const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
    const t = L2 ? Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / L2)) : 0;
    best = Math.min(best, Math.hypot(x1 + t * dx, y1 + t * dy));
  }
  return best;
}
function pointInRing(ll, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.lat > ll.lat) !== (b.lat > ll.lat) && ll.lng < (b.lng - a.lng) * (ll.lat - a.lat) / (b.lat - a.lat) + a.lng) inside = !inside;
  }
  return inside;
}
/** { d: metros, inside: bool } de una medición guardada respecto de ll */
function savedDistance(item, ll) {
  const poly = item.mode === 'polygon' && item.points.length >= 3;
  if (poly && pointInRing(ll, item.points)) return { d: 0, inside: true };
  return { d: distToPathM(ll, item.points, poly), inside: false };
}
/** ¿La medición está visible y entera en la pantalla actual? (entonces "Ir" no hace falta) */
function savedInView(item) {
  if (!item || item.visible === false || !item.points || !item.points.length || !map) return false;
  try { return map.getBounds().contains(L.latLngBounds(item.points.map(p => [p.lat, p.lng]))); } catch (e) { return false; }
}
function userLL() { return userLocMarker ? userLocMarker.getLatLng() : null; }
/** Copia ordenada por cercanía (si no hay GPS, el orden original) con la distancia calculada */
function sortByProximity(arr, distFn) {
  const ll = userLL();
  const rows = arr.map((it, i) => ({ it, i, dist: ll ? distFn(it, ll) : null }));
  if (ll) rows.sort((a, b) => (a.dist.d - b.dist.d) || (a.i - b.i));
  return rows;
}
const distLabel = (dist) => !dist ? '' : (dist.inside ? 'estás adentro' : 'a ' + fmtLenShort(dist.d));
const NO_GPS_HINT = 'Sin ubicación GPS: se muestran en orden de creación. Con ubicación se ordenan por cercanía.';
/** Puente para rutas.js / anillos.js: misma ubicación, misma distancia y mismos textos que el resto de las listas */
window.MVprox = {
  ll: () => { const l = userLL(); return l ? { lat: l.lat, lng: l.lng } : null; },
  path: (ll, pts) => distToPathM(ll, pts, false),
  label: (d) => distLabel(d),
  hint: NO_GPS_HINT
};

/** Refresca el orden y las distancias de las listas abiertas al llegar una nueva posición (como mucho cada 4 s) */
let listRefreshAt = 0;
function refreshListsByDistance(force) {
  const now = Date.now();
  if (!force && now - listRefreshAt < 4000) return;
  listRefreshAt = now;
  const open = (id) => { const el = document.getElementById(id); return el && !el.classList.contains('hidden'); };
  if (open('savedDrawer')) refreshOneList('savedList', applyFilter(sortByProximity(savedOfKind(), savedDistance), savedFilter), renderSaved);
  try { if (open('freeList') && window.MedidorRutas && MedidorRutas.refreshProx) MedidorRutas.refreshProx(); } catch (e) {}
  try { if (open('ringList') && window.MedidorAnillos && MedidorAnillos.refreshProx) MedidorAnillos.refreshProx(); } catch (e) {}
  try { if (open('planoList') && window.MedidorPlanos && MedidorPlanos.refreshProx) MedidorPlanos.refreshProx(); } catch (e) {}
  if (open('poiDrawer')) { refreshOneList('poiList', applyFilter(sortByProximity(listPois(), (p, ll) => ({ d: ll.distanceTo(L.latLng(p.lat, p.lng)), inside: false })), poiFilter), renderPoiList); syncNavButtons(); }
}
function refreshOneList(listId, rows, rerender) {
  const list = document.getElementById(listId);
  if (!list) return;
  const ids = rows.map(r => r.it.id).join('|');
  if (list.dataset.order !== ids) {
    const sc = list.scrollTop, sp = list.parentElement ? list.parentElement.scrollTop : 0;
    rerender();
    list.scrollTop = sc; if (list.parentElement) list.parentElement.scrollTop = sp;
    return;
  }
  rows.forEach(r => { const sp = list.querySelector(`[data-dist="${r.it.id}"]`); if (sp) sp.textContent = distLabel(r.dist); });
}

// ========== MENÚ ⋯ DE LA CONSULTA ==========
function closeInfoMenu() {
  const m = document.getElementById('infoMenu');
  if (m) m.remove();
  document.removeEventListener('pointerdown', onInfoMenuOutside, true);
}
function onInfoMenuOutside(e) {
  const m = document.getElementById('infoMenu');
  const b = document.getElementById('infoMenuBtn');
  if (m && !m.contains(e.target) && !(b && b.contains(e.target))) closeInfoMenu();
}
/** Acciones de la Consulta (las usa el menú ⋯ de las mediciones y los botones a la vista de los POI) */
function infoActionRows(item, poi) {
  const rows = [];
  rows.push({ key: 'edit', icon: 'pencil', label: 'Editar', cls: 'text-amber-300', run: () => { if (poi) { hideMeasurementInfo(); openPoiModal(L.latLng(poi.lat, poi.lng), poi); } else startEditSaved(item); } });
  if (poi) {
    const navigating = navPoi && navPoi.id === poi.id;
    const here = !navigating && standingOnPoi(poi);
    rows.push(here
      ? { key: 'nav', icon: 'navigation', label: 'Navegar', cls: 'text-slate-500', off: true, run: () => {} }
      : { key: 'nav', icon: 'navigation', label: navigating ? 'Dejar de navegar' : 'Navegar', short: navigating ? 'Detener' : 'Navegar', cls: navigating ? 'text-rose-300' : 'text-sky-300', run: () => { hideMeasurementInfo(); toggleNavPoi(poi); } });
  }
  const onSurface = !poi && item && (item.mode === 'polygon' || item.mode === 'line');   // ya estás "en el elemento": sin Navegar ni Ir
  if (!poi && item && !onSurface) {
    const tgt = navTargetForItem(item);
    if (tgt) {
      const navigating = navPoi && navPoi.id === tgt.id;
      const here = !navigating && standingOnPoi(tgt);
      rows.push(here
        ? { key: 'nav', icon: 'navigation', label: 'Navegar', cls: 'text-slate-500', off: true, run: () => {} }
        : { key: 'nav', icon: 'navigation', label: navigating ? 'Dejar de navegar' : 'Navegar', short: navigating ? 'Detener' : 'Navegar', cls: navigating ? 'text-rose-300' : 'text-sky-300', run: () => { hideMeasurementInfo(); toggleNavPoi(tgt); } });
    }
  }
  const hereGo = poi ? standingOnPoi(poi) : savedInView(item);
  if (!poi && !onSurface) rows.push(hereGo
    ? { key: 'go', icon: 'crosshair', label: 'Ud está aquí', short: 'Ir', cls: 'text-slate-500', off: true, run: () => {} }
    : { key: 'go', icon: 'crosshair', label: 'Ir', cls: 'text-white', run: () => { if (poi) goToPoi(poi); else focusSaved(item); } });
  if (poi) rows.push({ key: 'gmaps', icon: 'corner-up-right', svg: ROUTE_ICON, label: 'Ruta en auto (Apple Maps, Google Maps, Waze)', short: 'Ruta', cls: 'text-sky-300', run: () => openRouteApp(poi.lat, poi.lng, poi.name) });   // solo POI: cómo llegar en auto
  rows.push({ key: 'del', icon: 'trash-2', label: 'Eliminar', short: 'Borrar', cls: 'text-red-400', run: () => { if (poi) confirmDeletePoi(poi); else deleteSavedItem(item); } });
  if (!poi && item && item.mode === 'line') rows.push({ key: 'profile', icon: 'mountain', label: 'Ver perfil terreno', short: 'Ver perfil terreno', cls: 'text-amber-300', run: () => openProfile(item) });   // a la derecha
  return rows;
}
/** Ruta en auto hasta el punto con una app de mapas del teléfono (el origen es tu ubicación). Una página web no puede saber qué apps hay instaladas:
 *  se ofrece elegir entre las tres más comunes (cada enlace abre la app si está instalada) y se recuerda la última usada. */
const ROUTE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.6L21.4 12 12 21.4 2.6 12z"/><path d="M9.6 15.4v-2.6a1.6 1.6 0 0 1 1.6-1.6h3.6"/><path d="M13.2 9.4l1.9 1.8-1.9 1.8"/></svg>';   // «cómo llegar»: rombo con flecha que dobla a la derecha
const ROUTE_APPS = {
  apple: { label: 'Apple Maps', url: (la, lo) => `https://maps.apple.com/?daddr=${la},${lo}&dirflg=d` },
  google: { label: 'Google Maps', url: (la, lo) => `https://www.google.com/maps/dir/?api=1&destination=${la},${lo}&travelmode=driving` },
  waze: { label: 'Waze', url: (la, lo) => `https://waze.com/ul?ll=${la},${lo}&navigate=yes` },
  // CoMaps (fork de Organic Maps): esquema cm:// con origen = tu ubicación; si aún no hay GPS, solo muestra el punto
  comaps: { label: 'CoMaps', url: (la, lo) => { const u = userLL(); return u ? `cm://route?sll=${u.lat.toFixed(6)},${u.lng.toFixed(6)}&dll=${la},${lo}&type=vehicle` : `cm://map?ll=${la},${lo}`; } }
};
function openRouteApp(lat, lng, name) {
  const la = (+lat).toFixed(6), lo = (+lng).toFixed(6);
  let last = ''; try { last = localStorage.getItem('medidor_ruta_app') || ''; } catch (e) {}
  const keys = Object.keys(ROUTE_APPS).sort((x, y) => (y === last) - (x === last));   // la última usada primero
  const go = (k) => {
    try { localStorage.setItem('medidor_ruta_app', k); } catch (e) {}
    if (k === 'otro') {   // «Otro»: hoja de compartir de iOS, para elegir cualquier app instalada (OsmAnd, Maps.me, Sygic…); si no existe, copia el enlace
      const link = ROUTE_APPS.google.url(la, lo), txt = (name || 'Destino') + ' · ' + la + ', ' + lo;
      if (navigator.share) { navigator.share({ title: name || 'Destino', text: txt, url: link }).catch(() => {}); }
      else { try { navigator.clipboard.writeText(link); toast({ type: 'success', title: 'Enlace copiado', message: 'Pegalo en tu app de mapas.', duration: 2500 }); } catch (e) {} }
      return;
    }
    const a = document.createElement('a'); a.href = ROUTE_APPS[k].url(la, lo); a.target = '_blank'; a.rel = 'noopener noreferrer';
    document.body.appendChild(a); a.click(); a.remove();
  };
  toast({
    type: 'info', title: 'Ruta en auto' + (name ? ' a «' + name + '»' : ''), message: 'Elegí la app de mapas (se abre si la tenés instalada):', duration: 0, autoClose: false,
    actions: keys.map((k, i) => ({ label: ROUTE_APPS[k].label, style: i === 0 ? 'primary' : 'secondary', cls: 'toast-btn-route' + (i === 0 ? ' last' : ''), onClick: () => go(k) })).concat([{ label: 'Otro…', style: 'secondary', cls: 'toast-btn-route', onClick: () => go('otro') }, { label: 'Cancelar', style: 'secondary', cls: 'toast-btn-cancel', onClick: () => {} }])
  });
}
/** Consulta (POI y mediciones): encabezado con ícono y acciones a la vista (Editar | Navegar | Borrar (POI) · + Ir (mediciones)) */
function setInfoActions(poi, item) {
  const box = document.getElementById('infoActions');
  const menuBtn = document.getElementById('infoMenuBtn');
  if (menuBtn) menuBtn.classList.add('hidden');
  document.getElementById('infoKicker').classList.add('hidden');
  document.getElementById('infoColorDot').classList.add('hidden');
  document.getElementById('infoMeta').classList.remove('hidden');
  const ic = document.getElementById('infoTypeIcon');
  const kd = KIND_ICON[poi ? (typeof poi.ref === 'number' ? 'hito' : 'poi') : savedKindOf(item || {})] || KIND_ICON.line;
  ic.innerHTML = kd.h;
  ic.style.color = kd.c;
  ic.classList.remove('hidden');
  box.classList.remove('hidden');
  const rows = infoActionRows(item || null, poi || null);
  if (poi) { const ord = { gmaps: 0, nav: 1, edit: 2, del: 3 }; rows.sort((x, y) => (ord[x.key] ?? 9) - (ord[y.key] ?? 9)); }   // POI: Ruta, Navegar, Editar y, siempre a la derecha, Borrar
  else { const ord = { edit: 50, del: 51 }; rows.sort((x, y) => (ord[x.key] ?? 0) - (ord[y.key] ?? 0)); }   // mediciones: Editar y Borrar siempre a la derecha (orden estable para el resto)
  box.classList.toggle('for-poi', !!poi);
  const cntBtn0 = document.getElementById('infoToggleContours'), cntRow0 = document.getElementById('infoContourRow');
  if (cntBtn0 && cntRow0 && cntBtn0.parentNode !== cntRow0) cntRow0.insertBefore(cntBtn0, cntRow0.firstChild);   // lo devuelve a su sitio antes de rearmar las acciones
  box.innerHTML = rows.map((r, i) => `<button type="button" data-i="${i}" class="poi-act poi-act-${r.key}${r.off ? ' off' : ''}"${r.off ? ' aria-disabled="true"' : ''}>${r.svg ? '<span class="ri-svg">' + r.svg + '</span>' : `<i data-lucide="${r.icon}" class="w-4 h-4"></i>`}<span>${escapeHtml(r.short || r.label)}</span></button>`).join('');
  box.querySelectorAll('button').forEach(b => b.onclick = () => { const r = rows[+b.dataset.i]; if (r && !r.off) r.run(); });
  if (!poi && cntBtn0) box.insertBefore(cntBtn0, box.firstChild);   // «Curvas de nivel» va en la fila de acciones, a la izquierda de Editar y Borrar
}
/** Destino de "Navegar" para una medición: su punto más cercano a vos (o el primero si aún no hay GPS) */
function navTargetForItem(item) {
  const pts = (item && item.points) || [];
  if (!pts.length) return null;
  const ll = userLL();
  let best = pts[0];
  if (ll) { let d = Infinity; pts.forEach(p => { const x = ll.distanceTo(L.latLng(p.lat, p.lng)); if (x < d) { d = x; best = p; } }); }
  return { id: 'm:' + item.id, name: item.name || 'Medición', lat: best.lat, lng: best.lng, color: item.color || '#38bdf8' };
}
function openInfoMenu() {
  if (document.getElementById('infoMenu')) return closeInfoMenu();
  const item = inspectItem, poi = inspectPoi;
  if (!item && !poi) return;
  const rows = infoActionRows(item, poi);
  const menu = document.createElement('div');
  menu.id = 'infoMenu';
  menu.className = 'fixed z-[60] min-w-[11rem] rounded-xl border border-slate-600 bg-slate-900 shadow-2xl py-1';
  menu.innerHTML = rows.map((r, i) => `<button data-i="${i}" class="w-full flex items-center gap-2 px-3 py-2.5 text-xs font-semibold ${r.cls} text-left"><i data-lucide="${r.icon}" class="w-4 h-4"></i> ${r.label}</button>`).join('');
  document.body.appendChild(menu);
  const br = document.getElementById('infoMenuBtn').getBoundingClientRect();
  const mh = menu.offsetHeight;
  // Abre hacia abajo; si no entra (el panel está pegado al borde inferior), hacia arriba
  const top = br.bottom + 6 + mh > window.innerHeight - 8 ? Math.max(8, br.top - 6 - mh) : br.bottom + 6;
  menu.style.top = top + 'px';
  menu.style.right = Math.max(8, window.innerWidth - br.right) + 'px';
  menu.querySelectorAll('button').forEach(b => b.onclick = () => { const r = rows[+b.dataset.i]; closeInfoMenu(); r.run(); });
  lucide.createIcons();
  setTimeout(() => document.addEventListener('pointerdown', onInfoMenuOutside, true), 0);
}

// ---- Acciones sobre una medición guardada (las usan la lista y el menú ⋯ de Consulta) ----
function startEditSaved(item) {
  document.getElementById('savedDrawer').classList.add('hidden');
  hideMeasurementInfo();
  stopGpsTracking();

  // Si se estaba editando otra medición, restaurarla en el mapa
  if (editingId && editingId !== item.id) {
    const prev = saved.find(s => s.id === editingId);
    if (prev && prev.visible !== false) {
      removeLockedLayer(prev.id);
      addLockedLayer(prev);
    }
  }

  // Limpiar medición activa sin tocar las guardadas
  markers.forEach(m => map.removeLayer(m));
  midMarkers.forEach(m => map.removeLayer(m));
  labels.forEach(l => map.removeLayer(l));
  clearKinkMarkers();
  if (polyLayer) map.removeLayer(polyLayer);
  if (lineLayer) map.removeLayer(lineLayer);
  if (guideLine) { map.removeLayer(guideLine); guideLine = null; }
  if (touchDot) { map.removeLayer(touchDot); touchDot = null; }
  markers = []; midMarkers = []; labels = [];
  polyLayer = lineLayer = null;
  points = [];

  // Quitar esta medición de las locked layers mientras se edita
  removeLockedLayer(item.id);

  editingId = item.id;
  isLocked = false;
  setDrawingActive(true);
  updateLockUI();

  setMode(item.mode || 'polygon');
  themeColor = item.color || '#00ff66';
  document.documentElement.style.setProperty('--theme-color', themeColor);
  applyLabelTint(themeColor);
  document.querySelectorAll('.color-swatch').forEach(b => {
    b.classList.toggle('active', b.dataset.color === themeColor);
  });
  points = item.points.map(p => L.latLng(p.lat, p.lng));
  rebuildMarkers();
  redraw();
  resetHistory();
  if (points.length) pushHistory();
  // se conserva el zoom y el encuadre actuales; solo si la medición quedó totalmente fuera de la pantalla se la trae a la vista
  if (points.length) {
    const bb = L.latLngBounds(points.map(p => [p.lat, p.lng]));
    if (!map.getBounds().intersects(bb)) map.fitBounds(bb, { padding: [60, 60], maxZoom: 18 });
  }

  toast({ type: 'info', title: 'Edición activa', message: `"${item.name}" está lista para editar. Usá Nueva para cancelar sin guardar.` });
}

function focusSaved(item) {
  if (item.points && item.points.length) {
    map.fitBounds(L.latLngBounds(item.points.map(p => [p.lat, p.lng])), { padding: [60, 60], maxZoom: 18 });
  }
  document.getElementById('savedDrawer').classList.add('hidden');
}

async function deleteSavedItem(item) {
  const ok = await confirmToast({
    title: '¿Eliminar medición?',
    message: `"${item.name}" se va a borrar. Esta acción no se puede deshacer.`,
    confirmLabel: 'Eliminar',
    danger: true
  });
  if (!ok) return;
  removeLockedLayer(item.id);
  if (navPoi && navPoi.id === 'm:' + item.id) stopNav();
  if (inspectItem && inspectItem.id === item.id) hideMeasurementInfo();
  saved = saved.filter(s => s.id !== item.id);
  if (editingId === item.id) editingId = null;
  persist();
  renderSaved();
  toast({ type: 'success', title: 'Eliminada', message: `"${item.name}" fue eliminada.` });
}

function renderSaved() {
  const list = document.getElementById('savedList');
  list.innerHTML = '';
  updateKindCounts();
  if (!savedOfKind().length) {
    list.innerHTML = `<div class="text-center py-10 text-slate-500 text-xs">${SAVED_KINDS[savedKind].empty}</div>`;
    return;
  }
  const rows = applyFilter(sortByProximity(savedOfKind(), savedDistance), savedFilter);
  list.dataset.order = rows.map(r => r.it.id).join('|');
  if (!rows.length) { list.innerHTML = `<div class="text-center py-10 text-slate-500 text-xs">Sin resultados para «${escapeHtml(savedFilter)}»</div>`; return; }
  if (!userLL()) list.insertAdjacentHTML('beforeend', `<div class="text-[10px] text-slate-500 px-1 pb-1">${NO_GPS_HINT}</div>`);
  rows.forEach(({ it: item, dist }) => {
    const isVisible = item.visible !== false;
    const div = document.createElement('div');
    div.className = 'bg-slate-950 border border-slate-800 rounded-xl p-3';
    div.innerHTML = `
      <div class="flex justify-between items-start gap-2">
        <div class="flex flex-col flex-1 min-w-0">
          <div class="flex items-center gap-1.5">
            <span class="w-2.5 h-2.5 rounded-full flex-shrink-0" style="background:${safeColor(item.color)}"></span>
            <span class="font-bold text-xs truncate">${escapeHtml(item.name)}</span>
          </div>
          <span class="li-data text-[11px] text-slate-500 mt-0.5">${item.points.length} pts · ${escapeHtml(item.date)}${dist ? ' · <span data-dist="' + item.id + '" class="text-sky-400">' + distLabel(dist) + '</span>' : ''}</span>
        </div>
      </div>
      <div class="flex items-center gap-1.5 mt-2">
        <button data-vis="${item.id}" style="${IB_STYLE}" title="${isVisible ? 'Visible: tocá para ocultar' : 'Oculta: tocá para mostrar'}" aria-label="${isVisible ? 'Ocultar' : 'Mostrar'}" class="${isVisible ? VIS_ON_CLS : VIS_OFF_CLS}">${isVisible ? ICO.eye : ICO.eyeOff}</button>
        <button data-focus="${item.id}" ${savedInView(item) ? 'disabled' : ''} style="${IB_STYLE}" title="${savedInView(item) ? 'Ud está aquí' : 'Ir'}" aria-label="${savedInView(item) ? 'Ud está aquí' : 'Ir'}" class="${savedInView(item) ? HERE_BTN_CLS : GO_BTN_CLS}">${ICO.go}</button>
        <button data-edit="${item.id}" style="${IB_STYLE}" title="Editar" aria-label="Editar" class="${EDIT_CLS}">${ICO.edit}</button>
        <button data-del="${item.id}" style="${IB_STYLE}" class="${DEL_CLS}" title="Eliminar" aria-label="Eliminar"><i data-lucide="trash-2" class="w-5 h-5"></i></button>
      </div>`;
    list.appendChild(div);

    div.querySelector(`[data-vis="${item.id}"]`).onclick = (e) => {
      e.stopPropagation();
      item.visible = !(item.visible !== false);
      persist();
      if (item.visible) addLockedLayer(item);
      else removeLockedLayer(item.id);
      renderSaved();
    };

    div.querySelector(`[data-edit="${item.id}"]`).onclick = (e) => { e.stopPropagation(); startEditSaved(item); };
    div.querySelector(`[data-focus="${item.id}"]`).onclick = (e) => { e.stopPropagation(); focusSaved(item); };
    div.querySelector(`[data-del="${item.id}"]`).onclick = (e) => { e.stopPropagation(); deleteSavedItem(item); };
  });
  lucide.createIcons();
}

// ----- Recordatorio de respaldo: los datos viven solo en este navegador -----
const LAST_BACKUP_KEY = 'medidor_last_backup';
const BACKUP_SNOOZE_KEY = 'medidor_backup_snooze';
/** ¿La app corre instalada en la pantalla de inicio (y no en una pestaña del navegador)? */
const isStandalone = () => { try { return !!(navigator.standalone || (window.matchMedia && matchMedia('(display-mode: standalone)').matches)); } catch (e) { return false; } };
/** Cada cuántos días recordar la copia. En una pestaña de Safari el sistema puede borrar los datos de un sitio que no se abre
 *  por ~7 días; instalada en la pantalla de inicio esa regla no aplica. */
function backupIntervalDays(standalone) { return standalone ? 14 : 6; }
function backupSnoozeDays(standalone) { return standalone ? 3 : 1; }
/** Texto de Ajustes sobre la protección del almacenamiento ('' = nada que advertir) */
function storageStatusText(persisted, standalone) {
  if (standalone || persisted) return '';
  return 'Estás en una pestaña del navegador: si no la abrís por varios días, el sistema puede borrar los datos. Instalá la app en la pantalla de inicio y exportá copias seguido.';
}
let storagePersisted = null;
/** Pide al navegador que no borre los datos por falta de espacio o inactividad (puede negarse; no hay diálogo) */
async function requestPersistentStorage() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      storagePersisted = (await navigator.storage.persisted()) || (await navigator.storage.persist());
    }
  } catch (e) {}
  try { updateBackupInfo(); } catch (e) {}
}
function readNum(key) { try { return +localStorage.getItem(key) || 0; } catch (e) { return 0; } }
function backupAgeDays() { const t = readNum(LAST_BACKUP_KEY); return t ? (Date.now() - t) / 86400000 : null; }
function updateBackupInfo() {
  const el = document.getElementById('backupInfo');
  if (!el) return;
  const d = backupAgeDays();
  el.textContent = d === null ? 'Todavía no exportaste una copia de tus datos.'
    : d < 1 ? 'Última copia exportada: hoy.' : `Última copia exportada: hace ${Math.floor(d)} día${Math.floor(d) === 1 ? '' : 's'}.`;
  const late = d === null || d > backupIntervalDays(isStandalone());
  el.classList.toggle('text-amber-300', late);
  el.classList.toggle('text-slate-500', !late);
  const warn = storageStatusText(storagePersisted === true, isStandalone());
  if (warn) el.textContent += ' ' + warn;
}
function checkBackupReminder() {
  const ex0 = extraData();
  if (!saved.length && !pois.length && !ex0.rings.length && !ex0.routes.length) return;
  if (gpsWatchId !== null || Date.now() < readNum(BACKUP_SNOOZE_KEY)) return;
  const d = backupAgeDays();
  if (d !== null && d <= backupIntervalDays(isStandalone())) return;
  toast({
    type: 'warning', title: 'Copia de seguridad',
    message: d === null
      ? 'Tus mediciones y POI solo están en este navegador. Exportá una copia para no perderlos.'
      : `Hace ${Math.floor(d)} días que no exportás una copia de tus datos.`,
    duration: 0,
    actions: [
      { label: 'Luego', style: 'secondary', onClick: () => { try { localStorage.setItem(BACKUP_SNOOZE_KEY, String(Date.now() + backupSnoozeDays(isStandalone()) * 86400000)); } catch (e) {} } },
      { label: 'Exportar ahora', onClick: exportBackup }
    ]
  });
}

// ========== AHORRO DE BATERÍA AL GRABAR (pantalla negra automática) ==========
// Mientras se graba un recorrido y no se toca la pantalla durante un rato, una capa negra tapa todo (en pantallas OLED el negro apaga los
// píxeles). La pantalla sigue encendida para que el GPS no se corte. Se vuelve con tres toques seguidos.
let dimEl = null, dimLast = Date.now(), dimTaps = [], dimMoveT = 0;
function dimBlockers() {
  // No se oscurece con un panel o aviso que espera una respuesta
  const open = (id) => { const e = document.getElementById(id); return !!(e && !e.classList.contains('hidden')); };
  return open('settingsModal') || open('poiModal') || !!document.querySelector('#toastContainer button, body > #toastContainer button');
}
function dimClock(s) { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); }
function dimRender() {
  if (!dimEl) return;
  const secs = (gpsLive.recMs + (gpsLive.recStart ? Date.now() - gpsLive.recStart : 0)) / 1000;
  const acc = gpsStatus.t && Date.now() - gpsStatus.t < 15000 ? gpsStatus.acc : null;
  const badGps = acc === null || acc > settings.gpsMaxAcc;
  const box = dimEl.firstChild;
  box.classList.toggle('dim-warn', badGps);
  box.querySelector('.dim-main').textContent = `${fmtLenShort(liveDist || 0)} · ${dimClock(secs)}`;
  box.querySelector('.dim-sub').textContent = (gpsLive.recStart ? 'Grabando' : 'En pausa') + (acc === null ? ' · sin señal GPS' : ' · GPS ± ' + fmtAcc(acc)) + ' · 3 toques para volver';
  if (Date.now() - dimMoveT > 20000) {   // cambia de lugar cada tanto para no marcar la pantalla
    dimMoveT = Date.now();
    box.style.top = (12 + Math.random() * 60) + '%';
    box.style.left = (6 + Math.random() * 30) + '%';
  }
}
function dimShow() {
  if (dimEl) return;
  dimEl = document.createElement('div');
  dimEl.id = 'dimOverlay';
  dimEl.innerHTML = '<div class="dim-box"><div class="dim-main"></div><div class="dim-sub"></div></div>';
  document.body.appendChild(dimEl);
  dimMoveT = 0; dimTaps = [];
  dimEl.addEventListener('pointerdown', (e) => {
    e.preventDefault(); e.stopPropagation();
    const now = Date.now();
    dimTaps = dimTaps.filter(t => now - t < 1200); dimTaps.push(now);
    if (dimTaps.length >= 3) dimHide();
  }, true);
  dimRender();
}
function dimHide() {
  if (dimEl) { dimEl.remove(); dimEl = null; }
  dimLast = Date.now(); dimTaps = [];
}
function dimReset() { dimLast = Date.now(); if (dimEl && !(settings.dimAfter > 0)) dimHide(); }
// Cualquier toque fuera de la capa cuenta como actividad
['pointerdown', 'touchstart', 'keydown'].forEach(ev => document.addEventListener(ev, () => { if (!dimEl) dimLast = Date.now(); }, true));
setInterval(() => {
  const rec = gpsWatchId !== null && trackMode;
  if (!rec) { if (dimEl) dimHide(); return; }
  if (dimEl) { dimRender(); return; }
  if (!(settings.dimAfter > 0) || document.hidden) return;
  if (dimBlockers()) { dimLast = Date.now(); return; }
  if (Date.now() - dimLast >= settings.dimAfter * 1000) dimShow();
}, 1000);

// ========== ESTADO DEL GPS (Ajustes → GPS y medición) ==========
let gpsPermState = '';
function refreshGpsPerm() {
  try {
    if (!navigator.permissions || !navigator.permissions.query) return;
    navigator.permissions.query({ name: 'geolocation' }).then(r => { gpsPermState = r.state; r.onchange = () => { gpsPermState = r.state; renderGpsStatus(); }; renderGpsStatus(); }).catch(() => {});
  } catch (e) {}
}
function renderGpsStatus() {
  const box = document.getElementById('gpsStatusBox');
  if (!box) return;
  const now = Date.now();
  const age = gpsStatus.t ? (now - gpsStatus.t) / 1000 : null;
  const fresh = age !== null && age < 15;
  let level = 'none', title = 'Sin señal', msg = 'Todavía no llegó ninguna posición.';
  if (gpsStatus.err === 1 || gpsPermState === 'denied') { title = 'Permiso rechazado'; msg = 'Activá la localización: Ajustes del iPhone → Privacidad → Localización, y el permiso del sitio en Safari.'; }
  else if (fresh) {
    const a = gpsStatus.acc;
    if (a === null) { level = 'mid'; title = 'Con señal'; msg = 'El equipo no informó la precisión.'; }
    else if (a <= 10) { level = 'good'; title = 'Buena'; msg = 'Precisión suficiente para medir y marcar puntos.'; }
    else if (a <= 25) { level = 'mid'; title = 'Regular'; msg = 'Sirve para ubicarte; para medir conviene esperar a que mejore o ir a cielo abierto.'; }
    else { level = 'bad'; title = 'Mala'; msg = 'Error grande: probá a cielo abierto, lejos de edificios y árboles.'; }
  } else if (age !== null) { level = 'bad'; title = 'Señal perdida'; msg = `La última posición llegó hace ${Math.round(age)} s.`; }
  else if (gpsStatus.err === 2) { msg = 'El iPhone no pudo calcular la ubicación (código 2). Probá al aire libre.'; }
  else if (gpsStatus.err === 3) { msg = 'Se agotó el tiempo esperando señal (código 3). Probá al aire libre.'; }
  const permTxt = gpsPermState === 'granted' ? 'Concedido' : gpsPermState === 'denied' ? 'Rechazado' : gpsPermState === 'prompt' ? 'Pendiente (se pide al usarlo)' : 'No informado';
  const sen = compassSensor && compassSensor.h !== null && Date.now() - compassSensor.t < 3000;
  const brujula = !sen ? 'Sin datos del sensor' : (compassSensor.acc === null ? 'Activa' : compassSensor.acc < 0 ? 'Sin calibrar' : `${compassSettle.on ? 'Asentándose' : 'Activa'} · error ±${Math.round(compassSensor.acc)}°`);
  const g = fresh ? gpsStatus : { acc: null, altAcc: null, speed: null, heading: null };   // sin señal reciente no se muestran valores viejos
  const rows = [
    ['Permiso de ubicación', permTxt],
    ['Última posición', age === null ? '—' : (age < 2 ? 'ahora' : `hace ${Math.round(age)} s`)],
    ['Precisión horizontal', g.acc === null ? '—' : '± ' + fmtAcc(g.acc)],
    ['Precisión de altura', g.altAcc === null ? '—' : '± ' + fmtAcc(g.altAcc)],
    ['Velocidad', g.speed === null ? '—' : fmtSpeed(g.speed)],
    ['Rumbo del GPS', g.heading === null ? '—' : Math.round(g.heading) + '° (solo en movimiento)'],
    ['Brújula', brujula]
  ];
  box.innerHTML = '';
  const head = document.createElement('div');
  head.className = 'gps-st-head gps-' + level;
  const dot = document.createElement('span'); dot.className = 'gps-dot';
  const tt = document.createElement('b'); tt.textContent = title;
  head.append(dot, tt);
  const mm = document.createElement('div'); mm.className = 'gps-st-msg'; mm.textContent = msg;
  box.append(head, mm);
  rows.forEach(([k, v]) => {
    const r = document.createElement('div'); r.className = 'gps-st-row';
    const a = document.createElement('span'); a.textContent = k;
    const b = document.createElement('span'); b.textContent = v;
    r.append(a, b); box.appendChild(r);
  });
}
setInterval(() => {
  const m = document.getElementById('settingsModal');
  if (m && !m.classList.contains('hidden') && !document.hidden) renderGpsStatus();
}, 1000);
/** Semáforo de precisión del GPS en el panel de Ubicar POI (mismos umbrales que Ajustes → GPS) */
function updatePoiGpsLight() {
  const el = document.getElementById('poiGpsLight');
  if (!el || !el.offsetParent) return;
  const fresh = gpsStatus.t && Date.now() - gpsStatus.t < 15000, a = fresh ? gpsStatus.acc : null;
  let lv = 'none', t = 'sin señal';
  if (fresh && a === null) { lv = 'mid'; t = 'sin dato'; }
  else if (fresh) { lv = a <= 10 ? 'good' : a <= 25 ? 'mid' : 'bad'; t = (lv === 'good' ? 'buena' : lv === 'mid' ? 'regular' : 'mala') + ' (±' + fmtAcc(a) + ')'; }
  el.dataset.level = lv;
  document.getElementById('poiGpsTxt').textContent = 'Precisión de GPS: ' + t;
}
setInterval(updatePoiGpsLight, 1000);
document.getElementById('gpsStatusRefresh').onclick = () => {
  gpsStatus.err = 0;
  try { startUserLocationWatch(false); } catch (e) {}
  refreshGpsPerm(); renderGpsStatus();
};
document.getElementById('settingsBtn').addEventListener('click', () => { refreshGpsPerm(); renderGpsStatus(); });

// ========== COPIA DE SEGURIDAD (formatos en backup.js) ==========
const BACKUP_FMT_KEY = 'medidor_backup_fmt';
function getBackupFmt() {
  try { const f = localStorage.getItem(BACKUP_FMT_KEY); if (BACKUP_FORMATS[f]) return f; } catch (e) {}
  return 'geojson';
}
function setBackupFmt(f) { try { localStorage.setItem(BACKUP_FMT_KEY, f); } catch (e) {} refreshBackupUI(); }
function refreshBackupUI() {
  const f = getBackupFmt();
  document.querySelectorAll('.bk-fmt').forEach(b => {
    const on = b.dataset.fmt === f;
    b.classList.toggle('bg-emerald-500/20', on);
    b.classList.toggle('border-emerald-500', on);
    b.classList.toggle('text-emerald-300', on);
    b.classList.toggle('bg-slate-800', !on);
    b.classList.toggle('border-slate-600', !on);
    b.classList.toggle('text-slate-300', !on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const h = document.getElementById('bkHelp');
  if (h) h.textContent = BACKUP_FORMATS[f].help;
  const ex0 = extraData();
  const empty = !saved.length && !pois.length && !ex0.rings.length && !ex0.routes.length;
  ['exportBtn', 'dataResetBtn'].forEach(id => { const b = document.getElementById(id); if (b) b.disabled = empty; });
  const dx = document.getElementById('exportDxfBtn'); if (dx) dx.disabled = !saved.some(s => s.mode === 'polygon');
  updateBackupInfo();
}
// Anillos y rutas a mano alzada viven en anillos.js / rutas.js (se guardan aparte)
function extraData() {
  return {
    rings: (window.MedidorAnillos && window.MedidorAnillos.list()) || [],
    routes: (window.MedidorRutas && window.MedidorRutas.list()) || []
  };
}
function extraText(ex) {
  const t = [];
  if (ex.rings.length) t.push(`${ex.rings.length} anillo(s)`);
  if (ex.routes.length) t.push(`${ex.routes.length} ruta(s)`);
  return t.length ? ', ' + t.join(', ') : '';
}

// Ajustes que viajan dentro de la copia completa (GeoJSON): preferencias, no datos de calibración
function settingsSnapshot() {
  const g = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const st = {};
  ['units', 'coords', 'gpsMaxAcc', 'gpsMinStep', 'satZoom', 'poiSize', 'contour', 'snapAdj', 'dimAfter'].forEach(k => { st[k] = settings[k]; });
  const ds = getDeclOverride();
  let kinds = []; try { const a = JSON.parse(g(HIDE_KEY) || '[]'); if (Array.isArray(a)) kinds = a.filter(x => typeof x === 'string').slice(0, 20); } catch (e) {}
  return {
    settings: st,
    labels: labelMode, north: compassNorth, compassScale: compassScale === 2 ? 2 : 1,
    decl: ds, hiddenKinds: kinds,
    routeApp: g('medidor_ruta_app') || null, routeStyle: g('medidor_ruta_estilo') || null, layer: currentTiles
  };
}
// Valida y aplica los ajustes de una copia; devuelve true si cambió algo
function applySettingsSnapshot(m) {
  if (!m || typeof m !== 'object') return false;
  const KEYS = [SETTINGS_KEY, 'medidor_etiquetas', 'medidor_norte', COMPASS_SCALE_KEY, DECL_KEY, HIDE_KEY, 'medidor_ruta_app', 'medidor_ruta_estilo', 'medidor_capa'];
  const stored = () => KEYS.map(k => { try { return localStorage.getItem(k); } catch (e) { return null; } }).join('\u0001');
  const before = stored();
  const r = m.settings && typeof m.settings === 'object' ? m.settings : {};
  const keep = { elevOffset: settings.elevOffset, elevRefId: settings.elevRefId, elevPending: settings.elevPending };
  const cur = {}; try { Object.assign(cur, JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')); } catch (e) {}
  const out = { ...cur };
  if (r.units === 'metric' || r.units === 'imperial') out.units = r.units;
  if (['dec', 'dms', 'utm', 'gk'].includes(r.coords)) out.coords = r.coords;
  if ([5, 10, 20, 30, 50].includes(+r.gpsMaxAcc)) out.gpsMaxAcc = +r.gpsMaxAcc;
  if (isFinite(+r.gpsMinStep) && +r.gpsMinStep >= 1 && +r.gpsMinStep <= 10000) out.gpsMinStep = +r.gpsMinStep;
  if (SAT_ZOOMS.includes(String(r.satZoom))) out.satZoom = String(r.satZoom);
  if (POI_SIZES[r.poiSize]) out.poiSize = r.poiSize;
  if (CONTOUR_DENS[r.contour]) out.contour = r.contour;
  if (typeof r.snapAdj === 'boolean') out.snapAdj = r.snapAdj;
  if ([0, 30, 60, 120, 300].includes(r.dimAfter)) out.dimAfter = r.dimAfter;
  Object.assign(out, keep);
  const set = (k, v) => { try { localStorage.setItem(k, String(v)); } catch (e) {} };
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(out)); } catch (e) {}
  if (['on', 'ghost', 'off'].includes(m.labels)) set('medidor_etiquetas', m.labels);
  if (m.north === 'V' || m.north === 'M') set('medidor_norte', m.north);
  if (m.compassScale === 1 || m.compassScale === 2) set(COMPASS_SCALE_KEY, m.compassScale);
  if (m.decl === null) { try { localStorage.removeItem(DECL_KEY); } catch (e) {} }
  else if (typeof m.decl === 'number' && Math.abs(m.decl) <= 40) set(DECL_KEY, m.decl);
  if (Array.isArray(m.hiddenKinds)) set(HIDE_KEY, JSON.stringify(m.hiddenKinds.filter(x => typeof x === 'string').slice(0, 20)));
  if (typeof m.routeApp === 'string' && Object.prototype.hasOwnProperty.call(ROUTE_APPS, m.routeApp)) set('medidor_ruta_app', m.routeApp);
  if (['dash', 'dot', 'dashdot'].includes(m.routeStyle)) set('medidor_ruta_estilo', m.routeStyle);
  if (m.layer === 'esri' || m.layer === 'osm') set('medidor_capa', m.layer);
  return stored() !== before;
}

async function exportBackup() {
  const ex = extraData();
  if (!saved.length && !pois.length && !ex.rings.length && !ex.routes.length) {
    toast({ type: 'warning', title: 'Nada para exportar', message: 'Todavía no hay mediciones, POI, anillos ni rutas guardados.' });
    return;
  }
  const fmt = getBackupFmt();
  const poiData = pois.map(p => ({ ...p, active: typeof p.ref === 'number' && settings.elevRefId === p.id, elev: (typeof p.elev === 'number' && p.elevAt === elevStamp(p)) ? p.elev : null }));
  const incSet = fmt === 'geojson' && document.getElementById('bkIncSettings') && document.getElementById('bkIncSettings').checked;
  const incPl = fmt === 'geojson' && document.getElementById('bkIncPlanos') && document.getElementById('bkIncPlanos').checked && window.MedidorPlanos && window.MedidorPlanos.count();
  let planosN = 0;
  if (incSet || incPl) {
    ex.meta = { app: APP_VERSION, exportedAt: new Date().toISOString() };
    if (incSet) ex.meta.ajustes = settingsSnapshot();
    if (incPl) {
      try { const pl = await window.MedidorPlanos.exportAll(); ex.meta.planos = pl; planosN = (pl.planos || []).length; }
      catch (e) { toast({ type: 'error', title: 'No se pudieron incluir los planos', message: 'La copia sigue sin ellos.' }); }
    }
  }
  const out = buildBackup(fmt, saved, poiData, ex);
  const blob = new Blob([out.text], { type: out.mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `mediciones_${Date.now()}.${out.ext}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  try { localStorage.setItem(LAST_BACKUP_KEY, String(Date.now())); } catch (e) {}
  updateBackupInfo();
  toast({ type: 'success', title: 'Exportado (' + BACKUP_FORMATS[fmt].label + ')', message: `${saved.length} medición(es) y ${pois.length} POI` + extraText(ex) + ' exportados.' + (incSet ? ' Con ajustes.' : '') + (planosN ? ` Con ${planosN} plano(s).` : '') });
}

// ---- Exportar superficies a CAD (DXF, AutoCAD): polígonos cerrados en UTM (metros), una capa por superficie con nombre y área ----
function buildDxf(polys) {
  const asc = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7E]/g, '?');
  const first = polys[0].points;
  const cLat = first.reduce((s, p) => s + p.lat, 0) / first.length, cLng = first.reduce((s, p) => s + p.lng, 0) / first.length;
  const zone = Math.min(60, Math.max(1, Math.floor((cLng + 180) / 6) + 1)), south = cLat < 0, cm = zone * 6 - 183;
  const proj = (p) => { const r = tmForward(p.lat, p.lng, cm, 0.9996, 500000); return [r.E, r.N + (south ? 10000000 : 0)]; };
  const ACI = [[1, 255, 0, 0], [2, 255, 255, 0], [3, 0, 255, 0], [4, 0, 255, 255], [5, 0, 0, 255], [6, 255, 0, 255], [7, 255, 255, 255], [30, 255, 127, 0]];
  const aci = (hex) => { const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || ''); if (!m) return 7; const r = parseInt(m[1], 16), g = parseInt(m[2], 16), b = parseInt(m[3], 16); let best = 7, bd = 1e9; ACI.forEach(c => { const d = (c[1] - r) ** 2 + (c[2] - g) ** 2 + (c[3] - b) ** 2; if (d < bd) { bd = d; best = c[0]; } }); return best; };
  const used = {}, layers = [], ents = [];
  const f3 = (v) => v.toFixed(3);
  polys.forEach((it, i) => {
    let base = asc(it.name || 'Superficie').replace(/[<>\/\\":;?*|=`',]/g, '_').trim().slice(0, 28) || 'Superficie';
    let ln = base, k = 2; while (used[ln.toUpperCase()]) ln = base + '_' + (k++);
    used[ln.toUpperCase()] = 1; layers.push([ln, aci(it.color)]);
    const xy = it.points.map(proj);
    ents.push('0', 'POLYLINE', '8', ln, '66', '1', '70', '1');
    xy.forEach(v => ents.push('0', 'VERTEX', '8', ln, '10', f3(v[0]), '20', f3(v[1]), '30', '0.0'));
    ents.push('0', 'SEQEND', '8', ln);
    const xs = xy.map(v => v[0]), ys = xy.map(v => v[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const diag = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const st = computeItemStats(it);
    const label = asc(it.name || 'Superficie') + ' - ' + Math.round(st.area).toLocaleString('en-US') + ' m2';
    ents.push('0', 'TEXT', '8', ln, '10', f3(cx), '20', f3(cy), '30', '0.0', '40', f3(Math.max(0.5, diag / 40)), '1', label, '72', '1', '11', f3(cx), '21', f3(cy), '31', '0.0');
  });
  const out = ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'TABLES',
    '0', 'TABLE', '2', 'LTYPE', '70', '1', '0', 'LTYPE', '2', 'CONTINUOUS', '70', '0', '3', 'Solid line', '72', '65', '73', '0', '40', '0.0', '0', 'ENDTAB',
    '0', 'TABLE', '2', 'LAYER', '70', String(layers.length)];
  layers.forEach(l => out.push('0', 'LAYER', '2', l[0], '70', '0', '62', String(l[1]), '6', 'CONTINUOUS'));
  out.push('0', 'ENDTAB', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES', ...ents, '0', 'ENDSEC', '0', 'EOF');
  return { text: out.join('\r\n') + '\r\n', zone, south };
}
function exportDxf() {
  const polys = saved.filter(s => s.mode === 'polygon' && Array.isArray(s.points) && s.points.length >= 3);
  if (!polys.length) { toast({ type: 'warning', title: 'Sin superficies', message: 'Todavía no hay mediciones de superficie guardadas para exportar.' }); return; }
  const out = buildDxf(polys);
  const blob = new Blob([out.text], { type: 'application/dxf' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `superficies_UTM${out.zone}${out.south ? 'S' : 'N'}_${Date.now()}.dxf`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast({ type: 'success', title: 'Exportado a CAD (DXF)', message: `${polys.length} superficie(s) en UTM zona ${out.zone}${out.south ? ' Sur' : ' Norte'} (WGS84), en metros.`, duration: 5000 });
}
document.getElementById('exportDxfBtn').onclick = exportDxf;

// Planos superpuestos: copia aparte (JSON con las imágenes dentro)
async function exportPlanos() {
  const P = window.MedidorPlanos;
  if (!P || !P.count()) { toast({ type: 'info', title: 'Sin planos', message: 'Todavía no guardaste planos superpuestos.' }); return; }
  try {
    const obj = await P.exportAll();
    const blob = new Blob([JSON.stringify(obj)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `planos_${Date.now()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast({ type: 'success', title: 'Planos exportados', message: `${obj.planos.length} plano(s) con sus imágenes. Se importan con el botón Importar.` });
  } catch (e) { toast({ type: 'error', title: 'No se pudieron exportar los planos', message: 'Probá de nuevo.' }); }
}
async function importPlanos(text) {
  try {
    const rr = await window.MedidorPlanos.importAll(JSON.parse(text));
    if (!rr.added && !rr.dupes) throw new Error('vacío');
    toast({ type: rr.bad ? 'warning' : 'success', title: 'Planos importados', duration: 5000, message: `${rr.added} plano(s) importado(s)` + (rr.dupes ? `, ${rr.dupes} ya existía(n)` : '') + (rr.bad ? `, ${rr.bad} inválido(s)` : '') + '.' });
  } catch (e) { toast({ type: 'error', title: 'Error al importar planos', message: 'El archivo no es una copia de planos válida.' }); }
}

// Id nuevo; si la copia trae la fecha de creación original (y está libre) se conserva, así «Creado» no cambia
function newImportId(created) {
  if (Number.isInteger(created) && created > 1e12 && created <= Date.now()) {
    let id = String(created);
    while (saved.some(x => x.id === id) || pois.some(x => x.id === id)) id = String(++created);
    return id;
  }
  return Date.now().toString() + Math.random().toString(16).slice(2);
}
// Incorpora el modelo leído por backup.js; omite POI duplicados
async function applyBackupModel(model) {
  let count = 0, poiCount = 0, dupes = 0;
  const today = new Date().toLocaleDateString('es-AR');
  const sigs = new Set(saved.map(itemSig));
  let dupM = 0;
  model.measures.forEach(m => {
    const sg = itemSig(m);
    if (sigs.has(sg)) { dupM++; return; }
    sigs.add(sg);
    saved.push({
      id: newImportId(m.created),
      name: m.name, note: m.note || '', mode: m.mode, ...(m.track ? { track: true } : {}), color: m.color, date: m.date || today,
      points: m.points, visible: !m.hidden
    });
    count++;
  });
  let activeHitoId = null;
  model.pois.forEach(p => {
    if (pois.some(q => q.name === p.name && Math.abs(q.lat - p.lat) < 1e-7 && Math.abs(q.lng - p.lng) < 1e-7)) { dupes++; return; }
    pois.push({
      id: newImportId(p.created),
      name: p.name, note: p.note, color: safeColor(p.color, POI_DEFAULT_COLOR),
      lat: p.lat, lng: p.lng, size: POI_SIZES[p.size] ? p.size : 'm', visible: !p.hidden,
      ...(typeof p.ref === 'number' ? { ref: p.ref } : {})
    });
    if (p.active && typeof p.ref === 'number') activeHitoId = pois[pois.length - 1].id;
    poiCount++;
  });
  const rr = model.rings && model.rings.length && window.MedidorAnillos ? window.MedidorAnillos.add(model.rings) : { added: 0, dupes: 0 };
  const rt = model.routes && model.routes.length && window.MedidorRutas ? window.MedidorRutas.add(model.routes) : { added: 0, dupes: 0 };
  const meta = model.meta && typeof model.meta === 'object' ? model.meta : null;
  if (!count && !poiCount && !dupM && !dupes && !rr.added && !rr.dupes && !rt.added && !rt.dupes && !meta) throw new Error('Sin geometrías válidas');
  if (count) { persist(); renderSaved(); refreshLockedLayers(); }
  if (poiCount) {
    persistPois(); renderPois();
    // Si el respaldo trae un hito de altura y no hay otro activo, se vuelve a calibrar con él
    const hito = !settings.elevRefId && ((activeHitoId && pois.find(q => q.id === activeHitoId)) || pois.filter(q => typeof q.ref === 'number').pop());
    if (hito) applyHito(hito).catch(() => {});
  }
  const omitted = [];
  if (model.holes) omitted.push(`${model.holes} polígono(s) con huecos`);
  if (model.invalid) omitted.push(`${model.invalid} geometría(s) inválida(s) o no soportada(s)`);
  if (dupes) omitted.push(`${dupes} POI ya existente(s)`);
  if (dupM) omitted.push(`${dupM} medición(es) ya existente(s)`);
  if (rr.dupes) omitted.push(`${rr.dupes} anillo(s) ya existente(s)`);
  if (rt.dupes) omitted.push(`${rt.dupes} ruta(s) ya existente(s)`);
  let planosTxt = '', setChanged = false;
  if (meta && meta.planos && window.MedidorPlanos) {
    try { const pr = await window.MedidorPlanos.importAll(meta.planos); planosTxt = `${pr.added} plano(s)`; if (pr.dupes) omitted.push(`${pr.dupes} plano(s) ya existente(s)`); if (pr.bad) omitted.push(`${pr.bad} plano(s) inválido(s)`); }
    catch (e) { omitted.push('planos (no se pudieron leer)'); }
  }
  if (meta && meta.ajustes) setChanged = applySettingsSnapshot(meta.ajustes);
  const exAdded = [rr.added ? `${rr.added} anillo(s)` : '', rt.added ? `${rt.added} ruta(s)` : '', planosTxt, setChanged ? 'ajustes' : ''].filter(Boolean);
  toast({
    type: omitted.length ? 'warning' : 'success',
    title: 'Importado',
    duration: omitted.length ? 8000 : 3500,
    message: `${count} medición(es) y ${poiCount} POI` + (exAdded.length ? ', ' + exAdded.join(', ') : '') + ' importados.' + (omitted.length ? ` Omitidos: ${omitted.join(', ')}.` : '') + (setChanged ? ' Reiniciando para aplicar ajustes…' : '')
  });
  if (setChanged) setTimeout(() => location.reload(), 1600);
}
function importBackup(e) {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  if (file.size > 25 * 1048576) { toast({ type: 'error', title: 'Archivo demasiado grande', message: 'El límite es 25 MB.' }); return; }
  const reader = new FileReader();
  reader.onload = async (ev) => {
    try {
      const text = String(ev.target.result || '').replace(/^﻿/, '');
      if (/^\s*\{/.test(text.slice(0, 200)) && text.slice(0, 400).includes('medidor-planos')) { importPlanos(text); return; }
      const fmt = detectBackupFormat(file.name, text);
      if (!fmt) throw new Error('Formato no reconocido');
      await applyBackupModel(parseBackup(fmt, text));
    } catch (err) {
      toast({ type: 'error', title: 'Error al importar', message: 'Verificá que sea un archivo GeoJSON, KML o GPX válido con mediciones o POI.' });
    }
  };
  reader.readAsText(file);
}

// ========== BORRAR TODO (mediciones y POI) ==========
async function resetAllData() {
  const ex = extraData();
  if (!saved.length && !pois.length && !ex.rings.length && !ex.routes.length) {
    toast({ type: 'info', title: 'No hay datos', message: 'No hay mediciones, POI, anillos ni rutas guardados.' });
    return;
  }
  // Exige una copia reciente (últimos 30 min) antes de borrar
  const age = backupAgeDays();
  if (age === null || age > 30 / 1440) {
    const fmtName = BACKUP_FORMATS[getBackupFmt()].label;
    const go = await confirmToast({
      title: 'Primero una copia de seguridad',
      message: `Antes de borrar todo hay que exportar una copia (${fmtName}). Se descarga ahora y después te pido confirmar el borrado.`,
      confirmLabel: 'Exportar copia'
    });
    if (!go) return;
    exportBackup();
    if (backupAgeDays() === null || backupAgeDays() > 30 / 1440) return;   // no se pudo exportar
  }
  const ok = await confirmToast({
    title: '¿Borrar todo?',
    message: `Se van a eliminar ${saved.length} medición(es) y ${pois.length} POI` + extraText(ex) + `. No se puede deshacer; la copia que exportaste es tu respaldo.`,
    confirmLabel: 'Borrar todo', danger: true
  });
  if (!ok) return;
  if (navPoi) stopNav();
  if (inspectItem || inspectPoi) hideMeasurementInfo();
  saved.slice().forEach(m => removeLockedLayer(m.id));
  saved = []; pois = [];
  if (window.MedidorAnillos) window.MedidorAnillos.clear();
  if (window.MedidorRutas) window.MedidorRutas.clear();
  poiSession = []; poiSessionRedo = [];
  editingId = null;
  persist(); persistPois();
  renderSaved(); renderPois();
  document.getElementById('savedDrawer')?.classList.add('hidden');
  document.getElementById('poiDrawer')?.classList.add('hidden');
  try { updateUndoRedoUI(); } catch (e) {}
  toast({ type: 'success', title: 'Todo borrado', message: 'Mediciones, POI, anillos y rutas eliminados.' });
}

// ========== MOSAICOS GUARDADOS (caché del service worker) ==========
const TILE_KINDS = {
  sat: { name: 'medidor-v1-tiles-sat', label: 'Satélite', max: 3000, info: 'tileInfoSat', btn: 'tileClearSat' },
  osm: { name: 'medidor-v1-tiles-osm', label: 'OpenStreetMap', max: 2500, info: 'tileInfoOsm', btn: 'tileClearOsm' },
  dem: { name: 'medidor-v1-tiles-dem', label: 'Terreno (altitud)', max: 400, info: 'tileInfoDem', btn: 'tileClearDem' }
};
async function tileCount(name) {
  if (!(await caches.has(name))) return 0;
  return (await (await caches.open(name)).keys()).length;
}
async function refreshTileInfo() {
  for (const k of Object.keys(TILE_KINDS)) {
    const t = TILE_KINDS[k], el = document.getElementById(t.info), btn = document.getElementById(t.btn);
    if (!el) continue;
    try {
      if (!('caches' in window)) { el.textContent = 'Este navegador no permite caché de mosaicos.'; if (btn) btn.disabled = true; continue; }
      const n = await tileCount(t.name);
      el.textContent = `${t.label}: ${n ? n + ' mosaico(s) guardado(s)' : 'sin mosaicos guardados'} (tope ${t.max}).`;
      if (btn) btn.disabled = !n;
    } catch (e) { el.textContent = ''; }
  }
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      const el = document.getElementById('tileInfoDem');
      if (el && est && est.usage) el.textContent += ` Almacenamiento total de la app: ${(est.usage / 1048576).toFixed(1)} MB.`;
    }
  } catch (e) {}
}
async function clearTileCache(kind) {
  const t = TILE_KINDS[kind]; if (!t) return;
  const n = await tileCount(t.name);
  if (!n) { refreshTileInfo(); return; }
  const ok = await confirmToast({
    title: 'Borrar mosaicos de ' + t.label,
    message: `Se borran ${n} mosaicos de ${t.label} guardados para uso sin conexión. Los de la otra capa, tus mediciones y POI no se tocan. Los mosaicos se vuelven a bajar cuando navegás el mapa con internet.`,
    confirmLabel: 'Borrar', danger: true
  });
  if (!ok) return;
  try {
    await caches.delete(t.name);
    toast({ type: 'success', title: 'Mosaicos borrados', message: 'Se liberó el espacio de ' + t.label + '.' });
  } catch (e) {
    toast({ type: 'error', title: 'No se pudo borrar', message: 'Probá de nuevo.' });
  }
  refreshTileInfo();
}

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
  p.then(d => { if (!d) demTiles.delete(k); });   // los fallos no se recuerdan: se reintentan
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
const CONTOUR_DENS = { pocas: 5, normal: 10, muchas: 20 };   // cantidad aproximada de curvas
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
  const raw = range / (CONTOUR_DENS[settings.contour] || 10);
  const step = CONTOUR_STEPS.reduce((b, s) => Math.abs(Math.log(s / raw)) < Math.abs(Math.log(b / raw)) ? s : b, CONTOUR_STEPS[0]);   // el paso "redondo" más cercano al ideal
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
  onInfo(`Curvas cada ${n0(res.step)} ${unit}${res.coarse ? ' (resolución reducida)' : ''}\n${rel}`, true);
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
  say(`Cada <b>${n0(res.step)} ${unit}</b>${res.coarse ? ' <span class="text-slate-400">(resolución reducida)</span>' : ''} · ${rel}`);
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
      const st = profileStats(p.z);
      setInfoElev(`<div class="text-[10px] text-slate-400 uppercase">Altitud s.n.m.</div>
        <div class="text-sm font-bold text-amber-300 whitespace-nowrap">${fmtElev(st.start).replace(/\s*(m|ft)$/, '')} → ${fmtElev(st.end)}</div>
        <div class="text-[11px] text-slate-500 whitespace-nowrap">+${fmtElev(st.up).replace(/\s*(m|ft)$/, '')} · −${fmtElev(st.down)}</div>`, item);
    });
  }
}
function loadInfoElevForPoi(p) {
  const key = elevStamp(p);
  if (typeof p.ref === 'number') {   // hito de altura: se muestra la altura fijada, sin la corrección de la referencia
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
function drawProfile(body, item, p) {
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
  const stat = (cap, val, cls) => `<div class="bg-slate-950/80 rounded-lg p-2 border border-slate-800 text-center"><div class="text-[9px] text-slate-400 uppercase">${cap}</div><div class="text-xs font-bold ${cls}">${val}</div></div>`;
  body.innerHTML = `
    <div id="profReadout" class="text-[11px] text-slate-300 h-4 mb-1 font-mono">Deslizá el dedo sobre el gráfico</div>
    <svg id="profSvg" viewBox="0 0 ${W} ${H}" class="w-full rounded-lg bg-slate-950 border border-slate-800" style="touch-action:none">
      <defs><linearGradient id="profGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${color}" stop-opacity=".55"/><stop offset="100%" stop-color="${color}" stop-opacity=".05"/></linearGradient></defs>
      ${grid}${xTicks}
      <path d="${area}" fill="url(#profGrad)"/>
      <path d="${line}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>
      <line id="profCur" x1="0" x2="0" y1="${t}" y2="${H - b}" stroke="#fff" stroke-width="1" visibility="hidden"/>
      <circle id="profDot" r="4" fill="#fff" stroke="${color}" stroke-width="2" visibility="hidden"/>
    </svg>
    <div class="text-[9px] text-slate-500 mt-1">Altura en ${elevUnit()} s.n.m. · distancia a lo largo del trazado</div>
    <div class="grid grid-cols-4 gap-1.5 mt-2">
      ${stat('Mínima', fmtElev(st.min), 'text-sky-300')}${stat('Máxima', fmtElev(st.max), 'text-rose-300')}
      ${stat('Subida', '+' + fmtElev(st.up), 'text-emerald-300')}${stat('Bajada', '−' + fmtElev(st.down), 'text-amber-300')}
    </div>
    <p class="text-[10px] text-slate-500 mt-2 leading-snug">Datos: modelo digital de elevación Copernicus (celdas de 90 m) vía Open-Meteo; si no responde, SRTM (30 m) vía OpenTopoData. Es un modelo de superficie global, no un relevamiento: incluye techos y copas de árboles, no capta detalles menores a ~90 m (terrazas, desniveles chicos) y en espejos de agua o zonas urbanas puede desviarse varios metros. Tomalo como orientativo.</p>`;
  if (p.incomplete) body.insertAdjacentHTML('afterbegin', '<div class="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/40 rounded-lg px-2 py-1.5 mb-2">Faltan datos de altura en parte del trazado (el servicio no respondió) y esos tramos están estimados en línea recta. Cerrá y volvé a abrir “Ver perfil” para reintentar.</div>');
  const svg = document.getElementById('profSvg');
  const cur = document.getElementById('profCur'), dot = document.getElementById('profDot'), ro = document.getElementById('profReadout');
  const move = (ev) => {
    const rect = svg.getBoundingClientRect();
    const x = (ev.clientX - rect.left) / rect.width * W;
    const d = Math.min(total, Math.max(0, (x - l) / (W - l - r) * total));
    let i = 0; while (i < p.d.length - 1 && p.d[i + 1] <= d) i++;
    if (i < p.d.length - 1 && d - p.d[i] > p.d[i + 1] - d) i++;
    cur.setAttribute('x1', pts[i][0]); cur.setAttribute('x2', pts[i][0]); cur.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', pts[i][0]); dot.setAttribute('cy', pts[i][1]); dot.setAttribute('visibility', 'visible');
    const j = Math.min(p.d.length - 1, i + 1), k = Math.max(0, i - 1);
    const run = p.d[j] - p.d[k];
    const slope = run > 0 ? (p.z[j] - p.z[k]) / run * 100 : 0;
    ro.classList.add('prof-live');   // dato medido: en blanco
    ro.textContent = `${fmtAxisLen(p.d[i], total)} · ${fmtElev(p.z[i])} · pendiente ${slope >= 0 ? '+' : '−'}${Math.abs(slope).toFixed(0)}%`;
  };
  svg.onpointerdown = (ev) => { svg.setPointerCapture?.(ev.pointerId); move(ev); };
  svg.onpointermove = move;
}
function initProfileUI() {
  document.getElementById('profileCloseBtn').onclick = closeProfile;
  document.getElementById('profileModal').onclick = (e) => { if (e.target.id === 'profileModal') closeProfile(); };
}

// ========== GPS ==========
// Mantener la pantalla encendida mientras se graba: si el iPhone la apaga, Safari suspende el GPS y queda una brecha
let wakeLock = null;
async function acquireWakeLock() {
  try {
    if (!('wakeLock' in navigator)) return false;
    if (wakeLock) return true;
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => {
      wakeLock = null;
      // si el sistema lo soltó con la app a la vista y se sigue grabando, se vuelve a pedir
      if (gpsWatchId !== null && document.visibilityState === 'visible') acquireWakeLock();
    });
    return true;
  } catch (e) { wakeLock = null; return false; }
}
function releaseWakeLock() {
  try { if (wakeLock) wakeLock.release(); } catch (e) {}
  wakeLock = null;
}
let hiddenAt = null;
document.addEventListener('visibilitychange', () => {
  const recording = gpsWatchId !== null;
  if (document.visibilityState === 'hidden') {
    hiddenAt = recording ? Date.now() : null;
    return;
  }
  if (!recording) { hiddenAt = null; return; }
  acquireWakeLock(); // el bloqueo se pierde al apagarse la pantalla: se vuelve a pedir
  if (hiddenAt && Date.now() - hiddenAt > 20000) {
    const secs = Math.round((Date.now() - hiddenAt) / 1000);
    toast({ type: 'warning', title: 'Se perdió un tramo', message: `La pantalla estuvo apagada ${secs} s y el GPS no registró puntos. Se unió con una línea recta. Mantené la pantalla encendida al grabar.`, duration: 9000 });
  }
  hiddenAt = null;
});
// Estado en vivo del recorrido (se muestra en los números flotantes de la derecha)
let gpsSoftWarned = false;   // el aviso de "señal débil" sale una vez por grabación
const gpsLive = { msg: '', speed: null, heading: null, lastFix: null, recStart: null, recMs: 0 };

function setGpsBtnState(active) {
  const gpsBtn = document.getElementById('modeTrackBtn');
  if (!gpsBtn) return;
  const on = 'w-full flex items-center gap-2 py-2 px-2 rounded-lg text-xs font-bold text-white shadow min-h-[36px]';
  const off = 'w-full flex items-center gap-2 py-2 px-2 rounded-lg text-xs font-bold text-slate-300 bg-slate-800/70 border border-slate-600/50 min-h-[36px]';
  const selected = trackMode || active;
  gpsBtn.className = selected ? on + ' bg-rose-500' : off;   // sólido: mismo rojo que los botones del recorrido
  gpsBtn.title = 'Modo recorrido';
  gpsBtn.setAttribute('aria-label', 'Modo recorrido');
  gpsBtn.disabled = false;
  gpsBtn.innerHTML = `<i id="gpsBtnIcon" data-lucide="route" class="w-4 h-4"></i> Medir recorrido`;
  lucide.createIcons();
  if (selected) {
    const idle = 'w-full flex items-center gap-2 py-2 px-2 rounded-lg text-xs font-bold text-slate-300 bg-slate-800/70 border border-slate-600/50 min-h-[36px]';
    ['modePolyBtn', 'modeLineBtn', 'modePoiBtn'].forEach(id => {
      const b = document.getElementById(id);
      if (b) b.className = idle;
    });
  }
}

// Distancia entre puntos al grabar (1 a 10.000 m), editable desde el panel de acciones de Recorrido
function stepLabel(m) { return isImp() ? `${Math.round(m * FT).toLocaleString('es-AR')} ft` : `${m.toLocaleString('es-AR')} m`; }
function syncTrackStep() {
  const i = document.getElementById('trackStep'); if (!i) return;
  const m = +settings.gpsMinStep || 3;
  if (document.activeElement === i) return;   // con el selector abierto no se toca
  const list = GPS_STEPS.includes(m) ? GPS_STEPS : GPS_STEPS.concat([m]).sort((x, y) => x - y);
  const html = list.map(v => `<option value="${v}">${stepLabel(v)}</option>`).join('');   // la misma lista que en Ajustes
  if (i.innerHTML !== html) i.innerHTML = html;
  if (i.value !== String(m)) i.value = String(m);   // Safari puede restaurar un valor viejo del formulario: manda Ajustes
}
function applyTrackStep() {
  const i = document.getElementById('trackStep'); if (!i) return;
  const m = +i.value; if (!isFinite(m) || m <= 0) { syncTrackStep(); return; }
  settings.gpsMinStep = m; saveSettings();
  try { const sel = document.getElementById('setGpsStep'); if (sel) sel.value = String(m); } catch (e) {}
  toast({ type: 'info', title: `Un punto cada ${fmtAcc(m)}`, message: '', duration: 1800 });
}
(function () {
  const i = document.getElementById('trackStep'); if (!i) return;
  i.addEventListener('change', applyTrackStep);
  syncTrackStep();
  window.addEventListener('pageshow', syncTrackStep);
  setTimeout(syncTrackStep, 600);   // después de que Safari restaure formularios
})();
function refreshTrackBar() {
  try { syncTrackStep(); } catch (e) {}
  updateModeTheme();
  updateTrackButtons();
  const saveLabel = document.getElementById('saveBtnLabel');
  if (saveLabel && !document.getElementById('saveBtn')?.dataset.editing) {
    saveLabel.textContent = trackMode ? 'Guardar recorrido' : (editingId ? 'Guardar cambios' : 'Guardar medición');
  }
  try { updateLiveBadge(); } catch (e) {}
  const place = document.getElementById('poiPlaceHeaderBtn');
  if (place) {
    place.disabled = !poiMode;
    place.className = poiMode
      ? 'text-xs font-semibold bg-amber-500 text-slate-950 border border-amber-400 rounded-md inline-flex items-center justify-center gap-1 h-8 px-2 act-btn act-poi'
      : 'text-xs font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/40 rounded-md inline-flex items-center justify-center gap-1 h-8 px-2 act-btn act-poi';
  }
}

/** Fase del recorrido: idle (sin empezar) · rec (grabando) · paused · done (detenido) */
function trackPhase() {
  if (gpsWatchId !== null) return 'rec';
  if (trackEnded) return 'done';
  return trackStarted ? 'paused' : 'idle';
}
function updateTrackButtons() {
  const pause = document.getElementById('trackPauseBtn');
  const stop = document.getElementById('trackStopBtn');
  if (!pause || !stop) return;
  const ph = trackPhase();
  const label = ph === 'paused' ? 'Reanudar' : 'Pausar';
  if (pause.dataset.state !== label) {
    pause.dataset.state = label;
    pause.innerHTML = `<i data-lucide="${ph === 'paused' ? 'play' : 'pause'}" class="w-3.5 h-3.5"></i> ${label}`;
    pause.setAttribute('aria-label', label);
    lucide.createIcons();
  }
  const active = (ph === 'rec' || ph === 'paused') && !isLocked;
  pause.disabled = !active;
  stop.disabled = !active;
}
function enterTrackMode() {
  ensureMedir();
  if (isLocked) return toast({ type: 'warning', title: 'Medición bloqueada', message: 'Entrá en Editar para modificarla.' });
  if (poiMode && trackSession()) { exitPoiMode(false); return; }   // desde POI se vuelve al recorrido en curso
  if (poiMode) exitPoiMode(false);
  setDrawingActive(false);
  trackMode = true;
  trackStarted = false; trackEnded = false;
  mode = 'line';
  setGpsBtnState(false);
  refreshTrackBar();
  updateModeTheme();
}

/** Nueva medición en modo recorrido: descarta lo grabado y empieza a grabar de cero */
async function newTrack() {
  if (points.length >= 2) {
    const ok = await confirmToast({ title: '¿Empezar un recorrido nuevo?', message: 'Se descarta el recorrido actual si no lo guardaste.', confirmLabel: 'Descartar', danger: true });
    if (!ok) return;
  }
  pulseButton('newBtn');
  clearActiveMeasurement({ keepDrawing: false });
  enterTrackMode();
  startGpsRecording();
}

/** Empieza (o reanuda) la grabación de puntos por GPS */
function startGpsRecording() {
  if (isLocked) return toast({ type: 'warning', title: 'Medición bloqueada', message: 'Entrá en Editar para modificarla.' });
  if (!trackMode) enterTrackMode();
  if (gpsWatchId !== null) return;
  if (!navigator.geolocation) {
    return toast({ type: 'error', title: 'GPS no disponible', message: 'Tu navegador no soporta geolocalización.' });
  }
  gpsLive.msg = 'Buscando señal…'; gpsLive.speed = null; gpsLive.heading = null; gpsLive.lastFix = null;
  gpsLive.recStart = Date.now();
  gpsSoftWarned = false;
  trackStarted = true; trackEnded = false;
  // al reanudar, la distancia mínima se cuenta desde el último punto grabado (parado en el lugar no se suman puntos repetidos)
  lastGpsPoint = points.length ? L.latLng(points[points.length - 1].lat, points[points.length - 1].lng) : null;
  const wakeOk = acquireWakeLock();
  setGpsBtnState(true);

  try { startUserLocationWatch(false); } catch (e) {}   // el punto azul debe estar visible mientras se graba
  gpsWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      const accuracy = pos.coords.accuracy;
      noteGpsStatus(pos.coords);
      if (accuracy > settings.gpsMaxAcc) {
        gpsLive.msg = `Esperando señal ±${fmtAcc(accuracy)}`;
        updateLiveBadge();
        return;
      }
      gpsLive.msg = `±${fmtAcc(accuracy)}`;
      const next = L.latLng(pos.coords.latitude, pos.coords.longitude);
      // El punto azul y el mapa siguen la posición aunque este fijo no genere un punto nuevo (p. ej. con distancias largas entre puntos)
      try { updateUserLocation(next.lat, next.lng, accuracy); keepUserInView(); } catch (e) {}
      // Velocidad (m/s): la del GPS si existe; si no, desplazamiento / tiempo entre fijos
      const nowT = pos.timestamp || Date.now();
      let sp = (typeof pos.coords.speed === 'number' && isFinite(pos.coords.speed)) ? pos.coords.speed : null;
      if (sp === null && gpsLive.lastFix && nowT > gpsLive.lastFix.t) {
        sp = gpsLive.lastFix.ll.distanceTo(next) / ((nowT - gpsLive.lastFix.t) / 1000);
      }
      gpsLive.speed = sp;
      gpsLive.heading = (typeof pos.coords.heading === 'number' && isFinite(pos.coords.heading) && sp !== null && sp > 0.5) ? pos.coords.heading : null;
      gpsLive.lastFix = { t: nowT, ll: next };
      if (!lastGpsPoint || lastGpsPoint.distanceTo(next) >= settings.gpsMinStep) {
        addPoint(next);
        lastGpsPoint = next;
        if (points.length === 1) map.setView(next, 18);
      }
      updateLiveBadge();
    },
    (err) => {
      if (!gpsErrorIsFatal(err)) {
        // Señal pasajera: la grabación sigue y el navegador reintenta solo; los puntos con mala precisión ya se descartan arriba
        gpsLive.msg = err && err.code === 3 ? 'Buscando señal…' : 'Señal GPS débil…';
        updateLiveBadge();
        if (!gpsSoftWarned) {
          gpsSoftWarned = true;
          toast({ type: 'warning', title: 'Señal GPS débil', message: 'Se sigue grabando; se retoma sola cuando vuelva la señal.', duration: 4000 });
        }
        return;
      }
      gpsLive.msg = 'Sin señal GPS';
      stopGpsTracking({ keepMode: true });
      toast({ type: 'error', title: 'GPS interrumpido', message: geoErrorInfo(err), duration: 9000 });
    },
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 }
  );
  refreshTrackBar();
  updateSessionButtons();

  if (points.length) {
    rebuildMarkers();
    redraw();
  }

  wakeOk.then(ok => {
    const step = fmtAcc(settings.gpsMinStep);
    const base = `Se agrega un punto cada ${step} recorridos (se descartan lecturas con error mayor a ${fmtAcc(settings.gpsMaxAcc)}). Si querés más o menos puntos: Ajustes › GPS al grabar recorridos › Distancia entre puntos.`;
    if (ok) return toast({ type: 'info', title: `Grabando: un punto cada ${step}`, message: base + ' La pantalla se mantiene encendida.', duration: 9000 });
    // No se pudo mantener la pantalla encendida: si se apaga, el GPS deja de registrar puntos
    const msg = 'Este iPhone no permite mantener la pantalla encendida desde la app. Poné Ajustes › Pantalla y brillo › Bloqueo automático en «Nunca» mientras grabás, o se perderán tramos.';
    toast({ type: 'warning', title: `Grabando: un punto cada ${step}, pero ojo con la pantalla`, message: msg, duration: 12000 });
  });
}

function stopGpsTracking(opts = {}) {
  if (gpsWatchId !== null) {
    navigator.geolocation.clearWatch(gpsWatchId);
    gpsWatchId = null;
  }
  lastGpsPoint = null;
  releaseWakeLock();
  if (gpsLive.recStart) { gpsLive.recMs += Date.now() - gpsLive.recStart; gpsLive.recStart = null; }
  gpsLive.msg = ''; gpsLive.speed = null; gpsLive.heading = null; gpsLive.lastFix = null;
  if (!opts.keepMode) trackMode = false;
  refreshTrackBar();
  setGpsBtnState(false);
  updateSessionButtons();
  updateModeTheme();
  if (points.length) {
    rebuildMarkers();
    redraw();
    if (opts.keepMode && !opts.noClose) {
      if (recLoopReady() || recLoopLoose()) offerClosePolygon();
      else if (points.length >= 3) toast({ type: 'info', title: 'Recorrido detenido', message: CLOSE_HOWTO, duration: 10000 });
    }
  }
}

// Modo sin conexión: requiere servir la app por https (o localhost) junto a sw.js
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

// Start
window.addEventListener('DOMContentLoaded', init);

document.getElementById('poiRefChk')?.addEventListener('change', (e) => { document.getElementById('poiRefBox').classList.toggle('hidden', !e.target.checked); });
