window.MV = window.MV || {}; window.MV.datos = '2026.12.25-v2-526';   // versión: debe coincidir con app.js (se controla al iniciar)
/* [datos.js] Ahorro de batería, estado del GPS, copia de seguridad, borrar todo, mosaicos guardados. Parte de la lógica principal; se carga en el orden de index.html. */
// ========== AHORRO DE BATERÍA AL GRABAR (pantalla negra automática) ==========
// Mientras se graba un recorrido y no se toca la pantalla durante un rato, una capa negra tapa todo (en pantallas OLED el negro apaga los
// píxeles). La pantalla sigue encendida para que el GPS no se corte. Se vuelve con tres toques seguidos.
let dimEl = null, dimLast = Date.now(), dimTaps = [], dimMoveT = 0;
function dimBlockers() {
  // No se oscurece con un panel o aviso que espera una respuesta
  const open = (id) => { const e = document.getElementById(id); return !!(e && !e.classList.contains('hidden')); };
  return open('settingsModal') || !!document.querySelector('#toastContainer button, body > #toastContainer button');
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

// ========== ESTADO DEL GPS (Ajustes → Brújula y GPS) ==========
let gpsPermState = '';
function refreshGpsPerm() {
  try {
    if (!navigator.permissions || !navigator.permissions.query) return;
    navigator.permissions.query({ name: 'geolocation' }).then(r => { gpsPermState = r.state; r.onchange = () => { gpsPermState = r.state; if (r.state === 'granted' && gpsStatus.err === 1) { gpsStatus.err = 0; startUserLocationWatch(true); } renderGpsStatus(); }; renderGpsStatus(); }).catch(() => {});
  } catch (e) {}
}
function renderGpsStatus() {
  const box = document.getElementById('gpsStatusBox');
  if (!box) return;
  const now = Date.now();
  const age = gpsStatus.t ? (now - gpsStatus.t) / 1000 : null;
  const fresh = age !== null && age < 15;
  let level = 'none', title = 'Sin señal', msg = 'Todavía no llegó ninguna posición.';
  if (gpsStatus.err === 1 || gpsPermState === 'denied') { title = 'Permiso rechazado'; msg = byOS('Activá la localización: Ajustes del iPhone → Privacidad → Localización, y el permiso del sitio en Safari.', GEO_STEPS()); }
  else if (fresh) {
    const a = gpsStatus.acc;
    if (a === null) { level = 'mid'; title = 'Con señal'; msg = 'El equipo no informó la precisión.'; }
    else if (a <= 10) { level = 'good'; title = 'Buena'; msg = 'Precisión suficiente para medir y marcar puntos.'; }
    else if (a <= 25) { level = 'mid'; title = 'Regular'; msg = 'Sirve para ubicarte; para medir conviene esperar a que mejore o ir a cielo abierto.'; }
    else { level = 'bad'; title = 'Mala'; msg = 'Error grande: probá a cielo abierto, lejos de edificios y árboles.'; }
  } else if (age !== null) { level = 'bad'; title = 'Señal perdida'; msg = `La última posición llegó hace ${Math.round(age)} s.`; }
  else if (gpsStatus.err === 2) { msg = byOS('El iPhone', 'El teléfono') + ' no pudo calcular la ubicación (código 2). Probá al aire libre.'; }
  else if (gpsStatus.err === 3) { msg = 'Se agotó el tiempo esperando señal (código 3). Probá al aire libre.'; }
  const permTxt = gpsPermState === 'granted' ? 'Concedido' : gpsPermState === 'denied' ? 'Rechazado' : gpsPermState === 'prompt' ? 'Pendiente (se pide al usarlo)' : 'No informado';
  const sen = compassSensor && compassSensor.h !== null && sensorFresh(compassSensor.t, 3000);
  const brujula = !sen ? (compassPerm === 'denied' ? 'Sin permiso del sensor' : 'Sin datos del sensor') : (compassSensor.acc === null ? 'Activa' : compassSensor.acc < 0 ? 'Sin calibrar' : `${compassSettle.on ? 'Asentándose' : 'Activa'} · error ±${Math.round(compassSensor.acc)}°`);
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
// v2-522: si el permiso estaba rechazado, al volver de los ajustes del teléfono se prueba de nuevo sin recargar
if (IS_ANDROID) document.addEventListener('visibilitychange', () => { if (!document.hidden && gpsStatus.err === 1 && map) { startUserLocationWatch(true); refreshGpsPerm(); } });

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
  const bs = document.getElementById('bkSummary');
  if (bs) {
    const pl = (window.MedidorPlanos && window.MedidorPlanos.count && window.MedidorPlanos.count()) || 0;
    const fo = window.MedidorFotos ? window.MedidorFotos.count() : 0;
    const parts = [[saved.length, 'medición', 'mediciones'], [pois.length, 'POI', 'POI'], [ex0.rings.length, 'anillo', 'anillos'], [ex0.routes.length, 'ruta a mano alzada', 'rutas a mano alzada'], [pl, 'plano', 'planos'], [fo, 'foto de pendientes', 'fotos de pendientes']]
      .filter(p => p[0]).map(p => p[0] + ' ' + (p[0] === 1 ? p[1] : p[2]));
    bs.textContent = parts.length ? parts.join(' · ') : 'Todavía no hay nada guardado.';
  }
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
  ['units', 'coords', 'gpsMaxAcc', 'gpsMinStep', 'satZoom', 'poiSize', 'contour', 'snapAdj', 'dimAfter', 'planoModo', 'showScale', 'showRecip', 'profSmooth', 'poiParkBox', 'poiHitoBox', 'poiGroup', 'showMira'].forEach(k => { st[k] = settings[k]; });
  const ds = getDeclOverride();
  let kinds = []; try { const a = JSON.parse(g(HIDE_KEY) || '[]'); if (Array.isArray(a)) kinds = a.filter(x => typeof x === 'string').slice(0, 20); } catch (e) {}
  return {
    settings: st,
    labels: labelMode, north: compassNorth, compassScale: compassScale > 1 ? 1.5 : 1,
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
  ['showScale', 'showRecip', 'poiParkBox', 'poiHitoBox', 'poiGroup', 'showMira'].forEach(k => { if (typeof r[k] === 'boolean') out[k] = r[k]; });
  if (r.planoModo === 'simple' || r.planoModo === 'clasico') out.planoModo = r.planoModo;
  if ([0, 30, 60, 120, 300].includes(r.dimAfter)) out.dimAfter = r.dimAfter;
  Object.assign(out, keep);
  const set = (k, v) => { try { localStorage.setItem(k, String(v)); } catch (e) {} };
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(out)); } catch (e) {}
  if (['on', 'ghost', 'off'].includes(m.labels)) set('medidor_etiquetas', m.labels);
  if (m.north === 'V' || m.north === 'M') set('medidor_norte', m.north);
  if (m.compassScale === 1 || m.compassScale === 1.5 || m.compassScale === 2) set(COMPASS_SCALE_KEY, m.compassScale);
  if (m.decl === null) { try { localStorage.removeItem(DECL_KEY); } catch (e) {} }
  else if (typeof m.decl === 'number' && Math.abs(m.decl) <= 40) set(DECL_KEY, m.decl);
  if (Array.isArray(m.hiddenKinds)) set(HIDE_KEY, JSON.stringify(m.hiddenKinds.filter(x => typeof x === 'string').slice(0, 20)));
  if (typeof m.routeApp === 'string' && Object.prototype.hasOwnProperty.call(ROUTE_APPS, m.routeApp)) set('medidor_ruta_app', m.routeApp);
  if (['dash', 'dot', 'dashdot'].includes(m.routeStyle)) set('medidor_ruta_estilo', m.routeStyle);
  if (m.layer === 'esri' || m.layer === 'osm') set('medidor_capa', m.layer);
  return stored() !== before;
}

