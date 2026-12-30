window.MV = window.MV || {}; window.MV.tiras = '2026.12.25-v2-498';   // versión: debe coincidir con app.js (se controla al iniciar)
// Interfaz mínima: dos tiras de íconos que manejan los botones y paneles que ya existen.
(function () {
  'use strict';
  var body = document.body;
  var $ = function (id) { return document.getElementById(id); };
  function click(id) { var el = $(id); if (el) el.click(); }
  // Los avisos van abajo del todo y por encima de las tiras y paneles: se sacan del contenedor del panel de medición
  (function () { var tc = $('toastContainer'); if (tc && body.classList.contains('ui-min')) body.appendChild(tc); })();

  // --- Tira de arriba: ajustes, capas, ubicación ---
  $('tpSettings').onclick = function () { closeAll(); click('settingsBtn'); };
  $('tpLayers').onclick = function () { click('layerBtn'); };
  $('tpLocate').onclick = function () { click('locateBtn'); };

  // --- Buscar: abre/cierra el buscador (lugar + coordenadas) arriba de la tira ---
  function updatePop() {
    body.classList.toggle('pop-open', body.classList.contains('search-open') || !$('folderMenu').classList.contains('hidden'));
  }
  function closeSearch() {
    body.classList.remove('search-open');
    $('tpSearch').setAttribute('aria-pressed', 'false');
    if (typeof setSearchMode === 'function') setSearchMode('place');
    var si = $('searchInput'); if (si) si.blur();
    if (si && si.value && typeof clearSearchField === 'function') clearSearchField();   // v2-416: el texto no queda en el campo al cerrar
    var sr = $('searchResults'); if (sr) sr.classList.add('hidden');
    updatePop();
  }
  function closeFolder() { $('folderMenu').classList.add('hidden'); $('tpFolder').setAttribute('aria-expanded', 'false'); updatePop(); }
  function closeAll() { closeSearch(); closeFolder(); }
  // Al cerrar una lista con «Cerrar» se vuelve al menú de listas
  window.reopenFolder = function () { closeSearch(); var m = $('folderMenu'); m.classList.remove('hidden'); $('tpFolder').setAttribute('aria-expanded', 'true'); updatePop(); };
  // Si se abre buscar/carpeta estando en medición, se pasa a Ver (así la regla se desmarca)
  function leaveMeasure() { if ($('viewMedirBtn').getAttribute('aria-pressed') === 'true') click('viewVerBtn'); }
  $('tpSearch').onclick = function () {
    if (pendBusy()) { warnPend(); return; }
    var open = !body.classList.contains('search-open');
    closeFolder();
    if (!open) { closeSearch(); return; }
    leaveMeasure();
    body.classList.add('search-open');
    $('tpSearch').setAttribute('aria-pressed', 'true');
    updatePop();
    var si = $('searchInput');   // al abrir con el campo vacío ya se ven los rubros y las búsquedas recientes
    if (typeof renderSrTop === 'function') renderSrTop();
    if (typeof sizeSearchPanel === 'function') sizeSearchPanel();
    if (si && !si.value.trim() && typeof showSearchHist === 'function') showSearchHist();
  };

  // --- Modos de medición: columna única. Tocar un modo entra en medición con ese modo; tocar el modo activo vuelve a Vista (cierra el panel) ---
  // Trabajo sin terminar (medición con puntos, grabación, ruta, anillo, POI sin guardar, plano en edición): no se puede salir a Vista, ni abrir Buscar o las listas, hasta guardar o descartar
  function pendBusy() {
    var lb = typeof lineBusy === 'function' && lineBusy();
    var ts = typeof trackSession === 'function' && trackSession();
    var fr = !!(window.MedidorRutas && window.MedidorRutas.busy && window.MedidorRutas.busy());
    var rg = !!(window.MedidorAnillos && window.MedidorAnillos.busy && window.MedidorAnillos.busy());
    var pb = (typeof poiMode !== 'undefined' && poiMode && typeof poiSession !== 'undefined' && poiSession.length > 0);
    var pl = !!(window.MedidorPlanos && window.MedidorPlanos.busy && window.MedidorPlanos.busy());
    return !!(lb || ts || fr || rg || pb || pl);
  }
  function warnPend() { if (typeof toast === 'function') toast({ type: 'info', title: 'Hay algo sin terminar', message: 'Guardalo o descartalo (borrar) antes de salir de la medición, abrir Buscar o las listas.', duration: 3500 }); }
  var MODE_OF = { modePoiBtn: 'poi', modePolyBtn: 'polygon', modeLineBtn: 'line', modeTrackBtn: 'track', modeFreeBtn: 'free', modeRingBtn: 'ring', modePlanoBtn: 'plano' };
  function curMode() {
    return (typeof poiMode !== 'undefined' && poiMode) ? 'poi' : (typeof trackMode !== 'undefined' && trackMode) ? 'track' : ($('mainControls') ? $('mainControls').getAttribute('data-mode') : '');
  }
  $('stripBottom').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('[data-mb]') : null; if (!b) return;
    var k = MODE_OF[b.id]; if (!k) return;
    var medir = $('viewMedirBtn').getAttribute('aria-pressed') === 'true';
    closeAll();
    if (!medir) { click('viewMedirBtn'); return; }                       // entra en medición y el botón elige su modo
    var rec = typeof trackSession === 'function' && trackSession();
    if (k === curMode() && pendBusy()) { e.stopPropagation(); e.preventDefault(); warnPend(); return; }   // con trabajo sin terminar no se vuelve a la columna de modos
    if (k === curMode() && !rec) { e.stopPropagation(); e.preventDefault(); click('viewVerBtn'); }   // modo activo: vuelve a Vista
  }, true);

  // --- Herramienta seleccionada al abrir Medir: POI la primera vez, después la última que se usó ---
  var TOOL_KEY = 'medidor_herramienta';
  var TOOLS = { poi: 'modePoiBtn', polygon: 'modePolyBtn', line: 'modeLineBtn', track: 'modeTrackBtn', free: 'modeFreeBtn', ring: 'modeRingBtn', plano: 'modePlanoBtn' };
  Object.keys(TOOLS).forEach(function (k) {
    if (k === 'plano') return;   // el plano no se recuerda como última herramienta: Medir no abre pidiendo una imagen
    var b = $(TOOLS[k]);
    if (b) b.addEventListener('click', function () { try { localStorage.setItem(TOOL_KEY, k); } catch (e) {} });
  });
  // --- Bloqueo: con una medición en curso, lo que la interrumpiría queda desactivado (el POI sigue libre durante un recorrido) ---
  function lockEl(id, on) { var e = $(id); if (!e) return; if (on) { e.setAttribute('data-locked', '1'); e.setAttribute('aria-disabled', 'true'); } else { e.removeAttribute('data-locked'); e.removeAttribute('aria-disabled'); } }
  // Los botones de las otras herramientas se desactivan desde que se pulsa [+] (o se coloca algo) y hasta guardar o cancelar.
  // Excepción: durante la grabación de un recorrido, Ubicar POI sigue libre.
  var wasNav = false;
  var hadPts = false;   // si la medición tenía puntos y se vació (Limpiar), la sesión de [+] termina
  function syncLocks() {
    var medir = $('viewMedirBtn').getAttribute('aria-pressed') === 'true';
    var cur = (typeof poiMode !== 'undefined' && poiMode) ? 'poi' : (typeof trackMode !== 'undefined' && trackMode) ? 'track' : ($('mainControls') ? $('mainControls').getAttribute('data-mode') : '');
    var lb = typeof lineBusy === 'function' && lineBusy();
    var np = (typeof points !== 'undefined') ? points.length : 0;
    if (hadPts && np === 0 && typeof editingId !== 'undefined' && !editingId && typeof drawingActive !== 'undefined' && drawingActive && typeof setDrawingActive === 'function') setDrawingActive(false);
    hadPts = np > 0;
    var dl = medir && (cur === 'line' || cur === 'polygon') && typeof drawingActive !== 'undefined' && drawingActive;   // [+] pulsado
    var ts = typeof trackSession === 'function' && trackSession();
    var fr = !!(window.MedidorRutas && window.MedidorRutas.busy && window.MedidorRutas.busy());
    var rg = !!(window.MedidorAnillos && window.MedidorAnillos.busy && window.MedidorAnillos.busy());
    var pb = (typeof poiMode !== 'undefined' && poiMode && typeof poiSession !== 'undefined' && poiSession.length > 0);   // POI ubicados sin pulsar Guardar
    var pl = !!(window.MedidorPlanos && window.MedidorPlanos.busy && window.MedidorPlanos.busy());
    var busy = lb || dl || ts || fr || rg || pb || pl;
    // Huella del panel de grabación: solo existe mientras hay un recorrido en curso (desde que se inicia hasta guardar o descartar); al terminar, el bloqueo se libera
    var mcEl = $('mainControls'); if (mcEl) mcEl.setAttribute('data-trk', ts ? '1' : '0');
    if (!ts && typeof setRecLock === 'function') setRecLock(false, true);
    var recLocked = !!(mcEl && mcEl.classList.contains('rec-locked'));
    function press(id, on) { var e = $(id); if (e) e.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    var actId = medir ? TOOLS[cur] : null;   // midiendo: la columna se oculta y queda solo el botón del modo activo
    Object.keys(TOOLS).forEach(function (k) { var e = $(TOOLS[k]); if (e) { if (TOOLS[k] === actId) e.setAttribute('data-active', '1'); else e.removeAttribute('data-active'); } });
    body.classList.toggle('med-focus', !!(actId && $(actId)));
    (function () { var pk = $('editPoiPark'), lo = $('editPoiLot'), ht = $('editPoiHito'), mcx = $('mainControls'); var inPoi = !!(mcx && mcx.getAttribute('data-mode') === 'poi'); var pkOn = !!(((pk && pk.checked) || (lo && lo.checked)) && inPoi), fixOn = pkOn || !!(ht && ht.checked && inPoi); body.classList.toggle('poi-park-sel', fixOn); body.classList.toggle('poi-fixed-style', fixOn); lockEl('colorBtn', fixOn); })();   // v2-381: el estacionamiento no usa color
    press('newBtn', medir && (cur === 'track' ? ts : dl));
    press('ringNewBtn', rg);
    var nv = (typeof navPoi !== 'undefined' && !!navPoi);   // navegando hacia un POI: Buscar, Medir y Listas quedan inactivos
    if (nv && !wasNav) { closeAll(); if (!busy) leaveMeasure(); }   // al empezar a navegar se cierran los paneles abiertos
    wasNav = nv;
    // Buscar abierto: las mediciones y las listas quedan inactivas hasta cerrarlo. Una lista abierta: Buscar y las mediciones quedan inactivos hasta cerrarla
    var searching = body.classList.contains('search-open');
    var menuOpen = !$('folderMenu').classList.contains('hidden');   // menú de listas abierto: igual que Buscar, deja las mediciones inactivas
    var listing = ['savedDrawer', 'poiDrawer', 'ringList', 'planoList', 'freeList'].some(function (id) { var e = $(id); return e && !e.classList.contains('hidden'); });
    lockEl('tpSearch', lb || dl || nv || busy || listing || medir); lockEl('tpSun', nv || busy || medir);   // Buscar y Sol y Luna: inactivos al navegar y al medir
    lockEl('tpFolder', lb || dl || nv || busy);   // Buscar y Listas se alternan libremente; al navegar, Carpeta también queda inactiva
    lockEl('modeScaleBtn', (searching || listing || menuOpen) && !($('modeScaleBtn') && $('modeScaleBtn').classList.contains('st-on')));   // Escala: inactiva con Buscar o una lista abierta
    lockEl('modeSlopeBtn', searching || listing || menuOpen);   // Pendientes: igual que la Escala
    Object.keys(TOOLS).forEach(function (k) {
      var lock = nv || (busy && k !== cur) || searching || listing || menuOpen;   // navegando hacia un POI: los modos quedan inactivos
      if (ts && k === cur && !nv && !searching && !listing && !menuOpen) lock = false;            // el botón del recorrido en curso nunca se bloquea a sí mismo
      if (k === 'poi' && ts && !nv && !searching && !listing && !menuOpen) lock = false;          // ubicar un POI sobre la marcha, sin cortar la grabación
      if (k === 'track' && ts && cur === 'poi' && !nv && !searching && !listing && !menuOpen) lock = false;   // y volver al recorrido
      if (ts && recLocked && k === cur) lock = true;   // con la huella bloqueada, el botón del modo en curso (Grabar recorrido) tampoco responde
      lockEl(TOOLS[k], lock);
    });
  }
  var gLocks = calmGate(900); setInterval(function () { if (!document.hidden && gLocks()) syncLocks(); }, 150); syncLocks();
  // v2-372: al entrar o salir de un modo, el estado de la columna se aplica en el mismo cuadro (antes esperaba hasta 150 ms y se veía un "doble pantallazo")
  (function () {
    if (!window.MutationObserver) return;
    var mo = new MutationObserver(function () { try { syncLocks(); } catch (e) {} });
    [['mainControls', ['data-mode']], ['viewMedirBtn', ['aria-pressed']], ['viewVerBtn', ['aria-pressed']]].forEach(function (x) {
      var e = $(x[0]); if (e) mo.observe(e, { attributes: true, attributeFilter: x[1] });
    });
  })();

  // --- Guardados: menú con POI y Mediciones (abren las listas de siempre) ---
  // Panel de Anillos: botón cerrar (vuelve a Vista; con un anillo sin guardar avisa como el resto)
  if ($('ringPanelClose')) $('ringPanelClose').onclick = function () { if (pendBusy()) { warnPend(); return; } click('viewVerBtn'); };

  $('tpFolder').onclick = function () {
    if (pendBusy()) { warnPend(); return; }
    var m = $('folderMenu'), open = m.classList.contains('hidden');
    closeSearch();
    if (open) leaveMeasure();
    m.classList.toggle('hidden', !open);
    $('tpFolder').setAttribute('aria-expanded', open ? 'true' : 'false');
    updatePop();
  };
  if ($('fmClose')) $('fmClose').onclick = function () { closeFolder(); };
  $('fmPoi').onclick = function () { closeFolder(); click('poiBtn'); };
  if ($('fmHito')) $('fmHito').onclick = function () { closeFolder(); if (typeof openPoiDrawer === 'function') openPoiDrawer('hito'); };
  ['polygon', 'line', 'track'].forEach(function (k) {
    $('fm' + k.charAt(0).toUpperCase() + k.slice(1)).onclick = function () { closeFolder(); if (typeof openSaved === 'function') openSaved(k); };
  });
  function mirror(from, to) {
    var a = $(from), b = $(to); if (!a || !b) return;
    var sync = function () { b.textContent = a.textContent; };
    new MutationObserver(sync).observe(a, { childList: true, characterData: true, subtree: true }); sync();
  }
  mirror('poiBadge', 'fmPoiN');
  // v2-386: el panel de listas y el buscador ya no se cierran con un toque en la pantalla (evita abrir tarjetas de consulta por error): solo con su botón cerrar o con el botón de la píldora
  // v2-416: la X de la tarjeta única cierra todo el buscador
  if ($('srX')) $('srX').onclick = function (e) { e.stopPropagation(); if (body.classList.contains('search-open')) $('tpSearch').click(); };

  // v2-393: tercer panel del buscador: lleva a las listas de mediciones
  if ($('measSearchPanel')) $('measSearchPanel').onclick = function () { window.reopenFolder(); };

  // --- Selector de colores: solo colores completos (sin el último cortado) y flechas si hay más para deslizar ---
  (function () {
    var pal = $('colorPalette'), row = $('colorRow'), less = $('colorLess'), more = $('colorMore');
    if (!pal || !row || !less || !more) return;
    var PITCH = 32;                                          // 24 px de color + 8 px de separación
    function arrows() {
      var max = pal.scrollWidth - pal.clientWidth;
      less.classList.toggle('off', max <= 2 || pal.scrollLeft <= 2);
      more.classList.toggle('off', max <= 2 || pal.scrollLeft >= max - 2);
    }
    function fit() {
      var w = row.clientWidth; if (!w) return;
      var total = pal.querySelectorAll('.color-swatch').length;
      var n = Math.max(3, Math.min(total, Math.floor((w - 36) / PITCH)));
      pal.style.width = (n * PITCH) + 'px';
      var a = pal.querySelector('.color-swatch.active');
      if (a && (a.offsetLeft < pal.scrollLeft || a.offsetLeft + a.offsetWidth > pal.scrollLeft + pal.clientWidth)) pal.scrollLeft = Math.max(0, a.offsetLeft - 4);
      arrows();
    }
    function page(dir) { pal.scrollBy({ left: dir * Math.max(1, Math.round(pal.clientWidth / PITCH) - 1) * PITCH, behavior: 'smooth' }); }
    less.onclick = function () { page(-1); };
    more.onclick = function () { page(1); };
    pal.addEventListener('scroll', arrows, { passive: true });
    if (window.ResizeObserver) new ResizeObserver(fit).observe(row);
    window.addEventListener('resize', fit);
    fit();
  })();


  // --- v2-330: selector de colores como paleta de pintor: un botón con el color actual que abre un panal de abejas ---
  (function () {
    var pal = $('colorPalette'), row = $('colorRow'); if (!pal || !row) return;
    var btn = document.createElement('button'); btn.type = 'button'; btn.id = 'colorBtn'; btn.setAttribute('aria-label', 'Elegir color'); btn.setAttribute('aria-haspopup', 'true'); btn.setAttribute('aria-expanded', 'false');
    btn.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.65-.75 1.65-1.69 0-.44-.18-.83-.44-1.12-.29-.29-.44-.65-.44-1.13a1.64 1.64 0 0 1 1.67-1.67h2c3.05 0 5.55-2.5 5.55-5.55C21.97 6.01 17.46 2 12 2z"/><circle cx="13.5" cy="6.5" r="1.5" fill="currentColor" stroke="none"/><circle cx="17.5" cy="10.5" r="1.5" fill="currentColor" stroke="none"/><circle cx="8.5" cy="7.5" r="1.5" fill="currentColor" stroke="none"/><circle cx="6.5" cy="12.5" r="1.5" fill="currentColor" stroke="none"/></svg><i class="cb-dot" aria-hidden="true"></i>';
    row.insertBefore(btn, row.firstChild);
    var pop = null;
    function active() { return pal.querySelector('.color-swatch.active'); }
    function paintDot() { var a = active(); btn.querySelector('.cb-dot').style.background = a ? a.getAttribute('data-color') : 'transparent'; var d = pal.querySelector('.color-swatch'); btn.disabled = !!(d && d.disabled); }
    function close() { if (pop) { pop.remove(); pop = null; } btn.setAttribute('aria-expanded', 'false'); document.removeEventListener('pointerdown', outside, true); }
    function outside(e) { if (pop && !pop.contains(e.target) && !btn.contains(e.target)) close(); }
    function open() {
      close(); if (btn.disabled) return;
      pop = document.createElement('div'); pop.id = 'colorHoney'; pop.setAttribute('role', 'group'); pop.setAttribute('aria-label', 'Colores');
      var sw = Array.prototype.slice.call(pal.querySelectorAll('.color-swatch')), rows = [4, 5, 4], k = 0;
      rows.forEach(function (n, ri) {
        var r = document.createElement('div'); r.className = 'hx-row' + (n === 4 ? ' off' : '');
        for (var i = 0; i < n && k < sw.length; i++, k++) {
          (function (o) {
            var h = document.createElement('button'); h.type = 'button'; h.className = 'hx' + (o.classList.contains('active') ? ' active' : '');
            h.setAttribute('aria-label', o.getAttribute('aria-label') || 'Color'); h.setAttribute('aria-pressed', o.classList.contains('active') ? 'true' : 'false');
            var c = document.createElement('i'); c.style.background = o.getAttribute('data-color'); h.appendChild(c);
            h.onclick = function () { o.click(); close(); paintDot(); };
            r.appendChild(h);
          })(sw[k]);
        }
        pop.appendChild(r);
      });
      window.MVplaceHoney(pop, btn);
      btn.setAttribute('aria-expanded', 'true');
      document.addEventListener('pointerdown', outside, true);
    }
    btn.onclick = function () { if (pop) close(); else open(); };
    if (window.MutationObserver) new MutationObserver(paintDot).observe(pal, { attributes: true, subtree: true, attributeFilter: ['class', 'disabled'] });
    paintDot();
  })();

  // --- Botón de modo solitario (columna oculta): se alinea en altura con el botón [+] del panel ---
  (function () {
    var strip = $('stripBottom'); if (!strip) return;
    var PLUS = ['newBtn', 'poiPlaceHeaderBtn', 'ringNewBtn', 'freeNewBtn', 'planoPick'], busy = false, pend = 0;
    function lift() {
      pend = 0; if (busy) return; busy = true;
      try {
        strip.style.removeProperty('--lift');
        if (!document.body.classList.contains('med-focus')) return;
        var lone = strip.querySelector('[data-active]'); if (!lone) return;
        var lr = lone.getBoundingClientRect(); if (!lr.width) return;
        var pr = null;
        for (var i = 0; i < PLUS.length; i++) { var e = $(PLUS[i]); if (e && e.offsetParent !== null) { var r = e.getBoundingClientRect(); if (r.width > 0 && r.height > 0) { pr = r; break; } } }
        if (!pr) return;
        var d = Math.round((lr.top + lr.height / 2) - (pr.top + pr.height / 2));
        if (d > 0 && d < 400) strip.style.setProperty('--lift', d + 'px');
      } finally { busy = false; }
    }
    function sched() { if (!pend) pend = requestAnimationFrame(lift); }
    new MutationObserver(sched).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('resize', sched);
    if (window.ResizeObserver) { var ro = new ResizeObserver(sched); PLUS.concat(['planoPanel', 'bottomToolbar']).forEach(function (id) { var e = $(id); if (e) ro.observe(e); }); }   // el panel cambia de alto al pasar de paso o al achicarlo: el botón de modo lo sigue
    sched();
  })();

  // --- Brújula permanente: si algo la oculta con la interfaz mínima activa (por ejemplo un app.js viejo en el caché), vuelve a mostrarse ---
  var cmp = $('fixedCompass');
  if (cmp) {
    var keepCompass = function () {
      if (!cmp.classList.contains('hidden')) return;
      cmp.classList.remove('hidden');
      if (typeof applyCompassScale === 'function') applyCompassScale();
      if (typeof positionFixedCompass === 'function') positionFixedCompass();
      if (typeof compassActive === 'function' && !document.hidden) compassActive(true);
    };
    new MutationObserver(keepCompass).observe(cmp, { attributes: true, attributeFilter: ['class'] });
    keepCompass();
  }
})();

