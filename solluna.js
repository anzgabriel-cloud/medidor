window.MV = window.MV || {}; window.MV.solluna = '2026.12.24-v2-387';   // versión: debe coincidir con app.js (se controla al iniciar)
/* [solluna.js] Sol y Luna: curva del sol en el día, salida/puesta, crepúsculos, fases y salida/puesta de la luna.
   Cálculo astronómico propio (fórmulas de baja precisión, error de ~1 minuto), sin conexión. Botón en la tira de arriba (tpSun). */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var PI = Math.PI, RAD = PI / 180, DAY = 864e5, E = RAD * 23.4397;
  var sin = Math.sin, cos = Math.cos, tan = Math.tan, asin = Math.asin, atan2 = Math.atan2, acos = Math.acos;

  // ---------- Astronomía ----------
  function toDays(ms) { return ms / DAY - 10957.5; }   // días desde J2000
  function sunCoords(d) {
    var M = RAD * (357.5291 + 0.98560028 * d);
    var C = RAD * (1.9148 * sin(M) + 0.02 * sin(2 * M) + 0.0003 * sin(3 * M));
    var L = M + C + RAD * 102.9372 + PI;
    return { dec: asin(sin(E) * sin(L)), ra: atan2(sin(L) * cos(E), cos(L)) };
  }
  function moonCoords(d) {
    var L = RAD * (218.316 + 13.176396 * d), M = RAD * (134.963 + 13.064993 * d), F = RAD * (93.272 + 13.229350 * d);
    var l = L + RAD * 6.289 * sin(M), b = RAD * 5.128 * sin(F);
    return { ra: atan2(sin(l) * cos(E) - tan(b) * sin(E), cos(l)), dec: asin(sin(b) * cos(E) + cos(b) * sin(E) * sin(l)), dist: 385001 - 20905 * cos(M) };
  }
  /** Altura (°) y azimut (° desde el norte, hacia el este) de un cuerpo en el instante ms, en lat/lng (°) */
  function horiz(c, ms, lat, lng) {
    var d = toDays(ms), lw = -RAD * lng, phi = RAD * lat;
    var H = RAD * (280.16 + 360.9856235 * d) - lw - c.ra;
    var alt = asin(sin(phi) * sin(c.dec) + cos(phi) * cos(c.dec) * cos(H));
    var az = atan2(sin(H), cos(H) * sin(phi) - tan(c.dec) * cos(phi)) + PI;   // desde el sur → desde el norte
    return { alt: alt / RAD, az: ((az / RAD) % 360 + 360) % 360 };
  }
  function sunAt(ms, lat, lng) { return horiz(sunCoords(toDays(ms)), ms, lat, lng); }
  function moonAt(ms, lat, lng) { return horiz(moonCoords(toDays(ms)), ms, lat, lng); }
  /** Fase de la luna: 0 nueva · 0,25 cuarto creciente · 0,5 llena · 0,75 cuarto menguante; fracción iluminada 0…1 */
  function moonPhase(ms) {
    var d = toDays(ms), s = sunCoords(d), m = moonCoords(d), sd = 149598000;
    var phi = acos(sin(s.dec) * sin(m.dec) + cos(s.dec) * cos(m.dec) * cos(s.ra - m.ra));
    var inc = atan2(sd * sin(phi), m.dist - sd * cos(phi));
    var ang = atan2(cos(s.dec) * sin(s.ra - m.ra), sin(s.dec) * cos(m.dec) - cos(s.dec) * sin(m.dec) * cos(s.ra - m.ra));
    return { frac: (1 + cos(inc)) / 2, phase: 0.5 + 0.5 * inc * (ang < 0 ? -1 : 1) / PI };
  }
  function phaseName(p) {
    if (p < 0.03 || p >= 0.97) return 'Luna nueva';
    if (p < 0.22) return 'Creciente';
    if (p < 0.28) return 'Cuarto creciente';
    if (p < 0.47) return 'Gibosa creciente';
    if (p < 0.53) return 'Luna llena';
    if (p < 0.72) return 'Gibosa menguante';
    if (p < 0.78) return 'Cuarto menguante';
    return 'Menguante';
  }
  var QUARTERS = ['Luna nueva', 'Cuarto creciente', 'Luna llena', 'Cuarto menguante'];
  /** Próximas fases principales a partir del instante ms */
  function nextPhases(ms, n) {
    var out = [], step = 6 * 3600e3, t = ms, q = Math.floor(moonPhase(t).phase * 4) % 4;
    for (var i = 0; i < 160 && out.length < n; i++) {
      var t2 = t + step, q2 = Math.floor(moonPhase(t2).phase * 4) % 4;
      if (q2 !== q) {
        var a = t, b = t2;
        for (var k = 0; k < 24; k++) { var mid = (a + b) / 2; if (Math.floor(moonPhase(mid).phase * 4) % 4 === q) a = mid; else b = mid; }
        out.push({ ms: b, name: QUARTERS[q2] });
        q = q2;
      }
      t = t2;
    }
    return out;
  }
  /** Recorre el día (minuto a minuto) y devuelve curva, cruces con el horizonte y máximo */
  function dayScan(fn, t0, lat, lng, h0) {
    var alts = [], azs = [], rise = null, set = null, max = -99, maxMin = 0, min = 99;
    var prev = null;
    for (var m = 0; m <= 1440; m++) {
      var p = fn(t0 + m * 60000, lat, lng); alts.push(p.alt); azs.push(p.az);
      if (p.alt > max) { max = p.alt; maxMin = m; }
      if (p.alt < min) min = p.alt;
      if (prev !== null) {
        var a = prev - h0, b = p.alt - h0;
        if (a < 0 && b >= 0 && !rise) { var f = -a / (b - a); rise = { min: m - 1 + f, az: azs[m - 1] + (p.az - azs[m - 1]) * f }; if (Math.abs(p.az - azs[m - 1]) > 180) rise.az = p.az; }
        if (a >= 0 && b < 0 && !set) { var g = a / (a - b); set = { min: m - 1 + g, az: azs[m - 1] + (p.az - azs[m - 1]) * g }; if (Math.abs(p.az - azs[m - 1]) > 180) set.az = p.az; }
      }
      prev = p.alt;
    }
    return { alts: alts, azs: azs, rise: rise, set: set, max: max, maxMin: maxMin, min: min };
  }
  function crossings(alts, h0) {   // salida y puesta a una altura dada (para crepúsculos)
    var rise = null, set = null;
    for (var m = 1; m < alts.length; m++) {
      var a = alts[m - 1] - h0, b = alts[m] - h0;
      if (a < 0 && b >= 0 && rise === null) rise = m - 1 + (-a / (b - a));
      if (a >= 0 && b < 0 && set === null) set = m - 1 + (a / (a - b));
    }
    return { rise: rise, set: set };
  }

  // ---------- Formato ----------
  var P2 = function (n) { return (n < 10 ? '0' : '') + n; };
  var WD = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  var DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  function dir8(az) { return DIRS[Math.round(az / 45) % 8]; }
  function fmtAz(az) { return Math.round(az) + '° ' + dir8(az); }
  function minStr(m) { if (m === null || m === undefined) return '—'; var r = Math.round(m); r = ((r % 1440) + 1440) % 1440; return P2(Math.floor(r / 60)) + ':' + P2(r % 60); }
  function durStr(m) { var r = Math.round(m); return Math.floor(r / 60) + ' h ' + P2(r % 60) + ' min'; }
  function dateInput(d) { return d.getFullYear() + '-' + P2(d.getMonth() + 1) + '-' + P2(d.getDate()); }
  function parseDate(s) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; }
  function tzLabel() { var o = -new Date().getTimezoneOffset(), s = o < 0 ? '−' : '+'; o = Math.abs(o); return 'UTC' + s + Math.floor(o / 60) + (o % 60 ? ':' + P2(o % 60) : ''); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  // ---------- Dibujos ----------
  function moonSvg(phase, south) {
    var r = 26, c = 30, k = Math.abs(cos(2 * PI * phase)), rx = (r * k).toFixed(2);
    var waxing = phase < 0.5, crescent = (phase < 0.25 || phase >= 0.75);
    var d = 'M' + c + ' ' + (c - r) + ' A' + r + ' ' + r + ' 0 0 1 ' + c + ' ' + (c + r) + ' A' + rx + ' ' + r + ' 0 0 ' + (crescent ? 0 : 1) + ' ' + c + ' ' + (c - r) + ' Z';
    var flip = (waxing ? false : true) !== !!south;   // hemisferio sur: se ve al revés
    return '<svg viewBox="0 0 60 60" width="64" height="64" aria-hidden="true"><circle cx="30" cy="30" r="26" fill="#1e293b" stroke="#f5e6c8" stroke-width="1.5"/>' +
      '<path d="' + d + '" fill="#f5e6c8"' + (flip ? ' transform="translate(60 0) scale(-1 1)"' : '') + '/></svg>';
  }
  var W = 340, H = 190, PL = 30, PR = 10, PT = 12, PB = 22;
  function chartSvg(scan, color, hNow, h0) {
    var top = Math.max(20, Math.ceil((scan.max + 8) / 10) * 10), bot = Math.max(-40, Math.min(-20, Math.floor((scan.min - 4) / 10) * 10));
    var x = function (m) { return PL + (W - PL - PR) * m / 1440; };
    var y = function (a) { return PT + (H - PT - PB) * (top - a) / (top - bot); };
    var s = '<svg id="slChart" viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="Curva de altura sobre el horizonte durante el día">';
    s += '<rect x="' + PL + '" y="' + y(0) + '" width="' + (W - PL - PR) + '" height="' + (H - PB - y(0)) + '" fill="rgba(2,6,23,.75)"/>';
    for (var a = Math.ceil(bot / 10) * 10; a <= top; a += 10) {
      s += '<line x1="' + PL + '" x2="' + (W - PR) + '" y1="' + y(a) + '" y2="' + y(a) + '" stroke="' + (a === 0 ? '#f5e6c8' : '#334155') + '" stroke-width="' + (a === 0 ? 1.2 : .6) + '"/>' +
        '<text x="' + (PL - 4) + '" y="' + (y(a) + 3) + '" text-anchor="end" font-size="9" fill="#f5e6c8">' + a + '°</text>';
    }
    for (var h = 0; h <= 24; h += 3) {
      s += '<line x1="' + x(h * 60) + '" x2="' + x(h * 60) + '" y1="' + PT + '" y2="' + (H - PB) + '" stroke="#334155" stroke-width=".6"/>' +
        '<text x="' + x(h * 60) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="9" fill="#f5e6c8">' + h + '</text>';
    }
    var pts = '';
    for (var m = 0; m <= 1440; m += 5) pts += (m ? 'L' : 'M') + x(m).toFixed(1) + ' ' + y(scan.alts[m]).toFixed(1);
    s += '<clipPath id="slClip"><rect x="' + PL + '" y="' + PT + '" width="' + (W - PL - PR) + '" height="' + (H - PT - PB) + '"/></clipPath><g clip-path="url(#slClip)">';
    s += '<path d="' + pts + '" fill="none" stroke="' + color + '" stroke-width="2.4" stroke-linejoin="round"/></g>';
    [scan.rise, scan.set].forEach(function (e) { if (e) s += '<circle cx="' + x(e.min) + '" cy="' + y(h0) + '" r="3.5" fill="' + color + '" stroke="#0f172a" stroke-width="1.2"/>'; });
    s += '<circle id="slDot" cx="0" cy="0" r="6" fill="' + color + '" stroke="#fff" stroke-width="1.8"/>';
    s += '</svg>';
    return { svg: s, x: x, y: y, bot: bot };
  }

  // ---------- Panel ----------
  var st = { body: 'sun', date: new Date(), src: 'gps', min: null, built: false };
  var root, ch;
  function build() {
    if (st.built) return; st.built = true;
    root = document.createElement('div');
    root.id = 'sunModal'; root.className = 'hidden';
    root.innerHTML =
      '<div class="sl-card" role="dialog" aria-label="Sol y Luna">' +
      '<div class="sl-head"><h3>Sol y Luna</h3><button type="button" id="slClose" class="x-close" aria-label="Cerrar" title="Cerrar"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19"/></svg></button></div>' +
      '<div class="sl-seg" id="slSrc"><button type="button" data-s="gps">Mi ubicación</button><button type="button" data-s="map">Centro del mapa</button></div>' +
      '<div class="sl-place" id="slPlace"></div>' +
      '<div class="sl-date"><button type="button" id="slPrev" aria-label="Día anterior">‹</button><input type="date" id="slDate" aria-label="Fecha"><button type="button" id="slNext" aria-label="Día siguiente">›</button><button type="button" id="slToday" class="sl-today">Hoy</button></div>' +
      '<div class="sl-chips" id="slChips"></div>' +
      '<div class="sl-seg sl-tabs" id="slTabs"><button type="button" data-b="sun">☀ Sol</button><button type="button" data-b="moon">☾ Luna</button></div>' +
      '<div id="slChartBox"></div>' +
      '<div class="sl-scrub"><input type="range" id="slRange" min="0" max="1439" step="1" aria-label="Hora del día"><div id="slNow" class="sl-now"></div></div>' +
      '<div id="slInfo"></div>' +
      '<div class="sl-note" id="slNote"></div>' +
      '</div>';
    document.body.appendChild(root);
    $('slClose').onclick = close;
    root.addEventListener('click', function (e) { if (e.target === root) close(); });
    $('slSrc').onclick = function (e) { var b = e.target.closest('button'); if (!b || b.disabled) return; st.src = b.dataset.s; render(); };
    $('slTabs').onclick = function (e) { var b = e.target.closest('button'); if (!b) return; st.body = b.dataset.b; render(); };
    $('slPrev').onclick = function () { shift(-1); };
    $('slNext').onclick = function () { shift(1); };
    $('slToday').onclick = function () { st.date = new Date(); st.min = null; render(); };
    $('slDate').onchange = function () { var d = parseDate(this.value); if (d) { st.date = d; st.min = null; render(); } };
    $('slRange').oninput = function () { st.min = +this.value; scrub(); };
    $('slChips').onclick = function (e) { var b = e.target.closest('button'); if (!b) return; st.date = new Date(st.date.getFullYear(), +b.dataset.m, +b.dataset.d); st.min = null; render(); };
  }
  function shift(n) { var d = new Date(st.date.getFullYear(), st.date.getMonth(), st.date.getDate() + n); st.date = d; st.min = null; render(); }
  function place() {
    var g = (typeof userLL === 'function') ? userLL() : null;
    if (st.src === 'gps' && !g) st.src = 'map';
    var ll = st.src === 'gps' ? g : (typeof map !== 'undefined' && map && map.getCenter ? map.getCenter() : { lat: -38.95, lng: -68.06 });
    return { lat: ll.lat, lng: ll.lng, gps: !!g };
  }
  var cur = null;
  function render() {
    build();
    var pl = place(), y = st.date.getFullYear();
    var t0 = new Date(st.date.getFullYear(), st.date.getMonth(), st.date.getDate()).getTime();
    $('slDate').value = dateInput(st.date);
    [].forEach.call($('slSrc').children, function (b) { b.classList.toggle('on', b.dataset.s === st.src); if (b.dataset.s === 'gps') b.disabled = !pl.gps; });
    [].forEach.call($('slTabs').children, function (b) { b.classList.toggle('on', b.dataset.b === st.body); });
    $('slPlace').textContent = (st.src === 'gps' ? 'GPS' : 'Centro del mapa') + ' · ' + Math.abs(pl.lat).toFixed(3) + '°' + (pl.lat < 0 ? 'S' : 'N') + ' ' + Math.abs(pl.lng).toFixed(3) + '°' + (pl.lng < 0 ? 'O' : 'E') + ' · hora del teléfono (' + tzLabel() + ')';
    var q = [['Solsticio de verano', 11, 21], ['Equinoccio', 2, 20], ['Solsticio de invierno', 5, 21], ['Equinoccio', 8, 22]];
    if (pl.lat >= 0) { q[0][0] = 'Solsticio de invierno'; q[2][0] = 'Solsticio de verano'; }
    $('slChips').innerHTML = q.map(function (c) { return '<button type="button" data-m="' + c[1] + '" data-d="' + c[2] + '">' + esc(c[0]) + '<small>' + c[2] + '/' + (c[1] + 1) + '</small></button>'; }).join('');
    var sun = dayScan(sunAt, t0, pl.lat, pl.lng, -0.833), moon = dayScan(moonAt, t0, pl.lat, pl.lng, 0.133);
    var isSun = st.body === 'sun', scan = isSun ? sun : moon;
    cur = { t0: t0, pl: pl, scan: scan, sun: sun, moon: moon };
    ch = chartSvg(scan, isSun ? '#fbbf24' : '#bfdbfe', 0, isSun ? -0.833 : 0.133);
    $('slChartBox').innerHTML = ch.svg;
    var info = '';
    if (isSun) {
      var tw = crossings(sun.alts, -6);
      var len = (sun.rise && sun.set) ? (sun.set.min - sun.rise.min) : (sun.max > -0.833 ? 1440 : 0);
      info += row('Sale', sun.rise ? minStr(sun.rise.min) + ' · ' + fmtAz(sun.rise.az) : (sun.max > -0.833 ? 'No se pone ese día' : 'No sale ese día'));
      info += row('Mediodía solar', minStr(sun.maxMin) + ' · altura ' + sun.max.toFixed(1) + '°');
      info += row('Se pone', sun.set ? minStr(sun.set.min) + ' · ' + fmtAz(sun.set.az) : (sun.max > -0.833 ? 'No se pone ese día' : '—'));
      info += row('Duración del día', len >= 1440 ? '24 h' : durStr(len));
      info += row('Luz de crepúsculo', tw.rise !== null && tw.set !== null ? minStr(tw.rise) + ' a ' + minStr(tw.set) : '—');
      $('slNote').textContent = 'La curva es la altura del sol sobre el horizonte; la franja oscura de abajo es la noche. Mové la barra para ver altura y dirección a cada hora. Sin relieve: un cerro delante adelanta la puesta y atrasa la salida.';
    } else {
      var ph = moonPhase(t0 + 12 * 3600e3), south = pl.lat < 0;
      var np = nextPhases(t0, 4);
      info += '<div class="sl-moon">' + moonSvg(ph.phase, south) + '<div><b>' + phaseName(ph.phase) + '</b><span>' + Math.round(ph.frac * 100) + ' % iluminada · ' + (ph.phase * 29.53).toFixed(1).replace('.', ',') + ' días desde la nueva</span></div></div>';
      info += row('Sale', moon.rise ? minStr(moon.rise.min) + ' · ' + fmtAz(moon.rise.az) : 'No sale ese día');
      info += row('Máxima altura', moon.max > 0 ? minStr(moon.maxMin) + ' · ' + moon.max.toFixed(0) + '°' : '—');
      info += row('Se pone', moon.set ? minStr(moon.set.min) + ' · ' + fmtAz(moon.set.az) : 'No se pone ese día');
      info += '<div class="sl-sub">Próximas fases</div>' + np.map(function (p) { var d = new Date(p.ms); return row(p.name, WD[d.getDay()] + ' ' + d.getDate() + '/' + (d.getMonth() + 1) + ' · ' + P2(d.getHours()) + ':' + P2(d.getMinutes())); }).join('');
      $('slNote').textContent = 'Muestra la luna como se ve desde tu hemisferio. La salida y la puesta pueden caer en el día siguiente: la luna sale unos 50 minutos más tarde cada día.';
    }
    $('slInfo').innerHTML = info;
    if (st.min === null) {
      var now = new Date(), same = dateInput(now) === dateInput(st.date);
      st.min = same ? now.getHours() * 60 + now.getMinutes() : Math.round(isSun ? sun.maxMin : (moon.max > 0 ? moon.maxMin : 720));
    }
    $('slRange').value = st.min;
    scrub();
  }
  function row(a, b) { return '<div class="sl-row"><span>' + esc(a) + '</span><b>' + esc(b) + '</b></div>'; }
  function scrub() {
    if (!cur || !ch) return;
    var m = Math.max(0, Math.min(1440, st.min | 0)), alt = cur.scan.alts[m], az = cur.scan.azs[m];
    var dot = $('slDot'); if (dot) { dot.setAttribute('cx', ch.x(m)); dot.setAttribute('cy', ch.y(Math.max(ch.bot, alt))); }
    var nm = st.body === 'sun' ? 'Sol' : 'Luna';
    $('slNow').innerHTML = '<b>' + minStr(m) + '</b> · ' + nm + (alt >= 0 ? ' a ' + Math.round(alt) + '° de altura, hacia el ' + fmtAz(az) : ' bajo el horizonte (' + Math.round(alt) + '°)');
  }
  function open() {
    build(); st.date = new Date(); st.min = null;
    var g = (typeof userLL === 'function') ? userLL() : null;
    st.src = g ? 'gps' : 'map';
    root.classList.remove('hidden'); render();
  }
  function close() { if (root) root.classList.add('hidden'); }
  var btn = $('tpSun');
  if (btn) btn.onclick = function () { if (root && !root.classList.contains('hidden')) close(); else open(); };
  window.MedidorSolLuna = { open: open, close: close, sunAt: sunAt, moonAt: moonAt, moonPhase: moonPhase, dayScan: dayScan };
})();