// ---- Entrega de archivos: Descargas (automático) o elegir carpeta / medio externo (Ajustes → Mis datos) ----
async function deliverFile(blob, name) {
  if (settings.exportDest === 'ask') {
    if (window.showSaveFilePicker) {   // Chrome/Edge (computadora y Android): selector de carpeta
      try {
        const ext = (name.match(/\.[a-z0-9]+$/i) || ['.bin'])[0];
        const h = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: 'Archivo', accept: { [blob.type || 'application/octet-stream']: [ext] } }] });
        const w = await h.createWritable(); await w.write(blob); await w.close();
        return 'picked';
      } catch (e) { if (e && e.name === 'AbortError') return 'cancel'; }
    }
    if (navigator.canShare && navigator.share) {   // iPhone: hoja de compartir → «Guardar en Archivos» (cualquier carpeta, USB, iCloud…)
      let file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
      if (!navigator.canShare({ files: [file] })) file = new File([blob], name, { type: 'application/octet-stream' });
      if (navigator.canShare({ files: [file] })) {
        const go = await confirmToast({ title: 'Elegí dónde guardarlo', message: 'Se abre la hoja de compartir: tocá «Guardar en Archivos» para elegir la carpeta, un disco o pendrive, o la nube.', confirmLabel: 'Elegir dónde' });
        if (!go) return 'cancel';
        try { await navigator.share({ files: [file], title: name }); return 'shared'; }
        catch (e) { if (e && e.name === 'AbortError') return 'cancel'; }
      }
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return 'download';
}
const DL_HINT = byOS(' Queda en la carpeta Descargas (iPhone: Archivos › Descargas).', ' Queda en la carpeta Descargas del teléfono.');
const whereTxt = (how) => how === 'download' ? DL_HINT : how === 'picked' ? ' Guardado donde elegiste.' : '';

