window.MV = window.MV || {}; window.MV.guardado = '2026.12.25-v2-526';   // versión: debe coincidir con app.js (se controla al iniciar)
/* [guardado.js] Guardar/cargar mediciones, orden por cercanía, menú ⋯ de la consulta. Parte de la lógica principal; se carga en el orden de index.html. */
// ========== SAVE / LOAD ==========
function openSaveModal() {
  window.MedidorSaveHook = null; hideSaveColorRow();   // rutas.js usa el mismo cuadro con su propio guardado
  if (!drawingActive && !trackMode) return;
  if (isLocked) return toast({ type: 'warning', title: 'Medición bloqueada', message: 'Entrá en Editar para modificarla.' });
  if (points.length < 2) return toast({ type: 'warning', title: 'Muy pocos puntos', message: 'Agregá al menos 2 puntos antes de guardar.' });
  if (trackMode && gpsWatchId !== null) return toast({ type: 'info', title: 'Grabación en curso', message: 'Detené la grabación antes de guardar.' });
  // Al editar: guardar cambios directo, sin modal (nombre y nota se editan en el panel de acciones)
  const isTrack = trackMode;
  const existing = editingId ? saved.find(s => s.id === editingId) : null;
  if (existing && editMetaFor === editingId) {
    const en = document.getElementById('editNameInput'), eo = document.getElementById('editNoteInput');
    if (isTrack || trackEditing || existing.track) {   // recorrido grabado en edición: «Resumir recorrido» es opcional
      const cs0 = document.getElementById('editSimplify'), sr0 = document.getElementById('saveSimplifyRow'), sc0 = document.getElementById('saveSimplify');
      if (sr0) sr0.style.display = points.length > 2 ? 'flex' : 'none';
      if (sc0) sc0.checked = points.length > 2 && !!(cs0 && cs0.checked);
    }
    return commitSave((en.value.trim() || existing.name || nextSavedName(savedKindOf(existing))), eo.value.trim());
  }
  // v2-327: medición NUEVA de superficie o distancia — nombre y nota se cargan en el panel y el disquete guarda directo (sin cuadro aparte)
  if (!existing && isTrack) {   // recorrido grabado nuevo: nombre, nota y «quitar puntos rectos» en el panel
    const en = document.getElementById('editNameInput'), eo = document.getElementById('editNoteInput'), cs = document.getElementById('editSimplify');
    if (en && eo) {
      const sr = document.getElementById('saveSimplifyRow'), sc = document.getElementById('saveSimplify');
      const can = points.length > 2;
      if (sr) sr.style.display = can ? 'flex' : 'none';
      if (sc) sc.checked = can && !!(cs && cs.checked);
      return commitSave(en.value.trim() || nextSavedName('track'), eo.value.trim());
    }
  }
  if (!existing && !isTrack && (mode === 'polygon' || mode === 'line')) {
    const en = document.getElementById('editNameInput'), eo = document.getElementById('editNoteInput');
    if (en && eo) return commitSave(en.value.trim() || nextSavedName(mode), eo.value.trim());
  }
  // Al editar, el nombre actual queda cargado y se puede cambiar
  const noteEl = document.getElementById('saveNoteInput'); if (noteEl) noteEl.value = existing ? (existing.note || '') : '';
  document.getElementById('saveNameInput').value = existing ? existing.name : nextSavedName(isTrack ? 'track' : mode);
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
  const name = document.getElementById('saveNameInput').value.trim() || (prev ? prev.name : nextSavedName(trackMode ? 'track' : mode));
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
  if ((trackMode || trackEditing) && rawN > 2 && simpOn) pts = simplifyTrack(pts, simplifyEps());   // recorrido grabado: se descartan los puntos de los lados rectos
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
    item = { id: Date.now().toString(), name, note: note || '', mode: savedMode, ...(savedMode === 'line' && trackMode ? { track: true } : {}), ...(savedMode === 'line' && trackMode ? trackSpeedStats() : {}), color: safeColor(themeColor), date: new Date().toLocaleDateString('es-AR'), points: pts, visible: true };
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
  warnIfKindHidden(savedKindOf(item), item.name, 1);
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
  polygon: { icon: 'pentagon', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="w-5 h-5"><path d="M5.5 6.5L18.5 5l2.5 12L3.5 19z" fill="currentColor" fill-opacity=".3"/><circle cx="5.5" cy="6.5" r="1.9" fill="currentColor"/><circle cx="18.5" cy="5" r="1.9" fill="currentColor"/><circle cx="21" cy="17" r="1.9" fill="currentColor"/><circle cx="3.5" cy="19" r="1.9" fill="currentColor"/></svg>', color: '#4ade80', title: 'Superficies', empty: 'Sin superficies guardadas', ph: 'Buscar por nombre' },
  line: { icon: 'ruler', svg: '<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="19" r="2"/><circle cx="10" cy="9.5" r="2"/><circle cx="19" cy="5" r="2"/><path d="M5.9 17.2L9.1 11.4M11.9 8.6L17.1 5.8"/></svg>', color: '#38bdf8', title: 'Distancias', empty: 'Sin distancias guardadas', ph: 'Buscar por nombre' },
  track: { icon: 'route', color: '#fb7185', title: 'Recorridos', empty: 'Sin recorridos guardados', ph: 'Buscar por nombre' }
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
  if (document.querySelector('.sel-on')) return;   // v2-508: mientras se eligen elementos, la lista no se reordena bajo el dedo
  if (!force && now - listRefreshAt < 4000) return;
  listRefreshAt = now;
  const open = (id) => { const el = document.getElementById(id); return el && !el.classList.contains('hidden'); };
  if (open('savedDrawer')) refreshOneList('savedList', applyFilter(sortByProximity(savedOfKind(), savedDistance), savedFilter), renderSaved);
  try { if (open('freeList') && window.MedidorRutas && MedidorRutas.refreshProx) MedidorRutas.refreshProx(); } catch (e) {}
  try { if (open('ringList') && window.MedidorAnillos && MedidorAnillos.refreshProx) MedidorAnillos.refreshProx(); } catch (e) {}
  try { if (open('planoList') && window.MedidorPlanos && MedidorPlanos.refreshProx) MedidorPlanos.refreshProx(); } catch (e) {}
  try { if (open('fotoList')) MedidorFotos.refreshProx(); } catch (e) {}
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
  rows.push({ key: 'edit', icon: 'pencil', label: 'Editar', cls: 'text-amber-300', run: () => { if (poi) { hideMeasurementInfo(); startEditPoi(poi); } else startEditSaved(item); } });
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
  if (!poi && item && item.mode === 'polygon') rows.push({ key: 'pdf', icon: 'file-text', svg: PDF_ICON, label: 'Resumen PDF de la superficie', short: 'PDF', cls: 'text-amber-300', run: () => makeSurfaceReport(item) });   // informe completo (forma, vértices, lados) en PDF
  if (!poi && item && item.mode === 'line') rows.push({ key: 'profile', icon: 'mountain', label: 'Ver perfil terreno', short: 'Ver perfil terreno', cls: 'text-amber-300', run: () => openProfile(item) });   // a la derecha
  return rows;
}
/** Ruta en auto hasta el punto con una app de mapas del teléfono (el origen es tu ubicación). Una página web no puede saber qué apps hay instaladas:
 *  se ofrece elegir entre las tres más comunes (cada enlace abre la app si está instalada) y se recuerda la última usada. */
const PDF_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 17.5v-4h1.3a1.2 1.2 0 0 1 0 2.4H8M12.2 13.5v4h.9a2 2 0 0 0 0-4zM16.6 17.5v-4h2M16.6 15.5h1.5" stroke-width="1.3"/></svg>';   // hoja con la sigla PDF
const ROUTE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.6L21.4 12 12 21.4 2.6 12z"/><path d="M9.6 15.4v-2.6a1.6 1.6 0 0 1 1.6-1.6h3.6"/><path d="M13.2 9.4l1.9 1.8-1.9 1.8"/></svg>';   // «cómo llegar»: rombo con flecha que dobla a la derecha
const ROUTE_APPS = {
  apple: { label: 'Apple Maps', url: (la, lo) => `https://maps.apple.com/?daddr=${la},${lo}&dirflg=d` },
  google: { label: 'Google Maps', url: (la, lo) => `https://www.google.com/maps/dir/?api=1&destination=${la},${lo}&travelmode=driving` },
  waze: { label: 'Waze', url: (la, lo) => `https://waze.com/ul?ll=${la},${lo}&navigate=yes` }
};
function openRouteApp(lat, lng, name) {
  const la = (+lat).toFixed(6), lo = (+lng).toFixed(6);
  let last = ''; try { last = localStorage.getItem('medidor_ruta_app') || ''; } catch (e) {}
  const keys = Object.keys(ROUTE_APPS).filter(k => !(IS_ANDROID && k === 'apple')).sort((x, y) => (y === last) - (x === last));   // la última usada primero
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
    actions: keys.map((k, i) => ({ label: ROUTE_APPS[k].label, style: i === 0 ? 'primary' : 'secondary', cls: 'toast-btn-route' + (i === 0 ? ' last' : ''), onClick: () => go(k) })).concat([{ label: 'Otro…', style: 'secondary', cls: 'toast-btn-route', onClick: () => go('otro') }, { label: 'Cancelar', style: 'secondary', close: true, onClick: () => {} }])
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

  editingId = item.id; editMetaFor = null;
  isLocked = false;
  setDrawingActive(true);
  updateLockUI();

  trackEditing = !!item.track;
  setMode(item.mode || 'polygon');   // recorrido grabado: su propio panel de edición (data-mode="track")
  themeColor = item.color || '#3ecf7e';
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

  toast({ type: 'info', title: 'Edición activa', message: `"${item.name}" está lista para editar. Con la X salís sin guardar.` });
}

function focusSaved(item) {
  if (item.points && item.points.length) {
    map.fitBounds(L.latLngBounds(item.points.map(p => [p.lat, p.lng])), { padding: [60, 60], maxZoom: 18 });
  }
  document.getElementById('savedDrawer').classList.add('hidden');
}

async function deleteSavedItem(item) {
  const ok = await confirmDelete('«' + (item.name || 'esta medición') + '»');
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


/** Velocidades del recorrido grabado (m/s): máxima y mínima en movimiento (lecturas del GPS) y promedio = distancia recorrida / tiempo grabado */
function trackSpeedStats() {
  const secs = gpsLive.recMs / 1000;
  if (gpsLive.spdMax === null || !(secs > 5) || !(gpsLive.dist > 0)) return {};
  const r = (v) => Math.round(v * 100) / 100;
  return { spd: { max: r(gpsLive.spdMax), min: gpsLive.spdMin === null ? null : r(gpsLive.spdMin), avg: r(gpsLive.dist / secs), secs: Math.round(secs), t0: gpsLive.t0 || null } };
}
