window.MV = window.MV || {}; window.MV.brujula = '2026.12.25-v2-526';   // versión: debe coincidir con app.js (se controla al iniciar)
/* [brujula.js] Brújula, navegación y filtros de visibilidad. Parte de la lógica principal; se carga en el orden de index.html. */
// ========== BRÚJULA ==========
// La flecha verde, su línea y la etiqueta quedan fijas (hacia donde mirás); la rosa de los vientos gira debajo para
// mostrar dónde está el norte. El mapa no rota. Fuente: sensor del teléfono (corregido por declinación) y, si te movés
// rápido, el rumbo del GPS. Etiqueta: rumbo verdadero (V) · magnético (M) · punto cardinal.
let compassNorth = 'V';   // norte al que apunta la rosa: 'V' verdadero | 'M' magnético
try { if (localStorage.getItem('medidor_norte') === 'M') compassNorth = 'M'; } catch (e) {}
function setCompassNorth(n) {
  compassNorth = n === 'M' ? 'M' : 'V';
  try { localStorage.setItem('medidor_norte', compassNorth); } catch (e) {}
  syncNorthUI(); compassLastTxt = ''; renderCompass(); try { updateNavLabel(); } catch (e) {}
  // paneles de consulta abiertos (POI, mediciones): resalta el rumbo elegido sin cerrarlos
  document.querySelectorAll('.rb-blk').forEach(el => el.setAttribute('data-north', compassNorth));
  try { if (inspectItem) refreshInspectOverlays(); } catch (e) {}
}
// Etiquetas en el mapa: 'on' | 'ghost' (translúcido) | 'off'
let labelMode = 'on';
try { const v = localStorage.getItem('medidor_etiquetas'); if (v === 'ghost' || v === 'off') labelMode = v; } catch (e) {}
function setLabelMode(m) {
  labelMode = (m === 'ghost' || m === 'off') ? m : 'on';
  try { localStorage.setItem('medidor_etiquetas', labelMode); } catch (e) {}
  syncLabelUI();
}
function syncLabelUI() {
  document.body.classList.toggle('lbl-ghost', labelMode === 'ghost');
  document.body.classList.toggle('lbl-off', labelMode === 'off');
  document.querySelectorAll('.lbl-pick').forEach(b => b.setAttribute('aria-pressed', b.dataset.lbl === labelMode ? 'true' : 'false'));
}
function syncNorthUI() {
  const swN = document.getElementById('swNorth');
  if (swN) { swN.dataset.pos = compassNorth === 'M' ? '1' : '0'; swN.setAttribute('aria-checked', compassNorth === 'M' ? 'true' : 'false'); }
  try { renderCompass(); if (typeof navPoi !== 'undefined' && navPoi && typeof updateNavLabel === 'function') updateNavLabel(); } catch (e) {}
  document.querySelectorAll('.north-pick').forEach(b => b.setAttribute('aria-pressed', b.dataset.north === compassNorth ? 'true' : 'false'));
}
let compassSensor = { h: null, t: 0, acc: null };     // rumbo verdadero según el sensor
let compassGps = { h: null, speed: 0, t: 0 };
let compassShown = 0, compassNum = null, compassDrawT = 0, compassSeeded = false, compassTimer = null, compassOn = false, compassLastTxt = '';
const wrap360 = (d) => ((d % 360) + 360) % 360;
const shortDiff = (from, to) => { let d = wrap360(to - from); if (d > 180) d -= 360; return d; };

let gpsSpeed = { v: null, t: 0 }, gpsPrevFix = null;
/** Velocidad (m/s) del último fijo: la del GPS si existe; si no, desplazamiento / tiempo entre fijos (con zona muerta por el ruido) */
function noteGpsSpeed(c) {
  const now = Date.now();
  let v = (typeof c.speed === 'number' && isFinite(c.speed) && c.speed >= 0) ? c.speed : null;
  if (v === null && gpsPrevFix) {
    const dt = (now - gpsPrevFix.t) / 1000;
    if (dt >= 0.8 && dt <= 15) {
      const d = L.latLng(gpsPrevFix.lat, gpsPrevFix.lng).distanceTo(L.latLng(c.latitude, c.longitude));
      v = d < Math.max(3, (c.accuracy || 0) * 0.6) ? 0 : d / dt;
    }
  }
  gpsPrevFix = { lat: c.latitude, lng: c.longitude, t: now };
  gpsSpeed = { v, t: now };
  // «En marcha» con histéresis: hacen falta 3 fijos seguidos rápidos y buenos para empezar a seguirte, y 2 lentos para dejar de hacerlo.
  // Un fijo suelto con velocidad falsa (pasa con el teléfono quieto y mala señal) ya no recentra el mapa.
  const sp = v || 0, good = !c.accuracy || c.accuracy <= 65;
  if (sp >= 1.8 && good) { if (!movFast) movStart = { lat: c.latitude, lng: c.longitude }; movFast++; movSlow = 0; } else if (sp < 1) { movSlow++; movFast = 0; } else movFast = 0;
  // Además de la velocidad, hace falta un desplazamiento real (≥ 25 m desde que empezó la racha): con el teléfono quieto, el ruido del GPS no hace «viajar» al mapa.
  const realMove = movStart && L.latLng(movStart.lat, movStart.lng).distanceTo(L.latLng(c.latitude, c.longitude)) >= 25;
  if (movFast >= 3 && (realMove || movingFlag)) movingFlag = true; else if (movSlow >= 2) movingFlag = false;
}
let movFast = 0, movSlow = 0, movingFlag = false, movStart = null;
const isTravelling = () => movingFlag && Date.now() - gpsSpeed.t < 8000;
const navSpeed = () => (Date.now() - gpsSpeed.t < 8000 ? gpsSpeed.v : null);
function noteGpsHeading(c) {
  const sp = (typeof c.speed === 'number' && isFinite(c.speed)) ? c.speed : 0;
  const h = (typeof c.heading === 'number' && isFinite(c.heading)) ? c.heading : null;
  compassGps = { h, speed: sp, t: Date.now() };
  try { learnCompass({ speed: (typeof c.speed === 'number' && isFinite(c.speed)) ? c.speed : null, heading: h, accuracy: c.accuracy }); } catch (e) {}
}
let compassRaw = null;   // última lectura cruda del sensor (para el diagnóstico)
/** Giro de la pantalla respecto de los ejes del sensor (0 = parado, 90 / −90 = apaisado). v2-502: el iPad toma el apaisado como posición natural, así que su
 *  screen.orientation.angle da 90 estando parado, pero los ejes del sensor son siempre los de parado. Por eso manda window.orientation; si no está, se corrige según el tipo de orientación. */
function screenTurn() {
  if (typeof window.orientation === 'number') return window.orientation;
  const o = screen.orientation; if (!o || typeof o.angle !== 'number') return 0;
  return o.angle - (/^portrait/.test(o.type || '') === (o.angle % 180 !== 0) && o.type ? 90 : 0);
}
let declC = { t: 0, v: 0 };
/** Declinación donde estás, para la brújula: se recalcula cada 2 s y no en cada lectura del sensor (60 por segundo) */
function compassDecl() {
  const now = Date.now();
  if (now - declC.t > 2000 || now < declC.t) { const ll = userLL() || (map && map.getCenter ? map.getCenter() : { lat: -34.6, lng: -58.4 }); declC = { t: now, v: magneticDeclination(ll.lat, ll.lng) }; }
  return declC.v;
}
/* v2-512: brújula + giróscopo (iPhone y iPad). La brújula del teléfono dice dónde está el norte, pero a veces se queda dura y después pega un salto, y desde iOS 26, en marcha,
   puede repetir el rumbo de desplazamiento en lugar de hacia dónde apunta. El giróscopo (alpha) no sabe dónde está el norte, pero sigue cada giro al instante.
   La aguja se mueve con el giróscopo, y la brújula corrige de a poco la diferencia entre los dos (off):
   · diferencia chica: se corrige suave, y más lento mientras girás;
   · giraste y la brújula no acompañó: está dura; se la espera hasta 15 s si no se movió nada, o 6 s si quedó en otro valor (en marcha, mientras repita el rumbo del GPS);
   · la brújula cambió sola, con el teléfono quieto: es un imán que pasa o se recalibró; se le cree si dura más de 1 s. */
const gyro = { y: null, off: null, turn: 0, t: 0, t0: 0, big: 0, stuck: false, rate: 0, adopt: false, ref: null };
function gyroReset() { gyro.y = gyro.off = null; gyro.ref = null; gyro.adopt = false; gyro.big = 0; gyro.rate = 0; }
/** c = brújula (° magnéticos, null si no hay dato) → rumbo magnético a usar, o null */
function fuseHeading(e, c, acc) {
  const now = Date.now(), g = gyro, cb = typeof e.beta === 'number' ? Math.cos(e.beta * Math.PI / 180) : 1;
  if (typeof e.alpha !== 'number' || !isFinite(e.alpha) || Math.abs(cb) < 0.17) { gyroReset(); return c; }   // sin giróscopo, o teléfono casi vertical: ahí el giro no se puede leer
  const y = wrap360(-e.alpha + (cb < 0 ? 180 : 0)), dt = now - g.t; g.t = now;
  if (g.y === null || dt > 1000 || dt < 0) { gyroReset(); g.y = y; g.t0 = now; if (c !== null) g.off = shortDiff(y, c); return c; }
  const dy = shortDiff(g.y, y); g.y = y;
  if (g.off === null) { if (c !== null) { g.off = shortDiff(y, c); g.t0 = now; } return c; }
  if (Math.abs(dy) > 30 && dt < 200) g.off -= dy;   // el giróscopo se reinició: se empalma sin salto
  else { g.turn += dy; g.rate += (Math.abs(dy) * 1000 / Math.max(dt, 10) - g.rate) * Math.min(1, dt / 200); }
  if (c !== null && !(acc !== null && acc < 0)) {
    const inn = shortDiff(y + g.off, c); let tau = 0;
    if (Math.abs(inn) < 10 || !g.ref) g.ref = { turn: g.turn, c };   // última vez que coincidieron: desde ahí se ve cuál de los dos se movió
    if (Math.abs(inn) <= 20) { g.big = 0; tau = now - g.t0 < 3000 ? 300 : 1500 * (1 + g.rate / 6); if (g.adopt) { tau = 400; if (Math.abs(inn) < 2) g.adopt = false; } }
    else {
      if (!g.big) { g.big = now; g.stuck = Math.abs(g.turn - g.ref.turn) > Math.abs(shortDiff(g.ref.c, c)); }
      const course = compassGps.h !== null && now - compassGps.t < 5000 && Math.max(compassGps.speed || 0, navSpeed() || 0) >= 0.8 && Math.abs(shortDiff(compassGps.h, c + compassDecl())) < 12;
      if (g.stuck && course) g.big = now;   // en marcha y la brújula repite el rumbo del GPS: no dice hacia dónde apunta el teléfono
      else if (now - g.big > (!g.stuck ? 1000 : Math.abs(shortDiff(g.ref.c, c)) < 3 ? 15000 : 6000)) { tau = 400; g.adopt = true; }
    }
    if (tau) g.off += inn * (1 - Math.exp(-dt / tau));
  }
  return wrap360(y + g.off);
}
function onDeviceOrientation(e) {
  compassEvT = Date.now();
  compassRaw = { wk: (typeof e.webkitCompassHeading === 'number' && isFinite(e.webkitCompassHeading)) ? e.webkitCompassHeading : null, a: e.alpha, b: e.beta, g: e.gamma, abs: e.absolute === true, acc: (typeof e.webkitCompassAccuracy === 'number') ? e.webkitCompassAccuracy : null };
  let h = null;
  if (typeof e.webkitCompassHeading === 'number' && isFinite(e.webkitCompassHeading)) h = e.webkitCompassHeading;   // iOS (norte magnético)
  else if (e.absolute === true && typeof e.alpha === 'number') h = wrap360(360 - e.alpha);                          // Android (norte magnético)
  if (h === null) return;
  const acc = (typeof e.webkitCompassAccuracy === 'number') ? e.webkitCompassAccuracy : null;   // iOS: error estimado en grados (-1 = sin calibrar)
  const beta = (typeof e.beta === 'number' && isFinite(e.beta)) ? e.beta : null;   // inclinación: 0 = plano boca arriba, 90 = vertical
  if (typeof e.webkitCompassHeading === 'number') { h = fuseHeading(e, acc !== null && acc < 0 && h === 0 ? null : h, acc); if (h === null) return; }   // 0 y sin calibrar = el iPhone todavía no tiene rumbo (no es el norte)
  compassSensor = { h: wrap360(h + compassDecl() + screenTurn()), t: Date.now(), acc, beta };   // verdadero = magnético + declinación (Este +); apaisado, cuenta la parte de arriba de la pantalla
  // al girar se dibuja más seguido (hasta 30 por segundo); quieto alcanza con el refresco normal
  if (compassTimer && lastSrc === 'sensor' && Date.now() - compassDrawT >= 33 && Math.abs(shortDiff(compassShown, compassSensor.h + corrNow())) > 1) renderCompass();
}
// Sensor dudoso: sin calibrar, o teléfono en una posición donde el iPhone puede dar el rumbo invertido (pantalla hacia abajo / boca abajo)
const sensorPoor = () => (compassSensor.acc !== null && (compassSensor.acc < 0 || compassSensor.acc > 40)) ||
  (compassSensor.beta !== null && compassSensor.beta !== undefined && (compassSensor.beta > 115 || compassSensor.beta < -25));