// --- v2-362: menú «píldora». Carpeta siempre a la vista y un botón desplegable con las 7 herramientas de medición ---
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var strip = $('stripBottom'), top = $('stripTop'), btn = $('tpMeasure');
  if (!strip || !btn) return;
  var open = false;
  try { open = localStorage.getItem('medidor_meas_open') === '1'; } catch (e) {}
  function place() {   // la píldora va justo debajo del menú de arriba, sea cual sea su alto
    try { if (!top) return; var r = top.getBoundingClientRect(); if (r.height) document.documentElement.style.setProperty('--s2top', Math.round(r.bottom + 8) + 'px'); } catch (e) {}
    try { var sp = strip.querySelector('.ssep-meas'); if (sp && sp.offsetParent !== null) strip.style.setProperty('--mmtop', (sp.offsetTop + 1) + 'px'); } catch (e) {}   // v2-387: con un modo activo el separador está oculto (offsetTop 0): no se actualiza
    try { var f = strip || $('tpFolder'); if (f) { var fr = f.getBoundingClientRect(); if (fr.height) document.documentElement.style.setProperty('--fmtop', Math.round(fr.top) + 'px'); } } catch (e) {}
  }
  function apply() {
    strip.classList.toggle('mcol-closed', !open);
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.setAttribute('aria-label', open ? 'Herramientas de medición: plegar' : 'Herramientas de medición: desplegar');
    place();
  }
  function navigating() { return (typeof navPoi !== 'undefined' && !!navPoi); }
  btn.addEventListener('click', function (e) {
    e.stopPropagation();
    if (navigating()) return;   // navegando: las herramientas de medición están inactivas, no hay nada que desplegar
    open = !open;
    if (open) { var fb = $('tpFolder'); if (fb && fb.getAttribute('aria-expanded') === 'true') fb.click(); }   // medir y listas no conviven
    try { localStorage.setItem('medidor_meas_open', open ? '1' : '0'); } catch (er) {}
    apply();
  });
  // Navegando hacia un POI: el botón queda inactivo y la píldora se pliega
  var wasN = null;
  function syncNav() {
    var n = navigating();
    if (n === wasN) return; wasN = n;
    if (n) { btn.setAttribute('data-locked', '1'); btn.setAttribute('aria-disabled', 'true'); } else { btn.removeAttribute('data-locked'); btn.removeAttribute('aria-disabled'); }
    strip.classList.toggle('mcol-nav', n);
    place();
  }
  var gNav = calmGate(900); setInterval(function () { if (!document.hidden && gNav()) syncNav(); }, 200);
  // Al abrir Carpeta (listas) la píldora se pliega y el botón de medición queda desactivado
  var fbtn = $('tpFolder');
  if (fbtn && window.MutationObserver) new MutationObserver(function () {
    if (fbtn.getAttribute('aria-expanded') === 'true' && open) { open = false; apply(); }
    place();
  }).observe(fbtn, { attributes: true, attributeFilter: ['aria-expanded'] });
  if (window.MutationObserver) new MutationObserver(function () { place(); setTimeout(place, 60); }).observe(document.body, { attributes: true, attributeFilter: ['class'] });   // v2-387: al salir de un modo (med-focus) se recalcula dónde empieza la parte clara
  window.addEventListener('resize', place);
  window.addEventListener('orientationchange', function () { setTimeout(place, 300); });
  if (window.ResizeObserver && top) new ResizeObserver(place).observe(top);
  apply(); setTimeout(place, 600);
})();