const poiForExport = (p) => ({ ...p, active: typeof p.ref === 'number' && settings.elevRefId === p.id, elev: (typeof p.elev === 'number' && p.elevAt === elevStamp(p)) ? p.elev : null });
async function exportBackup(opts) {
  const full = !!(opts && opts.full === true);
  const ex = extraData();
  if (!full && !saved.length && !pois.length && !ex.rings.length && !ex.routes.length) {
    toast({ type: 'warning', title: 'Nada para exportar', message: 'Todavía no hay mediciones, POI, anillos ni rutas guardados.' });
    return false;
  }
  const fmt = full ? 'geojson' : getBackupFmt();
  const poiData = pois.map(poiForExport);
  const incSet = full, incPl = full && !!(window.MedidorPlanos && window.MedidorPlanos.count());   // ajustes y planos solo viajan en la copia completa
  const incFo = full && !!(window.MedidorFotos && window.MedidorFotos.count());
  let planosN = 0, fotosN = 0;
  if (incSet || incPl || incFo) {
    ex.meta = { app: APP_VERSION, exportedAt: new Date().toISOString() };
    if (incSet) ex.meta.ajustes = settingsSnapshot();
    if (incPl) {
      try { const pl = await window.MedidorPlanos.exportAll(); ex.meta.planos = pl; planosN = (pl.planos || []).length; }
      catch (e) { toast({ type: 'error', title: 'No se pudieron incluir los planos', message: 'La copia sigue sin ellos.' }); }
    }
    if (incFo) {
      try { const fo = await window.MedidorFotos.exportAll(); ex.meta.fotos = fo; fotosN = fo.fotos.length; }
      catch (e) { toast({ type: 'error', title: 'No se pudieron incluir las fotos de pendientes', message: 'La copia sigue sin ellas.' }); }
    }
  }
  const out = buildBackup(fmt, saved, poiData, ex);
  const blob = new Blob([out.text], { type: out.mime });
  const how = await deliverFile(blob, `mediciones_${Date.now()}.${out.ext}`);
  if (how === 'cancel') { toast({ type: 'info', title: 'Copia no guardada', message: 'Cancelaste el guardado.' }); return false; }
  try { localStorage.setItem(LAST_BACKUP_KEY, String(Date.now())); } catch (e) {}
  updateBackupInfo();
  const msg0 = `${saved.length} medición(es) y ${pois.length} POI` + extraText(ex) + ' exportados.' + (incSet ? ' Con ajustes.' : '') + (planosN ? ` Con ${planosN} plano(s).` : '') + (fotosN ? ` Con ${fotosN} foto(s) de pendientes.` : '');
  toast({ type: 'success', title: 'Exportado (' + BACKUP_FORMATS[fmt].label + ')', message: msg0 + whereTxt(how), duration: 6000 });
  return true;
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
  const out = ['999', 'MEDIDOR UTM zona=' + zone + ' hemisferio=' + (south ? 'S' : 'N'), '0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'TABLES',
    '0', 'TABLE', '2', 'LTYPE', '70', '1', '0', 'LTYPE', '2', 'CONTINUOUS', '70', '0', '3', 'Solid line', '72', '65', '73', '0', '40', '0.0', '0', 'ENDTAB',
    '0', 'TABLE', '2', 'LAYER', '70', String(layers.length)];
  layers.forEach(l => out.push('0', 'LAYER', '2', l[0], '70', '0', '62', String(l[1]), '6', 'CONTINUOUS'));
  out.push('0', 'ENDTAB', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES', ...ents, '0', 'ENDSEC', '0', 'EOF');
  return { text: out.join('\r\n') + '\r\n', zone, south };
}
async function exportDxf() {
  const polys = saved.filter(s => s.mode === 'polygon' && Array.isArray(s.points) && s.points.length >= 3);
  if (!polys.length) { toast({ type: 'warning', title: 'Sin superficies', message: 'Todavía no hay mediciones de superficie guardadas para exportar.' }); return; }
  const out = buildDxf(polys);
  const blob = new Blob([out.text], { type: 'application/dxf' });
  const how = await deliverFile(blob, `superficies_UTM${out.zone}${out.south ? 'S' : 'N'}_${Date.now()}.dxf`);
  if (how === 'cancel') return;
  toast({ type: 'success', title: 'Exportado a CAD (DXF)', message: `${polys.length} superficie(s) en UTM zona ${out.zone}${out.south ? ' Sur' : ' Norte'} (WGS84), en metros.` + whereTxt(how), duration: 6000 });
}
document.getElementById('exportDxfBtn').onclick = exportDxf;

// Planos superpuestos: copia aparte (JSON con las imágenes dentro)
async function exportPlanos() {
  const P = window.MedidorPlanos;
  if (!P || !P.count()) { toast({ type: 'info', title: 'Sin planos', message: 'Todavía no guardaste planos superpuestos.' }); return; }
  try {
    const obj = await P.exportAll();
    const blob = new Blob([JSON.stringify(obj)], { type: 'application/json' });
    const how = await deliverFile(blob, `planos_${Date.now()}.json`);
    if (how === 'cancel') return;
    toast({ type: 'success', title: 'Planos exportados', message: `${obj.planos.length} plano(s) con sus imágenes. Se importan con «Importar planos superpuestos».` + whereTxt(how), duration: 6000 });
  } catch (e) { toast({ type: 'error', title: 'No se pudieron exportar los planos', message: 'Probá de nuevo.' }); }
}
async function importPlanos(text) {
  try {
    const rr = await window.MedidorPlanos.importAll(JSON.parse(text));
    if (!rr.added && !rr.dupes) throw new Error('vacío');
    toast({ type: rr.bad ? 'warning' : 'success', title: 'Planos importados', duration: 5000, message: `${rr.added} plano(s) importado(s)` + (rr.dupes ? `, ${rr.dupes} ya existía(n)` : '') + (rr.bad ? `, ${rr.bad} inválido(s)` : '') + '.' });
  } catch (e) { toast({ type: 'error', title: 'Error al importar planos', message: 'El archivo no es una copia de planos válida.' }); }
}

// Fotos de Pendientes y ángulos: copia aparte (JSON con las imágenes dentro)
async function exportFotos() {
  const F = window.MedidorFotos;
  if (!F || !F.count()) { toast({ type: 'info', title: 'Sin fotos', message: 'Todavía no sacaste fotos con la herramienta Pendientes.' }); return; }
  try {
    const obj = await F.exportAll();
    const how = await deliverFile(new Blob([JSON.stringify(obj)], { type: 'application/json' }), `pendientes_${Date.now()}.json`);
    if (how === 'cancel') return;
    toast({ type: 'success', title: 'Fotos exportadas', message: `${obj.fotos.length} foto(s) de pendientes con sus datos. Se importan con «Importar fotos de pendientes».` + whereTxt(how), duration: 6000 });
  } catch (e) { toast({ type: 'error', title: 'No se pudieron exportar las fotos', message: 'Probá de nuevo.' }); }
}
const fotosOmit = (r) => [r.dupes ? `${r.dupes} foto(s) ya existente(s)` : '', r.bad ? `${r.bad} foto(s) inválida(s)` : '', r.full ? `${r.full} foto(s) que no entran en la lista (máximo 100)` : ''].filter(Boolean);
async function importFotos(text) {
  try {
    const r = await window.MedidorFotos.importAll(JSON.parse(text)), om = fotosOmit(r);
    if (!r.added && !r.dupes && !r.full) throw new Error('vacío');
    toast({ type: r.bad || r.full || r.lost ? 'warning' : 'success', title: 'Fotos importadas', duration: 6000, message: `${r.added} foto(s) importada(s).` + (om.length ? ` Omitidas: ${om.join(', ')}.` : '') + (r.lost ? ' No se pudieron guardar en el teléfono: puede faltar espacio.' : '') });
  } catch (e) { toast({ type: 'error', title: 'Error al importar fotos', message: 'El archivo no es una copia de fotos de pendientes válida.' }); }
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
async function applyBackupModel(model, opts) {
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
      ...(typeof p.ref === 'number' ? { ref: p.ref } : {}),
      ...(p.park === true && typeof p.ref !== 'number' ? { park: true, ...(typeof p.car === 'boolean' ? { car: p.car } : {}) } : {})
    });
    if (p.active && typeof p.ref === 'number') activeHitoId = pois[pois.length - 1].id;
    poiCount++;
  });
  const rr = model.rings && model.rings.length && window.MedidorAnillos ? window.MedidorAnillos.add(model.rings) : { added: 0, dupes: 0 };
  const rt = model.routes && model.routes.length && window.MedidorRutas ? window.MedidorRutas.add(model.routes) : { added: 0, dupes: 0 };
  const meta = !(opts && opts.skipExtras) && model.meta && typeof model.meta === 'object' ? model.meta : null;
  if (!count && !poiCount && !dupM && !model.dupPre && !dupes && !rr.added && !rr.dupes && !rt.added && !rt.dupes && !meta) throw new Error('Sin geometrías válidas');
  if (count) { persist(); renderSaved(); refreshLockedLayers(); }
  if (poiCount) {
    persistPois(); renderPois();
    // Si el respaldo trae un hito de altitud y no hay otro activo, se vuelve a calibrar con él
    const hito = !settings.elevRefId && ((activeHitoId && pois.find(q => q.id === activeHitoId)) || pois.filter(q => typeof q.ref === 'number').pop());
    if (hito) applyHito(hito).catch(() => {});
  }
  const omitted = [];
  if (model.holes) omitted.push(`${model.holes} polígono(s) con huecos`);
  if (model.invalid) omitted.push(`${model.invalid} geometría(s) inválida(s) o no soportada(s)`);
  if (dupes) omitted.push(`${dupes} POI ya existente(s)`);
  if (dupM || model.dupPre) omitted.push(`${dupM + (model.dupPre || 0)} medición(es) ya existente(s)`);
  if (model.open) omitted.push(`${model.open} polilínea(s) abierta(s)`);
  if (rr.dupes) omitted.push(`${rr.dupes} anillo(s) ya existente(s)`);
  if (rt.dupes) omitted.push(`${rt.dupes} ruta(s) ya existente(s)`);
  let planosTxt = '', fotosTxt = '', setChanged = false;
  if (meta && meta.planos && window.MedidorPlanos) {
    try { const pr = await window.MedidorPlanos.importAll(meta.planos); planosTxt = `${pr.added} plano(s)`; if (pr.dupes) omitted.push(`${pr.dupes} plano(s) ya existente(s)`); if (pr.bad) omitted.push(`${pr.bad} plano(s) inválido(s)`); }
    catch (e) { omitted.push('planos (no se pudieron leer)'); }
  }
  if (meta && meta.fotos && window.MedidorFotos) {
    try { const fr = await window.MedidorFotos.importAll(meta.fotos); fotosTxt = fr.added ? `${fr.added} foto(s) de pendientes` : ''; omitted.push(...fotosOmit(fr)); if (fr.lost) omitted.push('fotos que no se pudieron guardar por falta de espacio'); }
    catch (e) { omitted.push('fotos de pendientes (no se pudieron leer)'); }
  }
  if (meta && meta.ajustes) setChanged = applySettingsSnapshot(meta.ajustes);
  const exAdded = [rr.added ? `${rr.added} anillo(s)` : '', rt.added ? `${rt.added} ruta(s)` : '', planosTxt, fotosTxt, setChanged ? 'ajustes' : ''].filter(Boolean);
  toast({
    type: omitted.length ? 'warning' : 'success',
    title: 'Importado',
    duration: omitted.length ? 8000 : 3500,
    message: `${count} medición(es) y ${poiCount} POI` + (exAdded.length ? ', ' + exAdded.join(', ') : '') + ' importados.' + (omitted.length ? ` Omitidos: ${omitted.join(', ')}.` : '') + (setChanged ? ' Reiniciando para aplicar ajustes…' : '')
  });
  if (setChanged) setTimeout(() => location.reload(), 1600);
}
// ---- Importar superficies desde CAD (DXF): polilíneas cerradas en UTM (POLYLINE y LWPOLYLINE) ----
function parseDxf(text) {
  const t = text.split(/\r?\n/), G = [];
  for (let i = 0; i + 1 < t.length; i += 2) G.push([parseInt(t[i], 10), t[i + 1].trim()]);
  let zone = null, south = null, sec = '', i = 0;
  const layerCol = {}, polys = [], labels = {};
  G.forEach(g => { if (g[0] === 999) { const m = /zona=(\d+)\s+hemisferio=([NS])/i.exec(g[1]); if (m && +m[1] >= 1 && +m[1] <= 60) { zone = +m[1]; south = m[2].toUpperCase() === 'S'; } } });
  while (i < G.length && polys.length < 3000) {
    const c = G[i][0], v = G[i][1];
    if (c === 0 && v === 'SECTION') { sec = G[i + 1] ? G[i + 1][1] : ''; i += 2; continue; }
    if (c === 0 && v === 'ENDSEC') { sec = ''; i++; continue; }
    if (sec === 'TABLES' && c === 0 && v === 'LAYER') {
      let n = '', col = 7; i++;
      while (i < G.length && G[i][0] !== 0) { if (G[i][0] === 2) n = G[i][1]; if (G[i][0] === 62) col = Math.abs(parseInt(G[i][1], 10)) || 7; i++; }
      layerCol[n] = col; continue;
    }
    if (sec === 'ENTITIES' && c === 0) {
      if (v === 'POLYLINE') {
        let layer = '', flag = 0; i++;
        while (i < G.length && G[i][0] !== 0) { if (G[i][0] === 8) layer = G[i][1]; if (G[i][0] === 70) flag = parseInt(G[i][1], 10) || 0; i++; }
        const pts = [];
        while (i < G.length && G[i][0] === 0 && G[i][1] === 'VERTEX' && pts.length < 5000) {
          let x = NaN, y = NaN; i++;
          while (i < G.length && G[i][0] !== 0) { if (G[i][0] === 10) x = parseFloat(G[i][1]); if (G[i][0] === 20) y = parseFloat(G[i][1]); i++; }
          if (isFinite(x) && isFinite(y)) pts.push([x, y]);
        }
        polys.push({ layer, flag, pts }); continue;
      }
      if (v === 'LWPOLYLINE') {
        let layer = '', flag = 0, x = NaN; const pts = []; i++;
        while (i < G.length && G[i][0] !== 0) {
          const k = G[i][0];
          if (k === 8) layer = G[i][1]; else if (k === 70) flag = parseInt(G[i][1], 10) || 0;
          else if (k === 10) x = parseFloat(G[i][1]);
          else if (k === 20) { const y = parseFloat(G[i][1]); if (isFinite(x) && isFinite(y) && pts.length < 5000) pts.push([x, y]); x = NaN; }
          i++;
        }
        polys.push({ layer, flag, pts }); continue;
      }
      if (v === 'TEXT') {
        let layer = '', lab = ''; i++;
        while (i < G.length && G[i][0] !== 0) { if (G[i][0] === 8) layer = G[i][1]; if (G[i][0] === 1) lab = G[i][1]; i++; }
        if (lab && !labels[layer]) labels[layer] = lab; continue;
      }
    }
    i++;
  }
  return { zone, south, polys, layerCol, labels };
}
async function importDxf(text) {
  let P = null; try { P = parseDxf(text); } catch (e) {}
  if (!P || !P.polys.length) { toast({ type: 'error', title: 'No se pudo importar el DXF', message: 'No encontré polilíneas en el archivo. Tiene que ser un DXF con superficies cerradas (como el que exporta la app).' }); return; }
  let zone = P.zone, south = P.south;
  if (zone == null) {
    const c = map.getCenter();
    zone = Math.min(60, Math.max(1, Math.floor((c.lng + 180) / 6) + 1)); south = c.lat < 0;
    const go = await confirmToast({ title: 'El archivo no indica su zona UTM', message: `Se asume la zona ${zone} ${south ? 'Sur' : 'Norte'} (WGS84), la del mapa ahora. Si no es la correcta, las superficies caerían en otro lugar. ¿Importar?`, confirmLabel: 'Importar' });
    if (!go) return;
  }
  const ACI = { 1: '#ef4444', 2: '#facc15', 3: '#22c55e', 4: '#06b6d4', 5: '#3b82f6', 6: '#d946ef', 7: '#f5f5f5', 30: '#f97316' };
  const measures = []; let invalid = 0, open = 0, dupPre = 0;
  const near = (a, b) => Math.abs(a.lat - b.lat) < 6e-7 && Math.abs(a.lng - b.lng) < 6e-7;
  P.polys.forEach(pl => {
    let pts = pl.pts.slice();
    const closed = (pl.flag & 1) || (pts.length > 3 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-6);
    if (!closed) { open++; return; }
    if (pts.length > 3 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-6) pts.pop();
    if (pts.length < 3 || pts.some(p => p[0] < 100000 || p[0] > 900000 || p[1] < 0 || p[1] > 10000000)) { invalid++; return; }
    const ll = pts.map(p => { const r = fromUTM(zone, south, p[0], p[1]); return { lat: +r.lat.toFixed(8), lng: +r.lng.toFixed(8) }; });
    if (saved.some(s => s.mode === 'polygon' && s.points.length === ll.length && s.points.every((q, k) => near(q, ll[k])))) { dupPre++; return; }
    const lab = P.labels[pl.layer], m = lab && /^(.*) - [\d.,]+ m2$/.exec(lab);
    const name = ((m ? m[1] : pl.layer) || 'Superficie').trim().slice(0, 60);
    measures.push({ name, note: '', mode: 'polygon', color: ACI[P.layerCol[pl.layer]] || '#f59e0b', points: ll });
  });
  await applyBackupModel({ measures, pois: [], rings: [], routes: [], invalid, open, dupPre });
}