/** Brújula «asentándose»: el iPhone informa un error grande (> 20°) o sin calibrar. Se avisa al empezar a navegar o grabar,
 *  y se muestra el margen (±) junto a la brújula. Entra tras 3 s seguidos con error alto y sale cuando baja a 15° o menos. */
const compassSettle = { on: false, since: 0, toasted: 0, announced: false };
function compassBadNow() {
  const a = compassSensor.acc;
  if (a === null || a === undefined || !(compassSensor.h !== null && sensorFresh(compassSensor.t, 3000))) return null;
  return a < 0 || a > 20 ? true : (a <= 15 ? false : null);   // 15–20°: zona intermedia, mantiene el estado
}
function updateCompassSettle() {
  const now = Date.now(), bad = compassBadNow();
  const st = compassSettle;
  if (bad === true) {
    if (!st.since) st.since = now;
    if (!st.on && now - st.since >= 3000) st.on = true;
  } else if (bad === false) {
    st.since = 0;
    if (st.on) {
      st.on = false;
      if (st.announced) { st.announced = false; toast({ type: 'success', title: 'Brújula lista', message: 'Ya se asentó: el rumbo es confiable.', duration: 2500 }); }
    }
  }
  const svg = document.getElementById('compassSvg');
  // v2-459: «respira» solo si el rumbo no es de fiar (sin calibrar, error > 40° o teléfono en posición rara) durante 3 s seguidos.
  // Con un error intermedio (20–40°, lo habitual dentro de una casa) la brújula queda quieta y se muestra el margen: ±25°
  let hp = null; try { hp = pickHeading(); } catch (e) {}
  if (hp && hp.poor) { if (!st.poorT) st.poorT = now; } else st.poorT = 0;
  if (svg) svg.classList.toggle('settling', !!st.poorT && now - st.poorT >= 3000);
  const eb = document.getElementById('cmpErr');
  if (eb) {
    const a = compassSensor.acc, t = st.on && a > 0 && hp && hp.src !== 'GPS' ? '±' + Math.max(20, Math.round(a / 5) * 5) + '°' : '';
    if (eb.textContent !== t) setTxt(eb, t);
  }
  // Aviso (una vez cada 10 min) solo si estás navegando a un POI o grabando
  if (st.on && !st.announced && (navPoi || gpsWatchId !== null) && now - st.toasted > 600000) {
    st.announced = true; st.toasted = now;
    toast({ type: 'warning', title: 'Brújula asentándose', message: 'Mové el teléfono dibujando un 8 en el aire. Hasta que mejore, la flecha puede estar corrida unos grados.', duration: 9000 });
  }
}
// ---- v2-324: corrección de la brújula aprendida caminando ----
// Si el sensor del teléfono marca siempre corrido respecto del GPS (p. ej. +66° por una calibración mala del iPhone), la app lo aprende mientras
// caminás derecho y lo compensa. Se usa el sensor CRUDO contra el rumbo de marcha del GPS (verdadero): d = GPS − sensor, promedio circular de las últimas 40 muestras.
// Solo cuenta con marcha pareja (0,7–3,5 m/s), buena señal, sin giros ni temblor, y si las muestras coinciden entre sí (confianza ≥ 0,85).
// v2-515: lo aprendido vale solo un rato (15 min sin confirmarse) y nunca pasa a la próxima apertura: el iPhone se recalibra solo, y una corrección vieja o mal aprendida
// (teléfono de costado, en el bolsillo) dejaba el norte corrido para siempre. Se aplica desde 20°, para fallas gruesas del sensor, y se avisa cuando empieza.
const CORR_ON_KEY = 'medidor_comp_corr_on', CORR_MIN = 20, CORR_TTL = 900000;
let corrOn = true; try { corrOn = localStorage.getItem(CORR_ON_KEY) !== '0'; localStorage.removeItem('medidor_comp_corr'); } catch (e) {}
let corrSaved = null, corrTold = false;   // { c: grados, r, ts: última confirmación }
const corrWin = [], corrWinT = []; let vehT = 0;   // vehT: última vez que ibas a velocidad de vehículo
let corrPrev = null;
function corrForget() { corrWin.length = 0; corrWinT.length = 0; corrSaved = null; corrPrev = null; corrTold = false; }
function corrStats() {
  const n = corrWin.length; if (!n) return null;
  let sx = 0, sy = 0; corrWin.forEach(d => { const a = d * Math.PI / 180; sx += Math.cos(a); sy += Math.sin(a); });
  return { c: wrap360(Math.atan2(sy, sx) * 180 / Math.PI), r: Math.hypot(sx, sy) / n, n };
}
/** Grados a sumar al sensor (0 si está desactivada o todavía no aprendió nada confiable) */
function corrNow() {
  if (!corrOn || !corrSaved || Date.now() - corrSaved.ts > CORR_TTL) return 0;
  return Math.abs(shortDiff(0, corrSaved.c)) < CORR_MIN ? 0 : corrSaved.c;
}
/** Rumbo del GPS − sensor, promedio de las últimas n muestras (° con signo), o null */
function corrRecent(n) {
  if (corrWin.length < n) return null;
  let sx = 0, sy = 0; corrWin.slice(-n).forEach(d => { sx += Math.cos(d * Math.PI / 180); sy += Math.sin(d * Math.PI / 180); });
  return Math.hypot(sx, sy) / n >= 0.85 ? Math.atan2(sy, sx) * 180 / Math.PI : null;
}
function learnCompass(c) {
  if (!corrOn) return;
  const sp = c.speed, h = c.heading, now = Date.now();
  // v2-469: en un vehículo la chapa desvía el sensor, y en tránsito lento la velocidad se confunde con la de una caminata. Por encima de 16 km/h
  // se deja de aprender por 3 minutos y se descarta lo aprendido en el último minuto (el arranque)
  if (typeof sp === 'number' && sp > 4.5 && (!c.accuracy || c.accuracy <= 25)) {
    vehT = now;
    while (corrWinT.length && now - corrWinT[corrWinT.length - 1] < 60000) { corrWinT.pop(); corrWin.pop(); }
    if (corrSaved && now - corrSaved.ts < 60000) corrSaved = null;   // lo aprendido durante el arranque tampoco vale
  }
  if (now - vehT < 180000) { corrPrev = null; return; }
  if (compassSensor.acc !== null && compassSensor.acc > 25) { corrPrev = null; return; }   // el propio teléfono avisa que el sensor está muy desviado
  if (!(typeof sp === 'number' && isFinite(sp) && sp >= 0.7 && sp <= 3.5) || !(typeof h === 'number' && isFinite(h))) { corrPrev = null; return; }
  if (c.accuracy && c.accuracy > 25) return;
  if (!(compassSensor.h !== null && sensorFresh(compassSensor.t, 1500)) || sensorPoor()) return;
  const prev = corrPrev; corrPrev = { g: h, s: compassSensor.h, t: now };
  if (!prev || now - prev.t > 3000) return;
  if (Math.abs(shortDiff(prev.g, h)) > 12 || Math.abs(shortDiff(prev.s, compassSensor.h)) > 15) return;   // giro o temblor: no cuenta
  corrWin.push(shortDiff(compassSensor.h, h)); corrWinT.push(now); if (corrWin.length > 40) { corrWin.shift(); corrWinT.shift(); }
  while (corrWinT.length && now - corrWinT[0] > CORR_TTL) { corrWinT.shift(); corrWin.shift(); }
  // si se está corrigiendo y el sensor solo, sin corregir, ya coincide con el GPS (6 muestras), la corrección sobra: se borra en el momento
  const rc = corrRecent(6);
  if (corrNow() && rc !== null && Math.abs(rc) < CORR_MIN) { corrForget(); return; }
  const st = corrStats();
  if (st && st.n >= 15 && st.r >= 0.85) {
    corrSaved = { c: st.c, r: st.r, ts: now };
    if (corrNow() && !corrTold) {   // que se sepa: nada corrige el norte sin avisar
      corrTold = true;
      toast({ type: 'info', title: 'Brújula corregida ' + corrSign(st.c), message: 'Mientras caminás, el sensor marca siempre corrido respecto del GPS, y la app lo compensa. Se borra sola a los 15 minutos o cuando vuelvan a coincidir. Si llevás el teléfono de costado o no apunta hacia donde caminás, tocá «No corregir».',
        actions: [{ label: 'No corregir', icon: 'x', onClick: () => setCorr(false) }, { label: 'Está bien', style: 'secondary' }] });
    }
  }
}
const corrSign = (v) => { const x = v > 180 ? v - 360 : v; return (x >= 0 ? '+' : '−') + Math.abs(Math.round(x)) + '°'; };
function setCorr(on) { corrOn = on; corrForget(); try { localStorage.setItem(CORR_ON_KEY, on ? '1' : '0'); } catch (e) {} }
function corrStatusText() {
  if (!corrOn) return 'Desactivada: se usa el sensor tal cual.';
  const k = corrNow(), st = corrStats();
  if (k) return `Corrigiendo ${corrSign(k)} (aprendido caminando hace ${Math.max(1, Math.round((Date.now() - corrSaved.ts) / 60000))} min, confianza ${Math.round(corrSaved.r * 100)} %).`;
  if (corrSaved && Date.now() - corrSaved.ts <= CORR_TTL) return 'El sensor coincide con el GPS: no hace falta corregir.';
  return st && st.n ? `Aprendiendo… ${st.n}/15 muestras. Caminá derecho con el teléfono en la mano, siempre igual.` : 'Todavía sin datos: caminá derecho unos 30 s con el teléfono en la mano, siempre igual.';
}
(function () {
  function init() {
    const box = document.getElementById('compCorrStatus'); if (!box) return;
    const sync = () => { setTxt(box, corrStatusText()); document.querySelectorAll('.corr-pick').forEach(b => b.setAttribute('aria-pressed', (b.dataset.corr === '1') === corrOn ? 'true' : 'false')); };
    document.querySelectorAll('.corr-pick').forEach(b => b.onclick = () => { setCorr(b.dataset.corr === '1'); sync(); });
    const rs = document.getElementById('compCorrReset');
    if (rs) rs.onclick = () => { corrForget(); sync(); toast({ type: 'success', title: 'Corrección borrada', message: 'La app vuelve a aprender cuando caminés.', duration: 2500 }); };
    sync(); setInterval(sync, 1500);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else setTimeout(init, 0);
})();
/** Rumbo a mostrar: el sensor del teléfono; el GPS solo como respaldo si el sensor no da datos */
let fastGps = false;
let lastSrc = null, walkRef = null, walkOv = null;   // walkRef: última vez que sensor y GPS coincidieron; walkOv: rumbo del GPS + lo que gira el teléfono
let walkGps = false, walkOverride = false, walkBadSince = 0, walkGoodSince = 0;   // caminando: el GPS corrige un sensor que contradice la marcha
function pickHeading() {
  const now = Date.now();
  const gpsOk = compassGps.h !== null && now - compassGps.t < 5000;
  const senOk = compassSensor.h !== null && sensorFresh(compassSensor.t, 3000);
  // La flecha indica hacia dónde apunta el teléfono (aunque camines en otro sentido): manda siempre el sensor.
  // El rumbo del GPS es la dirección de desplazamiento y solo sirve de respaldo cuando el sensor no da datos.
  // En vehículo (≥ 8 m/s ≈ 29 km/h, y hasta bajar de 5 m/s) manda el rumbo de marcha del GPS: el sensor magnético se desvía
  // por la chapa y la electrónica del auto, y a esa velocidad el frente del vehículo coincide con el desplazamiento.
  if (gpsOk) {
    if (compassGps.speed >= 8) fastGps = true; else if (compassGps.speed < 5) fastGps = false;
  } else fastGps = false;
  if (fastGps) { return { h: compassGps.h, src: 'GPS' }; }
  // A pie (desde ~3 km/h): el sensor magnético se desvía con imanes (funda, soporte), cables de alta tensión, metales o sin calibrar, y a veces da un rumbo corrido ~90° o invertido.
  // Si el rumbo de marcha del GPS contradice al sensor (más de 50° durante 1,5 s), manda el del GPS hasta que vuelvan a coincidir (menos de 25° durante 2,5 s).
  // Parado, o si coinciden, sigue mandando el sensor (indica hacia dónde apunta el teléfono).
  if (gpsOk && senOk) {
    const spd = Math.max(compassGps.speed, (now - gpsSpeed.t < 5000 && gpsSpeed.v) || 0);   // velocidad del GPS o, si no la informa, la calculada entre fijos
    if (spd >= 0.8) walkGps = true; else if (spd < 0.5) walkGps = false;
  } else walkGps = false;
  if (walkGps) {
    const side = shortDiff(compassGps.h, wrap360(compassSensor.h + corrNow())), diff = Math.abs(side), gy = gyro.y !== null;
    if (diff < 25) walkRef = gy ? { turn: gyro.turn, h: compassGps.h, t: now } : null;
    // v2-512: si venían coincidiendo y la diferencia es lo que giraste el teléfono, no hay error: estás apuntando a un costado
    const turned = gy && walkRef && now - walkRef.t < 60000 && Math.abs(shortDiff(gyro.turn - walkRef.turn - shortDiff(walkRef.h, compassGps.h), side)) < 35;
    if (!walkOverride) {
      if (diff > 50 && !turned) { if (!walkBadSince) walkBadSince = now; if (now - walkBadSince >= 1500) { walkOverride = true; walkGoodSince = 0; } } else walkBadSince = 0;
    } else if (diff < 25) {
      if (!walkGoodSince) walkGoodSince = now;
      if (now - walkGoodSince >= 2500) { walkOverride = false; walkBadSince = 0; }
    } else walkGoodSince = 0;
  } else { walkOverride = false; walkBadSince = 0; walkGoodSince = 0; walkRef = null; }
  if (!walkOverride) walkOv = null;
  else {
    if (gyro.y === null) return { h: compassGps.h, src: 'GPS' };
    // el rumbo del GPS llega una vez por segundo: entre medio, la aguja acompaña lo que gira el teléfono
    if (!walkOv) walkOv = { h: compassGps.h, turn: gyro.turn, t: compassGps.t };
    walkOv.h = wrap360(walkOv.h + gyro.turn - walkOv.turn); walkOv.turn = gyro.turn;
    if (walkOv.t !== compassGps.t) { walkOv.t = compassGps.t; walkOv.h = wrap360(walkOv.h + shortDiff(walkOv.h, compassGps.h) * 0.3); }
    return { h: walkOv.h, src: 'GPS' };
  }
  if (senOk) { return { h: wrap360(compassSensor.h + corrNow()), src: 'sensor', poor: sensorPoor() }; }
  if (gpsOk && compassGps.speed >= 1) { return { h: compassGps.h, src: 'GPS' }; }
  return null;
}
/** En iPhone el sensor de movimiento pide un permiso que solo se puede pedir con un toque */
const compassNeedsTap = () => { const D = window.DeviceOrientationEvent; return !!(D && typeof D.requestPermission === 'function') && compassSensor.h === null; };
/* v2-526: el cartel dice qué pasa de verdad. Antes decía «Tocá la brújula» también con el permiso ya dado (o rechazado), y tocarla no cambiaba nada */
let compassPerm = '', compassGrantT = 0, compassEvT = 0, compassRebindT = 0, compassRebindN = 0;   // '' sin pedir · granted · denied
const compassStuck = () => compassPerm === 'granted' && compassOn && Date.now() - Math.max(compassGrantT, compassSensor.t || 0) > 4000;
const compassWaitTxt = () => compassPerm === 'denied' ? 'Sin permiso' : compassStuck() ? 'Sin datos' : compassPerm !== 'granted' && compassNeedsTap() ? 'Tocá la brújula' : 'Sin rumbo…';
/** Con permiso y sin datos: se suelta el sensor y se vuelve a pedir, cada 5 s al principio y después cada 20 s */
function compassRetry() {
  const now = Date.now();
  if (!compassStuck()) { compassRebindN = 0; return; }
  if (now - compassRebindT < (compassRebindN < 4 ? 5000 : 20000)) return;
  compassRebindT = now; compassRebindN++;
  compassListen(false); setTimeout(() => { if (compassOn) compassListen(true); }, 300);
}
function compassListen(on) {
  ['deviceorientation', 'deviceorientationabsolute'].forEach(ev => window[on ? 'addEventListener' : 'removeEventListener'](ev, onDeviceOrientation));
}
let declDrawT = 0;
function renderCompass() {
  if (typeof dimEl !== 'undefined' && dimEl) return;   // pantalla negra: no hay nada que dibujar
  const rose = document.getElementById('compassRose');
  const cap = document.getElementById('compassCaption');
  if (!rose || !cap) return;
  const $c = (id) => document.getElementById(id);
  const p = pickHeading();
  let key;
  if (p) {
    if (!compassSeeded) { compassShown = p.h; compassSeeded = true; }   // la primera vez, directo al rumbo (sin giro de arranque)
    // v2-512: un solo rumbo suavizado (verdadero) para la aguja, el número y la flecha del mapa, así dicen siempre lo mismo. Con giróscopo casi no hace falta suavizar
    const dtD = Math.min(1000, Math.max(0, Date.now() - compassDrawT)); lastSrc = p.src;
    compassShown = wrap360(compassShown + shortDiff(compassShown, p.h) * (1 - Math.exp(-dtD / (p.src === 'sensor' && gyro.y !== null ? 60 : 180))));
    const val = compassNorth === 'M' ? magneticBearing(compassShown, compassDecl()) : compassShown;   // la rosa gira según el norte elegido
    rose.setAttribute('transform', `rotate(${(-val).toFixed(1)} 32 32)`);
    if (compassNum === null || Math.abs(shortDiff(compassNum, val)) > 0.7) compassNum = Math.round(val) % 360;   // en el límite entre dos grados no va y viene
    // v2-355: una sola cifra (la del norte elegido, V o M) y debajo, más chica, la recíproca
    const card = bearingCardinal(compassNorth === 'M' ? wrap360(compassNum + compassDecl()) : compassNum);
    key = `${compassNum}|${card}|${p.src}`;
    if (key !== compassLastTxt) {
      setTxt($c('ccBrg'), `${compassNum}°`);
      if (p.src !== 'GPS') setTxt($c('ccCard'), card); else $c('ccCard').innerHTML = card + (p.src === 'GPS' ? ' <span class="gps-live">GPS</span>' : '');
      { const rc = $c('ccRec'), tx = ` ${brg0(compassNum + 180)}°`; if (rc.childNodes.length === 2 && rc.lastChild.nodeType === 3) rc.lastChild.nodeValue = tx; else rc.innerHTML = `<span class="cc-ar">↓</span>${tx}`; }
      compassLastTxt = key;
    }
    setCls(cap, 'has-h', true); setCls(cap, 'no-h', false);
  } else {
    key = compassWaitTxt(); compassRetry();
    if (key !== compassLastTxt) { $c('ccMsg').textContent = key; compassLastTxt = key; }
    setCls(cap, 'has-h', false); setCls(cap, 'no-h', true);
  }
  if (Date.now() - declDrawT > 500) { declDrawT = Date.now(); try { updateMapDecl(); } catch (e) {} }   // declinación de tu ubicación, y la tarjeta de la mira
  const nm = $c('ccNM'); if (nm) { const pos = compassNorth === 'M' ? '1' : '0'; if (nm.dataset.pos !== pos) { nm.dataset.pos = pos; nm.setAttribute('aria-checked', pos === '1' ? 'true' : 'false'); } }
  // flecha del destino (color del POI) alrededor del aro: al alinearse con la flecha fija, esta toma el color del POI
  try {
    const g = $c('compassPoi'), fa = $c('compassFixedArrow');
    if (g && fa) {
      if (p && typeof navPoi !== 'undefined' && navPoi && typeof navBrg !== 'undefined' && navBrg !== null) {
        const col = navColor(), dk = window.legibleOnDark(col) !== col, rel = shortDiff(compassShown, navBrg), al = Math.abs(rel) <= 10;
        g.style.display = al ? 'none' : '';
        g.setAttribute('transform', `rotate(${rel.toFixed(1)} 32 44)`);
        g.firstElementChild.setAttribute('fill', col);
        g.firstElementChild.setAttribute('stroke', dk ? '#ffffff' : '#0f172a');   // v2-469: destino negro = flecha negra con borde blanco, igual que la del punto azul
        fa.setAttribute('fill', al ? col : '#fbbf24'); fa.setAttribute('stroke', al && dk ? '#ffffff' : '#0f172a');
      } else { g.style.display = 'none'; fa.setAttribute('fill', '#fbbf24'); fa.setAttribute('stroke', '#0f172a'); }
    }
  } catch (e) {}
  try { updateCompassSettle(); } catch (e) {}
  compassDrawT = Date.now();
  updateNavArrow();   // la flecha de rumbo está siempre (con GPS y rumbo disponibles), no solo al navegar
}
/** Enciende o apaga el sensor y el refresco (solo mientras la brújula está en modo rumbo y a la vista) */
function compassActive(on) {
  if (on === compassOn) return;
  compassOn = on; gyroReset();
  if (on) {
    compassListen(true); if (compassPerm === 'granted') compassGrantT = Date.now();   // al volver, los 4 s de espera empiezan de nuevo
    compassTimer = setInterval(renderCompass, 100);
  } else {
    compassListen(false);
    clearInterval(compassTimer); compassTimer = null;
  }
}
let compassAsked = false;   // ya se pidió el permiso del sensor en esta apertura
async function enableCompassSensor() {
  compassAsked = true;
  // iOS pide un permiso explícito para el sensor de movimiento y solo se puede pedir desde un toque
  const D = window.DeviceOrientationEvent;
  if (D && typeof D.requestPermission === 'function') {
    try {
      const stuck = compassStuck(), r = await D.requestPermission(), app = isStandalone() ? 'la app' : 'Safari';
      if (r !== 'granted') { compassPerm = 'denied'; toast({ type: 'warning', title: 'La brújula no tiene permiso', message: `1. Cerrá ${app} del todo (deslizala hacia arriba en el selector de apps) y volvé a abrir.\n2. Tocá la brújula y elegí Permitir.\nMientras tanto, el rumbo se toma del GPS cuando te movés.`, duration: 12000 }); }
      else {
        if (compassPerm !== 'granted') { compassPerm = 'granted'; compassGrantT = Date.now(); }
        if (stuck) {   // ya estaba permitido y no llegan datos
          compassRebindT = 0; compassRebindN = 0; compassRetry();
          toast({ type: 'warning', title: 'El iPhone no entrega el rumbo', message: (Date.now() - compassEvT < 3000 ? 'Llega el movimiento pero no el norte: girá el teléfono dibujando un 8, lejos de imanes y metales.\n' : 'El permiso está dado, pero no llegan datos. La app sigue intentando sola.\n') + `Si no vuelve: cerrá ${app} del todo y abrila de nuevo; como último recurso, reiniciá el iPhone.`, duration: 12000 });
        }
      }
    } catch (e) {
      toast({ type: 'warning', title: 'Sensor no disponible', message: 'El rumbo se tomará del GPS cuando te muevas.', duration: 5000 });
    }
  }
  renderCompass();
}
function showFixedCompass() { syncFixedCompass(); }
function hideFixedCompass() { syncFixedCompass(); }

function refreshInspectOverlays() {
  clearInspectLayers();
  if (!inspectItem) return;
  const item = inspectItem;
  const stats = computeItemStats(item);
  const color = item.color || '#3ecf7e';
  document.documentElement.style.setProperty('--inspect-color', color);
  applyLabelTint(color, true);
  const latlngs = stats.latlngs;
  const n = latlngs.length;
  showFixedCompass();

  if (inspectShowSegs || inspectShowBearings) {
    const z = map.getZoom();
    const scale = Math.pow(1.18, z - 15);
    const fontPx = Math.max(8.5, Math.min(12, 8.5 * scale));   // mismo tamaño que puntos y altitud
    const segCount = stats.isPoly ? n : n - 1;
    for (let i = 0; i < segCount; i++) {
      const a = latlngs[i], b = latlngs[(i + 1) % n];
      const aPx = map.latLngToContainerPoint(a), bPx = map.latLngToContainerPoint(b);
      const midPx = L.point((aPx.x + bPx.x) / 2, (aPx.y + bPx.y) / 2);
      const dx = bPx.x - aPx.x, dy = bPx.y - aPx.y;
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      const labelPx = L.point(midPx.x + (-dy / len) * 10, midPx.y + (dx / len) * 10);
      const labelLL = map.containerPointToLatLng(labelPx);

      let html, iconW, iconH;
      if (inspectShowBearings) {
        const brg = trueBearing(a, b);
        const decl = magneticDeclination((a.lat + b.lat) / 2, (a.lng + b.lng) / 2);
        const mag = magneticBearing(brg, decl);
        const shown = compassNorth === 'M' ? mag : brg;    // el norte elegido en Ajustes
        const nl = compassNorth === 'M' ? 'M' : 'V';
        // v2-394: con bastante zoom se suma el recíproco (flecha abajo, texto más chico) sin saturar la vista de lejos
        const recip = z >= 17 ? `<span style="display:block;font-size:${(fontPx * 0.8).toFixed(1)}px;line-height:1.1;font-weight:700;opacity:.9">↓ ${brg0(wrap360(shown + 180))}° ${nl}</span>` : '';
        html = `<span style="display:block;text-align:center;font-size:${(fontPx * 1.1).toFixed(1)}px;line-height:1.2;color:#fbbf24;font-weight:800">${brg0(shown)}° ${nl}${recip}</span>`;
        iconW = Math.round(fontPx * 4.6);
        iconH = Math.round(fontPx * (recip ? 2.9 : 1.7));
      } else if (stats.isPoly) {
        // superficie: el lado indica entre qué puntos está (P1–P2)
        html = `<span style="font-size:${fontPx}px;line-height:1.15;display:block;text-align:center">${formatDist(stats.segs[i])}<br><span style="font-size:${Math.max(7, fontPx * 0.8)}px;opacity:.85">P${i + 1}–P${((i + 1) % n) + 1}</span></span>`;
        iconW = Math.round(fontPx * 4.6);
        iconH = Math.round(fontPx * 2.5);
      } else {
        html = `<span style="font-size:${fontPx}px">${formatDist(stats.segs[i])}</span>`;
        iconW = Math.round(fontPx * 4.2);
        iconH = Math.round(fontPx * 1.5);
      }

      const lab = L.marker(labelLL, {
        icon: L.divIcon({
          className: 'inspect-seg-label',
          html,
          iconSize: [iconW, iconH],
          iconAnchor: [Math.round(iconW / 2), Math.round(iconH / 2)]
        }),
        interactive: false, zIndexOffset: 2000
      }).addTo(map);
      inspectLayers.push(lab);
    }
  }

  if (inspectShowAngles) {
    const closed = stats.isPoly;
    const z = map.getZoom();
    const scale = Math.pow(1.18, z - 15);
    const ARC_R = Math.max(16, Math.min(56, 28 * scale));
    const fontPx = Math.max(8.5, Math.min(12, 8.5 * scale));   // mismo tamaño que puntos y altitud
    const ccw = closed ? polygonIsCCW(latlngs) : true;
    for (let i = 0; i < n; i++) {
      const info = vertexAngleInfo(latlngs, i, closed, ccw);
      if (!info) continue;
      const ang = info.deg;
      const prev = closed ? latlngs[(i - 1 + n) % n] : (i > 0 ? latlngs[i - 1] : null);
      const next = closed ? latlngs[(i + 1) % n] : (i < n - 1 ? latlngs[i + 1] : null);
      if (!prev || !next) continue;
      const vPx = map.latLngToContainerPoint(latlngs[i]);
      const pPx = map.latLngToContainerPoint(prev);
      const nPx = map.latLngToContainerPoint(next);
      const { a1, sweep } = angleArcGeometry(vPx, pPx, nPx, ang);
      const steps = Math.max(8, Math.ceil(Math.abs(sweep) * 12 / Math.PI));
      const arcLatLngs = [];
      for (let s = 0; s <= steps; s++) {
        const ang = a1 + sweep * (s / steps);
        const px = L.point(vPx.x + Math.cos(ang) * ARC_R, vPx.y + Math.sin(ang) * ARC_R);
        arcLatLngs.push(map.containerPointToLatLng(px));
      }
      // Arco: línea continua del color de la medición (oscurecido) y encima rayas blancas del mismo grosor; en los huecos se ve el color
      const aw = Math.max(1.5, Math.min(4, 2 * Math.pow(scale, 0.8) - 1));   // 1 px menos que antes
      const casing = L.polyline(arcLatLngs, { color: darkenColor(color, 0.5), weight: aw, opacity: 0.9, interactive: false, lineCap: 'butt' }).addTo(map);
      const arc = L.polyline(arcLatLngs, { color: '#fff', weight: aw, opacity: 0.95, dashArray: `${(aw * 2).toFixed(1)}, ${(aw * 1.8).toFixed(1)}`, interactive: false, lineCap: 'butt' }).addTo(map);
      inspectLayers.push(casing);
      inspectLayers.push(arc);
      const midAng = a1 + sweep / 2;
      const labelPx = L.point(vPx.x + Math.cos(midAng) * (ARC_R + fontPx), vPx.y + Math.sin(midAng) * (ARC_R + fontPx));
      const labelLL = map.containerPointToLatLng(labelPx);
      const lab = L.marker(labelLL, {
        icon: L.divIcon({
          className: 'inspect-angle-text',
          html: closed ? `<span style="font-size:${fontPx}px">P${i + 1} · ${ang.toFixed(1)}°</span>` : `<span style="font-size:${fontPx}px">${ang.toFixed(1)}°</span>`,
          iconSize: closed ? [Math.round(fontPx * 6), Math.round(fontPx * 1.5)] : [Math.round(fontPx * 3.6), Math.round(fontPx * 1.5)],
          iconAnchor: closed ? [Math.round(fontPx * 3), Math.round(fontPx * 0.75)] : [Math.round(fontPx * 1.8), Math.round(fontPx * 0.75)]
        }),
        interactive: false, zIndexOffset: 2000
      }).addTo(map);
      inspectLayers.push(lab);
    }
  }

  if (inspectShowPoints) {
    // Puntos numerados en el orden en que se crearon, hacia afuera de la superficie
    const z = map.getZoom();
    const scale = Math.pow(1.18, z - 15);
    const fontPx = Math.max(8.5, Math.min(12, 8.5 * scale));   // rótulos de punto: chicos; crecen al acercar, con tope
    let cPx = null;
    try {
      const coords = latlngs.map(p => [p.lng, p.lat]); coords.push(coords[0]);
      const c = turf.centroid(turf.polygon([coords]));
      cPx = map.latLngToContainerPoint(L.latLng(c.geometry.coordinates[1], c.geometry.coordinates[0]));
    } catch (e) {}
    latlngs.forEach((ll, vi) => {
      const vPx = map.latLngToContainerPoint(ll);
      let dx = 0, dy = -1;
      if (stats.isPoly && cPx) { dx = vPx.x - cPx.x; dy = vPx.y - cPx.y; const l = Math.sqrt(dx * dx + dy * dy) || 1; dx /= l; dy /= l; }
      else if (!stats.isPoly) {
        // línea: en los extremos, hacia afuera del trazado; en los intermedios, al costado
        const pv = vi > 0 ? map.latLngToContainerPoint(latlngs[vi - 1]) : null;
        const nx = vi < latlngs.length - 1 ? map.latLngToContainerPoint(latlngs[vi + 1]) : null;
        if (pv && nx) { dx = -(nx.y - pv.y); dy = nx.x - pv.x; }
        else if (nx) { dx = vPx.x - nx.x; dy = vPx.y - nx.y; }
        else if (pv) { dx = vPx.x - pv.x; dy = vPx.y - pv.y; }
        const l = Math.sqrt(dx * dx + dy * dy) || 1; dx /= l; dy /= l;
      }
      const off = 20 + fontPx * 0.4;
      const w = Math.round(fontPx * 2.6), hh = Math.round(fontPx * 1.7);
      inspectLayers.push(L.marker(map.containerPointToLatLng(L.point(vPx.x + dx * off, vPx.y + dy * off)), {
        icon: L.divIcon({ className: 'inspect-pt-label', html: `<span style="font-size:${fontPx}px">P${vi + 1}</span>`, iconSize: [w, hh], iconAnchor: [Math.round(w / 2), Math.round(hh / 2)] }),
        interactive: false, zIndexOffset: 2000
      }).addTo(map));
    });
  }

  const altTk = ++altTok;
  if (inspectShowAlts && stats.isPoly) {
    fetchElevations(latlngs.map(p => L.latLng(p.lat, p.lng))).then(vals => {
      if (altTk !== altTok || !inspectShowAlts || inspectItem !== item) return;   // llegó tarde: ya se cambió de vista
      const z = map.getZoom();
      const scale = Math.pow(1.18, z - 15);
      const fontPx = Math.max(8.5, Math.min(12, 8.5 * scale));   // altitud por punto: chica; crece al acercar, con tope
      let cPx = null;
      try { const co = latlngs.map(p => [p.lng, p.lat]); co.push(co[0]); const c = turf.centroid(turf.polygon([co])); cPx = map.latLngToContainerPoint(L.latLng(c.geometry.coordinates[1], c.geometry.coordinates[0])); } catch (e) {}
      latlngs.forEach((ll, vi) => {
        const v = vals[vi];
        const vPx = map.latLngToContainerPoint(ll);
        let dx = 0, dy = 1;
        if (cPx) { dx = cPx.x - vPx.x; dy = cPx.y - vPx.y; const l = Math.sqrt(dx * dx + dy * dy) || 1; dx /= l; dy /= l; }
        const inset = Math.min(26 * scale, (cPx ? Math.hypot(cPx.x - vPx.x, cPx.y - vPx.y) : 26) * 0.25);
        const hh = Math.round(fontPx * 1.6);
        const txt = typeof v === 'number' ? `${nf0.format(elevConv(v))}<small style="font-size:${(fontPx * 0.72).toFixed(1)}px;opacity:.9;font-weight:600;margin-left:3px">${isImp() ? 'ft s.n.m.' : 'msnm'}</small>` : '—';
        const altHtml = `<span style="font-size:${fontPx}px;line-height:1.2;white-space:nowrap"><b style="opacity:.85;margin-right:5px">P${vi + 1}</b>${txt}</span>`;
        const w = measureLabelPx(altHtml);   // ancho justo del texto (número + msnm): el fondo difuminado no sobra
        inspectLayers.push(L.marker(map.containerPointToLatLng(L.point(vPx.x + dx * inset, vPx.y + dy * inset)), {
          icon: L.divIcon({ className: 'inspect-angle-text', html: altHtml, iconSize: [w, hh], iconAnchor: [Math.round(w / 2), Math.round(hh / 2)] }),
          interactive: false, zIndexOffset: 2000
        }).addTo(map));
      });
      if (vals.some(x => typeof x !== 'number')) toast({ type: 'info', title: 'Faltan alturas', message: 'No se pudieron consultar algunas alturas (sin conexión).', duration: 3500 });
    });
  }

  if (inspectShowCoords) {
    const z = map.getZoom();
    const scale = Math.pow(1.18, z - 15);
    const fontPx = Math.max(8.5, Math.min(12, 8.5 * scale));   // mismo tamaño que puntos y altitud
    let centroidPx = null;
    if (stats.isPoly && n >= 3) {
      try {
        const coords = latlngs.map(p => [p.lng, p.lat]);
        coords.push(coords[0]);
        const c = turf.centroid(turf.polygon([coords]));
        centroidPx = map.latLngToContainerPoint(L.latLng(c.geometry.coordinates[1], c.geometry.coordinates[0]));
      } catch (e) {}
    }
    latlngs.forEach((ll, vi) => {
      const vPx = map.latLngToContainerPoint(ll);
      let labelPx = L.point(vPx.x, vPx.y - 14 * scale);
      if (centroidPx) {
        const vx = centroidPx.x - vPx.x, vy = centroidPx.y - vPx.y;
        const vlen = Math.sqrt(vx * vx + vy * vy) || 1;
        const inset = Math.min(22 * scale, vlen * 0.2);
        labelPx = L.point(vPx.x + (vx / vlen) * inset, vPx.y + (vy / vlen) * inset);
      }
      const ptTag = stats.isPoly ? `<b style="opacity:.9">P${vi + 1}</b><br>` : '';
      const html = `<span style="font-size:${fontPx}px;line-height:1.25;display:block;text-align:center">${ptTag}${fmtCoordLines(ll.lat, ll.lng).join('<br>')}</span>`;
      const lab = L.marker(map.containerPointToLatLng(labelPx), {
        icon: L.divIcon({
          className: 'inspect-angle-text',
          html,
          iconSize: [Math.round(fontPx * 8), Math.round(fontPx * (stats.isPoly ? 3.8 : 2.6))],
          iconAnchor: [Math.round(fontPx * 4), Math.round(fontPx * (stats.isPoly ? 1.9 : 1.3))]
        }),
        interactive: false, zIndexOffset: 2000
      }).addTo(map);
      inspectLayers.push(lab);
    });
  }
}

function updateInfoToggleUI() {
  const segBtn = document.getElementById('infoToggleSegs');
  const brgBtn = document.getElementById('infoToggleBearings');
  const angBtn = document.getElementById('infoToggleAngles');
  const coordBtn = document.getElementById('infoToggleCoords');
  const ptsBtn = document.getElementById('infoTogglePoints');
  const isPolyItem = !!(inspectItem && inspectItem.mode === 'polygon');
  const isLineItem = !!(inspectItem && inspectItem.mode === 'line');
  if (isPolyItem && inspectShowBearings) { inspectShowBearings = false; inspectShowPoints = true; }   // las superficies ya no muestran rumbos
  if (ptsBtn) { ptsBtn.style.display = (isPolyItem || isLineItem) ? '' : 'none'; ptsBtn.className = 'info-tg' + (inspectShowPoints ? ' on tg-pts' : ''); }
  if (brgBtn) brgBtn.style.display = isPolyItem ? 'none' : '';
  const segLbl = document.getElementById('infoSegsLabel'); if (segLbl) segLbl.textContent = 'Lados';
  const copyBtn = document.getElementById('infoCopyCoordsBtn');
  if (copyBtn) copyBtn.classList.add('hidden');   // copiar todas las coordenadas solo tiene sentido en POI (su propio panel)
  if (inspectStraight && inspectShowAngles) { inspectShowAngles = false; inspectShowSegs = true; }   // sin ángulos en una recta
  if (angBtn) { angBtn.disabled = inspectStraight; angBtn.title = inspectStraight ? 'Una distancia recta no tiene ángulos' : ''; }
  if (segBtn) segBtn.className = 'info-tg' + (inspectShowSegs ? ' on tg-segs' : '');
  if (brgBtn) brgBtn.className = 'info-tg' + (inspectShowBearings ? ' on tg-brg' : '');
  if (angBtn) angBtn.className = 'info-tg' + (inspectShowAngles ? ' on tg-ang' : '');
  if (coordBtn) coordBtn.className = 'info-tg' + (inspectShowCoords ? ' on tg-crd' : '');
  const cntBtn = document.getElementById('infoToggleContours'), cntRow = document.getElementById('infoContourRow'), altBtn = document.getElementById('infoToggleAlts');
  const elig = contourEligible(inspectItem);
  if (cntRow) cntRow.style.display = elig ? 'flex' : 'none';
  if (altBtn) { altBtn.style.display = isPolyItem ? '' : 'none'; altBtn.className = 'info-tg' + (inspectShowAlts ? ' on tg-alt' : ''); }
  if (cntBtn) { cntBtn.style.display = elig ? '' : 'none'; cntBtn.className = 'info-cnt-btn' + (inspectShowContours ? ' on' : ''); }

}

/** Fecha y hora de creación para las tarjetas de consulta (mediciones, POI, anillos, rutas): «Creado 9/12/2026 04:16» */
function createdTs(t) {
  if (!(+t > 0)) return '';
  const d = new Date(+t);
  return 'Creado ' + d.toLocaleDateString('es-AR') + ' ' + d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
}
/** Mediciones y POI nuevos usan la hora de creación como id (13 dígitos); los importados no: ahí solo se muestra la fecha guardada */
function createdOf(o, fallbackDate) {
  const m = /^(\d{13})$/.exec(String((o && o.id) || ''));
  if (m) return createdTs(+m[1]);
  return fallbackDate ? 'Fecha ' + fallbackDate : '';
}
function showMeasurementInfo(item) {
  if (navPoi) return;   // navegando a un POI: no se abren Consultas de mediciones (solo la del POI de destino)
  if (inspectItem !== item) flashShape(item);   // solo al seleccionar, no al refrescar la tarjeta
  if (inspectItem && inspectItem !== item) setLockedDots(inspectItem.id, false);
  inspectItem = item;
  setLockedDots(item.id, true);
  inspectStraight = false;
  inspectShowContours = false; clearContours();
  inspectShowAlts = false; altTok++;
  const polyItem = item.mode === 'polygon' || item.mode === 'line';
  inspectShowSegs = !polyItem;           // superficie y distancia abren mostrando los puntos numerados
  inspectShowPoints = polyItem;
  inspectShowBearings = false;
  inspectShowAngles = false;
  inspectShowCoords = false;
  const stats = computeItemStats(item);
  const fmt = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });
  const color = item.color || '#3ecf7e';
  setInfoActions(null, item);
  document.getElementById('infoColorDot').style.background = color;
  document.getElementById('infoName').textContent = item.name || 'Medición';
  document.getElementById('infoMeta').textContent = [`${stats.latlngs.length} puntos`, createdOf(item, item.date)].filter(Boolean).join(' · ');
  const noteBox = document.getElementById('infoNote');
  if (noteBox) { noteBox.textContent = item.note || ''; noteBox.classList.toggle('hidden', !item.note); }
  const metrics = document.getElementById('infoMetrics');
  let topHtml = '', bottomHtml = '';
  if (stats.isPoly) {
    topHtml = `
      <div class="flex-1 min-w-0">
        <div class="text-[10px] text-slate-400 uppercase">Superficie</div>
        <div class="text-base font-bold text-emerald-400">${fmt.format(areaMain(stats.area).v)} <span class="text-xs font-normal">${areaMain(stats.area).u}</span></div>
        <div class="text-[11px] text-slate-500">${areaSub(stats.area)}</div>
      </div>
      <div class="flex-1 min-w-0 pl-3 border-l-2 border-slate-700">
        <div class="text-[10px] text-slate-400 uppercase">Perímetro</div>
        <div class="text-base font-bold text-sky-400">${fmt.format(lenMain(stats.total).v)} <span class="text-xs font-normal">${lenMain(stats.total).u}</span></div>
        <div class="text-[11px] text-slate-500">${lenSub(stats.total)}</div>
      </div>
      <div id="infoElev" class="flex-1 min-w-0 pl-3 border-l-2 border-slate-700 text-[11px] text-slate-300"></div>`;
  } else {
    const pts = stats.latlngs;
    let straight = pts.length === 2;
    if (pts.length > 2) {
      straight = true;
      for (let i = 1; i < pts.length - 1; i++) {
        const a = trueBearing(pts[i], pts[i - 1]);
        const b = trueBearing(pts[i], pts[i + 1]);
        let diff = Math.abs(a - b);
        if (diff > 180) diff = 360 - diff;
        if (Math.abs(diff - 180) > 1.5) { straight = false; break; }
      }
    }
    inspectStraight = straight && pts.length >= 2;
    let bearingHtml = '';
    if (straight && pts.length >= 2) {
      const brg = trueBearing(pts[0], pts[pts.length - 1]);
      const decl = magneticDeclination((pts[0].lat + pts[pts.length - 1].lat) / 2, (pts[0].lng + pts[pts.length - 1].lng) / 2);
      const mag = magneticBearing(brg, decl);
      bearingHtml = `
        <div class="w-full mt-1.5 pt-1.5 border-t border-slate-800 flex items-center gap-3">
          <div class="text-[10px] text-slate-400 uppercase">Rumbo</div>
          ${capGrid(`${brg0(brg)}° V`, `${brg0(mag)}° M`, bearingCardinal(brg), `${brg0(wrap360(brg + 180))}° V`, `${brg0(wrap360(mag + 180))}° M`)}
        </div>`;
    }
    topHtml = `
      <div class="flex-1 min-w-0">
        <div class="text-[10px] text-slate-400 uppercase">Distancia</div>
        <div class="text-base font-bold text-sky-400">${fmt.format(lenMain(stats.total).v)} <span class="text-xs font-normal">${lenMain(stats.total).u}</span></div>
        <div class="text-[11px] text-slate-500">${lenSub(stats.total)}</div>
      </div>
      <div id="infoElev" class="flex-1 min-w-0 pl-3 border-l-2 border-slate-700 text-[11px] text-slate-300"></div>`;
    bottomHtml = bearingHtml;
    if (item.track && item.spd) {   // velocidades del recorrido grabado
      const sc = (lab, v) => `<div class="flex-1 min-w-0"><div class="text-[10px] text-slate-400 uppercase">${lab}</div><div class="text-sm font-bold text-sky-400">${v == null ? '—' : fmtSpeed(v)}</div></div>`;
      const sd = item.spd, d0 = sd.t0 ? new Date(sd.t0) : null;
      const tx = (lab, v) => `<div class="flex-1 min-w-0"><div class="text-[10px] text-slate-400 uppercase">${lab}</div><div class="text-sm font-bold text-sky-400">${v}</div></div>`;
      if (sd.secs || d0) bottomHtml += `<div class="w-full mt-1.5 pt-1.5 border-t border-slate-800 flex items-start gap-3">${tx('Tiempo grabado', sd.secs ? dimClock(sd.secs) : '—')}${tx('Inicio', d0 ? d0.toLocaleDateString('es-AR') + ' ' + d0.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false }) : '—')}</div>`;
      bottomHtml += `<div class="w-full mt-1.5 pt-1.5 border-t border-slate-800 flex items-start gap-3">${sc('Vel. máx.', item.spd.max)}${sc('Vel. mín.', item.spd.min)}${sc('Vel. prom.', item.spd.avg)}</div>`;
    }
  }
  // Una sola tarjeta: datos arriba y altitud abajo
  metrics.innerHTML = `<div class="col-span-2 bg-slate-950/80 rounded-xl px-2.5 py-2 border border-slate-800">
    <div class="flex items-start gap-3">${topHtml}</div>${bottomHtml}
  </div>`;
  inspectPoi = null;
  document.getElementById('infoToggles')?.classList.remove('hidden');
  loadInfoElevForItem(item);
  updateInfoToggleUI();
  refreshInspectOverlays();
  const main = document.getElementById('mainControls');
  if (main) main.classList.remove('hidden');
  updateModeTheme();
  document.getElementById('infoPanel').classList.remove('hidden');
  try { updateLiveBadge(); } catch (e) {}
  if (window.applyInfoMin) window.applyInfoMin();
  lucide.createIcons();
}