/* v2-366: Escala giratoria (modo 8). Una regla de largo fijo en pantalla en el centro del mapa;
   se la gira con la manija y se muestra cuántos metros reales mide según el zoom. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var btn = $('modeScaleBtn'), tool = $('scaleTool'), rot = $('stRot'), handle = $('stHandle');
  if (!btn || !tool || !rot || !handle) return;
  var on = false, ang = -20;   // grados, 0 = hacia la derecha, horario
  function len() { return Math.round(Math.max(150, Math.min(240, window.innerWidth * 0.58))); }
  function center() {
    var m = document.getElementById('map'), r = m ? m.getBoundingClientRect() : { left: 0, top: 0, width: innerWidth, height: innerHeight };
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, r: r };
  }
  function brg() { return ((ang + 90) % 360 + 360) % 360; }
  function update() {
    if (!on || typeof map === 'undefined' || !map) return;
    var L2 = len(), c = center(), rad = ang * Math.PI / 180;
    tool.style.left = c.x + 'px'; tool.style.top = c.y + 'px';
    rot.style.width = L2 + 'px'; rot.style.transform = 'translate(-50%,-50%) rotate(' + ang + 'deg)';
    var mc = map.getSize ? map.getSize() : null; if (!mc) return;
    var cx = mc.x / 2, cy = mc.y / 2, dx = Math.cos(rad) * L2 / 2, dy = Math.sin(rad) * L2 / 2;
    var a = map.containerPointToLatLng(L.point(cx - dx, cy - dy)), b = map.containerPointToLatLng(L.point(cx + dx, cy + dy));
    var d = map.distance(a, b);
    var fl = function (x) { return typeof fmtLenShort === 'function' ? fmtLenShort(x) : Math.round(x) + ' m'; };
    $('stDist').textContent = '≈ ' + fl(d);
    var bv = brg(), nm = 'V';
    try { if (typeof compassNorth !== 'undefined' && compassNorth === 'M' && typeof magneticDeclination === 'function') { var mc2 = map.getCenter(); bv = ((bv - magneticDeclination(mc2.lat, mc2.lng)) % 360 + 360) % 360; nm = 'M'; } } catch (er) {}
    $('stBrg').textContent = 'Rumbo ' + Math.round(bv) + '° ' + nm;
    $('stBrg2').textContent = '↓ ' + Math.round((bv + 180) % 360) + '° ' + nm;   // v2-397: recíproco, mismo norte (V/M)
    $('stQ').textContent = 'cada ¼ ≈ ' + fl(d / 4);
    // el rótulo va al costado de la regla (perpendicular), siempre legible y sin taparla
    var lb = $('stLabel'), w = lb.offsetWidth, h = lb.offsetHeight;
    var nx = Math.sin(rad), ny = -Math.cos(rad); if (ny > 0 || (Math.abs(ny) < 1e-6 && nx < 0)) { nx = -nx; ny = -ny; }
    var off = 22 + Math.abs(nx) * w / 2 + Math.abs(ny) * h / 2;
    var lx = nx * off, ly = ny * off - h / 2;
    var sb = $('stripBottom'), sr = sb ? sb.getBoundingClientRect() : null, minX = (sr && sr.right > 0 ? sr.right : 64) + 8;
    var maxX = innerWidth - 8;
    if (c.x + lx - w / 2 < minX) lx = minX - c.x + w / 2;
    if (c.x + lx + w / 2 > maxX) lx = maxX - c.x - w / 2;
    lb.style.left = lx + 'px'; lb.style.top = ly + 'px';
  }
  var lastN = null, snapSave = null;
  setInterval(function () { if (on && typeof compassNorth !== 'undefined' && compassNorth !== lastN) { lastN = compassNorth; update(); } }, 250);
  function setOn(v) {
    on = v; tool.hidden = !v;
    btn.setAttribute('aria-pressed', v ? 'true' : 'false'); btn.classList.toggle('st-on', v);
    // zoom libre mientras la regla está activa: sin el ajuste a niveles enteros que hace rebotar el mapa tras pellizcar
    try {
      if (typeof map !== 'undefined' && map && map.options) {
        if (v) { if (snapSave === null) { snapSave = map.options.zoomSnap; map.options.zoomSnap = 0; } }
        else if (snapSave !== null) { map.options.zoomSnap = snapSave; snapSave = null; }
      }
    } catch (er) {}
    if (v) {
      update();
      if (typeof toast === 'function') toast({ type: 'info', title: 'Escala', message: 'Mové el mapa y girá la regla con la manija. La distancia depende del zoom.', duration: 2800 });
    }
  }
  btn.addEventListener('click', function (e) {
    e.stopPropagation();
    if ($('viewMedirBtn') && $('viewMedirBtn').getAttribute('aria-pressed') === 'true') return;
    setOn(!on);
  });
  // girar con la manija
  var drag = false;
  function pt(e) { var c = center(); return Math.atan2(e.clientY - c.y, e.clientX - c.x) * 180 / Math.PI; }
  handle.addEventListener('pointerdown', function (e) { drag = true; try { handle.setPointerCapture(e.pointerId); } catch (er) {} e.preventDefault(); e.stopPropagation(); });
  handle.addEventListener('pointermove', function (e) { if (!drag) return; ang = pt(e); update(); e.preventDefault(); });
  function end() { drag = false; }
  handle.addEventListener('pointerup', end); handle.addEventListener('pointercancel', end);
  handle.addEventListener('touchstart', function (e) { e.stopPropagation(); }, { passive: true });
  var tries = 0;
  (function hook() {
    if (typeof map !== 'undefined' && map && map.on) { map.on('move zoom resize viewreset', update); return; }
    if (tries++ < 80) setTimeout(hook, 250);
  })();
  window.addEventListener('resize', update);
  // al entrar en medición o al navegar, la escala se apaga (la mira del centro la taparía)
  setInterval(function () {
    if (!on) return;
    var medir = $('viewMedirBtn') && $('viewMedirBtn').getAttribute('aria-pressed') === 'true';
    if (medir) setOn(false);
  }, 300);
  // v2-445: al plegarse el menú de herramientas (con su botón, al abrir la carpeta o al navegar), la escala se guarda
  var pil = $('stripBottom');
  if (pil && window.MutationObserver) new MutationObserver(function () {
    if (on && (pil.classList.contains('mcol-closed') || pil.classList.contains('mcol-nav'))) setOn(false);
  }).observe(pil, { attributes: true, attributeFilter: ['class'] });
})();

/* v2-479: Pendientes y ángulos. La cámara en una lente redonda, la línea de nivel (según la gravedad) y una regla que se gira con la manija.
   Nivel: con β y γ de «deviceorientation» se obtiene hacia dónde queda «arriba» en los ejes del teléfono: x = −cosβ·senγ, y = senβ, z = cosβ·cosγ.
   Su proyección en la pantalla da el giro del nivel, y su largo (√(x²+y²) = coseno de la inclinación de la cámara) corrige lo que se achata la pendiente al apuntar hacia arriba o hacia abajo. */