// Un importador por opción (mismas cinco que se exportan): full · parts · dxf · planos · fotos
function importFrom(kind) {
  return (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 200 * 1048576) { toast({ type: 'error', title: 'Archivo demasiado grande', message: 'El límite es 200 MB.' }); return; }   // v2-504: antes 25; las copias con planos y fotos pueden ser mucho más grandes
    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        const text = String(ev.target.result || '').replace(/^﻿/, '');
        const isPlanos = /^\s*\{/.test(text.slice(0, 200)) && text.slice(0, 400).includes('medidor-planos');
        const isFotos = /^\s*\{/.test(text.slice(0, 200)) && text.slice(0, 400).includes('medidor-fotos');
        if (kind === 'fotos') {
          if (!isFotos) { toast({ type: 'error', title: 'No es una copia de fotos', message: 'Elegí el archivo que se exportó con «Solo fotos de pendientes».' }); return; }
          await importFotos(text); return;
        }
        if (isFotos) { toast({ type: 'error', title: 'Es una copia de fotos de pendientes', message: 'Importala con la opción «Solo fotos de pendientes».' }); return; }
        if (kind === 'planos') {
          if (!isPlanos) { toast({ type: 'error', title: 'No es una copia de planos', message: 'Elegí el archivo que se exportó con «Solo planos superpuestos».' }); return; }
          await importPlanos(text); return;
        }
        if (isPlanos) { toast({ type: 'error', title: 'Es una copia de planos', message: 'Importala con la opción «Solo planos».' }); return; }
        if (kind === 'dxf') { await importDxf(text); return; }
        const fmt = detectBackupFormat(file.name, text);
        if (!fmt) throw new Error('Formato no reconocido');
        if (kind === 'full' && fmt !== 'geojson') { toast({ type: 'error', title: 'No es una copia completa', message: 'La copia completa es un archivo GeoJSON. Para KML o GPX usá «Copia por partes».' }); return; }
        await applyBackupModel(parseBackup(fmt, text), kind === 'parts' ? { skipExtras: true } : null);
      } catch (err) {
        toast({ type: 'error', title: 'Error al importar', message: kind === 'full' ? 'Verificá que sea una copia completa GeoJSON válida.' : 'Verificá que sea un archivo GeoJSON, KML o GPX válido con mediciones o POI.' });
      }
    };
    reader.readAsText(file);
  };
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
    await exportBackup();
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