/** Copia texto al portapapeles y avisa con un cartelito junto al botón (con respaldo si el navegador no permite la API) */
async function copyToClipboard(text, anchor) {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; }
  catch (e) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
      document.body.appendChild(ta); ta.select();
      ok = document.execCommand('copy'); ta.remove();
    } catch (e2) {}
  }
  const r = anchor ? anchor.getBoundingClientRect() : { left: window.innerWidth / 2 - 40, top: window.innerHeight / 2 };
  const tip = document.createElement('div');
  tip.textContent = ok ? 'Copiado' : 'No se pudo copiar';
  tip.style.cssText = `position:fixed;left:${Math.max(8, Math.min(r.left, window.innerWidth - 130))}px;top:${Math.max(8, r.top - 32)}px;z-index:60;background:rgba(15,23,42,0.95);color:${ok ? '#fff' : '#fca5a5'};font-size:11px;font-weight:700;padding:4px 8px;border-radius:8px;border:1px solid rgba(255,255,255,0.25);pointer-events:none;`;
  document.body.appendChild(tip);
  setTimeout(() => tip.remove(), 1400);
  return ok;
}

/** Destello al seleccionar cualquier elemento (POI, superficie, distancia, recorrido, ruta, anillo): UN solo destello que se retira solo.
 *  flashGeo(capa) recibe una capa Leaflet vectorial ya creada (blanca, sin interacción) y la anima una vez. */
