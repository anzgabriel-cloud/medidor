window.MV = window.MV || {}; window.MV.rutas = '2026.12.25-v2-516';   // versión: debe coincidir con app.js (se controla al iniciar)
/* Ruta a mano alzada: croquis / guía visual para seguir con el punto azul del GPS (no es una medición de precisión).
   Un dedo dibuja, dos dedos mueven y hacen zoom. Cada apoyar-y-levantar es un "tramo"; cada tramo nuevo se une
   (imán) al final del anterior, así la ruta queda continua hasta [Guardar]. Se guarda aparte ('medidor_rutas'),
   se ve en Guardados > Rutas. */
(function () {
  'use strict';
  var KEY = 'medidor_rutas', DKEY = 'medidor_ruta_borrador';
  var $ = function (id) { return document.getElementById(id); };
  var body = document.body;
  var ui = !!$('modeFreeBtn') && !!$('freeSaveBtn');

  var active = false, drawing = false;   // active: modo ruta abierto; drawing: sesión de dibujo iniciada con [+]
  var strokes = [], redo = [];          // tramos: cada uno es [[lat,lng],...] (el primero ya incluye el punto de unión)
  var draftLine = null, liveLine = null, endMark = null, startMark = null;
  var saved = load(), savedLayers = {};
  var pointers = {}, nPtr = 0, cur = null, multi = false;   // cur: { px:[{x,y}], anchor:[lat,lng]|null }
  var wasDragging = false, wasDbl = false;
  strokes = loadDraft();

  function load() {
    try {
      var a = JSON.parse(localStorage.getItem(KEY) || '[]');
      var okPt = function (p) { return Array.isArray(p) ? (Number.isFinite(p[0]) && Number.isFinite(p[1])) : !!(p && Number.isFinite(p.lat) && Number.isFinite(p.lng)); };
      return Array.isArray(a) ? a.filter(function (x) { return x && Array.isArray(x.pts) && x.pts.length >= 2 && x.pts.every(okPt); }) : [];   // descarta registros dañados
    } catch (e) { return []; }
  }
  function persist() { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch (e) { if (typeof toast === 'function') toast({ type: 'error', title: 'No se pudo guardar', message: 'El almacenamiento del navegador está lleno o bloqueado.' }); } }
  function loadDraft() {
    try {
      var a = JSON.parse(localStorage.getItem(DKEY) || '[]');
      if (!Array.isArray(a)) return [];
      return a.filter(function (s) { return Array.isArray(s) && s.length >= 2 && s.every(function (p) { return Array.isArray(p) && isFinite(p[0]) && isFinite(p[1]); }); });
    } catch (e) { return []; }
  }
  function persistDraft() {
    try { if (strokes.length) localStorage.setItem(DKEY, JSON.stringify(strokes)); else localStorage.removeItem(DKEY); } catch (e) {}
  }
  function getMap() { try { return (typeof map !== 'undefined' && map && map.getContainer) ? map : null; } catch (e) { return null; } }
  function safeColor(c) { return /^#[0-9a-f]{6}$/i.test(c || '') ? c : '#3ecf7e'; }
  function curColor() { try { return safeColor(themeColor); } catch (e) { return '#3ecf7e'; } }
  function fmtKm(m) { return Math.round(m) >= 1000 ? (Math.round(m / 10) / 100).toString().replace('.', ',') + ' km' : Math.round(m) + ' m'; }
  function allPts() { var r = []; strokes.forEach(function (s) { r = r.concat(s); }); return r; }
  function dist(pts) {
    var m = getMap(), d = 0; if (!m) return 0;
    for (var i = 1; i < pts.length; i++) d += m.distance(pts[i - 1], pts[i]);
    return d;
  }

  // --- Simplificación Ramer-Douglas-Peucker en píxeles ---
  function rdp(p, eps) {
    if (p.length < 3) return p;
    var keep = new Array(p.length).fill(false); keep[0] = keep[p.length - 1] = true;
    var st = [[0, p.length - 1]];
    while (st.length) {
      var se = st.pop(), a = se[0], b = se[1], mx = 0, ix = -1;
      var A = p[a], B = p[b], dx = B.x - A.x, dy = B.y - A.y, L = dx * dx + dy * dy;
      for (var i = a + 1; i < b; i++) {
        var t = L ? Math.max(0, Math.min(1, ((p[i].x - A.x) * dx + (p[i].y - A.y) * dy) / L)) : 0;
        var ex = A.x + t * dx - p[i].x, ey = A.y + t * dy - p[i].y, d = ex * ex + ey * ey;
        if (d > mx) { mx = d; ix = i; }
      }
      if (mx > eps * eps && ix > 0) { keep[ix] = true; st.push([a, ix], [ix, b]); }
    }
    return p.filter(function (_, i) { return keep[i]; });
  }

  // --- Dibujo ---
  // Tipo de línea: rayas (raya - espacio) o puntos (punto - espacio); se recuerda la última elegida
  // Tipo de línea: 'dash' (-  -  -), 'dot' (·  ·  ·) o 'dashdot' (- · - · -)
  function normStyle(s) { return s === 'dot' || s === 'dashdot' ? s : 'dash'; }
  var lstyle = (function () { try { return normStyle(localStorage.getItem('medidor_ruta_estilo')); } catch (e) { return 'dash'; } })();
  function dashOf(s) { return s === 'dot' ? '1,11' : s === 'dashdot' ? '9,7,1,7' : '9,6'; }
  // Extremos: «A» (inicio, bordó) y «B» (final, azul oscuro), en círculos con borde blanco
  var RED = '#800020', BLUE = '#1e40af';   // se distinguen del punto azul del GPS y su flecha
  function arrowMarker(pts, atEnd, fill) {
    var m = getMap(); if (!m || pts.length < 2) return null;
    var p0 = atEnd ? pts[pts.length - 1] : pts[0];
    var html = '<div class="free-ab" style="background:' + fill + '">' + (atEnd ? 'B' : 'A') + '</div>';
    return L.marker(p0, { icon: L.divIcon({ className: 'free-arrow', html: html, iconSize: [21, 21], iconAnchor: [10.5, 10.5] }), interactive: false, keyboard: false });
  }
  var MAGNET_R = 17, SNAP_R = 36, SNAP_EXIT = 20;   // radio visible del imán, radio de captura y distancia que debe alejarse el dedo
  function drawDraft() {
    persistDraft();
    var m = getMap(); if (!m || !ui) return;
    var col = curColor(), pts = allPts();
    if (!draftLine) draftLine = L.polyline(pts, { color: col, weight: 4, opacity: 0.95, dashArray: dashOf(lstyle), lineCap: 'round', interactive: false }).addTo(m);
    else draftLine.setLatLngs(pts).setStyle({ color: col, dashArray: dashOf(lstyle) });
    if (endMark) { m.removeLayer(endMark); endMark = null; }
    if (startMark) { m.removeLayer(startMark); startMark = null; }
    if (pts.length) {
      var end = pts[pts.length - 1];
      // el círculo del final es el "imán": al apoyar el dedo cerca de él, el trazo nuevo arranca desde el final exacto
      var ring = L.circleMarker(end, { radius: MAGNET_R, color: '#fff', weight: 2, dashArray: '3,5', fillColor: col, fillOpacity: 0.22, interactive: false });
      var sa = arrowMarker(pts, false, RED), ea = arrowMarker(pts, true, BLUE);
      startMark = L.layerGroup(sa ? [sa] : []).addTo(m);
      endMark = L.layerGroup([ring].concat(ea ? [ea] : [])).addTo(m);
    }
    syncUI();
  }
  function syncUI() {
    var pts = allPts(), n = pts.length;
    function en(id, on) { var b = $(id); if (b) { b.disabled = !on; b.style.opacity = on ? '' : '.35'; } }
    en('freeUndoBtn', strokes.length > 0); en('freeRedoBtn', redo.length > 0);
    en('freeSaveBtn', n >= 2); en('freeClearBtn', strokes.length > 0 || redo.length > 0);
    updateNum(n >= 2 ? dist(pts) : 0);
  }
  function updateNum(d) {
    var el = $('freeNum'); if (!el) return;
    el.classList.toggle('on', active && d > 0);
    $('freeNumV').textContent = '≈ ' + fmtKm(d);
    scheduleElev(d > 0 ? allPts() : []);
    placeNum();
  }
  // Altitud media de lo dibujado (se consulta con una pausa para no pedirla en cada movimiento del dedo)
  var elevSig = '', elevT = null;
  function scheduleElev(pts) {
    var out = $('freeNumE'); if (!out) return;
    var sig = pts.length < 2 ? '' : pts.length + '|' + pts[0][0].toFixed(5) + ',' + pts[0][1].toFixed(5) + '|' + pts[pts.length - 1][0].toFixed(5) + ',' + pts[pts.length - 1][1].toFixed(5);
    if (sig === elevSig) return;
    elevSig = sig; clearTimeout(elevT);
    if (!sig || typeof lineSamples !== 'function' || typeof fetchElevations !== 'function') { out.textContent = '—'; return; }
    out.textContent = '…';
    var ll = pts.map(function (p) { return L.latLng(p[0], p[1]); });
    elevT = setTimeout(function () {
      var smp = lineSamples(ll); if (!smp) { out.textContent = '—'; return; }
      fetchElevations(smp.samples.map(function (x) { return x.ll; })).then(function (z) {
        if (elevSig !== sig) return;      // mientras tanto cambió el trazo
        var v = z.filter(function (q) { return q !== null; });
        out.textContent = v.length ? fmtElev(v.reduce(function (a, b) { return a + b; }, 0) / v.length) : '—';
      }).catch(function () { if (elevSig === sig) out.textContent = '—'; });
    }, 900);
  }
  /** La etiqueta va pegada arriba del panel de acción, a su borde derecho (igual que en las otras mediciones) */
  function placeNum() {
    var el = $('freeNum'), tb = $('bottomToolbar'); if (!el || !tb) return;
    var rc = tb.getBoundingClientRect(); if (!rc.width) return;
    el.style.bottom = Math.round(window.innerHeight - rc.top + 6) + 'px';
    el.style.right = Math.round(document.documentElement.clientWidth - rc.right) + 'px';
    el.style.maxWidth = Math.round(rc.width) + 'px';
  }
  window.addEventListener('resize', placeNum);
  if (window.ResizeObserver && $('bottomToolbar')) new ResizeObserver(placeNum).observe($('bottomToolbar'));
  // Nombre de la ruta sobre el trazo (mismo estilo que el de recorridos y demás mediciones; sigue «Nombres según el zoom»)
  function nameTag(r, onClick) {
    try {
      var name = r.name || 'Ruta', col = safeColor(r.color), pts = r.pts; if (!pts || pts.length < 2) return null;
      var w = Math.max(40, name.length * 6.2);
      try { var c = document.createElement('canvas').getContext('2d'); c.font = '700 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'; w = Math.ceil(c.measureText(name).width); } catch (e) {}
      var tw = Math.min(220, Math.max(36, w + 14));
      var html = '<div style="background:rgba(15,23,42,0.9);border:1px solid ' + (col === '#111827' ? '#94a3b8' : col) + ';color:' + labelTextColor(col) + ';font-size:10px;font-weight:700;padding:2px 6px;border-radius:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:' + tw + 'px;box-shadow:0 2px 8px rgba(0,0,0,0.5);pointer-events:auto;cursor:pointer;line-height:14px;">' + escapeHtml(name) + '</div>';
      var mk = L.marker(nameAnchor(pts, false), { icon: L.divIcon({ className: 'item-name-tag', html: html, iconSize: [tw, 20], iconAnchor: [Math.round(tw / 2), 10] }), interactive: true, keyboard: false });
      mk.on('click', function (ev) { if (ev.originalEvent) L.DomEvent.stopPropagation(ev); onClick(ev); });
      return mk;
    } catch (e) { return null; }
  }
  function renderSaved() {
    var m = getMap(); if (!m || !ui) return;
    Object.keys(savedLayers).forEach(function (k) { m.removeLayer(savedLayers[k]); });
    savedLayers = {};
    var kindOff = false; try { kindOff = JSON.parse(localStorage.getItem('medidor_hidden_kinds') || '[]').indexOf('free') >= 0; } catch (e) {}
    saved.forEach(function (r) {
      if (r.hidden || kindOff) return;
      var line = L.polyline(r.pts, { color: safeColor(r.color), weight: 4, opacity: 0.9, dashArray: dashOf(r.style), lineCap: 'round', interactive: false });
      var sa = arrowMarker(r.pts, false, RED), ea = arrowMarker(r.pts, true, BLUE);
      // trazo ancho e invisible: facilita tocar la ruta para consultarla
      var hit = L.polyline(r.pts, { color: '#000', weight: 26, opacity: 0.01, interactive: true });
      var ent = window.MedidorPick && window.MedidorPick.add({ map: m, hit: hit, d: window.MedidorPick.lineDist(r.pts.map(function (p) { return L.latLng(p); })), open: function (ev) { selectRoute(r, ev); } });
      hit.on('click', function (ev) { var t = ent ? window.MedidorPick.pick(ev, ent) : null; if (t && t !== ent) t.open(ev); else selectRoute(r, ev); });
      var tag = nameTag(r, function (ev) { selectRoute(r, ev); });
      savedLayers[r.id] = L.layerGroup([line, hit].concat(sa ? [sa] : [], ea ? [ea] : [], tag ? [tag] : [])).addTo(m);
    });
    var n = $('fmFreeN'); if (n) n.textContent = String(saved.length);
  }
  // --- Consulta: tocar la ruta en Modo vista abre la tarjeta con datos y menú ⋯ ---
  var hlLayer = null;
  function clearHl() { var m = getMap(); if (hlLayer && m) m.removeLayer(hlLayer); hlLayer = null; }
  function canSelect() {
    try { return !(window.navActive && window.navActive()) && typeof appView !== 'undefined' && appView === 'ver' && !(typeof poiMode !== 'undefined' && poiMode) && !!window.MedidorConsulta; } catch (e) { return false; }
  }
  function selectRoute(rt, ev) {
    if (!canSelect()) return;
    if (ev) L.DomEvent.stopPropagation(ev);
    var m = getMap(); if (!m) return;
    var nf = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });
    var pts = rt.pts, a = L.latLng(pts[0][0], pts[0][1]), b = L.latLng(pts[pts.length - 1][0], pts[pts.length - 1][1]);
    var total = rt.dist || dist(pts);
    var T = lenMain(total);
    var d = rt.ts && typeof createdTs === 'function' ? createdTs(rt.ts) : (rt.ts ? new Date(rt.ts).toLocaleDateString('es-AR') : (rt.date ? 'Fecha ' + rt.date : ''));
    clearHl();
    if (window.flashGeo) window.flashGeo(L.polyline(pts, { color: '#fff', weight: 10, opacity: 1, interactive: false, className: 'sel-flash', lineJoin: 'round', lineCap: 'round' }));
    var spec = {
      color: rt.color, title: rt.name || 'Ruta/Sendero a mano alzada', hideLabel: true, meta: pts.length + ' puntos · ' + d + ' · distancia aproximada',
      metrics: [[{ label: 'Distancia', value: '≈ ' + nf.format(T.v), unit: T.u, sub: lenSub(total), cls: 'text-violet-300' },
                 { label: 'Altitud s.n.m. media', value: '…', sub: 'calculando', cls: 'text-amber-300' }]],
      extra: (rt.note ? 'Nota: ' + rt.note + '\n' : '') + 'Inicio: ' + fmtCoord(a.lat, a.lng) + '   Fin: ' + fmtCoord(b.lat, b.lng),
      actions: [
        { key: 'wide', icon: 'mountain', label: 'Ver perfil terreno', cls: 'text-amber-300', run: function () {
          if (typeof openProfile !== 'function') return;
          openProfile({ id: rt.id, mode: 'line', name: rt.name || 'Ruta/Sendero a mano alzada', color: rt.color, points: pts.map(function (p) { return { lat: p[0], lng: p[1] }; }) });
        } },
        { key: 'edit', icon: 'pencil', label: 'Editar', cls: 'text-amber-300', run: function () { editRoute(rt); } },
        { key: 'del', icon: 'trash-2', label: 'Borrar', cls: 'text-red-400', run: function () {
          confirmDelete(rt.name ? '«' + rt.name + '»' : 'esta ruta de ≈ ' + fmtKm(total)).then(function (ok) {
            if (!ok) return;
            saved = saved.filter(function (x) { return x.id !== rt.id; }); persist(); renderSaved(); window.MedidorConsulta.close();
          });
        } }
      ],
      kind: 'free',
      onClose: clearHl
    };
    window.MedidorConsulta.open(spec);
    loadMeanElev(spec, pts, total, nf);
  }
  /** Altitud media de la ruta: se toman hasta 60 puntos repartidos a lo largo (misma fuente que el resto de la app) */
  function loadMeanElev(spec, pts, total, nf) {
    function show(v, unit, sub) {
      window.MedidorConsulta.update(spec, { metrics: [[spec.metrics[0][0], { label: 'Altitud s.n.m. media', value: v, unit: unit, sub: sub, cls: 'text-amber-300' }]] });
    }
    if (typeof fetchElevations !== 'function') return show('—', '', 'sin datos');
    var n = Math.min(60, pts.length), sample = [], i;
    for (i = 0; i < n; i++) { var p = pts[Math.round(i * (pts.length - 1) / Math.max(1, n - 1))]; sample.push(L.latLng(p[0], p[1])); }
    fetchElevations(sample).then(function (z) {
      var ok = z.filter(function (x) { return typeof x === 'number'; });
      if (!ok.length) return show('—', '', 'sin conexión o sin datos');
      var mean = ok.reduce(function (s, x) { return s + x; }, 0) / ok.length;
      var lo = Math.min.apply(null, ok), hi = Math.max.apply(null, ok);
      show(nf.format(Math.round(elevConv(mean))), elevUnit(), nf.format(Math.round(elevConv(lo))) + '–' + nf.format(Math.round(elevConv(hi))) + ' ' + elevUnit());
    }).catch(function () { show('—', '', 'sin conexión o sin datos'); });
  }
  // Editar: siempre se puede cambiar nombre, nota y color (mismo cuadro que al guardar, con selector de color)
  var COLORS = ['#3ecf7e', '#1a8f3c', '#ffe600', '#ff6600', '#48cae4', '#3b82f6', '#8a2be2', '#ff00a0', '#e10600', '#ffffff', '#9ca3af', '#111827', '#8b5a2b'];
  function editRoute(rt) {
    var modal = $('saveModal'), ni = $('saveNameInput'), row = $('saveColorRow'), box = $('saveColorSwatches');
    if (!modal || !ni || !row || !box) return;
    try { window.MedidorConsulta.close(); } catch (e) {}   // v2-384: sin la tarjeta de la ruta detrás del panel
    var col = safeColor(rt.color);
    ni.value = rt.name || ''; var no = $('saveNoteInput'); if (no) no.value = rt.note || '';
    box.innerHTML = '';
    function paint() { Array.prototype.forEach.call(box.children, function (b) { b.classList.toggle('active', b.getAttribute('data-color').toLowerCase() === col.toLowerCase()); }); }
    var orig0 = { color: rt.color, style: rt.style }, savedOk = false;   // v2-426: color y tipo de línea se ven en el mapa antes de guardar; cerrar sin guardar los restaura
    var sty = normStyle(rt.style);
    function prevRt() { rt.color = col; rt.style = sty; renderSaved(); }
    COLORS.forEach(function (c) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'color-swatch'; b.style.background = c; b.setAttribute('data-color', c); b.setAttribute('aria-label', 'Color ' + c);
      b.onclick = function () { col = c; paint(); prevRt(); };
      box.appendChild(b);
    });
    paint(); row.style.display = '';
    // v2-378: panel de edición como los demás: paleta de pintor junto a los tipos de línea, nombre con botón de nota plegable
    row.style.display = 'none';
    var srow0 = $('saveStyleRow'), pal = null, noteTgl = null;
    if (srow0 && srow0.querySelector('.flex')) pal = window.MVpalBtn(box, srow0.querySelector('.flex'), false);
    var cbtn = $('confirmSaveBtn'), cHome = cbtn ? cbtn.parentNode : null, cNext = cbtn ? cbtn.nextSibling : null;
    if (cbtn && srow0 && srow0.querySelector('.flex')) { var fx = srow0.querySelector('.flex'); fx.insertBefore(cbtn, fx.firstChild); }
    var wrapN = ni.parentNode;
    noteTgl = document.createElement('button'); noteTgl.type = 'button'; noteTgl.id = 'saveNoteTgl'; noteTgl.setAttribute('aria-label', 'Nota'); noteTgl.setAttribute('aria-expanded', 'false');
    noteTgl.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.4 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7.4"/><path d="M2 6h4M2 10h4M2 14h4M2 18h4"/><path d="M21.4 5.6a2.1 2.1 0 0 0-3-3L10 11l-1 4 4-1z"/></svg>';
    wrapN.appendChild(noteTgl);
    function noteOpen(v) { modal.classList.toggle('er-note-open', v); noteTgl.setAttribute('aria-expanded', v ? 'true' : 'false'); }
    noteTgl.onclick = function () { noteOpen(!modal.classList.contains('er-note-open')); if (modal.classList.contains('er-note-open')) { try { no.focus(); } catch (e) {} } };
    noteOpen(!!(rt.note && String(rt.note).trim()));
    var obsPal = new MutationObserver(function () {
      if (!modal.classList.contains('hidden')) return;
      obsPal.disconnect(); if (!savedOk && (rt.color !== orig0.color || rt.style !== orig0.style)) { rt.color = orig0.color; rt.style = orig0.style; renderSaved(); }
      if (cbtn && cHome) { cHome.insertBefore(cbtn, (cNext && cNext.parentNode === cHome) ? cNext : null); cbtn.innerHTML = 'Guardar'; cbtn.removeAttribute('aria-label'); } if (pal) pal.remove(); if (noteTgl.parentNode) noteTgl.remove(); modal.classList.remove('er-note-open'); row.style.display = 'none';
    });
    obsPal.observe(modal, { attributes: true, attributeFilter: ['class'] });
    var srow = $('saveStyleRow');
    function paintSty() { if (srow) Array.prototype.forEach.call(srow.querySelectorAll('[data-save-style]'), function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-save-style') === sty ? 'true' : 'false'); }); }
    if (srow) {
      Array.prototype.forEach.call(srow.querySelectorAll('[data-save-style]'), function (b) { b.onclick = function () { sty = b.getAttribute('data-save-style'); paintSty(); prevRt(); }; });
      paintSty(); srow.style.display = '';
    }
    var h3 = modal.querySelector('h3'); if (h3) h3.innerHTML = '<span class="sh-ic">' + ((window.MVkind && window.MVkind.free) ? window.MVkind.free.h : '') + '</span>Editar ruta';
    var cb = $('confirmSaveBtn'); if (cb) { cb.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/></svg>'; cb.setAttribute('aria-label', 'Guardar cambios'); }
    window.MedidorSaveHook = function (name, note) {
      savedOk = true;
      rt.name = name || rt.name || ''; rt.note = note || ''; rt.color = col; rt.style = sty;
      persist(); renderSaved(); selectRoute(rt);
    };
    modal.classList.add('sheet');   // v2-366: panel inferior, igual que los demás modos
    var shObs = new MutationObserver(function () { if (modal.classList.contains('hidden')) { modal.classList.remove('sheet'); shObs.disconnect(); } });
    shObs.observe(modal, { attributes: true, attributeFilter: ['class'] });
    modal.classList.remove('hidden');
  }
  var tries = 0;
  (function waitMap() {
    if (getMap()) {
      renderSaved();
      if (ui && strokes.length) {
        drawDraft();
        if (typeof toast === 'function') toast({ type: 'info', title: 'Ruta sin guardar recuperada', message: '≈ ' + fmtKm(dist(allPts())) + '. Entrá a la herramienta de ruta para seguir o guardarla.', duration: 4500 });
      }
    } else if (tries++ < 60) setTimeout(waitMap, 250);
  })();

  // API de datos (copias de seguridad y "Borrar todo")
  var sig = function (x) { var p = x.pts; return p.length + ':' + p[0][0] + ',' + p[0][1] + ':' + p[p.length - 1][0] + ',' + p[p.length - 1][1]; };
  window.MedidorRutas = {
    refresh: function () { renderSaved(); },
    count: function () { return saved.length; },
    defaultName: function () { return nextName('Ruta', saved); },
    totalN: function () { return saved.length; },
    hiddenN: function () { return saved.filter(function (r) { return r.hidden; }).length; },
    busy: function () { return !!(active && (strokes.length || drawing)); },
    /** v2-508: quita varios de una vez; devuelve la función que los repone en su lugar */
    isHidden: function (id) { return saved.some(function (x) { return x.id === id && x.hidden; }); },
    setHidden: function (ids, v) { saved.forEach(function (x) { if (!ids || ids.indexOf(x.id) >= 0) x.hidden = v; }); persist(); renderSaved(); renderList(); },
    remove: function (ids) { var old = saved; saved = old.filter(function (x) { return ids.indexOf(x.id) < 0; }); persist(); renderSaved(); renderList(); return function () { saved = MVrestore(old, saved, ids); persist(); renderSaved(); renderList(); }; },
    list: function (ids) { return saved.filter(function (r) { return !ids || ids.indexOf(r.id) >= 0; }).map(function (r) { return { pts: r.pts, name: r.name || '', note: r.note || '', style: normStyle(r.style), color: r.color, date: r.date || new Date(r.ts || Date.now()).toLocaleDateString('es-AR'), dist: r.dist || 0, hidden: !!r.hidden, created: r.ts }; }); },
    add: function (items) {
      var n = 0, d = 0, have = {}; saved.forEach(function (r) { have[sig(r)] = 1; });
      items.forEach(function (it) {
        var pts = it.pts.map(function (p) { return [Math.round(p[0] * 1e6) / 1e6, Math.round(p[1] * 1e6) / 1e6]; });
        var x = { id: 'g' + Date.now().toString(36) + Math.random().toString(16).slice(2, 6), pts: pts, color: safeColor(it.color), dist: 0, hidden: !!it.hidden, ts: (it.created > 1e12 && it.created <= Date.now()) ? it.created : Date.now(), date: it.date || null, name: it.name || '', note: it.note || '', style: normStyle(it.style) };
        if (have[sig(x)]) { d++; return; }
        have[sig(x)] = 1;
        var m = getMap(), t = 0; for (var i = 1; i < pts.length; i++) t += (m ? m.distance(pts[i - 1], pts[i]) : 0);
        x.dist = it.dist || t; saved.push(x); n++;
      });
      if (n) { persist(); renderSaved(); }
      return { added: n, dupes: d };
    },
    clear: function () { saved = []; strokes = []; redo = []; persist(); renderSaved(); drawDraft(); }
  };
  if (!ui) return;


  // --- Gestos: un dedo dibuja, dos dedos mueven / zoom (Leaflet) ---
  function inMap(e) { var t = e.target; return t && t.closest && t.closest('#map') && !t.closest('.leaflet-control'); }
  function pt(e) { var m = getMap(); var p = m.mouseEventToContainerPoint(e); return { x: p.x, y: p.y }; }
  function lastEnd() { var p = allPts(); return p.length ? p[p.length - 1] : null; }
  function liveRender() {
    var m = getMap(); if (!m || !cur) return;
    var simp = rdp(cur.snap ? cur.px.slice(1) : cur.px, 1.5);
    var ll = simp.map(function (p) { var c = m.containerPointToLatLng(L.point(p.x, p.y)); return [c.lat, c.lng]; });
    if (cur.anchor) ll.unshift(cur.anchor);
    if (!liveLine) liveLine = L.polyline(ll, { color: curColor(), weight: 4, opacity: 0.95, dashArray: dashOf(lstyle), lineCap: 'round', interactive: false }).addTo(m);
    else liveLine.setLatLngs(ll).setStyle({ color: curColor(), dashArray: dashOf(lstyle) });
    var base = allPts(); updateNum(dist(base.concat(cur.anchor ? ll.slice(1) : ll)));
  }
  function finishStroke(commit) {
    var m = getMap(); var c = cur; cur = null;
    if (liveLine && m) { m.removeLayer(liveLine); liveLine = null; }
    if (!c || !m) { drawDraft(); return; }
    var len = 0; for (var i = 1; i < c.px.length; i++) len += Math.hypot(c.px[i].x - c.px[i - 1].x, c.px[i].y - c.px[i - 1].y);
    if (!commit || len < 8) { drawDraft(); return; }       // un toque suelto no hace nada
    var simp = rdp(c.snap ? c.px.slice(1) : c.px, 2.5);
    var ll = simp.map(function (p) { var q = m.containerPointToLatLng(L.point(p.x, p.y)); return [Math.round(q.lat * 1e6) / 1e6, Math.round(q.lng * 1e6) / 1e6]; });
    if (c.anchor) ll.unshift(c.anchor);                     // imán: el tramo nuevo nace exacto en el final del anterior
    if (ll.length >= 2) { strokes.push(ll); redo = []; }
    drawDraft();
  }
  // PC: con el mouse el botón izquierdo dibuja; para mover el mapa se usa el botón derecho/central o la barra espaciadora + arrastrar (la rueda sigue haciendo zoom)
  var panning = null, spaceDown = false;
  function setPanCursor() { var m = getMap(); if (m) m.getContainer().classList.toggle('free-pan', !!(active && drawing && spaceDown)); }
  document.addEventListener('keydown', function (e) {
    if (e.code !== 'Space' || !active || !drawing) return;
    var t = e.target && e.target.tagName; if (t === 'INPUT' || t === 'TEXTAREA' || t === 'BUTTON') return;
    spaceDown = true; setPanCursor(); e.preventDefault();
  });
  document.addEventListener('keyup', function (e) { if (e.code === 'Space') { spaceDown = false; setPanCursor(); } });
  document.addEventListener('contextmenu', function (e) { if (active && drawing && inMap(e)) e.preventDefault(); }, true);
  function onDown(e) {
    if (!active || !drawing || !inMap(e)) return;
    if (e.pointerType === 'mouse' && (e.button !== 0 || spaceDown)) {
      if (cur) finishStroke(true);
      panning = { id: e.pointerId, x: e.clientX, y: e.clientY };
      try { e.target.setPointerCapture && e.target.setPointerCapture(e.pointerId); } catch (x) {}
      e.preventDefault(); return;
    }
    pointers[e.pointerId] = 1; nPtr++;
    if (nPtr > 1) {                                          // segundo dedo: es mover/zoom, se corta el trazo
      multi = true;
      if (cur) { var big = cur.px.length > 6; finishStroke(big); }
      return;
    }
    multi = false;
    var m = getMap(); if (!m) return;
    var p0 = pt(e), an = lastEnd(), snap = false;
    if (an) { var ep = m.latLngToContainerPoint(L.latLng(an[0], an[1])); if (Math.hypot(p0.x - ep.x, p0.y - ep.y) <= SNAP_R) { snap = true; p0 = { x: ep.x, y: ep.y }; } }
    cur = { px: [p0], anchor: an, snap: snap, ign: snap };   // imán: dentro del radio, el trazo parte del final exacto y se ignora el temblor inicial
    try { e.target.setPointerCapture && e.target.setPointerCapture(e.pointerId); } catch (x) {}
  }
  function onMove(e) {
    if (panning && panning.id === e.pointerId) {
      var mp = getMap();
      if (mp) { mp.panBy([panning.x - e.clientX, panning.y - e.clientY], { animate: false }); panning.x = e.clientX; panning.y = e.clientY; }
      if (e.cancelable) e.preventDefault();
      return;
    }
    if (!active || !cur || multi || !pointers[e.pointerId]) return;
    var p = pt(e), l = cur.px[cur.px.length - 1];
    if (cur.ign) { if (Math.hypot(p.x - l.x, p.y - l.y) < SNAP_EXIT) return; cur.ign = false; }
    if (Math.hypot(p.x - l.x, p.y - l.y) < 2) return;
    cur.px.push(p);
    if (e.cancelable) e.preventDefault();
    liveRender();
  }
  function onUp(e) {
    if (panning && panning.id === e.pointerId) { panning = null; return; }
    if (!pointers[e.pointerId]) return;
    delete pointers[e.pointerId]; nPtr = Math.max(0, nPtr - 1);
    if (!active) return;
    if (cur && !multi) finishStroke(e.type === 'pointerup');
    if (nPtr === 0) multi = false;
  }
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('pointermove', onMove, { capture: true, passive: false });
  document.addEventListener('pointerup', onUp, true);
  document.addEventListener('pointercancel', onUp, true);
  // El toque que cierra un trazo no debe abrir POI ni mediciones debajo
  ['click', 'dblclick'].forEach(function (t) {
    document.addEventListener(t, function (e) { if (active && drawing && inMap(e)) { e.stopPropagation(); e.preventDefault(); } }, true);
  });

  // --- Modo ---
  function forceMode() { var mc = $('mainControls'); if (mc && active && mc.getAttribute('data-mode') !== 'free') mc.setAttribute('data-mode', 'free'); }
  function enter() {
    if (typeof ensureMedir === 'function') ensureMedir();
    if (typeof isLocked !== 'undefined' && isLocked) return;
    if (typeof poiMode !== 'undefined' && poiMode && typeof exitPoiMode === 'function') exitPoiMode(false);
    if (typeof gpsWatchId !== 'undefined' && gpsWatchId !== null && typeof stopGpsTracking === 'function') stopGpsTracking();
    else if (typeof trackMode !== 'undefined' && trackMode) { trackMode = false; if (typeof setGpsBtnState === 'function') setGpsBtnState(false); if (typeof refreshTrackBar === 'function') refreshTrackBar(); }
    if (typeof setDrawingActive === 'function') setDrawingActive(false);
    var m = getMap(); if (!m) return;
    active = true;
    var off = 'w-full flex items-center gap-2 py-2 px-2 rounded-lg text-xs font-bold text-slate-300 bg-slate-800/70 border border-slate-600/50 min-h-[36px]';
    ['modePolyBtn', 'modeLineBtn', 'modeTrackBtn', 'modePoiBtn'].forEach(function (id) { var b = $(id); if (b) b.className = off; });
    $('modeFreeBtn').setAttribute('aria-pressed', 'true');
    wasDragging = m.dragging.enabled(); wasDbl = m.doubleClickZoom.enabled();
    forceMode(); drawDraft();
    setDrawing(strokes.length > 0);      // con un borrador pendiente se retoma dibujando; si no, se espera al botón [+]
  }
  // El mapa solo dibuja durante una sesión iniciada con [+] (un dedo dibuja, dos mueven); fuera de ella se mueve normal
  function setDrawing(on) {
    var m = getMap(); if (!m) return;
    if (!on && cur) finishStroke(true);
    drawing = !!on;
    if (on) { m.dragging.disable(); m.doubleClickZoom.disable(); }
    else { if (wasDragging) m.dragging.enable(); if (wasDbl) m.doubleClickZoom.enable(); }
    m.getContainer().classList.toggle('free-draw', drawing);
    var nb = $('freeNewBtn'); if (nb) { nb.setAttribute('aria-pressed', drawing ? 'true' : 'false'); nb.title = drawing ? 'Pausar el dibujo (mover el mapa con un dedo)' : 'Empezar a dibujar'; }
  }
  function exit() {
    if (!active) return;
    setDrawing(false);
    active = false;
    $('modeFreeBtn').setAttribute('aria-pressed', 'false');
    $('freeNum').classList.remove('on');
    if (typeof setMode === 'function') { try { setMode(mode); } catch (e) {} }
    else if (typeof updateModeTheme === 'function') updateModeTheme();
  }
  $('modeFreeBtn').onclick = function () { if (!active) enter(); };
  // Otra herramienta o volver a Ver: se sale del modo (el borrador sin guardar se conserva en el mapa para retomarlo)
  ['modePolyBtn', 'modeLineBtn', 'modeTrackBtn', 'modePoiBtn', 'modeRingBtn', 'modePlanoBtn', 'viewVerBtn'].forEach(function (id) {
    var b = $(id); if (b) b.addEventListener('click', exit, true);
  });
  var mc = $('mainControls');
  if (mc) new MutationObserver(function () { forceMode(); }).observe(mc, { attributes: true, attributeFilter: ['data-mode'] });

  // --- Acciones ---
  $('freeNewBtn').onclick = function () {
    if (!active) return;
    setDrawing(!drawing);
    if (typeof pulseButton === 'function') pulseButton('freeNewBtn');
    if (typeof toast === 'function') toast(drawing ? { type: 'info', title: 'Dibujo activado', message: 'Un dedo dibuja; con dos dedos movés o hacés zoom. Tocá [+] de nuevo para pausar.', duration: 2600 } : { type: 'info', title: 'Dibujo en pausa', message: 'Ahora el mapa se mueve con un dedo.', duration: 1800 });
  };
  $('freeUndoBtn').onclick = function () { if (!strokes.length) return; redo.push(strokes.pop()); drawDraft(); };
  $('freeRedoBtn').onclick = function () { if (!redo.length) return; strokes.push(redo.pop()); drawDraft(); };
  $('freeClearBtn').onclick = function () {
    if (!strokes.length && !redo.length) return;
    var wipe = function () { strokes = []; redo = []; drawDraft(); setDrawing(false); };
    if (allPts().length > 20) {
      if (typeof window.confirmToast === 'function') window.confirmToast({ title: '¿Descartar la ruta?', message: 'Se pierde el trazo y no se guarda.', confirmLabel: 'Descartar', danger: true }).then(function (ok) { if (ok) wipe(); });
      else if (window.confirm('¿Descartar toda la ruta sin guardar?')) wipe();
      return;
    }
    wipe();
  };
  // Guardar: pide nombre y nota (mismo cuadro que las otras mediciones)
  $('freeSaveBtn').onclick = function () {
    var pts = allPts(); if (pts.length < 2) return;
    var en = $('editNameInput'), eo = $('editNoteInput');   // v2-328: nombre y nota en el panel, el disquete guarda directo
    if (en && eo) { commitRoute(en.value.trim(), eo.value.trim()); try { resetEditMeta(); } catch (e) {} return; }
    var modal = $('saveModal'), ni = $('saveNameInput');
    if (!modal || !ni) { commitRoute('', ''); return; }
    ni.value = nextName('Ruta', saved);
    var no = $('saveNoteInput'); if (no) no.value = '';
    var h3 = modal.querySelector('h3'); if (h3) h3.textContent = 'Guardar ruta';
    var cb = $('confirmSaveBtn'); if (cb) cb.textContent = 'Guardar';
    window.MedidorSaveHook = commitRoute;
    modal.classList.remove('hidden');
  };
  function commitRoute(name, note) {
    var pts = allPts(); if (pts.length < 2) return;
    var d = dist(pts);
    saved.push({ id: 'g' + Date.now().toString(36), pts: pts, color: curColor(), dist: d, hidden: false, ts: Date.now(), name: name || nextName('Ruta', saved), note: note || '', style: lstyle });
    persist(); strokes = []; redo = []; renderSaved(); drawDraft(); setDrawing(false);   // fin de la sesión
    if (typeof toast === 'function') toast({ type: 'success', title: 'Ruta guardada', message: '≈ ' + fmtKm(d) + '. La ves en Guardados > Rutas.', duration: 2500 });
    if (window.warnIfKindHidden) warnIfKindHidden('free', saved[saved.length - 1].name, 1);
  }
  // Tipo de línea
  function syncStyleBtns() {
    document.querySelectorAll('#freeStyleRow [data-free-style]').forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-free-style') === lstyle ? 'true' : 'false'); });
  }
  document.querySelectorAll('#freeStyleRow [data-free-style]').forEach(function (b) {
    b.onclick = function () {
      lstyle = normStyle(b.getAttribute('data-free-style'));
      try { localStorage.setItem('medidor_ruta_estilo', lstyle); } catch (e) {}
      syncStyleBtns(); drawDraft();
    };
  });
  syncStyleBtns();
  var pal = $('colorPalette');
  if (pal) pal.addEventListener('click', function () { if (active) setTimeout(drawDraft, 0); });

  // --- Lista de rutas guardadas ---
  function closeList() { $('freeList').classList.add('hidden'); }
  var listFilter = '';
  function renderList() {
    var box = $('freeItems'); box.innerHTML = '';
    var U = window.MVui || {};
    var q = listFilter.trim().toLowerCase();
    var rows = saved.filter(function (r) { return !q || String(r.name || ('Ruta ≈ ' + fmtKm(r.dist || 0))).toLowerCase().indexOf(q) >= 0; });
    var P = window.MVprox, ll = P && P.ll();
    rows = rows.map(function (r, i) { return { r: r, i: i, dist: ll ? { d: P.path(ll, r.pts.map(function (q) { return { lat: q[0], lng: q[1] }; })), inside: false } : null }; });
    if (ll) rows.sort(function (a, b) { return (a.dist.d - b.dist.d) || (a.i - b.i); });
    box.dataset.order = rows.map(function (x) { return x.r.id; }).join('|');
    if (!ll && rows.length && P) { var hn = document.createElement('div'); hn.className = 'nogps text-[10px] text-slate-500 px-1 pb-1'; hn.textContent = P.hint; box.appendChild(hn); }
    if (!rows.length) { var p = document.createElement('p'); p.className = 'text-xs text-slate-500 text-center py-4'; p.textContent = q ? 'Sin resultados.' : 'Todavía no hay rutas guardadas.'; box.appendChild(p); }
    rows.forEach(function (x) {
      var r = x.r;
      var card = document.createElement('div'); card.className = 'bg-slate-950 border border-slate-800 rounded-xl p-3'; card.dataset.id = r.id;
      var hid = !!r.hidden;
      card.innerHTML = '<div class="flex items-center gap-2"><span class="w-2.5 h-2.5 rounded-full flex-shrink-0" data-dot></span><div class="flex-1 min-w-0"><div class="font-bold text-xs truncate" data-nm></div><div class="text-[10px] text-slate-500" data-sm></div><div class="text-[10px] text-amber-300 font-semibold" data-dist></div></div></div><div class="flex items-center gap-1.5 mt-2" data-btns></div>';
      card.querySelector('[data-dot]').style.background = safeColor(r.color);
      card.querySelector('[data-nm]').textContent = r.name || ('Ruta ≈ ' + fmtKm(r.dist || 0));
      card.querySelector('[data-sm]').textContent = (r.name ? '≈ ' + fmtKm(r.dist || 0) + ' · ' : '') + new Date(r.ts).toLocaleDateString('es-AR');
      card.querySelector('[data-dist]').textContent = P ? P.label(x.dist) : '';
      var btns = card.querySelector('[data-btns]');
      function mk(cls, label, html, fn) { var b = document.createElement('button'); b.type = 'button'; b.className = cls; b.style.cssText = U.IB_STYLE || 'height:40px'; b.title = label; b.setAttribute('aria-label', label); if (label === 'Mostrar' || label === 'Ocultar') b.setAttribute('data-vis', '1'); b.innerHTML = html; b.onclick = fn; btns.appendChild(b); return b; }
      mk(hid ? U.VIS_OFF_CLS : U.VIS_ON_CLS, hid ? 'Mostrar' : 'Ocultar', hid ? U.ICO.eyeOff : U.ICO.eye, function () { r.hidden = !r.hidden; persist(); renderSaved(); renderList(); });
      mk(U.GO_BTN_CLS, 'Ir', U.ICO.go, function () {
        var m = getMap(); if (!m) return;
        if (r.hidden) { r.hidden = false; persist(); renderSaved(); }
        try { m.fitBounds(L.latLngBounds(r.pts), { padding: [30, 30] }); } catch (e) {}
        closeList();
      });
      mk((U.DEL_CLS || (U.IB + 'text-red-500')), 'Borrar', '<i data-lucide="trash-2" class="w-5 h-5"></i>', function () {
        var msg = r.name && r.name.trim() ? '«' + r.name.trim() + '»' : 'esta ruta de ≈ ' + fmtKm(r.dist || 0);
        var run = function () { saved = saved.filter(function (x) { return x.id !== r.id; }); persist(); renderSaved(); renderList(); };
        if (typeof window.confirmDelete === 'function') window.confirmDelete(msg).then(function (ok) { if (ok) run(); });
        else if (window.confirm('Borrar ' + msg + '?')) run();
      });
      box.appendChild(card);
    });
    if (window.lucide) lucide.createIcons();
  }
  /** Al llegar una posición nueva: reordena la lista abierta (sin saltos de scroll) o solo actualiza las distancias */
  window.MedidorRutas.refreshProx = function () {
    var box = $('freeItems'), P = window.MVprox; if (!box || !P) return;
    var ll = P.ll(), q = listFilter.trim().toLowerCase();
    var rows = saved.filter(function (r) { return !q || String(r.name || ('Ruta ≈ ' + fmtKm(r.dist || 0))).toLowerCase().indexOf(q) >= 0; })
      .map(function (r, i) { return { r: r, i: i, d: ll ? P.path(ll, r.pts.map(function (z) { return { lat: z[0], lng: z[1] }; })) : null }; });
    if (ll) rows.sort(function (a, b) { return (a.d - b.d) || (a.i - b.i); });
    var ids = rows.map(function (x) { return x.r.id; }).join('|');
    if (box.dataset.order !== ids || !!box.querySelector('.nogps') === !!ll) {
      var sc = box.scrollTop, sp = box.parentElement ? box.parentElement.scrollTop : 0;
      renderList(); box.scrollTop = sc; if (box.parentElement) box.parentElement.scrollTop = sp; return;
    }
    rows.forEach(function (x) { var c = box.querySelector('[data-id="' + x.r.id + '"] [data-dist]'); if (c) c.textContent = P.label({ d: x.d, inside: false }); });
  };
  var sIn = $('freeSearch'); if (sIn) sIn.oninput = function () { listFilter = sIn.value; renderList(); };
  var fm = $('fmFree');
  if (fm) fm.onclick = function () {
    $('folderMenu').classList.add('hidden'); $('tpFolder').setAttribute('aria-expanded', 'false');
    body.classList.remove('pop-open');
    var rl = $('ringList'); if (rl) rl.classList.add('hidden');
    renderList(); $('freeList').classList.remove('hidden');
  };
  $('freeListClose').onclick = function () { closeList(); if (window.reopenFolder) window.reopenFolder(); };
  document.addEventListener('pointerdown', function (e) {
    var l = $('freeList');
    if (l && !l.classList.contains('hidden') && !e.target.closest('#freeList, #fmFree, .toast')) closeList();
  }, true);
  ['tpSearch', 'tpFolder', 'modePoiBtn', 'modePolyBtn', 'modeLineBtn', 'modeTrackBtn', 'modeFreeBtn', 'modeRingBtn', 'modePlanoBtn'].forEach(function (id) { var b = $(id); if (b) b.addEventListener('click', closeList, true); });
  var n0 = $('fmFreeN'); if (n0) n0.textContent = String(saved.length);
  syncUI();
})();
