window.MV = window.MV || {}; window.MV.pendientes = '2026.12.25-v2-519';   // versión: debe coincidir con app.js (se controla al iniciar)
// Pendientes y ángulos (clinómetro): cámara, nivel, burbujas, regla, candado y foto (MedidorPendientes), y la serie de fotos con su PDF (MedidorFotos).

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
  /** Giro del nivel en pantalla (grados, horario) y k = coseno de la inclinación de la cámara */
  function level(u) { return { roll: Math.atan2(u.x, u.y) / RAD - screenTurn(), k: Math.sqrt(u.x * u.x + u.y * u.y) }; }
  /* v2-488: tope suave de la línea de nivel. Con el teléfono derecho, invertido o acostado de costado (0/180 y 90/270), la línea se engancha a menos de 0,7° y se suelta pasados 1,2°, para poder cerrar el candado con el pulso normal.
     Las burbujas siguen mostrando la inclinación real. */
  var SNAP_IN = 0.7, SNAP_OUT = 1.2, snap = null, armed = true;
  function snapOf(roll) {
    var q = Math.round(roll / 90) * 90, d = Math.abs(roll - q);
    var was = snap; snap = d <= SNAP_IN || (snap === q && d <= SNAP_OUT) ? q : null;
    if (snap === null && d > 3) armed = true;   // v2-506: avisa una vez por pasada; hay que alejarse 3° para que vuelva a avisar, así no repica con el pulso
    if (snap !== null && was === null && armed) { armed = false; tick(14); tic(0.22); }
    return snap;
  }
  /** Pendiente real (0 a 90°) de la regla dibujada en el ángulo a (grados, horario) */
  function slopeOf(a, lv) { var d = (((lv.roll - a) % 180) + 180) % 180; if (d > 90) d -= 180; return d === 90 ? { deg: 90, sign: 1 } : { deg: Math.abs(Math.atan(Math.tan(d * RAD) / lv.k) / RAD), sign: d < 0 ? -1 : 1 }; }
  /* v2-516: la herramienta acompaña al teléfono, como la cámara: giran los datos, los íconos y la foto; los botones quedan en su lugar. «Horizontal» = teléfono apaisado; «vertical» = parado.
     v2-518: son dos cuartos de giro. «turnQ» sigue siempre al teléfono; «base» es el de las burbujas, que el candado fija junto con la línea roja. Con el teléfono acostado no cambian. */
  var turnQ = 0, faceQ = null, faceA = 0;
  function face(lv) {
    if (lv && lv.k > 0.42 && Math.abs(norm(lv.roll - turnQ)) > 50) turnQ = Math.round(lv.roll / 90) * 90;
    var q = ((turnQ % 360) + 360) % 360; if (q === faceQ) return;
    faceA += ((q - faceA) % 360 + 540) % 360 - 180; faceQ = q;   // por el camino más corto
    tool.style.setProperty('--q', faceA + 'deg'); tool.classList.toggle('side', q % 180 !== 0); tool.classList.toggle('q270', q === 270);
  }
  function norm(a) { return ((a + 180) % 360 + 360) % 360 - 180; }   // v2-517: la regla siempre entre −180 y 180°; al acumular vueltas, el ángulo llegaba a mostrar 353° o 362°
  function landscape(b) { return Math.round((b + screenTurn()) / 90) % 2 !== 0; }
  function kindOf() { return lock && lock.kind ? lock.kind : landscape(base) ? 'horizontal' : 'vertical'; }   // con el candado cerrado, cómo estaba el teléfono al fijar el nivel
  function num(v, dec) { return v.toFixed(dec).replace('.', ','); }
  function texts(deg) {
    var t = Math.tan(deg * RAD), p = t * 100, n = 1 / t, u = typeof isImp === 'function' && isImp() ? 'ft' : 'm';
    // v2-519: el porcentaje y la relación, siempre en números. Cerca de la vertical crecen muchísimo (89° = 5.729,0 %) y a 90° el porcentaje es infinito
    var pct = deg >= 89.95 ? '∞ %' : num(p, 1).replace(/\B(?=(\d{3})+,)/g, '.') + ' %';
    return { deg: num(deg, 1) + '°', pct: pct, ratio: deg < 0.5 ? 'A nivel' : n < 0.005 ? '' : 'Sube 1 ' + u + ' cada ' + (n >= 19.95 ? String(Math.round(n)) : num(n, n < 0.995 ? 2 : 1).replace(/,0$/, '')) + ' ' + u };   // v2-481: la relación, en palabras
  }
  function set(id, s) { var e = $(id); if (e.textContent !== s) e.textContent = s; }
  var gBtn = $('slMove'), gPos = 0.4, gOff = 0, lvRoll = 0, hold = null;   // gPos = distancia de la guía punteada al nivel, en fracción del radio (+ abajo, − arriba); hold = tope de la regla
  var note = '', noteT = 0;   // aviso de la cámara: ocupa unos segundos el último renglón de la tarjeta, nunca la lente
  function hint(s) { var n = note && Date.now() < noteT; set('slHint', n ? note : s); $('slHint').classList.toggle('note', !!n); }
  function layout() {
    var W = window.innerWidth, H = window.innerHeight, sb = $('stripBottom'), q = sb ? sb.getBoundingClientRect() : null, col = $('cmpCol'), c = col ? col.getBoundingClientRect() : null, svg = $('compassSvg'), s = svg ? svg.getBoundingClientRect() : null;
    var x0 = (q && q.width ? q.right : 60) + 12, x1 = W - 25, y0 = Math.max(c && c.height ? c.bottom : 0, s && s.height ? s.bottom : 0) + 14, y1 = H - (H < 600 ? 242 : 260);   // abajo: datos, zoom y el botón de foto, sin tapar la atribución del mapa
    var wide = W > H && H < 560; tool.classList.toggle('wide', wide);
    if (wide) { x0 = (q && q.width ? q.right : 60) + 16; y0 = 10; y1 = H - 10; x1 = (c && c.width ? Math.min(c.left, s && s.width ? s.left : W) : W) - 12 - 262; if (x1 - x0 < 190) x1 = x0 + 190; }
    R = Math.max(wide ? 80 : 92, Math.min(150, (x1 - x0) / 2, (y1 - y0) / 2));
    ctr.x = (x0 + x1) / 2; ctr.y = Math.max(y0 + R, Math.min(H / 2, y1 - R)); if (y1 - R < y0 + R) ctr.y = Math.max(R + 8, y1 - R);
    tool.style.left = ctr.x + 'px'; tool.style.top = ctr.y + 'px'; tool.style.setProperty('--r', R + 'px');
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
    $('slLevel').classList.toggle('snap', sn !== null);   // v2-506: enganchada, la línea se engrosa y brilla
    if (sn !== null) lv = { roll: sn, k: lv.k };
    if (ok) { lvRoll = lv.roll; drawVials(real, pitchOf(u)); if (lock && !lock.kind) lock.kind = landscape(base) ? 'horizontal' : 'vertical'; }
    face(live ? level(up) : null);
    $('slRot').classList.toggle('snap', Math.abs(ang - Math.round(ang / 90) * 90) < 0.03);   // justo en 0, 90, 180 o 270° de la lente: la regla se ilumina
    set('slAng', '');
    var sl = ok ? slopeOf(ang, lv) : null, t = sl ? texts(sl.deg) : { deg: '—', pct: '', ratio: '' };
    $('slDeg').parentNode.classList.toggle('lng', t.pct.length > 7); $('slDeg').parentNode.classList.toggle('xl', t.pct.length > 9);   // «1.430,1 %», «57.295,8 %»: apaisado, un poco más chico para que entre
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
    var cor = Math.abs(vis - sl.deg) >= 0.5; hint(lock ? (cor ? 'Nivel fijo · corregida' : 'Nivel fijo') : cor ? (kindOf() === 'horizontal' ? 'Horizontal' : 'Vertical') + ' · corregida' : 'Medición ' + kindOf());
    // guía punteada, paralela al nivel. v2-496: independiente de la regla desde el arranque; se corre solo con su doble flecha
    var off = gPos * c, g = '', cs = Math.cos(lv.roll * RAD), sn = Math.sin(lv.roll * RAD);
    var gx = Math.sqrt(Math.max(0, 676 - off * off)) * (Math.cos(mid - lv.roll * RAD) > 0 ? -1 : 1);   // v2-501: la doble flecha va por el centro, lejos del ángulo; si la guía pasa por el punto de giro, lo rodea a 26 px del lado sin número
    gOff = off; gBtn.style.left = (gx * cs - off * sn).toFixed(1) + 'px'; gBtn.style.top = (gx * sn + off * cs).toFixed(1) + 'px'; gBtn.style.transform = 'rotate(' + lv.roll.toFixed(1) + 'deg)';
    if (Math.abs(off) >= 2) {
      var o = off, w = Math.sqrt(Math.max(0, c * c - o * o)), q = function (x) { return (c + x * cs - o * sn).toFixed(1) + ' ' + (c + x * sn + o * cs).toFixed(1); };
      g = 'M' + q(-w) + 'L' + q(w);
    }
    $('slPar0').setAttribute('d', g); $('slPar1').setAttribute('d', g);
    // v2-489: inclinación del nivel (línea roja) respecto del teléfono; v2-490: enganchada en 0° o 90° da exactamente 0 (la burbuja sigue mostrando la inclinación real)
    var lt = texts(Math.abs(((lv.roll - base + 540) % 360) - 180)); set('slLvDeg', lt.deg); set('slLvPct', lt.pct);
    view = { c: c, ang: ang, roll: lv.roll, off: off, half: L2 / 2, a0: a0, dd: dd, r2: r2, vis: vis, mid: mid, rl: rl, t: t, lt: lt, cor: cor, q: turnQ, land: landscape(turnQ), kind: kindOf(), plumb: 90 - sl.deg };   // lo que se está viendo, para la foto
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
    if (Math.abs(d) > 50) { var b = Math.round(roll / 90) * 90; if (drag === null) ang = norm(ang + b - base); base = b; d = roll - base; }   // la regla acompaña: queda igual respecto del nivel
       // con margen, para que no salte de un lado al otro cerca de los 45°
    vials.style.transform = 'rotate(' + base + 'deg)';
    bubble(bub[0], 90, -d, Math.abs(d) <= 0.7); bubble(bub[1], 180, pitch, Math.abs(pitch) <= 1);
  }
  /* v2-493: foto de la medición. La página no puede capturar la pantalla, así que dibuja la imagen: lo que ve la lente, los datos, la fecha y la ubicación. */
  var view = null;
  function photo() {
    var v = view, L = v.land, W = L ? 1700 : 1080, HH = L ? 1040 : 1500, D = 940, cx = L ? 50 + D / 2 : W / 2, cy = 50 + D / 2, k = D / (2 * v.c), cv = document.createElement('canvas'), g, F = 'system-ui, -apple-system, sans-serif', y, now = new Date();
    cv.width = W; cv.height = HH; g = cv.getContext('2d');
    g.fillStyle = '#0b1220'; g.fillRect(0, 0, W, cv.height);
    g.save(); g.beginPath(); g.arc(cx, cy, D / 2, 0, 7); g.clip(); g.fillStyle = '#05080f'; g.fillRect(0, 0, W, cy + D);
    g.translate(cx, cy); g.rotate(-v.q * RAD);   // v2-516: lo de arriba, arriba, con el teléfono en cualquier posición
    if (cam && stream && video.videoWidth) {
      var z = Math.max(D / video.videoWidth, D / video.videoHeight) * ZOOMS[zi], vw = video.videoWidth * z, vh = video.videoHeight * z;
      g.drawImage(video, -vw / 2, -vh / 2, vw, vh);
    }
    function line(w1, c1, w2, c2) { g.lineWidth = w1; g.strokeStyle = c1; g.stroke(); g.lineWidth = w2; g.strokeStyle = c2; g.stroke(); }
    // todo lo que sigue, en píxeles de la pantalla, con el centro en el punto de giro
    g.scale(k, k); g.lineCap = 'round'; g.lineJoin = 'round';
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
    var ax = Math.cos(v.mid) * v.rl, ay = Math.sin(v.mid) * v.rl, at = num(v.vis, 1) + '°'; g.translate(ax, ay); g.rotate(v.q * RAD); g.strokeText(at, 0, 0); g.fillText(at, 0, 0);
    g.restore();
    g.beginPath(); g.arc(cx, cy, D / 2, 0, 7); g.lineWidth = 9; g.strokeStyle = '#fbbf24'; g.stroke();
    // datos
    function txt(s, x, yy, font, color, al, mw) { g.font = font + ' ' + F; g.fillStyle = color; g.textAlign = al || 'left'; g.textBaseline = 'alphabetic'; if (mw) g.fillText(s, x, yy, mw); else g.fillText(s, x, yy); }
    var X = L ? 1050 : 70, X1 = L ? 1640 : 1010, XM = L ? 1350 : 500, MW = X1 - X, title = 'Medición ' + v.kind, rows = [v.plumb < 30 ? (v.plumb < 0.05 ? 'A plomo' : 'A ' + num(v.plumb, 1) + '° de la plomada') : '', v.t.ratio, v.cor ? 'pendiente corregida' : ''].filter(Boolean);
    y = L ? 130 : cy + D / 2 + 84;
    if (L) { txt(title, X, y, '800 50px', '#ffffff', 'left', MW); y += 130; }
    txt('Regla', X, y, '600 34px', '#b5a98f'); txt(v.t.deg, XM, y, '800 ' + (L ? 60 : 64) + 'px', '#fbbf24', 'right'); txt(v.t.pct, X1, y, '800 ' + (L ? 60 : 64) + 'px', '#fbbf24', 'right', L ? 270 : 0); y += L ? 90 : 72;
    txt('Nivel', X, y, '600 34px', '#b5a98f'); txt(v.lt.deg, XM, y, '700 50px', '#ff4d4d', 'right'); txt(v.lt.pct, X1, y, '700 50px', '#ff4d4d', 'right', L ? 270 : 0); y += L ? 90 : 66;
    if (L) { rows.forEach(function (r) { txt(r.charAt(0).toUpperCase() + r.slice(1), X, y, '600 38px', '#f5e6c8', 'left', MW); y += 56; }); y = Math.max(y, 620); }
    else { txt(title, X, y, '800 40px', '#ffffff', 'left', MW); y += 50; txt(rows.join(' · '), X, y, '600 36px', '#f5e6c8', 'left', MW); y += 30; }
    g.fillStyle = 'rgba(245,230,200,.25)'; g.fillRect(X, y, MW, 2); y += L ? 72 : 56;
    var p2 = function (n) { return String(n).padStart(2, '0'); };
    txt(p2(now.getDate()) + '/' + p2(now.getMonth() + 1) + '/' + now.getFullYear() + '  ·  ' + p2(now.getHours()) + ':' + p2(now.getMinutes()), X, y, '600 34px', '#f5e6c8'); y += L ? 60 : 50;
    var ll = typeof userLocMarker !== 'undefined' && userLocMarker ? userLocMarker.getLatLng() : null, old = ll && userLocT ? Math.round((Date.now() - userLocT) / 60000) : 0;
    var c1 = ll ? fmtCoord(ll.lat, ll.lng) : 'Sin ubicación', c2 = ll && userLocAcc ? '(±' + fmtAcc(userLocAcc) + ')' : '', c3 = old >= 5 ? 'ubicación de hace ' + (old < 90 ? old + ' min' : Math.round(old / 60) + ' h') : '';
    if (L) { txt(c1, X, y, '600 34px', '#f5e6c8', 'left', MW); y += 54; if (c2 || c3) txt([c2, c3].filter(Boolean).join('  · '), X, y, '600 34px', '#f5e6c8', 'left', MW); y = 972; }
    else { txt(c1 + (c2 ? '  ' + c2 : '') + (c3 ? '  · ' + c3 : ''), X, y, '600 34px', '#f5e6c8', 'left', MW); y += 62; }
    txt('Medidor de Terrenos · Estimación, sin valor legal', X, y, '500 ' + (L ? 25 : 27) + 'px', '#b5a98f', 'left', MW);
    var bin = atob(cv.toDataURL('image/jpeg', 0.92).split(',')[1]), arr = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return { w: W, h: cv.height, buf: arr.buffer, deg: v.t.deg, pct: v.t.pct, pos: v.kind === 'horizontal' ? 'apaisado' : 'parado', k: v.kind.charAt(0), lat: ll ? ll.lat : null, lng: ll ? ll.lng : null, name: 'pendiente_' + now.getFullYear() + '-' + p2(now.getMonth() + 1) + '-' + p2(now.getDate()) + '_' + p2(now.getHours()) + '-' + p2(now.getMinutes()) + '-' + p2(now.getSeconds()) + '.jpg' };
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
    if (v) { if (!up || level(up).k <= 0.42) return; lock = { x: up.x, y: up.y, z: up.z, snap: snapOf(level(up).roll), kind: '' }; } else lock = null;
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
      up = null; base = 0; turnQ = 0; faceQ = null; face(); freed = null; snap = null; hold = null; zi = 0; setLock(false);
      window.addEventListener('deviceorientation', onOri);
      try { if (typeof compassNeedsTap === 'function' && compassNeedsTap()) enableCompassSensor(); } catch (e) {}   // iPhone: el permiso del sensor se pide con este mismo toque
      audioOn(); layout(); draw(); camSet(camLoad()); window.MedidorFotos.load();
      if (typeof toast === 'function') toast({ type: 'info', title: 'Pendientes y ángulos', message: 'Mirá la pendiente de perfil y girá la regla con la manija hasta apoyarla sobre ella.', duration: 4200 });
    } else { window.removeEventListener('deviceorientation', onOri); stopCam(); audioOff(); setLock(false); window.MedidorFotos.cancelRedo(); }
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
  /* v2-501: «tic» de sonido en los topes, donde el navegador no puede vibrar (iPhone). El audio se habilita con un toque y se suspende al cerrar la herramienta; «ambient» no corta la música y respeta el modo silencio. */
  var ac = null;
  function audioOn() {
    if (!on || navigator.vibrate) return;
    try {
      if (!ac) { var A = window.AudioContext || window.webkitAudioContext; if (!A) return; if (navigator.audioSession) navigator.audioSession.type = 'ambient'; ac = new A(); }
      if (ac.state !== 'running') ac.resume().catch(function () {});
    } catch (e) {}
  }
  function audioOff() { if (ac && ac.state === 'running') ac.suspend().catch(function () {}); }
  function tic(vol) {
    if (!ac || ac.state !== 'running') return;
    try {
      var t = ac.currentTime, o = ac.createOscillator(), v = ac.createGain();
      o.type = 'triangle'; o.frequency.setValueAtTime(2400, t); o.frequency.exponentialRampToValueAtTime(900, t + 0.03);
      v.gain.setValueAtTime(0.0001, t); v.gain.exponentialRampToValueAtTime(vol || 0.5, t + 0.002); v.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
      o.connect(v); v.connect(ac.destination); o.start(t); o.stop(t + 0.05);
    } catch (e) {}
  }
  ['touchend', 'pointerup', 'click'].forEach(function (n) { tool.addEventListener(n, audioOn, true); });
  /* v2-492: topes de la regla a 0, 90, 180 y 270°. v2-518: de la lente (arriba, abajo y los costados), como los de la línea roja, sin importar cómo esté el nivel. v2-497, más notorios: se engancha desde 0,8°, da un toque de vibración, se ilumina y no sigue hasta que el dedo gira 7° más, vaya rápido o despacio. Sigue desde el tope, así que se puede llegar a cualquier valor */
  /* v2-517: tope más liviano. Alcanza con 3° de dedo para seguir (antes 7), y el mismo tope no vuelve a atraparla hasta alejarse 1,5°.
     Con el dedo lento, el ajuste fino mueve la regla un 12 % de lo que gira el dedo: recién salida del tope parecía pegada. Por eso los primeros 3° acompaña al menos la mitad; al levantar el dedo vuelve el ajuste fino. */
  var CATCH = 0.8, HOLD = 3, FREE = 1.5, freed = null, kick = null;
  function rotBy(s, d) {   // s = giro de la regla; d = giro del dedo
    if (hold) {
      hold.a += d; ang = norm(hold.q);
      if (Math.abs(hold.a) > HOLD) { freed = kick = hold.q; hold = null; }
      return;
    }
    var r0 = norm(ang);
    if (freed !== null && Math.abs(norm(r0 - freed)) > FREE) freed = null;
    if (kick !== null) { if (Math.abs(norm(r0 - kick)) > 3) kick = null; else if (Math.abs(s) < Math.abs(d) * 0.5) s = d * 0.5; }
    var r1 = r0 + s, q = Math.round(r1 / 90) * 90, e0 = r0 - q, e1 = r1 - q;
    if ((freed === null || norm(q - freed) !== 0) && Math.abs(e0) > 0.005 && Math.abs(s) < 20 && (e0 * e1 <= 0 || (Math.abs(e1) < CATCH && Math.abs(e1) < Math.abs(e0)))) { hold = { q: q, a: 0 }; ang = norm(q); tick(18); tic(); }
    else ang = norm(ang + s);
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
    h.addEventListener('pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); if (drag !== null) return; drag = e.pointerId; last = fingerAng(e); trail = []; freed = hold ? hold.q : freed !== null && Math.abs(norm(ang - freed)) < 0.9 ? freed : null; hold = null; kick = null; try { h.setPointerCapture(e.pointerId); } catch (er) {} });
    h.addEventListener('pointermove', function (e) { if (drag !== e.pointerId) return; turn(fingerAng(e), Date.now()); e.preventDefault(); });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (n) { h.addEventListener(n, function (e) { if (drag === e.pointerId) drag = null; }); });
    h.addEventListener('touchstart', function (e) { e.stopPropagation(); }, { passive: true });
  });
  document.addEventListener('visibilitychange', function () { if (!on) return; if (document.hidden) { stopCam(); audioOff(); } else { audioOn(); if (cam) startCam(); } });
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

