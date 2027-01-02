window.MV = window.MV || {}; window.MV.inicio = '2026.12.25-v2-525';   // versión: debe coincidir con app.js (se controla al iniciar)
/* [inicio.js] Arranque (init) y bloqueo de la interfaz. Parte de la lógica principal; se carga en el orden de index.html. */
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
    if (Date.now() - armRotT < 700) return;   // el toque que terminó de girar la manija no cuenta como toque al mapa
    if (selectedVertex >= 0) { deselectVertex(); return; }   // tocar el mapa solo quita la selección
    if (inspectItem || poiEditId) return;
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
    // v2-386: un toque cerca de un punto (pero no justo encima) selecciona ese punto en vez de crear uno nuevo que cruce la figura
    if (canSelectVertex() && points.length && gpsWatchId === null) {
      const cp = map.latLngToContainerPoint(e.latlng); let bi = -1, bd = 1e9;
      points.forEach((p, k) => { const q = map.latLngToContainerPoint(p), d = Math.hypot(q.x - cp.x, q.y - cp.y); if (d < bd) { bd = d; bi = k; } });
      if (bi >= 0 && bd <= 34) { selectVertex(bi); return; }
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
    settings.poiSize = b.dataset.poiSize; saveSettings(); refreshPoiSizeUI(); refreshGotoPreview();   // solo afecta a los POI que crees después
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
    // v2-520: una sola medida para todas las listas. Antes cada panel guardaba la suya y, si se cerraba con el teclado abierto, volvía a abrir corto
    ['poiDrawer', 'savedDrawer', 'freeList', 'ringList', 'planoList', 'fotoList'].forEach(id => { const d = document.getElementById(id); if (d) d.classList.toggle('kb-open', k > 80); });
  };
  if (window.visualViewport) { visualViewport.addEventListener('resize', fitKb); visualViewport.addEventListener('scroll', fitKb); }
  ['focusin', 'focusout'].forEach(ev => document.addEventListener(ev, e => { if (e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) setTimeout(fitKb, 350); }));
  bindSearchClear('poiSearch', 'poiSearchClear', v => { poiFilter = v; }, () => renderPoiList());
  bindSearchClear('savedSearch', 'savedSearchClear', v => { savedFilter = v; }, () => renderSaved());
  const swS = document.getElementById('swScale'); if (swS) swS.onclick = () => setCompassScale(compassScale > 1 ? 1 : 2);
  const swN = document.getElementById('swNorth'); if (swN) swN.onclick = () => setCompassNorth(compassNorth === 'M' ? 'V' : 'M');
  const bdgS = document.getElementById('cmpScaleBadge'); if (bdgS) bdgS.onclick = (e) => { e.stopPropagation(); setCompassScale(compassScale > 1 ? 1 : 2); };
  const ccN = document.getElementById('ccNM'); if (ccN) ccN.onclick = (e) => { e.stopPropagation(); setCompassNorth(compassNorth === 'M' ? 'V' : 'M'); };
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
      toast({ type: 'info', title: 'Grabación en pausa', message: 'Tocá Reanudar para seguir agregando puntos.', duration: 2200 });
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
    withKeptMeta(() => clearActiveMeasurement({ keepDrawing: true }));   // v2-383: el nombre y la nota que escribiste antes del [+] se conservan hasta guardar
    setDrawingActive(true);
    pulseButton('newBtn');
    toast({ type: 'success', title: 'Nueva medición', message: 'Tocá el mapa para agregar puntos.', duration: 2200 });
  };
  // v2-315: edición de una medición guardada — cerrar sin guardar (si no cambió nada, sin preguntar) y achicar el panel
  {
    const em = () => document.getElementById('mainControls');
    const setMin = (on) => { const mc = em(); if (mc) mc.setAttribute('data-em-min', on ? '1' : '0'); const g = document.getElementById('editGrab'); if (g) g.setAttribute('aria-expanded', on ? 'false' : 'true'); try { localStorage.setItem('medidor_em_min', on ? '1' : '0'); } catch (e) {} };
    let v0 = false; try { v0 = localStorage.getItem('medidor_em_min') === '1'; } catch (e) {}
    setMin(v0);
    const g = document.getElementById('editGrab');
    if (g) {
      let y0 = null;
      g.addEventListener('pointerdown', (e) => { y0 = e.clientY; });
      g.addEventListener('pointerup', (e) => {
        const dy = y0 == null ? 0 : e.clientY - y0; y0 = null;
        const isMin = em().getAttribute('data-em-min') === '1';
        if (dy > 14) setMin(true); else if (dy < -14) setMin(false); else setMin(!isMin);
      });
      g.addEventListener('pointercancel', () => { y0 = null; });
    }
    const cl = document.getElementById('editPanelClose');
    if (cl) cl.onclick = async () => {
      if (poiEditId) { endPoiEdit(); return; }
      if (!editingId) {   // v2-322: medición NUEVA — el mismo botón de cerrar vuelve a la columna de modos (Vista)
        const leave = () => { const vb = document.getElementById('viewVerBtn'); if (vb && appView === 'medir') vb.click(); };
        const m = poiMode ? 'poi' : trackMode ? 'track' : (em() && em().getAttribute('data-mode'));
        if (m === 'polygon' || m === 'line') {
          if (points.length) {
            const ok = await confirmToast({ title: '¿Salir sin guardar?', message: 'Se descarta la medición que estás haciendo.', confirmLabel: 'Descartar', danger: true });
            if (!ok) return;
          }
          clearActiveMeasurement({ keepDrawing: false }); try { setDrawingActive(false); } catch (e) {}
          leave(); return;
        }
        if (m === 'poi') {
          if (poiSession.length) {
            const ok = await confirmToast({ title: '¿Salir sin guardar?', message: 'Se descartan los POI colocados ahora.', confirmLabel: 'Descartar', danger: true });
            if (!ok) return;
            clearPoiSession();
          }
          leave(); return;
        }
        const busy = (m === 'track' && trackSession()) || (m === 'free' && window.MedidorRutas && window.MedidorRutas.busy()) || (m === 'plano' && window.MedidorPlanos && window.MedidorPlanos.busy());
        if (busy) { toast({ type: 'info', title: 'Hay algo sin terminar', message: 'Guardalo o descartalo (borrar) antes de salir de la medición.', duration: 3500 }); return; }
        leave(); return;
      }
      const it = saved.find(s => s.id === editingId);
      let changed = false;
      if (it) {
        const ni = document.getElementById('editNameInput'), no = document.getElementById('editNoteInput');
        const op = it.points || [];
        changed = points.length !== op.length || points.some((p, i) => Math.abs(p.lat - op[i].lat) > 1e-9 || Math.abs(p.lng - op[i].lng) > 1e-9)
          || (ni && ni.value.trim() !== (it.name || '').trim()) || (no && no.value.trim() !== (it.note || '').trim())
          || (it.color && themeColor !== it.color);
      }
      if (changed) {
        const ok = await confirmToast({ title: '¿Salir sin guardar?', message: 'Se descartan los cambios hechos en "' + ((it && it.name) || 'la medición') + '".', confirmLabel: 'Descartar', danger: true });
        if (!ok) return;
      }
      clearActiveMeasurement();
      const vb = document.getElementById('viewVerBtn'); if (vb && appView === 'medir') vb.click();
    };
  }
  { const wx = document.getElementById('wipeX'); if (wx) wx.onclick = () => { const v2 = document.getElementById('wipeV2'); const b = document.getElementById(v2 && !v2.classList.contains('hidden') ? 'wipeCancel2' : 'wipeCancel1'); if (b) b.click(); }; }
  [['ringEditX', 'ringEditCancel'], ['saveModalX', 'cancelSaveBtn']].forEach(([x, b]) => { const xe = document.getElementById(x), be = document.getElementById(b); if (xe && be) xe.onclick = () => be.click(); });
  document.getElementById('layerBtn').onclick = cycleLayer;
  document.getElementById('locateBtn').onclick = locateMe;
  document.getElementById('savedBtn').onclick = () => openSaved();
  document.getElementById('poiBtn').onclick = openPoiDrawer;
  document.querySelectorAll('input[name="poiKind"]').forEach(r => r.addEventListener('change', () => refreshGotoPreview('kind')));
  { const ni0 = document.getElementById('editNameInput'); if (ni0) ni0.addEventListener('input', () => refreshGotoPreview('name')); }
  document.getElementById('poiPlaceHeaderBtn').onclick = () => {
    if (!poiMode || !map) return;
    if (!panelPoiHeightOk()) return;
    poiQuick = false;
    pulseButton('poiPlaceHeaderBtn');
    const ll = poiAimLatLng();
    const el = document.getElementById('poiCrosshair');
    const r = el ? el.getBoundingClientRect() : null;
    if (r && r.width) {
      const pin = document.createElement('div');
      pin.className = 'poi-drop';
      const dropKind = poiPanelKind();   // v2-335: cae lo que se está ubicando (pin, cartel E o triángulo)
      const pk = poiK((dropKind === 'hito' || isParkKind(dropKind)) ? 'm' : settings.poiSize);   // v2-398: hito y estacionamiento caen siempre en tamaño medio; el POI clásico, con el tamaño elegido
      const pw = Math.round(22 * pk), ph = Math.round(34 * pk);
      pin.style.left = (r.left + r.width / 2 - pw / 2) + 'px';
      pin.style.top = (r.top + r.height / 2 - ph) + 'px';
      const _fc = safeColor(poiColor, '#f59e0b'), _light = labelLuminance(_fc).lum >= 0.72, _edge = _light ? '#111827' : '#fff', _dot = _light ? '#000' : '#fff';   // colores claros: borde oscuro y punto negro (igual que el POI ya colocado)
      if (isParkKind(dropKind)) {
        const cw = Math.round(30 * pk * (dropKind === 'park' ? CAR_K : 1));
        pin.style.left = (r.left + r.width / 2 - cw / 2) + 'px';
        pin.style.top = (r.top + r.height / 2 - cw / 2) + 'px';
        pin.innerHTML = `<svg viewBox="0 0 30 30" width="${cw}" height="${cw}"><circle cx="15" cy="15" r="13.4" fill="#fff" stroke="#d33a32" stroke-width="3.6"/><path d="M10.6 7.8h9.6v2.9h-6.3v2.9h5.6v2.9h-5.6v3h6.5v2.9h-9.8z" fill="#000"/></svg>`;
      } else if (dropKind === 'hito') {   // hito de altitud: cae el triángulo, con el punto central sobre la coordenada
        const tw = Math.round(28 * pk), fill = '#ffffff';   // v2-398: el hito cae siempre blanco con borde negro
        pin.style.left = (r.left + r.width / 2 - tw / 2) + 'px';
        pin.style.top = (r.top + r.height / 2 - Math.round(tw * 0.61)) + 'px';
        pin.innerHTML = `<svg viewBox="0 0 28 28" width="${tw}" height="${tw}"><path d="M14 2.6 L26 24.6 L2 24.6 Z" fill="${fill}" stroke="#000000" stroke-width="2" stroke-linejoin="round"/></svg>`;
      } else
        pin.innerHTML = `<svg viewBox="0 0 22 34" width="${pw}" height="${ph}"><path d="M11 33.2 C11 33.2 1.4 20.2 1.4 12.4 C1.4 6.4 5.6 1.6 11 1.6 C16.4 1.6 20.6 6.4 20.6 12.4 C20.6 20.2 11 33.2 11 33.2 Z" fill="${safeColor(poiColor, '#f59e0b')}" stroke="${_edge}" stroke-width="${_light ? 2 : 1.6}" stroke-linejoin="round"/><circle cx="11" cy="12.2" r="${_light ? 3.5 : 3.2}" fill="${_dot}"/></svg>`;
      document.body.appendChild(pin);
      setTimeout(() => pin.remove(), 1500);
    }
    setTimeout(() => placePoiFromPanel(ll), 880);
  };
  document.getElementById('poiDoneBtn').onclick = () => {
    if (poiEditId) { savePoiEdit(); return; }
    const quickLeave = poiQuick && poiSession.length === 1;   // viene de la búsqueda: al guardar se vuelve a Vista
    if (!poiMode || !poiSession.length) return;
    // Disquete: guarda todos los POI ubicados en la sesión (1 o varios) y libera las demás herramientas
    const n = commitPoiSession();
    if (quickLeave) { poiQuick = false; toast({ type: 'success', title: 'POI guardado', duration: 2000 }); const vb = document.getElementById('viewVerBtn'); if (vb && appView === 'medir') vb.click(); return; }
    toast({ type: 'success', title: n === 1 ? 'POI guardado' : n + ' POI guardados', message: 'Podés ubicar otros o elegir otra herramienta.', duration: 2000 });
  };
  map.on('move', updatePoiCenterCoords);
  map.on('move zoom moveend', updateMapScale); updateMapScale();
  map.on('zoom', updatePoiCenterCoords);