let selFlashLayer = null, selFlashT = 0;
function clearSelFlash() { clearTimeout(selFlashT); if (selFlashLayer && map) map.removeLayer(selFlashLayer); selFlashLayer = null; }
function flashGeo(layer) {
  clearSelFlash();
  if (!layer || !map) return;
  selFlashLayer = layer.addTo(map);
  selFlashT = setTimeout(clearSelFlash, 1100);
}
window.flashGeo = flashGeo;
function flashShape(item) {
  const ll = (item.points || []).map(q => [q.lat, q.lng]);
  if (ll.length < 2) return;
  const o = { color: '#fff', weight: 10, opacity: 1, fill: false, interactive: false, className: 'sel-flash', lineJoin: 'round', lineCap: 'round' };
  flashGeo(item.mode === 'polygon' && ll.length >= 3 ? L.polygon(ll, o) : L.polyline(ll, o));
}
function flashPoi(p) {
  clearSelFlash();
  if (!map) return;
  // v2-453: el anillo se centra en el dibujo. El pin tiene su cuerpo por encima del punto; la señal «E» y el triángulo del hito están centrados en él
  const flat = !!p.park || typeof p.ref === 'number', k = poiK(poiEffSize(p)), D = flat ? Math.round((p.park ? parkR(p) * 2 : 28 * k) + 34) : Math.round(44 * k + 26);
  const up = p.park ? 0 : typeof p.ref === 'number' ? 3 * k : 21.8 * k, top = -Math.round(up + D / 2);
  const c = p.park ? '#d33a32' : safeColor(p.color, '#f59e0b');   // el estacionamiento no usa el color del POI: el anillo va en el rojo de la señal
  selFlashLayer = L.marker([p.lat, p.lng], {
    icon: L.divIcon({
      className: 'poi-flash',
      html: `<span class="ring" style="--pc:${c};width:${D}px;height:${D}px;left:${-D / 2}px;top:${top}px"></span>`,
      iconSize: [0, 0], iconAnchor: [0, 0]
    }),
    interactive: false, keyboard: false, zIndexOffset: 1100
  }).addTo(map);
  selFlashT = setTimeout(clearSelFlash, 1100);
}
function showPoiInfo(p) {
  flashPoi(p);
  clearInspectLayers();   // quita etiquetas y arcos de una medición consultada antes
  inspectItem = null;
  inspectPoi = p;
  syncFixedCompass();
  const color = safeColor(p.color, '#f59e0b');
  document.getElementById('infoColorDot').style.background = color;
  document.getElementById('infoName').textContent = p.name || 'POI';
  document.getElementById('infoMeta').textContent = [typeof p.ref === 'number' ? 'Hito de altitud · ' + fmtElev(p.ref) + ' (referencia)' : (p.park ? (isMyCar(p) ? 'Vehículo estacionado' : 'Estacionamiento') : 'Punto de interés'), createdOf(p, '')].filter(Boolean).join(' · ');
  { const nb = document.getElementById('infoNote'); if (nb) { nb.textContent = p.note || ''; nb.classList.toggle('hidden', !p.note); } }   // v2-337: la nota del POI se ve en la consulta
  setInfoActions(p, null);
  let distHtml = '<div class="text-[11px] text-slate-500">Sin ubicación</div>';
  let brgHtml = '';
  if (userLocMarker) {
    const from = userLocMarker.getLatLng();
    const dist = from.distanceTo(L.latLng(p.lat, p.lng));
    const txt = fmtLenShort(dist);
    distHtml = `<div class="text-lg font-bold text-sky-400">${txt}</div>`;
    // rumbo desde tu ubicación hasta el POI (V = verdadero, M = magnético) y su recíproco (del POI hacia vos)
    if (dist > 1) {
      const brg = trueBearing(from, L.latLng(p.lat, p.lng));
      const mag = magneticBearing(brg, magneticDeclination(from.lat, from.lng));
      brgHtml = `<div class="mt-1.5 pt-1.5 border-t border-slate-800 flex items-center gap-3">
        <div class="text-[10px] text-slate-400 uppercase">Rumbo</div>
        ${capGrid(`${brg0(brg)}° V`, `${brg0(mag)}° M`, bearingCardinal(brg), `${brg0(wrap360(brg + 180))}° V`, `${brg0(wrap360(mag + 180))}° M`)}
      </div>`;
    }
  }
  distHtml = distHtml.replace('text-lg', 'text-base');
  // Una sola tarjeta compacta: distancia | altitud | coordenadas
  document.getElementById('infoMetrics').innerHTML = `
    <div class="col-span-2 bg-slate-950/80 rounded-xl px-2.5 py-2 border border-slate-800">
     <div class="flex items-start gap-3">
      <div class="flex-none">
        <div class="text-[10px] text-slate-400 uppercase">Distancia</div>
        ${distHtml}
      </div>
      <div id="infoElev" class="flex-none min-w-0 pl-3 border-l-2 border-slate-700"></div>
     </div>${brgHtml}
     <div class="mt-1.5 pt-1.5 border-t border-slate-800 flex items-center justify-between gap-2">
        <div class="min-w-0">
          <div class="text-[10px] text-slate-400 uppercase">Coordenadas</div>
          <div class="flex flex-wrap" style="column-gap:1rem">${fmtCoordLines(p.lat, p.lng).map(t => `<div class="text-[11px] leading-snug font-mono text-slate-200">${escapeHtml(t)}</div>`).join('')}</div>
        </div>
        <div class="flex items-center gap-1.5 flex-none">
            <button id="infoCopyPoiCoords" type="button" class="flex items-center justify-center w-7 h-6 rounded-md border border-slate-600 bg-slate-800 text-sky-300 active:bg-slate-700" aria-label="Copiar coordenadas" title="Copiar coordenadas"><i data-lucide="copy" class="w-3.5 h-3.5"></i></button>
            <button id="infoSharePoiCoords" type="button" class="flex items-center justify-center w-7 h-6 rounded-md border border-slate-600 bg-slate-800 text-sky-300 active:bg-slate-700" aria-label="Compartir ubicación" title="Compartir ubicación"><i data-lucide="share-2" class="w-3.5 h-3.5"></i></button>
        </div>
     </div>
    </div>`;
  document.getElementById('infoCopyPoiCoords').onclick = (e) => copyToClipboard(`${(+p.lat).toFixed(6)}, ${(+p.lng).toFixed(6)}`, e.currentTarget);   // decimal: lo entiende cualquier mapa
  document.getElementById('infoSharePoiCoords').onclick = (e) => shareLatLng(p.lat, p.lng, e.currentTarget);
  loadInfoElevForPoi(p);
  document.getElementById('infoToggles')?.classList.add('hidden');
  const main = document.getElementById('mainControls');
  if (main) main.classList.add('hidden');
  document.getElementById('infoPanel').classList.remove('hidden');
  try { updateLiveBadge(); } catch (e) {}
  lucide.createIcons();
}

