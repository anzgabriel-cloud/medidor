window.MV = window.MV || {}; window.MV.pois = '2026.12.25-v2-511';   // versión: debe coincidir con app.js (se controla al iniciar)
/* [pois.js] POI: marcas, pines, hitos de altitud, lista. Parte de la lógica principal; se carga en el orden de index.html. */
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
    placeBtn.disabled = !poiMode || poiPlaceLocked();
    placeBtn.className = poiMode
      ? 'text-xs font-semibold bg-amber-500 text-slate-950 border border-amber-400 rounded-md inline-flex items-center justify-center gap-1 h-8 px-2 act-btn act-poi'
      : 'text-xs font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/40 rounded-md inline-flex items-center justify-center gap-1 h-8 px-2 act-btn act-poi';
    placeBtn.title = poiMode ? 'Ubicar el POI en la cruz' : 'Se activa en modo POI';
  }
  if (on) updatePoiCenterCoords();
  updateDrawingUI();
}

let poiEditSize = 'm';
/** Ubica un POI en un punto dado (búsqueda: «Guardar POI» / «Crear POI aquí»): abre el panel «Ubicar POI» con la mira en ese punto y el nombre ya escrito; se coloca con [+] y se guarda con el disquete */
/** v2-412: POI que viene de la búsqueda — se ubica solo en el lugar (provisional, como con [+]) y lo que cambies en el panel (nombre, color, tamaño, tipo) se aplica en vivo. Deshacer/rehacer/borrar y el disquete funcionan como siempre */
/** v2-424: editar un POI guardado — nombre, color, tamaño y tipo se ven en el mapa mientras cambiás el panel; «Cancelar» (cerrar sin guardar) lo deja como estaba */
function refreshEditPoiPreview(what) {
  const p = pois.find(x => x.id === poiEditId), o = poiEditPrev && poiEditPrev.orig; if (!p || !o) return;
  try {
    const g = (id) => document.getElementById(id), k = poiPanelKind();
    if (what === 'name') { p.name = g('editNameInput').value.trim() || o.name; if (p.park) p.car = k === 'park'; }
    else {
      if (k === 'hito') { const h = parseFloat(String(g('editPoiRefH').value).replace(',', '.').replace('−', '-')); p.ref = isFinite(h) ? h : (typeof o.ref === 'number' ? o.ref : 0); delete p.park; delete p.car; p.color = '#ffffff'; p.size = 'm'; }
      else {
        delete p.ref; if (isParkKind(k)) { p.park = true; p.car = k === 'park'; } else { delete p.park; delete p.car; }
        // estacionamiento e hito traen color y tamaño fijos (sin paleta ni tamaños): solo el POI clásico cambia con la paleta y los tamaños
        if (isParkKind(k)) { p.color = o.park ? o.color : safeColor(poiColor, o.color); p.size = 'm'; }
        else { p.color = safeColor(poiColor, o.color); p.size = POI_SIZES[settings.poiSize] ? settings.poiSize : (o.size || 'm'); }
      }
    }
    renderPois();
  } catch (e) {}
}
/** v2-472: POI ubicado con [+] y todavía sin guardar — color y tamaño se ven al instante mientras el panel siga refiriéndose a él
    (hasta mover el mapa: desde ahí lo que elijas es para el próximo, igual que el nombre). Hito y estacionamiento no cambian: tienen color y tamaño fijos. */
function refreshPlacedPreview(what) {
  if (!poiMode || !poiSession.length || what === 'kind') return;
  const id = poiSession[poiSession.length - 1], only = poiPlaceLocked() && poiSession.length === 1;   // only = vino de la búsqueda: no hay «próximo»
  if (!only && !(poiMetaState && poiLastPlaced === id)) return;
  const p = pois.find(x => x.id === id); if (!p) return;
  if (what === 'name') { if (!only) return; const v = document.getElementById('editNameInput').value.trim(); if (v) p.name = v; }
  else {
    if (typeof p.ref === 'number' || p.park) return;
    p.color = safeColor(poiColor, p.color); p.size = POI_SIZES[settings.poiSize] ? settings.poiSize : p.size;
  }
  document.querySelectorAll('.poi-drop').forEach(n => n.remove());   // el pin de la animación de caída, con el aspecto anterior, no queda encima
  renderPois();
}
function refreshGotoPreview(what) {
  if (poiEditId) return refreshEditPoiPreview(what);
  if (!poiQuick || !poiMode || poiSession.length !== 1) return refreshPlacedPreview(what);
  const p = pois.find(x => x.id === poiSession[0]); if (!p) return;
  try {
    const g = (id) => document.getElementById(id), k = poiPanelKind();
    if (what === 'kind') {   // otro tipo = otro POI: se rehace en el mismo punto (el hito pide altura: se ubica con [+])
      pois = pois.filter(x => x.id !== p.id); poiSession = []; poiSessionRedo = []; poiQuick = false;
      renderPois(); updateUndoRedoUI();
      if (k !== 'hito' && poiQuickLL) { placePoiFromPanel(poiQuickLL, true); poiQuick = true; }
      return;
    }
    if (what === 'name') { const v = g('editNameInput').value.trim(); if (v) p.name = v; }
    else if (!p.ref && !p.park) { p.color = safeColor(poiColor, p.color); p.size = POI_SIZES[settings.poiSize] ? settings.poiSize : p.size; }
    renderPois();
  } catch (e) {}
}
let poiQuickLL = null;
let poiQuick = false;   // POI que viene de la búsqueda: el disquete lo ubica en la mira y lo guarda en un solo paso (sin tocar [+])
/** v2-413: desde la búsqueda solo tiene sentido el POI normal: «Estacionado aquí» y «Hito de altitud» se ocultan */
let poiQuickRowsOn = false;
/** v2-421: el POI que viene de la búsqueda ya está ubicado: el botón [+] queda desactivado para no duplicarlo (si lo borrás o deshacés, se reactiva) */
let poiQuickPending = false, poiSilentPlace = false;   // v2-422: pending = el POI de la búsqueda todavía se está ubicando (el [+] ya queda apagado); silent = sin aviso «POI colocado»
function poiPlaceLocked() { return !!(poiMode && poiQuickRowsOn && (poiQuickPending || poiSession.length > 0)); }
function syncPoiPlaceBtn() { const b = document.getElementById('poiPlaceHeaderBtn'); if (b) b.disabled = !poiMode || poiPlaceLocked(); }
function setPoiQuickRows(on) {
  poiQuickRowsOn = !!on; try { syncPoiPlaceBtn(); } catch (e) {}
  ['editPoiPark', 'editPoiLot', 'editPoiHito'].forEach(id => { const el = document.getElementById(id), lb = el && el.closest('label'); if (lb) lb.style.display = on ? 'none' : ''; });
  const hh = document.getElementById('editPoiHitoH'); if (hh) hh.style.display = on ? 'none' : '';
}
function placePoiHere(ll, name) {
  if (navPoi) return toast({ type: 'info', title: 'Estás navegando', message: 'Detené la navegación antes de ubicar un POI.', duration: 3000 });
  if (!poiMode && hasPendingWork()) return toast({ type: 'info', title: 'Medición en curso', message: 'Guardala o cancelala antes de ubicar un POI.', duration: 3000 });
  try { hideMeasurementInfo(); } catch (e) {}
  document.querySelectorAll('#toastContainer .toast').forEach(t => t.remove());   // v2-422: la tarjeta «Todavía no está guardado…» se va al instante (antes se desvanecía encima del panel)
  const vb = document.getElementById('viewMedirBtn');
  if (vb && vb.getAttribute('aria-pressed') !== 'true') vb.click();
  if (!poiMode) document.getElementById('modePoiBtn').click();
  if (!poiMode) return;
  map.setView(ll, Math.max(map.getZoom(), 17), { animate: false });
  const ni = document.getElementById('editNameInput');
  if (ni && name) { ni.value = name; poiKeepMeta = true; }
  { const pk = document.getElementById('editPoiPark'), hk = document.getElementById('editPoiHito'), lk = document.getElementById('editPoiLot'), ok = document.getElementById('editPoiPoi'); if (pk) pk.checked = false; if (lk) lk.checked = false; if (hk) hk.checked = false; if (ok) ok.checked = true; }
  poiQuick = false; poiQuickLL = ll; poiQuickPending = true;
  setPoiQuickRows(true);
  const doPlace = () => {   // la mira queda justo sobre el punto y el POI se ubica solo (provisional hasta el disquete)
    if (!poiMode) { poiQuickPending = false; return; }
    try { const a = poiAimLatLng(); map.panBy(map.latLngToContainerPoint(ll).subtract(map.latLngToContainerPoint(a)), { animate: false }); } catch (e) {}
    placePoiFromPanel(ll, true);
    poiQuickPending = false; try { syncPoiPlaceBtn(); } catch (e) {}
    poiQuick = poiSession.length === 1;
  };
  requestAnimationFrame(() => requestAnimationFrame(doPlace));   // v2-422: justo después de pintar el panel (antes 160 ms: se veía un estado intermedio «sin ubicar»)
}