document.getElementById('closePoiBtn').onclick = (e) => { e.preventDefault(); e.stopPropagation(); document.getElementById('poiDrawer').classList.add('hidden'); if (window.reopenFolder) window.reopenFolder(); };
  document.getElementById('poiDrawer').onclick = (e) => { if (e.target.id === 'poiDrawer') { document.getElementById('poiDrawer').classList.add('hidden'); } };
  const poiPanel = document.getElementById('poiDrawerPanel');
  if (poiPanel) poiPanel.onclick = (e) => e.stopPropagation();
  document.getElementById('closeSavedBtn').onclick = (e) => { e.preventDefault(); e.stopPropagation(); document.getElementById('savedDrawer').classList.add('hidden'); if (window.reopenFolder) window.reopenFolder(); };
  document.getElementById('savedDrawer').onclick = (e) => { if (e.target.id === 'savedDrawer') { document.getElementById('savedDrawer').classList.add('hidden'); } };
  const savedPanel = document.getElementById('savedDrawerPanel');
  if (savedPanel) savedPanel.onclick = (e) => e.stopPropagation();
  document.getElementById('cancelSaveBtn').onclick = () => { window.MedidorSaveHook = null; hideSaveColorRow(); document.getElementById('saveModal').classList.add('hidden'); };
  document.getElementById('confirmSaveBtn').onclick = confirmSave;
  document.getElementById('editNoteInput').addEventListener('input', growEditNote);

  {   // v2-336: textos automáticos ya seleccionados para editarlos de una; mira que sube si el panel crece
    const mc = document.getElementById('mainControls');
    const ni = document.getElementById('editNameInput'), rh = document.getElementById('editPoiRefH');
    const selAuto = (el, test) => {   // iOS coloca el cursor después de tocar: se vuelve a seleccionar todo mientras no se haya escrito nada
      let t0 = 0, fresh = false;
      const go = () => { if (fresh && document.activeElement === el && test()) { try { el.setSelectionRange(0, el.value.length); } catch (e) {} } };
      el.addEventListener('focus', () => { t0 = Date.now(); fresh = true; [0, 40, 120, 260].forEach(ms => setTimeout(go, ms)); });
      el.addEventListener('input', () => { fresh = false; });
      el.addEventListener('blur', () => { fresh = false; });
      document.addEventListener('selectionchange', () => { if (fresh && document.activeElement === el && Date.now() - t0 < 700 && el.selectionStart === el.selectionEnd) go(); });
    };
    if (ni) selAuto(ni, () => mc.getAttribute('data-mode') === 'poi' && (ni.value.trim() === poiAutoTxt || /^(POI|Hito de altitud) \d+$/.test(ni.value.trim()) || PARK_AUTO.includes(ni.value.trim())));
    if (rh) selAuto(rh, () => true);
    ['ringRadius', 'ringEditRadius', 'setDecl'].forEach(id => { const e = document.getElementById(id); if (e) selAuto(e, () => true); });   // v2-353: al tocar, el valor queda seleccionado para reemplazarlo
    const bt = document.getElementById('bottomToolbar'), cr = document.getElementById('poiCrosshair');
    const fitAim = () => {
      if (!bt || !cr || !cr.offsetParent) return;
      const par = cr.offsetParent.getBoundingClientRect(), r = bt.getBoundingClientRect();
      let up = 0;
      if (r.height > 0 && getComputedStyle(bt).display !== 'none') {
        const base = par.height * 0.46, need = (base + 96) - (r.top - par.top - 8);
        up = Math.max(0, Math.min(need, Math.max(0, base - 110)));
      }
      document.documentElement.style.setProperty('--aim-up', Math.round(up) + 'px');
      try { updatePoiCenterCoords(); } catch (e) {}
    };
    if (bt && window.ResizeObserver) new ResizeObserver(fitAim).observe(bt);
    window.addEventListener('resize', fitAim);
    if (mc) new MutationObserver(() => setTimeout(fitAim, 0)).observe(mc, { attributes: true });
    window._fitAim = fitAim;
  }
  {   // v2-331: casillas excluyentes (POI · Vehículo estacionado aquí · Estacionamiento · Hito); al elegir una se escribe sola la descripción en el nombre
    const ids = ['editPoiPoi', 'editPoiPark', 'editPoiLot', 'editPoiHito'], boxes = ids.map(id => document.getElementById(id));
    if (boxes.every(Boolean)) boxes.forEach((c, n) => { c.onchange = () => {
      boxes.forEach((o, m) => { o.checked = (m === n) ? (c.checked || true) : false; });
      poiPanelAutoName();
      if (n === 3) { const h = document.getElementById('editPoiRefH'); if (h) setTimeout(() => { h.focus(); h.select(); }, 30); }
    }; });
  }
  document.getElementById('editNoteBtn').onclick = () => {
    const box = document.getElementById('editMeta'), no = document.getElementById('editNoteInput');
    const open = !box.classList.contains('note-open');
    setNoteOpen(open); if (open && no) no.focus();
  };
  document.getElementById('editNameClr').onclick = (e) => { e.preventDefault(); const i = document.getElementById('editNameInput'); i.value = ''; i.focus(); };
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
  // Panel de grabación: el candado bloquea/desbloquea todos sus botones (un toque sin querer no cambia la distancia ni detiene nada)
  window.setRecLock = function (on, silent) {
    const mc = document.getElementById('mainControls'), b = document.getElementById('recLockBtn');
    if (!mc || !b) return;
    on = !!on; if (mc.classList.contains('rec-locked') === on) return;
    mc.classList.toggle('rec-locked', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.querySelector('.rl-t').textContent = on ? 'Bloqueado' : 'Bloquear';
    b.setAttribute('aria-label', on ? 'Desbloquear los botones del panel de grabación' : 'Bloquear los botones del panel de grabación');
    if (!silent) toast({ type: 'info', title: on ? 'Panel bloqueado' : 'Panel desbloqueado', message: on ? 'Tocá el candado para desbloquear.' : 'Los botones vuelven a funcionar.', duration: 1800 });
  };
  document.getElementById('recLockBtn').onclick = () => setRecLock(!document.getElementById('mainControls').classList.contains('rec-locked'));
  document.getElementById('actionCol').addEventListener('pointerdown', (e) => {   // tocar el panel bloqueado hace latir el candado
    const mc = document.getElementById('mainControls');
    if (!mc.classList.contains('rec-locked')) return;
    const b = document.getElementById('recLockBtn'); b.classList.remove('pulse'); void b.offsetWidth; b.classList.add('pulse');
  });
  document.getElementById('exportBtn').onclick = exportBackup;
  document.getElementById('exportFullBtn').onclick = () => exportBackup({ full: true });
  [['importFullInput', 'full'], ['importPartsInput', 'parts'], ['importDxfInput', 'dxf'], ['importPlanosInput', 'planos'], ['importFotosInput', 'fotos']].forEach(([id, k]) => { document.getElementById(id).onchange = importFrom(k); });
  document.querySelectorAll('.bk-fmt').forEach(b => b.onclick = () => setBackupFmt(b.dataset.fmt));
  document.querySelectorAll('.north-pick').forEach(b => b.onclick = () => setCompassNorth(b.dataset.north));
  syncNorthUI();
  document.querySelectorAll('.lbl-pick').forEach(b => b.onclick = () => setLabelMode(b.dataset.lbl));
  document.querySelectorAll('.follow-pick').forEach(b => b.onclick = () => setFollowGps(b.dataset.follow === '1'));
  syncFollowUI();
  syncLabelUI();
  document.querySelectorAll('#folderMenu .fm-eye').forEach(e => {
    const toggle = (ev) => { ev.stopPropagation(); ev.preventDefault(); toggleKindEye(e.dataset.kind); };
    e.onclick = toggle;
    e.onkeydown = (ev) => { if (ev.key === 'Enter' || ev.key === ' ') toggle(ev); };
  });
  syncKindEyes();
  { const ep = document.getElementById('exportPlanosBtn'); if (ep) ep.onclick = exportPlanos; }
  document.getElementById('exportFotosBtn').onclick = exportFotos;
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
        refreshGotoPreview();
      } else {
        themeColor = btn.dataset.color;
        poiColor = btn.dataset.color;
        document.documentElement.style.setProperty('--theme-color', themeColor);
        applyLabelTint(themeColor);
        if (poiEditId) refreshGotoPreview(); else redraw();   // v2-424: editando un POI se ve el color al instante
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
      toast({ type: 'info', title: 'No se pudo leer el portapapeles', message: 'Permití «Pegar» cuando el ' + byOS('iPhone', 'teléfono') + ' lo pregunte, o pegá a mano en el campo.', duration: 3000 });
      return;
    }
    t = t.trim();
    if (!t || !parseSearchCoords(t)) {
      toast({ type: 'info', title: 'Sin coordenadas', message: 'Lo copiado no parece una coordenada.', duration: 2200 });
      return;
    }
    searchInput.value = t.slice(0, 200);
    clearBtn.classList.remove('hidden'); pasteBtn.classList.add('hidden'); setTyping(true);
    showCoordResult(parseSearchCoords(t));
  };
  let searchTimer = null;
  searchInput.oninput = () => {
    const q = searchInput.value.trim();
    clearBtn.classList.toggle('hidden', !q);
    pasteBtn.classList.toggle('hidden', !!q); setTyping(!!q);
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
    clearGotoMarker();
    showSearchHist();   // v2-416: vuelven los rubros y el historial
    searchInput.focus();   // queda listo para escribir
  };
  // v2-386: tocar fuera del buscador ya no cierra la lista (se cierra con su botón cerrar o con el botón Buscar)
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
    ['base', 'inicio', 'medir', 'brujula', 'mapa', 'buscar', 'pois', 'guardado', 'datos', 'altitud', 'gps', 'tiras', 'pendientes', 'solluna', 'rutas', 'anillos', 'tarjetas', 'planos', 'informe'].forEach(n => { if (!window.MV || window.MV[n] !== APP_VERSION) bad.push(n + '.js'); });
    if (bad.length) {
      toast({ type: 'warning', title: 'Actualización incompleta', message: `Falta actualizar ${bad.join(' y ')} (la app es ${APP_VERSION}). Subí todos los archivos de la app juntos y recargá.`, duration: 15000 });
    }
  } catch (e) {}
}

