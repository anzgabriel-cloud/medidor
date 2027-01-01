window.MV = window.MV || {}; window.MV.anillos = '2026.12.25-v2-516';   // versión: debe coincidir con app.js (se controla al iniciar)
/* Anillos con radio: círculo alrededor de un punto (1 m a 100 km o más), solo visual.
   Flujo: herramienta anillo → mira en el centro del mapa → [+] deja caer el anillo → se escribe el radio → [guardar].
   Se guarda aparte (localStorage 'medidor_anillos'); la lista está en Guardados > Anillos. */
(function () {
  'use strict';
  var KEY = 'medidor_anillos';
  var $ = function (id) { return document.getElementById(id); };
  var body = document.body;
  var ui = !!$('modeRingBtn') && !!$('ringNewBtn');

  var ringMode = false, aiming = false;
  var draft = null;            // { lat, lng, r, color } mientras no se guarda
  var draftLayer = null;       // L.layerGroup del borrador
  var savedLayers = {};        // id -> L.layerGroup
  var rings = load();
  var unit = 'big';
  var sessionIds = [];         // anillos guardados en esta sesión del modo (para deshacer)
  var redoStack = [];          // { kind:'draft', d } | { kind:'saved', r }

  function load() {
    try {
      var a = JSON.parse(localStorage.getItem(KEY) || '[]');
      return Array.isArray(a) ? a.filter(function (x) { return x && Number.isFinite(x.lat) && Number.isFinite(x.lng) && Number.isFinite(x.r) && x.r > 0; }) : [];   // descarta registros dañados
    } catch (e) { return []; }
  }
  function persist() { try { localStorage.setItem(KEY, JSON.stringify(rings)); } catch (e) { if (typeof toast === 'function') toast({ type: 'error', title: 'No se pudo guardar', message: 'El almacenamiento del navegador está lleno o bloqueado.' }); } }
  function getMap() { try { return (typeof map !== 'undefined' && map && map.getContainer) ? map : null; } catch (e) { return null; } }
  function fmt(r, u) {
    if (u === 'small' || u === 'big') {   // respeta la unidad con la que se escribió el radio (metros → «1500 m», no «1,5 km»)
      var ip = false; try { ip = typeof isImp === 'function' && isImp(); } catch (e) {}
      var big = u === 'big', div = big ? (ip ? 1609.344 : 1000) : (ip ? 0.3048 : 1), v = r / div;
      var t = (big ? Math.round(v * 1000) / 1000 : Math.round(v)).toString().replace('.', ',');
      return t + ' ' + (big ? (ip ? 'mi' : 'km') : (ip ? 'ft' : 'm'));
    }
    if (Math.round(r) >= 1000) { var k = r / 1000; return (k >= 10 ? Math.round(k * 10) / 10 : Math.round(k * 100) / 100).toString().replace('.', ',') + ' km'; }
    return Math.round(r).toString() + ' m';
  }
  var ANGS = [90, 135, 45, 180, 0, 225, 315, 270];
  function pickAng(lat, lng) {
    var n = 0;
    rings.forEach(function (x) { if (Math.abs(x.lat - lat) < 0.0004 && Math.abs(x.lng - lng) < 0.0004) n++; });   // ~40 m: mismo centro
    return ANGS[n % ANGS.length];
  }
  function safeColor(c) { return /^#[0-9a-f]{6}$/i.test(c || '') ? c : '#3ecf7e'; }
  function curColor() { try { return safeColor(themeColor); } catch (e) { return '#3ecf7e'; } }

  // --- Dibujo: círculo + radio hacia el este + etiqueta ---
  function build(m, a, interactive) {
    var g = L.layerGroup();
    var c = L.latLng(a.lat, a.lng), col = safeColor(a.color);
    L.circle(c, { radius: a.r, color: col, weight: 3, fill: false, interactive: false }).addTo(g);
    if (interactive) {   // borde ancho e invisible: se toca el aro (no el interior) para consultar el anillo
      var hitC = L.circle(c, { radius: a.r, fill: false, color: '#000', weight: 26, opacity: 0.01, interactive: true }).addTo(g);
      var ent = window.MedidorPick && window.MedidorPick.add({ map: m, hit: hitC, d: window.MedidorPick.ringDist(a.lat, a.lng, a.r), open: function (ev) { selectRing(a, ev); } });
      hitC.on('click', function (ev) { var t = ent ? window.MedidorPick.pick(ev, ent) : null; if (t && t !== ent) t.open(ev); else selectRing(a, ev); });
    }
    var b = (a.ang == null ? 90 : a.ang) * Math.PI / 180;   // rumbo del radio: cada anillo concéntrico gira el suyo para no pisar las etiquetas
    var e = L.latLng(a.lat + a.r * Math.cos(b) / 111320, a.lng + a.r * Math.sin(b) / (111320 * Math.max(0.05, Math.cos(a.lat * Math.PI / 180))));
    L.polyline([c, e], { color: col, weight: 2, dashArray: '6,5', interactive: false }).addTo(g);
    L.circleMarker(c, { radius: 5, color: '#fff', weight: 2, fillColor: col, fillOpacity: 1, interactive: false }).addTo(g);
    var mid = L.latLng((a.lat + e.lat) / 2, (a.lng + e.lng) / 2);
    L.marker(mid, { interactive: false, keyboard: false, icon: L.divIcon({
      className: 'ring-label', html: '<span style="border-color:' + col + '">' + fmt(a.r, a.u) + '</span>', iconSize: [0, 0]
    }) }).addTo(g);
    if (firstAtCenter(a)) {   // etiqueta del centro (una sola por centro, aunque haya anillos concéntricos)
      L.marker(c, { interactive: false, keyboard: false, icon: L.divIcon({
        className: 'ring-label ring-center', html: '<span style="border-color:' + col + '">Centro de radio</span>', iconSize: [0, 0]
      }) }).addTo(g);
    }
    g.addTo(m);
    return g;
  }
  /** ¿Es este el primer anillo visible de su centro (~40 m)? Evita repetir "Centro de radio" en anillos concéntricos */
  function firstAtCenter(a) {
    for (var i = 0; i < rings.length; i++) {
      var x = rings[i];
      if (x === a) return true;
      if (!x.hidden && Math.abs(x.lat - a.lat) < 0.0004 && Math.abs(x.lng - a.lng) < 0.0004) return false;
    }
    return true;
  }
  function clearDraftLayer() { var m = getMap(); if (draftLayer && m) m.removeLayer(draftLayer); draftLayer = null; }
  function drawDraft() {
    var m = getMap(); if (!m) return;
    clearDraftLayer();
    if (draft) draftLayer = build(m, draft);
  }
  function renderSaved() {
    var m = getMap(); if (!m || !ui) return;
    Object.keys(savedLayers).forEach(function (k) { m.removeLayer(savedLayers[k]); });
    savedLayers = {};
    var kindOff = false; try { kindOff = JSON.parse(localStorage.getItem('medidor_hidden_kinds') || '[]').indexOf('ring') >= 0; } catch (e) {}
    rings.forEach(function (a) { if (!a.hidden && !kindOff) savedLayers[a.id] = build(m, a, true); });
    var n = $('fmRingN'); if (n) n.textContent = String(rings.length);
  }
  // --- Consulta: tocar el aro en Modo vista abre la tarjeta con datos y menú ⋯ ---
  var hlLayer = null;
  function clearHl() { var m = getMap(); if (hlLayer && m) m.removeLayer(hlLayer); hlLayer = null; }
  function canSelect() {
    try { return !(window.navActive && window.navActive()) && typeof appView !== 'undefined' && appView === 'ver' && !(typeof poiMode !== 'undefined' && poiMode) && !!window.MedidorConsulta; } catch (e) { return false; }
  }
  function rname(r) { return (r.name && String(r.name).trim()) || ('Radio ' + fmt(r.r, r.u)); }
  function selectRing(a, ev) {
    if (!canSelect()) return;
    if (ev) L.DomEvent.stopPropagation(ev);
    var m = getMap(); if (!m) return;
    var nf = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });
    var r = a.r, R = lenMain(r), Di = lenMain(2 * r), Ci = lenMain(2 * Math.PI * r), area = Math.PI * r * r, A = areaMain(area);
    if (a.u === 'small' && !imp()) R = { v: r, u: 'm' };
    var d = a.ts && typeof createdTs === 'function' ? createdTs(a.ts) : (a.ts ? new Date(a.ts).toLocaleDateString('es-AR') : '');
    clearHl();
    if (window.flashGeo) window.flashGeo(L.circle([a.lat, a.lng], { radius: r, fill: false, color: '#fff', weight: 10, opacity: 1, interactive: false, className: 'sel-flash' }));
    var spec, cOn = false, base = (a.note && String(a.note).trim() ? 'Nota: ' + String(a.note).trim() + '\n' : '') + 'Centro de radio: ' + fmtCoord(a.lat, a.lng);
    var canC = typeof window.ringContourEligible === 'function' && window.ringContourEligible(a);
    function toggleC() {
      cOn = !cOn;
      if (!cOn) { try { window.clearContours(); } catch (e) {} window.MedidorConsulta.update(spec, { extra: base }); return; }
      window.MedidorConsulta.update(spec, { extra: base + '\nCalculando curvas de nivel…' });
      window.showRingContours(a, function (txt, ok) {
        if (!ok) cOn = false;
        window.MedidorConsulta.update(spec, { extra: base + '\n' + txt });
      });
    }
    spec = {
      kind: 'ring', color: a.color, title: (a.name && a.name.trim()) || ('Anillo ' + fmt(r, a.u)), meta: (a.name && a.name.trim() ? 'Anillo de ' + fmt(r, a.u) + ' · ' : 'Radio desde un punto · ') + d,
      metrics: [[{ label: 'Radio', value: nf.format(R.v), unit: R.u, sub: lenSub(r), cls: 'text-orange-300' }, { label: 'Diámetro', value: nf.format(Di.v), unit: Di.u, sub: lenSub(2 * r) }],
                [{ label: 'Circunferencia', value: nf.format(Ci.v), unit: Ci.u, sub: lenSub(2 * Math.PI * r) }, { label: 'Superficie', value: nf.format(A.v), unit: A.u, sub: areaSub(area), cls: 'text-emerald-400' }]],
      extra: base,
      actions: [
        canC ? { key: 'wide', icon: 'mountain', label: 'Curvas de nivel', cls: 'text-slate-200', on: function () { return cOn; }, run: toggleC } : null,
        { key: 'edit', icon: 'pencil', label: 'Editar', cls: 'text-amber-300', run: function () { editRing(a); } },
        { key: 'del', icon: 'trash-2', label: 'Borrar', cls: 'text-red-400', run: function () {
          confirmDelete(a.name && a.name.trim() ? '«' + a.name.trim() + '»' : 'el anillo de ' + fmt(r, a.u)).then(function (ok) {
            if (!ok) return;
            rings = rings.filter(function (x) { return x.id !== a.id; }); persist(); renderSaved(); window.MedidorConsulta.close();
          });
        } },
      ].filter(Boolean),
      onClose: function () { clearHl(); try { window.clearContours(); } catch (e) {} }
    };
    window.MedidorConsulta.open(spec);
  }
  // Editar: nombre (opcional), radio (m o km) y color
  var RCOLORS = ['#3ecf7e', '#1a8f3c', '#ffe600', '#ff6600', '#48cae4', '#3b82f6', '#8a2be2', '#ff00a0', '#e10600', '#ffffff', '#9ca3af', '#111827', '#8b5a2b'];
  function editRing(a, after) {
    var nameIn = $('ringEditName'), modal = $('ringEditModal'), inp = $('ringEditRadius'), ub = $('ringEditUnit'), box = $('ringEditColors'), err = $('ringEditErr');
    if (!modal || !inp || !ub || !box) return;
    try { window.MedidorConsulta.close(); } catch (e) {}   // v2-384: sin la tarjeta del anillo detrás del panel
    var col = safeColor(a.color), big = a.u ? a.u === 'big' : a.r >= M_BIG();
    var orig0 = { r: a.r, color: a.color, u: a.u }, savedOk = false;   // v2-426: color y radio se ven en el mapa antes de guardar; cancelar los restaura
    function prevRing() { a.color = col; var mm = curMeters(); if (isFinite(mm) && mm > 0 && mm <= 2000000) a.r = mm; renderSaved(); }
    function setSw() {
      ub.setAttribute('data-pos', big ? '1' : '0'); ub.setAttribute('aria-checked', big ? 'true' : 'false');
      $('ringEditUnitS').textContent = imp() ? 'ft' : 'm'; $('ringEditUnitB').textContent = imp() ? 'mi' : 'km';
    }
    function fmtV(m) { return String(Math.round(m / (big ? M_BIG() : M_SMALL()) * 1000) / 1000).replace('.', ','); }
    function curMeters() { var v = parseFloat(String(inp.value).replace(',', '.')); return isFinite(v) ? v * (big ? M_BIG() : M_SMALL()) : NaN; }
    if (nameIn) nameIn.value = a.name || '';
    var noteIn = $('ringEditNote'), noteTgl = $('ringEditNoteTgl');
    if (noteIn) noteIn.value = a.note || '';
    function noteOpen(v) { modal.classList.toggle('er-note-open', v); if (noteTgl) noteTgl.setAttribute('aria-expanded', v ? 'true' : 'false'); }
    if (noteTgl) noteTgl.onclick = function () { noteOpen(!modal.classList.contains('er-note-open')); if (modal.classList.contains('er-note-open') && noteIn) { try { noteIn.focus(); } catch (e) {} } };
    noteOpen(!!(a.note && String(a.note).trim()));
    inp.value = fmtV(a.r); setSw(); err.classList.add('hidden');
    ub.onclick = function () {   // conserva el número escrito y cambia la unidad (igual que en Nuevo anillo)
      big = !big; setSw(); prevRing();
    };
    inp.oninput = prevRing;
    function paint() { Array.prototype.forEach.call(box.children, function (b) { b.classList.toggle('active', b.getAttribute('data-color').toLowerCase() === col.toLowerCase()); }); }
    box.innerHTML = '';
    RCOLORS.forEach(function (c) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'color-swatch'; b.style.background = c; b.setAttribute('data-color', c); b.setAttribute('aria-label', 'Color ' + c);
      b.onclick = function () { col = c; paint(); prevRing(); };
      box.appendChild(b);
    });
    paint();
    function close() { if (!savedOk && (a.r !== orig0.r || a.color !== orig0.color)) { a.r = orig0.r; a.color = orig0.color; if (orig0.u === undefined) delete a.u; else a.u = orig0.u; renderSaved(); } modal.classList.add('hidden'); }
    $('ringEditCancel').onclick = close;
    $('ringEditOk').onclick = function () {
      var meters = curMeters(); if (!isFinite(meters)) meters = 0;
      if (!(meters > 0) || meters > 2000000) { err.classList.remove('hidden'); return; }
      savedOk = true;
      a.r = meters; a.color = col; a.u = big ? 'big' : 'small';
      var nm = nameIn ? nameIn.value.trim().slice(0, 60) : ''; if (nm) a.name = nm; else delete a.name;
      var nt2 = noteIn ? noteIn.value.trim().slice(0, 2000) : ''; if (nt2) a.note = nt2; else delete a.note;
      persist(); renderSaved(); close();
      if (after) after(); else selectRing(a);
    };
    modal.classList.remove('hidden');
    // v2-378: paleta de pintor junto al radio, como en los demás paneles
    (function () {
      var rowR = $('ringEditOk').parentNode; if (rowR && window.MVpalBtn) window.MVpalBtn(box, rowR, false);
    })();
    try { (nameIn || inp).focus(); } catch (e) {}
  }
  var sig = function (x) { return x.lat.toFixed(6) + ',' + x.lng.toFixed(6) + ',' + Math.round(x.r); };
  window.MedidorAnillos = {
    refresh: function () { renderSaved(); },
    defaultName: function () { try { return nextName('Anillo', rings); } catch (e) { return 'Anillo'; } },   // v2-393: «Anillo N» como en las demás mediciones
    totalN: function () { return rings.length; },
    hiddenN: function () { return rings.filter(function (a) { return a.hidden; }).length; },
    busy: function () { return !!(ringMode && draft); },
    /** v2-508: quita varios de una vez; devuelve la función que los repone en su lugar */
    isHidden: function (id) { return rings.some(function (x) { return x.id === id && x.hidden; }); },
    setHidden: function (ids, v) { rings.forEach(function (x) { if (!ids || ids.indexOf(x.id) >= 0) x.hidden = v; }); persist(); renderSaved(); renderList(); },
    remove: function (ids) { var old = rings; rings = old.filter(function (x) { return ids.indexOf(x.id) < 0; }); persist(); renderSaved(); renderList(); return function () { rings = MVrestore(old, rings, ids); persist(); renderSaved(); renderList(); }; },
    list: function (ids) { return rings.filter(function (r) { return !ids || ids.indexOf(r.id) >= 0; }).map(function (a) { return { lat: a.lat, lng: a.lng, r: a.r, color: a.color, ang: a.ang, name: a.name, note: a.note || '', hidden: !!a.hidden, created: a.ts }; }); },
    add: function (items) {
      var n = 0, d = 0, have = {}; rings.forEach(function (a) { have[sig(a)] = 1; });
      items.forEach(function (it) {
        var x = { id: 'r' + Date.now().toString(36) + Math.random().toString(16).slice(2, 6), lat: it.lat, lng: it.lng, r: it.r, color: safeColor(it.color), ang: it.ang != null ? it.ang : pickAng(it.lat, it.lng), hidden: !!it.hidden, ts: (it.created > 1e12 && it.created <= Date.now()) ? it.created : Date.now() };
        if (it.name) x.name = String(it.name).slice(0, 60);
        if (it.note) x.note = String(it.note).slice(0, 2000);
        if (have[sig(x)]) { d++; return; }
        have[sig(x)] = 1; rings.push(x); n++;
      });
      if (n) { persist(); renderSaved(); }
      return { added: n, dupes: d };
    },
    clear: function () { rings = []; persist(); renderSaved(); }
  };
  if (!ui) return;
  var tries = 0;
  (function waitMap() { if (getMap()) { renderSaved(); } else if (tries++ < 60) setTimeout(waitMap, 250); })();

  // --- Estados del modo ---
  function setCross(on) { aiming = on; var c = $('poiCrosshair'); if (c) c.classList.toggle('visible', on); }
  function showRow(on) { var r = $('ringRow'); if (r) r.classList.toggle('off', !on); }
  function syncButtons() {
    var ok = !!(draft && draft.r > 0);
    var s = $('ringSaveBtn'); if (s) { s.disabled = !ok; s.style.opacity = ok ? '' : '.35'; }
    var t = $('ringClearBtn'); if (t) { t.disabled = !draft; t.style.opacity = draft ? '' : '.35'; }
    var u = $('ringUndoBtn'), uo = !!(draft || sessionIds.length); if (u) { u.disabled = !uo; u.style.opacity = uo ? '' : '.35'; }
    var rd = $('ringRedoBtn'), ro = redoStack.length > 0; if (rd) { rd.disabled = !ro; rd.style.opacity = ro ? '' : '.35'; }
    var n = $('ringNewBtn'); if (n) n.title = draft ? 'Nuevo anillo (descarta el actual)' : 'Dejar caer el anillo en la mira';
  }
  function startAiming() {
    draft = null; clearDraftLayer(); showRow(false); setCross(true); syncButtons();
  }
  function forceMode() { var mc = $('mainControls'); if (mc && ringMode && mc.getAttribute('data-mode') !== 'ring') mc.setAttribute('data-mode', 'ring'); }
  function enter() {
    if (typeof ensureMedir === 'function') ensureMedir();
    if (typeof isLocked !== 'undefined' && isLocked) return;
    if (typeof poiMode !== 'undefined' && poiMode && typeof exitPoiMode === 'function') exitPoiMode(false);
    if (typeof gpsWatchId !== 'undefined' && gpsWatchId !== null && typeof stopGpsTracking === 'function') stopGpsTracking();
    else if (typeof trackMode !== 'undefined' && trackMode) { trackMode = false; if (typeof setGpsBtnState === 'function') setGpsBtnState(false); if (typeof refreshTrackBar === 'function') refreshTrackBar(); }
    if (typeof setDrawingActive === 'function') setDrawingActive(false);   // los toques en el mapa no agregan vértices
    ringMode = true; sessionIds = []; redoStack = [];
    var off = 'w-full flex items-center gap-2 py-2 px-2 rounded-lg text-xs font-bold text-slate-300 bg-slate-800/70 border border-slate-600/50 min-h-[36px]';
    ['modePolyBtn', 'modeLineBtn', 'modeTrackBtn', 'modePoiBtn'].forEach(function (id) { var b = $(id); if (b) b.className = off; });
    $('modeRingBtn').setAttribute('aria-pressed', 'true');
    forceMode();
    startAiming();
  }
  function exit() {
    if (!ringMode) return;
    ringMode = false; draft = null; sessionIds = []; redoStack = []; clearDraftLayer(); setCross(false); showRow(false);
    $('modeRingBtn').setAttribute('aria-pressed', 'false');
    if (typeof setMode === 'function') { try { setMode(mode); } catch (e) {} }
    else if (typeof updateModeTheme === 'function') updateModeTheme();
  }

  $('modeRingBtn').onclick = function () { if (ringMode) return; enter(); };
  // Cualquier otra herramienta o volver a Ver cierra el modo anillo (el borrador se descarta)
  ['modePolyBtn', 'modeLineBtn', 'modeTrackBtn', 'modePoiBtn', 'modeFreeBtn', 'modePlanoBtn', 'viewVerBtn'].forEach(function (id) {
    var b = $(id); if (b) b.addEventListener('click', exit, true);
  });
  var mc = $('mainControls');
  if (mc) new MutationObserver(function () { forceMode(); }).observe(mc, { attributes: true, attributeFilter: ['data-mode'] });

  // --- Acciones ---
  $('ringNewBtn').onclick = function () {
    if (!ringMode) return;
    if (draft || !aiming) { redoStack = []; startAiming(); return; }   // con un anillo caído: vuelve a apuntar
    redoStack = [];
    var m = getMap(); if (!m) return;
    var c; try { c = (typeof poiAimLatLng === 'function') ? poiAimLatLng() : m.getCenter(); } catch (e) { c = m.getCenter(); }   // donde apunta la mira
    draft = { lat: c.lat, lng: c.lng, r: 1000, color: curColor(), ang: pickAng(c.lat, c.lng) };
    setCross(false); drawDraft(); showRow(true); syncButtons();
    var inp = $('ringRadius');
    setUnit('big'); inp.value = '1';
    applyRadius(false);
    // sin foco automático: el teclado no tapa el panel; se abre solo si se toca el campo de radio
    try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch (e) {}
  };
  function parseRadius() {
    var v = parseFloat(String($('ringRadius').value).replace(',', '.'));
    if (!isFinite(v) || v <= 0) return 0;
    return toMeters(v);
  }
  function applyRadius(fit) {
    if (!draft) return;
    var r = parseRadius();
    if (!r) { syncButtons(); return; }
    draft.r = Math.min(r, 2000000); draft.u = unit;
    drawDraft(); syncButtons();
    if (fit) { var m = getMap(); if (m && draftLayer) { try { m.fitBounds(L.latLng(draft.lat, draft.lng).toBounds(draft.r * 2), { padding: [30, 30], animate: true }); } catch (e) {} } }
  }
  $('ringRadius').addEventListener('input', function () { applyRadius(false); });
  // Confirmar el radio: se ve el anillo completo y la fila de radio se cierra (queda [+] [guardar])
  function confirmRadius() { applyRadius(true); $('ringRadius').blur(); if (draft && draft.r > 0) showRow(false); }
  $('ringRadius').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); confirmRadius(); } });
  // Unidad del radio: 'small' (m / ft) o 'big' (km / mi), según el sistema elegido en Ajustes
  function imp() { try { return typeof isImp === 'function' && isImp(); } catch (e) { return false; } }
  var M_SMALL = function () { return imp() ? 0.3048 : 1; }, M_BIG = function () { return imp() ? 1609.344 : 1000; };
  function toMeters(v) { return v * (unit === 'big' ? M_BIG() : M_SMALL()); }
  function setUnit(u) {
    unit = u; var sw = $('ringUnit'); if (!sw) return;
    $('ringUnitS').textContent = imp() ? 'ft' : 'm'; $('ringUnitB').textContent = imp() ? 'mi' : 'km';
    sw.setAttribute('data-pos', u === 'big' ? '1' : '0'); sw.setAttribute('aria-checked', u === 'big' ? 'true' : 'false');
  }
  $('ringUnit').onclick = function () {
    var nu = unit === 'big' ? 'small' : 'big';   // conserva el número que está escrito, cambia la unidad
    setUnit(nu); applyRadius(false);
  };
  function setRadiusInput(r) {
    var inp = $('ringRadius'); if (!inp) return;
    setUnit(r >= M_BIG() ? 'big' : 'small');
    if (draft) draft.u = unit;
    var v = r / (unit === 'big' ? M_BIG() : M_SMALL());
    inp.value = String(Math.round(v * 1000) / 1000).replace('.', ',');
  }
  $('ringClearBtn').onclick = function () { if (draft) { redoStack = []; startAiming(); } };
  $('ringUndoBtn').onclick = function () {
    if (!ringMode) return;
    if (draft) { redoStack.push({ kind: 'draft', d: draft }); startAiming(); return; }
    var id = sessionIds.pop(); if (!id) return;
    var r = rings.filter(function (x) { return x.id === id; })[0];
    if (r) { redoStack.push({ kind: 'saved', r: r }); rings = rings.filter(function (x) { return x.id !== id; }); persist(); renderSaved(); }
    syncButtons();
  };
  $('ringRedoBtn').onclick = function () {
    if (!ringMode) return;
    var it = redoStack.pop(); if (!it) return;
    if (it.kind === 'saved') { rings.push(it.r); sessionIds.push(it.r.id); persist(); renderSaved(); syncButtons(); return; }
    draft = it.d; setCross(false); drawDraft(); showRow(true); setRadiusInput(draft.r); syncButtons();
  };
  $('ringSaveBtn').onclick = function () {
    if (!draft || !(draft.r > 0)) return;
    var nr = { id: 'r' + Date.now().toString(36) + Math.random().toString(16).slice(2, 5), lat: draft.lat, lng: draft.lng, r: draft.r, color: draft.color, ang: draft.ang, u: unit, hidden: false, ts: Date.now() };
    var en = $('editNameInput'), nm = en ? en.value.trim().slice(0, 60) : '';   // v2-328: nombre del panel (el anillo no lleva nota)
    nr.name = nm || nextName('Anillo', rings);
    var eno = $('editNoteInput'), nt = eno ? eno.value.trim().slice(0, 2000) : ''; if (nt) nr.note = nt;   // v2-392: el anillo también lleva nota
    try { resetEditMeta(); } catch (e) {}
    rings.push(nr); sessionIds.push(nr.id); redoStack = [];
    persist(); renderSaved();
    var r = draft.r, ru = unit;
    startAiming();
    if (typeof toast === 'function') toast({ type: 'success', title: 'Anillo guardado', message: 'Radio ' + fmt(r, ru) + '. Lo ves en Guardados > Anillos.', duration: 2500 });
    if (window.warnIfKindHidden) warnIfKindHidden('ring', nr.name, 1);
  };
  // Cambiar el color con el anillo caído lo repinta
  var pal = $('colorPalette');
  if (pal) pal.addEventListener('click', function () {
    if (!ringMode || !draft) return;
    setTimeout(function () { draft.color = curColor(); drawDraft(); }, 0);
  });

  // --- Lista de anillos guardados ---
  function closeList() { $('ringList').classList.add('hidden'); }
  var listFilter = '';
  function renderList() {
    var box = $('ringItems'); box.innerHTML = '';
    var U = window.MVui || {};
    var q = listFilter.trim().toLowerCase();
    var rows = rings.filter(function (r) { return !q || String(rname(r) + ' radio ' + fmt(r.r, r.u)).toLowerCase().indexOf(q) >= 0; });
    var P = window.MVprox, ll = P && P.ll();
    function ringDist(r) { var d = L.latLng(ll.lat, ll.lng).distanceTo(L.latLng(r.lat, r.lng)); return d <= r.r ? { d: 0, inside: true } : { d: d - r.r, inside: false }; }
    rows = rows.map(function (r, i) { return { r: r, i: i, dist: ll ? ringDist(r) : null }; });
    if (ll) rows.sort(function (a, b) { return (a.dist.d - b.dist.d) || (a.i - b.i); });
    box.dataset.order = rows.map(function (x) { return x.r.id; }).join('|');
    if (!ll && rows.length && P) { var hn = document.createElement('div'); hn.className = 'nogps text-[10px] text-slate-500 px-1 pb-1'; hn.textContent = P.hint; box.appendChild(hn); }
    if (!rows.length) { var p = document.createElement('p'); p.className = 'text-xs text-slate-500 text-center py-4'; p.textContent = q ? 'Sin resultados.' : 'Todavía no hay anillos guardados.'; box.appendChild(p); }
    rows.forEach(function (x) {
      var r = x.r;
      var card = document.createElement('div'); card.className = 'bg-slate-950 border border-slate-800 rounded-xl p-3'; card.dataset.id = r.id;
      var hid = !!r.hidden;
      card.innerHTML = '<div class="flex items-center gap-2"><span class="w-2.5 h-2.5 rounded-full flex-shrink-0" data-dot></span><div class="flex-1 min-w-0"><div class="font-bold text-xs truncate" data-nm></div><div class="text-[10px] text-slate-500" data-sm></div><div class="text-[10px] text-amber-300 font-semibold" data-dist></div></div></div><div class="flex items-center gap-1.5 mt-2" data-btns></div>';
      card.querySelector('[data-dot]').style.background = safeColor(r.color);
      card.querySelector('[data-nm]').textContent = rname(r);
      card.querySelector('[data-sm]').textContent = (r.name && r.name.trim() ? 'Radio ' + fmt(r.r, r.u) + ' · ' : '') + r.lat.toFixed(4) + ', ' + r.lng.toFixed(4);
      card.querySelector('[data-dist]').textContent = P ? P.label(x.dist) : '';
      var btns = card.querySelector('[data-btns]');
      function mk(cls, label, html, fn) { var b = document.createElement('button'); b.type = 'button'; b.className = cls; b.style.cssText = U.IB_STYLE || 'height:40px'; b.title = label; b.setAttribute('aria-label', label); if (label === 'Mostrar' || label === 'Ocultar') b.setAttribute('data-vis', '1'); b.innerHTML = html; b.onclick = fn; btns.appendChild(b); return b; }
      mk(hid ? U.VIS_OFF_CLS : U.VIS_ON_CLS, hid ? 'Mostrar' : 'Ocultar', hid ? U.ICO.eyeOff : U.ICO.eye, function () { r.hidden = !r.hidden; persist(); renderSaved(); renderList(); });
      mk(U.GO_BTN_CLS, 'Ir', U.ICO.go, function () {
        var m = getMap(); if (!m) return;
        if (r.hidden) { r.hidden = false; persist(); renderSaved(); }
        try { m.fitBounds(L.latLng(r.lat, r.lng).toBounds(r.r * 2), { padding: [30, 30] }); } catch (e) {}
        closeList();
      });
      mk(U.EDIT_CLS || (U.IB + 'text-slate-200'), 'Editar', U.ICO.edit || '<i data-lucide="pencil" class="w-5 h-5"></i>', function () { editRing(r, function () { renderList(); }); });
      mk((U.DEL_CLS || (U.IB + 'text-red-500')), 'Borrar', '<i data-lucide="trash-2" class="w-5 h-5"></i>', function () {
        var msg = r.name && r.name.trim() ? '«' + r.name.trim() + '»' : 'el anillo de ' + fmt(r.r, r.u);
        var run = function () { rings = rings.filter(function (x) { return x.id !== r.id; }); persist(); renderSaved(); renderList(); };
        if (typeof window.confirmDelete === 'function') window.confirmDelete(msg).then(function (ok) { if (ok) run(); });
        else if (window.confirm('Borrar ' + msg + '?')) run();
      });
      box.appendChild(card);
    });
    if (window.lucide) lucide.createIcons();
  }
  window.MedidorAnillos.refreshProx = function () {
    var box = $('ringItems'), P = window.MVprox; if (!box || !P) return;
    var ll = P.ll(), q = listFilter.trim().toLowerCase();
    var rows = rings.filter(function (r) { return !q || String(rname(r) + ' radio ' + fmt(r.r, r.u)).toLowerCase().indexOf(q) >= 0; })
      .map(function (r, i) { var d = ll ? L.latLng(ll.lat, ll.lng).distanceTo(L.latLng(r.lat, r.lng)) : null; return { r: r, i: i, dist: ll ? (d <= r.r ? { d: 0, inside: true } : { d: d - r.r, inside: false }) : null }; });
    if (ll) rows.sort(function (a, b) { return (a.dist.d - b.dist.d) || (a.i - b.i); });
    var ids = rows.map(function (x) { return x.r.id; }).join('|');
    if (box.dataset.order !== ids || !!box.querySelector('.nogps') === !!ll) {
      var sc = box.scrollTop, sp = box.parentElement ? box.parentElement.scrollTop : 0;
      renderList(); box.scrollTop = sc; if (box.parentElement) box.parentElement.scrollTop = sp; return;
    }
    rows.forEach(function (x) { var c = box.querySelector('[data-id="' + x.r.id + '"] [data-dist]'); if (c) c.textContent = P.label(x.dist); });
  };
  var sIn = $('ringSearch'); if (sIn) sIn.oninput = function () { listFilter = sIn.value; renderList(); };
  var fmRing = $('fmRing');
  if (fmRing) fmRing.onclick = function () {
    $('folderMenu').classList.add('hidden'); $('tpFolder').setAttribute('aria-expanded', 'false');
    body.classList.remove('pop-open');
    var fl = $('freeList'); if (fl) fl.classList.add('hidden');
    renderList(); $('ringList').classList.remove('hidden');
  };
  $('ringListClose').onclick = function () { closeList(); if (window.reopenFolder) window.reopenFolder(); };
  document.addEventListener('pointerdown', function (e) {
    var l = $('ringList');
    if (l && !l.classList.contains('hidden') && !e.target.closest('#ringList, #fmRing, .toast')) closeList();
  }, true);
  // Abrir buscar / carpeta / medir cierra la lista
  ['tpSearch', 'tpFolder', 'modePoiBtn', 'modePolyBtn', 'modeLineBtn', 'modeTrackBtn', 'modeFreeBtn', 'modeRingBtn', 'modePlanoBtn'].forEach(function (id) { var b = $(id); if (b) b.addEventListener('click', closeList, true); });
  var n0 = $('fmRingN'); if (n0) n0.textContent = String(rings.length);
  syncButtons();
})();