/** Alta o edición de un POI con los datos del panel «Ubicar POI»: v = { name, note, hito, hVal, park, car } */
function confirmPoi(v) {
  if (!pendingPoi && !editingPoiId) return false;
  const name = (v.name || '').trim() || nextName('POI', pois.filter(q => typeof q.ref !== 'number'));
  const note = (v.note || '').trim();
  let refVal = null, hitoTarget = null;
  if (v.hito) {
    const h = parseFloat(String(v.hVal).replace(',', '.').replace('−', '-'));
    if (!isFinite(h) || Math.abs(h) >= 9000) { toast({ type: 'info', title: 'Falta la altura real', message: 'Escribí la altura real de este hito en metros (0 si está al nivel del mar).', duration: 3200 }); return false; }
    refVal = h;
  }
  const parkOn = !!v.park && refVal === null;
  if (editingPoiId) {
    const idx = pois.findIndex(p => p.id === editingPoiId);
    if (idx >= 0) {
      pois[idx] = { ...pois[idx], name, note, color: safeColor(poiColor, themeColor), size: POI_SIZES[poiEditSize] ? poiEditSize : (pois[idx].size || 'm') };
      if (refVal !== null) { pois[idx].color = '#ffffff'; pois[idx].size = 'm'; } else if (parkOn) pois[idx].size = 'm';   // v2-397
      if (refVal !== null) pois[idx].ref = refVal; else delete pois[idx].ref;
      if (parkOn) { pois[idx].park = true; pois[idx].car = !!v.car; } else { delete pois[idx].park; delete pois[idx].car; }
      hitoTarget = pois[idx];
    }
  } else if (pendingPoi) {
    const created = {
      id: Date.now().toString(),
      name,
      note,
      color: safeColor(poiColor || themeColor, '#3ecf7e'),
      lat: pendingPoi.lat,
      lng: pendingPoi.lng,
      size: settings.poiSize,      // el tamaño elegido vale solo para los POI nuevos
      visible: true
    };
    if (refVal !== null) { created.ref = refVal; created.color = '#ffffff'; created.size = 'm'; }   // v2-397: hito blanco, borde negro, tamaño medio
    if (parkOn) { created.park = true; created.car = !!v.car; created.size = 'm'; }
    pois.push(created);
    hitoTarget = created;
    if (gotoMarker) { const g = gotoMarker.getLatLng(); if (map.distance(g, L.latLng(created.lat, created.lng)) < 15) clearGotoMarker(); }   // v2-411: por distancia (la mira se ajusta a píxeles, nunca coincide al decimal)   // el POI ya marca ese punto
    fetchElevations([L.latLng(created.lat, created.lng)]).then(v => {
      if (v[0] !== null) { created.elev = v[0]; created.elevAt = elevStamp(created); persistPois(); renderPoiList(); }
    });
    if (poiMode && (refVal === null || poiFromPanel)) {   // provisional: queda en la sesión hasta el disquete (los hitos de altitud se guardan al instante)
      poiSession.push(created.id);
      poiSessionRedo = [];
      updateUndoRedoUI();
      const done = document.getElementById('poiDoneBtn');
      if (done) done.disabled = false;
    }
  }
  const wasProv = poiSession.indexOf(hitoTarget && hitoTarget.id) >= 0;
  pendingPoi = null;
  editingPoiId = null;
  persistPois();
  renderPois();
  if (poiMode) setPoiAim(true);
  if (hitoTarget && typeof hitoTarget.ref === 'number') applyHito(hitoTarget);
  else if (hitoTarget && hitoTarget.id === settings.elevRefId) { clearElevCalibration(); toast({ type: 'info', title: 'Calibración quitada', message: 'Ese POI ya no es un hito de altitud.', duration: 3000 }); }
  else if (wasProv) { if (!poiSilentPlace) toast({ type: 'success', title: 'POI colocado', message: 'Se guarda con el disquete.', duration: 2600 }); }
  else toast({ type: 'success', title: 'POI guardado', at: hitoTarget, duration: 2000 });
  return true;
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
  if (idx >= 0) { const rm = pois.splice(idx, 1)[0]; poiSessionRedo.push(rm); if (rm.id === settings.elevRefId) clearElevCalibration(); }   // un hito deshecho deja de calibrar las alturas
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
  if (typeof p.ref === 'number') applyHito(p);
  persistPois();
  renderPois();
  updateUndoRedoUI();
  const done = document.getElementById('poiDoneBtn');
  if (done) done.disabled = poiSession.length === 0;
}
/** Disquete (o salir del modo POI): los POI ubicados en la sesión pasan a quedar guardados */
let poiKeepMeta = false;   // v2-381: el panel conserva el nombre personalizado hasta guardar con el disquete
/* v2-471: a qué POI se refieren el nombre y la nota del panel después de tocar [+]:
   'placed' = se sigue viendo lo que se acaba de ubicar · 'edited' = se cambió sin mover el mapa · '' = son del próximo POI.
   Al mover el mapa (o tocar [+] otra vez) el panel pasa al próximo, con nombre y nota limpios; si ya se había escrito un nombre nuevo, se respeta.
   Si se escribe después de ubicar y se toca el disquete sin haber movido el mapa, ese texto es del POI recién ubicado. */