/* ===== v2-495: fotos de las mediciones. Se van juntando mientras se mide (como al escanear hojas) y después se revisan, se borran, se repiten y se comparten todas juntas: fotos sueltas o un PDF.
   Quedan en el teléfono (IndexedDB) aunque se cierre la app.
   v2-507: dos lugares separados. La BANDEJA TRANSITORIA (la miniatura de la herramienta) recibe todo lo que se saca: ahí se mira, se repite, se comparte y se borra. A la LISTA («Listas › Pendientes y ángulos», la que va en las copias de seguridad)
   pasa solo lo que se guarda con el disquete, y sale de la bandeja. Al cerrar la herramienta con fotos sin guardar se avisa, y si se confirma se pierden. Si la app se cierra sola (llamada, falta de memoria) la bandeja sigue ahí.
   En la base, las de la bandeja llevan el id corrido en TMP: así se cuentan las de la lista sin leer las fotos ===== */
(function () {
  var $ = function (id) { return document.getElementById(id); }, DBN = 'medidor_fotos_db', MAX = 100, MAXT = 60, TMP = 1e15;
  var list = [], db = null, dbBad = false, loading = null, loaded = false, known = 0, redo = null, cur = null, busy = false;
  var pick = null;   // null = bandeja transitoria; si no, los id que mostraba la lista
  function isTmp(o) { return o.id >= TMP; }
  function tray() { return list.filter(isTmp); }
  function kept() { return list.filter(function (o) { return !isTmp(o); }); }
  function scope() { return pick ? pick.map(function (id) { return list.find(function (o) { return o.id === id; }); }).filter(Boolean) : tray(); }   // desde la lista, en el mismo orden que la lista
  var sel = null;   // v2-508: en el panel de miniaturas, los id elegidos (null = sin elegir: las acciones valen para todas)
  function acting() { var S = scope(); return sel ? S.filter(function (o) { return sel.indexOf(o.id) >= 0; }) : S; }
  function count() { return loaded ? kept().length : known; }
  function badge() { $('fmFotoN').textContent = count(); }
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
  function rec(o) { var r = { id: o.id, name: o.name, t: o.t, w: o.w, h: o.h, buf: o.buf }; ['title', 'note', 'deg', 'pct', 'pos', 'k', 'lat', 'lng'].forEach(function (k) { if (o[k] !== undefined && o[k] !== null && o[k] !== '') r[k] = o[k]; }); return r; }
  function drop(o) { URL.revokeObjectURL(o.url); }
  function kindTxt(o) { if (o.k) return 'Medición ' + (o.k === 'h' ? 'horizontal' : 'vertical');   // v2-516: según el teléfono. Las anteriores dicen lo mismo que llevan escrito en la imagen
    var d = parseFloat(String(o.deg || '').replace(',', '.')); return isFinite(d) ? 'Medición ' + (d > 60 ? 'vertical' : 'horizontal') + (o.pos ? ' · teléfono ' + o.pos : '') : ''; }
  function titleOf(o) { return o.title || (o.deg ? 'Pendiente de ' + o.deg : 'Pendiente'); }
  /* Miniaturas chicas, de a una: con muchas fotos, mostrar las originales agotaría la memoria del teléfono */
  var thq = Promise.resolve();
  function thumb(o, im) {
    if (o.th) { im.src = o.th; return; }
    thq = thq.then(function () {
      if (o.th || !im.isConnected) { if (o.th) im.src = o.th; return; }
      return new Promise(function (ok) {
        var g = new Image(); g.onerror = ok;
        g.onload = function () { try { var c = document.createElement('canvas'); c.width = 270; c.height = Math.round(270 * g.naturalHeight / g.naturalWidth); c.getContext('2d').drawImage(g, 0, 0, c.width, c.height); o.th = c.toDataURL('image/jpeg', 0.8); im.src = o.th; } catch (e) {} ok(); };
        g.src = o.url;
      });
    });
  }
  function load() {
    if (loading) return loading;
    loading = open().then(function (d) { return new Promise(function (ok, no) { var q = d.transaction('f').objectStore('f').getAll(); q.onsuccess = function () { ok(q.result || []); }; q.onerror = function () { no(q.error); }; }); })
      .then(function (a) { list = a.filter(function (x) { return !list.some(function (y) { return y.id === x.id; }); }).map(item).concat(list).sort(function (x, y) { return x.id - y.id; }); })
      .catch(function () { dbBad = true; }).then(function () { loaded = true; render(); });
    return loading;
  }
  /** Suma una foto { name, buf, w, h } a la bandeja; si se estaba repitiendo una, ocupa su lugar. Devuelve el texto del aviso */
  function add(f) {
    var i = redo === null ? -1 : list.findIndex(function (x) { return x.id === redo; }); redo = null;
    var T = tray(); if (i < 0 && T.length >= MAXT) return 'Bandeja llena: ' + MAXT + ' fotos';
    var o = item({ id: i < 0 ? Math.max(TMP + Date.now(), T.length ? T[T.length - 1].id + 1 : 0) : list[i].id, name: f.name, t: Date.now(), w: f.w, h: f.h, buf: f.buf, deg: f.deg, pct: f.pct, pos: f.pos, k: f.k, lat: f.lat, lng: f.lng, title: i < 0 ? '' : list[i].title, note: i < 0 ? '' : list[i].note });
    if (i < 0) list.push(o); else { drop(list[i]); list[i] = o; }
    store(function (s) { s.put(rec(o)); }); render();
    pick = null; var n = scope().indexOf(o) + 1; return i < 0 ? 'Foto ' + n + ' lista' : 'Foto ' + n + ' repetida';
  }
  function del(o) { list = list.filter(function (x) { return x !== o; }); drop(o); store(function (s) { s.delete(o.id); }); }
  /** De la bandeja a la lista: cambia de lugar, no se copia */
  function keep(L) {
    var old = L.map(function (o) { return o.id; });
    L.forEach(function (o) { var id = o.id - TMP; while (list.some(function (y) { return y.id === id; })) id++; o.id = id; });
    list.sort(function (a, b) { return a.id - b.id; });
    return store(function (s) { old.forEach(function (id) { s.delete(id); }); L.forEach(function (o) { s.put(rec(o)); }); });
  }
  function full(n) { if (kept().length + n <= MAX) return false; toast({ type: 'warning', title: 'La Lista está llena', message: 'Entran ' + MAX + ' fotos y hay ' + kept().length + '. Borrá alguna de la Lista, o compartí estas.', duration: 6000 }); return true; }
  function render() {
    var td = tray(), n = td.length, chip = $('slPile'), last = td[n - 1]; badge(); renderList();
    chip.hidden = !n; chip.style.backgroundImage = last ? 'url("' + last.url + '")' : ''; chip.classList.toggle('ls', !!last && last.w > last.h); $('slPileN').textContent = n; chip.setAttribute('aria-label', 'Ver la bandeja transitoria (' + n + ')'); chip.classList.toggle('redo', redo !== null);
    if ($('phModal').hidden) return;
    var S = scope(); n = S.length; if (!n) { close(); return; }
    var k = cur ? S.indexOf(cur) : -1; if (k < 0) cur = null;
    $('phTitle').textContent = cur ? 'Foto ' + (k + 1) + ' de ' + n : !pick ? 'Bandeja transitoria' : n === 1 ? '1 foto' : n + ' fotos';
    $('phGrid').hidden = !!cur; $('phOne').hidden = !cur; $('phFootAll').hidden = !!cur; $('phFootOne').hidden = !cur;
    $('phNote').textContent = dbBad ? 'No se pudieron guardar en el teléfono: compartilas antes de cerrar la app.' : pick ? '' : (n === 1 ? 'Hay 1 foto sin guardar. Si cerrás la herramienta, se pierde.' : 'Hay ' + n + ' fotos sin guardar. Si cerrás la herramienta, se pierden.');
    $('phRedo').hidden = $('phAllDel').hidden = $('phAllSave').hidden = !!pick; $('phAllDelT').textContent = n === 1 ? 'Borrar' : 'Borrar todas'; $('phAllSaveT').textContent = n === 1 ? 'Guardar' : 'Guardar todas';
    $('phSave').title = pick ? 'Guardar' : 'Guardar en la Lista'; $('phSave').setAttribute('aria-label', pick ? 'Guardar nombre y nota' : 'Guardar en la Lista');
    var m = sel ? acting().length : n, uno = m === 1; if (sel && !cur) $('phTitle').textContent = m ? m + (uno ? ' elegida' : ' elegidas') : 'Elegí fotos';
    $('phShareT').textContent = uno ? 'Compartir foto' : 'Compartir fotos';
    if (sel) { $('phAllDelT').textContent = 'Borrar'; $('phAllSaveT').textContent = 'Guardar'; }
    ['phShare', 'phPdf', 'phAllDel', 'phAllSave'].forEach(function (id) { $(id).disabled = !m; });
    $('phSel').hidden = !!cur || n < 2; $('phSel').textContent = sel ? 'Cancelar' : 'Seleccionar';
    if (cur) { $('phImg').src = cur.url; $('phImg').alt = 'Foto ' + (k + 1); $('phPrev').disabled = k === 0; $('phNext').disabled = k === n - 1;
      var kt = cur.pos ? '' : kindTxt(cur); $('phKind').textContent = kt; $('phKind').hidden = !kt;   // v2-510: las fotos anteriores a v2-509 no lo llevan escrito en la imagen
      fill(cur); return; }
    var g = $('phGrid'); g.textContent = '';
    S.forEach(function (o, i) {
      var b = document.createElement('button'), im = document.createElement('img'), s = document.createElement('span');
      b.type = 'button'; b.className = 'ph-t'; b.setAttribute('aria-label', 'Ver la foto ' + (i + 1)); im.alt = ''; s.textContent = i + 1; b.appendChild(im); b.appendChild(s);
      if (sel) { var y = sel.indexOf(o.id) >= 0; b.classList.add('ph-pk'); b.setAttribute('aria-pressed', y); b.setAttribute('aria-label', 'Foto ' + (i + 1)); s.textContent = y ? '✓' : ''; }
      b.addEventListener('click', function () { if (sel) { var k = sel.indexOf(o.id); if (k < 0) sel.push(o.id); else sel.splice(k, 1); } else cur = o; render(); }); g.appendChild(b); thumb(o, im);
    });
  }
  function show(ids, one) { sel = null; pick = ids || null; redo = null; cur = one || null; $('phModal').hidden = false; render(); $('phGrid').scrollTop = pick ? 0 : 1e6; }
  function close() { form = null; sel = null; if ($('phModal').contains(document.activeElement)) document.activeElement.blur(); $('phModal').hidden = true; cur = null; pick = null; $('phImg').removeAttribute('src'); renderList(); }
  // v2-505: nombre y nota con el criterio de la app: la nota se abre con su botón y nada cambia hasta tocar el disquete
  var form = null;   // la foto cuyos datos están en los campos
  function vals() { return { title: $('phName').value.trim().slice(0, 60), note: $('phTxt').value.trim().slice(0, 500) }; }
  function changed() { var v = vals(); return !!form && (v.title !== (form.title || '') || v.note !== (form.note || '')); }
  function syncSave() { $('phSave').disabled = !(form && isTmp(form)) && !changed(); }   // en la bandeja siempre está activo: guardar es pasarla a la Lista
  function noteOpen(v) { $('phMeta').classList.toggle('note-open', v); $('phNoteBtn').setAttribute('aria-expanded', v); $('phNoteBtn').setAttribute('aria-label', v ? 'Ocultar la nota' : 'Agregar una nota'); }
  function fill(o) { if (form === o) return; form = o; $('phName').value = o.title || ''; $('phName').placeholder = titleOf(o); $('phTxt').value = o.note || ''; noteOpen(!!o.note); syncSave(); }
  /** true si se puede dejar la foto: no hay cambios, o los descarta */
  async function leave() {
    if (!changed()) return true;
    if (document.activeElement) document.activeElement.blur();
    if (!(await confirmToast({ title: '¿Salir sin guardar?', message: 'Se descartan los cambios en el nombre o la nota.', confirmLabel: 'Descartar', danger: true }))) return false;
    form = null; return true;
  }
  function save() {
    if (!cur) return;
    if (isTmp(cur)) {
      if (full(1)) return;
      var w = vals(), c = cur, k = tray().indexOf(c); c.title = w.title; c.note = w.note; keep([c]);
      if (document.activeElement) document.activeElement.blur();
      var T = tray(); form = null; cur = T[Math.min(k, T.length - 1)] || null; render(); toast({ type: 'success', title: 'Guardada en la Lista', duration: 1600 }); return;
    }
    if (!changed()) return;
    var v = vals(); cur.title = v.title; cur.note = v.note; var o = cur; store(function (s) { s.put(rec(o)); });
    if (document.activeElement) document.activeElement.blur();
    if (pick && direct) { close(); return; }   // vino de la lista: guardar vuelve a la lista, con el nombre nuevo
    form = null; render(); toast({ type: 'success', title: 'Guardado', duration: 1500 });
  }
  $('phName').addEventListener('input', syncSave); $('phTxt').addEventListener('input', syncSave); $('phSave').addEventListener('click', save);
  $('phNoteBtn').addEventListener('click', function () { var v = !$('phMeta').classList.contains('note-open'); noteOpen(v); if (v) $('phTxt').focus(); });
  $('phName').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); this.blur(); } });
  function stamp() { var d = new Date(), p = function (n) { return String(n).padStart(2, '0'); }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '_' + p(d.getHours()) + '-' + p(d.getMinutes()); }
  /** PDF con una foto por hoja A4 (el JPG va tal cual, sin perder calidad) */
  function pdf(S) {
    var lat1 = function (s) { return String(s).replace(/[\u2013\u2014]/g, '-').replace(/\s+/g, ' ').replace(/[^\x20-\xff]/g, '?').replace(/[\\()]/g, '\\$&'); };
    var parts = [], len = 0, offs = [], enc = function (s) { var a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 255; return a; };
    function put(x) { var a = typeof x === 'string' ? enc(x) : x; parts.push(a); len += a.length; }
    function obj(n, body) { offs[n] = len; put(n + ' 0 obj\n'); [].concat(body).forEach(put); put('\nendobj\n'); }
    var N = S.length, M = 28, tot = 3 + 3 * N;
    put('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, '<< /Type /Pages /Count ' + N + ' /Kids [' + S.map(function (_, i) { return (4 + 3 * i) + ' 0 R'; }).join(' ') + '] >>');
    obj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    S.forEach(function (o, i) {
      var ls = o.w > o.h, W = ls ? 841.89 : 595.28, H = ls ? 595.28 : 841.89;   // v2-516: las apaisadas, en hoja apaisada
      var a = 4 + 3 * i, k = Math.min((W - 2 * M) / o.w, (H - 2 * M - 16) / o.h), w = o.w * k, h = o.h * k, x = (W - w) / 2, y = H - M - h;
      var c = 'q ' + w.toFixed(2) + ' 0 0 ' + h.toFixed(2) + ' ' + x.toFixed(2) + ' ' + y.toFixed(2) + ' cm /I Do Q BT /F 9 Tf 0.35 g ' + M + ' ' + (M - 6) + ' Td (' + (i + 1) + ' / ' + N + lat1((o.title ? '   ' + o.title : '') + (o.note ? '   ' + (o.note.length > 90 ? o.note.slice(0, 88) + '...' : o.note) : '')) + ') Tj ET', b = new Uint8Array(o.buf);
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
  async function step(d) { if (!(await leave()) || !cur) return; var S = scope(), k = S.indexOf(cur) + d; if (k >= 0 && k < S.length) { cur = S[k]; render(); } }
  $('slPile').addEventListener('click', function (e) { e.stopPropagation(); show(); });
  $('phX').addEventListener('click', async function () { if (cur && !(await leave())) return; if (cur && !(pick && direct)) { cur = form = null; render(); } else close(); });
  $('phPrev').addEventListener('click', function () { step(-1); }); $('phNext').addEventListener('click', function () { step(1); });
  $('phDel').addEventListener('click', async function () {
    var o = cur; if (!o || !(await window.confirmDelete(o.title ? '«' + o.title + '»' : 'la foto ' + (scope().indexOf(o) + 1)))) return;
    var k = scope().indexOf(o); if (k < 0) return; del(o); var S = scope(); cur = S[Math.min(k, S.length - 1)] || null; render();
  });
  $('phRedo').addEventListener('click', async function () { if (!cur || !(await leave())) return; var n = scope().indexOf(cur) + 1; redo = cur.id; close(); render(); if (window.MedidorPendientes) window.MedidorPendientes.say('Repetí la foto ' + n, 12000); });
  $('phAllDel').addEventListener('click', async function () {
    var S = acting(); if (S.length && await window.confirmDelete(S.length === 1 ? 'una foto de la bandeja' : S.length + ' fotos de la bandeja')) discard(S);
  });
  function discard(S) { S = S || tray(); sel = null; list = list.filter(function (o) { return S.indexOf(o) < 0; }); S.forEach(drop); store(function (s) { S.forEach(function (o) { s.delete(o.id); }); }); render(); }
  $('phAllSave').addEventListener('click', function () {
    var S = acting(); if (!S.length || full(S.length)) return;
    sel = null; keep(S); render(); toast({ type: 'success', title: S.length === 1 ? 'Guardada en la Lista' : S.length + ' fotos guardadas en la Lista', duration: 2000 });
  });
  /* Cerrar la herramienta con fotos en la bandeja: se avisa antes. La cierran su propio botón y todo lo que la reemplaza (otra herramienta, Listas, Buscar, plegar el menú): se frena ese toque y, si se confirma, se repite. */
  var pass = false, asking = null;
  window.addEventListener('click', function (e) {
    var t = e.target && e.target.closest && e.target.closest('#stripBottom button, #tpSearch, #tpFolder'), n;
    if (pass || !t || t.disabled || !(window.MedidorPendientes && window.MedidorPendientes.isOn()) || !(n = tray().length)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (asking && asking.isConnected) return;
    asking = toast({ type: 'warning', title: n === 1 ? 'Hay 1 foto sin guardar' : 'Hay ' + n + ' fotos sin guardar', message: n === 1 ? 'Está en la bandeja transitoria. Si cerrás, se pierde.' : 'Están en la bandeja transitoria. Si cerrás, se pierden.', duration: 0, actions: [
      { label: 'Cancelar', style: 'secondary' },
      { label: 'Ver bandeja', style: 'primary', onClick: function () { show(); } },
      { label: 'Cerrar y perderlas'.replace('perderlas', n === 1 ? 'perderla' : 'perderlas'), style: 'danger', onClick: function () { discard(); pass = true; try { t.click(); } finally { pass = false; } } }] });
    asking.style.cssText += ';position:fixed;left:10px;right:10px;bottom:calc(env(safe-area-inset-bottom, 0px) + 10px);z-index:90;width:auto;box-sizing:border-box'; document.body.appendChild(asking);
  }, true);
  function file(o, i) {
    var s = (o.title || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
    return new File([o.buf], (s ? s + '_' : '') + (i === undefined ? o.name : o.name.replace('.jpg', '_' + String(i + 1).padStart(2, '0') + '.jpg')), { type: 'image/jpeg' });
  }
  $('phShare').addEventListener('click', function () { send(acting().map(file)); });
  $('phSel').addEventListener('click', function () { sel = sel ? null : []; render(); });
  $('phShareOne').addEventListener('click', function () { if (cur) send([file(cur)]); });
  $('phPdf').addEventListener('click', function () { send([pdf(acting())]); });

  // ---------- La lista, dentro de «Listas» ----------
  var L0 = $('fotoList'), box = $('fotoItems'), q = $('fotoSearch'), direct = false;   // direct = se abrió una foto suelta: la X vuelve a la lista
  function shown() {
    var f = q.value.trim().toLowerCase();
    return kept().filter(function (o) { return !f || (titleOf(o) + ' ' + (o.note || '') + ' ' + kindTxt(o)).toLowerCase().indexOf(f) >= 0; }).reverse();
  }
  function closeList() { L0.classList.add('hidden'); }
  function opened() { return !L0.classList.contains('hidden'); }
  function renderList() {
    if (!L0 || !opened()) return;
    var U = window.MVui || {}, P = window.MVprox, ll = P && P.ll(), S = shown(), sc = box.scrollTop; box.textContent = '';
    $('fotoAll').hidden = !S.length; $('fotoAllT').textContent = S.length === 1 ? 'Ver y compartir la foto' : 'Ver y compartir las ' + S.length + ' juntas';
    if (!S.length) { var e = document.createElement('p'); e.className = 'text-xs text-slate-500 text-center py-4'; e.textContent = !loaded ? 'Cargando…' : q.value.trim() ? 'Sin resultados.' : 'Todavía no hay mediciones guardadas. Sacá una foto con la herramienta Pendientes y guardala con el disquete.'; box.appendChild(e); return; }
    S.forEach(function (o) {
      var card = document.createElement('div'), at = typeof o.lat === 'number' && typeof o.lng === 'number'; card.className = 'bg-slate-950 border border-slate-800 rounded-xl p-3'; card.dataset.id = o.id;
      card.innerHTML = '<div class="flex items-center gap-2 ft-open" role="button" tabindex="0"><img data-th alt="" class="ft-th"><div class="flex-1 min-w-0"><div class="font-bold text-xs truncate" data-nm></div><div class="ft-v"></div><div class="ft-k"></div><div class="text-[10px] text-slate-500" data-sm></div></div></div><div class="flex items-center gap-1.5 mt-2" data-btns></div>';
      card.querySelector('[data-nm]').textContent = o.title || 'Pendiente'; card.querySelector('.ft-v').textContent = [o.deg, o.pct].filter(Boolean).join(' · ');
      card.querySelector('.ft-k').textContent = kindTxt(o);
      card.querySelector('[data-sm]').textContent = createdTs(o.t) + (at ? (ll ? ' · ' + P.label({ d: P.path(ll, [{ lat: o.lat, lng: o.lng }, { lat: o.lat, lng: o.lng }]), inside: false }) : '') : ' · sin ubicación');
      if (o.note) { var nn = document.createElement('div'); nn.className = 'text-[11px] text-slate-300 mt-1 whitespace-pre-wrap'; nn.textContent = o.note; card.querySelector('.flex-1').appendChild(nn); }
      var op = card.querySelector('.ft-open'), view = function () { direct = true; show(shown().map(function (x) { return x.id; }), o); };
      op.setAttribute('aria-label', 'Ver ' + titleOf(o)); op.onclick = view; op.onkeydown = function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); view(); } };
      function mk(cls, label, html, fn) { var b = document.createElement('button'); b.type = 'button'; b.className = cls; b.style.cssText = U.IB_STYLE; b.title = label; b.setAttribute('aria-label', label); b.innerHTML = html; b.onclick = fn; card.querySelector('[data-btns]').appendChild(b); return b; }
      var go = mk(U.GO_BTN_CLS, 'Ir', U.ICO.go, function () { closeList(); map.setView([o.lat, o.lng], Math.max(map.getZoom(), 17)); });
      if (!at) { go.disabled = true; go.style.opacity = .4; }
      mk(U.EDIT_CLS, 'Editar', U.ICO.edit, function () { view(); $('phName').focus(); });
      mk(U.EDIT_CLS, 'Compartir', $('phShareOne').querySelector('svg').outerHTML, function () { send([file(o)]); });
      mk(U.DEL_CLS, 'Borrar', $('phDel').querySelector('svg').outerHTML, async function () { if (await window.confirmDelete('«' + titleOf(o) + '»')) { del(o); render(); } });
      card.querySelector('.ft-th').classList.toggle('ls', o.w > o.h); box.appendChild(card); thumb(o, card.querySelector('[data-th]'));
    });
    box.scrollTop = sc;
  }
  q.addEventListener('input', renderList);
  $('fmFoto').onclick = function () {
    $('folderMenu').classList.add('hidden'); $('tpFolder').setAttribute('aria-expanded', 'false'); document.body.classList.remove('pop-open');
    ['freeList', 'ringList', 'planoList'].forEach(function (id) { $(id).classList.add('hidden'); });
    q.value = ''; L0.classList.remove('hidden'); box.scrollTop = 0; renderList(); load();
  };
  $('fotoListClose').onclick = function () { closeList(); if (window.reopenFolder) window.reopenFolder(); };
  $('fotoAll').onclick = function () { direct = false; show(shown().map(function (o) { return o.id; })); };
  document.addEventListener('pointerdown', function (e) { if (opened() && !e.target.closest('#fotoList, #fmFoto, #phModal, .toast')) closeList(); }, true);
  ['tpSearch', 'tpFolder', 'modePoiBtn', 'modePolyBtn', 'modeLineBtn', 'modeTrackBtn', 'modeFreeBtn', 'modeRingBtn', 'modePlanoBtn', 'fmPoi', 'fmHito', 'fmPolygon', 'fmLine', 'fmTrack', 'fmFree', 'fmRing', 'fmPlano'].forEach(function (id) { var b = $(id); if (b) b.addEventListener('click', closeList, true); });
  // cuántas hay, sin leerlas todas al arrancar
  setTimeout(function () { if (!loaded) open().then(function (d) { var r = d.transaction('f').objectStore('f').count(IDBKeyRange.upperBound(TMP, true)); r.onsuccess = function () { known = r.result; badge(); }; }).catch(function () {}); }, 600);

  // ---------- Copia de seguridad ----------
  function b64(buf) { return new Promise(function (ok, no) { var fr = new FileReader(); fr.onload = function () { ok(fr.result); }; fr.onerror = function () { no(fr.error); }; fr.readAsDataURL(new Blob([buf], { type: 'image/jpeg' })); }); }
  async function exportAll(ids) {
    await load(); var a = [], K = kept().filter(function (o) { return !ids || ids.indexOf(o.id) >= 0; });   // solo la lista: la bandeja es transitoria
    for (var i = 0; i < K.length; i++) { var r = rec(K[i]); delete r.buf; r.img = await b64(K[i].buf); a.push(r); }
    return { format: 'medidor-fotos', version: 1, date: new Date().toISOString(), fotos: a };
  }
  /** Suma las fotos de una copia; lo que ya está se omite. full = no entraron por el tope de la lista */
  async function importAll(obj) {
    await load(); var r = { added: 0, dupes: 0, bad: 0, full: 0 }, nu = [], str = function (v, n) { return typeof v === 'string' ? v.slice(0, n) : ''; }, num = function (v, m) { return typeof v === 'number' && Math.abs(v) <= m ? v : null; };
    (obj && Array.isArray(obj.fotos) ? obj.fotos : []).forEach(function (x) {
      var m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(x && x.img || ''), bin, u, i;
      if (!m || !(x.w > 0 && x.w < 9999) || !(x.h > 0 && x.h < 9999) || !Number.isSafeInteger(x.id) || x.id < 0 || x.id >= TMP || !(x.t > 0)) { r.bad++; return; }
      try { bin = atob(m[1]); } catch (e) { r.bad++; return; }
      if (kept().some(function (y) { return y.t === x.t && y.buf.byteLength === bin.length; })) { r.dupes++; return; }
      if (kept().length >= MAX) { r.full++; return; }
      u = new Uint8Array(bin.length); for (i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      var id = x.id; while (list.some(function (y) { return y.id === id; })) id++;
      var o = item({ id: id, name: /^[\w-]+\.jpg$/.test(x.name) ? x.name : 'pendiente_' + id + '.jpg', t: x.t, w: x.w, h: x.h, buf: u.buffer, title: str(x.title, 60), note: str(x.note, 500), deg: str(x.deg, 12), pct: str(x.pct, 12), pos: x.pos === 'apaisado' || x.pos === 'parado' ? x.pos : '', k: x.k === 'h' || x.k === 'v' ? x.k : '', lat: num(x.lat, 90), lng: num(x.lng, 180) });
      list.push(o); nu.push(o); r.added++;
    });
    list.sort(function (a, b) { return a.id - b.id; });
    if (nu.length) await store(function (s) { nu.forEach(function (o) { s.put(rec(o)); }); });
    render(); r.lost = nu.length > 0 && dbBad; return r;
  }
  function byIds(ids) { return shown().filter(function (o) { return ids.indexOf(o.id) >= 0; }).concat(kept().filter(function (o) { return ids.indexOf(o.id) >= 0 && shown().indexOf(o) < 0; })); }
  /** v2-508: quita varias de la lista; devuelve la función que las repone */
  function remove(ids) {
    var S = byIds(ids), R = S.map(rec); list = list.filter(function (o) { return S.indexOf(o) < 0; }); S.forEach(drop); store(function (s) { ids.forEach(function (id) { s.delete(id); }); }); render();
    return function () { list = list.concat(R.map(item)).sort(function (a, b) { return a.id - b.id; }); store(function (s) { R.forEach(function (r) { s.put(rec(r)); }); }); render(); };
  }
  window.MedidorFotos = { remove: remove, share: function (ids, asPdf) { var S = byIds(ids); return send(asPdf ? [pdf(S)] : S.map(file)); }, load: load, add: add, count: count, exportAll: exportAll, importAll: importAll, refreshProx: renderList, list: kept, tray: tray, cancelRedo: function () { if (redo !== null) { redo = null; render(); } } };
})();
