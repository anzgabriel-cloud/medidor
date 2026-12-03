window.MV = window.MV || {}; window.MV.planos = '2026.12.03-v2-136';   // versión: debe coincidir con app.js (se controla al iniciar)
/* Plano georreferenciado: una imagen (plano de mensura, folleto de un parque, croquis) pegada sobre el mapa satelital.
   Flujo: herramienta Plano → elegir imagen → queda en el centro con 4 chinches en las esquinas → se arrastran con la mira
   (como los vértices de una superficie) hasta que coincida con el terreno → transparencia graduable → guardar.
   La imagen se deforma con una transformación de perspectiva (CSS matrix3d) calculada con las 4 esquinas.
   Metadatos en localStorage ('medidor_planos'); la imagen (JPEG reducido) en IndexedDB ('medidor_planos_db'). */
(function () {
  'use strict';
  var KEY = 'medidor_planos', DBN = 'medidor_planos_db', MAXPX = 2400;
  var $ = function (id) { return document.getElementById(id); };
  var body = document.body;
  var ui = !!$('modePlanoBtn') && !!$('planoPanel');
  var M = L.CRS.EPSG3857;

  // ---------- Datos ----------
  function valid(p) {
    return p && p.id && isFinite(p.w) && isFinite(p.h) && p.w > 0 && p.h > 0 && Array.isArray(p.c) && p.c.length === 4 &&
      p.c.every(function (q) { return Array.isArray(q) && isFinite(q[0]) && isFinite(q[1]); });
  }
  function load() {
    try { var a = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(a) ? a.filter(valid) : []; } catch (e) { return []; }
  }
  var planos = load();
  function persist() { try { localStorage.setItem(KEY, JSON.stringify(planos)); } catch (e) {} }
  function getMap() { try { return (typeof map !== 'undefined' && map && map.getContainer) ? map : null; } catch (e) { return null; } }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function say(o) { if (typeof toast === 'function') toast(o); }

  // ---------- Imágenes (IndexedDB) ----------
  var dbp = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise(function (res, rej) {
      try {
        var r = indexedDB.open(DBN, 1);
        r.onupgradeneeded = function () { r.result.createObjectStore('img'); };
        r.onsuccess = function () { res(r.result); };
        r.onerror = function () { rej(r.error); };
      } catch (e) { rej(e); }
    });
    dbp.catch(function () { dbp = null; });
    return dbp;
  }
  function idb(mode, fn) {
    return db().then(function (d) {
      return new Promise(function (res, rej) {
        var tx = d.transaction('img', mode), st = tx.objectStore('img'), out = fn(st);
        tx.oncomplete = function () { res(out && out.result); };
        tx.onerror = tx.onabort = function () { rej(tx.error); };
      });
    });
  }
  function blobToBuf(b) {
    return new Promise(function (res, rej) { var fr = new FileReader(); fr.onload = function () { res(fr.result); }; fr.onerror = function () { rej(fr.error); }; fr.readAsArrayBuffer(b); });
  }
  function putImg(id, blob) { return blobToBuf(blob).then(function (buf) { return idb('readwrite', function (st) { return st.put({ buf: buf, type: blob.type || 'image/jpeg' }, id); }); }); }
  function delImg(id) { return idb('readwrite', function (st) { return st.delete(id); }).catch(function () {}); }
  var urls = {};
  function imgUrl(id) {
    if (urls[id]) return Promise.resolve(urls[id]);
    return idb('readonly', function (st) { return st.get(id); }).then(function (v) {
      if (!v || !v.buf) throw new Error('sin imagen');
      urls[id] = URL.createObjectURL(new Blob([v.buf], { type: v.type }));
      return urls[id];
    });
  }
  function forgetUrl(id) { if (urls[id]) { try { URL.revokeObjectURL(urls[id]); } catch (e) {} delete urls[id]; } }

  /** Archivo elegido → JPEG reducido (lado mayor ≤ 2400 px) listo para guardar */
  function prepare(file) {
    return new Promise(function (res, rej) {
      var u = URL.createObjectURL(file), im = new Image();
      im.onload = function () {
        try {
          var w = im.naturalWidth, h = im.naturalHeight;
          if (!w || !h) throw new Error('imagen vacía');
          var k = Math.min(1, MAXPX / Math.max(w, h)), cw = Math.max(1, Math.round(w * k)), ch = Math.max(1, Math.round(h * k));
          var cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
          var cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cw, ch); cx.drawImage(im, 0, 0, cw, ch);
          cv.toBlob(function (b) { URL.revokeObjectURL(u); if (!b) return rej(new Error('no se pudo convertir')); res({ blob: b, w: cw, h: ch }); }, 'image/jpeg', 0.9);
        } catch (e) { URL.revokeObjectURL(u); rej(e); }
      };
      im.onerror = function () { URL.revokeObjectURL(u); rej(new Error('formato no compatible')); };
      im.src = u;
    });
  }

  // ---------- Geometría: perspectiva con 4 esquinas ----------
  function solve8(A, B) {
    var n = 8, i, r, c, t;
    for (i = 0; i < n; i++) {
      var m = i;
      for (r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[m][i])) m = r;
      if (Math.abs(A[m][i]) < 1e-12) return null;
      t = A[i]; A[i] = A[m]; A[m] = t; t = B[i]; B[i] = B[m]; B[m] = t;
      for (r = i + 1; r < n; r++) {
        var f = A[r][i] / A[i][i]; if (!f) continue;
        for (c = i; c < n; c++) A[r][c] -= f * A[i][c];
        B[r] -= f * B[i];
      }
    }
    var x = new Array(n);
    for (i = n - 1; i >= 0; i--) { var s = B[i]; for (c = i + 1; c < n; c++) s -= A[i][c] * x[c]; x[i] = s / A[i][i]; }
    return x;
  }
  /** Homografía del cuadrado unidad (u,v) a 4 puntos proyectados (TL, TR, BR, BL): f(u,v) → punto, g(punto) → {u,v} */
  function homog(P) {
    var o = P[0], s = [[0, 0], [1, 0], [1, 1], [0, 1]], A = [], B = [], i;
    for (i = 0; i < 4; i++) {
      var u = s[i][0], v = s[i][1], x = P[i].x - o.x, y = P[i].y - o.y;
      A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); B.push(x);
      A.push([0, 0, 0, u, v, 1, -u * y, -v * y]); B.push(y);
    }
    var k = solve8(A, B); if (!k) return null;
    for (i = 0; i < 8; i++) if (!isFinite(k[i])) return null;
    var a = k[0], b = k[1], c = k[2], d = k[3], e = k[4], f = k[5], g = k[6], h = k[7];
    var det = a * (e - f * h) - b * (d - f * g) + c * (d * h - e * g);
    if (!isFinite(det) || Math.abs(det) < 1e-30) return null;
    var I = [[(e - f * h), -(b - c * h), (b * f - c * e)], [-(d - f * g), (a - c * g), -(a * f - c * d)], [(d * h - e * g), -(a * h - b * g), (a * e - b * d)]];
    return {
      f: function (u, v) { var w = g * u + h * v + 1; return L.point(o.x + (a * u + b * v + c) / w, o.y + (d * u + e * v + f) / w); },
      g: function (q) { var x = q.x - o.x, y = q.y - o.y, X = I[0][0] * x + I[0][1] * y + I[0][2], Y = I[1][0] * x + I[1][1] * y + I[1][2], Z = I[2][0] * x + I[2][1] * y + I[2][2]; return { u: X / Z, v: Y / Z }; }
    };
  }
  /** Transformación CSS que lleva la imagen (w×h px) sobre 4 puntos de pantalla (TL, TR, BR, BL) */
  function cssFor(w, h, d) {
    var ox = d[0].x, oy = d[0].y, s = [[0, 0], [1, 0], [1, 1], [0, 1]], A = [], B = [], i;
    for (i = 0; i < 4; i++) {
      var u = s[i][0], v = s[i][1], x = d[i].x - ox, y = d[i].y - oy;
      A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); B.push(x);
      A.push([0, 0, 0, u, v, 1, -u * y, -v * y]); B.push(y);
    }
    var k = solve8(A, B); if (!k) return null;
    for (i = 0; i < 8; i++) if (!isFinite(k[i])) return null;
    return 'translate(' + ox + 'px,' + oy + 'px) matrix3d(' + [k[0], k[3], 0, k[6], k[1], k[4], 0, k[7], 0, 0, 1, 0, k[2], k[5], 0, 1].join(',') + ') scale(' + (1 / w) + ',' + (1 / h) + ')';
  }

  // ---------- Capa: la imagen deformada, en un plano propio entre los mosaicos y las mediciones ----------
  function Overlay(p, url) {
    this.p = p; this.corners = p.c.map(function (q) { return L.latLng(q[0], q[1]); });
    var im = this.img = document.createElement('img');
    im.className = 'pl-img leaflet-zoom-animated'; im.alt = ''; im.draggable = false;
    im.style.width = p.w + 'px'; im.style.height = p.h + 'px'; im.style.opacity = p.op;
    im.src = url;
    var m = getMap(); if (m) { var pane = m.getPane('planoPane'); if (pane) pane.appendChild(im); }
    this.update();
  }
  Overlay.prototype.update = function (zoom, center) {
    var m = getMap(); if (!m) return;
    var pts = this.corners.map(function (c) { return zoom == null ? m.latLngToLayerPoint(c) : m._latLngToNewLayerPoint(c, zoom, center); });
    var t = cssFor(this.p.w, this.p.h, pts);
    if (t) this.img.style.transform = t;
  };
  Overlay.prototype.setCorners = function (cs) { this.corners = cs; this.update(); };
  Overlay.prototype.setOpacity = function (o) { this.img.style.opacity = o; };
  Overlay.prototype.hide = function (on) { this.img.style.visibility = on ? 'hidden' : ''; };
  Overlay.prototype.remove = function () { if (this.img.parentNode) this.img.parentNode.removeChild(this.img); };

  var saved = {}, gen = 0;       // id -> Overlay de los planos guardados
  function kindOff() { try { return JSON.parse(localStorage.getItem('medidor_hidden_kinds') || '[]').indexOf('plano') >= 0; } catch (e) { return false; } }
  function renderSaved() {
    var m = getMap(); if (!m || !ui) return;
    var my = ++gen;
    Object.keys(saved).forEach(function (k) { saved[k].remove(); }); saved = {};
    var n = $('fmPlanoN'); if (n) n.textContent = String(planos.length);
    if (kindOff()) return;
    planos.forEach(function (p) {
      if (p.hidden || (ed && ed.id === p.id)) return;
      imgUrl(p.id).then(function (u) {
        if (my !== gen || saved[p.id]) return;
        saved[p.id] = new Overlay(p, u);
      }).catch(function () {});
    });
  }
  function updateAll(zoom, center) {
    Object.keys(saved).forEach(function (k) { saved[k].update(zoom, center); });
    if (ed && ed.layer) ed.layer.update(zoom, center);
  }

  // ---------- Edición ----------
  var planoMode = false, ed = null, pendingEdit = null, pins = [], centerPin = null, nailPin = null, hS = null, hR = null, hLines = [], drag = null, compareOn = false;
  var $p = function (s) { return $('planoPanel').querySelector(s); };

  function projC(c) { return M.project(c); }
  function unprojC(p) { return M.unproject(p); }
  function center(base) { var x = 0, y = 0; base.forEach(function (b) { x += b.x; y += b.y; }); return L.point(x / 4, y / 4); }

  function pinIcon(kind, i) {
    return L.divIcon({ className: 'pl-pin pl-' + kind, html: '<span>' + (kind === 'c' ? '' : (i + 1)) + '</span>', iconSize: [44, 44], iconAnchor: [22, 22] });
  }
  function clearPins() {
    var m = getMap();
    pins.forEach(function (k) { if (m) m.removeLayer(k); }); pins = [];
    if (centerPin && m) m.removeLayer(centerPin); centerPin = null;
    if (nailPin && m) m.removeLayer(nailPin); nailPin = null;
    dropHandles();
  }
  /** Posición proyectada del clavo según las esquinas actuales */
  function nailP() { if (!ed || !ed.nail) return null; var H = homog(ed.corners.map(projC)); return H ? H.f(ed.nail.u, ed.nail.v) : null; }
  // Asas junto al clavo (escala y giro): quedan siempre a la misma distancia en pantalla, a cualquier zoom
  var HR = 96;
  function hIcon(kind) {
    var svg = kind === 's'
      ? '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4"/></svg>'
      : '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v5h-5"/></svg>';
    return L.divIcon({ className: 'pl-pin pl-h' + kind, html: '<span>' + svg + '</span>', iconSize: [44, 44], iconAnchor: [22, 22] });
  }
  function dropHandles() {
    var m = getMap();
    [hS, hR].concat(hLines).forEach(function (l) { if (l && m) m.removeLayer(l); });
    hS = hR = null; hLines = [];
  }
  function placeHandles() {
    var m = getMap();
    if (!m || !ed || !ed.nail || !ed.nail.locked || !ed.nail.P) { dropHandles(); return; }
    var sz = m.getSize(), nl = unprojC(ed.nail.P), s = m.latLngToContainerPoint(nl);
    var sx = s.x + HR > sz.x - 28 ? -HR : HR, ry = s.y - HR < 150 ? HR : -HR;
    var ls = m.containerPointToLatLng(L.point(s.x + sx, s.y)), lr = m.containerPointToLatLng(L.point(s.x, s.y + ry));
    if (!hS) {
      hS = L.marker(ls, { icon: hIcon('s'), interactive: true, keyboard: false, zIndexOffset: 550 }).addTo(m); bindPin(hS, 's', 0);
      hR = L.marker(lr, { icon: hIcon('r'), interactive: true, keyboard: false, zIndexOffset: 550 }).addTo(m); bindPin(hR, 'r', 0);
      var o = { color: '#fff', weight: 1.5, opacity: .7, dashArray: '4,4', interactive: false };
      hLines = [L.polyline([nl, ls], o).addTo(m), L.polyline([nl, lr], o).addTo(m)];
    } else { hS.setLatLng(ls); hR.setLatLng(lr); hLines[0].setLatLngs([nl, ls]); hLines[1].setLatLngs([nl, lr]); }
  }
  function placeNail() {
    var m = getMap(); if (!m || !ed) return;
    placeHandles();
    if (!nailPin) return;
    var el = nailPin.getElement(), ce = centerPin && centerPin.getElement(), P = nailP();
    if (el) { el.classList.toggle('pl-hide', !(ed.nail && P)); el.classList.toggle('pl-locked', !!(ed.nail && ed.nail.locked)); }
    if (ce) ce.classList.toggle('pl-hide', !!ed.nail);
    if (ed.nail && P) nailPin.setLatLng(unprojC(P));
  }
  function placePins() {
    var m = getMap(); if (!m || !ed) return;
    if (!pins.length) {
      for (var i = 0; i < 4; i++) { var k = L.marker(ed.corners[i], { icon: pinIcon('k', i), interactive: true, keyboard: false, zIndexOffset: 500 }).addTo(m); bindPin(k, 'k', i); pins.push(k); }
      centerPin = L.marker(unprojC(center(ed.corners.map(projC))), { icon: pinIcon('c', 0), interactive: true, keyboard: false, zIndexOffset: 400 }).addTo(m); bindPin(centerPin, 'c', 0);
      nailPin = L.marker(ed.corners[0], { icon: L.divIcon({ className: 'pl-pin pl-n pl-hide', html: '<span></span>', iconSize: [44, 44], iconAnchor: [22, 22] }), interactive: true, keyboard: false, zIndexOffset: 600 }).addTo(m); bindPin(nailPin, 'n', 0);
    } else {
      pins.forEach(function (k, i) { k.setLatLng(ed.corners[i]); });
      centerPin.setLatLng(unprojC(center(ed.corners.map(projC))));
    }
    placeNail();
  }
  function applyCorners(cs) { ed.corners = cs; ed.layer.setCorners(cs); placePins(); }

  function bindPin(marker, kind, idx) {
    var el = marker.getElement(); if (!el) return;
    el.style.touchAction = 'none';
    el.addEventListener('pointerdown', function (e) { startDrag(kind, idx, e); }, { passive: false });
  }
  var OFF = function () { try { return typeof OFFSET === 'number' ? OFFSET : 70; } catch (e) { return 70; } };
  function startDrag(kind, idx, e) {
    var m = getMap(); if (!m || !ed || drag) return;
    e.preventDefault(); e.stopPropagation();
    var rect = m.getContainer().getBoundingClientRect(), fx = e.clientX - rect.left, fy = e.clientY - rect.top;
    if (kind === 'n' && ed.nail && ed.nail.locked) return;   // clavo fijo: no se arrastra (se quita con el botón)
    if ((kind === 's' || kind === 'r') && !(ed.nail && ed.nail.locked && hS)) return;
    var base = ed.corners.map(projC);
    var cur = kind === 'c' ? center(base) : kind === 'n' ? nailP() : kind === 's' ? projC(hS.getLatLng()) : kind === 'r' ? projC(hR.getLatLng()) : base[idx];
    if (!cur) return;
    var curPx = m.latLngToContainerPoint(unprojC(cur));
    drag = { kind: kind, idx: idx, base: base, c0: (kind === 'n' || kind === 's' || kind === 'r') ? cur : center(base), x: fx, y: fy, ox: curPx.x - fx, oy: curPx.y - fy, id: e.pointerId, anim: null };
    body.classList.add('is-dragging');
    m.dragging.disable(); m.touchZoom.disable(); m.doubleClickZoom.disable(); m.scrollWheelZoom.disable();
    var el = (kind === 'c' ? centerPin : kind === 'n' ? nailPin : kind === 's' ? hS : kind === 'r' ? hR : pins[idx]).getElement(); if (el) el.style.opacity = '0';
    drag.aim = L.marker(unprojC(cur), { icon: L.divIcon({ className: 'vertex-marker dragging pl-aim', iconSize: [64, 64], iconAnchor: [32, 32] }), interactive: false, keyboard: false, zIndexOffset: 1000 }).addTo(m);
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', endDrag); window.addEventListener('pointercancel', endDrag);
    var t0 = performance.now(), dur = 400, fox = drag.ox, foy = drag.oy;   // la esquina se despega del dedo y sube hasta la mira
    (function frame(now) {
      if (!drag) return;
      var t = Math.min(1, (now - t0) / dur), k = 1 - Math.pow(1 - t, 3);
      drag.ox = fox * (1 - k); drag.oy = foy + (-OFF() - foy) * k;
      moveTo();
      if (t < 1) drag.anim = requestAnimationFrame(frame); else drag.anim = null;
    })(t0);
  }
  function onMove(e) {
    if (!drag || (drag.id != null && e.pointerId !== drag.id)) return;
    e.preventDefault();
    var m = getMap(), rect = m.getContainer().getBoundingClientRect();
    drag.x = e.clientX - rect.left; drag.y = e.clientY - rect.top; moveTo();
  }
  function moveTo() {
    var m = getMap(); if (!m || !drag || !ed) return;
    var tl = m.containerPointToLatLng(L.point(drag.x + drag.ox, drag.y + drag.oy)), T = projC(tl), b = drag.base, out;
    if (drag.kind === 's' || drag.kind === 'r') {   // asas del clavo: solo escala (↔) o solo giro (⟲) alrededor del clavo
      var Nn = ed.nail.P, d0x = drag.c0.x - Nn.x, d0y = drag.c0.y - Nn.y, dd = d0x * d0x + d0y * d0y;
      if (dd < 1e-9) return;
      var e1x = T.x - Nn.x, e1y = T.y - Nn.y, kr = (e1x * d0x + e1y * d0y) / dd, ki = 0;
      if (drag.kind === 'r') { ki = (e1y * d0x - e1x * d0y) / dd; var gm = Math.sqrt(kr * kr + ki * ki); if (gm < 1e-9) return; kr /= gm; ki /= gm; }
      else if (kr < 0.02 || kr > 60) return;
      out = b.map(function (p) { var px = p.x - Nn.x, py = p.y - Nn.y; return unprojC(L.point(Nn.x + kr * px - ki * py, Nn.y + ki * px + kr * py)); });
    } else if (drag.kind === 'c' || drag.kind === 'n') {
      var dx = T.x - drag.c0.x, dy = T.y - drag.c0.y;
      out = b.map(function (p) { return unprojC(L.point(p.x + dx, p.y + dy)); });
    } else if (ed.mode === 'free') {
      out = b.map(function (p, i) { return i === drag.idx ? tl : unprojC(p); });
      if (ed.nail && ed.nail.locked) {   // con clavo: el plano se estira y vuelve a apoyarse en el clavo
        var H2 = homog(out.map(projC));
        if (H2) { var q = H2.f(ed.nail.u, ed.nail.v), sx = ed.nail.P.x - q.x, sy = ed.nail.P.y - q.y; out = out.map(function (c) { var pc = projC(c); return unprojC(L.point(pc.x + sx, pc.y + sy)); }); }
      }
    } else if (ed.nail && ed.nail.locked) {   // con clavo: la esquina gira y escala todo el plano alrededor del clavo
      var N = ed.nail.P, w0x = b[drag.idx].x - N.x, w0y = b[drag.idx].y - N.y, m2 = w0x * w0x + w0y * w0y;
      if (m2 < 1e-9) return;
      var w1x = T.x - N.x, w1y = T.y - N.y, yr = (w1x * w0x + w1y * w0y) / m2, yi = (w1y * w0x - w1x * w0y) / m2, mg = Math.sqrt(yr * yr + yi * yi);
      if (mg < 0.02 || mg > 60) return;
      out = b.map(function (p) { var px = p.x - N.x, py = p.y - N.y; return unprojC(L.point(N.x + yr * px - yi * py, N.y + yi * px + yr * py)); });
    } else {   // mover y girar: la esquina arrastrada escala y gira la imagen entera alrededor de la esquina opuesta
      var A = b[(drag.idx + 2) % 4], v0x = b[drag.idx].x - A.x, v0y = b[drag.idx].y - A.y, n2 = v0x * v0x + v0y * v0y;
      if (n2 < 1e-9) return;
      var v1x = T.x - A.x, v1y = T.y - A.y, zr = (v1x * v0x + v1y * v0y) / n2, zi = (v1y * v0x - v1x * v0y) / n2;
      var mag = Math.sqrt(zr * zr + zi * zi);
      if (mag < 0.02 || mag > 60) return;
      out = b.map(function (p) { var px = p.x - A.x, py = p.y - A.y; return unprojC(L.point(A.x + zr * px - zi * py, A.y + zi * px + zr * py)); });
    }
    applyCorners(out);
    if (drag.aim) drag.aim.setLatLng(tl);
    var fing = m.containerPointToLatLng(L.point(drag.x, drag.y));
    if (!drag.guide) drag.guide = L.polyline([fing, tl], { color: '#ec4899', weight: 1.5, opacity: .5, dashArray: '3,3', interactive: false }).addTo(m); else drag.guide.setLatLngs([fing, tl]);
    if (typeof touchIcon !== 'undefined') { if (!drag.dot) drag.dot = L.marker(fing, { icon: touchIcon, interactive: false }).addTo(m); else drag.dot.setLatLng(fing); }
  }
  function endDrag() {
    var m = getMap(); if (!drag) return;
    window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', endDrag); window.removeEventListener('pointercancel', endDrag);
    if (drag.anim) cancelAnimationFrame(drag.anim);
    [drag.aim, drag.guide, drag.dot].forEach(function (l) { if (l && m) m.removeLayer(l); });
    drag = null; body.classList.remove('is-dragging');
    if (m) { m.dragging.enable(); m.touchZoom.enable(); m.doubleClickZoom.enable(); m.scrollWheelZoom.enable(); }
    pins.concat(centerPin ? [centerPin] : [], nailPin ? [nailPin] : [], hS ? [hS] : [], hR ? [hR] : []).forEach(function (k) { var el = k.getElement(); if (el) el.style.opacity = ''; });
    if (ed) ed.dirty = true;
    placePins();
  }

  function setStep(n) {
    ['planoStep0', 'planoStep1', 'planoStep2'].forEach(function (id, i) { var e = $(id); if (e) e.classList.toggle('pl-off', i !== n); });
    var nm = $('planoName'); if (nm) nm.textContent = (ed && ed.name) || '';
  }
  function setOpacityUI(op) {
    var v = Math.round(op * 100), r = $('planoOp'); if (r) r.value = String(v);
    var t = $('planoOpV'); if (t) t.textContent = v + '%';
  }
  function hintText() {
    if (ed && ed.pick) return 'Tocá en el plano el punto que querés clavar (con zoom es más preciso).';
    if (ed && ed.nail) return ed.nail.locked ? 'Clavo fijo: arrastrá ↔ para la escala y ⟲ para girar (o usá las esquinas).' : 'Arrastrá el clavo con la mira hasta su lugar en el satélite y tocá «Fijar clavo».';
    return ed && ed.mode === 'free' ? 'Cada esquina se mueve sola: el plano se estira como una masa.' : 'Las esquinas mueven, escalan y giran el plano sin deformarlo.';
  }
  function nailUI() {
    var b = $('planoNail'), h = $('planoModeHint');
    if (b) { b.textContent = !ed || (!ed.pick && !ed.nail) ? 'Clavo' : ed.pick ? 'Cancelar' : ed.nail.locked ? 'Quitar clavo' : 'Fijar clavo'; b.setAttribute('aria-pressed', ed && (ed.pick || ed.nail) ? 'true' : 'false'); }
    if (h) h.textContent = hintText();
    placeNail();
  }
  function setEditMode(k) {
    if (ed) ed.mode = k;
    $('planoModeRigid').setAttribute('aria-pressed', k === 'rigid' ? 'true' : 'false');
    $('planoModeFree').setAttribute('aria-pressed', k === 'free' ? 'true' : 'false');
    nailUI();
  }

  /** Pone la imagen en el centro del mapa, entera y con sus 4 chinches */
  function startEdit(o) {
    var m = getMap(); if (!m) return;
    var corners;
    if (o.c) corners = o.c.map(function (q) { return L.latLng(q[0], q[1]); });
    else {
      var sz = m.getSize(), k = Math.min(sz.x * 0.78 / o.w, sz.y * 0.4 / o.h), w = o.w * k, h = o.h * k, cx = sz.x / 2, cy = sz.y * 0.36;
      corners = [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]].map(function (q) { return m.containerPointToLatLng(L.point(q[0], q[1])); });
    }
    var p = { id: o.id || 'p' + Date.now().toString(36) + Math.random().toString(16).slice(2, 5), w: o.w, h: o.h, c: corners.map(function (c) { return [c.lat, c.lng]; }), op: o.op == null ? 0.6 : o.op };
    ed = { id: p.id, isNew: !o.id, name: o.name || '', blob: o.blob || null, mode: 'rigid', corners: corners, op: p.op, p: p, dirty: false };
    if (ed.id && !ed.isNew) renderSaved();   // el guardado se oculta mientras se ajusta
    ed.layer = new Overlay(p, o.url);
    placePins(); setOpacityUI(p.op); setEditMode('rigid'); setStep(1); closeBar();
    syncUI();
  }
  function endEdit(keepMode) {
    var m = getMap();
    if (drag) endDrag();
    clearPins();
    if (ed && ed.layer) ed.layer.remove();
    if (ed && ed.tmpUrl) { try { URL.revokeObjectURL(ed.tmpUrl); } catch (e) {} }
    ed = null; compareOn = false;
    renderSaved();
    if (keepMode && planoMode) setStep(0);
    syncUI();
  }
  function syncUI() {
    var busy = !!ed;
    var s = $('planoSave'); if (s) { s.disabled = !busy; s.style.opacity = busy ? '' : '.4'; }
  }

  function askDiscard(then) {
    if (typeof confirmToast === 'function') confirmToast({ title: '¿Descartar el plano?', message: 'Se pierde el ajuste que hiciste y no se guarda.', confirmLabel: 'Descartar', danger: true }).then(function (ok) { if (ok) then(); });
    else if (window.confirm('¿Descartar el plano sin guardar?')) then();
  }

  // ---------- Entrar y salir del modo ----------
  function forceMode() { var mc = $('mainControls'); if (mc && planoMode && mc.getAttribute('data-mode') !== 'plano') mc.setAttribute('data-mode', 'plano'); }
  function enter() {
    if (typeof ensureMedir === 'function') ensureMedir();
    if (typeof isLocked !== 'undefined' && isLocked) return;
    if (typeof poiMode !== 'undefined' && poiMode && typeof exitPoiMode === 'function') exitPoiMode(false);
    if (typeof gpsWatchId !== 'undefined' && gpsWatchId !== null && typeof stopGpsTracking === 'function') stopGpsTracking();
    else if (typeof trackMode !== 'undefined' && trackMode) { trackMode = false; if (typeof setGpsBtnState === 'function') setGpsBtnState(false); if (typeof refreshTrackBar === 'function') refreshTrackBar(); }
    if (typeof setDrawingActive === 'function') setDrawingActive(false);
    planoMode = true;
    var off = 'w-full flex items-center gap-2 py-2 px-2 rounded-lg text-xs font-bold text-slate-300 bg-slate-800/70 border border-slate-600/50 min-h-[36px]';
    ['modePolyBtn', 'modeLineBtn', 'modeTrackBtn', 'modePoiBtn'].forEach(function (id) { var b = $(id); if (b) b.className = off; });
    $('modePlanoBtn').setAttribute('aria-pressed', 'true');
    body.classList.add('plano-on');
    forceMode(); closeBar();
    $('planoPanel').classList.remove('pl-off');
    // el plano solo sirve sobre la foto satelital
    try { if (typeof currentTiles !== 'undefined' && currentTiles !== 'esri' && typeof cycleLayer === 'function') { cycleLayer(); say({ type: 'info', title: 'Mapa satelital', message: 'El plano se ajusta sobre la foto satelital: cambié la capa.', duration: 3500 }); } } catch (e) {}
    setStep(0); syncUI();
    if (pendingEdit) {
      var id = pendingEdit; pendingEdit = null;
      var p = planos.filter(function (x) { return x.id === id; })[0];
      if (p) imgUrl(p.id).then(function (u) { if (!planoMode) return; startEdit({ id: p.id, name: p.name, w: p.w, h: p.h, c: p.c, op: p.op, url: u }); fit(p); }).catch(function () { say({ type: 'error', title: 'Plano', message: 'No se encontró la imagen de este plano.' }); });
    }
  }
  function exit() {
    if (!planoMode) return;
    planoMode = false;
    endEdit(false);
    $('planoPanel').classList.add('pl-off');
    body.classList.remove('plano-on');
    $('modePlanoBtn').setAttribute('aria-pressed', 'false');
    if (typeof setMode === 'function') { try { setMode(mode); } catch (e) {} }
    else if (typeof updateModeTheme === 'function') updateModeTheme();
  }
  function fit(p) { var m = getMap(); if (!m) return; try { m.fitBounds(L.latLngBounds(p.c.map(function (q) { return L.latLng(q[0], q[1]); })), { padding: [40, 40], maxZoom: 21 }); } catch (e) {} }

  // ---------- Barra de transparencia de un plano guardado ----------
  var barId = null;
  function closeBar() { barId = null; var b = $('planoBar'); if (b) b.classList.add('pl-off'); }
  function openBar(p, ev) {
    if (!ui || planoMode) return;
    barId = p.id;
    $('planoBarName').textContent = p.name || 'Plano';
    var v = Math.round((p.op == null ? 0.6 : p.op) * 100); $('planoBarOp').value = String(v); $('planoBarOpV').textContent = v + '%';
    $('planoBar').classList.remove('pl-off');
    if (window.flashGeo) { try { window.flashGeo(L.polygon(p.c, { fill: false, color: '#fff', weight: 8, opacity: 1, interactive: false, className: 'sel-flash' })); } catch (e) {} }
  }
  function byId(id) { return planos.filter(function (x) { return x.id === id; })[0]; }
  function editSaved(id) {
    if (!ui || !byId(id)) return;
    if (typeof lineBusy === 'function' && lineBusy()) { say({ type: 'info', title: 'Medición en curso', message: 'Guardala o cancelala antes de ajustar un plano.', duration: 2500 }); return; }
    if (planoMode && ed) { say({ type: 'info', title: 'Plano en ajuste', message: 'Guardá o descartá el plano actual primero.', duration: 2500 }); return; }
    closeList(); closeBar();
    pendingEdit = id;
    if (planoMode) { var p = byId(id); pendingEdit = null; imgUrl(id).then(function (u) { startEdit({ id: p.id, name: p.name, w: p.w, h: p.h, c: p.c, op: p.op, url: u }); fit(p); }); return; }
    $('modePlanoBtn').click();
  }

  // ---------- Lista de planos guardados ----------
  function closeList() { var l = $('planoList'); if (l) l.classList.add('hidden'); }
  var listFilter = '';
  function renderList() {
    var box = $('planoItems'); if (!box) return;
    box.innerHTML = '';
    var U = window.MVui || {}, q = listFilter.trim().toLowerCase();
    var rows = planos.filter(function (p) { return !q || String(p.name || '').toLowerCase().indexOf(q) >= 0; });
    if (!rows.length) { var e = document.createElement('p'); e.className = 'text-xs text-slate-500 text-center py-4'; e.textContent = q ? 'Sin resultados.' : 'Todavía no hay planos guardados. Se crean con la herramienta Plano (la última de la columna).'; box.appendChild(e); }
    rows.forEach(function (p) {
      var card = document.createElement('div'); card.className = 'bg-slate-950 border border-slate-800 rounded-xl p-3'; card.dataset.id = p.id;
      card.innerHTML = '<div class="flex items-center gap-2"><img data-th alt="" class="pl-th"><div class="flex-1 min-w-0"><div class="font-bold text-xs truncate" data-nm></div><div class="text-[10px] text-slate-500" data-sm></div></div></div><div class="flex items-center gap-1.5 mt-2" data-btns></div>';
      card.querySelector('[data-nm]').textContent = p.name || 'Plano';
      card.querySelector('[data-sm]').textContent = (p.ts ? new Date(p.ts).toLocaleDateString('es-AR') : '') + ' · transparencia ' + Math.round((p.op == null ? .6 : p.op) * 100) + '%';
      var th = card.querySelector('[data-th]'); imgUrl(p.id).then(function (u) { th.src = u; }).catch(function () { th.style.visibility = 'hidden'; });
      var btns = card.querySelector('[data-btns]'), hid = !!p.hidden;
      function mk(cls, label, html, fn) { var b = document.createElement('button'); b.type = 'button'; b.className = cls; b.style.cssText = U.IB_STYLE || 'height:40px'; b.title = label; b.setAttribute('aria-label', label); if (label === 'Mostrar' || label === 'Ocultar') b.setAttribute('data-vis', '1'); b.innerHTML = html; b.onclick = fn; btns.appendChild(b); return b; }
      mk(hid ? U.VIS_OFF_CLS : U.VIS_ON_CLS, hid ? 'Mostrar' : 'Ocultar', hid ? U.ICO.eyeOff : U.ICO.eye, function () { p.hidden = !p.hidden; persist(); renderSaved(); renderList(); });
      mk(U.GO_BTN_CLS, 'Ir', U.ICO.go, function () {
        if (p.hidden) { p.hidden = false; persist(); renderSaved(); }
        fit(p); closeList(); setTimeout(function () { openBar(p); }, 350);
      });
      mk(U.IB + 'text-slate-200', 'Ajustar', '<i data-lucide="pencil" class="w-5 h-5"></i>', function () { editSaved(p.id); });
      mk(U.IB + 'text-red-500', 'Borrar', '<i data-lucide="trash-2" class="w-5 h-5"></i>', function () {
        var run = function () { planos = planos.filter(function (x) { return x.id !== p.id; }); persist(); delImg(p.id); forgetUrl(p.id); if (barId === p.id) closeBar(); renderSaved(); renderList(); };
        if (typeof window.confirmToast === 'function') window.confirmToast({ title: 'Borrar', message: '¿Borrar el plano «' + (p.name || 'Plano') + '»?', confirmLabel: 'Borrar', danger: true }).then(function (ok) { if (ok) run(); });
        else if (window.confirm('¿Borrar el plano?')) run();
      });
      box.appendChild(card);
    });
    if (window.lucide) lucide.createIcons();
  }

  window.MedidorPlanos = {
    refresh: function () { renderSaved(); },
    hiddenN: function () { return planos.filter(function (p) { return p.hidden; }).length; },
    busy: function () { return !!(planoMode && ed); },
    count: function () { return planos.length; },
    clear: function () { planos.forEach(function (p) { delImg(p.id); forgetUrl(p.id); }); planos = []; persist(); renderSaved(); }
  };
  if (!ui) return;

  // ---------- Conexión con el mapa ----------
  var tries = 0;
  (function waitMap() {
    var m = getMap();
    if (!m) { if (tries++ < 80) setTimeout(waitMap, 250); return; }
    var pane = m.createPane('planoPane'); pane.style.zIndex = 260; pane.style.pointerEvents = 'none';
    renderSaved();
    m.on('click', onNailClick);
    m.on('move zoom viewreset resize', placeHandles);
    m.on('zoom viewreset zoomend resize', function () { updateAll(); });
    m.on('zoomanim', function (e) { updateAll(e.zoom, e.center); });
    // tocar un plano guardado (y nada más) en Modo vista: barra de transparencia
    m.on('click', function (ev) {
      if (planoMode) return;
      var pt = ev.containerPoint, hit = null;
      var open = function (id) { var el = $(id); return el && !el.classList.contains('hidden'); };
      setTimeout(function () {
        try {
          if (typeof appView !== 'undefined' && appView !== 'ver') return;
          if (typeof poiMode !== 'undefined' && poiMode) return;
          if (window.navActive && window.navActive()) return;
          if (open('infoPanel') || (open('xInfo'))) return;           // se tocó otra cosa: abrió su consulta
          for (var i = planos.length - 1; i >= 0; i--) {
            var p = planos[i]; if (p.hidden || kindOff()) continue;
            var poly = p.c.map(function (q) { return m.latLngToContainerPoint(L.latLng(q[0], q[1])); });
            if (inside(pt, poly)) { hit = p; break; }
          }
          if (hit) openBar(hit); else if (barId) closeBar();
        } catch (e) {}
      }, 60);
    });
  })();
  function inside(pt, poly) {
    var c = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      if (((poly[i].y > pt.y) !== (poly[j].y > pt.y)) && (pt.x < (poly[j].x - poly[i].x) * (pt.y - poly[i].y) / (poly[j].y - poly[i].y) + poly[i].x)) c = !c;
    }
    return c;
  }

  // ---------- Botones ----------
  $('modePlanoBtn').onclick = function () { if (planoMode) return; enter(); };
  ['modePolyBtn', 'modeLineBtn', 'modeTrackBtn', 'modePoiBtn', 'modeFreeBtn', 'modeRingBtn'].forEach(function (id) { var b = $(id); if (b) b.addEventListener('click', exit, true); });
  var passing = false;
  $('viewVerBtn').addEventListener('click', function (e) {
    if (!planoMode) return;
    if (ed && !passing) {
      e.stopImmediatePropagation(); e.preventDefault();
      askDiscard(function () { passing = true; try { $('viewVerBtn').click(); } finally { passing = false; } });
      return;
    }
    exit();
  }, true);
  var mc = $('mainControls');
  if (mc) new MutationObserver(forceMode).observe(mc, { attributes: true, attributeFilter: ['data-mode'] });

  var fileIn = $('planoFile');
  $('planoPick').onclick = function () { fileIn.value = ''; fileIn.click(); };
  fileIn.onchange = function () {
    var f = fileIn.files && fileIn.files[0]; if (!f) return;
    var b = $('planoPick'); b.disabled = true; b.style.opacity = '.5';
    prepare(f).then(function (r) {
      var u = URL.createObjectURL(r.blob);
      startEdit({ name: String(f.name || '').replace(/\.[^.]+$/, '').slice(0, 60), w: r.w, h: r.h, blob: r.blob, url: u });
      ed.tmpUrl = u;
    }).catch(function () {
      say({ type: 'error', title: 'No se pudo abrir la imagen', message: 'Probá con una captura o una foto (JPG o PNG). Los PDF todavía no: sacales una captura y recortala.', duration: 6000 });
    }).then(function () { b.disabled = false; b.style.opacity = ''; });
  };

  $('planoNail').onclick = function () {
    if (!ed || drag) return;
    if (!ed.pick && !ed.nail) ed.pick = true;
    else if (ed.pick) ed.pick = false;
    else if (!ed.nail.locked) { var P = nailP(); if (P) { ed.nail.locked = true; ed.nail.P = P; } }
    else ed.nail = null;
    nailUI();
  };
  function onNailClick(ev) {
    if (!planoMode || !ed || !ed.pick) return;
    var H = homog(ed.corners.map(projC)), uv = H && H.g(projC(ev.latlng));
    if (!uv || !(uv.u >= 0 && uv.u <= 1 && uv.v >= 0 && uv.v <= 1)) { say({ type: 'info', title: 'Clavo', message: 'Tocá dentro del plano.', duration: 2000 }); return; }
    ed.pick = false; ed.nail = { u: uv.u, v: uv.v, locked: false }; nailUI();
  }

  var op = $('planoOp');
  op.addEventListener('input', function () {
    if (!ed) return;
    ed.op = ed.p.op = op.value / 100; ed.layer.setOpacity(ed.op); $('planoOpV').textContent = op.value + '%'; ed.dirty = true;
  });
  $('planoModeRigid').onclick = function () { setEditMode('rigid'); };
  $('planoModeFree').onclick = function () { setEditMode('free'); };
  // Comparar: mientras se mantiene apretado, el plano se oculta y se ve el terreno limpio
  var cmp = $('planoCompare');
  function cmpOn(on) { if (!ed) return; ed.layer.hide(on); cmp.setAttribute('aria-pressed', on ? 'true' : 'false'); }
  cmp.addEventListener('pointerdown', function (e) { e.preventDefault(); cmpOn(true); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (t) { cmp.addEventListener(t, function () { cmpOn(false); }); });
  cmp.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  $('planoDiscard').onclick = function () {
    if (!ed) return;
    askDiscard(function () { var wasSaved = !ed.isNew; endEdit(true); if (wasSaved) { var b = $('viewVerBtn'); if (b) b.click(); } });
  };
  $('planoSave').onclick = function () {
    if (!ed) return;
    var inp = $('planoNameIn'); inp.value = ed.name || ''; setStep(2);
    try { inp.focus(); inp.select(); } catch (e) {}
  };
  $('planoNameBack').onclick = function () { setStep(1); };
  function finishSave() {
    var name = $('planoNameIn').value.trim().slice(0, 60) || 'Plano ' + (planos.length + 1);
    var cs = ed.corners.map(function (c) { return [c.lat, c.lng]; });
    var done = function () {
      var id = ed.id, isNew = ed.isNew;
      var meta = byId(id);
      if (meta) { meta.name = name; meta.c = cs; meta.op = ed.op; }
      else { meta = { id: id, name: name, w: ed.p.w, h: ed.p.h, c: cs, op: ed.op, hidden: false, ts: Date.now() }; planos.push(meta); }
      persist(); endEdit(false);
      var vb = $('viewVerBtn'); if (planoMode && vb) vb.click();   // sale a Ver (el handler cierra el modo) y se abre la barra de transparencia
      setTimeout(function () { renderSaved(); openBar(meta); }, 250);
      say({ type: 'success', title: isNew ? 'Plano guardado' : 'Plano actualizado', message: '«' + name + '». Tocalo en el mapa para cambiar la transparencia; está en Guardados > Planos.', duration: 3500 });
    };
    if (ed.isNew) {
      putImg(ed.id, ed.blob).then(done).catch(function () {
        say({ type: 'error', title: 'No se pudo guardar la imagen', message: 'Este navegador no deja guardar la imagen (¿modo privado o sin espacio?). El ajuste sigue en pantalla.', duration: 7000 });
        setStep(1);
      });
    } else done();
  }
  $('planoNameOk').onclick = finishSave;
  $('planoNameIn').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); finishSave(); } });

  // Barra de transparencia (planos guardados)
  $('planoBarOp').addEventListener('input', function () {
    var p = barId && byId(barId); if (!p) return;
    p.op = this.value / 100; $('planoBarOpV').textContent = this.value + '%';
    if (saved[p.id]) saved[p.id].setOpacity(p.op);
  });
  $('planoBarOp').addEventListener('change', function () { persist(); });
  $('planoBarClose').onclick = closeBar;
  $('planoBarEdit').onclick = function () { if (barId) editSaved(barId); };

  // Lista
  var sIn = $('planoSearch'); if (sIn) sIn.oninput = function () { listFilter = sIn.value; renderList(); };
  var fmP = $('fmPlano');
  if (fmP) fmP.onclick = function () {
    $('folderMenu').classList.add('hidden'); $('tpFolder').setAttribute('aria-expanded', 'false');
    body.classList.remove('pop-open');
    ['freeList', 'ringList'].forEach(function (id) { var e = $(id); if (e) e.classList.add('hidden'); });
    renderList(); $('planoList').classList.remove('hidden');
  };
  $('planoListClose').onclick = function () { closeList(); if (window.reopenFolder) window.reopenFolder(); };
  document.addEventListener('pointerdown', function (e) {
    var l = $('planoList');
    if (l && !l.classList.contains('hidden') && !e.target.closest('#planoList, #fmPlano')) closeList();
  }, true);
  ['tpSearch', 'tpFolder', 'modePoiBtn', 'modePolyBtn', 'modeLineBtn', 'modeTrackBtn', 'modeFreeBtn', 'modeRingBtn', 'modePlanoBtn'].forEach(function (id) {
    var b = $(id); if (b) b.addEventListener('click', function () { closeList(); if (id !== 'modePlanoBtn') closeBar(); }, true);
  });
  // abrir otra lista cierra esta
  ['fmPoi', 'fmPolygon', 'fmLine', 'fmTrack', 'fmFree', 'fmRing'].forEach(function (id) { var b = $(id); if (b) b.addEventListener('click', closeList, true); });
  var n0 = $('fmPlanoN'); if (n0) n0.textContent = String(planos.length);
  syncUI();
})();