// ========== BORRAR TODO (volver a cero) ==========
function wipeOpen() {
  const ex = extraData(), pl = window.MedidorPlanos ? window.MedidorPlanos.count() : 0, fo = window.MedidorFotos ? window.MedidorFotos.count() : 0;
  document.getElementById('wipeCount').innerHTML = `Hoy hay: <b>${saved.length}</b> medición(es), <b>${pois.length}</b> POI, <b>${ex.rings.length}</b> anillo(s), <b>${ex.routes.length}</b> ruta(s), <b>${pl}</b> plano(s) y <b>${fo}</b> foto(s) de pendientes.`;
  try { document.querySelectorAll('#toastContainer .toast').forEach(t => dismissToast(t)); } catch (e) {}   // que ningún aviso tape los botones
  wipeView(1);
  document.getElementById('wipeModal').classList.remove('hidden');
}
function wipeView(n, withCopy) {
  document.getElementById('wipeV1').classList.toggle('hidden', n !== 1);
  document.getElementById('wipeV2').classList.toggle('hidden', n !== 2);
  const inp = document.getElementById('wipeInput'), go = document.getElementById('wipeGo');
  inp.value = ''; document.getElementById('wipeTypeBox').classList.toggle('hidden', !!withCopy);
  document.getElementById('wipeWarn').innerHTML = withCopy
    ? '<b>Copia lista.</b> Ahora se borra todo de la app. Para recuperarlo hay que importar esa copia.'
    : '<b>No se podrá recuperar absolutamente nada</b> de lo que hoy hay en la app: ni mediciones, ni POI, ni planos, ni fotos, ni ajustes. No hay forma de deshacerlo.';
  go.disabled = !withCopy; go.dataset.copy = withCopy ? '1' : '';
}
async function wipeEverything() {
  if (navPoi) stopNav();
  try { if (inspectItem || inspectPoi) hideMeasurementInfo(); } catch (e) {}
  saved.slice().forEach(m => removeLockedLayer(m.id));
  saved = []; pois = []; poiSession = []; poiSessionRedo = []; editingId = null;
  try { if (window.MedidorAnillos) window.MedidorAnillos.clear(); if (window.MedidorRutas) window.MedidorRutas.clear(); } catch (e) {}
  settings = { ...DEFAULT_SETTINGS };
  try { Object.keys(localStorage).filter(k => k.indexOf('medidor_') === 0 && k !== 'medidor_aviso_legal').forEach(k => localStorage.removeItem(k)); } catch (e) {}
  try { sessionStorage.clear(); } catch (e) {}
  try { await Promise.race([new Promise(r => { const q = indexedDB.deleteDatabase('medidor_fotos_db'); q.onsuccess = q.onerror = q.onblocked = () => r(); }), new Promise(r => setTimeout(r, 1500))]); } catch (e) {}
  try { await Promise.race([new Promise(r => { const q = indexedDB.deleteDatabase('medidor_planos_db'); q.onsuccess = q.onerror = q.onblocked = () => r(); }), new Promise(r => setTimeout(r, 1500))]); } catch (e) {}
  try { for (const k of Object.keys(TILE_KINDS)) await caches.delete(TILE_KINDS[k].name); } catch (e) {}
  document.getElementById('wipeModal').classList.add('hidden');
  toast({ type: 'success', title: 'Todo borrado', message: 'La app vuelve a empezar de cero…', duration: 2500 });
  setTimeout(() => location.reload(), 1200);
}
document.getElementById('dataWipeBtn').onclick = wipeOpen;
document.getElementById('wipeCancel1').onclick = document.getElementById('wipeCancel2').onclick = () => document.getElementById('wipeModal').classList.add('hidden');
document.getElementById('wipeNoCopy').onclick = () => wipeView(2, false);
document.getElementById('wipeInput').oninput = (e) => { document.getElementById('wipeGo').disabled = e.target.value.trim().toUpperCase() !== 'BORRAR'; };
document.getElementById('wipeCopy').onclick = async () => {
  const btn = document.getElementById('wipeCopy'); btn.disabled = true;
  document.getElementById('wipeModal').classList.add('hidden');   // deja ver los avisos del guardado
  let ok = false;
  try { ok = await exportBackup({ full: true }); } catch (e) { ok = false; }
  btn.disabled = false;
  if (ok) { wipeView(2, true); document.getElementById('wipeModal').classList.remove('hidden'); }
  else document.getElementById('wipeModal').classList.remove('hidden');
};
document.getElementById('wipeGo').onclick = () => { if (!document.getElementById('wipeGo').disabled) wipeEverything(); };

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
/* v2-514: aviso del tope de mapas guardados. El service worker descarta solo los primeros mosaicos que se bajaron cuando se pasa el tope; acá se lo cuenta, una vez al llegar al 90 % y otra al llenarse.
   Si después se borran y baja del 80 %, vuelve a avisar en la próxima vuelta. */
