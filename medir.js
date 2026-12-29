window.MV = window.MV || {}; window.MV.medir = '2026.12.25-v2-490';   // versión: debe coincidir con app.js (se controla al iniciar)
/* [medir.js] Arrastre, etiquetas, rumbos, historial, puntos, dibujo, tarjeta de medidas, capas guardadas. Parte de la lógica principal; se carga en el orden de index.html. */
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
  try { updateEndBadges(); } catch (e) {}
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
// v2-315: la manija se puede girar 360° alrededor del punto (armAng: 0 = abajo del punto, en radianes) para ubicarla donde no estorbe
let armRotT = 0, armAng = 0, armArrows = null, rotating = false, rotDelta = 0, rotMoved = false, rotStart = null;
try { const a = parseFloat(localStorage.getItem('medidor_arm_ang')); if (isFinite(a)) armAng = a; } catch (e) {}
function armDir() { return { dx: Math.sin(armAng), dy: Math.cos(armAng) }; }
function armPos(i) { const mp = map.latLngToContainerPoint(points[i == null ? dragIndex : i]); const d = armDir(); return { x: mp.x + OFFSET * d.dx, y: mp.y + OFFSET * d.dy, mx: mp.x, my: mp.y }; }
/** v2-318: perillita cream pegada al aro, con una flechita circular: tirando de ella se gira la manija alrededor del punto */
const KNOB_D = 42, KNOB_HIT = 19;   // px: distancia del centro de la manija a la perillita, y radio de toque
function armArrowsIcon() {
  return L.divIcon({ className: 'arm-knob', html: '<svg viewBox="0 0 30 30" width="30" height="30" fill="none" aria-hidden="true"><circle cx="15" cy="15" r="14" fill="#f5e6c8" stroke="#d97706" stroke-width="2"/><g stroke="#000" stroke-linecap="round" stroke-linejoin="round"><path d="M11.25 21.5 A7.5 7.5 0 1 1 18.75 21.5" stroke-width="2.4"/><path d="M20.6 24.1 L15.6 23.3 L17.4 18.6 Z" fill="#000" stroke-width="1"/><path d="M9.4 24.1 L14.4 23.3 L12.6 18.6 Z" fill="#000" stroke-width="1"/></g></svg>', iconSize: [30, 30], iconAnchor: [15, 15] });
}
function rotateArm(clientX, clientY) {
  if (dragIndex < 0 || !points[dragIndex]) return;
  const rect = map.getContainer().getBoundingClientRect();
  const x = clientX - rect.left, y = clientY - rect.top, v = map.latLngToContainerPoint(points[dragIndex]);
  if (Math.hypot(x - v.x, y - v.y) < 10) return;
  armAng = Math.atan2(x - v.x, y - v.y) + rotDelta;
  showArmHandle(dragIndex);
}
/** Cuerda punteada recortada: empieza al borde del botón del punto (≈23 px) y termina al borde del aro de la manija (ARM_R), sin entrar en ellos */
function guideEnds(pt, hl) {
  try {
    const a = map.latLngToContainerPoint(pt), b = map.latLngToContainerPoint(hl), d = Math.hypot(b.x - a.x, b.y - a.y);
    const t0 = 23, t1 = ARM_R - 3;
    if (d <= t0 + t1 + 2) return [hl, hl];   // demasiado cerca: no se dibuja
    const ux = (b.x - a.x) / d, uy = (b.y - a.y) / d;
    return [map.containerPointToLatLng(L.point(a.x + ux * t0, a.y + uy * t0)), map.containerPointToLatLng(L.point(b.x - ux * t1, b.y - uy * t1))];
  } catch (e) { return [pt, hl]; }
}
function showArmHandle(idx) {
  if (idx == null) idx = dragIndex;
  if (idx < 0 || !points[idx]) return;
  const h = armPos(idx), hl = map.containerPointToLatLng(L.point(h.x, h.y));
  if (!armRing) armRing = L.circleMarker(hl, { radius: 27, color: themeColor, weight: 2.5, opacity: 0.95, fillColor: themeColor, fillOpacity: 0.18, dashArray: '4,4', interactive: false, pane: 'armPane' }).addTo(map);
  else armRing.setLatLng(hl);
  if (!guideLine) guideLine = L.polyline(guideEnds(points[idx], hl), { color: themeColor, weight: 1.5, opacity: 0.55, dashArray: '3,3', interactive: false, pane: 'armPane' }).addTo(map);
  else guideLine.setLatLngs(guideEnds(points[idx], hl));
  if (!touchDot) touchDot = L.marker(hl, { icon: touchIcon, interactive: false, pane: 'armPane' }).addTo(map);
  else touchDot.setLatLng(hl);
  if (!dragging || rotating) {
    const kd = armDir(), kl = map.containerPointToLatLng(L.point(h.x + KNOB_D * kd.dx, h.y + KNOB_D * kd.dy));
    if (!armArrows) armArrows = L.marker(kl, { icon: armArrowsIcon(), interactive: false, pane: 'armPane', keyboard: false }).addTo(map);
    else armArrows.setLatLng(kl);
  }
}
/** Empieza el arrastre: el aro de la manija se queda (acompaña al punto); solo se va la etiqueta */
function holdArmRing() { dragArmed = false; if (armArrows) { map.removeLayer(armArrows); armArrows = null; } if (armLabel) { map.removeLayer(armLabel); armLabel = null; } }
function clearArmHandle() { dragArmed = false; if (armArrows) { map.removeLayer(armArrows); armArrows = null; } if (armRing) { map.removeLayer(armRing); armRing = null; } if (armLabel) { map.removeLayer(armLabel); armLabel = null; } }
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
    if (dragging) { if ((fromHandle || rotating) && e.type === 'touchstart') e.preventDefault(); return; }   // mismo toque: corta el mouse emulado
    if (selectedVertex < 0 || !points[selectedVertex] || !canSelectVertex()) return;
    const t = e.touches ? e.touches[0] : e;
    if (!t || t.clientX == null) return;
    const rect = map.getContainer().getBoundingClientRect();
    const x = t.clientX - rect.left, y = t.clientY - rect.top;
    const h = armPos(selectedVertex);
    const dh = Math.hypot(x - h.x, y - h.y);
    const kd0 = armDir(), onKnob = Math.hypot(x - (h.x + KNOB_D * kd0.dx), y - (h.y + KNOB_D * kd0.dy)) <= KNOB_HIT;   // perillita de giro
    if (!onKnob && dh > ARM_R + 12) return;
    const onRing = dh <= ARM_R;   // dentro del aro siempre se tira del punto, aunque haya puntos debajo
    // otro punto más cerca del dedo que la manija: ese toque es para el punto, no para la manija
    for (let i = 0; i < points.length && !onRing && !onKnob; i++) { if (i === selectedVertex) continue; const q = map.latLngToContainerPoint(points[i]); const dv = Math.hypot(x - q.x, y - q.y); if (dv < 24 && dv < dh) return; }
    e.preventDefault(); e.stopPropagation(); if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    if (onKnob) {   // perillita: GIRAR la manija alrededor del punto (el punto no se mueve)
      dragIndex = selectedVertex; dragging = true; rotating = true; fromHandle = false;
      rotDelta = armAng - Math.atan2(x - h.mx, y - h.my);
      // arrastrando la perillita la manija sigue al dedo (sin giros por toques)
      rotMoved = false; rotStart = { x, y };
      if (armRing) armRing.setStyle({ weight: 4.5, fillOpacity: 0.3 });
      map.dragging.disable(); map.touchZoom.disable(); map.doubleClickZoom.disable(); map.scrollWheelZoom.disable();
      try { navigator.vibrate && navigator.vibrate(8); } catch (er) {}
      return;
    }
    dragIndex = selectedVertex;
    dragOrig = L.latLng(points[dragIndex].lat, points[dragIndex].lng);
    dragT0 = performance.now(); dragTravel = 0; dragClient0 = { x: t.clientX, y: t.clientY };
    dragging = true; dragArmed = false; fromHandle = true;
    document.body.classList.add('is-dragging');
    map.dragging.disable(); map.touchZoom.disable(); map.doubleClickZoom.disable(); map.scrollWheelZoom.disable();
    if (markers[dragIndex]) markers[dragIndex].setIcon(vertexIcon(true));
    try { updateEndBadges(); } catch (e) {}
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
  const ad = armDir(); const finger = map.containerPointToLatLng(L.point(tp.x + OFFSET * ad.dx, tp.y + OFFSET * ad.dy));
  if (!guideLine) {
    guideLine = L.polyline(guideEnds(targetLatLng, finger), { color: themeColor, weight: 1.5, opacity: 0.45, dashArray: '3,3', interactive: false }).addTo(map);
  } else {
    guideLine.setLatLngs(guideEnds(targetLatLng, finger));
    guideLine.setStyle({ color: themeColor });
  }
  if (!touchDot) touchDot = L.marker(finger, { icon: touchIcon, interactive: false, pane: 'armPane' }).addTo(map);
  else touchDot.setLatLng(finger);
  if (armRing) armRing.setLatLng(finger);   // el aro de la manija sigue visible durante el arrastre
}
function onPointerMove(e) { if (!dragging) return; e.preventDefault(); moveVertex(e.clientX, e.clientY); }
function onTouchMove(e) { if (!dragging || !e.touches.length) return; e.preventDefault(); moveVertex(e.touches[0].clientX, e.touches[0].clientY); }
function moveVertex(clientX, clientY) {
  if (rotating) {
    if (!rotMoved && rotStart) {
      const r0 = map.getContainer().getBoundingClientRect();
      if (Math.hypot(clientX - r0.left - rotStart.x, clientY - r0.top - rotStart.y) < 8) return;
      rotMoved = true;
    }
    rotateArm(clientX, clientY); return;
  }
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
  if (rotating) {   // terminó de girar la manija: se guarda el ángulo y todo queda como estaba
    if (armRing) armRing.setStyle({ weight: 2.5, fillOpacity: 0.18 });
    rotating = false; dragging = false; dragIndex = -1; armRotT = Date.now();
    map.dragging.enable(); map.touchZoom.enable(); map.doubleClickZoom.enable(); map.scrollWheelZoom.enable();
    try { localStorage.setItem('medidor_arm_ang', String(armAng)); } catch (e) {}
    updatePinnedHandle();
    return;
  }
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
      icon: L.divIcon({ className: 'dist-label-fixed', html: `<span style="font-size:${(11 * liveK()).toFixed(1)}px">${fmtSideLen(a.distanceTo(b))}</span>`, iconSize: [Math.round(70 * liveK()), Math.round(22 * liveK())], iconAnchor: [Math.round(35 * liveK()), Math.round(11 * liveK())] }),
      interactive: false, zIndexOffset: 900
    }).addTo(map));
  }
  segments.forEach(([i, j]) => {
    const a = points[i], b = points[j];
    const dist = a.distanceTo(b);
    const distTxt = fmtSideLen(dist);
    let html = distTxt;
    let iconW = Math.round(70 * liveK()), iconH = Math.round(22 * liveK());
    html = `<span style="font-size:${(12 * liveK()).toFixed(1)}px">${distTxt}</span>`;   // mismo tamaño que el ángulo en edición (fijos 11, vivo 12)
    if (mode === 'line') {
      const brg = trueBearing(a, b);
      const decl = magneticDeclination((a.lat + b.lat) / 2, (a.lng + b.lng) / 2);
      const mag = magneticBearing(brg, decl);
      const brgShown = compassNorth === 'M' ? mag : brg;    // el norte elegido en Ajustes
      html = `<span style="line-height:1.2;display:block;text-align:center"><span style="font-size:${(12 * liveK()).toFixed(1)}px">${distTxt}</span><br><span style="font-size:${(13 * liveK()).toFixed(1)}px;color:#fbbf24;font-weight:800">${brg0(brgShown)}° ${compassNorth === 'M' ? 'M' : 'V'}</span></span>`;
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
    try { syncPoiPlaceBtn(); } catch (e) {}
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
  try { updateEndBadges(); } catch (e) {}
}

// ========== DRAW ==========
// Distancia: «A» (inicio, bordó) y «B» (final, azul oscuro), como en la ruta a mano alzada; se ocultan si ese punto se arrastra o está seleccionado
const LINE_A_COL = '#800020', LINE_B_COL = '#1e40af';
let endBadges = [];
function lineBadgeMarker(ll, txt, fill) {
  return L.marker(ll, { icon: L.divIcon({ className: 'free-arrow', html: '<div class="free-ab" style="background:' + fill + '">' + txt + '</div>', iconSize: [21, 21], iconAnchor: [10.5, 10.5] }), interactive: false, keyboard: false, zIndexOffset: 900 });
}
function updateEndBadges() {
  endBadges.forEach(m => { try { map.removeLayer(m); } catch (e) {} });
  endBadges = [];
  if (!map || mode !== 'line' || trackMode || poiMode || points.length < 2) return;
  const n = points.length, skip = (i) => (dragging && dragIndex === i) || selectedVertex === i;
  if (!skip(0)) endBadges.push(lineBadgeMarker(points[0], 'A', LINE_A_COL).addTo(map));
  if (!skip(n - 1)) endBadges.push(lineBadgeMarker(points[n - 1], 'B', LINE_B_COL).addTo(map));
}
function updateGeometry() {
  try { updateEndBadges(); } catch (e) {}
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
    const midLL = map.containerPointToLatLng(midPx);
    const distTxt = fmtSideLen(dist);
    const fontDraw = Math.max(10, Math.min(12, 8.5 * Math.pow(1.18, map.getZoom() - 15)));   // v2-461: Superficie y Distancia, el mismo tamaño que en Consulta
    let html, iconW, iconH;
    if (mode === 'line') {
      const brg = trueBearing(a, b);
      const decl = magneticDeclination((a.lat + b.lat) / 2, (a.lng + b.lng) / 2);
      const mag = magneticBearing(brg, decl);
      const brgShown = compassNorth === 'M' ? mag : brg;     // el norte elegido en Ajustes (V o M)
      html = `<span style="font-size:${fontDraw.toFixed(1)}px;line-height:1.2">${distTxt}<br><span style="font-size:${(fontDraw * 1.1).toFixed(1)}px;color:#fbbf24;font-weight:800">${brg0(brgShown)}° ${compassNorth === 'M' ? 'M' : 'V'}</span></span>`;
      iconW = Math.round(fontDraw * 0.6 * Math.max(6, distTxt.length));
      iconH = Math.round(fontDraw * 2.5);
    } else {
      html = `<span style="font-size:${fontDraw}px">${distTxt}</span>`;
      iconW = Math.round(fontDraw * 0.6 * distTxt.length);
      iconH = Math.round(fontDraw * 1.3);
    }
    // se separa del lado lo justo para no tapar la línea ni el «+» del medio, sea cual sea su inclinación
    const nx = -dy / len, ny = dx / len, off = Math.abs(nx) * iconW / 2 + Math.abs(ny) * iconH / 2 + 11;
    const labelLL = map.containerPointToLatLng(L.point(midPx.x + nx * off, midPx.y + ny * off));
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
      if (secs > 5 && liveDist > 0) html += cell('Vel. prom.', fmtSpeed(liveDist / secs));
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
const APP_VERSION = '2026.12.25-v2-490';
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
  return fmtSideLen(m);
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
try { const v = parseFloat(localStorage.getItem(COMPASS_SCALE_KEY)); if (v > 1) compassScale = 1.5; } catch (e) {}   // v2-359: solo 1× y 1,5× (un 2× o 3× guardado antes pasa a 1,5×)
function applyCompassScale() {
  const px = Math.min(COMPASS_SIZE * compassScale, Math.floor(window.innerWidth * 0.5));
  const svg = document.getElementById('compassSvg');
  if (svg) { // v2-359: el dibujo tiene margen (viewBox ampliado) para que la flecha exterior del POI no se corte; los márgenes negativos mantienen el tamaño de siempre
    const u = px / 64;
    svg.setAttribute('viewBox', '-12 -8 88 100'); svg.setAttribute('width', Math.round(88 * u)); svg.setAttribute('height', Math.round(100 * u));
    svg.style.display = 'block'; svg.style.margin = (-8 * u).toFixed(1) + 'px ' + (-12 * u).toFixed(1) + 'px ' + (-12 * u).toFixed(1) + 'px ' + (-12 * u).toFixed(1) + 'px';
  }
  const cmpEl = document.getElementById('fixedCompass'); if (cmpEl) { cmpEl.style.setProperty('--cmp-px', px + 'px'); cmpEl.classList.toggle('cmp-s1', compassScale <= 1); }
  const cap = document.getElementById('compassCaption');
  const stemW = 0.85 * px / 64 + 1;   // +1 px de espesor: la línea y el borde de la etiqueta se ven como una sola pieza
  if (cap) cap.style.borderWidth = stemW.toFixed(2) + 'px';
  const stem = document.getElementById('compassStem'); if (stem) stem.setAttribute('stroke-width', (stemW * 64 / px).toFixed(3));
  //   // mismo grosor que la línea vertical: flecha, línea y etiqueta se ven como una sola pieza   // el dibujo es 64×80: flecha arriba, línea abajo
  const bdg = document.getElementById('cmpScaleBadge'); if (bdg) bdg.textContent = compassScale > 1 ? 'x1,5' : 'x1';
  const sw = document.getElementById('swScale');
  if (sw) { sw.dataset.pos = compassScale > 1 ? '1' : '0'; sw.setAttribute('aria-checked', compassScale > 1 ? 'true' : 'false'); }
}
function setCompassScale(n) {
  compassScale = n > 1 ? 1.5 : 1;
  try { localStorage.setItem(COMPASS_SCALE_KEY, String(compassScale)); } catch (e) {}
  applyCompassScale(); positionFixedCompass();
}
function positionFixedCompass() {
  const el = document.getElementById('fixedCompass');
  if (!el || el.classList.contains('hidden')) return;
  // La brújula va arriba a la derecha
  el.style.top = 'max(12px, env(safe-area-inset-top, 12px))'; el.style.right = '12px';
  const cw = document.getElementById('cmpWrap'); document.documentElement.style.setProperty('--compass-w', Math.round((cw || el).getBoundingClientRect().width + 24) + 'px');   // ancho que la tarjeta de medidas debe dejar libre
}
// La brújula es permanente.
// El aro toma el color de la medición consultada (gris si no hay ninguna).
function syncFixedCompass() {
  const el = document.getElementById('fixedCompass');
  if (!el) return;
  const show = true;
  el.classList.toggle('hidden', !show);
  const ring = document.getElementById('fixedCompassRing');
  if (ring) ring.setAttribute('stroke', '#f59e0b');   // v2-357: el aro es siempre ámbar (no toma el color de la medición consultada)
  if (show) { applyCompassScale(); positionFixedCompass(); }
  compassActive(show);
}