window.MedidorPendientes = (function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var btn = $('modeSlopeBtn'), tool = $('slopeTool'), lens = $('slLens'), rot = $('slRot'), handle = $('slHandle'), handle2 = $('slHandle2'), video = $('slVideo'), pause = $('slPause');
  if (!btn || !tool || !lens) return null;
  var RAD = Math.PI / 180, on = false, lock = null, ang = -20, up = null, upT = 0, stream = null, ask = 0, R = 138, ctr = { x: 0, y: 0 }, raf = 0, base = 0;
  /** Dirección «arriba» en los ejes del teléfono (x derecha, y borde superior, z hacia quien mira) */
  function upVec(beta, gamma) { var b = beta * RAD, g = gamma * RAD; return { x: -Math.cos(b) * Math.sin(g), y: Math.sin(b), z: Math.cos(b) * Math.cos(g) }; }
  function screenAngle() { var a = (screen.orientation && typeof screen.orientation.angle === 'number') ? screen.orientation.angle : (+window.orientation || 0); return a; }
  /** Giro del nivel en pantalla (grados, horario) y k = coseno de la inclinación de la cámara */
  function level(u) { return { roll: Math.atan2(u.x, u.y) / RAD - screenAngle(), k: Math.sqrt(u.x * u.x + u.y * u.y) }; }
  /* v2-488: tope suave de la línea de nivel. Con el teléfono derecho, invertido o acostado de costado (0/180 y 90/270), la línea se engancha a menos de 0,7° y se suelta pasados 1,2°, para poder cerrar el candado con el pulso normal.
     Las burbujas siguen mostrando la inclinación real. */
  var SNAP_IN = 0.7, SNAP_OUT = 1.2, snap = null, snapT = 0;
  function snapOf(roll) {
    var q = Math.round(roll / 90) * 90, d = Math.abs(roll - q);
    var was = snap; snap = d <= SNAP_IN || (snap === q && d <= SNAP_OUT) ? q : null;
    if (snap !== null && was === null && Date.now() - snapT > 600) { snapT = Date.now(); tick(10); }   // v2-497: toque suave al engancharse el nivel
    return snap;
  }
  /** Pendiente real (0 a 90°) de la regla dibujada en el ángulo a (grados, horario) */
  function slopeOf(a, lv) { var d = (((lv.roll - a) % 180) + 180) % 180; if (d > 90) d -= 180; return d === 90 ? { deg: 90, sign: 1 } : { deg: Math.abs(Math.atan(Math.tan(d * RAD) / lv.k) / RAD), sign: d < 0 ? -1 : 1 }; }
  function num(v, dec) { return v.toFixed(dec).replace('.', ','); }
  function texts(deg) {
    var t = Math.tan(deg * RAD), p = t * 100, n = 1 / t, u = typeof isImp === 'function' && isImp() ? 'ft' : 'm';
    return { deg: num(deg, 1) + '°', pct: deg > 87 ? 'vertical' : num(p, p < 99.95 ? 1 : 0) + ' %', ratio: deg < 0.5 ? 'A nivel' : deg > 87 ? '' : 'Sube 1 ' + u + ' cada ' + (n >= 19.95 ? String(Math.round(n)) : num(n, n < 0.995 ? 2 : 1).replace(/,0$/, '')) + ' ' + u };   // v2-481: la relación, en palabras
  }
  function set(id, s) { var e = $(id); if (e.textContent !== s) e.textContent = s; }
  var gBtn = $('slMove'), gPos = 0.4, gOff = 0, lvRoll = 0, hold = null;   // gPos = distancia de la guía punteada al nivel, en fracción del radio (+ abajo, − arriba); hold = tope de la regla
  var note = '', noteT = 0;   // aviso de la cámara: ocupa unos segundos el último renglón de la tarjeta, nunca la lente
  function hint(s) { var n = note && Date.now() < noteT; set('slHint', n ? note : s); $('slHint').classList.toggle('note', !!n); }
  function layout() {
    var W = window.innerWidth, H = window.innerHeight, sb = $('stripBottom'), q = sb ? sb.getBoundingClientRect() : null, col = $('cmpCol'), c = col ? col.getBoundingClientRect() : null, svg = $('compassSvg'), s = svg ? svg.getBoundingClientRect() : null;
    var x0 = (q && q.width ? q.right : 60) + 12, x1 = W - 25, y0 = Math.max(c && c.height ? c.bottom : 0, s && s.height ? s.bottom : 0) + 14, y1 = H - (H < 600 ? 242 : 260);   // abajo: datos, zoom y el botón de foto, sin tapar la atribución del mapa
    R = Math.max(92, Math.min(150, (x1 - x0) / 2, (y1 - y0) / 2));
    ctr.x = (x0 + x1) / 2; ctr.y = Math.max(y0 + R, Math.min(H / 2, y1 - R)); if (y1 - R < y0 + R) ctr.y = Math.max(R + 8, y1 - R);
    tool.style.left = ctr.x + 'px'; tool.style.top = ctr.y + 'px'; tool.style.setProperty('--r', R + 'px'); 
    tool.style.setProperty('--fw', '236px');
  }
  function draw() {
    raf = 0; if (!on) return;
    var live = up && Date.now() - upT < 2500, u = lock || (live ? up : null), lv = u ? level(u) : null, ok = !!(lv && lv.k > 0.42);   // casi acostado (más de 65° hacia el piso o el cielo): el nivel no se puede leer
    var rad = ang * RAD, L2 = Math.round(2 * (R - 3) * 0.775);   // la regla no llega a los tubos
    rot.style.width = L2 + 'px'; rot.style.transform = 'translate(-50%,-50%) rotate(' + ang.toFixed(2) + 'deg)';
    handle.style.left = Math.cos(rad) * R + 'px'; handle.style.top = Math.sin(rad) * R + 'px';
    handle2.style.left = -Math.cos(rad) * (R + 7) + 'px'; handle2.style.top = -Math.sin(rad) * (R + 7) + 'px';   // corrida hacia afuera, para no tapar las burbujas
    tool.classList.toggle('no-lvl', !ok);
    pause.disabled = !ok && !lock; $('slShot').disabled = !ok; view = null;
    var real = lv ? lv.roll : 0, sn = lock ? lock.snap : ok ? snapOf(real) : null;
    if (sn !== null) lv = { roll: sn, k: lv.k };
    if (ok) lvRoll = lv.roll;
    var onQ = ok ? rel(ang) : 45; $('slRot').classList.toggle('snap', Math.abs(onQ - Math.round(onQ / 90) * 90) < 0.03);   // justo en 0 o 90: la regla se ilumina
    set('slAng', '');
    var sl = ok ? slopeOf(ang, lv) : null, t = sl ? texts(sl.deg) : { deg: '—', pct: '', ratio: '' };
    set('slDeg', t.deg); set('slPct', t.pct); set('slRatio', t.ratio);
    if (!ok) { set('slLvDeg', '—'); set('slLvPct', ''); hint(live ? 'Levantá el teléfono' : 'Sin sensor'); return; }
    $('slLevel').style.transform = 'rotate(' + lv.roll.toFixed(2) + 'deg)';
    // arco entre el nivel y la regla, del lado de la manija
    var c = R - 3, r2 = R * 0.5, d = ((ang - lv.roll + 540) % 360) - 180, a0 = Math.abs(d) > 90 ? lv.roll + 180 : lv.roll, dd = ((ang - a0 + 540) % 360) - 180;
    var p = function (a) { return (c + r2 * Math.cos(a * RAD)).toFixed(1) + ' ' + (c + r2 * Math.sin(a * RAD)).toFixed(1); };
    $('slArc').firstElementChild.setAttribute('d', 'M' + c + ' ' + c + 'L' + p(a0) + 'A' + r2 + ' ' + r2 + ' 0 0 ' + (dd > 0 ? 1 : 0) + ' ' + p(ang) + 'Z');
    // v2-480: ángulo entre la regla y la línea de nivel, tal como se ve, dentro del arco; con ángulos chicos se corre hacia afuera del vértice para no pisar la regla ni la línea
    var vis = Math.abs(dd), mid = (a0 + dd / 2) * RAD, el = $('slAng'), rl;
    if (vis >= 26) rl = R * 0.7;
    else { rl = R * 0.6; mid = (ang + (dd >= 0 ? 1 : -1) * 17) * RAD; }   // poco lugar entre las dos: del otro lado de la regla
    set('slAng', num(vis, 1) + '°'); el.style.left = Math.cos(mid) * rl + 'px'; el.style.top = Math.sin(mid) * rl + 'px';
    var cor = Math.abs(vis - sl.deg) >= 0.5; hint(lock ? (cor ? 'Nivel fijo · corregida' : 'Nivel fijo') : cor ? 'Pendiente corregida' : 'Pendiente');
    // guía punteada, paralela al nivel. v2-496: independiente de la regla desde el arranque; se corre solo con su doble flecha
    var off = gPos * c, g = '', cs = Math.cos(lv.roll * RAD), sn = Math.sin(lv.roll * RAD);
    var gx = Math.min(0.6 * c, Math.sqrt(Math.max(0, 0.64 * c * c - off * off)));
    gOff = off; gBtn.style.left = (gx * cs - off * sn).toFixed(1) + 'px'; gBtn.style.top = (gx * sn + off * cs).toFixed(1) + 'px'; gBtn.style.transform = 'rotate(' + lv.roll.toFixed(1) + 'deg)';
    if (Math.abs(off) >= 2) {
      var o = off, w = Math.sqrt(Math.max(0, c * c - o * o)), q = function (x) { return (c + x * cs - o * sn).toFixed(1) + ' ' + (c + x * sn + o * cs).toFixed(1); };
      g = 'M' + q(-w) + 'L' + q(w);
    }
    $('slPar0').setAttribute('d', g); $('slPar1').setAttribute('d', g);
    drawVials(real, pitchOf(u));
    // v2-489: inclinación del nivel (línea roja) respecto del teléfono; v2-490: enganchada en 0° o 90° da exactamente 0 (la burbuja sigue mostrando la inclinación real)
    var lt = texts(Math.abs(((lv.roll - base + 540) % 360) - 180)); set('slLvDeg', lt.deg); set('slLvPct', lt.pct);
    view = { c: c, ang: ang, roll: lv.roll, off: off, half: L2 / 2, a0: a0, dd: dd, r2: r2, vis: vis, mid: mid, rl: rl, t: t, lt: lt, cor: cor };   // lo que se está viendo, para la foto
  }
  /* v2-481: dos burbujas, como las de un nivel de albañil, en tubos curvos contra el borde. Abajo, el nivel: va hacia el lado más alto. A la izquierda, la plomada: sube si se apunta hacia arriba.
     El juego gira de a 90° para quedar siempre abajo y a la izquierda, también con el teléfono acostado de costado. */
  var vials = $('slVials'), bub = [$('slBubL'), $('slBubP')], BUB = 114, BC = 131;   // radio de los tubos y centro, en unidades del dibujo
  function pitchOf(u) { return -Math.atan2(u.z, Math.sqrt(u.x * u.x + u.y * u.y)) / RAD; }   // + apunta hacia arriba, − hacia abajo
  function bubble(el, center, tilt, ok) {
    var a = (center + Math.max(-18, Math.min(18, tilt * 2.1))) * RAD;
    el.setAttribute('cx', (BC + BUB * Math.cos(a)).toFixed(1)); el.setAttribute('cy', (BC + BUB * Math.sin(a)).toFixed(1)); el.classList.toggle('ok', ok);
  }
  function drawVials(roll, pitch) {
    var d = ((roll - base + 540) % 360) - 180;
    if (Math.abs(d) > 50) { base = Math.round(roll / 90) * 90; d = roll - base; }   // con margen, para que no salte de un lado al otro cerca de los 45°
    vials.style.transform = 'rotate(' + base + 'deg)';
    bubble(bub[0], 90, -d, Math.abs(d) <= 0.7); bubble(bub[1], 180, pitch, Math.abs(pitch) <= 1);
  }
  /* v2-493: foto de la medición. La página no puede capturar la pantalla, así que dibuja la imagen: lo que ve la lente, los datos, la fecha y la ubicación. */
  var view = null;
  function photo() {
    var v = view, W = 1080, D = 940, cx = W / 2, cy = 50 + D / 2, k = D / (2 * v.c), cv = document.createElement('canvas'), g, F = 'system-ui, -apple-system, sans-serif', y, now = new Date();
    cv.width = W; cv.height = 1500; g = cv.getContext('2d');
    g.fillStyle = '#0b1220'; g.fillRect(0, 0, W, cv.height);
    g.save(); g.beginPath(); g.arc(cx, cy, D / 2, 0, 7); g.clip(); g.fillStyle = '#05080f'; g.fillRect(0, 0, W, cy + D);
    if (cam && stream && video.videoWidth) {
      var z = Math.max(D / video.videoWidth, D / video.videoHeight) * ZOOMS[zi], vw = video.videoWidth * z, vh = video.videoHeight * z;
      g.drawImage(video, cx - vw / 2, cy - vh / 2, vw, vh);
    }
    function line(w1, c1, w2, c2) { g.lineWidth = w1; g.strokeStyle = c1; g.stroke(); g.lineWidth = w2; g.strokeStyle = c2; g.stroke(); }
    // todo lo que sigue, en píxeles de la pantalla, con el centro en el punto de giro
    g.translate(cx, cy); g.scale(k, k); g.lineCap = 'round'; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, v.r2, v.a0 * RAD, v.ang * RAD, v.dd < 0); g.closePath(); g.fillStyle = 'rgba(251,191,36,.45)'; g.fill();
    g.save(); g.rotate(v.roll * RAD);
    g.beginPath(); g.moveTo(-v.c * 0.776, 0); g.lineTo(v.c * 0.776, 0); line(5, '#fff', 3, '#ef1f1f');
    if (Math.abs(v.off) >= 2) { var w = Math.sqrt(Math.max(0, v.c * v.c - v.off * v.off)); g.setLineDash([0.1, 9.5]); g.beginPath(); g.moveTo(-w, v.off); g.lineTo(w, v.off); line(3.4, 'rgba(255,255,255,.7)', 2.2, '#ef1f1f'); g.setLineDash([]); }
    g.restore();
    // tubos y burbujas, tal como están en pantalla
    g.save(); g.scale(2 * v.c / 262, 2 * v.c / 262); g.rotate(base * RAD); g.translate(-BC, -BC);
    var tb = new Path2D(vials.querySelector('.t0').getAttribute('d')), mk = new Path2D(vials.querySelector('.mk').getAttribute('d'));
    g.lineWidth = 20; g.strokeStyle = '#f5e6c8'; g.stroke(tb); g.lineWidth = 17; g.strokeStyle = '#05080f'; g.stroke(tb);
    bub.forEach(function (b) { var s = b.classList.contains('ok'); g.beginPath(); g.arc(+b.getAttribute('cx'), +b.getAttribute('cy'), 6.8, 0, 7); g.fillStyle = s ? '#4285F4' : '#c4e9fb'; g.fill(); if (s) { g.lineWidth = 1.6; g.strokeStyle = '#fff'; g.stroke(); } });
    g.lineCap = 'butt'; g.lineWidth = 2; g.strokeStyle = '#f5e6c8'; g.stroke(mk); g.restore();
    // regla y punto de giro
    g.save(); g.rotate(v.ang * RAD); g.fillStyle = 'rgba(251,191,36,.3)'; g.fillRect(-v.half, -7, 2 * v.half, 14); g.beginPath(); g.rect(-v.half + 1, -6, 2 * v.half - 2, 12); line(4, 'rgba(5,8,15,.75)', 2, '#fbbf24'); g.restore();
    g.beginPath(); g.arc(0, 0, 4, 0, 7); g.fillStyle = '#fbbf24'; g.fill(); g.lineWidth = 1.5; g.strokeStyle = '#05080f'; g.stroke();
    g.font = '800 17px ' + F; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 4; g.strokeStyle = 'rgba(5,8,15,.9)'; g.fillStyle = '#fff';
    var ax = Math.cos(v.mid) * v.rl, ay = Math.sin(v.mid) * v.rl, at = num(v.vis, 1) + '°'; g.strokeText(at, ax, ay); g.fillText(at, ax, ay);
    g.restore();
    g.beginPath(); g.arc(cx, cy, D / 2, 0, 7); g.lineWidth = 9; g.strokeStyle = '#fbbf24'; g.stroke();
    // datos
    function txt(s, x, yy, font, color, al, mw) { g.font = font + ' ' + F; g.fillStyle = color; g.textAlign = al || 'left'; g.textBaseline = 'alphabetic'; if (mw) g.fillText(s, x, yy, mw); else g.fillText(s, x, yy); }
    y = cy + D / 2 + 90;
    txt('Regla', 70, y, '600 34px', '#b5a98f'); txt(v.t.deg, 500, y, '800 64px', '#fbbf24', 'right'); txt(v.t.pct, 1010, y, '800 64px', '#fbbf24', 'right'); y += 72;
    txt('Nivel', 70, y, '600 34px', '#b5a98f'); txt(v.lt.deg, 500, y, '700 50px', '#ff4d4d', 'right'); txt(v.lt.pct, 1010, y, '700 50px', '#ff4d4d', 'right'); y += 66;
    txt(v.t.ratio + (v.cor ? (v.t.ratio ? ' · ' : '') + 'pendiente corregida' : ''), 70, y, '600 36px', '#f5e6c8', 'left', 940); y += 34;
    g.fillStyle = 'rgba(245,230,200,.25)'; g.fillRect(70, y, 940, 2); y += 56;
    var p2 = function (n) { return String(n).padStart(2, '0'); };
    txt(p2(now.getDate()) + '/' + p2(now.getMonth() + 1) + '/' + now.getFullYear() + '  ·  ' + p2(now.getHours()) + ':' + p2(now.getMinutes()), 70, y, '600 34px', '#f5e6c8'); y += 50;
    var ll = typeof userLocMarker !== 'undefined' && userLocMarker ? userLocMarker.getLatLng() : null, old = ll && userLocT ? Math.round((Date.now() - userLocT) / 60000) : 0;
    txt(ll ? fmtCoord(ll.lat, ll.lng) + (userLocAcc ? '  (±' + fmtAcc(userLocAcc) + ')' : '') + (old >= 5 ? '  · ubicación de hace ' + (old < 90 ? old + ' min' : Math.round(old / 60) + ' h') : '') : 'Sin ubicación', 70, y, '600 34px', '#f5e6c8', 'left', 940); y += 62;
    txt('Medidor de Terrenos · Estimación, sin valor legal', 70, y, '500 27px', '#b5a98f');
    var bin = atob(cv.toDataURL('image/jpeg', 0.92).split(',')[1]), arr = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return { w: W, h: cv.height, buf: arr.buffer, name: 'pendiente_' + now.getFullYear() + '-' + p2(now.getMonth() + 1) + '-' + p2(now.getDate()) + '_' + p2(now.getHours()) + '-' + p2(now.getMinutes()) + '-' + p2(now.getSeconds()) + '.jpg' };
  }
  function say(t, ms) { note = t; noteT = Date.now() + (ms || 4000); redraw(); }
  $('slShot').addEventListener('click', function (e) {   // v2-495: se suma a las fotos ya sacadas; se revisan y comparten después, todas juntas
    e.stopPropagation(); if (!view) return;
    var f; try { f = photo(); } catch (er) { say('No se pudo hacer la foto'); return; }
    tool.classList.remove('flash'); void tool.offsetWidth; tool.classList.add('flash');
    say(window.MedidorFotos.add(f));
  });
  function redraw() { if (!raf) raf = requestAnimationFrame(draw); }
  function onOri(e) {
    if (typeof e.beta !== 'number' || typeof e.gamma !== 'number' || !isFinite(e.beta) || !isFinite(e.gamma)) return;
    var u = upVec(e.beta, e.gamma), k = up && Date.now() - upT < 500 ? 0.18 : 1;   // suaviza el temblor de la mano
    up = up ? { x: up.x + (u.x - up.x) * k, y: up.y + (u.y - up.y) * k, z: up.z + (u.z - up.z) * k } : u;
    upT = Date.now(); redraw();
  }
  /* v2-487: la cámara es opcional. Un botón la prende o la apaga y la app recuerda la última elección; apagada, se mide sobre fondo negro. Los avisos van en la tarjeta de datos. */
  var CAM_KEY = 'medidor_slope_cam', camBtn = $('slCam'), cam = true;
  function camLoad() { try { return localStorage.getItem(CAM_KEY) !== '0'; } catch (e) { return true; } }
  function camSave(v) { try { localStorage.setItem(CAM_KEY, v ? '1' : '0'); } catch (e) {} }
  function camSet(v) {
    cam = v; note = ''; tool.classList.toggle('no-cam', !v); video.hidden = !v;
    camBtn.setAttribute('aria-pressed', v ? 'true' : 'false'); camBtn.title = v ? 'Apagar la cámara' : 'Prender la cámara'; camBtn.setAttribute('aria-label', camBtn.title);
    setZoom(zi); if (v) startCam(); else stopCam();
  }
  function camOff(t) { camSet(false); note = t; noteT = Date.now() + 6000; redraw(); }
  function stopCam() { ask++; if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; } try { video.srcObject = null; } catch (e) {} }
  async function startCam() {
    stopCam(); var my = ask;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { camOff('Cámara no disponible'); return; }
    try {
      var s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } } });
      if (my !== ask || !on) { s.getTracks().forEach(function (t) { t.stop(); }); return; }   // se cerró o se apagó mientras se pedía el permiso
      stream = s; video.srcObject = s;
      s.getVideoTracks().forEach(function (t) { t.addEventListener('ended', function () { if (stream === s) camOff('La cámara se detuvo'); }); });
      try { await video.play(); } catch (e) {}
    } catch (e) {
      if (my !== ask) return;
      var n = e && e.name;
      if (n === 'NotAllowedError' || n === 'SecurityError') { camSave(false); camOff('Cámara sin permiso'); }
      else camOff(n === 'NotFoundError' || n === 'OverconstrainedError' ? 'No hay cámara' : 'Cámara ocupada');
    }
  }
  camBtn.addEventListener('click', function (e) { e.stopPropagation(); camSave(!cam); camSet(!cam); });
  /* v2-483: candado. Fija solo la línea de nivel y las burbujas, como están en ese momento; la cámara sigue viva y la regla se puede girar. */
  function setLock(v) {
    if (v) { if (!up || level(up).k <= 0.42) return; lock = { x: up.x, y: up.y, z: up.z, snap: snapOf(level(up).roll) }; } else lock = null;
    pause.setAttribute('aria-pressed', v ? 'true' : 'false'); pause.setAttribute('aria-label', v ? 'Soltar el nivel' : 'Fijar el nivel'); pause.title = v ? 'Soltar el nivel' : 'Fijar el nivel';
    redraw();
  }
  /* v2-484: zoom de la lente. Agranda la imagen desde el centro, que es el punto de giro de la regla: los ángulos no cambian. */
  var ZOOMS = [1, 1.5, 2, 3, 4, 5], zi = 0;
  function setZoom(i) {
    zi = Math.max(0, Math.min(ZOOMS.length - 1, i));
    video.style.transform = zi ? 'scale(' + ZOOMS[zi] + ')' : ''; set('slZoomTxt', 'x' + String(ZOOMS[zi]).replace('.', ','));
    $('slZoomOut').disabled = !cam || zi === 0; $('slZoomIn').disabled = !cam || zi === ZOOMS.length - 1;
  }
  $('slZoomOut').addEventListener('click', function (e) { e.stopPropagation(); setZoom(zi - 1); });
  $('slZoomIn').addEventListener('click', function (e) { e.stopPropagation(); setZoom(zi + 1); });
  // v2-490: con la herramienta abierta, tocar una medición o un POI del mapa no abre su consulta (el mapa se puede mover igual)
  $('map').addEventListener('click', function (e) { if (on) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
  function setOn(v) {
    if (on === v) return;
    var sc = $('modeScaleBtn'); if (v && sc && sc.classList.contains('st-on')) sc.click();   // ocupan el mismo lugar: una por vez
    on = v; tool.hidden = !v; btn.setAttribute('aria-pressed', v ? 'true' : 'false'); btn.classList.toggle('st-on', v);
    if (v) {
      up = null; base = 0; snap = null; hold = null; zi = 0; setLock(false);
      window.addEventListener('deviceorientation', onOri);
      try { if (typeof compassNeedsTap === 'function' && compassNeedsTap()) enableCompassSensor(); } catch (e) {}   // iPhone: el permiso del sensor se pide con este mismo toque
      layout(); draw(); camSet(camLoad()); window.MedidorFotos.load();
      if (typeof toast === 'function') toast({ type: 'info', title: 'Pendientes y ángulos', message: 'Mirá la pendiente de perfil y girá la regla con la manija hasta apoyarla sobre ella.', duration: 4200 });
    } else { window.removeEventListener('deviceorientation', onOri); stopCam(); setLock(false); window.MedidorFotos.cancelRedo(); }
  }
  btn.addEventListener('click', function (e) {
    e.stopPropagation();
    if ($('viewMedirBtn') && $('viewMedirBtn').getAttribute('aria-pressed') === 'true') return;
    setOn(!on);
  });
  var sb2 = $('modeScaleBtn'); if (sb2) sb2.addEventListener('click', function () { if (on) setOn(false); }, true);
  pause.addEventListener('click', function (e) { e.stopPropagation(); setLock(!lock); });
  /* girar con la manija. v2-485: el giro es relativo (al agarrarla no salta) y depende de la velocidad del dedo: despacio, la regla gira mucho menos que el dedo, para afinar la décima de grado; rápido, lo acompaña. */
  var drag = null, FINE = 0.12, V0 = 12, V1 = 70, WIN = 150, last = 0, trail = [];   // velocidades en grados por segundo, medidas en los últimos 150 ms
  function fingerAng(e) { return Math.atan2(e.clientY - ctr.y, e.clientX - ctr.x) / RAD; }
  function turn(a, t) {
    var d = ((a - last + 540) % 360) - 180; last = a;
    trail.push({ t: t, d: d }); while (trail.length && t - trail[0].t > WIN) trail.shift();
    var v = Math.abs(trail.reduce(function (s, q) { return s + q.d; }, 0)) * 1000 / WIN, k = Math.max(0, Math.min(1, (v - V0) / (V1 - V0)));
    rotBy(d * (FINE + (1 - FINE) * k * k * (3 - 2 * k)), d); redraw();
  }
  /* v2-492: topes de la regla a 0, 90, 180 y 270° del nivel. v2-497, más notorios: se engancha desde 0,8°, da un toque de vibración, se ilumina y no sigue hasta que el dedo gira 7° más, vaya rápido o despacio. Sigue desde el tope, así que se puede llegar a cualquier valor */
  var CATCH = 0.8, HOLD = 7;
  function rel(a) { return ((a - lvRoll + 540) % 360 + 360) % 360 - 180; }
  function rotBy(s, d) {   // s = giro de la regla; d = giro del dedo
    if (hold) {
      hold.a += d; ang = lvRoll + hold.q;
      if (Math.abs(hold.a) > HOLD) hold = null;
      return;
    }
    var r0 = rel(ang), r1 = r0 + s, q = Math.round(r1 / 90) * 90, e0 = r0 - q, e1 = r1 - q;
    if (Math.abs(e0) > 0.005 && Math.abs(s) < 20 && (e0 * e1 <= 0 || (Math.abs(e1) < CATCH && Math.abs(e1) < Math.abs(e0)))) { hold = { q: q, a: 0 }; ang = lvRoll + q; tick(18); }
    else ang += s;
  }
  // v2-492: doble flecha de la guía punteada. Arrastrarla la sube o la baja, siempre paralela al nivel
  var gPid = null, gX = 0, gY = 0, g0 = 0, gMoved = false;
  gBtn.addEventListener('pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); if (gPid !== null) return; gPid = e.pointerId; gX = e.clientX; gY = e.clientY; g0 = gOff; gMoved = false; try { gBtn.setPointerCapture(e.pointerId); } catch (er) {} });
  gBtn.addEventListener('pointermove', function (e) {
    if (gPid !== e.pointerId) return; e.preventDefault();
    var dx = e.clientX - gX, dy = e.clientY - gY; if (!gMoved && Math.hypot(dx, dy) < 4) return; gMoved = true;
    var c = R - 3; gPos = Math.max(-0.76, Math.min(0.76, (g0 - dx * Math.sin(lvRoll * RAD) + dy * Math.cos(lvRoll * RAD)) / c)); redraw();
  });
  gBtn.addEventListener('pointerup', function (e) { if (gPid !== e.pointerId) return; gPid = null; });
  ['pointercancel', 'lostpointercapture'].forEach(function (n) { gBtn.addEventListener(n, function (e) { if (gPid === e.pointerId) gPid = null; }); });
  gBtn.addEventListener('touchstart', function (e) { e.stopPropagation(); }, { passive: true });
  // v2-486: dos perillas, una en cada extremo; las dos giran la misma regla. Vale un dedo por vez
  [handle, handle2].forEach(function (h) {
    h.addEventListener('pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); if (drag !== null) return; drag = e.pointerId; last = fingerAng(e); trail = []; hold = null; try { h.setPointerCapture(e.pointerId); } catch (er) {} });
    h.addEventListener('pointermove', function (e) { if (drag !== e.pointerId) return; turn(fingerAng(e), Date.now()); e.preventDefault(); });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (n) { h.addEventListener(n, function (e) { if (drag === e.pointerId) drag = null; }); });
    h.addEventListener('touchstart', function (e) { e.stopPropagation(); }, { passive: true });
  });
  document.addEventListener('visibilitychange', function () { if (!on) return; if (document.hidden) stopCam(); else if (cam) startCam(); });
  function relayout() { if (on) { layout(); redraw(); } }
  window.addEventListener('resize', relayout); window.addEventListener('orientationchange', function () { setTimeout(relayout, 300); });
  // se cierra sola en los mismos casos que la Escala: al medir, navegar, buscar, abrir una lista o plegar el menú de herramientas
  setInterval(function () {
    if (!on) return;
    var medir = $('viewMedirBtn') && $('viewMedirBtn').getAttribute('aria-pressed') === 'true', pil = $('stripBottom'), fm = $('folderMenu');
    if (medir || document.body.classList.contains('search-open') || (fm && !fm.classList.contains('hidden')) || (pil && (pil.classList.contains('mcol-closed') || pil.classList.contains('mcol-nav')))) { setOn(false); return; }
    redraw();
  }, 300);
  return { say: say, upVec: upVec, level: level, slopeOf: slopeOf, texts: texts, isOn: function () { return on; } };
})();

/* v2-373 / v2-457: gesto sobre la mira del centro del mapa, en Vista.
   · Mantener apretada la mira (~2 s; un anillo se achica hacia su centro) → menú: «Poner POI aquí» o «Distancia desde mi ubicación».
   Reemplaza al toque en el punto azul y a la pulsación larga en cualquier parte del mapa.
   · Con «Ubicar POI» abierto, un toque en el punto azul lleva la mira de la herramienta a tu posición. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var HOLD = 1800, MOVE_TOL = 12;
  var tries = 0;
  function whenMap(cb) { if (typeof map !== 'undefined' && map && map.getContainer) cb(); else if (tries++ < 80) setTimeout(function () { whenMap(cb); }, 250); }

  function poiLocked() { var b = $('modePoiBtn'); return !b || b.getAttribute('data-locked') === '1'; }
  function gestureOk() {
    return typeof appView !== 'undefined' && appView === 'ver' && !(typeof isLocked !== 'undefined' && isLocked) &&
      !(typeof inspectItem !== 'undefined' && inspectItem) && !(typeof poiEditId !== 'undefined' && poiEditId) &&
      !document.body.classList.contains('search-open');
  }
  // lleva la mira de Ubicar POI exactamente sobre un punto
  function aimAt(ll) {
    var n = 0;
    (function step() {
      try {
        if (typeof poiAimLatLng !== 'function') return;
        var a = map.latLngToContainerPoint(poiAimLatLng()), q = map.latLngToContainerPoint(ll), d = q.subtract(a);
        if (Math.abs(d.x) + Math.abs(d.y) > 1) map.panBy(d, { animate: n === 0, duration: 0.4 });
      } catch (e) {}
      if (++n < 3) setTimeout(step, 450);
    })();
  }
  function goPoi(ll) {
    if (typeof poiMode !== 'undefined' && poiMode) { aimAt(ll); return; }
    if (poiLocked()) { if (typeof toast === 'function') toast({ type: 'info', title: 'POI', message: 'Terminá o guardá la medición en curso primero.', duration: 2400 }); return; }
    $('modePoiBtn').click();
    setTimeout(function () { aimAt(ll); }, 350);
  }

  // v2-455: al entrar en POI o Anillo con la mira a la vista, el punto que tenías apuntado queda bajo la mira de la herramienta (que está un poco más arriba, por el panel)
  window.addEventListener('click', function (e) {   // en window: antes de que otros controles saquen el modo Vista
    var mc = $('mainControls'), b = e.target && e.target.closest ? e.target.closest('#modePoiBtn, #modeRingBtn') : null;
    if (!b || !e.isTrusted || settings.showMira === false || !mc || !mc.classList.contains('view-only')) return;
    var ll = map.getCenter(); setTimeout(function () { aimAt(ll); }, 60);
  }, true);
  // tarjeta de la mira: tocar el texto o el primer ícono copia; el segundo comparte
  (function () {
    var card = $('miraCard'), cp = $('miraCopy'), sh = $('miraShare');
    if (!card || !cp || !sh) return;
    card.addEventListener('click', function (e) {
      e.stopPropagation(); var c = map.getCenter();
      if (e.target.closest && e.target.closest('#miraShare')) shareLatLng(c.lat, c.lng, sh);
      else copyToClipboard(c.lat.toFixed(6) + ', ' + c.lng.toFixed(6), cp);
    });
  })();

  // ---- 1 toque en el punto azul, solo con «Ubicar POI» abierto ----
  function dotTap(e) {
    if (typeof userLocMarker === 'undefined' || !userLocMarker || !map) return;
    if (!(typeof poiMode !== 'undefined' && poiMode)) return;
    var t = e.target; if (!t || !t.closest || !t.closest('#map') || t.closest('.leaflet-marker-icon:not(.user-loc-icon)')) return;
    var r = map.getContainer().getBoundingClientRect(), p = map.latLngToContainerPoint(userLocMarker.getLatLng());
    var dx = e.clientX - r.left - p.x, dy = e.clientY - r.top - p.y;
    if (dx * dx + dy * dy > 30 * 30) return;
    e.stopPropagation(); e.preventDefault();
    closeMenu(); clearDist();
    goPoi(userLocMarker.getLatLng());
  }

  // ---- pulsación larga sobre la mira ----
  var MIRA_R = 34;   // radio de toque alrededor de la mira (el dibujo mide 15)
  function miraXY() { var r = map.getContainer().getBoundingClientRect(), p = map.latLngToContainerPoint(map.getCenter()); return { x: r.left + p.x, y: r.top + p.y }; }
  var guard = 0, menu = null, ring = null, tmr = null, ringTmr = null, sx = 0, sy = 0, down = false, dline = null, dmark = null, dlab = null, dtrash = null, dcase = null;
  function clearDist() {
    [dcase, dline, dmark, dlab, dtrash].forEach(function (l) { if (l && map) try { map.removeLayer(l); } catch (e) {} });
    dcase = dline = dmark = dlab = dtrash = null;
  }
  function closeMenu() { if (menu) { menu.remove(); menu = null; } }
  function endRing() { clearTimeout(ringTmr); if (ring) { ring.remove(); ring = null; } }
  function cancel() { down = false; clearTimeout(tmr); endRing(); }
  function brgTrue(a, b) {
    var r = Math.PI / 180, f1 = a.lat * r, f2 = b.lat * r, dl = (b.lng - a.lng) * r;
    var y = Math.sin(dl) * Math.cos(f2), x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
    return ((Math.atan2(y, x) / r) % 360 + 360) % 360;
  }
  function showDist(ll) {
    clearDist(); closeMenu();
    if (typeof userLocMarker === 'undefined' || !userLocMarker) {
      if (typeof toast === 'function') toast({ type: 'warn', title: 'Sin ubicación', message: 'Todavía no hay señal de GPS. Tocá el botón de ubicación y esperá un momento.', duration: 3200 });
      return;
    }
    var me = userLocMarker.getLatLng(), d = map.distance(me, ll), bv = brgTrue(me, ll), nm = 'V';
    try { if (typeof compassNorth !== 'undefined' && compassNorth === 'M' && typeof magneticDeclination === 'function') { bv = ((bv - magneticDeclination(me.lat, me.lng)) % 360 + 360) % 360; nm = 'M'; } } catch (e) {}
    var card = typeof bearingCardinal === 'function' ? ' ' + bearingCardinal(bv) : '';
    var fl = typeof fmtLenShort === 'function' ? fmtLenShort(d) : Math.round(d) + ' m';
    // v2-392: línea negra continua con un fino borde blanco, en un plano propio por encima de todo
    if (!map.getPane('distPane')) { var dp = map.createPane('distPane'); dp.style.zIndex = 690; dp.style.pointerEvents = 'none'; var dt = map.createPane('distTop'); dt.style.zIndex = 695; dt.style.pointerEvents = 'none'; }
    dcase = L.polyline([me, ll], { color: '#fff', weight: 6.5, opacity: .85, lineCap: 'round', interactive: false, pane: 'distPane' }).addTo(map);
    dline = L.polyline([me, ll], { color: '#000', weight: 3, opacity: 1, lineCap: 'round', interactive: false, pane: 'distPane' }).addTo(map);
    dmark = L.circleMarker(ll, { radius: 7, color: '#fff', weight: 2.5, fillColor: '#000', fillOpacity: 1, interactive: false, pane: 'distPane' }).addTo(map);
    var mid = L.latLng((me.lat + ll.lat) / 2, (me.lng + ll.lng) / 2);
    dlab = L.marker(mid, { interactive: false, keyboard: false, pane: 'distTop', icon: L.divIcon({ className: 'lp-dist-wrap', html: '<div class="lp-dist"><b>≈ ' + fl + '</b><span>' + Math.round(bv) + '°' + card + ' ' + nm + '</span></div>', iconSize: [0, 0] }) }).addTo(map);
    // tacho rojo semitransparente unido al punto elegido; la línea queda hasta tocarlo o hasta activar otro botón
    var pp = map.latLngToContainerPoint(ll), sz = map.getSize();
    var sx2 = pp.x > sz.x - 90 ? -1 : 1, sy2 = pp.y < 160 ? 1 : -1, TX = 38 * sx2, TY = 38 * sy2, len = Math.round(Math.hypot(TX, TY)), angd = Math.atan2(TY, TX) * 180 / Math.PI;
    dtrash = L.marker(ll, { keyboard: false, zIndexOffset: 2000, pane: 'distTop', icon: L.divIcon({ className: 'lp-trash-wrap', iconSize: [0, 0],
      html: '<i class="lp-trash-line" style="width:' + len + 'px;transform:rotate(' + angd + 'deg)"></i><button type="button" class="lp-trash" aria-label="Quitar la línea de distancia" style="left:' + (TX - 20) + 'px;top:' + (TY - 20) + 'px"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v6M14 11v6"/></svg></button>' }) }).addTo(map);
    dtrash.on('click', function (ev) { if (ev.originalEvent) { L.DomEvent.stop(ev.originalEvent); } clearDist(); });
    // se aleja lo justo para que entre tu ubicación, sin sacar el punto de debajo de la mira
    try {
      var z = map.getZoom(), lim = map.getMinZoom(), W = sz.x / 2, H = sz.y / 2;
      for (; z > lim; z--) { var q = map.project(me, z).subtract(map.project(ll, z)); if (q.x > 90 - W && q.x < W - 30 && q.y > 165 - H && q.y < H - 70) break; }
      map.setView(ll, Math.max(lim, z), { animate: true });
    } catch (e) {}
  }
  var ICON_POI = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>';
  var ICON_DIST = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="5" cy="18" r="2.2"/><circle cx="19" cy="6" r="2.2"/><path d="M6.6 16.4 17.4 7.6" stroke-dasharray="2 3"/></svg>';
  function openMenu(x, y, ll) {
    closeMenu();
    menu = document.createElement('div'); menu.id = 'lpMenu'; menu.setAttribute('role', 'menu');
    menu.innerHTML = '<button type="button" id="lpPoi" role="menuitem">' + ICON_POI + '<span>Poner POI aquí</span></button>' +
      '<button type="button" id="lpDist" role="menuitem">' + ICON_DIST + '<span>Distancia desde mi ubicación</span></button>';
    document.body.appendChild(menu);
    var w = menu.offsetWidth, h = menu.offsetHeight;
    var left = Math.max(8, Math.min(innerWidth - w - 8, x - w / 2)), top = y - h - 22; if (top < 70) top = y + 22;
    menu.style.left = left + 'px'; menu.style.top = Math.max(8, Math.min(innerHeight - h - 8, top)) + 'px';
    guard = Infinity;   // el dedo sigue apoyado: el toque que suelta no debe cerrar el menú
    $('lpPoi').onclick = function (e) { e.stopPropagation(); closeMenu(); goPoi(ll); };
    $('lpDist').onclick = function (e) { e.stopPropagation(); showDist(ll); };
    if (navigator.vibrate) try { navigator.vibrate(20); } catch (e2) {}
  }
  function start(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.isPrimary === false) { cancel(); return; }
    if (menu && menu.contains(e.target)) return;
    if (menu && Date.now() > guard) closeMenu();
    var t = e.target; if (!t || !t.closest || !t.closest('#map')) return;
    if (t.closest('.leaflet-control') || t.closest('.lp-trash')) return;
    if (!gestureOk() || !document.body.classList.contains('mira-on')) return;
    var c = miraXY();
    if (Math.hypot(e.clientX - c.x, e.clientY - c.y) > MIRA_R) return;
    cancel(); down = true; sx = e.clientX; sy = e.clientY;
    ringTmr = setTimeout(function () {
      if (!down) return;
      ring = document.createElement('div'); ring.id = 'lpRing'; ring.style.left = c.x + 'px'; ring.style.top = c.y + 'px'; ring.style.animationDuration = (HOLD - 200) + 'ms';
      document.body.appendChild(ring);
    }, 200);
    tmr = setTimeout(function () {
      if (!down) return;
      down = false; endRing();
      openMenu(c.x, c.y, map.getCenter());
    }, HOLD);
  }
  function move(e) { if (down && Math.abs(e.clientX - sx) + Math.abs(e.clientY - sy) > MOVE_TOL) cancel(); }

  whenMap(function () {
    var c = map.getContainer();
    c.addEventListener('click', dotTap, true);
    c.addEventListener('pointerdown', start, true);
    window.addEventListener('pointermove', move, true);
    ['pointerup', 'pointercancel'].forEach(function (n) { window.addEventListener(n, function () { if (menu && guard === Infinity) guard = Date.now() + 700; cancel(); }, true); });
    c.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    // la línea de distancia permanece hasta tocar su tacho o activar cualquier otro botón de la app
    document.addEventListener('click', function (e) {
      if (!dline) return;
      var b = e.target && e.target.closest && e.target.closest('button');
      if (b && !b.classList.contains('lp-trash') && !(b.closest && b.closest('#lpMenu') && b.id === 'lpDist')) clearDist();
    }, true);
    map.on('dragstart zoomstart', function () { cancel(); });   // no «movestart»: el mapa siguiendo al GPS cortaría la espera
    // si debajo de la mira hay un POI u otra marca, soltar el dedo no debe abrirla
    window.addEventListener('click', function (e) { if (menu && Date.now() <= guard && e.target && e.target.closest && e.target.closest('#map')) { e.stopPropagation(); e.preventDefault(); } }, true);
    map.on('click', function () { if (menu && Date.now() > guard) closeMenu();  });
    document.addEventListener('pointerdown', function (e) { if (menu && !menu.contains(e.target) && Date.now() > guard && !e.target.closest('#map')) closeMenu(); }, true);
  });
})();

/* v2-443: menú de arriba plegable. Ajustes, Buscar y ubicación siempre a la vista; la flechita despliega capas y Sol y Luna. Se recuerda cómo quedó */
(function () {
  'use strict';
  var top = document.getElementById('stripTop'), btn = document.getElementById('tpMore');
  if (!top || !btn) return;
  var open = false;
  try { open = localStorage.getItem('medidor_top_open') === '1'; } catch (e) {}
  function apply() {
    top.classList.toggle('tcol-closed', !open);
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.setAttribute('aria-label', 'Capas y Sol y Luna: ' + (open ? 'plegar' : 'desplegar'));
  }
  btn.addEventListener('click', function (e) {
    e.stopPropagation(); open = !open;
    try { localStorage.setItem('medidor_top_open', open ? '1' : '0'); } catch (er) {}
    apply();
    if (open) setTimeout(function () { if (overflows()) meas.click(); }, 80);   // si los dos menús desplegados no entran en la pantalla, se pliega el otro
  });
  var meas = document.getElementById('tpMeasure'), low = document.getElementById('stripBottom');
  function measOpen() { return !!meas && meas.getAttribute('aria-expanded') === 'true'; }
  function overflows() { return measOpen() && !document.body.classList.contains('med-focus') && low.getBoundingClientRect().bottom > window.innerHeight - 6; }
  function fit() {   // al desplegar las herramientas, este menú se pliega solo si no entran los dos; al plegarlas, vuelve a como lo habías dejado
    if (measOpen()) { if (open && overflows()) { open = false; apply(); } return; }
    var want = false; try { want = localStorage.getItem('medidor_top_open') === '1'; } catch (e) {}
    if (want !== open) { open = want; apply(); }
  }
  if (meas && low && window.MutationObserver) new MutationObserver(function () { setTimeout(fit, 80); }).observe(meas, { attributes: true, attributeFilter: ['aria-expanded'] });
  apply(); setTimeout(fit, 900);
})();

/* v2-444: la barra de escala (abajo a la izquierda) y el crédito del mapa (abajo a la derecha) se ven solo en Vista con el mapa despejado:
   al medir, consultar, editar, buscar o abrir una lista desaparecen los dos, y vuelven al cerrar el panel. */
(function () {
  'use strict';
  function busy() {
    var b = document.body.classList, mc = document.getElementById('mainControls');
    if (b.contains('med-focus') || b.contains('pop-open') || b.contains('search-open')) return true;
    if (mc && !mc.classList.contains('view-only')) return true;
    if (['savedDrawer', 'poiDrawer', 'ringList', 'planoList', 'freeList'].some(function (id) { var e = document.getElementById(id); return e && !e.classList.contains('hidden'); })) return true;
    // cualquier otro panel apoyado abajo (consultas, ediciones, avisos): se mira qué hay en la franja inferior; si no es el mapa ni los menús de la izquierda, está ocupada
    var m = document.getElementById('map'), W = window.innerWidth, H = window.innerHeight;
    for (var x = 0.2; x < 1; x += 0.2) for (var y = 20; y <= 60; y += 20) {
      var h = document.elementFromPoint(W * x, H - y);
      if (h && h !== document.body && h !== document.documentElement && m && !m.contains(h) && !h.closest('.strip')) return true;
    }
    return false;
  }
  // v2-456: la mira de POI/Anillo está más arriba que la del mapa; al salir, el punto apuntado vuelve al centro (si no, cada entrada y salida corría el mapa)
  var lastAim = null, lastCtr = null;
  function aimBack() {
    var ch = document.getElementById('poiCrosshair'), mc = document.getElementById('mainControls');
    if (!ch || !mc || typeof map === 'undefined' || !map) return;
    if (ch.classList.contains('visible')) { lastAim = poiAimLatLng(); lastCtr = map.getCenter(); return; }
    if (!lastAim || !mc.classList.contains('view-only')) return;
    var a = lastAim, c = map.latLngToContainerPoint(map.getCenter()); lastAim = null;
    if (settings.showMira === false || navPoi || map.latLngToContainerPoint(lastCtr).distanceTo(c) > 2) return;   // el mapa ya fue a otro lado
    map.panBy(map.latLngToContainerPoint(a).subtract(c), { animate: true, duration: 0.3 });
  }
  function place() {
    if (document.hidden) return;
    try { aimBack(); } catch (e) {}
    var hide = busy(), st = document.getElementById('scaleTool'); document.body.classList.toggle('map-busy', hide);
    var tool = !!(st && !st.hidden) || !!(window.MedidorPendientes && window.MedidorPendientes.isOn());
    document.body.classList.toggle('center-tool', tool);   // v2-488: con Escala o Pendientes abiertas, la barra de escala se oculta
    // v2-455: mira del centro del mapa y su tarjeta: solo en Vista con el mapa despejado, sin navegar y sin la regla giratoria (ocupa el mismo lugar)
    document.body.classList.toggle('mira-on', !hide && settings.showMira !== false && !navPoi && !tool);
    try { updateMiraElev(); } catch (e) {}
    if (hide) return;
    var s = document.getElementById('mapScale'), low = document.getElementById('stripBottom');
    if (s && s.classList.contains('on')) {   // si el menú de herramientas desplegado llega hasta abajo, la escala va a su costado
      var r = s.getBoundingClientRect(), q = low ? low.getBoundingClientRect() : null;
      s.style.left = (q && q.height && r.height && q.bottom > r.top - 4 ? Math.round(q.right + 8) : 10) + 'px';
    }
  }
  var gPlace = calmGate(900); setInterval(function () { if (gPlace()) place(); }, 300); window.addEventListener('resize', place); setTimeout(place, 800);
  document.addEventListener('click', function () { setTimeout(place, 0); setTimeout(place, 120); }, true);
})();

/* v2-395: coloca el selector de colores (panal) pegado a su botón y dentro del mismo panel (posición relativa a él), así no se «escapa» si el visor de iOS se desplazó */
window.MVplaceHoney = function (pop, btn) {
  var host = btn.offsetParent || document.body;
  pop.style.position = 'absolute'; pop.style.left = '0px'; pop.style.top = '0px'; pop.style.visibility = 'hidden';
  host.appendChild(pop);
  var b = btn.getBoundingClientRect(), hr = host.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight;
  var wantL = Math.max(8, Math.min(window.innerWidth - pw - 8, b.right - pw)), wantT = b.top - ph - 8; if (wantT < 8) wantT = b.bottom + 8;
  pop.style.left = ((wantL - hr.left) - host.clientLeft + host.scrollLeft) + 'px';
  pop.style.top = ((wantT - hr.top) - host.clientTop + host.scrollTop) + 'px';
  pop.style.visibility = '';
};
/* v2-378: selector de color tipo paleta de pintor (panal de abejas) reutilizable en los paneles de edición */
window.MVpalBtn = function (box, host, first) {
  var old = host.querySelector('.pal-btn'); if (old) old.remove();
  var src = document.getElementById('colorBtn'), btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'pal-btn'; btn.setAttribute('aria-label', 'Elegir color'); btn.setAttribute('aria-haspopup', 'true'); btn.setAttribute('aria-expanded', 'false');
  btn.innerHTML = src ? src.innerHTML : '<i class="cb-dot"></i>';
  if (first) host.insertBefore(btn, host.firstChild); else host.appendChild(btn);
  var pop = null, obs = null;
  function active() { return box.querySelector('.color-swatch.active'); }
  function paintDot() { var a = active(), d = btn.querySelector('.cb-dot'); if (d) d.style.background = a ? a.getAttribute('data-color') : 'transparent'; }
  function close() { if (pop) { pop.remove(); pop = null; } btn.setAttribute('aria-expanded', 'false'); document.removeEventListener('pointerdown', outside, true); }
  function outside(e) { if (pop && !pop.contains(e.target) && !btn.contains(e.target)) close(); }
  function open() {
    close();
    pop = document.createElement('div'); pop.id = 'colorHoney'; pop.setAttribute('role', 'group'); pop.setAttribute('aria-label', 'Colores');
    var sw = Array.prototype.slice.call(box.querySelectorAll('.color-swatch')), rows = [4, 5, 4], k = 0;
    rows.forEach(function (n) {
      var r = document.createElement('div'); r.className = 'hx-row' + (n === 4 ? ' off' : '');
      for (var i = 0; i < n && k < sw.length; i++, k++) {
        (function (o) {
          var hx = document.createElement('button'); hx.type = 'button'; hx.className = 'hx' + (o.classList.contains('active') ? ' active' : '');
          hx.setAttribute('aria-label', o.getAttribute('aria-label') || 'Color'); hx.setAttribute('aria-pressed', o.classList.contains('active') ? 'true' : 'false');
          var c = document.createElement('i'); c.style.background = o.getAttribute('data-color'); hx.appendChild(c);
          hx.onclick = function () { o.click(); close(); paintDot(); };
          r.appendChild(hx);
        })(sw[k]);
      }
      pop.appendChild(r);
    });
    window.MVplaceHoney(pop, btn);
    btn.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', outside, true);
  }
  btn.onclick = function () { if (pop) close(); else open(); };
  if (window.MutationObserver) { obs = new MutationObserver(paintDot); obs.observe(box, { attributes: true, subtree: true, attributeFilter: ['class'] }); }
  paintDot();
  return { btn: btn, remove: function () { close(); if (obs) obs.disconnect(); btn.remove(); } };
};

/* ===== v2-495: fotos de las mediciones. Se van juntando mientras se mide (como al escanear hojas) y después se revisan, se borran, se repiten y se comparten todas juntas: fotos sueltas o un PDF.
   Quedan en el teléfono (IndexedDB) aunque se cierre la app; no viajan en la copia de seguridad ===== */
(function () {
  var $ = function (id) { return document.getElementById(id); }, DBN = 'medidor_fotos_db', MAX = 60;
  var list = [], db = null, dbBad = false, loading = null, redo = null, cur = null, busy = false;
  function open() {
    if (db) return Promise.resolve(db);
    return new Promise(function (ok, no) {
      var r = indexedDB.open(DBN, 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('f', { keyPath: 'id' }); };
      r.onsuccess = function () { db = r.result; db.onversionchange = function () { db.close(); db = null; }; db.onclose = function () { db = null; }; ok(db); };
      r.onerror = r.onblocked = function () { no(r.error || new Error('blocked')); };
    });
  }
  function store(fn) {   // fn(almacén) dentro de una transacción de escritura; si falla, las fotos siguen en memoria y se avisa
    return open().then(function (d) { return new Promise(function (ok, no) { var t = d.transaction('f', 'readwrite'); fn(t.objectStore('f')); t.oncomplete = ok; t.onerror = t.onabort = function () { no(t.error); }; }); })
      .catch(function () { dbBad = true; render(); });
  }
  function item(o) { o.url = URL.createObjectURL(new Blob([o.buf], { type: 'image/jpeg' })); return o; }
  function rec(o) { return { id: o.id, name: o.name, t: o.t, w: o.w, h: o.h, buf: o.buf }; }
  function load() {
    if (loading) return loading;
    loading = open().then(function (d) { return new Promise(function (ok, no) { var q = d.transaction('f').objectStore('f').getAll(); q.onsuccess = function () { ok(q.result || []); }; q.onerror = function () { no(q.error); }; }); })
      .then(function (a) { list = a.filter(function (x) { return !list.some(function (y) { return y.id === x.id; }); }).map(item).concat(list).sort(function (x, y) { return x.id - y.id; }); })
      .catch(function () { dbBad = true; }).then(render);
    return loading;
  }
  /** Suma una foto { name, buf, w, h }; si se estaba repitiendo una, ocupa su lugar. Devuelve el texto del aviso */
  function add(f) {
    var i = redo === null ? -1 : list.findIndex(function (x) { return x.id === redo; }); redo = null;
    if (i < 0 && list.length >= MAX) return 'Máximo ' + MAX + ' fotos';
    var o = item({ id: i < 0 ? Math.max(Date.now(), list.length ? list[list.length - 1].id + 1 : 0) : list[i].id, name: f.name, t: Date.now(), w: f.w, h: f.h, buf: f.buf });
    if (i < 0) list.push(o); else { URL.revokeObjectURL(list[i].url); list[i] = o; }
    store(function (s) { s.put(rec(o)); }); render();
    return i < 0 ? 'Foto ' + list.length + ' lista' : 'Foto ' + (i + 1) + ' repetida';
  }
  function del(o) { list = list.filter(function (x) { return x !== o; }); URL.revokeObjectURL(o.url); store(function (s) { s.delete(o.id); }); }
  function render() {
    var n = list.length, chip = $('slPile'), last = list[n - 1];
    chip.hidden = !n; chip.style.backgroundImage = last ? 'url("' + last.url + '")' : ''; $('slPileN').textContent = n; chip.setAttribute('aria-label', 'Ver las fotos (' + n + ')'); chip.classList.toggle('redo', redo !== null);
    if ($('phModal').hidden) return;
    if (!n) { close(); return; }
    var k = cur ? list.indexOf(cur) : -1; if (k < 0) cur = null;
    $('phTitle').textContent = cur ? 'Foto ' + (k + 1) + ' de ' + n : n === 1 ? '1 foto' : n + ' fotos';
    $('phGrid').hidden = !!cur; $('phOne').hidden = !cur; $('phFootAll').hidden = !!cur; $('phFootOne').hidden = !cur;
    $('phNote').textContent = dbBad ? 'No se pudieron guardar en el teléfono: compartilas antes de cerrar la app.' : 'Quedan guardadas en la app hasta que las borres.';
    $('phShareT').textContent = n === 1 ? 'Compartir foto' : 'Compartir fotos';
    if (cur) { $('phImg').src = cur.url; $('phImg').alt = 'Foto ' + (k + 1); $('phPrev').disabled = k === 0; $('phNext').disabled = k === n - 1; return; }
    var g = $('phGrid'); g.textContent = '';
    list.forEach(function (o, i) {
      var b = document.createElement('button'), im = document.createElement('img'), s = document.createElement('span');
      b.type = 'button'; b.className = 'ph-t'; b.setAttribute('aria-label', 'Ver la foto ' + (i + 1)); im.src = o.url; im.alt = ''; s.textContent = i + 1; b.appendChild(im); b.appendChild(s);
      b.addEventListener('click', function () { cur = o; render(); }); g.appendChild(b);
    });
  }
  function show() { redo = null; cur = null; $('phModal').hidden = false; render(); $('phGrid').scrollTop = 1e6; }
  function close() { $('phModal').hidden = true; cur = null; $('phImg').removeAttribute('src'); }
  function stamp() { var d = new Date(), p = function (n) { return String(n).padStart(2, '0'); }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '_' + p(d.getHours()) + '-' + p(d.getMinutes()); }
  /** PDF con una foto por hoja A4 (el JPG va tal cual, sin perder calidad) */
  function pdf() {
    var parts = [], len = 0, offs = [], enc = function (s) { var a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 255; return a; };
    function put(x) { var a = typeof x === 'string' ? enc(x) : x; parts.push(a); len += a.length; }
    function obj(n, body) { offs[n] = len; put(n + ' 0 obj\n'); [].concat(body).forEach(put); put('\nendobj\n'); }
    var N = list.length, W = 595.28, H = 841.89, M = 28, tot = 3 + 3 * N;
    put('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, '<< /Type /Pages /Count ' + N + ' /Kids [' + list.map(function (_, i) { return (4 + 3 * i) + ' 0 R'; }).join(' ') + '] >>');
    obj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
    list.forEach(function (o, i) {
      var a = 4 + 3 * i, k = Math.min((W - 2 * M) / o.w, (H - 2 * M - 16) / o.h), w = o.w * k, h = o.h * k, x = (W - w) / 2, y = H - M - h;
      var c = 'q ' + w.toFixed(2) + ' 0 0 ' + h.toFixed(2) + ' ' + x.toFixed(2) + ' ' + y.toFixed(2) + ' cm /I Do Q BT /F 9 Tf 0.35 g ' + (W / 2 - 10).toFixed(2) + ' ' + (M - 6) + ' Td (' + (i + 1) + ' / ' + N + ') Tj ET', b = new Uint8Array(o.buf);
      obj(a, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + W + ' ' + H + '] /Resources << /XObject << /I ' + (a + 2) + ' 0 R >> /Font << /F 3 0 R >> >> /Contents ' + (a + 1) + ' 0 R >>');
      obj(a + 1, '<< /Length ' + c.length + ' >>\nstream\n' + c + '\nendstream');
      obj(a + 2, ['<< /Type /XObject /Subtype /Image /Width ' + o.w + ' /Height ' + o.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + b.length + ' >>\nstream\n', b, '\nendstream']);
    });
    var x0 = len; put('xref\n0 ' + (tot + 1) + '\n0000000000 65535 f \n' + offs.slice(1).map(function (o) { return String(o).padStart(10, '0') + ' 00000 n \n'; }).join('') + 'trailer\n<< /Size ' + (tot + 1) + ' /Root 1 0 R >>\nstartxref\n' + x0 + '\n%%EOF\n');
    return new File(parts, 'pendientes_' + stamp() + '.pdf', { type: 'application/pdf' });
  }
  /** Hoja de compartir del teléfono; donde no hay, descarga. Los archivos llegan ya armados: el iPhone exige compartir en el mismo toque */
  async function send(files) {
    if (busy) return; busy = true;
    try {
      if (navigator.share && navigator.canShare && navigator.canShare({ files: files }) && window.matchMedia('(pointer: coarse)').matches) {
        try { await navigator.share({ files: files }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
      }
      for (var i = 0; i < files.length; i++) {
        var a = document.createElement('a'); a.href = URL.createObjectURL(files[i]); a.download = files[i].name; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(URL.revokeObjectURL, 8000, a.href); if (i < files.length - 1) await new Promise(function (r) { setTimeout(r, 350); });
      }
      $('phNote').textContent = files.length > 1 ? 'Fotos en Descargas.' : 'Archivo en Descargas.';
    } finally { busy = false; }
  }
  function step(d) { var k = list.indexOf(cur) + d; if (k >= 0 && k < list.length) { cur = list[k]; render(); } }
  $('slPile').addEventListener('click', function (e) { e.stopPropagation(); show(); });
  $('phX').addEventListener('click', function () { if (cur) { cur = null; render(); } else close(); });
  $('phPrev').addEventListener('click', function () { step(-1); }); $('phNext').addEventListener('click', function () { step(1); });
  $('phDel').addEventListener('click', async function () {
    var o = cur; if (!o || !(await window.confirmDelete('la foto ' + (list.indexOf(o) + 1)))) return;
    var k = list.indexOf(o); if (k < 0) return; del(o); cur = list[Math.min(k, list.length - 1)] || null; render();
  });
  $('phRedo').addEventListener('click', function () { if (!cur) return; var n = list.indexOf(cur) + 1; redo = cur.id; close(); render(); if (window.MedidorPendientes) window.MedidorPendientes.say('Repetí la foto ' + n, 12000); });
  $('phAllDel').addEventListener('click', async function () {
    if (!(await window.confirmDelete(list.length === 1 ? 'la foto' : 'las ' + list.length + ' fotos'))) return;
    list.forEach(function (o) { URL.revokeObjectURL(o.url); }); list = []; store(function (s) { s.clear(); }); render();
  });
  $('phShare').addEventListener('click', function () { send(list.map(function (o, i) { return new File([o.buf], o.name.replace('.jpg', '_' + String(i + 1).padStart(2, '0') + '.jpg'), { type: 'image/jpeg' }); })); });
  $('phPdf').addEventListener('click', function () { send([pdf()]); });
  window.MedidorFotos = { load: load, add: add, list: function () { return list; }, cancelRedo: function () { if (redo !== null) { redo = null; render(); } } };
})();