let poiMetaState = '', poiLastPlaced = '';
function poiMetaNext() {
  const st = poiMetaState; poiMetaState = '';
  if (st !== 'placed' || !poiMode || poiPlaceLocked()) return;
  poiKeepMeta = false;
  const k = poiPanelKind();
  if (k === 'hito') { try { resetEditMeta(); } catch (e) {} return; }
  const no = document.getElementById('editNoteInput'); if (no) no.value = '';
  setNoteOpen(false); poiPanelAutoName(true);   // el tipo elegido (POI, vehículo o estacionamiento) se mantiene
}
(function () {
  let t = 0; const h = () => { if (typeof map !== 'undefined' && map && map.on) map.on('dragstart', poiMetaNext); else if (t++ < 100) setTimeout(h, 100); }; h();
  document.addEventListener('input', (e) => { if (poiMetaState && e.target && (e.target.id === 'editNameInput' || e.target.id === 'editNoteInput')) poiMetaState = 'edited'; });
  document.addEventListener('click', (e) => { if (poiMetaState && e.target && e.target.closest && e.target.closest('#tpLocate')) poiMetaNext(); });
})();
function commitPoiSession() {
  if (poiMetaState === 'edited' && poiSession.includes(poiLastPlaced)) {
    const p = pois.find(q => q.id === poiLastPlaced), nm = document.getElementById('editNameInput').value.trim(), nt = document.getElementById('editNoteInput').value.trim();
    if (p) { if (nm) p.name = nm; if (nt || p.note) p.note = nt; renderPois(); poiKeepMeta = true; }
  }
  poiMetaState = '';
  if (poiKeepMeta) { poiKeepMeta = false; try { resetEditMeta(); } catch (e) {} }
  if (!poiSession.length && !poiSessionRedo.length) return 0;
  const n = poiSession.length, made = pois.filter(p => poiSession.includes(p.id));
  poiSession = []; poiSessionRedo = [];
  persistPois();
  const hid = (k) => made.filter(p => (typeof p.ref === 'number' ? 'hito' : 'poi') === k), hk = ['poi', 'hito'].find(k => hiddenKinds.has(k) && hid(k).length);   // v2-454
  if (hk) { renderPois(); warnIfKindHidden(hk, hid(hk)[0].name, hid(hk).length); }
  try { updateUndoRedoUI(); } catch (e) {}
  const done = document.getElementById('poiDoneBtn'); if (done) done.disabled = true;
  return n;
}
let poiFromPanel = false;   // v2-333: el POI viene del panel (todo POI de la sesión, hito incluido, se guarda con el disquete)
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
  const toStore = poiSession.length ? pois.filter(q => poiSession.indexOf(q.id) < 0) : pois;   // los POI ubicados en esta sesión se guardan recién con el disquete
  try { localStorage.setItem('medidor_pois', JSON.stringify(toStore)); } catch (e) { toast({ type: 'error', title: 'No se pudo guardar', message: 'El almacenamiento del navegador está lleno o bloqueado.' }); }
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
/** v2-397: hitos y estacionamientos tienen aspecto fijo (tamaño medio); color y tamaño a elección solo para los POI clásicos */
const poiEffSize = (p) => (p && (p.park || typeof p.ref === 'number')) ? 'm' : (p && p.size);
function hitoIcon(color, size) {
  const fill = '#ffffff', edge = '#000000';   // v2-397: el hito siempre es blanco con borde negro y de tamaño medio
  const k = poiK('m'), w = Math.round(28 * k);
  const svg = `<svg class="poi-pin" style="width:${w}px;height:${w}px" viewBox="0 0 28 28" xmlns="http://www.w3.org/2000/svg">
    <path d="M14 2.6 L26 24.6 L2 24.6 Z" fill="${fill}" stroke="${edge}" stroke-width="2" stroke-linejoin="round"/>
  </svg>`;
  return L.divIcon({ className: '', html: svg, iconSize: [w, w], iconAnchor: [Math.round(w / 2), Math.round(w * 0.61)] });   // el centro del punto marca la coordenada exacta
}
/** Señal de estacionamiento (R. 5 de tránsito): círculo blanco con aro rojo y «E» negra; el color del POI no se usa */
const CAR_K = 1.25;   // v2-452: la señal de tu vehículo es un 25 % más grande que la de un estacionamiento
const parkR = (p) => 15 * poiK('m') * (isMyCar(p) ? CAR_K : 1);   // radio de la señal en pantalla
function parkIcon(size, f) {
  const k = poiK(size) * (f || 1), w = Math.round(30 * k);
  const svg = `<svg class="poi-pin" style="width:${w}px;height:${w}px" viewBox="0 0 30 30" xmlns="http://www.w3.org/2000/svg">
    <circle cx="15" cy="15" r="13.4" fill="#fff" stroke="#d33a32" stroke-width="3.6"/>
    <path d="M10.6 7.8h9.6v2.9h-6.3v2.9h5.6v2.9h-5.6v3h6.5v2.9h-9.8z" fill="#000"/>
  </svg>`;
  return L.divIcon({ className: '', html: svg, iconSize: [w, w], iconAnchor: [Math.round(w / 2), Math.round(w / 2)] });
}
/* v2-450: tu vehículo = el POI marcado como «Vehículo estacionado aquí» (p.car), aunque le cambies el nombre.
   Los guardados antes de la v2-450 no tienen ese dato: se los reconoce por el nombre automático (v2-448).
   Todos llevan halo amarillo, no se agrupan y quedan por encima de los demás */