function hideMeasurementInfo() {
  clearSelFlash();
  closeInfoMenu();
  document.getElementById('infoPanel').classList.add('hidden');
  inspectPoi = null;
  try { updateLiveBadge(); } catch (e) {}
  document.getElementById('infoToggles')?.classList.remove('hidden');
  const main = document.getElementById('mainControls');
  if (main) main.classList.remove('hidden');
  updateModeTheme();
  clearInspectLayers();
  inspectShowContours = false; clearContours();
  if (inspectItem) setLockedDots(inspectItem.id, false);
  inspectItem = null;
  syncFixedCompass();
}

/** Selección por cercanía: si se tocan líneas/anillos superpuestos, se abre el que está más cerca del dedo (no el que está encima) */
window.MedidorPick = (function () {
  const entries = new Set();
  const segDist = (p, a, b) => {
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    let t = l2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2 : 0; t = Math.max(0, Math.min(1, t));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  };
  return {
    lineDist: (lls) => (map, pt) => {
      let best = Infinity, prev = null;
      for (const ll of lls) { const c = map.latLngToContainerPoint(ll); if (prev) best = Math.min(best, segDist(pt, prev, c)); prev = c; }
      return best;
    },
    ringDist: (lat, lng, r) => (map, pt) => {
      const c = map.latLngToContainerPoint([lat, lng]);
      const e = map.latLngToContainerPoint([lat, lng + r / (111320 * Math.max(0.05, Math.cos(lat * Math.PI / 180)))]);
      return Math.abs(Math.hypot(pt.x - c.x, pt.y - c.y) - Math.hypot(e.x - c.x, e.y - c.y));
    },
    add: (e) => { entries.add(e); return e; },
    pick: (ev, self) => {
      try {
        const map = self.map; if (!map || !ev || !ev.originalEvent) return self;
        const pt = map.mouseEventToContainerPoint(ev.originalEvent);
        let best = self, bd = self.d(map, pt);
        entries.forEach(e => {
          if (e === self) return;
          if (!e.map || !e.map.hasLayer(e.hit)) { entries.delete(e); return; }
          const d = e.d(e.map, pt);
          if (d < bd - 2 && d <= 18) { best = e; bd = d; }
        });
        return best;
      } catch (x) { return self; }
    }
  };
})();

