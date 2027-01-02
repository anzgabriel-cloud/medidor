window.MV = window.MV || {}; window.MV.mapa = '2026.12.25-v2-522';   // versión: debe coincidir con app.js (se controla al iniciar)
/* [mapa.js] Vista Ver/Medir, modos, mosaicos, capas, ubicación e ir a coordenadas. Parte de la lógica principal; se carga en el orden de index.html. */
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
  if (settings.poiSize !== 'm') { settings.poiSize = 'm'; saveSettings(); try { refreshPoiSizeUI(); } catch (e) {} }   // v2-326: siempre arranca en tamaño medio
  commitPoiSession();   // lo que quedara sin guardar de una sesión anterior se conserva (nunca se pierde en silencio)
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
  commitPoiSession();   // al salir del modo POI lo ubicado queda guardado
  poiMode = false; poiQuick = false; try { setPoiQuickRows(false); } catch (e) {}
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
  userLocAcc = accuracy || null; userLocT = Date.now();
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
// ¿El GPS (punto azul y flecha) manda para centrar la pantalla? Sí: en grabación, navegación y al viajar el mapa te sigue. No: la pantalla queda donde la dejás (el botón de ubicación sigue centrando cuando lo tocás).
let followGps = true;
try { if (localStorage.getItem('medidor_seguir_gps') === '0') followGps = false; } catch (e) {}
function setFollowGps(on) {
  followGps = !!on;
  try { localStorage.setItem('medidor_seguir_gps', followGps ? '1' : '0'); } catch (e) {}
  syncFollowUI();
  if (followGps) { try { keepUserInView(); } catch (e) {} }
}
function syncFollowUI() {
  document.querySelectorAll('.follow-pick').forEach(b => b.setAttribute('aria-pressed', (b.dataset.follow === '1') === followGps ? 'true' : 'false'));
}
function keepUserInView(force) {
  if (!followGps) return;   // Ajustes › Brújula y GPS: la pantalla no la mueve el GPS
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
    // Navegando por cuerda: el punto y la flecha no se quedan pegados al borde. Cuando se alejan del centro de la parte libre de la pantalla,
    // el mapa los trae a un punto apenas corrido hacia el lado contrario del destino, para ver mejor el tramo que falta.
    if (navPoi && isFinite(navPoi.lat) && isFinite(navPoi.lng)) {
      const sz = map.getSize(), top = 150, bot = sz.y - 200, left = 70, right = sz.x - 40;
      const cx = (left + right) / 2, cy = (top + bot) / 2, W = right - left, H = bot - top;
      const cur = map.latLngToContainerPoint(userLocMarker.getLatLng()), dst = map.latLngToContainerPoint(L.latLng(navPoi.lat, navPoi.lng));
      const v = dst.subtract(cur), len = Math.hypot(v.x, v.y);
      const off = len > 30 ? Math.min(0.2 * Math.min(W, H), len * 0.4) : 0;
      const tgt = len > 30 ? L.point(cx - v.x / len * off, cy - v.y / len * off) : L.point(cx, cy);
      const d = cur.subtract(tgt);
      if (Math.abs(cur.x - cx) > 0.28 * W || Math.abs(cur.y - cy) > 0.28 * H) {
        map.panBy(d, { animate: true, duration: 0.8, easeLinearity: 0.5 });
        return;
      }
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
      if (followGps) map.flyTo([lat, lng], Math.max(map.getZoom(), 16), { duration: 1.0 });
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
/** Android pide dos permisos: uno al navegador y otro al sitio. Con uno solo que falte, la ubicación se rechaza */
const GEO_STEPS = () => '1. En el teléfono: Ajustes → Ubicación → Permisos de ubicación de apps → tu navegador (Chrome u otro) → Permitir.\n2. En el navegador: ' + (isStandalone() ? 'abrí ahí la página, ' : '') + 'tocá el ícono a la izquierda de la dirección → Permisos → Ubicación → Permitir.';
function geoErrorInfo(err) {
  const secure = window.isSecureContext;
  const code = err && err.code;
  if (!secure) return 'La página no está en https: el navegador bloquea la ubicación.';
  if (code === 1) return 'Permiso rechazado (código 1). ' + byOS('Revisá Ajustes del sitio web → Localización en Safari y Ajustes → Privacidad → Localización.', 'Revisá que la Ubicación del teléfono esté activada y permitida para este sitio en el navegador.');
  if (code === 2) return 'Ubicación no disponible (código 2): el ' + byOS('iPhone', 'teléfono') + ' no pudo calcularla. Probá al aire libre y con ' + byOS('Localización', 'Ubicación') + ' activada.';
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
    (err) => {
      if (IS_ANDROID && err && err.code === 1) { noteGpsError(err); document.querySelectorAll('#toastContainer .toast').forEach(t => t.remove()); toast({ type: 'warning', title: 'Falta el permiso de ubicación', message: GEO_STEPS(), duration: 0, actions: [{ label: 'Cerrar', close: true }, { label: 'Probar de nuevo', onClick: locateMe }] }); return; }
      toast({ type: 'error', title: 'No se pudo obtener la ubicación', message: geoErrorInfo(err), duration: 9000 });
    },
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
      { label: 'Ruta', svg: ROUTE_ICON, cls: 'toast-btn-ruta toast-btn-route toast-btn-sky', style: 'secondary', onClick: () => openRouteApp(ll.lat, ll.lng, name || 'Punto marcado') },
      { label: 'Navegar', icon: 'navigation', cls: 'toast-btn-ruta toast-btn-route toast-btn-sky', style: 'secondary', onClick: () => startNavToPoi({ id: 'goto:tmp', name: name || 'Punto marcado', lat: ll.lat, lng: ll.lng, color: POI_DEFAULT_COLOR }) },
      { label: 'Guardar POI', icon: 'map-pin', cls: 'toast-btn-ruta toast-btn-route last', style: 'primary', onClick: () => {
        placePoiHere(ll, name);   // panel «Ubicar POI» con la mira en el punto y el nombre del lugar buscado
      } }
    ]
  });
}

