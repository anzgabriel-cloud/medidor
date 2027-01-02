window.MV = window.MV || {}; window.MV.planos = '2026.12.25-v2-525';   // versión: debe coincidir con app.js (se controla al iniciar)
/* Plano georreferenciado: una imagen (plano de mensura, folleto de un parque, croquis) pegada sobre el mapa satelital.
   Flujo: herramienta Plano → subir imagen → etapa 1: la imagen flota fija en pantalla y se acomoda con 1 o 2 dedos (o se mueve el mapa) →
   candado: la imagen queda fija en el mapa → ajuste fino con la mira (✥ mover, ↔ escala, ⟲ giro, 📌 clavo) y los 4 puntos de las esquinas →
   transparencia graduable → guardar (el nombre se edita arriba). La imagen es una malla (grilla) deformable por clavos.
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
    var ok = p && p.id && isFinite(p.w) && isFinite(p.h) && p.w > 0 && p.h > 0 && Array.isArray(p.c) && p.c.length === 4 &&
      p.c.every(function (q) { return Array.isArray(q) && isFinite(q[0]) && isFinite(q[1]); });
    if (ok && p.g && !(Array.isArray(p.g) && p.g.length === 441 && p.g.every(function (q) { return Array.isArray(q) && isFinite(q[0]) && isFinite(q[1]); }))) delete p.g;
    return ok;
  }
  function load() {
    try { var a = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(a) ? a.filter(valid) : []; } catch (e) { return []; }
  }
  var planos = load();
  function persist() { try { localStorage.setItem(KEY, JSON.stringify(planos)); } catch (e) { if (typeof toast === 'function') toast({ type: 'error', title: 'No se pudo guardar', message: 'El almacenamiento del navegador está lleno o bloqueado.' }); } }
  function getMap() { try { return (typeof map !== 'undefined' && map && map.getContainer) ? map : null; } catch (e) { return null; } }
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

  // ---------- Malla: el plano es una grilla de 20×20 celdas cuyos vértices se mueven (masa que se estira) ----------
  var NG = 20, NV = (NG + 1) * (NG + 1);
  function gridFromCorners(cs) {   // cs: 4 esquinas L.LatLng (TL, TR, BR, BL) → vértices proyectados
    var P = cs.map(function (c) { return M.project(c); }), g = [], i, j;
    for (j = 0; j <= NG; j++) for (i = 0; i <= NG; i++) {
      var u = i / NG, v = j / NG;
      g.push(L.point((1 - v) * ((1 - u) * P[0].x + u * P[1].x) + v * ((1 - u) * P[3].x + u * P[2].x), (1 - v) * ((1 - u) * P[0].y + u * P[1].y) + v * ((1 - u) * P[3].y + u * P[2].y)));
    }
    return g;
  }
  function gridCorners(g) { return [g[0], g[NG], g[NV - 1], g[NG * (NG + 1)]].map(function (q) { return M.unproject(q); }); }
  function gridFromMeta(p) {
    if (p.g) return p.g.map(function (q) { return M.project(L.latLng(q[0], q[1])); });
    return gridFromCorners(p.c.map(function (q) { return L.latLng(q[0], q[1]); }));
  }
  /** Posición proyectada del punto de la imagen (u,v ∈ 0..1) según la malla */
  function meshPos(g, u, v) {
    var x = Math.min(NG, Math.max(0, u * NG)), y = Math.min(NG, Math.max(0, v * NG)), i = Math.min(NG - 1, Math.floor(x)), j = Math.min(NG - 1, Math.floor(y)), fu = x - i, fv = y - j;
    var a = g[j * (NG + 1) + i], b = g[j * (NG + 1) + i + 1], c = g[(j + 1) * (NG + 1) + i], d = g[(j + 1) * (NG + 1) + i + 1];
    return L.point((1 - fv) * ((1 - fu) * a.x + fu * b.x) + fv * ((1 - fu) * c.x + fu * d.x), (1 - fv) * ((1 - fu) * a.y + fu * b.y) + fv * ((1 - fu) * c.y + fu * d.y));
  }
  /** Inversa: dado un punto proyectado, devuelve {u,v} de la imagen (o null si cae fuera del plano) */
  function meshUV(g, P) {
    function bary(a, b, c) {
      var d1x = b.x - a.x, d1y = b.y - a.y, d2x = c.x - a.x, d2y = c.y - a.y, det = d1x * d2y - d2x * d1y; if (!det) return null;
      var px = P.x - a.x, py = P.y - a.y, s1 = (px * d2y - d2x * py) / det, t1 = (d1x * py - px * d1y) / det;
      return (s1 >= -1e-9 && t1 >= -1e-9 && s1 + t1 <= 1 + 1e-9) ? [s1, t1] : null;
    }
    for (var j = 0; j < NG; j++) for (var i = 0; i < NG; i++) {
      var a = g[j * (NG + 1) + i], b = g[j * (NG + 1) + i + 1], c = g[(j + 1) * (NG + 1) + i], d = g[(j + 1) * (NG + 1) + i + 1], r = bary(a, b, c);
      if (r) return { u: (i + r[0]) / NG, v: (j + r[1]) / NG };
      r = bary(d, c, b);
      if (r) return { u: (i + 1 - r[0]) / NG, v: (j + 1 - r[1]) / NG };
    }
    return null;
  }
  /** Peso de influencia (0..1) del punto activo A frente a los puntos fijos (clavos, otras esquinas): vale 1 sobre A, 0 sobre cada fijo
      y varía suave entre ambos (ponderación por distancia inversa). bg > 0 agrega un «fijo» lejano que apaga el efecto a distancia. */
  function infl(A, fixed, bg, x, y) {
    var dx = x - A.x, dy = y - A.y, d2 = dx * dx + dy * dy;
    if (d2 < 1e-9) return 1;
    var sf = bg, i;
    for (i = 0; i < fixed.length; i++) {
      var ex = x - fixed[i].x, ey = y - fixed[i].y, e2 = ex * ex + ey * ey;
      if (e2 < 1e-9) return 0;
      sf += 1 / e2;
    }
    var sa = 1 / d2;
    return sa / (sa + sf);
  }

  // ---------- Capa: la imagen, en un plano propio entre los mosaicos y las mediciones ----------
  // Sin clavos es un rectángulo (transformación CSS, rápida); con clavos se dibuja la malla en un canvas.
  function Overlay(p, url) {
    this.p = p; this.grid = gridFromMeta(p); this.warped = !!p.g;
    var im = this.img = document.createElement('img');
    im.className = 'pl-img leaflet-zoom-animated'; im.alt = ''; im.draggable = false;
    im.style.width = p.w + 'px'; im.style.height = p.h + 'px'; im.style.opacity = p.op;
    var self = this; im.onload = function () { if (self.warped) self.update(); };
    im.src = url;
    var m = getMap(); this.pane = m && m.getPane('planoPane'); if (this.pane) this.pane.appendChild(im);
    this.cv = null; this.update();
  }
  Overlay.prototype.update = function (zoom, center) {
    var m = getMap(); if (!m) return;
    var g = this.grid;
    if (!this.warped) {
      if (this.cv) this.cv.style.display = 'none';
      this.img.style.display = '';
      var pts = [g[0], g[NG], g[NV - 1], g[NG * (NG + 1)]].map(function (q) { var c = M.unproject(q); return zoom == null ? m.latLngToLayerPoint(c) : m._latLngToNewLayerPoint(c, zoom, center); });
      var t = cssFor(this.p.w, this.p.h, pts);
      if (t) this.img.style.transform = t;
      return;
    }
    this.img.style.display = 'none';
    if (zoom != null) { if (this.cv) this.cv.style.visibility = 'hidden'; return; }   // durante la animación de zoom se redibuja al terminar
    this.draw();
  };
  Overlay.prototype.draw = function () {   // los redibujados se juntan en uno por cuadro
    var self = this; if (this.raf) return;
    this.raf = requestAnimationFrame(function () { self.raf = 0; self.drawNow(); });
  };
  Overlay.prototype.drawNow = function () {
    var m = getMap(); if (!m || !this.pane || !this.warped || !this.img.complete || !this.img.naturalWidth) return;
    if (!this.tex) {   // textura reducida (máx. 1024 px): dibujar la foto completa en cada triángulo era lo que volvía lento el arrastre
      var sc0 = Math.min(1, 1024 / Math.max(this.p.w, this.p.h)), tc = document.createElement('canvas');
      tc.width = Math.max(1, Math.round(this.p.w * sc0)); tc.height = Math.max(1, Math.round(this.p.h * sc0));
      tc.getContext('2d').drawImage(this.img, 0, 0, tc.width, tc.height); this.tex = tc; this.sc = tc.width / this.p.w;
    }
    var tStart = performance.now(), sz = m.getSize(), dpr = Math.min(2, window.devicePixelRatio || 1), cv = this.cv;
    if (!cv) { cv = this.cv = document.createElement('canvas'); cv.className = 'pl-cv'; cv.style.opacity = this.img.style.opacity; this.pane.appendChild(cv); }
    var W = Math.round(sz.x * dpr), H = Math.round(sz.y * dpr);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; cv.style.width = sz.x + 'px'; cv.style.height = sz.y + 'px'; }
    cv.style.display = ''; cv.style.visibility = this.hidden ? 'hidden' : '';
    var tl = m.containerPointToLayerPoint(L.point(0, 0)); L.DomUtil.setPosition(cv, tl);
    var z = m.getZoom(), org = m.getPixelOrigin(), g = this.grid, pts = new Array(NV), i, j;
    for (i = 0; i < NV; i++) { var q = m.project(M.unproject(g[i]), z); pts[i] = { x: q.x - org.x - tl.x, y: q.y - org.y - tl.y }; }
    var ctx = cv.getContext('2d'); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H);
    var w = this.tex.width, h = this.tex.height, img = this.tex;
    function tri(s0, s1, s2, t0, t1, t2) {
      var minx = Math.min(s0.x, s1.x, s2.x), maxx = Math.max(s0.x, s1.x, s2.x), miny = Math.min(s0.y, s1.y, s2.y), maxy = Math.max(s0.y, s1.y, s2.y);
      if (maxx < -4 || maxy < -4 || minx > sz.x + 4 || miny > sz.y + 4) return;
      var dx1 = t1.x - t0.x, dy1 = t1.y - t0.y, dx2 = t2.x - t0.x, dy2 = t2.y - t0.y, det = dx1 * dy2 - dx2 * dy1; if (!det) return;
      var sx1 = s1.x - s0.x, sy1 = s1.y - s0.y, sx2 = s2.x - s0.x, sy2 = s2.y - s0.y;
      var a = (sx1 * dy2 - sx2 * dy1) / det, c = (sx2 * dx1 - sx1 * dx2) / det, b = (sy1 * dy2 - sy2 * dy1) / det, d = (sy2 * dx1 - sy1 * dx2) / det;
      var e = s0.x - a * t0.x - c * t0.y, f = s0.y - b * t0.x - d * t0.y, cx = (s0.x + s1.x + s2.x) / 3, cy = (s0.y + s1.y + s2.y) / 3;
      function ex(pt) { var vx = pt.x - cx, vy = pt.y - cy, l = Math.sqrt(vx * vx + vy * vy) || 1; return [pt.x + vx / l * 0.7, pt.y + vy / l * 0.7]; }
      var A = ex(s0), B = ex(s1), C = ex(s2);
      ctx.save(); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.lineTo(C[0], C[1]); ctx.closePath(); ctx.clip();
      ctx.transform(a, b, c, d, e, f);
      var bx = Math.max(0, Math.floor(Math.min(t0.x, t1.x, t2.x) - 1)), by = Math.max(0, Math.floor(Math.min(t0.y, t1.y, t2.y) - 1)),
          bw = Math.min(w, Math.ceil(Math.max(t0.x, t1.x, t2.x) + 1)) - bx, bh = Math.min(h, Math.ceil(Math.max(t0.y, t1.y, t2.y) + 1)) - by;
      if (bw > 0 && bh > 0) ctx.drawImage(img, bx, by, bw, bh, bx, by, bw, bh);
      ctx.restore();
    }
    var st = (this.fast && (this.est == null || this.est > 12)) ? 2 : 1;   // al arrastrar se usa media resolución de malla solo si el dibujo completo tarda (si no, no hay cambio visible al tocar/soltar)
    for (j = 0; j < NG; j += st) for (i = 0; i < NG; i += st) {
      var k00 = j * (NG + 1) + i, k10 = k00 + st, k01 = k00 + st * (NG + 1), k11 = k01 + st;
      var t00 = { x: i / NG * w, y: j / NG * h }, t10 = { x: (i + st) / NG * w, y: j / NG * h }, t01 = { x: i / NG * w, y: (j + st) / NG * h }, t11 = { x: (i + st) / NG * w, y: (j + st) / NG * h };
      tri(pts[k00], pts[k10], pts[k01], t00, t10, t01);
      tri(pts[k10], pts[k11], pts[k01], t10, t11, t01);
    }
    var ms = performance.now() - tStart; this.est = st === 2 ? ms * 3 : ms;
  };
  Overlay.prototype.set = function (grid, warped) { this.grid = grid; this.warped = !!warped; this.update(); };
  Overlay.prototype.setFast = function (on) { this.fast = !!on; if (!on && this.warped) this.draw(); };
  Overlay.prototype.setOpacity = function (o) { this.img.style.opacity = o; if (this.cv) this.cv.style.opacity = o; };
  Overlay.prototype.hide = function (on) { this.hidden = !!on; this.img.style.visibility = on ? 'hidden' : ''; if (this.cv) this.cv.style.visibility = on ? 'hidden' : ''; };
  Overlay.prototype.remove = function () { if (this.raf) cancelAnimationFrame(this.raf); this.raf = 0; [this.img, this.cv].forEach(function (e) { if (e && e.parentNode) e.parentNode.removeChild(e); }); };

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
  var raf = 0;
  function redrawWarped() {   // al mover el mapa solo los planos con malla necesitan redibujarse
    if (raf) return;
    raf = requestAnimationFrame(function () {
      raf = 0;
      Object.keys(saved).forEach(function (k) { if (saved[k].warped) saved[k].draw(); });
      if (ed && ed.layer && ed.layer.warped) ed.layer.draw();
    });
  }

  // ---------- Edición ----------
  // Una sola herramienta: la MIRA, fija en pantalla (no se aleja con el zoom). El punto del mapa que queda bajo la mira es el pivote.
  // Tres asas a su alrededor: ✥ mueve el plano, ↔ cambia la escala y ⟲ lo gira; al tocar ↔ o ⟲ el plano queda «clavado» en la mira.
  // Para trabajar otro sector se mueve el mapa hasta que ese sector quede bajo la mira.
  var planoMode = false, ed = null, pendingEdit = null, drag = null;

  function projC(c) { return M.project(c); }
  function unprojC(p) { return M.unproject(p); }

  var GR = 96, GRIP = { m: [-GR, 0], s: [GR, 0], r: [0, -GR], n: [0, GR] };
  var mira = { x: 0, y: 0 }, miraEl = null;
  var ICON = {
    m: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/></svg>',
    s: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4"/></svg>',
    r: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v5h-5"/></svg>'
  };
  ICON.n = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6l-1 6 3 3H7l3-3-1-6zM12 12v9"/></svg>';
  var TITLE = { m: 'Mover el plano', s: 'Escala', r: 'Girar', n: 'Clavar este punto' };
  function buildMira() {
    var m = getMap(); if (!m || miraEl) return;
    miraEl = document.createElement('div'); miraEl.id = 'planoMira'; miraEl.className = 'pl-off';
    var h = '<svg class="pm-lines" width="2" height="2">';
    ['m', 's', 'r', 'n'].forEach(function (k) { h += '<line data-l="' + k + '" x1="0" y1="0" x2="' + GRIP[k][0] + '" y2="' + GRIP[k][1] + '"/>'; });
    h += '</svg><div class="pm-ring"></div>';
    ['m', 's', 'r', 'n'].forEach(function (k) { h += '<button type="button" class="pm-g pm-' + k + '" data-g="' + k + '" aria-label="' + TITLE[k] + '" title="' + TITLE[k] + '">' + ICON[k] + '</button>'; });
    miraEl.innerHTML = h;
    m.getContainer().appendChild(miraEl);
    ['m', 's', 'r', 'n'].forEach(function (k) {
      var g = miraEl.querySelector('.pm-g[data-g="' + k + '"]');
      g.style.transform = 'translate(' + GRIP[k][0] + 'px,' + GRIP[k][1] + 'px)';
      if (k === 'n') g.addEventListener('click', function (e) { e.stopPropagation(); addNail(); });
      else g.addEventListener('pointerdown', function (e) { startGrip(k, e); }, { passive: false });
      ['touchstart', 'mousedown', 'dblclick'].concat(k === 'n' ? [] : ['click']).forEach(function (t) { g.addEventListener(t, function (e) { e.stopPropagation(); }); });
    });
  }
  function placeMira(reset) {
    var m = getMap(); if (!m || !miraEl) return;
    var sz = m.getSize(), lo = 70 + GR + 24, hi = sz.x - GR - 24;
    if (reset || !mira.x) { mira.x = Math.round(sz.x * 0.55); mira.y = Math.round(Math.max(200, Math.min(sz.y * 0.36, sz.y - 340))); }
    mira.x = Math.max(Math.min(lo, hi), Math.min(hi, mira.x));
    mira.y = Math.max(GR + 30, Math.min(sz.y - 40, mira.y));
    miraEl.style.transform = 'translate(' + mira.x + 'px,' + mira.y + 'px)';
  }
  function showMira(on) {
    buildMira(); if (!miraEl) return;
    miraEl.classList.toggle('pl-off', !on);
    if (on) placeMira(!mira.x);
  }
  function setGripPos(k, dx, dy) {
    var g = miraEl.querySelector('.pm-g[data-g="' + k + '"]'), l = miraEl.querySelector('line[data-l="' + k + '"]');
    g.style.transform = 'translate(' + (GRIP[k][0] + dx) + 'px,' + (GRIP[k][1] + dy) + 'px)';
    l.setAttribute('x2', GRIP[k][0] + dx); l.setAttribute('y2', GRIP[k][1] + dy);
  }
  function applyGrid(g, warped) { ed.grid = g; ed.corners = gridCorners(g); ed.warped = !!warped; ed.layer.set(g, warped); placePins(); }

  // ---------- Clavos: puntos que quedan fijos mientras se sigue ajustando otro sector ----------
  function nailIcon() { return L.divIcon({ className: 'pl-nailmk', html: '<span></span>', iconSize: [30, 30], iconAnchor: [15, 15] }); }
  function dropNails() { var m = getMap(); if (ed && ed.nails) ed.nails.forEach(function (n) { if (n.mk && m) m.removeLayer(n.mk); }); if (ed) ed.nails = []; }
  // Deshacer / rehacer (etapa 2): instantáneas de la malla y de los clavos
  var undoS = [], redoS = [], curStep = 0;
  function snap() { return { g: ed.grid.slice(), w: ed.warped, n: ed.nails.map(function (n) { return { u: n.u, v: n.v, P: n.P }; }) }; }
  function pushUndo() { if (!ed) return; undoS.push(snap()); if (undoS.length > 40) undoS.shift(); redoS = []; syncUI(); }
  function restoreSnap(s) {
    dropNails(); applyGrid(s.g, s.w);
    s.n.forEach(function (x) { mkNail(x.u, x.v, x.P); });
    ed.dirty = true; updateHint(); syncUI();
  }
  function doUndo() {
    if (!ed || drag || (curStep !== 1 && curStep !== 4)) return;
    if (!undoS.length) { if (curStep === 1) rescale(); return; }   // sin ajustes por deshacer: «deshacer» retrocede de etapa (desbloquea y vuelve a acomodar)
    redoS.push(snap()); restoreSnap(undoS.pop());
  }
  function doRedo() { if (!ed || drag || !redoS.length || (curStep !== 1 && curStep !== 4)) return; undoS.push(snap()); restoreSnap(redoS.pop()); }
  function mkNail(u, v, P) {
    var m = getMap(); if (!m || !ed) return null;
    var n = { u: u, v: v, P: P };
    n.mk = L.marker(unprojC(P), { icon: nailIcon(), interactive: true, keyboard: false, zIndexOffset: 700 }).addTo(m);
    n.mk.on('click', function (ev) { if (ev.originalEvent) { L.DomEvent.stopPropagation(ev); } pushUndo(); ed.nails = ed.nails.filter(function (x) { return x !== n; }); m.removeLayer(n.mk); updateHint(); say({ type: 'info', title: 'Clavo quitado', message: '', duration: 1200 }); });
    ed.nails.push(n); return n;
  }
  function addNail() {
    var m = getMap(); if (!m || !ed || drag) return;
    var P = projC(m.containerPointToLatLng(L.point(mira.x, mira.y))), uv = meshUV(ed.grid, P);
    if (!uv) { say({ type: 'info', title: 'Clavo', message: 'La mira está fuera del plano: ponela sobre un punto del plano.', duration: 2500 }); return; }
    pushUndo(); mkNail(uv.u, uv.v, P); updateHint();
  }
  var HINT_PATH = {
    m: '<path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/>',
    s: '<path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4"/>',
    r: '<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v5h-5"/>',
    n: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>'
  };
  function updateHint() {
    if (curStep === 4) { updateHintN(); return; }
    var h = $('planoModeHint'); if (!h || !ed) return;
    var k = ed.nails.length;
    var hi = function (key, col) { return '<svg class="pl-hint-ic" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="' + col + '" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + HINT_PATH[key] + '</svg>'; };
    var iM = hi('m', '#ec4899'), iS = hi('s', '#38bdf8'), iR = hi('r', '#a78bfa'), iN = hi('n', '#22c55e');
    h.innerHTML = k ? k + (k === 1 ? ' clavo puesto' : ' clavos puestos') + ' (tocalo para quitarlo). Los puntos ' + iM + ' de las esquinas tiran de las puntas. Cuando esté listo, tocá el disquete para guardar.' : '3 · Ajuste fino con la mira: ' + iM + ' mueve, ' + iS + ' escala, ' + iR + ' gira y ' + iN + ' clava el punto; los puntos ' + iM + ' de las esquinas tiran de las puntas. Cuando esté listo, tocá el disquete para guardar. El candado vuelve a acomodar.';
  }

  function startGrip(k, e) {
    var m = getMap(); if (!m || !ed || drag) return;
    e.preventDefault(); e.stopPropagation();
    var rect = m.getContainer().getBoundingClientRect();
    var P0 = projC(m.containerPointToLatLng(L.point(mira.x, mira.y)));   // el punto bajo la mira queda clavado
    var g0 = projC(m.containerPointToLatLng(L.point(mira.x + GRIP[k][0], mira.y + GRIP[k][1])));
    pushUndo();
    drag = { k: k, id: e.pointerId, base: ed.grid.slice(), nails: ed.nails.map(function (n) { return { p: meshPos(ed.grid, n.u, n.v), q: n.P }; }), P0: P0, g0: g0, f0: { x: e.clientX - rect.left, y: e.clientY - rect.top }, fx: 0, fy: 0, el: e.currentTarget };
    drag.fx = drag.f0.x; drag.fy = drag.f0.y;
    body.classList.add('is-dragging'); miraEl.classList.add('pm-active'); if (ed.layer) ed.layer.setFast(true);
    m.dragging.disable(); m.touchZoom.disable(); m.doubleClickZoom.disable(); m.scrollWheelZoom.disable();
    try { drag.el.setPointerCapture(e.pointerId); } catch (er) {}
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', endDrag); window.addEventListener('pointercancel', endDrag);
  }
  function onMove(e) {
    if (!drag || (drag.id != null && e.pointerId !== drag.id)) return;
    e.preventDefault();
    var m = getMap(), rect = m.getContainer().getBoundingClientRect(), x = e.clientX - rect.left, y = e.clientY - rect.top;
    if (drag.k === 'k') { drag.rx = x; drag.ry = y; } else { drag.rfx = x; drag.rfy = y; }
    drag.dirty = true;
    if (!drag.fr) drag.fr = requestAnimationFrame(flushDrag);   // un solo cálculo por cuadro con la última posición del dedo
  }
  var SLOP = 4, LIFT_D = 70, GAIN = 0.4;   // GAIN: la mira/asa recorre solo ~40 % de lo que se mueve el dedo (más control y precisión)
  function slopped(d, x, y, x0, y0) {   // zona muerta de 4 px al tocar, sin salto: el movimiento arranca desde cero al superarla
    var dx = x - x0, dy = y - y0;
    if (!d.engaged) { var l = Math.sqrt(dx * dx + dy * dy); if (l < SLOP) return [x0, y0]; d.engaged = true; d.sx = dx / l * SLOP; d.sy = dy / l * SLOP; }
    return [x0 + (x - d.sx - x0) * GAIN, y0 + (y - d.sy - y0) * GAIN];
  }
  function flushDrag() {
    var d = drag; if (!d) return; d.fr = 0; if (!d.dirty) return; d.dirty = false;
    var p;
    if (d.k === 'k') {
      p = slopped(d, d.rx, d.ry, d.x0, d.y0); d.x = p[0]; d.y = p[1];
      var mv = Math.sqrt((d.x - d.x0) * (d.x - d.x0) + (d.y - d.y0) * (d.y - d.y0)), t = Math.min(1, mv / LIFT_D), k = t * t * (3 - 2 * t);
      d.ox = d.fox * (1 - k); d.oy = d.foy + (-OFF() - d.foy) * k;   // la esquina sube hacia la mira de a poco, según cuánto se movió el dedo (no al tocar)
      moveTo();
    } else { p = slopped(d, d.rfx, d.rfy, d.f0.x, d.f0.y); d.fx = p[0]; d.fy = p[1]; moveGrip(); }
  }

  // ---------- Chinches de las 4 esquinas: tiran de las puntas (con clavos el plano se estira como masa; sin clavos escala y gira rígido) ----------
  var pins = [];
  var FINGER = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/></svg>';
  function pinIcon(i) { return L.divIcon({ className: 'pl-pin pl-k', html: '<span>' + FINGER + '</span>', iconSize: [44, 44], iconAnchor: [22, 22] }); }
  function clearPins() { var m = getMap(); pins.forEach(function (k) { if (m) m.removeLayer(k); }); pins = []; }
  function placePins() {
    var m = getMap(); if (!m || !ed || curStep !== 1) return;
    if (!pins.length) {
      for (var i = 0; i < 4; i++) {
        var k = L.marker(ed.corners[i], { icon: pinIcon(i), interactive: true, keyboard: false, zIndexOffset: 500 }).addTo(m);
        (function (idx, mk) { var el = mk.getElement(); if (el) { el.style.touchAction = 'none'; el.addEventListener('pointerdown', function (e) { startPin(idx, e); }, { passive: false }); } })(i, k);
        pins.push(k);
      }
    } else pins.forEach(function (k, i) { k.setLatLng(ed.corners[i]); });
  }
  var OFF = function () { try { return typeof OFFSET === 'number' ? OFFSET : 70; } catch (e) { return 70; } };
  function cornersP(g) { return [g[0], g[NG], g[NV - 1], g[NG * (NG + 1)]]; }
  function startPin(idx, e) {
    var m = getMap(); if (!m || !ed || drag) return;
    e.preventDefault(); e.stopPropagation();
    var rect = m.getContainer().getBoundingClientRect(), fx = e.clientX - rect.left, fy = e.clientY - rect.top;
    var curPx = m.latLngToContainerPoint(ed.corners[idx]);
    pushUndo();
    drag = { k: 'k', idx: idx, base: ed.grid.slice(), corn: cornersP(ed.grid).slice(), nails: ed.nails.map(function (n) { return { p: meshPos(ed.grid, n.u, n.v), q: n.P }; }),
      x: fx, y: fy, ox: curPx.x - fx, oy: curPx.y - fy, id: e.pointerId, anim: null };
    body.classList.add('is-dragging');
    m.dragging.disable(); m.touchZoom.disable(); m.doubleClickZoom.disable(); m.scrollWheelZoom.disable();
    var el = pins[idx].getElement(); if (el) el.style.opacity = '0';
    if (ed.layer) ed.layer.setFast(true);
    drag.aim = L.marker(ed.corners[idx], { icon: L.divIcon({ className: 'vertex-marker dragging pl-aim', iconSize: [64, 64], iconAnchor: [32, 32] }), interactive: false, keyboard: false, zIndexOffset: 1000 }).addTo(m);
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', endDrag); window.addEventListener('pointercancel', endDrag);
    drag.x0 = fx; drag.y0 = fy; drag.fox = drag.ox; drag.foy = drag.oy;
  }
  function moveTo() {
    var m = getMap(), d = drag; if (!m || !d || !ed || d.k !== 'k') return;
    var tl = m.containerPointToLatLng(L.point(d.x + d.ox, d.y + d.oy)), T = projC(tl), b = d.base, cn = d.corn, out, warped;
    if (!d.nails.length) {   // sin clavos: la esquina escala y gira todo el plano alrededor de la esquina opuesta
      var A = cn[(d.idx + 2) % 4], v0x = cn[d.idx].x - A.x, v0y = cn[d.idx].y - A.y, n2 = v0x * v0x + v0y * v0y;
      if (n2 < 1e-9) return;
      var v1x = T.x - A.x, v1y = T.y - A.y, zr = (v1x * v0x + v1y * v0y) / n2, zi = (v1y * v0x - v1x * v0y) / n2, mag = Math.sqrt(zr * zr + zi * zi);
      if (mag < 0.02 || mag > 60) return;
      out = b.map(function (q) { var px = q.x - A.x, py = q.y - A.y; return L.point(A.x + zr * px - zi * py, A.y + zi * px + zr * py); });
      warped = ed.warped;
    } else {                 // con clavos: se tira de la punta; los clavos y las otras tres esquinas quedan fijos y el efecto se reparte suave
      var fx = d.nails.map(function (n) { return n.p; }), i, tx = T.x - cn[d.idx].x, ty = T.y - cn[d.idx].y;
      for (i = 0; i < 4; i++) if (i !== d.idx) fx.push(cn[i]);
      out = b.map(function (q) { var w = infl(cn[d.idx], fx, 0, q.x, q.y); return L.point(q.x + tx * w, q.y + ty * w); });
      warped = true;
    }
    applyGrid(out, warped);
    if (d.aim) d.aim.setLatLng(tl);
    var fing = m.containerPointToLatLng(L.point(d.x, d.y));
    if (!d.guide) d.guide = L.polyline([fing, tl], { color: '#ec4899', weight: 1.5, opacity: .5, dashArray: '3,3', interactive: false }).addTo(m); else d.guide.setLatLngs([fing, tl]);
  }
  function moveGrip() {
    var m = getMap(), d = drag; if (!m || !d || !ed) return;
    var dx = d.fx - d.f0.x, dy = d.fy - d.f0.y;
    var T = projC(m.containerPointToLatLng(L.point(mira.x + GRIP[d.k][0] + dx, mira.y + GRIP[d.k][1] + dy))), N = d.P0, fixed = d.nails.map(function (n) { return n.p; }), bg = 0, out;
    if (fixed.length) {   // con clavos el ajuste es local: se apaga a una distancia del orden de la que hay entre la mira y el clavo más cercano
      var dm = Infinity; fixed.forEach(function (f) { dm = Math.min(dm, Math.sqrt((f.x - N.x) * (f.x - N.x) + (f.y - N.y) * (f.y - N.y))); });
      if (dm > 1e-6) bg = 1 / (4 * dm * dm);
    }
    if (d.k === 'm') {
      var tx = T.x - d.g0.x, ty = T.y - d.g0.y;
      out = d.base.map(function (v) { var w = infl(N, fixed, bg, v.x, v.y); return L.point(v.x + tx * w, v.y + ty * w); });
    } else {
      var a0x = d.g0.x - N.x, a0y = d.g0.y - N.y, dd = a0x * a0x + a0y * a0y;
      if (dd < 1e-9) return;
      var e1x = T.x - N.x, e1y = T.y - N.y, kr = (e1x * a0x + e1y * a0y) / dd, ki = 0;
      if (d.k === 'r') { ki = (e1y * a0x - e1x * a0y) / dd; var gm = Math.sqrt(kr * kr + ki * ki); if (gm < 1e-9) return; kr /= gm; ki /= gm; }
      else if (kr < 0.02 || kr > 60) return;
      out = d.base.map(function (v) { var w = infl(N, fixed, bg, v.x, v.y), vx = v.x - N.x, vy = v.y - N.y; return L.point(v.x + w * ((kr - 1) * vx - ki * vy), v.y + w * (ki * vx + (kr - 1) * vy)); });
    }
    applyGrid(out, ed.warped || d.nails.length > 0);
    setGripPos(d.k, dx, dy);
  }
  function endDrag() {
    var m = getMap(); if (!drag) return;
    window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', endDrag); window.removeEventListener('pointercancel', endDrag);
    if (drag.fr) { cancelAnimationFrame(drag.fr); drag.fr = 0; }
    if (drag.dirty) flushDrag();
    var k = drag.k;
    if (k === 'k') { if (drag.anim) cancelAnimationFrame(drag.anim); [drag.aim, drag.guide].forEach(function (l) { if (l && m) m.removeLayer(l); }); pins.forEach(function (pk) { var el = pk.getElement(); if (el) el.style.opacity = ''; }); }
    drag = null;
    body.classList.remove('is-dragging'); if (miraEl) { miraEl.classList.remove('pm-active'); if (k !== 'k') setGripPos(k, 0, 0); }
    if (m) { m.dragging.enable(); m.touchZoom.enable(); m.doubleClickZoom.enable(); m.scrollWheelZoom.enable(); }
    if (ed) { ed.dirty = true; if (ed.layer) ed.layer.setFast(false); }
    if (k === 'k') placePins();
  }

  function setNoteOpen(v) { var pp = $('planoPanel'), b = $('planoNoteBtn'); if (pp) pp.classList.toggle('pl-note-open', !!v); if (b) b.setAttribute('aria-expanded', v ? 'true' : 'false'); }
  (function () { var b = $('planoNoteBtn'); if (b) b.onclick = function () { var pp = $('planoPanel'); setNoteOpen(!pp.classList.contains('pl-note-open')); if (pp.classList.contains('pl-note-open')) { try { $('planoNoteIn').focus(); } catch (e) {} } }; })();
  function setStep(n) {
    curStep = n;
    ['planoStep0', 'planoStep1', null, 'planoStepS', 'planoStepN'].forEach(function (id, i) { var e = id && $(id); if (e) e.classList.toggle('pl-off', i !== n); });
    var nr = $('planoNameRow'); if (nr) nr.classList.toggle('pl-off', !ed || n === 0);
    if (ed && !ed._nameSet) { ed._nameSet = true; $('planoNameIn').value = ed.name || ''; var ni0 = $('planoNoteIn'); if (ni0) { ni0.value = ed.note || ''; setNoteOpen(!!(ed.note && String(ed.note).trim())); } }
    var pi = $('planoNameIn'); if (pi) pi.placeholder = nextName('Plano', planos);
    showMira(n === 1 && !!ed);
    document.body.classList.toggle('plano-simple', isSimple());
    simShow(n === 4 && !!ed);
    showSliders(!!ed);   // con una imagen en edición el zoom del mapa es continuo (sin saltos al soltar)
    if (n === 1 && ed) placePins(); else clearPins();
    syncUI();
  }
  function setOpacityUI(op) {
    var v = Math.round(op * 100), r = $('planoOp'); if (r) r.value = String(v);
    var t = $('planoOpV'); if (t) t.textContent = v + '%';
    var r2 = $('planoOpS'); if (r2) r2.value = String(v);
    var t2 = $('planoOpSV'); if (t2) t2.textContent = v + '%';
    var r3 = $('planoOpN'); if (r3) r3.value = String(v);
    var t3 = $('planoOpNV'); if (t3) t3.textContent = v + '%';
  }
  function applyOp(v) {
    if (!ed) return;
    ed.op = ed.p.op = v / 100; ed.layer.setOpacity(ed.op); if (flEl) flEl.style.opacity = ed.op; setOpacityUI(ed.op); ed.dirty = true;
  }

  // ---------- Etapa 1: la imagen flota fija en la pantalla y el mapa se mueve y hace zoom por su cuenta ----------
  var flEl = null, flImg = true;
  function flApply() { if (!flEl || !ed || !ed.fl) return; var f = ed.fl; flEl.style.transform = 'matrix(' + f.a + ',' + f.b + ',' + f.c + ',' + f.d + ',' + f.e + ',' + f.f + ')'; }
  function flCorners() {
    var f = ed.fl, w = ed.p.w, h = ed.p.h;
    return [[0, 0], [w, 0], [w, h], [0, h]].map(function (q) { return L.point(f.a * q[0] + f.c * q[1] + f.e, f.b * q[0] + f.d * q[1] + f.f); });
  }
  function flWho(img) {
    if (flEl) flEl.classList.toggle('nodrag', !img);
    flImg = !!img;
    var a = $('planoMove'); if (a) a.setAttribute('aria-pressed', img ? 'true' : 'false');
  }
  function showFloat(on) {
    var m = getMap(); if (!m) return;
    if (!on) { if (flEl && flEl.parentNode) flEl.parentNode.removeChild(flEl); flEl = null; return; }
    if (flEl || !ed) return;
    var im = flEl = document.createElement('img');
    im.className = 'pl-float'; im.alt = ''; im.draggable = false;
    im.style.width = ed.p.w + 'px'; im.style.height = ed.p.h + 'px'; im.style.opacity = ed.op;
    im.src = ed.layer.img.src;
    m.getContainer().appendChild(im);
    flApply();
    // Con «Mapa imagen» activo, la imagen se acomoda con los dedos: uno arrastra; dos arrastran, escalan y giran (pellizco).
    var IMG_GAIN = 0.5;   // etapa 1: la imagen recorre ~50 % de lo que se mueve el dedo (el pellizco escala y gira igual)
    var pts = {}, base = null, start = null;
    function rebase() {
      if (!ed || !ed.fl) { base = null; return; }
      base = Object.assign({}, ed.fl);
      var ids = Object.keys(pts);
      start = ids.map(function (k) { return { x: pts[k].x, y: pts[k].y }; });
    }
    function moveTo() {
      if (!base || !start || !ed || !ed.fl) return;
      var ids = Object.keys(pts);
      if (ids.length === 1) {
        var q = pts[ids[0]], p = start[0];
        ed.fl = { a: base.a, b: base.b, c: base.c, d: base.d, e: base.e + (q.x - p.x) * IMG_GAIN, f: base.f + (q.y - p.y) * IMG_GAIN };
      } else if (ids.length >= 2) {
        var p1 = start[0], p2 = start[1], q1 = pts[ids[0]], q2 = pts[ids[1]];
        var dpx = p2.x - p1.x, dpy = p2.y - p1.y, dqx = q2.x - q1.x, dqy = q2.y - q1.y;
        var lp = Math.hypot(dpx, dpy) || 1, s = Math.hypot(dqx, dqy) / lp;
        var th = Math.atan2(dqy, dqx) - Math.atan2(dpy, dpx);
        while (th > Math.PI) th -= 2 * Math.PI; while (th < -Math.PI) th += 2 * Math.PI;
        var wt = Math.max(0, Math.min(1, (lp - 20) / 40)); wt = wt * wt * (3 - 2 * wt);   // dedos muy juntos: escala y giro se atenúan (evita saltos); desde 60 px es exacto
        s = Math.pow(Math.max(s, 0.01), wt); th *= wt;
        var cs = Math.cos(th) * s, sn = Math.sin(th) * s;
        var pmx = (p1.x + p2.x) / 2, pmy = (p1.y + p2.y) / 2, qmx = pmx + ((q1.x + q2.x) / 2 - pmx) * IMG_GAIN, qmy = pmy + ((q1.y + q2.y) / 2 - pmy) * IMG_GAIN;
        var ex = base.e - pmx, ey = base.f - pmy;
        ed.fl = { a: cs * base.a - sn * base.b, b: sn * base.a + cs * base.b, c: cs * base.c - sn * base.d, d: sn * base.c + cs * base.d,
                  e: qmx + cs * ex - sn * ey, f: qmy + sn * ex + cs * ey };
      }
      ed.dirty = true; flApply();
    }
    im.addEventListener('pointerdown', function (e) {
      pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      try { im.setPointerCapture(e.pointerId); } catch (x) {}
      rebase(); e.preventDefault();
    });
    im.addEventListener('pointermove', function (e) {
      if (!pts[e.pointerId]) return;
      pts[e.pointerId] = { x: e.clientX, y: e.clientY }; moveTo(); e.preventDefault();
    });
    var up = function (e) { delete pts[e.pointerId]; rebase(); };
    im.addEventListener('pointerup', up); im.addEventListener('pointercancel', up);
    // que el mapa de abajo no haga zoom/arrastre con los mismos dedos
    ['touchstart', 'touchmove', 'mousedown', 'click', 'dblclick', 'wheel'].forEach(function (t) { im.addEventListener(t, function (e) { e.stopPropagation(); if (e.cancelable && t.indexOf('touch') === 0) e.preventDefault(); }, { passive: false }); });
    flWho(true);
  }
  // Etapa 1: el zoom del mapa es continuo (sin saltos de nivel) para acomodarlo con el pellizco
  var slSnap = null;
  function showSliders(on) {
    var m = getMap(); if (!m) return;
    if (!on) { if (slSnap !== null) { m.options.zoomSnap = slSnap; slSnap = null; } return; }
    if (slSnap === null) { slSnap = m.options.zoomSnap; m.options.zoomSnap = 0; }
  }
  function fixScale() {
    var m = getMap(); if (!m || !ed || !ed.fl) return;
    var cs = flCorners().map(function (q) { return m.containerPointToLatLng(q); });
    ed.p.c = cs.map(function (c) { return [c.lat, c.lng]; });
    ed.fl = null; showFloat(false);
    ed.layer.hide(false); applyGrid(gridFromCorners(cs), false);
    setStep(1); updateHint();
  }
  function rescale() {   // vuelve de la etapa 2 a la 1 (solo si todavía no se deformó nada)
    var m = getMap(); if (!m || !ed || drag) return;
    if (ed.warped || ed.nails.length) { say({ type: 'info', title: 'Ya tiene clavos o deformación', message: 'No se puede volver a la etapa de escala sin perderlos. Quitá los clavos o ajustá con las asas.', duration: 4500 }); return; }
    var tl = m.getPixelBounds().min, z = m.getZoom();   // sin redondear (latLngToContainerPoint redondea a píxel): al volver a la etapa 1 y bloquear, el plano no se corre
    var c = ed.corners.map(function (q) { return m.project(q, z).subtract(tl); }), w = ed.p.w, h = ed.p.h;
    ed.fl = { a: (c[1].x - c[0].x) / w, b: (c[1].y - c[0].y) / w, c: (c[3].x - c[0].x) / h, d: (c[3].y - c[0].y) / h, e: c[0].x, f: c[0].y };
    ed.layer.hide(true); showFloat(true); flWho(true); setStep(3);
  }


  // ---------- Modo simple: una sola etapa. El plano está pegado al mapa; un selector decide qué se mueve con los dedos ----------
  function isSimple() { return true; }   // el modo clásico se quitó de Ajustes (código latente)
  var simImg = true, simFine = false, simMode = 'map', gestEl = null, trayEl = null, ghostEl = null;
  var gP = {}, gS = null, gMoved = false, gRaf = 0, gT0 = 0, GAIN_S = 0.3, GAIN_R = 0.6;
  function gCnt() { return Object.keys(gP).length; }
  function pxOf(P, m, z, min) { return m.project(unprojC(P), z).subtract(min); }
  function updateHintN() {
    var h = $('planoHintN'); if (!h || !ed) return;
    trayCount();
    h.textContent = simMode === 'map'
      ? 'Mapa y plano se mueven juntos: centrá, acercá, alejá.'
      : simMode === 'img'
        ? '1 dedo mueve; 2 dedos escalan y giran, sin deformar.'
        : 'Con zoom: lo que ves se deforma; lo de fuera queda fijo.';
  }
  function setSimMode(md) {
    simMode = md; simImg = md !== 'map'; simFine = md === 'fine';
    [['planoSegMap', 'map'], ['planoSegImg', 'img'], ['planoSegFine', 'fine']].forEach(function (x) { var e = $(x[0]); if (e) e.setAttribute('aria-pressed', simMode === x[1] ? 'true' : 'false'); });
    if (gestEl) gestEl.style.display = (simImg && curStep === 4 && ed) ? '' : 'none';
    gP = {}; gS = null; updateHintN();
  }
  function trayCount() { var n = $('plTrayN'); if (n) n.textContent = ed ? String(ed.nails.length) : '0'; }
  function simShow(on) {
    var m = getMap(); if (!m) return;
    if (!on) {
      if (gestEl) gestEl.style.display = 'none';
      if (trayEl) trayEl.disabled = true;
      if (ghostEl) ghostEl.classList.add('pl-off');
      gP = {}; gS = null; return;
    }
    if (!gestEl) buildSim(m);
    trayEl.disabled = false;
    setSimMode(simMode);
    trayCount();
  }
  function simBase() {   // fotografía de la malla y de los clavos en píxeles del mapa; el mapa no se mueve mientras se ajusta la imagen
    var m = getMap(); if (!m || !ed) return null;
    var z = m.getZoom(), min = m.getPixelBounds().min;
    var g0 = ed.grid.map(function (q) { return pxOf(q, m, z, min); });
    var nl = ed.nails.map(function (n) { return pxOf(n.P, m, z, min); });
    var diag = Math.hypot(g0[NV - 1].x - g0[0].x, g0[NV - 1].y - g0[0].y) || 1, R = Math.max(40, diag * 0.15);
    var w = g0.map(function (q) {
      var s = 0;
      for (var i = 0; i < nl.length; i++) { var e = Math.hypot(q.x - nl[i].x, q.y - nl[i].y); if (e < 1e-6) return 0; var r = R / e; s += r * r * r; }
      return 1 / (1 + s);
    });
    var ids = Object.keys(gP);
    // Ancla fuera de pantalla: lo que se ve se mueve completo y lo que queda fuera se va frenando en una franja de media pantalla (el ajuste es proporcional al zoom)
    var sz = m.getSize(), Bv = Math.max(80, Math.min(sz.x, sz.y) * 0.5);
    for (var kv = 0; simFine && kv < w.length; kv++) {
      var ox = Math.max(-g0[kv].x, g0[kv].x - sz.x, 0), oy = Math.max(-g0[kv].y, g0[kv].y - sz.y, 0), tv = Math.max(0, 1 - Math.hypot(ox, oy) / Bv);
      w[kv] *= tv * tv * (3 - 2 * tv);
    }
    if (nl.length && ids.length) {   // con clavos, el ajuste es local: solo se deforma el entorno de los dedos (caída gaussiana); sin clavos se mueve toda la imagen
      var cx = 0, cy = 0; ids.forEach(function (k) { cx += gP[k].x; cy += gP[k].y; });
      var cp = m.containerPointToLatLng(L.point(cx / ids.length - m.getContainer().getBoundingClientRect().left, cy / ids.length - m.getContainer().getBoundingClientRect().top)), cq = pxOf(projC(cp), m, z, min), Rg = Math.max(60, diag * 0.28);
      for (var k = 0; k < w.length; k++) { var d = Math.hypot(g0[k].x - cq.x, g0[k].y - cq.y) / Rg; w[k] *= Math.exp(-d * d); }
    }
    return { m: m, z: z, min: min, g0: g0, w: w, nl: nl, start: ids.map(function (k) { return { id: k, x: gP[k].x, y: gP[k].y }; }) };
  }
  function simXform(S) {   // devuelve f(x,y) → [x',y'] según los dedos actuales respecto de los iniciales
    var st = S.start; if (!st.length) return null;
    var cur = st.map(function (s) { return gP[s.id]; }); if (cur.some(function (c) { return !c; })) return null;
    if (st.length === 1) { var dx = (cur[0].x - st[0].x) * GAIN_S, dy = (cur[0].y - st[0].y) * GAIN_S; return function (x, y) { return [x + dx, y + dy]; }; }
    var p1 = st[0], p2 = st[1], q1 = cur[0], q2 = cur[1];
    var dpx = p2.x - p1.x, dpy = p2.y - p1.y, dqx = q2.x - q1.x, dqy = q2.y - q1.y;
    var lp = Math.hypot(dpx, dpy) || 1, s = Math.hypot(dqx, dqy) / lp;
    var th = Math.atan2(dqy, dqx) - Math.atan2(dpy, dpx);
    while (th > Math.PI) th -= 2 * Math.PI; while (th < -Math.PI) th += 2 * Math.PI;
    var wt = Math.max(0, Math.min(1, (lp - 20) / 40)); wt = wt * wt * (3 - 2 * wt);
    s = Math.pow(Math.max(s, 0.01), wt * GAIN_R); th *= wt * GAIN_R;
    var cs = Math.cos(th) * s, sn = Math.sin(th) * s;
    var pmx = (p1.x + p2.x) / 2, pmy = (p1.y + p2.y) / 2, qmx = pmx + ((q1.x + q2.x) / 2 - pmx) * GAIN_S, qmy = pmy + ((q1.y + q2.y) / 2 - pmy) * GAIN_S;
    return function (x, y) { var ex = x - pmx, ey = y - pmy; return [qmx + cs * ex - sn * ey, qmy + sn * ex + cs * ey]; };
  }
  function simFlush() {
    gRaf = 0; if (!gS || !ed) return;
    var f = simXform(gS); if (!f) return;
    var out = new Array(gS.g0.length), m = gS.m;
    for (var k = 0; k < out.length; k++) {
      var q = gS.g0[k], t = f(q.x, q.y), w = gS.w[k];
      var x = q.x + w * (t[0] - q.x), y = q.y + w * (t[1] - q.y);
      out[k] = projC(m.unproject(L.point(x, y).add(gS.min), gS.z));
    }
    ed.layer.setFast(true);
    if (!ed.warped && gS.w.some(function (x) { return x < 0.999; })) ed.warped = true;   // con pesos < 1 la malla deja de ser una transformación de las 4 esquinas: se dibuja y se guarda como malla
    applyGrid(out, ed.warped || ed.nails.length > 0);
    ed.dirty = true;
  }
  function simRebase() { gS = gCnt() ? simBase() : null; }
  function simTapNail(x, y) {
    var m = getMap(); if (!m || !ed) return false;
    var r = m.getContainer().getBoundingClientRect(), best = null, bd = 28;
    ed.nails.forEach(function (n) { var c = m.latLngToContainerPoint(unprojC(n.P)), d = Math.hypot(c.x + r.left - x, c.y + r.top - y); if (d < bd) { bd = d; best = n; } });
    if (!best) return false;
    pushUndo(); ed.nails = ed.nails.filter(function (q) { return q !== best; }); m.removeLayer(best.mk); updateHint(); trayCount();
    say({ type: 'info', title: 'Clavo quitado', message: '', duration: 1500 });
    return true;
  }
  function buildSim(m) {
    var c = m.getContainer();
    gestEl = document.createElement('div'); gestEl.id = 'plGest'; gestEl.style.display = 'none'; c.appendChild(gestEl);
    ['touchstart', 'touchmove', 'mousedown', 'click', 'dblclick', 'wheel', 'contextmenu'].forEach(function (t) { gestEl.addEventListener(t, function (e) { e.stopPropagation(); if (e.cancelable && t !== 'click') e.preventDefault(); }, { passive: false }); });
    gestEl.addEventListener('pointerdown', function (e) {
      if (!ed) return;
      if (!gCnt()) { gMoved = false; gT0 = Date.now(); }
      gP[e.pointerId] = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY };
      try { gestEl.setPointerCapture(e.pointerId); } catch (x) {}
      simRebase(); e.preventDefault();
    });
    gestEl.addEventListener('pointermove', function (e) {
      var p = gP[e.pointerId]; if (!p || !ed) return;
      p.x = e.clientX; p.y = e.clientY;
      if (!gMoved) {
        if (Math.hypot(p.x - p.x0, p.y - p.y0) < 6 && gCnt() === 1) return;   // zona muerta: un toque no mueve la imagen
        gMoved = true; pushUndo(); simRebase();
      }
      if (!gRaf) gRaf = requestAnimationFrame(simFlush);
      e.preventDefault();
    });
    var up = function (e) {
      var p = gP[e.pointerId]; if (!p) return;
      var wasTap = !gMoved && gCnt() === 1 && Date.now() - gT0 < 500;
      if (gRaf) { cancelAnimationFrame(gRaf); simFlush(); }
      delete gP[e.pointerId];
      if (wasTap) simTapNail(e.clientX, e.clientY);
      if (gCnt()) simRebase(); else { gS = null; if (ed && ed.layer) ed.layer.setFast(false); }
    };
    gestEl.addEventListener('pointerup', up); gestEl.addEventListener('pointercancel', up);
    // Bandeja de clavos (borde derecho): se arrastra un clavo hasta el mapa
    trayEl = $('planoNail');
    ghostEl = document.createElement('div'); ghostEl.id = 'plGhost'; ghostEl.className = 'pl-off'; ghostEl.innerHTML = '<span></span>'; document.body.appendChild(ghostEl);
    var ghosting = null, TIP = 64;
    function gpos(e) { ghostEl.style.transform = 'translate(' + e.clientX + 'px,' + (e.clientY - TIP) + 'px)'; }
    trayEl.addEventListener('pointerdown', function (e) {
      if (!ed) return; ghosting = e.pointerId;
      try { trayEl.setPointerCapture(e.pointerId); } catch (x) {}
      ghostEl.classList.remove('pl-off'); trayEl.classList.add('pl-hold'); gpos(e); e.preventDefault();
    });
    trayEl.addEventListener('pointermove', function (e) { if (ghosting === e.pointerId) { gpos(e); e.preventDefault(); } });
    var drop = function (e) {
      if (ghosting !== e.pointerId) return; ghosting = null;
      ghostEl.classList.add('pl-off'); trayEl.classList.remove('pl-hold');
      if (e.type === 'pointercancel' || !ed) return;
      var mm = getMap(), r = mm.getContainer().getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - TIP - r.top;
      var P = projC(mm.containerPointToLatLng(L.point(x, y))), uv = meshUV(ed.grid, P);
      if (!uv) { say({ type: 'info', title: 'Clavo', message: 'Soltalo sobre el plano.', duration: 2200 }); return; }
      pushUndo(); mkNail(uv.u, uv.v, P); updateHint(); trayCount();
      try { if (navigator.vibrate) navigator.vibrate(18); } catch (x) {}
    };
    trayEl.addEventListener('pointerup', drop); trayEl.addEventListener('pointercancel', drop);
    $('planoSegImg').onclick = function () { setSimMode('img'); };
    $('planoSegMap').onclick = function () { setSimMode('map'); };
    $('planoSegFine').onclick = function () { setSimMode('fine'); };
  }

  /** Pone la imagen en el centro del mapa, entera */
  function startEdit(o) {
    var m = getMap(); if (!m) return;
    var corners, fl0 = null;
    if (o.c) corners = o.c.map(function (q) { return L.latLng(q[0], q[1]); });
    else {
      var sz = m.getSize(), k = Math.min(sz.x * 0.78 / o.w, sz.y * 0.4 / o.h), w = o.w * k, h = o.h * k, cx = sz.x / 2, cy = sz.y * 0.36;
      fl0 = { a: k, b: 0, c: 0, d: k, e: cx - w / 2, f: cy - h / 2 };
      corners = [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]].map(function (q) { return m.containerPointToLatLng(L.point(q[0], q[1])); });
    }
    var p = { id: o.id || 'p' + Date.now().toString(36) + Math.random().toString(16).slice(2, 5), w: o.w, h: o.h, c: corners.map(function (c) { return [c.lat, c.lng]; }), op: o.op == null ? 0.6 : o.op };
    if (o.g) p.g = o.g;
    ed = { id: p.id, isNew: !o.id, name: o.name || '', note: o.note || '', blob: o.blob || null, corners: corners, op: p.op, p: p, dirty: false, nails: [], warped: !!o.g };
    ed.grid = gridFromMeta(p);
    if (ed.id && !ed.isNew) renderSaved();   // el guardado se oculta mientras se ajusta
    undoS = []; redoS = [];
    ed.layer = new Overlay(p, o.url);
    setOpacityUI(p.op); closeBar();
    if (isSimple()) { simMode = 'map'; setStep(4); }   // modo simple: una sola etapa, el plano ya está pegado al mapa
    else if (fl0) { ed.fl = fl0; ed.layer.hide(true); showFloat(true); flWho(true); setStep(3); }   // imagen nueva: etapa 1 (escala gruesa)
    else {
      setStep(1);
      // Plano ya guardado: se entra en la etapa 1 (mover, escalar y girar toda la imagen). Si tiene deformación o ajuste fino, volver a la etapa 1 la perdería: se queda en la etapa 2
      if (!ed.isNew) { if (!ed.warped) toScaleStage(p); else say({ type: 'info', title: 'Plano con ajuste fino', message: 'Se edita con las asas; ✥ mueve todo el plano.', duration: 3000 }); }
    }
    updateHint();
    syncUI();
  }
  // La imagen flota fija en la pantalla mientras se mueve el mapa: si el plano no está a la vista, el mapa va primero a él (sin animación) para que la imagen no quede fuera
  function toScaleStage(p) {
    var m = getMap(); if (!m || !ed) return;
    try { var b = L.latLngBounds(p.c.map(function (q) { return L.latLng(q[0], q[1]); })); if (!m.getBounds().intersects(b)) m.fitBounds(b, { padding: [40, 40], maxZoom: 21, animate: false }); } catch (e) {}
    rescale();
  }
  function endEdit(keepMode) {
    if (drag) endDrag();
    showFloat(false); showSliders(false); simShow(false);
    dropNails(); clearPins();
    if (ed && ed.layer) ed.layer.remove();
    if (ed && ed.tmpUrl) { try { URL.revokeObjectURL(ed.tmpUrl); } catch (e) {} }
    ed = null; undoS = []; redoS = [];
    renderSaved();
    if (keepMode && planoMode) setStep(0); else showMira(false);
    syncUI();
  }
  function syncUI() {
    var busy = !!ed;
    function dis(id, v) { var e = $(id); if (e) e.disabled = !!v; }
    dis('planoPick', busy); dis('planoNail', !busy || curStep !== 4); dis('planoActSave', !busy || (curStep !== 1 && curStep !== 4)); dis('planoActDel', !busy);
    dis('planoUndo', !busy || (curStep !== 1 && curStep !== 4)); dis('planoRedo', !busy || (curStep !== 1 && curStep !== 4) || !redoS.length);
    var st1 = busy && curStep === 3, st2 = busy && curStep === 1;
    dis('planoMove', !st1); dis('planoLock', !(st1 || st2));
    var mv = $('planoMove'); if (mv) mv.setAttribute('aria-pressed', st1 && flImg ? 'true' : 'false');
    var lk = $('planoLock'); if (lk) { lk.setAttribute('aria-pressed', st2 ? 'true' : 'false'); lk.innerHTML = st2 ? LOCK_ON : LOCK_OFF; lk.title = st2 ? 'Desbloquear (volver a acomodar la imagen)' : 'Bloquear: la imagen queda fija en el mapa'; }
  }
  var SVG0 = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
  var LOCK_ON = SVG0 + '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>', LOCK_OFF = SVG0 + '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>';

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
    // la capa del mapa (satelital o calles) la elige el usuario: se respeta la que estaba abierta
    setStep(0); syncUI();
    if (pendingEdit) {
      var id = pendingEdit; pendingEdit = null;
      var p = planos.filter(function (x) { return x.id === id; })[0];
      if (p) imgUrl(p.id).then(function (u) { if (!planoMode) return; startEdit({ id: p.id, name: p.name, note: p.note, w: p.w, h: p.h, c: p.c, g: p.g, op: p.op, url: u }); fitIfOut(p); }).catch(function () { say({ type: 'error', title: 'Plano', message: 'No se encontró la imagen de este plano.' }); });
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
  /** Al editar: si el plano ya está a la vista no se toca el zoom; solo se encuadra si quedó fuera de pantalla */
  function fitIfOut(p) { var m = getMap(); if (!m) return; try { if (m.getBounds().intersects(L.latLngBounds(p.c.map(function (q) { return L.latLng(q[0], q[1]); })))) return; } catch (e) {} fit(p); }
  function fit(p) { var m = getMap(); if (!m) return; try { m.fitBounds(L.latLngBounds(p.c.map(function (q) { return L.latLng(q[0], q[1]); })), { padding: [40, 40], maxZoom: 21 }); } catch (e) {} }

  // ---------- Barra de transparencia de un plano guardado ----------
  var barId = null;
  function askRemove(p) {   // borrar un plano guardado (desde la lista y desde la barra de consulta), con confirmación
    var run = function () { planos = planos.filter(function (x) { return x.id !== p.id; }); persist(); delImg(p.id); forgetUrl(p.id); if (barId === p.id) closeBar(); renderSaved(); renderList(); };
    if (typeof window.confirmDelete === 'function') window.confirmDelete('el plano «' + (p.name || 'Plano') + '»').then(function (ok) { if (ok) run(); });
    else if (window.confirm('¿Borrar el plano?')) run();
  }
  function closeBar() { var n0 = $('planoBarName'); if (n0 && n0.tagName === 'INPUT') n0.blur(); barId = null; var b = $('planoBar'); if (b) b.classList.add('pl-off'); }
  function openBar(p, ev) {
    if (!ui || planoMode) return;
    var n0 = $('planoBarName'); if (n0 && n0.tagName === 'INPUT') n0.blur();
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
    if (planoMode) { var p = byId(id); pendingEdit = null; imgUrl(id).then(function (u) { startEdit({ id: p.id, name: p.name, note: p.note, w: p.w, h: p.h, c: p.c, g: p.g, op: p.op, url: u }); fitIfOut(p); }); return; }
    $('modePlanoBtn').click();
  }

  // ---------- Lista de planos guardados ----------
  function closeList() { var l = $('planoList'); if (l) l.classList.add('hidden'); }
  var listFilter = '';
  /** Distancia desde tu ubicación al plano: 0 si estás dentro de su recuadro; si no, al borde más cercano */
  function planoDist(p, ll) {
    var c = (p.c || []).map(function (q) { return { lat: q[0], lng: q[1] }; });
    if (c.length < 3) return { d: Infinity, inside: false };
    var inside = false;
    for (var i = 0, j = c.length - 1; i < c.length; j = i++) {
      if (((c[i].lat > ll.lat) !== (c[j].lat > ll.lat)) && (ll.lng < (c[j].lng - c[i].lng) * (ll.lat - c[i].lat) / (c[j].lat - c[i].lat) + c[i].lng)) inside = !inside;
    }
    if (inside) return { d: 0, inside: true };
    return { d: window.MVprox.path(ll, c.concat([c[0]])), inside: false };
  }
  function renderList() {
    var box = $('planoItems'); if (!box) return;
    box.innerHTML = '';
    var U = window.MVui || {}, q = listFilter.trim().toLowerCase();
    var rows = planos.filter(function (p) { return !q || String(p.name || '').toLowerCase().indexOf(q) >= 0; });
    var P = window.MVprox, ll = P && P.ll(), dd = {};
    if (ll) {   // más cercanos a tu ubicación primero (0 si estás dentro del plano)
      rows.forEach(function (p) { dd[p.id] = planoDist(p, ll); });
      rows = rows.map(function (p, i) { return { p: p, i: i }; }).sort(function (a, b) { return (dd[a.p.id].d - dd[b.p.id].d) || (a.i - b.i); }).map(function (x) { return x.p; });
    }
    box.dataset.order = rows.map(function (p) { return p.id; }).join('|');
    if (!ll && rows.length && P) { var hn = document.createElement('div'); hn.className = 'nogps text-[10px] text-slate-500 px-1 pb-1'; hn.textContent = P.hint; box.appendChild(hn); }
    if (!rows.length) { var e = document.createElement('p'); e.className = 'text-xs text-slate-500 text-center py-4'; e.textContent = q ? 'Sin resultados.' : 'Todavía no hay planos guardados. Se crean con la herramienta Plano (la última de la columna).'; box.appendChild(e); }
    rows.forEach(function (p) {
      var card = document.createElement('div'); card.className = 'bg-slate-950 border border-slate-800 rounded-xl p-3'; card.dataset.id = p.id;
      card.innerHTML = '<div class="flex items-center gap-2"><img data-th alt="" class="pl-th"><div class="flex-1 min-w-0"><div class="font-bold text-xs truncate" data-nm></div><div class="text-[10px] text-slate-500" data-sm></div></div></div><div class="flex items-center gap-1.5 mt-2" data-btns></div>';
      card.querySelector('[data-nm]').textContent = p.name || 'Plano';
      card.querySelector('[data-sm]').textContent = (p.ts ? (typeof createdTs === 'function' ? createdTs(p.ts) : new Date(p.ts).toLocaleDateString('es-AR')) : '') + ' · transparencia ' + Math.round((p.op == null ? .6 : p.op) * 100) + '%' + (dd[p.id] ? ' · ' + P.label(dd[p.id]) : '');
      if (p.note && String(p.note).trim()) { var nn = document.createElement('div'); nn.className = 'text-[11px] text-slate-300 mt-1 whitespace-pre-wrap'; nn.textContent = p.note; card.querySelector('.flex-1').appendChild(nn); }
      var th = card.querySelector('[data-th]'); imgUrl(p.id).then(function (u) { th.src = u; }).catch(function () { th.style.visibility = 'hidden'; });
      var btns = card.querySelector('[data-btns]'), hid = !!p.hidden;
      function mk(cls, label, html, fn) { var b = document.createElement('button'); b.type = 'button'; b.className = cls; b.style.cssText = U.IB_STYLE || 'height:40px'; b.title = label; b.setAttribute('aria-label', label); if (label === 'Mostrar' || label === 'Ocultar') b.setAttribute('data-vis', '1'); b.innerHTML = html; b.onclick = fn; btns.appendChild(b); return b; }
      mk(hid ? U.VIS_OFF_CLS : U.VIS_ON_CLS, hid ? 'Mostrar' : 'Ocultar', hid ? U.ICO.eyeOff : U.ICO.eye, function () { p.hidden = !p.hidden; persist(); renderSaved(); renderList(); });
      mk(U.GO_BTN_CLS, 'Ir', U.ICO.go, function () {
        if (p.hidden) { p.hidden = false; persist(); renderSaved(); }
        fit(p); closeList(); setTimeout(function () { openBar(p); }, 350);
      });
      mk(U.EDIT_CLS, 'Ajustar', U.ICO.edit, function () { editSaved(p.id); });
      mk((U.DEL_CLS || (U.IB + 'text-red-500')), 'Borrar', '<i data-lucide="trash-2" class="w-5 h-5"></i>', function () { askRemove(p); });
      box.appendChild(card);
    });
    if (window.lucide) lucide.createIcons();
  }

  window.MedidorPlanos = {
    refresh: function () { renderSaved(); },
    refreshProx: function () {   // al llegar una posición nueva: reordena si cambió el orden
      var box = $('planoItems'), P = window.MVprox; if (!box || !P) return;
      var sc = box.scrollTop, sp = box.parentElement ? box.parentElement.scrollTop : 0;
      renderList(); box.scrollTop = sc; if (box.parentElement) box.parentElement.scrollTop = sp;
    },
    totalN: function () { return planos.length; },
    hiddenN: function () { return planos.filter(function (p) { return p.hidden; }).length; },
    busy: function () { return !!(planoMode && ed); },
    count: function () { return planos.length; },
    // Copia de seguridad: metadatos + imagen (data URL) de cada plano; se importa con el mismo botón «Importar»
    /** v2-508: quita varios (con sus imágenes); devuelve la función que los repone */
    isHidden: function (id) { return planos.some(function (x) { return x.id === id && x.hidden; }); },
    setHidden: function (ids, v) { planos.forEach(function (x) { if (!ids || ids.indexOf(x.id) >= 0) x.hidden = v; }); persist(); renderSaved(); renderList(); },
    remove: function (ids) {
      return Promise.all(ids.map(function (id) { return idb('readonly', function (st) { return st.get(id); }).catch(function () { return null; }); })).then(function (im) {
        var old = planos; planos = old.filter(function (x) { return ids.indexOf(x.id) < 0; }); persist();
        ids.forEach(function (id) { delImg(id); forgetUrl(id); if (barId === id) closeBar(); }); renderSaved(); renderList();
        return function () {
          return Promise.all(ids.map(function (id, i) { return im[i] ? idb('readwrite', function (st) { return st.put(im[i], id); }) : null; })).then(function () { planos = MVrestore(old, planos, ids); persist(); renderSaved(); renderList(); });
        };
      });
    },
    exportAll: function (ids) {
      function dataUrlOf(id) {
        return idb('readonly', function (st) { return st.get(id); }).then(function (v) {
          if (!v || !v.buf) return null;
          return new Promise(function (res, rej) { var fr = new FileReader(); fr.onload = function () { res(fr.result); }; fr.onerror = function () { rej(fr.error); }; fr.readAsDataURL(new Blob([v.buf], { type: v.type || 'image/jpeg' })); });
        });
      }
      return Promise.all(planos.filter(function (p) { return !ids || ids.indexOf(p.id) >= 0; }).map(function (p) { return dataUrlOf(p.id).then(function (u) { return u ? Object.assign({}, p, { img: u }) : null; }); })).then(function (a) {
        return { format: 'medidor-planos', version: 1, date: new Date().toISOString(), planos: a.filter(Boolean) };
      });
    },
    importAll: function (obj) {
      var list = (obj && Array.isArray(obj.planos)) ? obj.planos : [], added = 0, dupes = 0, bad = 0;
      function toBlob(u) {
        var m = /^data:(image\/[a-z+.-]+);base64,(.*)$/i.exec(String(u || '')); if (!m) return null;
        var bin = atob(m[2]), n = bin.length, ar = new Uint8Array(n); for (var i = 0; i < n; i++) ar[i] = bin.charCodeAt(i);
        return new Blob([ar], { type: m[1] });
      }
      var chain = Promise.resolve();
      list.forEach(function (it) {
        chain = chain.then(function () {
          var blob = null; try { blob = toBlob(it && it.img); } catch (e) {}
          if (!blob) { bad++; return; }
          var meta = Object.assign({}, it); delete meta.img;
          if (planos.some(function (q) { return q.w === meta.w && q.h === meta.h && q.name === meta.name && q.c && meta.c && q.c[0][0] === meta.c[0][0] && q.c[0][1] === meta.c[0][1]; })) { dupes++; return; }
          meta.id = 'p' + Date.now().toString(36) + Math.random().toString(16).slice(2, 6);
          if (!valid(meta)) { bad++; return; }
          return putImg(meta.id, blob).then(function () { planos.push(meta); added++; }, function () { bad++; });
        });
      });
      return chain.then(function () { if (added) { persist(); renderSaved(); } return { added: added, dupes: dupes, bad: bad }; });
    },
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
    m.on('resize', function () { placeMira(false); });
    m.on('zoom viewreset zoomend resize', function () { updateAll(); });
    m.on('move', redrawWarped);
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
    }).then(function () { b.style.opacity = ''; syncUI(); });   // syncUI decide si «Subir imagen» queda habilitado (no si ya hay una imagen en edición)
  };

  var op = $('planoOp');
  op.addEventListener('input', function () {
    applyOp(op.value);
  });
  $('planoOpS').addEventListener('input', function () { applyOp(this.value); });
  $('planoOpN').addEventListener('input', function () { applyOp(this.value); });
  $('planoMove').onclick = function () { if (curStep === 3) { flWho(!flImg); syncUI(); } };
  $('planoLock').onclick = function () { if (curStep === 3) fixScale(); else if (curStep === 1) rescale(); };
  (function () {   // manija: toque o deslizar hacia abajo/arriba achica/agranda el panel (quedan título e íconos)
    var g = $('planoGrab'), panel = $('planoPanel'); if (!g || !panel) return;
    function apply(min) { panel.classList.toggle('pl-min', !!min); g.setAttribute('aria-expanded', String(!min)); }
    g.onclick = function () { apply(!panel.classList.contains('pl-min')); };
    var y0 = null;
    g.addEventListener('touchstart', function (e) { y0 = e.touches[0].clientY; }, { passive: true });
    g.addEventListener('touchmove', function (e) { if (y0 === null) return; var dy = e.touches[0].clientY - y0; if (dy > 24) { apply(true); y0 = null; } else if (dy < -24) { apply(false); y0 = null; } e.preventDefault(); }, { passive: false });
    g.addEventListener('touchend', function () { y0 = null; });
  })();
  $('planoUndo').onclick = doUndo; $('planoRedo').onclick = doRedo;
  $('planoActSave').onclick = function () { if (ed && (curStep === 1 || curStep === 4)) finishSave(); };

  // Cerrar: sale del modo Plano (si hay un plano sin guardar, antes pide confirmar el descarte)
  $('planoClose').onclick = function () { var b = $('viewVerBtn'); if (b) b.click(); };
  $('planoActDel').onclick = function () {
    if (!ed) return;
    askDiscard(function () { var wasSaved = !ed.isNew; endEdit(true); if (wasSaved) { var b = $('viewVerBtn'); if (b) b.click(); } });
  };
  function finishSave() {
    var name = $('planoNameIn').value.trim().slice(0, 60) || nextName('Plano', planos);
    var cs = ed.corners.map(function (c) { return [c.lat, c.lng]; });
    var done = function () {
      var id = ed.id, isNew = ed.isNew;
      var meta = byId(id);
      var gg = ed.warped ? ed.grid.map(function (q) { var c = M.unproject(q); return [Math.round(c.lat * 1e8) / 1e8, Math.round(c.lng * 1e8) / 1e8]; }) : null;
      var noteV = ($('planoNoteIn') ? $('planoNoteIn').value.trim().slice(0, 2000) : '');
      if (meta) { meta.name = name; if (noteV) meta.note = noteV; else delete meta.note; meta.c = cs; meta.op = ed.op; if (gg) meta.g = gg; else delete meta.g; }
      else { meta = { id: id, name: name, note: noteV || undefined, w: ed.p.w, h: ed.p.h, c: cs, op: ed.op, hidden: false, ts: Date.now() }; if (gg) meta.g = gg; planos.push(meta); }
      persist(); endEdit(false);
      var vb = $('viewVerBtn'); if (planoMode && vb) vb.click();   // sale a Ver (el handler cierra el modo) y se abre la barra de transparencia
      setTimeout(function () { renderSaved(); openBar(meta); }, 250);
      say({ type: 'success', title: isNew ? 'Plano guardado' : 'Plano actualizado', message: '«' + name + '». Tocalo en el mapa para cambiar la transparencia; está en Guardados > Planos.', duration: 3500 });
      if (window.warnIfKindHidden) warnIfKindHidden('plano', name, 1);
    };
    if (ed.isNew) {
      putImg(ed.id, ed.blob).then(done).catch(function () {
        say({ type: 'error', title: 'No se pudo guardar la imagen', message: 'Este navegador no deja guardar la imagen (¿modo privado o sin espacio?). El ajuste sigue en pantalla.', duration: 7000 });
        setStep(isSimple() ? 4 : 1);
      });
    } else done();
  }
  (function () { var c = $('planoNameClr'), i = $('planoNameIn'); if (!c || !i) return; c.addEventListener('pointerdown', function (e) { e.preventDefault(); }); c.onclick = function () { i.value = ''; i.focus(); i.dispatchEvent(new Event('input', { bubbles: true })); }; })();
  $('planoNameIn').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); if (ed && (curStep === 1 || curStep === 4)) finishSave(); else e.target.blur(); } });

  // Barra de transparencia (planos guardados)
  $('planoBarOp').addEventListener('input', function () {
    var p = barId && byId(barId); if (!p) return;
    p.op = this.value / 100; $('planoBarOpV').textContent = this.value + '%';
    if (saved[p.id]) saved[p.id].setOpacity(p.op);
  });
  $('planoBarOp').addEventListener('change', function () { persist(); });
  $('planoBarClose').onclick = closeBar;
  // Lápiz: edita el nombre del plano guardado (el título de la barra pasa a ser un campo de texto)
  $('planoBarRename').onclick = function () {
    var p = barId && byId(barId), nm = $('planoBarName'); if (!p || !nm || nm.tagName === 'INPUT') return;
    var inp = document.createElement('input'); inp.type = 'text'; inp.maxLength = 60; inp.className = 'pl-nm-in'; inp.id = 'planoBarName'; inp.value = p.name || ''; inp.setAttribute('aria-label', 'Nombre del plano'); inp.autocomplete = 'off';
    var done = false;
    function back(save) {
      if (done) return; done = true;
      if (save) { var v = inp.value.trim().slice(0, 60); if (v) p.name = v; else delete p.name; persist(); try { renderList(); } catch (e) {} }
      var b = document.createElement('b'); b.id = 'planoBarName'; b.textContent = p.name || 'Plano';
      if (inp.parentNode) inp.parentNode.replaceChild(b, inp);
    }
    inp.onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); back(true); } else if (e.key === 'Escape') back(false); };
    inp.onblur = function () { back(true); };
    nm.parentNode.replaceChild(inp, nm); inp.focus(); inp.select();
  };
  // Editar: ajusta posición, forma y nombre del plano (el nombre se cambia en el panel de edición)
  $('planoBarRename').onclick = function () { if (barId) editSaved(barId); };
  $('planoBarDel').onclick = function () { var q = barId && byId(barId); if (q) askRemove(q); };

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
    if (l && !l.classList.contains('hidden') && !e.target.closest('#planoList, #fmPlano, .toast')) closeList();
  }, true);
  ['tpSearch', 'tpFolder', 'modePoiBtn', 'modePolyBtn', 'modeLineBtn', 'modeTrackBtn', 'modeFreeBtn', 'modeRingBtn', 'modePlanoBtn'].forEach(function (id) {
    var b = $(id); if (b) b.addEventListener('click', function () { closeList(); if (id !== 'modePlanoBtn') closeBar(); }, true);
  });
  // abrir otra lista cierra esta
  ['fmPoi', 'fmPolygon', 'fmLine', 'fmTrack', 'fmFree', 'fmRing'].forEach(function (id) { var b = $(id); if (b) b.addEventListener('click', closeList, true); });
  var n0 = $('fmPlanoN'); if (n0) n0.textContent = String(planos.length);
  syncUI();
})();