function addLockedLayer(item) {
  removeLockedLayer(item.id);
  if (hiddenKinds.has(item.mode === 'polygon' ? 'polygon' : (item.track ? 'track' : 'line'))) { scheduleSharedEdges(); return; }   // tipo oculto con el ojo del menú de listas
  const latlngs = item.points.map(p => L.latLng(p.lat, p.lng));
  if (latlngs.length < 2) return;
  const color = item.color || '#3ecf7e';
  const layers = [];
  let polyForSort = null;
  const onShapeClick = (e) => {
    // La Consulta es solo de Modo vista. En Modo medición (o ubicando POI) las mediciones guardadas no interceptan el toque: pasa al mapa
    if (appView !== 'ver' || (drawingActive && !isLocked) || poiMode) {
      if (e.target instanceof L.Marker && e.originalEvent) {
        // los marcadores no propagan el clic al mapa: se reenvía
        map.fire('click', { latlng: map.mouseEventToLatLng(e.originalEvent), originalEvent: e.originalEvent });
      }
      return;
    }
    if (lineEntry) { const t = window.MedidorPick.pick(e, lineEntry); if (t !== lineEntry) { t.open(e); return; } }
    L.DomEvent.stopPropagation(e);
    if (e.originalEvent) e.originalEvent.stopPropagation();
    showMeasurementInfo(item);
  };
  let lineEntry = null;
  if (item.mode === 'polygon' && latlngs.length >= 3) {
    const poly = L.polygon(latlngs, { color, fillColor: color, fillOpacity: 0.18, weight: 2.5, interactive: true, pane: 'areaPane' }).addTo(map);
    poly.on('click', onShapeClick);
    layers.push(poly);
    polyForSort = poly;
  } else {
    const line = L.polyline(latlngs, { color, weight: 2.5, interactive: true }).addTo(map);
    line.on('click', onShapeClick);
    layers.push(line);
    // zona de toque ancha e invisible (como en rutas y anillos): se acierta sin apuntar justo sobre la línea
    const hit = L.polyline(latlngs, { color: '#000', weight: 26, opacity: 0.01, interactive: true, lineCap: 'round' }).addTo(map);
    hit.on('click', onShapeClick);
    layers.push(hit);
    lineEntry = window.MedidorPick.add({ map, hit, d: window.MedidorPick.lineDist(latlngs), open: (e) => { L.DomEvent.stopPropagation(e); if (e.originalEvent) e.originalEvent.stopPropagation(); showMeasurementInfo(item); } });
  }
  if (item.mode === 'line' && latlngs.length >= 2) {   // «A» y «B» en los extremos de una distancia o recorrido guardado
    const ab = (ll, t, f) => L.marker(ll, { icon: L.divIcon({ className: 'free-arrow', html: '<div class="free-ab" style="background:' + f + '">' + t + '</div>', iconSize: [21, 21], iconAnchor: [10.5, 10.5] }), interactive: false, keyboard: false, zIndexOffset: 400 }).addTo(map);
    layers.push(ab(latlngs[0], 'A', '#800020'), ab(latlngs[latlngs.length - 1], 'B', '#1e40af'));
  }
  // Puntos de los vértices: en reposo las superficies y distancias se ven limpias; los puntos aparecen al abrir su Consulta
  const dots = [];
  const dotsOn = !!item.track || (inspectItem && inspectItem.id === item.id);
  latlngs.forEach(ll => {
    const d = L.circleMarker(ll, { radius: 5, color: '#fff', weight: 2, fillColor: color, fillOpacity: dotsOn ? 1 : 0, opacity: dotsOn ? 1 : 0, interactive: false }).addTo(map);
    dots.push(d); layers.push(d);
  });
  try {
    const labelLL = nameAnchor(latlngs, item.mode === 'polygon' && latlngs.length >= 3);   // v2-431: centro real
    const nameText = item.name || 'Medición';
    // Medir ancho real del texto para ajustar el tag
    let textW = Math.max(40, nameText.length * 6.2);
    try {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.font = '700 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
        textW = Math.ceil(ctx.measureText(nameText).width);
      }
    } catch (e) {}
    const padX = 14; // padding horizontal + borde
    const tagW = Math.min(220, Math.max(36, textW + padX));
    const tagH = 20;
    const nameIcon = L.divIcon({
      className: 'item-name-tag',
      html: `<div style="background:rgba(15,23,42,0.9);border:1px solid ${color === '#111827' ? '#94a3b8' : color};color:${labelTextColor(color)};font-size:10px;font-weight:700;padding:2px 6px;border-radius:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:${tagW}px;box-shadow:0 2px 8px rgba(0,0,0,0.5);pointer-events:auto;cursor:pointer;line-height:14px;">${escapeHtml(nameText)}</div>`,
      iconSize: [tagW, tagH],
      iconAnchor: [Math.round(tagW / 2), Math.round(tagH / 2)]
    });
    const nameMarker = L.marker(labelLL, { icon: nameIcon, interactive: true }).addTo(map);
    nameMarker.on('click', onShapeClick);
    layers.push(nameMarker);
  } catch (e) {}
  let areaM2 = 0;
  if (polyForSort) { try { areaM2 = computeItemStats(item).area || 0; } catch (e) {} }
  lockedLayers.push({ id: item.id, layers, poly: polyForSort, area: areaM2, dots: item.track ? null : dots });
  if (polyForSort) { reorderAreas(); scheduleSharedEdges(); }
}