// ----- Campo general de coordenadas: acepta decimales y grados/minutos/segundos pegados o escritos -----
/** Devuelve { lat, lng } | { error } | { empty }. No adivina: si algo es dudoso, avisa. */
const METROS_TXT = 'Parecen metros, no grados. Agregá el sistema adelante:\nUTM 19H 308269 5556497\nGK 1 5558843 1563933';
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
  // v2-461: el aviso dice qué falta o qué sobra (antes, uno solo que hablaba de un formulario que ya no existe)
  const EJ = 'Ejemplo: -40.157800, -71.353400';
  if (items.length === 1) {
    if (Math.abs(items[0].v) > 1000) return { error: METROS_TXT };
    return { error: `Falta la ${items[0].h === 'lng' ? 'latitud' : 'longitud'}.\n${EJ}`, hint: true };
  }
  if (!items.length) return { error: `Escribí latitud y longitud.\n${EJ}`, hint: true };
  if (items.length > 2) return { error: `Hay más de dos números. Escribí solo latitud y longitud, separadas por una coma.\n${EJ}\nEn grados: 40°09'28"S 71°21'12"O` };
  let [A, B] = items;
  if (A.h && B.h) { if (A.h === B.h) return { error: 'Las dos coordenadas son del mismo tipo (latitud o longitud).' }; if (A.h === 'lng') [A, B] = [B, A]; }
  else if (A.h || B.h) return { error: 'Poné la letra N/S/E/O en las dos coordenadas, o en ninguna.' };
  const lat = A.v, lng = B.v;
  if (Math.abs(lat) > 1000 && Math.abs(lng) > 1000) return { error: METROS_TXT };
  if (Math.abs(lat) > 90) return { error: 'La latitud debe estar entre −90 y 90 (¿están invertidas latitud y longitud?).' };
  if (Math.abs(lng) > 180) return { error: 'La longitud debe estar entre −180 y 180.' };
  return { lat, lng };
}

// (el formulario de coordenadas ya no existe: se escribe o pega todo en el campo de búsqueda)
function setSearchMode() { updateSearchLock(); }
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
    const e = document.createElement('div'); e.className = 'p-3 text-xs text-center'; e.style.color = r.hint ? '#f5e6c8' : '#fca5a5'; e.style.whiteSpace = 'pre-line'; e.style.lineHeight = '1.6'; e.textContent = r.error;
    box.appendChild(e); box.classList.remove('hidden'); return;
  }
  const { lat, lng } = r;
  const wrap = document.createElement('div'); wrap.className = 'p-3';
  const hd = document.createElement('div'); hd.className = 'text-[10px] uppercase tracking-wider mb-1'; hd.style.color = '#f5e6c8'; hd.textContent = 'Coordenadas interpretadas';
  const tx = document.createElement('div'); tx.className = 'text-xs font-mono text-white mb-2.5'; tx.style.whiteSpace = 'pre-line';
  tx.textContent = `${dmsStr(lat, 'N', 'S')}  ${dmsStr(lng, 'E', 'O')}\n${lat.toFixed(6)}, ${lng.toFixed(6)}`;
  const row = document.createElement('div'); row.className = 'flex gap-2';
  const mk = (label, primary, fn) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.className = 'flex-1 py-2.5 rounded-xl text-xs font-bold ' + (primary ? 'bg-amber-500 text-slate-950' : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'); b.onclick = fn; return b; };
  row.appendChild(mk('Crear POI aquí', false, () => { document.getElementById('searchInput').blur(); clearSearchField(); closeSearchCard(); placePoiHere(L.latLng(lat, lng), ''); }));
  row.appendChild(mk('Ir al punto', true, () => {
    document.getElementById('searchInput').blur(); clearSearchField(); closeSearchCard();
    addSearchHist({ kind: 'coords', label: fmtCoord(lat, lng), q: '', lat, lng });
    showGotoMarker(lat, lng, fmtCoord(lat, lng));
    map.flyTo([lat, lng], 17, { duration: 1.1 });
  }));
  wrap.append(hd, tx, row); box.appendChild(wrap); box.classList.remove('hidden');
}

