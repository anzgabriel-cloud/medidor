window.MV = window.MV || {}; window.MV.informe = '2026.12.25-v2-502';   // versión: debe coincidir con app.js (se controla al iniciar)
/* [informe.js] Informe PDF de una superficie guardada: forma del polígono dibujada en vectores + cuadros de vértices
   (coordenadas, altitud, ángulo) y lados (longitud, rumbos). El PDF se arma acá mismo (sin librerías, funciona sin conexión;
   solo las altitudes necesitan conexión la primera vez). Tipografía estándar Helvetica, ya incluida en cualquier lector. */
(function () {
  'use strict';
  // ---------- anchos Helvetica (AFM) de los caracteres 32..126, en milésimas de em ----------
  const W_REG = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
  const W_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
  const SPECIAL_W = { 176: 400, 178: 333, 179: 333, 183: 278, 215: 584, 177: 584, 8211: 556, 8212: 1000, 8226: 350, 8230: 1000 };
  const CP1252 = { 8364: 0x80, 8211: 0x96, 8212: 0x97, 8216: 0x91, 8217: 0x92, 8220: 0x93, 8221: 0x94, 8226: 0x95, 8230: 0x85 };
  const SPACES = [0xA0, 0x2002, 0x2003, 0x2009, 0x200A, 0x202F, 0x205F];

  /** Texto → códigos cp1252 (lo que lee la fuente WinAnsi); lo que no existe se descarta o pasa a «?» */
  function enc(s) {
    const out = [];
    for (const ch of String(s == null ? '' : s)) {
      const c = ch.codePointAt(0);
      if (c < 32) continue;
      if (c < 127) out.push(c);
      else if (SPACES.indexOf(c) >= 0) out.push(32);
      else if (c >= 0xA1 && c <= 0xFF) out.push(c);
      else if (CP1252[c]) out.push(CP1252[c]);
      else if (c === 0x2192 || c === 0x2212) out.push(45);
      else if (c > 0xFFFF || (c >= 0xFE00 && c <= 0xFE0F) || c === 0x200D) continue;   // emojis y selectores
      else out.push(63);
    }
    return out;
  }
  function chW(code, bold) {
    if (code >= 32 && code <= 126) return (bold ? W_BOLD : W_REG)[code - 32];
    if (SPECIAL_W[code]) return SPECIAL_W[code];
    if (code === 0x96) return 556; if (code === 0x97) return 1000; if (code === 0x95) return 350; if (code === 0x85) return 1000;
    if (code >= 0xC0) {   // letras acentuadas: mismo ancho que la base
      const b = String.fromCharCode(code).normalize('NFD').charCodeAt(0);
      if (b >= 32 && b <= 126) return (bold ? W_BOLD : W_REG)[b - 32];
    }
    return 556;
  }
  function tw(s, size, bold) { let w = 0; enc(s).forEach(c => { w += chW(c, bold); }); return w * size / 1000; }
  const esc = (codes) => codes.map(c => (c === 40 || c === 41 || c === 92) ? '\\' + String.fromCharCode(c) : (c > 126 ? '\\' + c.toString(8).padStart(3, '0') : String.fromCharCode(c))).join('');
  const n2 = (v) => (Math.round(v * 100) / 100).toString();

  // ---------- documento ----------
  const PW = 595.28, PH = 841.89, MX = 40, CW = PW - 2 * MX;
  const AMBER = [0.851, 0.467, 0.024], INK = [0.1, 0.1, 0.12], GREY = [0.42, 0.44, 0.48], LINE = [0.82, 0.83, 0.86], SOFT = [0.965, 0.965, 0.975];
  const rgbOf = (hex) => { const h = String(hex || '#3ecf7e').replace('#', ''); const v = parseInt(h.length === 3 ? h.split('').map(x => x + x).join('') : h, 16) || 0; return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255]; };
  const col = (c, st) => `${c.map(n2).join(' ')} ${st ? 'RG' : 'rg'}`;

  function Doc() {
    this.pages = []; this.c = null; this.y = 0;
    this.newPage = function () { this.c = []; this.pages.push(this.c); this.y = 0; return this.c; };
    /** Texto; (x, y) = inicio de la línea base, con origen arriba a la izquierda. rot en grados (antihorario) */
    this.text = function (x, y, s, size, o) {
      o = o || {}; const bold = !!o.bold, w = tw(s, size, bold);
      if (o.align === 'r') x -= w; else if (o.align === 'c') x -= w / 2;
      const codes = enc(s); if (!codes.length) return;
      const f = bold ? '/F2' : '/F1', r = (o.rot || 0) * Math.PI / 180;
      const tm = r ? `${n2(Math.cos(r))} ${n2(Math.sin(r))} ${n2(-Math.sin(r))} ${n2(Math.cos(r))} ${n2(x)} ${n2(PH - y)} Tm` : `1 0 0 1 ${n2(x)} ${n2(PH - y)} Tm`;
      this.c.push(`BT ${col(o.color || INK)} ${f} ${n2(size)} Tf ${tm} (${esc(codes)}) Tj ET`);
    };
    this.line = function (x1, y1, x2, y2, lw, color, dash) {
      this.c.push(`q ${col(color || LINE, 1)} ${n2(lw || 0.6)} w ${dash ? '[' + dash + '] 0 d' : ''} ${n2(x1)} ${n2(PH - y1)} m ${n2(x2)} ${n2(PH - y2)} l S Q`);
    };
    this.rect = function (x, y, w, h, o) {
      o = o || {}; let ops = o.fill && o.stroke ? 'B' : o.fill ? 'f' : 'S';
      this.c.push(`q ${o.alpha ? '/GA gs ' : ''}${o.fill ? col(o.fill) + ' ' : ''}${o.stroke ? col(o.stroke, 1) + ' ' : ''}${n2(o.lw || 0.6)} w ${n2(x)} ${n2(PH - y - h)} ${n2(w)} ${n2(h)} re ${ops} Q`);
    };
    /** Muchos segmentos sueltos en un solo trazo (curvas de nivel) */
    this.segs = function (list, lw, color) {
      if (!list.length) return;
      this.c.push(`q ${col(color, 1)} ${n2(lw)} w 1 J ${list.map(s => `${n2(s[0][0])} ${n2(PH - s[0][1])} m ${n2(s[1][0])} ${n2(PH - s[1][1])} l`).join(' ')} S Q`);
    };
    this.poly = function (pts, o) {
      o = o || {}; const ops = o.fill && o.stroke ? 'b' : o.fill ? 'f' : 's';
      const path = pts.map((p, i) => `${n2(p[0])} ${n2(PH - p[1])} ${i ? 'l' : 'm'}`).join(' ');
      this.c.push(`q ${o.alpha ? '/GA gs ' : ''}${o.fill ? col(o.fill) + ' ' : ''}${o.stroke ? col(o.stroke, 1) + ' ' : ''}${n2(o.lw || 1)} w 1 j 1 J ${path} ${ops} Q`);
    };
    this.circle = function (cx, cy, r, o) {
      o = o || {}; const k = 0.5523 * r, X = cx, Y = PH - cy, ops = o.fill && o.stroke ? 'B' : o.fill ? 'f' : 'S';
      this.c.push(`q ${o.fill ? col(o.fill) + ' ' : ''}${o.stroke ? col(o.stroke, 1) + ' ' : ''}${n2(o.lw || 0.8)} w ${n2(X + r)} ${n2(Y)} m ${n2(X + r)} ${n2(Y + k)} ${n2(X + k)} ${n2(Y + r)} ${n2(X)} ${n2(Y + r)} c ${n2(X - k)} ${n2(Y + r)} ${n2(X - r)} ${n2(Y + k)} ${n2(X - r)} ${n2(Y)} c ${n2(X - r)} ${n2(Y - k)} ${n2(X - k)} ${n2(Y - r)} ${n2(X)} ${n2(Y - r)} c ${n2(X + k)} ${n2(Y - r)} ${n2(X + r)} ${n2(Y - k)} ${n2(X + r)} ${n2(Y)} c ${ops} Q`);
    };
    /** Serializa: catálogo, páginas, fuentes (Helvetica / Helvetica-Bold) y contenido */
    this.build = function (title) {
      const objs = [];
      const N = this.pages.length;
      objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
      objs[2] = `<< /Type /Pages /Kids [${this.pages.map((_, i) => `${6 + i * 2} 0 R`).join(' ')}] /Count ${N} >>`;
      objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
      objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
      objs[5] = `<< /Title (${esc(enc(title))}) /Producer (Medidor de Terrenos) /Creator (Medidor de Terrenos) >>`;
      // Marca de agua diagonal en todas las páginas (arriba de todo, muy translúcida: no tapa el texto)
      const WM = 'DOCUMENTO SIN VALOR LEGAL', wmCodes = enc(WM), th = Math.PI / 4;
      const wmSize = Math.min(PW, PH) * 0.92 / (tw(WM, 1, true) * Math.SQRT1_2 + 0.72 * Math.SQRT1_2);   // el largo diagonal del texto entra en la hoja con margen
      const wmW = tw(WM, wmSize, true), wmCap = 0.72 * wmSize;
      const wmX = PW / 2 - (wmW / 2) * Math.cos(th) + (wmCap / 2) * Math.sin(th), wmY = PH / 2 - (wmW / 2) * Math.sin(th) - (wmCap / 2) * Math.cos(th);
      const wmOps = `q /GW gs 0.35 g BT /F2 ${n2(wmSize)} Tf ${n2(Math.cos(th))} ${n2(Math.sin(th))} ${n2(-Math.sin(th))} ${n2(Math.cos(th))} ${n2(wmX)} ${n2(wmY)} Tm (${esc(wmCodes)}) Tj ET Q`;
      this.pages.forEach((c, i) => {
        const body = c.join('\n') + '\n' + wmOps;
        objs[6 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n2(PW)} ${n2(PH)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /ExtGState << /GA << /ca 0.28 /CA 1 >> /GW << /ca 0.16 /CA 0.16 >> >> >> /Contents ${7 + i * 2} 0 R >>`;
        objs[7 + i * 2] = `<< /Length ${body.length} >>\nstream\n${body}\nendstream`;
      });
      let out = '%PDF-1.4\n', offs = [];
      for (let i = 1; i < objs.length; i++) { offs[i] = out.length; out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
      const xr = out.length;
      out += `xref\n0 ${objs.length}\n0000000000 65535 f \n` + offs.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
      out += `trailer\n<< /Size ${objs.length} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xr}\n%%EOF`;
      const u8 = new Uint8Array(out.length); for (let i = 0; i < out.length; i++) u8[i] = out.charCodeAt(i) & 255;
      return u8;
    };
  }

  /** Corta un texto en líneas que entran en el ancho dado */
  function wrap(s, size, bold, width) {
    const lines = [];
    String(s || '').split(/\r?\n/).forEach(par => {
      let cur = '';
      par.split(/\s+/).filter(Boolean).forEach(word => {
        const t = cur ? cur + ' ' + word : word;
        if (tw(t, size, bold) <= width) cur = t;
        else { if (cur) lines.push(cur); cur = word; while (tw(cur, size, bold) > width && cur.length > 1) { let k = cur.length - 1; while (k > 1 && tw(cur.slice(0, k), size, bold) > width) k--; lines.push(cur.slice(0, k)); cur = cur.slice(k); } }
      });
      lines.push(cur);
    });
    return lines;
  }

  // ---------- contenido del informe ----------
  function buildReport(item, stats, elevs, elev, cont) {
    const d = new Doc(); d.newPage();
    const ll = stats.latlngs, n = ll.length, color = rgbOf(item.color);
    item = Object.assign({}, item, { name: String(item.name || '').replace(/[\u{1F000}-\u{1FFFF}\u2600-\u27BF\uFE0F]/gu, '').replace(/\s+/g, ' ').trim() });
    const dark = color.map(v => v * 0.62);
    const fmt2 = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });
    const now = new Date();
    const stamp = now.toLocaleDateString('es-AR') + ' ' + now.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
    const created = (typeof createdOf === 'function' ? createdOf(item, item.date) : '') || '';
    const MARGIN_B = 52;
    const ensure = (h) => { if (d.y + h > PH - MARGIN_B) { d.newPage(); d.y = 46; runningHeader(); } };
    const runningHeader = () => {
      d.text(MX, 30, (item.name || 'Superficie'), 8.5, { bold: true, color: GREY });
      d.text(PW - MX, 30, 'Resumen de superficie', 8.5, { align: 'r', color: GREY });
      d.line(MX, 36, PW - MX, 36, 0.5, LINE);
      d.y = 54;
    };

    // — Encabezado
    d.rect(0, 0, PW, 9, { fill: AMBER });
    d.text(MX, 40, 'RESUMEN DE SUPERFICIE', 9, { bold: true, color: AMBER });
    d.text(PW - MX, 40, 'Medidor de Terrenos', 9, { align: 'r', color: GREY });
    let y = 66;
    wrap(item.name || 'Superficie', 22, true, CW).slice(0, 2).forEach(l => { d.text(MX, y, l, 22, { bold: true }); y += 26; });
    y -= 6;
    d.text(MX, y + 10, [created, 'Resumen generado ' + stamp].filter(Boolean).join('   ·   '), 8.5, { color: GREY });
    y += 22;
    if (item.note) {
      const nl = wrap(item.note, 9.5, false, CW - 42).slice(0, 6);
      d.text(MX, y + 9, 'Nota', 9, { bold: true, color: AMBER });
      nl.forEach((l, i) => d.text(MX + 42, y + 9 + i * 12.5, l, 9.5, { color: INK }));
      y += nl.length * 12.5 + 6;
    }
    y += 6;

    // — Cuadros resumen
    const aM = areaMain(stats.area), pM = lenMain(stats.total);
    const meanTxt = elev ? fmtElev(elev.mean) : '—';
    const rngTxt = elev ? `${fmtElev(elev.min).replace(/\s*(m|ft)$/, '')} a ${fmtElev(elev.max)}` : 'sin datos de altitud';
    const boxes = [
      ['SUPERFICIE', `${fmt2.format(aM.v)} ${aM.u}`, areaSub(stats.area)],
      ['PERÍMETRO', `${fmt2.format(pM.v)} ${pM.u}`, lenSub(stats.total)],
      ['VÉRTICES', String(n), n === 1 ? 'punto' : 'puntos'],
      ['ALTITUD MEDIA', meanTxt, rngTxt + (elev ? ' s.n.m.' : '')]
    ];
    const gap = 8, bw = (CW - gap * 3) / 4;
    boxes.forEach((b, i) => {
      const x = MX + i * (bw + gap);
      d.rect(x, y, bw, 52, { fill: SOFT, stroke: LINE, lw: 0.6 });
      d.rect(x, y, 3, 52, { fill: AMBER });
      d.text(x + 11, y + 14, b[0], 7.5, { bold: true, color: GREY });
      d.text(x + 11, y + 32, b[1], 13.5, { bold: true });
      d.text(x + 11, y + 44, b[2], 8, { color: GREY });
    });
    y += 52 + 12;
    let cen = null;
    try { const co = ll.map(p => [p.lng, p.lat]); co.push(co[0]); const c = turf.centroid(turf.polygon([co])).geometry.coordinates; cen = { lat: c[1], lng: c[0] }; } catch (e) {}
    const sys = { dec: 'grados decimales (WGS 84)', dms: 'grados, minutos y segundos (WGS 84)', utm: 'UTM (WGS 84)', gk: 'Gauss-Krüger (POSGAR 2007)' }[settings.coords] || 'grados decimales (WGS 84)';
    if (cen) { d.text(MX, y + 8, 'Centroide', 8.5, { bold: true, color: GREY }); d.text(MX + 52, y + 8, fmtCoord(cen.lat, cen.lng), 9); y += 13; }
    d.text(MX, y + 8, 'Coordenadas en', 8.5, { bold: true, color: GREY }); d.text(MX + 74, y + 8, sys, 9);
    y += 22;

    // — Forma del polígono
    d.text(MX, y + 9, 'Forma de la superficie', 11, { bold: true }); y += 16;
    const bh = 300, bx = MX, by = y;
    d.rect(bx, by, CW, bh, { fill: [0.99, 0.99, 0.995], stroke: LINE, lw: 0.8 });
    drawShape(d, ll, { bx, by, bw: CW, bh, color, dark });
    y += bh + 16;
    d.y = y;

    // — Tablas
    const table = (title, cols, rows, opts) => {
      opts = opts || {};
      ensure(46); d.text(MX, d.y + 9, title, 11, { bold: true }); d.y += 16;
      const head = () => {
        d.rect(MX, d.y, CW, 17, { fill: [0.93, 0.93, 0.945] });
        let x = MX; cols.forEach(c => { d.text(c.a === 'r' ? x + c.w - 6 : x + 6, d.y + 12, c.h, 8, { bold: true, color: GREY, align: c.a === 'r' ? 'r' : 'l' }); x += c.w; });
        d.y += 17;
      };
      head();
      rows.forEach((r, ri) => {
        if (d.y + 16 > PH - MARGIN_B) { d.newPage(); runningHeader(); d.text(MX, d.y + 9, title + ' (continuación)', 9.5, { bold: true, color: GREY }); d.y += 14; head(); }
        const last = opts.totalRow && ri === rows.length - 1;
        if (last) d.rect(MX, d.y, CW, 16, { fill: [0.99, 0.95, 0.88] });
        else if (ri % 2) d.rect(MX, d.y, CW, 16, { fill: [0.975, 0.975, 0.985] });
        let x = MX; cols.forEach((c, ci) => { d.text(c.a === 'r' ? x + c.w - 6 : x + 6, d.y + 11.5, r[ci], 9, { bold: last || ci === 0, align: c.a === 'r' ? 'r' : 'l', color: ci === 0 && !last ? AMBER : INK }); x += c.w; });
        d.y += 16;
      });
      d.line(MX, d.y, PW - MX, d.y, 0.6, LINE);
      d.y += 16;
    };
    const ccw = polygonIsCCW(ll);
    const vRows = ll.map((p, i) => {
      const a = vertexAngleInfo(ll, i, true, ccw);
      const z = elevs && typeof elevs[i] === 'number' ? fmtElev(elevs[i]) : '—';
      return ['P' + (i + 1), fmtCoord(p.lat, p.lng), z, a ? a.deg.toFixed(1) + '°' + (a.reflex ? ' (reflejo)' : '') : '—'];
    });
    table('Vértices', [{ h: 'PUNTO', w: 48 }, { h: 'COORDENADAS', w: 292 }, { h: 'ALTITUD S.N.M.', w: 90, a: 'r' }, { h: 'ÁNGULO INTERIOR', w: 85, a: 'r' }], vRows);
    const mid = { lat: cen ? cen.lat : ll[0].lat, lng: cen ? cen.lng : ll[0].lng };
    let decl = 0; try { decl = magneticDeclination(mid.lat, mid.lng) || 0; } catch (e) {}
    const sRows = stats.segs.map((len, i) => {
      const a = ll[i], b = ll[(i + 1) % n], brg = trueBearing(a, b), mag = magneticBearing(brg, decl);
      return ['P' + (i + 1) + '–P' + ((i + 1) % n + 1), fmtSideLen(len), brg0(brg) + '°', brg0(mag) + '°', bearingCardinal(brg)];
    });
    sRows.push(['Perímetro', fmtSideLen(stats.total), '', '', '']);
    table('Lados', [{ h: 'LADO', w: 90 }, { h: 'LONGITUD', w: 120, a: 'r' }, { h: 'RUMBO VERDADERO', w: 120, a: 'r' }, { h: 'RUMBO MAGNÉTICO', w: 110, a: 'r' }, { h: 'DIRECCIÓN', w: 75, a: 'r' }], sRows, { totalRow: true });

    // — Curvas de nivel (superficies de 5.000 m² o más, con conexión)
    let contNote = '';
    if (cont && cont.levels && cont.levels.length) {
      ensure(16 + 300 + 34); d.text(MX, d.y + 9, 'Relieve: curvas de nivel', 11, { bold: true }); d.y += 16;
      const cy0 = d.y; d.rect(MX, cy0, CW, 300, { fill: [0.99, 0.99, 0.995], stroke: LINE, lw: 0.8 });
      drawShape(d, ll, { bx: MX, by: cy0, bw: CW, bh: 300, color: [0.96, 0.93, 0.86], dark, contours: cont });
      d.y = cy0 + 300 + 11;
      const u = elevUnit(), st = fmtElev(cont.step).replace(/\s*(m|ft)$/, '');
      d.text(MX, d.y + 7, `Curvas cada ${st} ${u}; más gruesas y numeradas cada ${nf0.format(elevConv(cont.step * 5))} ${u}. Alturas del modelo de terreno: ${fmtElev(cont.min)} a ${fmtElev(cont.max)} (desnivel ${fmtElev(cont.max - cont.min)}).`, 8.5, { color: GREY });
      d.y += 24;
      if (cont.coarse) contNote = 'Las curvas se calcularon con una grilla más gruesa (sin los mosaicos de terreno): son aún más generales.';
      else if (cont.capped) contNote = 'El intervalo elegido en Ajustes daba demasiadas curvas; se usó uno mayor.';
      else if (cont.reduced) contNote = 'Con el intervalo elegido en Ajustes no salía ninguna curva (poco desnivel); se usó uno menor.';
    } else if (cont && cont.flat) contNote = 'No se dibujan curvas de nivel: el desnivel del terreno es menor que el error del modelo.';
    else if (cont === false) contNote = 'No se pudieron calcular las curvas de nivel (hace falta conexión la primera vez).';

    // — Notas
    const notes = [
      'Superficie calculada sobre el elipsoide terrestre a partir de las coordenadas de los vértices.',
      'Altitudes del modelo de terreno (resolución de unos 30 m): son una referencia, no equivalen a una cota topográfica.',
      `Rumbos medidos desde el norte, en sentido horario. Declinación magnética usada: ${decl >= 0 ? '+' : '−'}${Math.abs(decl).toFixed(1)}° (${decl >= 0 ? 'este' : 'oeste'}).`,
      ...(contNote ? [contNote] : []),
      ...(cont && cont.levels && cont.levels.length ? ['Las curvas son una referencia del relieve con la resolución del modelo (unos 30 m); no reemplazan un levantamiento altimétrico.'] : []),
      'La precisión de la medición depende de cómo se marcaron los puntos (GPS o toque sobre el mapa).'
    ];
    ensure(16 + notes.length * 22);
    d.text(MX, d.y + 9, 'Notas', 11, { bold: true }); d.y += 16;
    notes.forEach(t => { wrap(t, 8.5, false, CW - 10).forEach((l, i) => { d.text(MX + (i ? 10 : 0), d.y + 8, (i ? '' : '• ') + l, 8.5, { color: GREY }); d.y += 11; }); d.y += 2; });

    // — Aviso legal (cuadro destacado)
    const legal = 'AVISO IMPORTANTE. Este resumen es una estimación orientativa generada con la app Medidor de Terrenos a partir de datos obtenidos con los sensores y la tecnología de un teléfono celular (GPS, brújula), de puntos marcados sobre el mapa y de datos de terceros (mapas, modelo de terreno). Esos datos tienen errores propios de las limitaciones de estos dispositivos y servicios (precisión del GPS, interferencias, cobertura, resolución de los mapas y del terreno), que pueden ser de varios metros o más y que se trasladan a las superficies, distancias, rumbos y altitudes calculados. No es una mensura, un plano ni un levantamiento topográfico o altimétrico, y no tiene validez técnica ni legal: no debe usarse para deslindes, linderos, escrituras, trámites, valuaciones, obras ni decisiones legales o contractuales. Para esos fines se requiere un profesional matriculado. La app se ofrece «tal cual», sin garantías; su autor, Gabriel Andrés Anz, no se responsabiliza por el uso que se haga de este resumen ni de sus datos. Quien lo utilice es responsable de verificar la información.';
    const ll2 = wrap(legal, 8.5, false, CW - 24), lh = ll2.length * 11.5 + 18;
    ensure(lh + 8); d.y += 6;
    d.rect(MX, d.y, CW, lh, { fill: [0.995, 0.96, 0.9], stroke: AMBER, lw: 1.2 });
    ll2.forEach((l, i) => d.text(MX + 12, d.y + 15 + i * 11.5, l, 8.5, { color: INK, bold: i === 0 && false }));
    d.y += lh + 6;

    // — Pie de página
    const N = d.pages.length;
    d.pages.forEach((c, i) => {
      d.c = c;
      d.line(MX, PH - 38, PW - MX, PH - 38, 0.5, LINE);
      d.text(MX, PH - 25, 'Medidor de Terrenos · ' + stamp, 8, { color: GREY });
      d.text(PW / 2 + 40, PH - 25, 'Estimación orientativa, sin validez técnica ni legal', 7.5, { color: GREY, align: 'c' });
      d.text(PW - MX, PH - 25, `Página ${i + 1} de ${N}`, 8, { color: GREY, align: 'r' });
    });
    return d.build('Resumen de superficie - ' + (item.name || ''));
  }

  /** Dibuja el polígono, norte arriba, con puntos numerados, largo de cada lado, flecha norte y barra de escala */
  function drawShape(d, ll, o) {
    const n = ll.length, lat0 = ll.reduce((s, p) => s + p.lat, 0) / n, lng0 = ll.reduce((s, p) => s + p.lng, 0) / n;
    const kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
    const m = ll.map(p => [(p.lng - lng0) * kx, (p.lat - lat0) * ky]);
    const xs = m.map(p => p[0]), ys = m.map(p => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const padX = 62, padY = 44, spanX = Math.max(x1 - x0, 1), spanY = Math.max(y1 - y0, 1);
    const s = Math.min((o.bw - 2 * padX) / spanX, (o.bh - 2 * padY) / spanY);
    const offX = o.bx + (o.bw - spanX * s) / 2, offY = o.by + (o.bh - spanY * s) / 2;
    const P = m.map(p => [offX + (p[0] - x0) * s, offY + (y1 - p[1]) * s]);
    d.poly(P, { fill: o.color, alpha: true });
    if (o.contours) {   // curvas de nivel: finas, y más gruesas y con la altitud cada cinco
      const toP = (c) => [offX + ((c[1] - lng0) * kx - x0) * s, offY + (y1 - (c[0] - lat0) * ky) * s];
      const thin = [], thick = [];
      o.contours.levels.forEach(l => { const tgt = l.index ? thick : thin; l.ll.forEach(sg => tgt.push([toP(sg[0]), toP(sg[1])])); });
      d.segs(thin, 0.6, [0.66, 0.39, 0.1]);
      d.segs(thick, 1.2, [0.5, 0.27, 0.04]);
    }
    d.poly(P, { stroke: o.dark, lw: o.contours ? 1.4 : 1.8 });
    if (o.contours) {   // etiquetas de las curvas maestras, en el tramo más cercano al centro
      let cx = 0, cy = 0; P.forEach(p => { cx += p[0]; cy += p[1]; }); cx /= n; cy /= n;
      const placed = [];
      o.contours.levels.forEach(l => {
        if (!l.index) return;
        let best = null, bd = Infinity;
        l.ll.forEach(sg => { const a = toP2(sg[0]), b = toP2(sg[1]), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, dd = Math.hypot(mx - cx, my - cy); if (dd < bd && !placed.some(q => Math.hypot(q[0] - mx, q[1] - my) < 16)) { bd = dd; best = [mx, my]; } });
        if (!best) return; placed.push(best);
        const txt = nf0.format(elevConv(l.v)), w = tw(txt, 7, true);
        d.rect(best[0] - w / 2 - 2, best[1] - 5.5, w + 4, 10, { fill: [1, 1, 1] });
        d.text(best[0], best[1] + 2.4, txt, 7, { bold: true, align: 'c', color: [0.4, 0.2, 0.02] });
      });
      function toP2(c) { return [offX + ((c[1] - lng0) * kx - x0) * s, offY + (y1 - (c[0] - lat0) * ky) * s]; }
    }
    // orientación (en pantalla, y hacia abajo): >0 = horario
    let A = 0; for (let i = 0; i < n; i++) { const a = P[i], b = P[(i + 1) % n]; A += a[0] * b[1] - b[0] * a[1]; }
    const sg = A > 0 ? 1 : -1;
    const nrm = (i) => { const a = P[i], b = P[(i + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; return [sg * dy / l, -sg * dx / l]; };
    // largo de cada lado, rotado a lo largo del lado y por fuera
    for (let i = 0; i < n; i++) {
      const a = P[i], b = P[(i + 1) % n], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 34 || o.contours) continue;
      const txt = fmtSideLen(ll[i].distanceTo(ll[(i + 1) % n])), nv = nrm(i), size = 7.5, w = tw(txt, size, false);
      let th = Math.atan2(-(b[1] - a[1]), b[0] - a[0]); if (th > Math.PI / 2 || th < -Math.PI / 2) th += Math.PI;
      const cx = (a[0] + b[0]) / 2 + nv[0] * 8.5, cy = (a[1] + b[1]) / 2 + nv[1] * 8.5;
      d.text(cx - Math.cos(th) * w / 2 + Math.sin(th) * 2.6, cy + Math.sin(th) * w / 2 + Math.cos(th) * 2.6, txt, size, { rot: th * 180 / Math.PI, color: [0.2, 0.22, 0.26] });
    }
    // vértices
    for (let i = 0; i < n; i++) {
      const p = P[i], n1 = nrm((i - 1 + n) % n), n2v = nrm(i);
      let ox = n1[0] + n2v[0], oy = n1[1] + n2v[1], l = Math.hypot(ox, oy);
      if (l < 0.2) { ox = n2v[0]; oy = n2v[1]; l = 1; }
      ox /= l; oy /= l;
      d.circle(p[0], p[1], 2.7, { fill: [1, 1, 1], stroke: o.dark, lw: 1.2 });
      if (i % (n > 60 ? 4 : n > 30 ? 2 : 1) === 0) d.text(p[0] + ox * 13, p[1] + oy * 13 + 3, 'P' + (i + 1), 8.5, { bold: true, align: 'c', color: INK });
    }
    // flecha norte
    const nx = o.bx + o.bw - 30, ny = o.by + 40;
    d.poly([[nx, ny - 16], [nx + 6, ny + 6], [nx, ny + 2], [nx - 6, ny + 6]], { fill: INK });
    d.text(nx, ny - 21, 'N', 9, { bold: true, align: 'c' });
    // barra de escala
    const metersPerPt = 1 / s, imp = isImp(), unitM = imp ? 0.3048 : 1;
    const target = 120 * metersPerPt / unitM;
    const steps = []; for (let e = -1; e <= 7; e++) [1, 2, 5].forEach(k => steps.push(k * Math.pow(10, e)));
    let nice = steps[0]; steps.forEach(v => { if (v <= target) nice = v; });
    const barW = nice * unitM * s, sx = o.bx + 16, sy = o.by + o.bh - 18;
    d.line(sx, sy, sx + barW, sy, 1.6, INK); d.line(sx, sy - 4, sx, sy + 4, 1.2, INK); d.line(sx + barW, sy - 4, sx + barW, sy + 4, 1.2, INK);
    const lab = imp ? (nice >= 5280 ? (nice / 5280) + ' mi' : nice + ' ft') : (nice >= 1000 ? (nice / 1000) + ' km' : nice + ' m');
    d.text(sx + barW / 2, sy - 8, lab, 8, { align: 'c', color: INK });
  }

  // ---------- entrega ----------
  const withTimeout = (p, ms) => Promise.race([p, new Promise(res => setTimeout(() => res(null), ms))]);
  // Un solo aviso a la vez: el de «armando» se cierra cuando está listo (o falla), y el de «listo» cuando se arma otro informe
  const reportToasts = [];
  function closeReportToasts() { while (reportToasts.length) { try { dismissToast(reportToasts.pop()); } catch (e) {} } }
  async function makeSurfaceReport(item) {
    if (!item || item.mode !== 'polygon') return;
    const stats = computeItemStats(item);
    if (!stats.isPoly) return toast({ type: 'warning', title: 'Sin superficie', message: 'Hacen falta al menos 3 puntos.' });
    closeReportToasts();
    const prog = toast({ type: 'info', title: 'Armando el resumen…', message: 'Buscando las altitudes y las curvas de nivel, y dibujando la forma.', duration: 0 });
    reportToasts.push(prog);
    let elevs = null, elev = null;
    if (true) {   // las altitudes ya consultadas quedan en caché: sin conexión solo faltan las nuevas
      try { elev = await withTimeout(getItemElev(item), 25000); } catch (e) {}
      try { elevs = await withTimeout(fetchElevations(stats.latlngs.map(p => L.latLng(p.lat, p.lng))), elev ? 6000 : 15000); } catch (e) {}
    }
    let cont = null;   // null = no corresponde (superficie chica); false = no se pudo; objeto = curvas
    if (typeof contourEligible === 'function' && contourEligible(item)) {
      if (elev || (elevs && elevs.some(v => typeof v === 'number'))) {
        try { cont = (await withTimeout(computeContours(item), 40000)) || false; } catch (e) { cont = false; }
      } else cont = false;
    }
    let bytes;
    try { bytes = buildReport(item, stats, elevs, elev, cont); }
    catch (e) { console.error(e); closeReportToasts(); return toast({ type: 'error', title: 'No se pudo armar el resumen', message: String(e && e.message || e) }); }
    const base = ('Resumen - ' + (item.name || 'superficie')).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    const fname = base + '.pdf';
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const warn = elevs && elevs.some(v => typeof v !== 'number') ? ' Algunas altitudes no se pudieron obtener (sin conexión).' : (!elevs ? ' Sin conexión: faltan las altitudes.' : '');
    const share = async () => {
      try {
        const file = new File([blob], fname, { type: 'application/pdf' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: base }); return; }
      } catch (e) { if (e && e.name === 'AbortError') return; }
      download();
    };
    const download = () => {
      const url = URL.createObjectURL(blob), a = document.createElement('a');
      a.href = url; a.download = fname; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    };
    const open = () => { const url = URL.createObjectURL(blob); if (!window.open(url, '_blank')) download(); setTimeout(() => URL.revokeObjectURL(url), 120000); };
    closeReportToasts();
    reportToasts.push(toast({
      type: 'success', title: 'Resumen listo', message: fname + '.' + warn, duration: 0, autoClose: false,
      actions: [
        { label: 'Cerrar', style: 'secondary', onClick: () => {} },
        { label: 'Abrir', style: 'secondary', onClick: open },
        { label: 'Guardar / compartir', style: 'primary', onClick: share }
      ]
    }));
  }
  window.makeSurfaceReport = makeSurfaceReport;
  window.MedidorInforme = { build: buildReport, textWidth: tw };
})();