/** Lados linderos: donde dos superficies visibles de distinto color comparten un lado (pegado con el imán), se dibuja una línea bicolor */
let sharedEdgeLayers = [], sharedEdgeT = null, sharedZoomHooked = false;
function pointInPts(ll, pts) {
  let ins = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.lat > ll.lat) !== (b.lat > ll.lat) && ll.lng < (b.lng - a.lng) * (ll.lat - a.lat) / (b.lat - a.lat) + a.lng) ins = !ins;
  }
  return ins;
}
function scheduleSharedEdges() { clearTimeout(sharedEdgeT); sharedEdgeT = setTimeout(rebuildSharedEdges, 60); }
function rebuildSharedEdges() {
  sharedEdgeLayers.forEach(l => { try { map.removeLayer(l); } catch (e) {} });
  sharedEdgeLayers = [];
  if (!map || settings.sharedEdges !== true) return;   // desactivado (v2-303): los linderos se dibujan como al principio, cada superficie con su color
  if (!sharedZoomHooked) { sharedZoomHooked = true; map.on('zoomend', scheduleSharedEdges); }
  const polys = lockedLayers.filter(e => e.poly && map.hasLayer(e.poly)).map(e => saved.find(it => it.id === e.id)).filter(it => it && it.mode === 'polygon' && it.visible !== false && !hiddenKinds.has('polygon') && it.points && it.points.length >= 3);
  if (polys.length < 2) return;
  const lat0 = polys[0].points[0].lat, kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540, TOL = 0.35;
  const xy = p => ({ x: p.lng * kx, y: p.lat * ky });
  const back = (x, y) => L.latLng(y / ky, x / kx);
  const edges = it => it.points.map((p, i) => [xy(p), xy(it.points[(i + 1) % it.points.length])]);
  for (let i = 0; i < polys.length; i++) for (let j = i + 1; j < polys.length; j++) {
    const A = polys[i], B = polys[j];
    const ca = safeColor(A.color), cb = safeColor(B.color);
    if (ca === cb) continue;
    const eb = edges(B);
    edges(A).forEach(([p, q]) => {
      const dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy);
      if (len < 0.3) return;
      const ux = dx / len, uy = dy / len;
      eb.forEach(([r, t]) => {
        const dr = Math.abs((r.x - p.x) * uy - (r.y - p.y) * ux), dt = Math.abs((t.x - p.x) * uy - (t.y - p.y) * ux);
        if (dr > TOL || dt > TOL) return;   // no colineal
        let a = (r.x - p.x) * ux + (r.y - p.y) * uy, b = (t.x - p.x) * ux + (t.y - p.y) * uy;
        if (a > b) { const w = a; a = b; b = w; }
        a = Math.max(a, 0); b = Math.min(b, len);
        if (b - a < 0.3) return;
        const ll = [back(p.x + ux * a, p.y + uy * a), back(p.x + ux * b, p.y + uy * b)];
        // Bicolor a lo largo del lado, 50/50: cada color corre en paralelo del lado de SU superficie
        const p1 = map.latLngToContainerPoint(ll[0]), p2 = map.latLngToContainerPoint(ll[1]);
        const dxp = p2.x - p1.x, dyp = p2.y - p1.y, lp = Math.hypot(dxp, dyp);
        if (lp < 1) return;
        const nx = -dyp / lp, ny = dxp / lp, OFF = 1.6;
        const mid = L.point((p1.x + p2.x) / 2, (p1.y + p2.y) / 2);
        const probe = map.containerPointToLatLng(L.point(mid.x + nx * 5, mid.y + ny * 5));
        const sgn = pointInPts(probe, A.points) ? 1 : -1;   // hacia dónde queda la superficie A
        const line = (col, sg) => L.polyline([
          map.containerPointToLatLng(L.point(p1.x + nx * OFF * sg, p1.y + ny * OFF * sg)),
          map.containerPointToLatLng(L.point(p2.x + nx * OFF * sg, p2.y + ny * OFF * sg))
        ], { color: col, weight: 3.2, opacity: 1, interactive: false, lineCap: 'butt' }).addTo(map);
        sharedEdgeLayers.push(line(ca, sgn), line(cb, -sgn));
      });
    });
  }
}

/** Superficies superpuestas: las más chicas quedan arriba, así una superficie pequeña dentro de otra grande se puede tocar */
function reorderAreas() {
  lockedLayers.filter(e => e.poly).sort((a, b) => b.area - a.area).forEach(e => { try { e.poly.bringToFront(); } catch (x) {} });
}

function setLockedDots(id, on) {
  const e = lockedLayers.find(l => l.id === id);
  if (!e || !e.dots) return;
  e.dots.forEach(d => d.setStyle({ opacity: on ? 1 : 0, fillOpacity: on ? 1 : 0 }));
}
function removeLockedLayer(id) {
  const entry = lockedLayers.find(l => l.id === id);
  if (entry) {
    entry.layers.forEach(l => map.removeLayer(l));
    lockedLayers = lockedLayers.filter(l => l.id !== id);
    scheduleSharedEdges();
  }
}

