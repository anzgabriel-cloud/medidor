window.MV = window.MV || {}; window.MV.gps = '2026.12.25-v2-408';   // versión: debe coincidir con app.js (se controla al iniciar)
/* [gps.js] GPS y arranque de la app. Parte de la lógica principal; se carga en el orden de index.html. */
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
const gpsLive = { msg: '', speed: null, heading: null, lastFix: null, recStart: null, recMs: 0, spdMax: null, spdMin: null, dist: 0, t0: null };   // spdMax/spdMin (m/s) y dist (m) acumulan lo grabado para la Consulta del recorrido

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
  withKeptMeta(() => { clearActiveMeasurement({ keepDrawing: false }); enterTrackMode(); });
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
  gpsLive.recStart = Date.now(); if (!gpsLive.t0) gpsLive.t0 = gpsLive.recStart;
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
      if (sp !== null && isFinite(sp)) { if (gpsLive.spdMax === null || sp > gpsLive.spdMax) gpsLive.spdMax = sp; if (sp >= 0.5 && (gpsLive.spdMin === null || sp < gpsLive.spdMin)) gpsLive.spdMin = sp; }   // mínima: solo en movimiento
      gpsLive.heading = (typeof pos.coords.heading === 'number' && isFinite(pos.coords.heading) && sp !== null && sp > 0.5) ? pos.coords.heading : null;
      gpsLive.lastFix = { t: nowT, ll: next };
      if (!lastGpsPoint || lastGpsPoint.distanceTo(next) >= settings.gpsMinStep) {
        if (lastGpsPoint) gpsLive.dist += lastGpsPoint.distanceTo(next);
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
    const base = `Se agrega un punto cada ${step} recorridos (se descartan lecturas con error mayor a ${fmtAcc(settings.gpsMaxAcc)}). Si querés más o menos puntos: Ajustes › Brújula y GPS › Grabación de recorridos › Distancia entre puntos.`;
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

document.getElementById('poiRefChk')?.addEventListener('change', (e) => {
  document.getElementById('poiRefBox').classList.toggle('hidden', !e.target.checked);
  if (e.target.checked) { const pk = document.getElementById('poiParkChk'); if (pk && pk.checked) { pk.checked = false; poiParkName(false); } }   // hito y estacionamiento no se combinan
});
const PARK_NAME = 'Vehículo estacionado';
/** Al tildar «Estacionamiento» el nombre pasa a «Vehículo estacionado» (si no escribiste uno propio); al destildar vuelve el nombre por defecto */
function poiParkName(on) {
  const inp = document.getElementById('poiNameInput'); if (!inp) return;
  const v = (inp.value || '').trim();
  if (on) { if (!v || /^POI \d+$/.test(v) || v === 'Hito de altura') { inp.dataset.parkPrev = v; inp.value = PARK_NAME; } }
  else if (v === PARK_NAME) { inp.value = inp.dataset.parkPrev || ('POI ' + (pois.length + 1)); }
}
document.getElementById('poiParkChk')?.addEventListener('change', (e) => {
  if (e.target.checked) { const rc = document.getElementById('poiRefChk'); if (rc && rc.checked) { rc.checked = false; document.getElementById('poiRefBox').classList.add('hidden'); } }
  poiParkName(e.target.checked);
});