const TILE_WARN_KEY = 'medidor_aviso_mapas';
const tileStage = (n, max) => n >= max ? 2 : n >= max * 0.9 ? 1 : 0;
async function checkTileLimit() {
  if (!('caches' in window) || document.hidden || navPoi || gpsWatchId !== null || document.body.classList.contains('map-busy') || document.querySelector('#toastContainer .toast-act') || !document.getElementById('settingsModal').classList.contains('hidden')) return;   // se espera a que el mapa esté despejado
  let told = {}; try { told = JSON.parse(localStorage.getItem(TILE_WARN_KEY) || '{}') || {}; } catch (e) {}
  const near = [], full = [];
  try {
    for (const k of Object.keys(TILE_KINDS)) {
      const t = TILE_KINDS[k], n = await tileCount(t.name), st = tileStage(n, t.max);
      if (n < t.max * 0.8) delete told[k];
      if (st > (told[k] || 0)) { (st === 2 ? full : near).push(t.label); told[k] = st; }
    }
  } catch (e) { return; }
  try { localStorage.setItem(TILE_WARN_KEY, JSON.stringify(told)); } catch (e) {}
  if (!near.length && !full.length) return;
  const y = (a) => a.length > 1 ? a.slice(0, -1).join(', ') + ' y ' + a[a.length - 1] : a[0];
  toast({
    type: 'info', title: full.length ? 'Mapas guardados: tope alcanzado' : 'Mapas guardados: casi al tope',
    message: (full.length ? `${y(full)}: al bajar zonas nuevas, se van reemplazando las que se bajaron primero. ` : '') + (near.length ? `${y(near)}: pasó el 90 % del tope. Cuando se llene, se van a ir reemplazando las zonas que se bajaron primero. ` : '') + 'Si vas a un lugar sin señal, antes recorrelo en el mapa con internet. Tus mediciones y POI no se tocan.',
    actions: [{ label: 'Ver mapas guardados', icon: 'map', onClick: () => { openSettings(); const d = document.getElementById('setAcc5'); if (d) { d.open = true; setTimeout(() => document.getElementById('tileInfoSat').scrollIntoView({ block: 'center' }), 350); } } }, { label: 'Entendido', style: 'secondary' }]
  });
}
setTimeout(checkTileLimit, 25000); setInterval(checkTileLimit, 180000);
async function refreshTileInfo() {
  for (const k of Object.keys(TILE_KINDS)) {
    const t = TILE_KINDS[k], el = document.getElementById(t.info), btn = document.getElementById(t.btn);
    if (!el) continue;
    try {
      if (!('caches' in window)) { el.textContent = 'Este navegador no permite caché de mosaicos.'; if (btn) btn.disabled = true; continue; }
      const n = await tileCount(t.name);
      el.textContent = `${t.label}: ${n ? n + ' mosaico(s) guardado(s)' : 'sin mosaicos guardados'} (tope ${t.max}).${['', ' Casi al tope.', ' Tope alcanzado: al bajar zonas nuevas se reemplazan las que se bajaron primero.'][tileStage(n, t.max)]}`;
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

/* ===== v2-508: SELECCIÓN MÚLTIPLE. Una lista por vez: «Seleccionar» pone círculos a la izquierda, tocar un renglón lo elige, y abajo quedan Compartir, Copia, Ocultar y Borrar para lo elegido.
   Funciona igual en las ocho listas: cada una solo dice cómo se llama lo suyo, cómo se exporta y cómo se quita. ===== */
/** Repone lo quitado en el lugar que tenía (old = lista de antes, now = la actual), sin tocar lo que haya cambiado después */
function MVrestore(old, now, ids) { return old.filter(x => ids.indexOf(x.id) >= 0 || now.indexOf(x) >= 0).concat(now.filter(x => old.indexOf(x) < 0)); }
(function () {
  const $ = (id) => document.getElementById(id);
  const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const IC = {
    share: svg('<path d="M12 15V3M8 7l4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/>'),
    copy: svg('<path d="M12 3v12M8 11l4 4 4-4M5 15v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/>'),
    del: svg('<path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1L5 6M10 11v6M14 11v6"/>'),
    back: svg('<path d="M15 5l-7 7 7 7"/>')
  };
  // [singular, plural, femenino]
  const N = { polygon: ['superficie', 'superficies', 1], line: ['distancia', 'distancias', 1], track: ['recorrido', 'recorridos', 0], poi: ['POI', 'POI', 0], hito: ['hito de altitud', 'hitos de altitud', 0], free: ['ruta', 'rutas', 1], ring: ['anillo', 'anillos', 0], plano: ['plano', 'planos', 0], foto: ['foto', 'fotos', 1] };
  const none = { saved: [], pois: [], ex: {} };
  const LISTS = [
    { root: 'savedDrawer', panel: 'savedDrawerPanel', box: 'savedList', find: 'savedSearch', kind: () => savedKind, geo: (ids) => ({ ...none, saved: saved.filter(s => ids.includes(s.id)) }), name: (id) => (saved.find(s => s.id === id) || {}).name, remove: removeSaved,
      isHidden: (id) => (saved.find(s => s.id === id) || {}).visible === false, setHidden: (ids, v) => { saved.forEach(s => { if (!ids.includes(s.id) || (s.visible === false) === v) return; s.visible = !v; if (v) removeLockedLayer(s.id); else addLockedLayer(s); }); persist(); renderSaved(); } },
    { root: 'poiDrawer', panel: 'poiDrawerPanel', box: 'poiList', find: 'poiSearch', kind: () => poiListKind, geo: (ids) => ({ ...none, pois: pois.filter(p => ids.includes(p.id)).map(poiForExport) }), name: (id) => (pois.find(p => p.id === id) || {}).name, remove: removePois,
      isHidden: (id) => (pois.find(p => p.id === id) || {}).visible === false, setHidden: (ids, v) => { pois.forEach(p => { if (ids.includes(p.id)) p.visible = !v; }); persistPois(); renderPois(); renderPoiList(); } },
    { root: 'freeList', box: 'freeItems', find: 'freeSearch', kind: () => 'free', geo: (ids) => ({ ...none, ex: { routes: MedidorRutas.list(ids) } }), remove: (ids) => MedidorRutas.remove(ids), isHidden: (id) => MedidorRutas.isHidden(id), setHidden: (ids, v) => MedidorRutas.setHidden(ids, v) },
    { root: 'ringList', box: 'ringItems', find: 'ringSearch', kind: () => 'ring', geo: (ids) => ({ ...none, ex: { rings: MedidorAnillos.list(ids) } }), remove: (ids) => MedidorAnillos.remove(ids), isHidden: (id) => MedidorAnillos.isHidden(id), setHidden: (ids, v) => MedidorAnillos.setHidden(ids, v) },
    { root: 'planoList', box: 'planoItems', find: 'planoSearch', kind: () => 'plano', json: (ids) => MedidorPlanos.exportAll(ids), remove: (ids) => MedidorPlanos.remove(ids), isHidden: (id) => MedidorPlanos.isHidden(id), setHidden: (ids, v) => MedidorPlanos.setHidden(ids, v) },
    { root: 'fotoList', box: 'fotoItems', find: 'fotoSearch', kind: () => 'foto', json: (ids) => MedidorFotos.exportAll(ids), remove: (ids) => MedidorFotos.remove(ids) }
  ];
  function removeSaved(ids) {
    const old = saved, gone = saved.filter(s => ids.includes(s.id));
    gone.forEach(it => { removeLockedLayer(it.id); if (navPoi && navPoi.id === 'm:' + it.id) stopNav(); if (inspectItem && inspectItem.id === it.id) hideMeasurementInfo(); if (editingId === it.id) editingId = null; });
    saved = saved.filter(s => !ids.includes(s.id)); persist(); renderSaved();
    return () => { saved = MVrestore(old, saved, ids); persist(); gone.forEach(it => { if (it.visible !== false) addLockedLayer(it); }); renderSaved(); };
  }
  function removePois(ids) {
    const old = pois, cal = ids.includes(settings.elevRefId) ? { elevOffset: settings.elevOffset, elevRefId: settings.elevRefId } : null;
    if (inspectPoi && ids.includes(inspectPoi.id)) hideMeasurementInfo();
    if (navPoi && ids.includes(navPoi.id)) stopNav();
    pois = pois.filter(p => !ids.includes(p.id)); if (cal) clearElevCalibration();
    persistPois(); renderPois(); renderPoiList();
    return () => { pois = MVrestore(old, pois, ids); if (cal) { Object.assign(settings, cal); saveSettings(); try { refreshOpenElev(); } catch (e) {} } persistPois(); renderPois(); renderPoiList(); };
  }
  const slug = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40).toLowerCase();
  function fileName(Li, ids, ext) {
    const k = N[Li.kind()], one = ids.length === 1 ? slug(nameOf(Li, ids[0])) : '', d = new Date(), z = (n) => String(n).padStart(2, '0');
    return (one || slug(ids.length === 1 ? k[0] : k[1]) + '-' + ids.length) + '_' + d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + '.' + ext;
  }
  /** Hoja de compartir del teléfono; donde no hay, o si no acepta el archivo, descarga */
  async function shareFile(text, mime, name) {
    if (navigator.share && navigator.canShare && matchMedia('(pointer: coarse)').matches) {
      let f = new File([text], name, { type: mime }); if (!navigator.canShare({ files: [f] })) f = new File([text], name, { type: 'application/octet-stream' });
      if (navigator.canShare({ files: [f] })) { try { await navigator.share({ files: [f] }); return 'shared'; } catch (e) { if (e && e.name === 'AbortError') return 'cancel'; } }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: mime })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    return 'download';
  }
  const cardOf = (Li, id) => [...$(Li.box).children].find(c => c.dataset && c.dataset.sid === String(id));
  function nameOf(Li, id) { const n = Li.name && Li.name(id); if (n) return n; const c = cardOf(Li, id), e = c && c.querySelector('[data-nm]'); return e ? e.textContent : ''; }

  LISTS.forEach(Li => {
    const root = $(Li.root), panel = $(Li.panel || Li.root), box = $(Li.box); if (!root || !box) return;
    let sel = null, menu = false, ids = [];   // sel = Set de id elegidos (null = modo normal); ids = los que muestra la lista, en orden
    // botón «Seleccionar», a la derecha del buscador
    const sw = $(Li.find).parentElement, row = document.createElement('div'); row.className = 'sel-row'; sw.before(row); row.appendChild(sw);
    const go = document.createElement('button'); go.type = 'button'; go.className = 'sel-go'; go.textContent = 'Seleccionar'; row.appendChild(go);
    const head = document.createElement('div'); head.className = 'sel-head'; head.innerHTML = '<b aria-live="polite"></b><button type="button" data-a="all"></button><button type="button" data-a="no">Cancelar</button>'; row.after(head);
    const bar = document.createElement('div'); bar.className = 'sel-bar'; panel.appendChild(bar);
    const k = () => N[Li.kind()], word = (n) => n === 1 ? k()[0] : k()[1];
    function sync() {
      // cada renglón queda marcado con el id de lo suyo (las listas se vuelven a armar solas al buscar, borrar o moverse)
      ids = [];
      [...box.children].forEach(c => {
        const d = c.querySelector('[data-del]'), raw = c.dataset.id || (d && d.dataset.del); if (!raw) return;
        const id = Li.root === 'savedDrawer' ? (saved.find(s => String(s.id) === raw) || {}).id : Li.root === 'poiDrawer' ? (pois.find(p => String(p.id) === raw) || {}).id : Li.root === 'fotoList' ? +raw : raw; if (id === undefined) return;
        c.dataset.sid = raw; ids.push(id); c._sid = id;
        if (sel) { c.setAttribute('role', 'checkbox'); c.tabIndex = 0; c.setAttribute('aria-checked', sel.has(id)); } else if (c.getAttribute('role') === 'checkbox') { c.removeAttribute('role'); c.removeAttribute('aria-checked'); c.removeAttribute('tabindex'); }
      });
      go.hidden = !ids.length; panel.classList.toggle('sel-on', !!sel); if (!sel) return;
      const n = sel.size, out = [...sel].filter(i => !ids.includes(i)).length, fem = k()[2];
      head.firstChild.textContent = !n ? 'Tocá para elegir' : n + (fem ? ' elegida' : ' elegido') + (n > 1 ? 's' : '') + (out ? ` (${out} fuera de la búsqueda)` : '');
      const all = ids.length > 0 && ids.every(i => sel.has(i)); head.children[1].textContent = all ? (fem ? 'Ninguna' : 'Ninguno') : (fem ? 'Todas' : 'Todos'); head.children[1].disabled = !ids.length;
      if (!n) menu = false;
      const B = (a, html, txt) => `<button type="button" data-a="${a}"${n ? '' : ' disabled'}>${html}<span>${txt}</span></button>`;
      bar.innerHTML = menu
        ? `<button type="button" data-a="back" class="sel-ic" aria-label="Volver">${IC.back}</button>` + (Li.geo ? B('kml', '', 'KML') + B('gpx', '', 'GPX') + (Li.kind() === 'polygon' ? B('dxf', '', 'CAD') : '') + B('geojson', '', 'GeoJSON') : B('jpg', '', n === 1 ? 'Foto' : 'Fotos') + B('pdf', '', 'PDF'))
        : (Li.root === 'planoList' ? '' : B('share', IC.share, 'Compartir')) + B('copy', IC.copy, 'Copia') + (Li.setHidden ? B('vis', allHid() ? ICO.eye : ICO.eyeOff, allHid() ? 'Mostrar' : 'Ocultar') : '') + B('del', IC.del, 'Borrar');
      bar.classList.toggle('sel-col', !menu);
    }
    // v2-509: ocultar en el mapa todo lo elegido; si ya estaba todo oculto, el botón pasa a «Mostrar»
    function allHid() { return !!sel && sel.size > 0 && [...sel].every(i => Li.isHidden(i)); }
    function toHide() {
      const L = [...sel], n = L.length, v = !allHid(), fem = k()[2], pl = n > 1 ? 's' : ''; Li.setHidden(L, v);
      const off = !v && hiddenKinds.has(Li.kind()); end();
      toast({ type: off ? 'warning' : 'success', title: `${n} ${word(n)} ${v ? (fem ? 'oculta' : 'oculto') + pl : 'a la vista'}`, message: off ? 'Pero el ojo de toda la lista está cerrado: abrilo en el menú de Listas para verlo en el mapa.' : '', duration: off ? 6000 : 1800 });
    }
    function end() { if (!sel) return; sel = null; menu = false; sync(); }
    go.addEventListener('click', () => { sel = new Set(); menu = false; if (document.activeElement) document.activeElement.blur(); sync(); });
    // eligiendo, un toque en el renglón lo marca y no llega a sus botones
    function pick(e) {
      if (!sel) return; const c = e.target.closest('[data-sid]'); if (!c || !box.contains(c)) return;
      if (e.type === 'keydown' && e.key !== ' ' && e.key !== 'Enter') return;
      e.preventDefault(); e.stopImmediatePropagation(); if (sel.has(c._sid)) sel.delete(c._sid); else sel.add(c._sid); sync();
    }
    box.addEventListener('click', pick, true); box.addEventListener('keydown', pick, true);
    head.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b || !sel) return; if (b.dataset.a === 'no') { end(); return; }
      const all = ids.every(i => sel.has(i)); ids.forEach(i => { if (all) sel.delete(i); else sel.add(i); }); sync();
    });
    async function toShare(fmt) {
      const L = [...sel], n = L.length;
      if (fmt === 'jpg' || fmt === 'pdf') { await MedidorFotos.share(L, fmt === 'pdf'); end(); return; }
      const g = Li.geo(L); let text, mime, ext;
      if (fmt === 'dxf') { const P = g.saved.filter(s => s.points.length >= 3); if (!P.length) return; text = buildDxf(P).text; mime = 'application/dxf'; ext = 'dxf'; }
      else { const o = buildBackup(fmt, g.saved, g.pois, g.ex); text = o.text; mime = o.mime; ext = o.ext; }
      const how = await shareFile(text, mime, fileName(Li, L, ext)); if (how === 'cancel') return;
      if (how === 'download') toast({ type: 'success', title: 'Archivo listo', message: `${n} ${word(n)} en ${ext.toUpperCase()}.` + DL_HINT, duration: 6000 });
      end();
    }
    async function toCopy() {
      const L = [...sel], n = L.length;
      try {
        const g = Li.geo && Li.geo(L), text = g ? buildBackup('geojson', g.saved, g.pois, g.ex).text : JSON.stringify(await Li.json(L));
        const how = await deliverFile(new Blob([text], { type: g ? 'application/geo+json' : 'application/json' }), 'copia_' + fileName(Li, L, g ? 'geojson' : 'json')); if (how === 'cancel') return;
        const where = g ? 'Importar GeoJSON · KML · GPX' : Li.kind() === 'plano' ? 'Importar planos superpuestos' : 'Importar fotos de pendientes';
        toast({ type: 'success', title: 'Copia lista', message: `${n} ${word(n)}, sin perder datos. Se recupera desde Ajustes › Mis datos, con «${where}».` + whereTxt(how), duration: 7000 }); end();
      } catch (e) { toast({ type: 'error', title: 'No se pudo hacer la copia', message: 'Probá de nuevo.' }); }
    }
    async function toDel() {
      const L = [...sel], n = L.length, w = word(n), names = L.slice(0, 3).map(i => nameOf(Li, i)).filter(Boolean).map(s => '«' + s + '»');
      const ok = await confirmToast({ title: `¿Borrar ${n} ${w}?`, message: names.join(', ') + (n > names.length && names.length ? ` y ${n - names.length} más` : '') + '. Vas a poder deshacerlo durante 10 segundos.', confirmLabel: 'Borrar ' + n, confirmIcon: 'trash-2', danger: true });
      if (!ok) return;
      let undo; try { undo = await Li.remove(L); } catch (e) { toast({ type: 'error', title: 'No se pudo borrar', message: 'Probá de nuevo.' }); return; }
      end();
      toast({ type: 'success', title: `${n} ${w} ${(k()[2] ? 'borrada' : 'borrado') + (n > 1 ? 's' : '')}`, duration: 10000, autoClose: true, actions: [{ label: 'Deshacer', style: 'primary', onClick: async () => { try { await undo(); toast({ type: 'info', title: 'Listo, están de vuelta', duration: 1600 }); } catch (e) { toast({ type: 'error', title: 'No se pudo deshacer', message: 'Probá recuperarlo desde una copia.' }); } } }] });
    }
    bar.addEventListener('click', e => {
      const b = e.target.closest('button'), a = b && b.dataset.a; if (!a || b.disabled || !sel) return;
      if (a === 'share') { menu = true; sync(); } else if (a === 'back') { menu = false; sync(); } else if (a === 'copy') toCopy(); else if (a === 'vis') toHide(); else if (a === 'del') toDel(); else toShare(a);
    });
    new MutationObserver(sync).observe(box, { childList: true });
    new MutationObserver(() => { if (root.classList.contains('hidden')) end(); }).observe(root, { attributes: true, attributeFilter: ['class'] });
    sync();
  });
})();