const CAR_NAME = 'vehiculo estacionado aqui';
const carLike = (p) => !!p && !!p.park && (typeof p.car === 'boolean' ? p.car : normTxt(p.name) === CAR_NAME);
const isMyCar = carLike;   // v2-467: puede haber varios a la vez; cuáles siguen vigentes lo decide el usuario
function carIcon() {   // v2-450: la misma señal que los demás, con un halo amarillo, chico y suave, que se desvanece hacia afuera (el halo no recibe toques)
  const ic = parkIcon('m', CAR_K), w = ic.options.iconSize[0], h = Math.round(w * 1.65), o = Math.round((w - h) / 2);
  const halo = `<svg class="car-halo" style="width:${h}px;height:${h}px;left:${o}px;top:${o}px" viewBox="0 0 100 100" aria-hidden="true">
    <defs><radialGradient id="carHalo"><stop offset=".58" stop-color="#ffe600" stop-opacity=".85"/><stop offset=".74" stop-color="#ffe600" stop-opacity=".5"/><stop offset="1" stop-color="#ffee33" stop-opacity="0"/></radialGradient></defs>
    <circle cx="50" cy="50" r="50" fill="url(#carHalo)"/></svg>`;
  ic.options.html = halo + ic.options.html;
  return ic;
}
const poiIconOf = (p) => isMyCar(p) ? carIcon() : poiIcon(p.color, p.size, typeof p.ref === 'number', !!p.park);
function poiIcon(color, size, ref, park) {
  if (park) return parkIcon('m');
  if (ref) return hitoIcon();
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
const poiTipOffset = (size, ref) => ref ? [0, -Math.round(16 * poiK(size))] : [0, -Math.round(33 * poiK(size))];   // v2-454: el nombre arranca justo encima del dibujo (el resto de la separación lo pone styles.css según el modo de etiquetas)
/** Tamaño con el que se crean los POI nuevos (los ya colocados no cambian) */
function refreshPoiSizeUI() {
  document.querySelectorAll('#poiSizeRow [data-poi-size]').forEach(b => {
    const on = b.dataset.poiSize === settings.poiSize;
    b.className = 'h-8 rounded-md inline-flex items-center justify-center border ' + (on ? 'text-amber-400 border-amber-400' : 'bg-slate-800/70 text-slate-500 border-slate-600/50');
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

// Etiqueta del POI destino: del lado opuesto a la cuerda (línea hacia el usuario)
let navTipDirCur = 'top';
function navTipDirCalc() {
  if (!navPoi || !userLocMarker) return 'top';
  const u = userLocMarker.getLatLng();
  const dx = u.lng - navPoi.lng, dy = u.lat - navPoi.lat;
  const k = Math.cos(navPoi.lat * Math.PI / 180);
  const ex = dx * k, ey = dy;
  if (!ex && !ey) return 'top';
  if (Math.abs(ey) >= Math.abs(ex)) return ey > 0 ? 'bottom' : 'top';
  return ex > 0 ? 'left' : 'right';
}
function navTipDir(p) { return (navPoi && navPoi.id === p.id) ? (navTipDirCur = navTipDirCalc()) : 'top'; }
function navTipOffset(p, off) {
  if (!(navPoi && navPoi.id === p.id) || navTipDirCur === 'top') return off;
  const o = (off && off.x !== undefined) ? off : (Array.isArray(off) ? { x: off[0], y: off[1] } : L.point(0, 0));
  const h = Math.abs(o.y || 0);
  if (p.park) { const r = Math.round(parkR(p)); return navTipDirCur === 'bottom' ? [0, r + 6] : [navTipDirCur === 'left' ? -(r + 8) : (r + 8), 0]; }   // v2-381: el cartel E es un círculo centrado: la etiqueta queda afuera
  if (navTipDirCur === 'bottom') return [0, 6];
  return [navTipDirCur === 'left' ? -Math.round(h * .45 + 6) : Math.round(h * .45 + 6), -Math.round(h * .5)];
}

function renderPois() {
  poiLayers.forEach(l => map.removeLayer(l));
  poiLayers = [];
  pois.forEach(p => {
    if (p.visible === false) return;
    if (hiddenKinds.has(typeof p.ref === 'number' ? 'hito' : 'poi') && !poiSession.includes(p.id) && poiEditId !== p.id) return;   // v2-454: el que estás ubicando o editando se ve siempre; el ojo cerrado vale desde que lo guardás
    const marker = L.marker([p.lat, p.lng], { icon: poiIconOf(p), zIndexOffset: isMyCar(p) ? 1300 : 1200 }).addTo(map);
    marker.bindTooltip(escapeHtml(p.name), { permanent: true, direction: navTipDir(p), className: 'poi-label' + (navPoi && navPoi.id === p.id ? ' poi-label-nav' : ''), offset: navTipOffset(p, isMyCar(p) ? [0, -Math.round(21 * poiK('m'))] : poiTipOffset(poiEffSize(p), typeof p.ref === 'number' || !!p.park)) });
    marker.on('click', (e) => {
      L.DomEvent.stopPropagation(e);
      if (poiMode) return;
      if (navPoi && navPoi.id !== p.id) return;   // navegando: solo se puede consultar el POI de destino
      if (marker._more && appView === 'ver') { openPoiGroup(marker); return; }   // hay más POI debajo: acercar hasta separarlos
      if (appView !== 'ver') {          // la Consulta es solo de Modo vista; midiendo, el toque pasa al mapa
        if (drawingActive && !isLocked && e.originalEvent) map.fire('click', { latlng: map.mouseEventToLatLng(e.originalEvent), originalEvent: e.originalEvent });
        return;
      }
      showPoiInfo(p);
    });
    marker._poi = p; marker._more = 0;
    poiLayers.push(marker);
  });
  groupPois();
  renderPoiList();
}

/* v2-446: POI amontonados. Con el mapa alejado, de los POI que se pisan se ve uno solo con «+N» (cuántos más hay ahí); al acercar se van separando.
   Los estacionamientos (v2-447) se agrupan entre ellos, aparte de los POI comunes, y tu vehículo (v2-448) nunca se agrupa.
   No se agrupan: hitos de altitud, el destino de navegación, el que estás consultando o editando y los que todavía no guardaste. */
const POI_GROUP_PX = 30, PARK_GROUP_PX = 38, POI_GROUP_MAXZ = 17;   // distancia en pantalla para considerarlos amontonados · desde este zoom se ven todos
const poiStaysAlone = (p) => isHito(p) || isMyCar(p) || (navPoi && navPoi.id === p.id) || (inspectPoi && inspectPoi.id === p.id) || poiEditId === p.id || poiSession.includes(p.id);
let moreLayers = [];   // v2-450: los «+N» van en un plano propio, por encima de los nombres y de todas las señales
function groupPois() {
  if (typeof map === 'undefined' || !map) return;
  if (!map.getPane('morePane')) map.createPane('morePane').style.zIndex = 652;
  moreLayers.forEach(b => map.removeLayer(b)); moreLayers = [];
  const z = map.getZoom(), on = settings.poiGroup !== false && z < POI_GROUP_MAXZ - 0.05, heads = [];
  const parks = poiLayers.filter(m => m._poi.park).reverse();   // del más nuevo al más viejo
  poiLayers.filter(m => !m._poi.park).concat(parks).forEach(m => {
    m._hid = false; m._n = 0; m._kids = [];
    if (!on || poiStaysAlone(m._poi)) return;
    const pk = !!m._poi.park, q = map.project(m.getLatLng(), z), d = pk ? PARK_GROUP_PX : POI_GROUP_PX;
    const h = heads.find(o => o.pk === pk && Math.hypot(o.q.x - q.x, o.q.y - q.y) < d);
    if (h) { h.m._n++; h.m._kids.push(m); m._hid = true; } else heads.push({ m, q, pk });
  });
  poiLayers.forEach(m => {
    if (m._hid) { if (map.hasLayer(m)) map.removeLayer(m); return; }
    m._more = m._n;
    if (!map.hasLayer(m)) m.addTo(map);
    if (m._n) {   // en los pines va arriba a la derecha; en los estacionamientos, abajo a la derecha (así no se pisan cuando hay de los dos en un mismo lugar)
      const pk = !!m._poi.park, k = poiK(poiEffSize(m._poi)), dx = Math.round((pk ? 7 : 3) * k), dy = pk ? Math.round(4 * k) : -Math.round(34 * k) - 7;
      const b = L.marker(m.getLatLng(), { pane: 'morePane', keyboard: false, icon: L.divIcon({ className: '', html: `<b class="poi-more">+${m._n}</b>`, iconSize: [0, 0], iconAnchor: [-dx, -dy] }) });
      b.on('click', e => m.fire('click', e));
      b.addTo(map); moreLayers.push(b);
    }
  });
}
function openPoiGroup(m) {
  const b = L.latLngBounds([m.getLatLng()].concat(m._kids.map(k => k.getLatLng())));
  map.flyToBounds(b, { paddingTopLeft: [84, 150], paddingBottomRight: [40, 80], maxZoom: POI_GROUP_MAXZ, duration: 0.8 });
}
(function () {   // se recalcula al cambiar el zoom y cuando cambia qué POI está en uso (consulta, edición, navegación) o la opción de Ajustes
  let t = 0, last = '';
  const key = () => [inspectPoi && inspectPoi.id, navPoi && navPoi.id, poiEditId, poiSession.join(), settings.poiGroup !== false].join('|');
  const h = () => {
    if (typeof map === 'undefined' || !map || !map.on) { if (t++ < 100) setTimeout(h, 100); return; }
    map.on('zoomend', groupPois);
    const gate = calmGate(1000);
    setInterval(() => { if (document.hidden || !gate()) return; const k = key(); if (k !== last) { last = k; groupPois(); } }, 250);
  };
  h();
})();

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
    list.innerHTML = hitoK ? '<div class="text-center py-10 text-slate-500 text-xs px-4">Sin hitos de altitud. Creá uno desde Ajustes → Altitud → «Crear hito de altitud».</div>' : '<div class="text-center py-10 text-slate-500 text-xs">Sin puntos de interés</div>';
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
        <span class="w-2.5 h-2.5 rounded-full flex-shrink-0" style="background:${typeof p.ref === 'number' ? '#ffffff' : p.park ? '#d33a32' : safeColor(p.color, POI_DEFAULT_COLOR)}${typeof p.ref === 'number' ? ';box-shadow:0 0 0 1px #000' : ''}"></span>
        <div class="flex-1 min-w-0">
          <div class="font-bold text-xs truncate">${typeof p.ref === 'number' ? '▲ ' : ''}${p.park ? `<span class="park-e park-e-sm${isMyCar(p) ? ' park-car' : ''}" aria-hidden="true">E</span> ` : ''}${escapeHtml(p.name)}${hitoK && settings.elevRefId === p.id ? ' <span class="text-emerald-400">· REFERENCIA</span>' : ''}</div>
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
    div.querySelector(`[data-edit="${p.id}"]`).onclick = () => startEditPoi(p);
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
  // v2-388: mismo formato que las tarjetas de brújula y navegación: rumbo (V o M según el norte elegido) en ámbar sin flecha y el recíproco más chico con flechita hacia abajo
  const noR = settings.showRecip === false;
  const cut = (s) => String(s).replace(/\s[VM]$/, '');
  return `<span class="rb-blk" data-north="${compassNorth === 'M' ? 'M' : 'V'}">` +
    `<span class="rb-row"><b class="rb-n" data-n="V">${cut(v)}</b><b class="rb-n" data-n="M">${cut(m)}</b><span class="rb-c" data-n="V">${third}</span><span class="rb-c" data-n="M">${(typeof bearingCardinal === 'function' && isFinite(parseFloat(m))) ? bearingCardinal(parseFloat(m)) : third}</span></span>` +
    (noR ? '' : `<span class="rb-rec"><span class="cc-ar">↓</span> <span data-n="V">${cut(rv)}</span><span data-n="M">${cut(rm)}</span></span>`) + `</span>`;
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
  { const nc = navPoi ? navColor() : '#4285F4'; box.style.setProperty('--nav-c', nc);
    const m = /^#([0-9a-f]{6})$/i.exec(nc), lum = m ? (0.299 * parseInt(m[1].slice(0, 2), 16) + 0.587 * parseInt(m[1].slice(2, 4), 16) + 0.114 * parseInt(m[1].slice(4), 16)) / 255 : 0.5;
    box.classList.toggle('dark', lum < 0.4); }
  box.classList.toggle('aligned', aligned);
}
/** v2-466: color del destino al navegar (cuerda, tarjeta y flechas). Estacionamientos e hitos no tienen color propio: siempre negro,
 *  aunque conserven guardado uno de cuando eran un POI común */
function navColor() { return navPoi.park || typeof navPoi.ref === 'number' ? '#000000' : safeColor(navPoi.color, '#38bdf8'); }
/** v2-356: un color muy oscuro (negro, azul marino) no se lee sobre el fondo oscuro de la brújula: se muestra en crema */
function legibleOnDark(c) {
  const m = /^#([0-9a-f]{6})$/i.exec(c || ''); if (!m) return c;
  const n = parseInt(m[1], 16), r = n >> 16 & 255, g = n >> 8 & 255, b = n & 255;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  if (lum >= 0.12) return c;   // v2-357: solo negros y casi negros; el rojo, azul, etc. conservan su color
  return '#f5e6c8';   // v2-459: crema (el borde del pin negro), no gris: el gris parecía desactivado
}
window.legibleOnDark = legibleOnDark;
function updateNavLabel() {
  const box = document.getElementById('navBox');
  if (!box) return;
  if (!navPoi || !userLocMarker || !navLine) { removeNavLabel(); return; }
  const from = userLocMarker.getLatLng();
  const to = L.latLng(navPoi.lat, navPoi.lng);
  const brg = trueBearing(from, to);
  const mag = magneticBearing(brg, magneticDeclination(from.lat, from.lng));
  const useM = (typeof compassNorth !== 'undefined' && compassNorth === 'M');
  const val = useM ? mag : brg, col = legibleOnDark(navColor()), raw = navColor();
  const html = `<div class="nb-r1"><b class="nb-brg">${brg0(val)}°</b><span class="nb-card">${bearingCardinal(brg)}</span><i class="nb-dash"></i><svg class="nb-pin" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z" fill="${raw}" stroke="${col === raw ? '#05080f' : '#f5e6c8'}" stroke-width="1.2"/><circle cx="12" cy="10" r="2.6" fill="${labelLuminance(raw).lum < 0.3 ? '#ffffff' : '#05080f'}"/></svg></div>` +
    `<div class="nb-rec"><span class="cc-ar">↓</span> ${brg0(wrap360(val + 180))}°</div>` +
    `<span class="nav-dist">${escapeHtml(fmtLenShort(from.distanceTo(to)))}<em>${escapeHtml(fmtSpeed(navSpeed()))}</em></span>`;
  const body = box.querySelector('.nav-body');
  if (body.dataset.v !== html) { body.innerHTML = html; body.dataset.v = html; }
  box.style.setProperty('--nb-c', legibleOnDark(navColor()));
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
  polygon: { c: '#fbbf24', h: `<svg ${SVG_ATTR}><path d="M5.5 6.5L18.5 5l2.5 12L3.5 19z" fill="currentColor" fill-opacity=".3"/><circle cx="5.5" cy="6.5" r="1.9" fill="currentColor"/><circle cx="18.5" cy="5" r="1.9" fill="currentColor"/><circle cx="21" cy="17" r="1.9" fill="currentColor"/><circle cx="3.5" cy="19" r="1.9" fill="currentColor"/>` },
  line: { c: '#fbbf24', h: `<svg ${SVG_ATTR}><circle cx="5" cy="19" r="2"/><circle cx="10" cy="9.5" r="2"/><circle cx="19" cy="5" r="2"/><path d="M5.9 17.2L9.1 11.4M11.9 8.6L17.1 5.8"/></svg>` },
  track: { c: '#fbbf24', h: '<i data-lucide="route" class="w-5 h-5"></i>' },
  free: { c: '#fbbf24', h: `<svg ${SVG_ATTR}><g transform="translate(20.5 2.4) rotate(45)"><path d="M-2.6 .8a.8.8 0 0 1 .8-.8h3.6a.8.8 0 0 1 .8.8v17L0 22l-2.6-4.2z"/><path d="M0 3.8h2.6M-2.6 17.8c.9-.7 1.8-1 2.6-1s1.7.3 2.6 1"/></g><path d="M3 21.2c1.5-2.2 3-2.2 4.5 0s3 2.2 4.5 0 3-2.2 4.5 0 3 2.2 4.5 0"/></svg>` },
  ring: { c: '#fbbf24', h: `<svg ${SVG_ATTR}><circle cx="12" cy="12" r="10" fill="currentColor" fill-opacity=".3"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><path d="M13.6 12H22"/></svg>` }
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
  try { renderPois(); } catch (e) {}   // la etiqueta del destino vuelve a su modo
  setTimeout(updateLiveBadge, 0);
  if (navLine) { map.removeLayer(navLine); navLine = null; }
  if (navCore) { map.removeLayer(navCore); navCore = null; }
  removeNavLabel();
}

// Al empezar a navegar: un zoom out (nunca zoom in) lo justo para ver toda la cuerda entre vos y el destino
let navFitPending = false;
function fitNavRoute() {
  navFitPending = false;
  if (!navPoi || !userLocMarker || !map) return;
  try {
    const b = L.latLngBounds([userLocMarker.getLatLng(), L.latLng(navPoi.lat, navPoi.lng)]);
    const opt = { paddingTopLeft: [84, 170], paddingBottomRight: [40, 210], maxZoom: map.getZoom(), animate: true, duration: 0.7 };
    const fits = map.getBoundsZoom(b, false, L.point(84 + 40, 170 + 210)) >= map.getZoom();
    if (!fits || !map.getBounds().contains(b)) map.fitBounds(b, opt);
    navUserTouchT = Date.now();   // que el seguimiento no mueva el mapa justo después del ajuste
  } catch (e) {}
}
function startNavToPoi(p) {
  if (!p) return;
  if (standingOnPoi(p)) { toast({ type: 'info', title: 'Ya estás aquí', message: `Estás en «${p.name}».`, duration: 2200 }); return; }
  navPoi = p;
  try { renderPois(); } catch (e) {}   // el destino muestra su nombre aunque las etiquetas estén ocultas
  document.getElementById('poiDrawer').classList.add('hidden');
  if (!userLocMarker) {
    toast({ type: 'info', title: 'Buscando ubicación', message: 'Esperá la señal GPS para trazar la cuerda.', duration: 2000 });
    navFitPending = true;
    startUserLocationWatch(true);
  } else {
    navFitPending = true;
    updateNavLine();
  }
  toast({ type: 'success', title: 'Navegando', message: `Hacia «${p.name}». Para cancelar tocá el botón rojo de la etiqueta.`, duration: 2600 });
}


/** v2-376 / v2-465: la cuerda termina en el borde del dibujo del destino (señal de Estacionamiento, triángulo del hito o pin), sin entrar en él */
const PIN_SHAPE = [[0, 0], [-6, -9], [-10.5, -17], [-11, -23], [-8, -31], [0, -34], [8, -31], [11, -23], [10.5, -17], [6, -9]];   // contorno del pin, desde la punta
const HITO_SHAPE = [[0, -15.6], [13.2, 8.6], [-13.2, 8.6]];   // triángulo con su borde, desde la coordenada
function navLineEnd(from, to) {
  try {
    if (!navPoi || !map) return to;
    const a = map.latLngToContainerPoint(from), b = map.latLngToContainerPoint(to), d = a.distanceTo(b);
    if (d < 1) return from;
    const ux = (a.x - b.x) / d, uy = (a.y - b.y) / d;   // del destino hacia vos
    let r = 0;
    if (navPoi.park) r = Math.round(parkR(navPoi)) + 2;
    else {
      const hito = typeof navPoi.ref === 'number', k = hito ? poiK('m') : poiK(navPoi.size), P = hito ? HITO_SHAPE : PIN_SHAPE;
      for (let i = 0; i < P.length; i++) {   // cruce más lejano entre la cuerda y el contorno
        const [x1, y1] = P[i], [x2, y2] = P[(i + 1) % P.length], ex = (x2 - x1) * k, ey = (y2 - y1) * k, den = ux * ey - uy * ex;
        if (Math.abs(den) < 1e-6) continue;
        const t = (x1 * k * ey - y1 * k * ex) / den, q = (x1 * k * uy - y1 * k * ux) / den;
        if (q >= 0 && q <= 1 && t > r) r = t;
      }
    }
    if (d <= r + 1) return from;
    return map.containerPointToLatLng(L.point(b.x + ux * r, b.y + uy * r));
  } catch (e) { return to; }
}
function refreshNavLineEnd() {
  if (!navLine || !navPoi || !userLocMarker) return;
  const ll = userLocMarker.getLatLng(), pts = [ll, navLineEnd(ll, L.latLng(navPoi.lat, navPoi.lng))];
  navLine.setLatLngs(pts); if (navCore) navCore.setLatLngs(pts);
}
(function () { let t = 0; const h = () => { if (typeof map !== 'undefined' && map && map.on) map.on('zoom zoomend viewreset', refreshNavLineEnd); else if (t++ < 60) setTimeout(h, 250); }; h(); })();

function updateNavLine() {
  if (!navPoi || !userLocMarker) return;
  const from = userLocMarker.getLatLng();
  const to = L.latLng(navPoi.lat, navPoi.lng);
  const dist = from.distanceTo(to);
  const color = navColor();
  const lineTo = navLineEnd(from, to);
  const core = labelLuminance(color).lum >= 0.72 ? '#111827' : '#ffffff';   // destino de color muy claro: centro oscuro, para que las dos líneas se vean
  if (!navLine) {
    const o = { interactive: false, pane: 'navPane', lineCap: 'butt' };
    navLine = L.polyline([from, lineTo], { ...o, color, weight: 5, opacity: 1 }).addTo(map);
    navCore = L.polyline([from, lineTo], { ...o, color: core, weight: 2, opacity: 1 }).addTo(map);
  } else {
    navLine.setLatLngs([from, lineTo]); navCore.setLatLngs([from, lineTo]);
    navLine.setStyle({ color }); navCore.setStyle({ color: core });
  }
  if (navTipDirCalc() !== navTipDirCur) renderPois();
  if (navFitPending) fitNavRoute();
  updateLiveBadge();   // rumbo y distancia en vivo en los números flotantes
  updateNavLabel();
  if (dist < NAV_ARRIVE_M) {
    toast({ type: 'success', title: 'Llegaste', message: `Estás en «${navPoi.name}».`, duration: 2500 });
    stopNav();
  }
}

async function confirmDeletePoi(p) {
  const ok = await confirmDelete('«' + (p.name || 'este POI') + '»');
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
  if ($q('poiSearch')) { $q('poiSearch').placeholder = 'Buscar por nombre'; $q('poiSearch').value = ''; poiFilter = ''; const c = $q('poiSearchClear'); if (c) c.classList.add('hidden'); }   // v2-508: POI e hitos comparten el buscador; una búsqueda vieja dejaba vacía la otra lista
  const ic = $q('poiDrawerIcon'); if (ic) { ic.innerHTML = `<i data-lucide="${h ? 'triangle' : 'map-pin'}" class="w-5 h-5 text-amber-400"></i>`; lucide.createIcons(); }
  renderPoiList();
  document.getElementById('poiDrawer').classList.remove('hidden');
}


/** v2-329: en la sesión de POI, nombre, nota, estacionamiento y hito se cargan en el panel (sin cuadro aparte) */
function panelPoiHeightOk() {
  if (!document.getElementById('editPoiHito').checked) return true;
  const h = parseFloat(String(document.getElementById('editPoiRefH').value).replace(',', '.').replace('−', '-'));
  if (!isFinite(h) || Math.abs(h) >= 9000) { toast({ type: 'info', title: 'Falta la altura real', message: 'Escribí la altura real de este hito en metros (0 si está al nivel del mar).', duration: 3200 }); return false; }
  return true;
}
function placePoiFromPanel(ll, silent) {
  const g = (id) => document.getElementById(id);
  if (poiMetaState === 'placed') poiMetaNext();
  poiMetaState = '';
  pendingPoi = ll; editingPoiId = null;
  const nm0 = g('editNameInput').value.trim(), kind0 = poiPanelKind();
  let nm = nm0 || poiAutoText(kind0);
  if (/^(POI|Hito de altitud) \d+$/.test(nm)) nm = poiAutoText(kind0);   // numeración al día
  const pv = { name: nm, note: g('editNoteInput').value.trim(), hito: g('editPoiHito').checked, hVal: g('editPoiRefH').value, park: isParkKind(poiPanelKind()), car: poiPanelKind() === 'park' };
  poiFromPanel = true; poiSilentPlace = !!silent; let ok = false; try { ok = confirmPoi(pv); } finally { poiFromPanel = false; poiSilentPlace = false; }
  if (ok) {   // v2-381: un nombre escrito por vos se queda en el panel hasta el disquete; el automático sigue la numeración
    const kept = (nm0 && !/^(POI|Hito de altitud) \d+$/.test(nm0)) || isParkKind(kind0);
    if (kept) poiKeepMeta = true; else { try { resetEditMeta(); } catch (e) {} }
    if (poiMode && poiSession.length) { poiLastPlaced = poiSession[poiSession.length - 1]; poiMetaState = 'placed'; }
  }
}


/** v2-335: editar un POI usa el mismo panel que «Ubicar POI» (nombre, nota, tipo, tamaño, color y disquete) */
let poiEditPrev = null;
function startEditPoi(p) {
  if (!p) return;
  try { document.getElementById('poiDrawer').classList.add('hidden'); } catch (e) {}
  try { document.getElementById('savedDrawer').classList.add('hidden'); } catch (e) {}
  try { hideMeasurementInfo(); } catch (e) {}
  if (poiMode) exitPoiMode(false);
  if (poiEditId) endPoiEdit(true);
  const wasView = appView;
  ensureMedir();
  poiEditPrev = { view: wasView, size: settings.poiSize, theme: themeColor, orig: { ...p } };
  poiEditId = p.id;
  const g = (id) => document.getElementById(id);
  settings.poiSize = POI_SIZES[p.size] ? p.size : 'm'; try { refreshPoiSizeUI(); } catch (e) {}
  themeColor = poiColor = safeColor(p.color, POI_DEFAULT_COLOR);
  document.documentElement.style.setProperty('--theme-color', themeColor); try { applyLabelTint(themeColor); } catch (e) {}
  document.querySelectorAll('.color-swatch').forEach(b => b.classList.toggle('active', b.dataset.color === themeColor));
  updateModeTheme();
  const isHito = typeof p.ref === 'number', isPark = !isHito && !!p.park;
  g('editPoiPoi').checked = !isHito && !isPark; g('editPoiPark').checked = isPark && carLike(p); g('editPoiLot').checked = isPark && !carLike(p); g('editPoiHito').checked = isHito;
  g('editPoiRefH').value = isHito ? String(p.ref) : '0';
  g('editNameInput').value = p.name || ''; g('editNoteInput').value = p.note || '';
  setNoteOpen(!!p.note);
  poiAutoTxt = (p.name || '');   // lo que ya tiene el nombre no se pisa solo
  const done = g('poiDoneBtn'); if (done) done.disabled = false;
  try { setPoiAim(false); } catch (e) {}
  if (map && !map.getBounds().contains([p.lat, p.lng])) map.flyTo([p.lat, p.lng], Math.max(map.getZoom(), 17), { duration: 0.8 });
}
function endPoiEdit(silent) {
  if (!poiEditId) return;
  const prev = poiEditPrev || {};
  if (!prev.saved && prev.orig) { const ix = pois.findIndex(q => q.id === prev.orig.id); if (ix >= 0) { pois[ix] = prev.orig; try { renderPois(); } catch (e) {} } }   // v2-424: cerrar sin guardar = vuelve a como estaba
  poiEditId = null; poiEditPrev = null;
  if (prev.size) { settings.poiSize = prev.size; try { saveSettings(); refreshPoiSizeUI(); } catch (e) {} }
  if (prev.theme) {
    themeColor = prev.theme; poiColor = prev.theme;
    document.documentElement.style.setProperty('--theme-color', themeColor); try { applyLabelTint(themeColor); } catch (e) {}
    document.querySelectorAll('.color-swatch').forEach(b => b.classList.toggle('active', b.dataset.color === themeColor));
  }
  try { resetEditMeta(); } catch (e) {}
  const done = document.getElementById('poiDoneBtn'); if (done) done.disabled = true;
  updateModeTheme();
  try { updateUndoRedoUI(); } catch (e) {}
  if (!silent && prev.view === 'ver') { const vb = document.getElementById('viewVerBtn'); if (vb && appView === 'medir') vb.click(); }
}
function savePoiEdit() {
  const p = pois.find(q => q.id === poiEditId); if (!p) { endPoiEdit(); return; }
  if (!panelPoiHeightOk()) return;
  const g = (id) => document.getElementById(id);
  pendingPoi = null; editingPoiId = p.id;
  const pv = { name: g('editNameInput').value.trim() || poiAutoText(poiPanelKind()), note: g('editNoteInput').value.trim(), hito: g('editPoiHito').checked, hVal: g('editPoiRefH').value, park: isParkKind(poiPanelKind()), car: poiPanelKind() === 'park' };
  poiColor = themeColor; poiEditSize = POI_SIZES[settings.poiSize] ? settings.poiSize : 'm';
  if (confirmPoi(pv)) { if (poiEditPrev) poiEditPrev.saved = true; endPoiEdit(); }
}