/** Al editar una medición guardada, el título del panel dice «Editar …» y el nombre de la medición (en vez de «Medir …») */
let editMetaFor = null;
/** Nombre y nota se editan en el propio panel de acciones: se cargan al empezar a editar una medición guardada */
function fillEditMeta() {
  const ni = document.getElementById('editNameInput'), no = document.getElementById('editNoteInput');
  if (!ni || !no) return;
  if (!editingId) { if (editMetaFor !== null) resetEditMeta(); return; }   // medición nueva: los campos arrancan vacíos (y se conservan mientras se escribe)
  if (editMetaFor === editingId) return;
  const it = saved.find(s => s.id === editingId); if (!it) return;
  editMetaFor = editingId; ni.value = it.name || ''; no.value = it.note || '';
  setNoteOpen(!!no.value);
  growEditNote();
}
/** v2-383: ejecuta fn (que limpia la medición) pero devuelve al panel el nombre y la nota que ya habías escrito */
function withKeptMeta(fn) {
  const ni = document.getElementById('editNameInput'), no = document.getElementById('editNoteInput');
  const nm = ni ? ni.value : '', nt = no ? no.value : '';
  try { fn(); } finally {
    if (ni && nm) ni.value = nm;
    if (no && nt) { no.value = nt; try { setNoteOpen(true); growEditNote(); } catch (e) {} }
  }
}
/** Vacía nombre y nota del panel (al empezar o terminar una medición) */
function resetEditMeta() {
  const ni = document.getElementById('editNameInput'), no = document.getElementById('editNoteInput');
  { const sp = document.getElementById('editSimplify'); if (sp) sp.checked = false; }
  editMetaFor = null; if (ni) ni.value = ''; if (no) { no.value = ''; growEditNote(); } setNoteOpen(false);
  ['editPoiPark', 'editPoiLot', 'editPoiHito'].forEach(id => { const c = document.getElementById(id); if (c) c.checked = false; }); const pc = document.getElementById('editPoiPoi'); if (pc) pc.checked = true; const rh = document.getElementById('editPoiRefH'); if (rh) rh.value = '0';
  try { poiPanelAutoName(true); } catch (e) {}
}
/** v2-327: la nota (Obs) queda plegada: se abre con el botón del bloc de notas, o sola si ya tiene texto */
function setNoteOpen(on) {
  const box = document.getElementById('editMeta'), btn = document.getElementById('editNoteBtn'), no = document.getElementById('editNoteInput');
  if (box) box.classList.toggle('note-open', !!on);
  if (btn) { btn.setAttribute('aria-expanded', on ? 'true' : 'false'); btn.setAttribute('aria-label', on ? 'Ocultar la nota' : 'Agregar una nota'); }
  if (on && no) growEditNote();
}
function growEditNote() { const no = document.getElementById('editNoteInput'); if (!no) return; no.style.height = 'auto'; no.style.height = Math.min(no.scrollHeight, 86) + 'px'; }
function syncEditTitle() {
  const mc = document.getElementById('mainControls'), pt = document.getElementById('panelTitle');
  if (!mc || !pt) return;
  const it = editingId ? saved.find(s => s.id === editingId) : null;
  if (it) { mc.setAttribute('data-editing', '1'); pt.setAttribute('data-edit-name', it.name || ''); }
  else { mc.removeAttribute('data-editing'); pt.removeAttribute('data-edit-name'); }
}
function updateSaveBtnLabel() {
  syncEditTitle();
  fillEditMeta();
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


/* ---- Aviso legal: se muestra al abrir la app la primera vez y cada vez que cambia su texto (LEGAL_VER) ---- */
(function () {
  const LEGAL_VER = '1', KEY = 'medidor_aviso_legal';
  const modal = document.getElementById('legalModal'); if (!modal) return;
  let ok = ''; try { ok = localStorage.getItem(KEY) || ''; } catch (e) {}
  const close = () => { modal.classList.add('hidden'); try { localStorage.setItem(KEY, LEGAL_VER); } catch (e) {} };
  document.getElementById('legalOk').onclick = close;
  document.getElementById('legalMore').onclick = () => {
    close();
    const sm = document.getElementById('settingsModal'); if (sm) sm.classList.remove('hidden');
    const d = document.querySelector('#settingsModal .set-legal'); if (d) { const ac = d.closest('.set-acc'); if (ac) ac.open = true; d.open = true; setTimeout(() => d.scrollIntoView({ block: 'start' }), 80); }
  };
  if (ok !== LEGAL_VER) setTimeout(() => modal.classList.remove('hidden'), 500);
})();

/** v2-331: texto automático del nombre según la casilla elegida en el panel de POI (no pisa lo que escribiste vos) */
let poiAutoTxt = '';
function poiPanelKind() { const g = (id) => document.getElementById(id); return g('editPoiHito') && g('editPoiHito').checked ? 'hito' : (g('editPoiPark') && g('editPoiPark').checked ? 'park' : (g('editPoiLot') && g('editPoiLot').checked ? 'lot' : 'poi')); }
const isParkKind = (k) => k === 'park' || k === 'lot';   // v2-450: 'park' = tu vehículo · 'lot' = un estacionamiento
const PARK_AUTO = ['Vehículo estacionado aquí', 'Estacionamiento'];
function poiAutoText(kind) { return kind === 'hito' ? nextName('Hito de altitud', typeof pois !== 'undefined' ? pois.filter(q => typeof q.ref === 'number') : []) : kind === 'park' ? PARK_AUTO[0] : kind === 'lot' ? PARK_AUTO[1] : nextName('POI', typeof pois !== 'undefined' ? pois.filter(q => typeof q.ref !== 'number') : []); }
function poiPanelAutoName(force) {
  const mc = document.getElementById('mainControls'), ni = document.getElementById('editNameInput');
  if (!mc || !ni || mc.getAttribute('data-mode') !== 'poi') { poiAutoTxt = ''; return; }
  const cur = ni.value.trim();
  if (force || !cur || cur === poiAutoTxt || PARK_AUTO.includes(cur) || /^(POI|Hito de altitud) \d+$/.test(cur)) { poiAutoTxt = poiAutoText(poiPanelKind()); ni.value = poiAutoTxt; }
}


/* v2-387: el campo de nombre muestra, como sugerencia, el nombre que recibirá la medición al guardarla (como en POI) */
function syncNamePlaceholder() {
  try {
    const ni = document.getElementById('editNameInput'), mc = document.getElementById('mainControls');
    if (!ni || !mc) return;
    const m = mc.getAttribute('data-mode');
    let ph = 'Nombre';
    if (!editingId && !poiEditId) {
      if (m === 'polygon' || m === 'line') ph = nextSavedName(m);
      else if (m === 'track') ph = nextSavedName('track');
      else if (m === 'free' && window.MedidorRutas && window.MedidorRutas.defaultName) ph = window.MedidorRutas.defaultName();
      else if (m === 'ring' && window.MedidorAnillos && window.MedidorAnillos.defaultName) ph = window.MedidorAnillos.defaultName();
    }
    if (ni.placeholder !== ph) ni.placeholder = ph;
  } catch (e) {}
}
{ const gate = calmGate(2000); setInterval(() => { if (!document.hidden && gate()) syncNamePlaceholder(); }, 500); }

/* ===== v2-521: Android ===== */
/* Instalar: Chrome y otros navegadores avisan cuando la app se puede instalar; recién ahí se muestra el botón en Ajustes. El iPhone no lo ofrece (ahí es Compartir → Agregar a inicio) */
{
  let ask = null; const b = document.getElementById('installBtn');
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); ask = e; if (b) b.hidden = false; });
  window.addEventListener('appinstalled', () => { ask = null; if (b) b.hidden = true; });
  if (b) b.onclick = async () => { if (!ask) return; const a = ask; ask = null; b.hidden = true; try { await a.prompt(); } catch (e) {} };
}
if (IS_ANDROID) {
  // el selector de archivos de Android no conoce .gpx, .kml ni .geojson y los muestra en gris: se dejan elegir todos y la app revisa el contenido al importar
  ['importFullInput', 'importPartsInput', 'importPlanosInput', 'importFotosInput'].forEach(id => { const i = document.getElementById(id); if (i) i.removeAttribute('accept'); });
  /* Botón Atrás: cierra lo que esté adelante, de a una cosa por vez, y desde el mapa avisa antes de salir.
     El navegador solo cuenta los pasos del historial que se agregan con un toque de la persona: después de cada toque se agregan tantos como cosas haya abiertas, más uno. */
  const vis = el => { if (!el || el.hidden || el.disabled) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  const shown = id => { const e = document.getElementById(id); return !!e && vis(e) && !e.classList.contains('hidden'); };
  const front = el => { const r = el.getBoundingClientRect(), h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!h && (h === el || el.contains(h)); };
  const tools = () => [window.MedidorPendientes && MedidorPendientes.isOn() && 'modeSlopeBtn', document.getElementById('modeScaleBtn').classList.contains('st-on') && 'modeScaleBtn'].filter(Boolean);
  const closers = () => [...document.querySelectorAll('.x-close')].filter(vis);
  const depth = () => (history.state && history.state.mv) || 0;
  const arm = () => { const need = Math.min(8, 1 + closers().length + document.querySelectorAll('.sel-on').length + tools().length + (appView === 'medir' ? 1 : 0)); for (let d = depth(); d < need; d++) history.pushState({ mv: d + 1 }, ''); };
  document.addEventListener('click', () => setTimeout(arm, 350), true);
  /** Cierra lo que está adelante. Devuelve false si no había nada abierto */
  const backStep = () => {
    const act = [...document.querySelectorAll('#toastContainer .toast-act:not(.leaving)')].pop();
    if (act) { const x = act.querySelector('.toast-xc') || [...act.querySelectorAll('.toast-btn')].find(b => /^(entendido|está bien|más tarde|ahora no|cerrar|no)$/i.test(b.textContent.trim())); if (x) x.click(); return true; }   // si el aviso pide elegir, se queda
    if (shown('legalModal') || shown('draftModal')) return true;   // hay que responder
    const sel = [...document.querySelectorAll('.sel-on .sel-head [data-a="no"]')].find(vis); if (sel && front(sel)) { sel.click(); return true; }
    const x = closers().filter(front).pop(); if (x) { x.click(); return true; }
    const t = tools()[0]; if (t) { document.getElementById(t).click(); return true; }
    if (appView === 'medir') { document.getElementById('viewVerBtn').click(); return true; }   // con algo sin guardar, la app avisa y no sale
    return false;
  };
  let flush = false;
  window.addEventListener('popstate', () => {
    if (flush) { flush = false; return; }
    const d = depth(), did = backStep();
    if (did) { if (!d) history.pushState({ mv: 1 }, ''); return; }
    if (gpsWatchId !== null) { if (!d) history.pushState({ mv: 1 }, ''); toast({ type: 'warning', title: 'Grabación en curso', duration: 2500 }); return; }
    toast({ type: 'info', title: 'Tocá Atrás otra vez para salir', duration: 2500 });
    if (d) { flush = true; history.go(-d); }   // el próximo Atrás sale
  });
}