// --- Ver / ocultar por tipo (el ojo del menú de listas): no toca el "ojo" de cada medición, solo el filtro general ---
const HIDE_KEY = 'medidor_hidden_kinds';
let poiListKind = 'poi';   // la lista de POI y la de hitos de altitud comparten el panel
let hiddenKinds = new Set((() => { try { const a = JSON.parse(localStorage.getItem(HIDE_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } })());
/* v2-511: el ojo de cada tipo dice lo que se ve en el mapa, no solo cómo quedó su propio interruptor:
   abierto = se ve todo; abierto con punto ámbar = hay algunos ocultos; cerrado = no se ve ninguno (por el ojo del tipo o porque están todos ocultos uno por uno). */
function syncKindEyes() { syncHiddenWarnings(); }
function itemsByKind() {
  const n = { poi: 0, hito: 0, polygon: 0, line: 0, track: 0, free: 0, ring: 0, plano: 0 };
  pois.forEach(p => { n[typeof p.ref === 'number' ? 'hito' : 'poi']++; }); saved.forEach(s => { n[savedKindOf(s)]++; });
  [['free', window.MedidorRutas], ['ring', window.MedidorAnillos], ['plano', window.MedidorPlanos]].forEach(([k, M]) => { if (M && M.totalN) n[k] = M.totalN(); });
  return n;
}
function allHiddenOneByOne(k) { const t = itemsByKind()[k]; return t > 0 && itemsHiddenByKind()[k] === t; }
/** Toque en el ojo de un tipo. Abrirlo siempre muestra algo: si estaban todos ocultos uno por uno, los muestra a todos; si había algunos, respeta cuáles */
function toggleKindEye(k) {
  const all = allHiddenOneByOne(k);
  if (!hiddenKinds.has(k) && !all) { setKindHidden(k, true); return; }
  if (all) {
    if (k === 'poi' || k === 'hito') { pois.forEach(p => { if ((typeof p.ref === 'number' ? 'hito' : 'poi') === k) p.visible = true; }); persistPois(); }
    else if (k === 'free') MedidorRutas.setHidden(null, false);
    else if (k === 'ring') MedidorAnillos.setHidden(null, false);
    else if (k === 'plano') MedidorPlanos.setHidden(null, false);
    else { saved.forEach(s => { if (savedKindOf(s) === k) s.visible = true; }); persist(); }
  }
  setKindHidden(k, false);
  if (all && (k === 'poi' || k === 'hito' || k === 'polygon' || k === 'line' || k === 'track')) { try { if (k === 'poi' || k === 'hito') renderPoiList(); else renderSaved(); } catch (e) {} }
}
// Avisos de "hay algo oculto": punto ámbar en la carpeta (tipo oculto con el ojo general, o mediciones ocultas una por una),
// punto junto al nombre del tipo en el menú, y un aviso dentro de cada lista cuando su tipo está oculto en el mapa
const KIND_LABEL = { poi: 'Los POI', polygon: 'Las superficies', line: 'Las distancias', track: 'Los recorridos', free: 'Las rutas', ring: 'Los anillos', plano: 'Los planos', hito: 'Los hitos de altitud' };
function itemsHiddenByKind() {
  const n = { poi: pois.filter(p => p.visible === false && typeof p.ref !== 'number').length, hito: pois.filter(p => p.visible === false && typeof p.ref === 'number').length, polygon: 0, line: 0, track: 0, free: 0, ring: 0, plano: 0 };
  saved.forEach(s => { if (s.visible === false) n[savedKindOf(s)]++; });
  try { n.free = window.MedidorRutas && MedidorRutas.hiddenN ? MedidorRutas.hiddenN() : 0; } catch (e) {}
  try { n.ring = window.MedidorAnillos && MedidorAnillos.hiddenN ? MedidorAnillos.hiddenN() : 0; } catch (e) {}
  try { n.plano = window.MedidorPlanos && MedidorPlanos.hiddenN ? MedidorPlanos.hiddenN() : 0; } catch (e) {}
  return n;
}
function syncHiddenWarnings() {
  if (document.hidden) return;
  const n = itemsHiddenByKind(), tot = itemsByKind();
  let any = hiddenKinds.size > 0;
  const rows = { hito: 'fmHito', poi: 'fmPoi', polygon: 'fmPolygon', line: 'fmLine', track: 'fmTrack', free: 'fmFree', ring: 'fmRing', plano: 'fmPlano' };
  Object.keys(rows).forEach(k => {
    const b = document.getElementById(rows[k]); if (!b) return;
    const all = tot[k] > 0 && n[k] === tot[k], off = hiddenKinds.has(k) || all, e = b.querySelector('.fm-eye');
    b.classList.toggle('has-item-hidden', n[k] > 0 && !off); b.classList.toggle('kind-off', off);
    if (e) { e.classList.toggle('off', off); e.setAttribute('aria-pressed', off ? 'false' : 'true'); }
    b.title = off ? 'No se ve ninguno en el mapa' : n[k] > 0 ? n[k] + ' oculto(s) en esta lista' : '';
    if (n[k] > 0) any = true;
  });
  const f = document.getElementById('tpFolder'); if (f) f.classList.toggle('has-hidden', any);
  // aviso dentro de cada lista
  const panels = [['poiDrawerPanel', poiListKind === 'hito' ? 'hito' : 'poi', 1], ['savedDrawerPanel', savedKind, 1], ['ringList', 'ring', 0], ['freeList', 'free', 0], ['planoList', 'plano', 0]];
  panels.forEach(([id, k, inner]) => {
    const el = document.getElementById(id); if (!el) return;
    let bn = el.querySelector(':scope > .kind-banner');
    const off = hiddenKinds.has(k);
    if (!bn) {
      bn = document.createElement('div'); bn.className = 'kind-banner';
      const head = el.firstElementChild; head.insertAdjacentElement('afterend', bn);
      bn.addEventListener('click', () => setKindHidden(bn.dataset.kind, false));
    }
    bn.dataset.kind = k;
    bn.style.display = off ? '' : 'none';
    bn.textContent = off ? KIND_LABEL[k] + ' están ocultos en el mapa (ojo del menú de listas). Tocá para mostrarlos.' : '';
    el.classList.toggle('kind-is-off', off);
  });
}
// al abrir el menú (o volver de una lista) se actualiza en el momento, sin esperar al control periódico
{ const fm = document.getElementById('folderMenu'); if (fm) new MutationObserver(() => { if (!fm.classList.contains('hidden')) syncHiddenWarnings(); }).observe(fm, { attributes: true, attributeFilter: ['class'] }); }
{ const gate = calmGate(3000); setInterval(() => { if (gate()) syncHiddenWarnings(); }, 1000); }
function setKindHidden(k, hide) {
  if (hide) hiddenKinds.add(k); else hiddenKinds.delete(k);
  try { localStorage.setItem(HIDE_KEY, JSON.stringify([...hiddenKinds])); } catch (e) {}
  syncKindEyes();
  if (k === 'poi' || k === 'hito') renderPois();
  else if (k === 'free') { if (window.MedidorRutas && MedidorRutas.refresh) MedidorRutas.refresh(); }
  else if (k === 'ring') { if (window.MedidorAnillos && MedidorAnillos.refresh) MedidorAnillos.refresh(); }
  else if (k === 'plano') { if (window.MedidorPlanos && MedidorPlanos.refresh) MedidorPlanos.refresh(); }
  else refreshLockedLayers();
}
/* v2-454: aviso al guardar algo cuya lista tiene el ojo cerrado (no se ve en el mapa y parecía una falla) */
const KIND_LIST = { poi: 'POI', polygon: 'Superficies', line: 'Distancias', track: 'Recorridos', free: 'Rutas', ring: 'Anillos', plano: 'Planos', hito: 'Hitos de altitud' };
function warnIfKindHidden(kind, name, n) {
  if (!hiddenKinds.has(kind)) return;
  setTimeout(() => {
    if (!hiddenKinds.has(kind)) return;
    document.querySelectorAll('.toast.eye-note').forEach(e => e.remove());
    const what = n > 1 ? 'Se guardaron ' + n + ' elementos' : 'Se guardó «' + (String(name || '').trim() || 'sin nombre') + '»';
    const el = toast({ type: 'info', title: n > 1 ? 'Guardados, pero no se ven' : 'Guardado, pero no se ve', message: what + ', pero la lista «' + KIND_LIST[kind] + '» tiene el ojo cerrado y por eso no se ve en el mapa.', duration: 0,
      actions: [{ label: 'Abrir el ojo', icon: 'eye', onClick: () => setKindHidden(kind, false) }, { label: 'Dejarlo cerrado', close: true }] });
    if (el) el.classList.add('eye-note');
  }, 450);
}
window.warnIfKindHidden = warnIfKindHidden;
function refreshLockedLayers() {
  lockedLayers.forEach(e => e.layers.forEach(l => map.removeLayer(l)));
  lockedLayers = [];
  saved.forEach(item => { if (item.visible !== false) addLockedLayer(item); });
  scheduleSharedEdges();
}

/** Limpia solo la medición activa (no borra las guardadas) y desbloquea el editor */
function clearActiveMeasurement(opts = {}) {
  if (typeof deselectVertex === 'function') deselectVertex();
  clearDraft();
  stopGpsTracking();
  gpsLive.recMs = 0; gpsLive.recStart = null; gpsLive.spdMax = null; gpsLive.spdMin = null; gpsLive.dist = 0; gpsLive.t0 = null;
  hideMeasurementInfo();
  markers.forEach(m => map.removeLayer(m));
  midMarkers.forEach(m => map.removeLayer(m));
  labels.forEach(l => map.removeLayer(l));
  clearKinkMarkers();
  if (polyLayer) map.removeLayer(polyLayer);
  if (lineLayer) map.removeLayer(lineLayer);
  if (guideLine) map.removeLayer(guideLine);
  if (touchDot) map.removeLayer(touchDot);
  hideCloseMagnet();
  markers = []; midMarkers = []; labels = [];
  points = [];
  polyLayer = lineLayer = guideLine = touchDot = null;
  updateMetrics(0, 0);
  updateSelfIntersectWarning(false);
  resetHistory();
  try { updateEndBadges(); } catch (e) {}

  // Si se estaba editando una medición guardada y se cancela, restaurarla en el mapa
  const wasEditing = editingId;
  editingId = null; trackEditing = false;
  isLocked = false;
  if (!opts.keepDrawing) setDrawingActive(false);
  else updateDrawingUI();
  updateLockUI();
  try { resetEditMeta(); } catch (e) {}   // v2-327: nombre y nota del panel arrancan vacíos en cada medición nueva
  if (wasEditing) {
    const item = saved.find(s => s.id === wasEditing);
    if (item && item.visible !== false) {
      removeLockedLayer(item.id);
      addLockedLayer(item);
    }
  }
}

/** Marca el modo activo en el panel para que los botones de acción tomen su color */
/** v2-330: el título del panel lleva delante el icono claro del modo (el botón solitario de la izquierda ya no hace falta) */
const TITLE_ICON_BTN = { poi: 'modePoiBtn', polygon: 'modePolyBtn', line: 'modeLineBtn', track: 'modeTrackBtn', free: 'modeFreeBtn', ring: 'modeRingBtn' };
function syncTitleIcon(m) {
  const pt = document.getElementById('panelTitle'); if (!pt) return;
  const old = pt.querySelector('.pt-ic'); if (old && old.getAttribute('data-m') === m) return;
  if (old) old.remove();
  const src = document.querySelector('#' + (TITLE_ICON_BTN[m] || 'x') + ' svg'); if (!src) return;
  const ic = src.cloneNode(true); ic.setAttribute('class', 'pt-ic'); ic.setAttribute('data-m', m); ic.removeAttribute('width'); ic.removeAttribute('height'); ic.setAttribute('aria-hidden', 'true');
  pt.insertBefore(ic, pt.firstChild);
}
/** v2-332: en Ubicar POI, los tamaños y el color van en el renglón de «POI»; en los demás modos vuelven a la fila de acciones */
function syncPoiTools(m) {
  const box = document.getElementById('editPoiTools'), size = document.getElementById('poiSizeRow'), col = document.getElementById('colorRow');
  if (!box || !size || !col) return;
  if (!size._ph) {
    [size, col].forEach(n => { const ph = document.createElement('span'); ph.hidden = true; n.parentNode.insertBefore(ph, n); n._ph = ph; });
  }
  if (m === 'poi') { if (size.parentNode !== box) { box.appendChild(size); box.appendChild(col); } }
  else if (size.parentNode === box) { [size, col].forEach(n => n._ph.parentNode.insertBefore(n, n._ph.nextSibling)); }
}
(function () {
  const mc = document.getElementById('mainControls'); if (!mc) return;
  let last = null;
  const go = () => { const m = mc.getAttribute('data-mode'); if (m === last) return; last = m; try { syncTitleIcon(m); } catch (e) {} };
  new MutationObserver(go).observe(mc, { attributes: true, attributeFilter: ['data-mode'] }); go();
})();
function updateModeTheme() {
  try { syncLineBusy(); } catch (e) {}
  try { if (document.documentElement.style.getPropertyValue('--theme-color').trim() !== themeColor) { document.documentElement.style.setProperty('--theme-color', themeColor); applyLabelTint(themeColor); } } catch (e) {}   // el color de los puntos siempre sigue al color elegido
  const m = (poiMode || poiEditId) ? 'poi' : ((trackMode || trackEditing) ? 'track' : mode);
  const mc = document.getElementById('mainControls');
  mc?.setAttribute('data-mode', m);
  if (poiEditId) mc?.setAttribute('data-poi-edit', '1'); else mc?.removeAttribute('data-poi-edit');
  try { syncTitleIcon(m); } catch (e) {}
  try { syncPoiTools(m); } catch (e) {}
  if (window._emLastMode !== m) { window._emLastMode = m; if (!editingId && !poiEditId) { try { resetEditMeta(); } catch (e) {} } }   // v2-328: nombre y nota no pasan de un modo a otro
  syncEditTitle();
  mc?.setAttribute('data-rec', (trackMode && gpsWatchId !== null) ? '1' : '0');
  if (m !== 'track' && typeof setRecLock === 'function') setRecLock(false, true);   // el bloqueo del panel de grabación solo vale dentro de él
}

// ---- Diagnóstico de la brújula (Ajustes › Brújula y GPS): panel flotante con los rumbos crudos, para ver de dónde viene un rumbo corrido ----
(function () {
  const KEY = 'medidor_diag_brujula';
  let box = null, timer = null;
  const f0 = (v) => (v === null || v === undefined || !isFinite(v)) ? '—' : Math.round(wrap360(v)) + '°';
  function render() {
    if (!box) return;
    const now = Date.now(), s = compassSensor, g = compassGps, r = compassRaw;
    const senOk = s.h !== null && now - s.t < 3000, gpsOk = g.h !== null && now - g.t < 5000;
    const spd = Math.max(g.speed || 0, (now - gpsSpeed.t < 5000 && gpsSpeed.v) || 0) * 3.6;
    const quieto = spd < 1.8, dif = senOk && gpsOk && !quieto ? shortDiff(g.h, s.h) : null;
    let p = null; try { p = pickHeading(); } catch (e) {}
    const ll = userLL() || (map && map.getCenter ? map.getCenter() : { lat: -34.6, lng: -58.4 });
    const dec = magneticDeclination(ll.lat, ll.lng);
    const lines = [
      `Sensor V ${senOk ? f0(s.h) : 'sin datos'}   (crudo M ${r && r.wk !== null ? f0(r.wk) : '—'})`,
      `GPS rumbo ${!gpsOk ? '—' : quieto ? '— (parado)' : f0(g.h)}   ${spd.toFixed(1).replace('.', ',')} km/h`,
      `Sensor − GPS ${dif === null ? '—' : (dif >= 0 ? '+' : '−') + Math.abs(Math.round(dif)) + '°'}`,
      `Corrección ${(() => { const k = corrNow(); const x = k > 180 ? k - 360 : k; return corrOn ? (x >= 0 ? '+' : '−') + Math.abs(Math.round(x)) + '°' : 'apagada'; })()}  (${corrWin.length} muestras)`,
      `Usa: ${p ? (p.src === 'GPS' ? (walkOverride ? 'GPS (corrige al sensor)' : 'GPS') : 'sensor') : 'ninguno'}`,
      `Inclinación β ${r && r.b !== null && r.b !== undefined ? Math.round(r.b) : '—'}° γ ${r && r.g !== null && r.g !== undefined ? Math.round(r.g) : '—'}°`,
      `Giróscopo ${gyro.off === null ? 'sin uso' : gyro.big ? (gyro.stuck ? 'manda (brújula dura)' : 'manda (brújula saltó)') : 'en uso'}`,
      `Error del sensor ${s.acc === null || s.acc === undefined ? '—' : s.acc < 0 ? 'sin calibrar' : '±' + Math.round(s.acc) + '°'}`,
      `Declinación ${(dec >= 0 ? '+' : '−') + Math.abs(dec).toFixed(1).replace('.', ',')}°${getDeclOverride() !== null ? ' (manual)' : ' (auto)'}`
    ];
    box.textContent = lines.join('\n');
  }
  function apply(on) {
    if (!box) { box = document.createElement('div'); box.id = 'compDiagFloat'; document.body.appendChild(box); }
    box.style.display = on ? 'block' : 'none';
    clearInterval(timer); timer = null;
    if (on) { render(); timer = setInterval(render, 300); }
    const btn = document.getElementById('compDiagBtn');
    if (btn) { btn.setAttribute('aria-pressed', on ? 'true' : 'false'); btn.textContent = on ? 'Ocultar el diagnóstico' : 'Mostrar el diagnóstico en pantalla'; }
  }
  function init() {
    const btn = document.getElementById('compDiagBtn'); if (!btn) return;
    try { localStorage.removeItem(KEY); } catch (e) {}   // v2-463: no se recuerda; arranca siempre apagado
    btn.onclick = () => apply(!(box && box.style.display === 'block'));
    apply(false);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else setTimeout(init, 0);
})();
