// Copias de seguridad: exporta e importa mediciones y POI en GeoJSON, KML y GPX.
// Modelo común (lo que lee y devuelve este archivo):
//   mediciones: { name, mode: 'polygon' | 'line', color: '#rrggbb', date, points: [{ lat, lng }] }
//   POI:        { name, note, color: '#rrggbb', size: 's'|'m'|'l', lat, lng, elev?, ref? (hito de altitud, m) }
//   anillos:    { lat, lng, r (metros), color, ang? }        rutas a mano alzada: { pts: [[lat, lng]], color, date }
const BACKUP_VERSION = '2026.12.25-v2-459';
const BACKUP_FORMATS = {
  geojson: {
    label: 'GeoJSON', ext: 'geojson', mime: 'application/geo+json',
    help: 'Todo lo guardado, con color, notas, fecha de creación y qué estaba oculto. Formato propio de la app, sin pérdidas.'
  },
  kml: {
    label: 'KML', ext: 'kml', mime: 'application/vnd.google-earth.kml+xml',
    help: 'Para Google Earth y Google Maps. Conserva nombre, color, fecha y notas; no lleva lo oculto, los ajustes ni los planos.'
  },
  gpx: {
    label: 'GPX', ext: 'gpx', mime: 'application/gpx+xml',
    help: 'Para GPS y apps de senderismo. Las superficies se guardan como un trazado cerrado y los POI como waypoints. No lleva lo oculto, los ajustes ni los planos.'
  }
};

// ---------- utilidades ----------
const bkEsc = (s) => String(s === null || s === undefined ? '' : s)
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')   // caracteres no permitidos en XML 1.0
  .replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const bkHex = (c) => /^#[0-9a-f]{6}$/i.test(c || '');
const bkSize = (v) => (v === 's' || v === 'l') ? v : 'm';   // tamaño del POI: chico / medio / grande
const bkColor = (c, fallback) => bkHex(c) ? c.toLowerCase() : fallback;
const bkValidLL = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
const bkToday = () => new Date().toLocaleDateString('es-AR');
const bkFix = (n) => (+n).toFixed(7).replace(/\.?0+$/, '');   // ≈ 1 cm, sin ceros de más
const bkRingLabel = (r) => r >= 1000 ? (Math.round(r / 10) / 100) + ' km' : Math.round(r) + ' m';
/** Altura real de un «hito de altitud» (null si el POI no es hito) */
const bkRef = (v) => (v !== null && v !== undefined && v !== '' && Number.isFinite(+v) && Math.abs(+v) < 10000) ? Math.round(+v * 100) / 100 : null;
const bkIsTrack = (m) => m.track === true && !bkIsPoly(m);   // recorrido grabado (línea)
/** Marca de creación (ms) de un id numérico de 13 dígitos; null si no lo es */
const bkMs = (v) => { const n = +v; return /^\d{13}$/.test(String(v)) && n > 1.4e12 && n < 4.1e12 ? n : null; };
/** Propiedades comunes de cada elemento: oculto en el mapa y fecha/hora de creación */
const bkFlags = (hidden, created) => ({ ...(hidden ? { hidden: true } : {}), ...(bkMs(created) !== null ? { created: bkMs(created) } : {}) });
const bkIsPoly = (m) => m.mode === 'polygon' && m.points.length >= 3;   // 2 puntos no forman polígono

// ---------- exportación ----------
function buildGeoJSON(saved, pois, ex) {
  const features = saved.map(m => {
    const coords = m.points.map(p => [p.lng, p.lat]);
    const poly = bkIsPoly(m);
    if (poly) coords.push(coords[0]);
    return {
      type: 'Feature',
      properties: { name: m.name, note: m.note || '', mode: poly ? 'polygon' : 'line', ...(bkIsTrack(m) ? { track: true } : {}), color: m.color, date: m.date, ...bkFlags(m.visible === false, m.id) },
      geometry: poly ? { type: 'Polygon', coordinates: [coords] } : { type: 'LineString', coordinates: coords }
    };
  });
  pois.forEach(p => {
    if (!bkValidLL(+p.lat, +p.lng)) return;
    features.push({
      type: 'Feature',
      properties: { kind: 'poi', name: p.name, note: p.note || '', color: p.color, size: bkSize(p.size), ...(p.park ? { park: true, ...(typeof p.car === 'boolean' ? { car: p.car } : {}) } : {}), ...(bkRef(p.ref) !== null ? { ref: bkRef(p.ref) } : {}), ...(bkRef(p.ref) !== null && p.active ? { refActive: true } : {}), ...bkFlags(p.visible === false, p.id) },
      geometry: { type: 'Point', coordinates: [+p.lng, +p.lat] }
    });
  });
  ((ex && ex.rings) || []).forEach(a => {
    if (!bkValidLL(+a.lat, +a.lng) || !(+a.r > 0)) return;
    features.push({ type: 'Feature', properties: { kind: 'ring', name: 'Anillo ' + bkRingLabel(a.r), radius: Math.round(a.r * 10) / 10, color: a.color, ...(a.name ? { title: String(a.name).slice(0, 60) } : {}), ...(Number.isFinite(+a.ang) ? { ang: Math.round(+a.ang) } : {}), ...bkFlags(a.hidden, a.created) }, geometry: { type: 'Point', coordinates: [+a.lng, +a.lat] } });
  });
  ((ex && ex.routes) || []).forEach(r => {
    const coords = (r.pts || []).filter(p => bkValidLL(+p[0], +p[1])).map(p => [+p[1], +p[0]]);
    if (coords.length < 2) return;
    features.push({ type: 'Feature', properties: { kind: 'route', name: r.name || 'Ruta a mano alzada', note: r.note || '', style: bkStyle(r.style), color: r.color, date: r.date || null, ...bkFlags(r.hidden, r.created) }, geometry: { type: 'LineString', coordinates: coords } });
  });
  return JSON.stringify({ type: 'FeatureCollection', features, ...(ex && ex.meta ? { medidor: ex.meta } : {}) }, null, 2);
}

// KML usa colores aabbggrr
const bkKmlColor = (hex, alpha) => {
  const h = bkColor(hex, '#3ecf7e').slice(1);
  return alpha + h.slice(4, 6) + h.slice(2, 4) + h.slice(0, 2);
};
const bkFromKmlColor = (c) => {
  const m = /^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec((c || '').trim());
  return m ? ('#' + m[4] + m[3] + m[2]).toLowerCase() : null;
};
function buildKML(saved, pois, ex) {
  const data = (k, v) => `<Data name="${k}"><value>${bkEsc(v)}</value></Data>`;
  const out = ['<?xml version="1.0" encoding="UTF-8"?>',
    '<kml xmlns="http://www.opengis.net/kml/2.2">', '<Document>', '<name>Medidor de Terrenos</name>'];
  saved.forEach(m => {
    const poly = bkIsPoly(m);
    const ring = m.points.map(p => `${bkFix(p.lng)},${bkFix(p.lat)},0`);
    if (poly) ring.push(ring[0]);
    out.push('<Placemark>',
      `<name>${bkEsc(m.name)}</name>`,
      `<description>${bkEsc(m.note || '')}</description>`,
      `<Style><LineStyle><color>${bkKmlColor(m.color, 'ff')}</color><width>3</width></LineStyle>` +
        (poly ? `<PolyStyle><color>${bkKmlColor(m.color, '59')}</color></PolyStyle>` : '') + '</Style>',
      `<ExtendedData>${data('mode', poly ? 'polygon' : 'line')}${bkIsTrack(m) ? data('track', '1') : ''}${data('color', bkColor(m.color, '#3ecf7e'))}${data('date', m.date || '')}</ExtendedData>`,
      poly
        ? `<Polygon><outerBoundaryIs><LinearRing><coordinates>${ring.join(' ')}</coordinates></LinearRing></outerBoundaryIs></Polygon>`
        : `<LineString><tessellate>1</tessellate><coordinates>${ring.join(' ')}</coordinates></LineString>`,
      '</Placemark>');
  });
  pois.forEach(p => {
    if (!bkValidLL(+p.lat, +p.lng)) return;
    const z = Number.isFinite(+p.elev) && p.elev !== null ? Math.round(p.elev * 10) / 10 : 0;
    out.push('<Placemark>',
      `<name>${bkEsc(p.name)}</name>`,
      `<description>${bkEsc(p.note || '')}</description>`,
      `<Style><IconStyle><color>${bkKmlColor(p.color, 'ff')}</color><Icon><href>http://maps.google.com/mapfiles/kml/paddle/wht-blank.png</href></Icon></IconStyle></Style>`,
      `<ExtendedData>${data('kind', 'poi')}${data('color', bkColor(p.color, '#f59e0b'))}${data('size', bkSize(p.size))}${bkRef(p.ref) !== null ? data('ref', bkRef(p.ref)) : ''}${bkRef(p.ref) !== null && p.active ? data('refActive', 1) : ''}</ExtendedData>`,
      `<Point><coordinates>${bkFix(p.lng)},${bkFix(p.lat)},${z}</coordinates></Point>`,
      '</Placemark>');
  });
  ((ex && ex.rings) || []).forEach(a => {
    if (!bkValidLL(+a.lat, +a.lng) || !(+a.r > 0)) return;
    out.push('<Placemark>',
      `<name>Anillo ${bkEsc(bkRingLabel(a.r))}</name>`,
      `<ExtendedData>${data('kind', 'ring')}${data('radius', Math.round(a.r * 10) / 10)}${data('color', bkColor(a.color, '#3ecf7e'))}${a.name ? data('title', String(a.name).slice(0, 60)) : ''}${Number.isFinite(+a.ang) ? data('ang', Math.round(+a.ang)) : ''}</ExtendedData>`,
      `<Point><coordinates>${bkFix(a.lng)},${bkFix(a.lat)},0</coordinates></Point>`,
      '</Placemark>');
  });
  ((ex && ex.routes) || []).forEach(r => {
    const pts = (r.pts || []).filter(p => bkValidLL(+p[0], +p[1]));
    if (pts.length < 2) return;
    out.push('<Placemark>',
      `<name>${bkEsc(r.name || 'Ruta a mano alzada')}</name>`,
      `<description>${bkEsc(r.note || '')}</description>`,
      `<Style><LineStyle><color>${bkKmlColor(r.color, 'ff')}</color><width>3</width></LineStyle></Style>`,
      `<ExtendedData>${data('kind', 'route')}${data('color', bkColor(r.color, '#3ecf7e'))}${data('date', r.date || '')}${data('style', bkStyle(r.style))}</ExtendedData>`,
      `<LineString><tessellate>1</tessellate><coordinates>${pts.map(p => `${bkFix(p[1])},${bkFix(p[0])},0`).join(' ')}</coordinates></LineString>`,
      '</Placemark>');
  });
  out.push('</Document>', '</kml>');
  return out.join('\n');
}

function buildGPX(saved, pois, ex) {
  const out = ['<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Medidor de Terrenos" xmlns="http://www.topografix.com/GPX/1/1" xmlns:md="https://anzgabriel-cloud.github.io/medidor">',
    `<metadata><name>Medidor de Terrenos</name><time>${new Date().toISOString()}</time></metadata>`];
  pois.forEach(p => {
    if (!bkValidLL(+p.lat, +p.lng)) return;
    out.push(`<wpt lat="${bkFix(p.lat)}" lon="${bkFix(p.lng)}">` +
      (Number.isFinite(+p.elev) && p.elev !== null ? `<ele>${Math.round(p.elev * 10) / 10}</ele>` : '') +
      `<name>${bkEsc(p.name)}</name>` +
      (p.note ? `<desc>${bkEsc(p.note)}</desc>` : '') +
      `<extensions><md:color>${bkColor(p.color, '#f59e0b')}</md:color><md:size>${bkSize(p.size)}</md:size>${bkRef(p.ref) !== null ? `<md:ref>${bkRef(p.ref)}</md:ref>` : ''}${bkRef(p.ref) !== null && p.active ? '<md:refActive>1</md:refActive>' : ''}</extensions></wpt>`);
  });
  saved.forEach(m => {
    const poly = bkIsPoly(m);
    const pts = m.points.slice();
    if (poly) pts.push(pts[0]);
    out.push('<trk>',
      `<name>${bkEsc(m.name)}</name>`,
      `<desc>${bkEsc((m.date || '') + (m.note ? ' | ' + m.note : ''))}</desc>`,
      `<type>${poly ? 'polygon' : bkIsTrack(m) ? 'track' : 'line'}</type>`,
      `<extensions><md:color>${bkColor(m.color, '#3ecf7e')}</md:color></extensions>`,
      '<trkseg>',
      ...pts.map(p => `<trkpt lat="${bkFix(p.lat)}" lon="${bkFix(p.lng)}"/>`),
      '</trkseg>', '</trk>');
  });
  ((ex && ex.rings) || []).forEach(a => {
    if (!bkValidLL(+a.lat, +a.lng) || !(+a.r > 0)) return;
    out.push(`<wpt lat="${bkFix(a.lat)}" lon="${bkFix(a.lng)}"><name>Anillo ${bkEsc(bkRingLabel(a.r))}</name>` +
      `<extensions><md:kind>ring</md:kind><md:radius>${Math.round(a.r * 10) / 10}</md:radius><md:color>${bkColor(a.color, '#3ecf7e')}</md:color>${a.name ? `<md:title>${bkEsc(String(a.name).slice(0, 60))}</md:title>` : ''}${Number.isFinite(+a.ang) ? `<md:ang>${Math.round(+a.ang)}</md:ang>` : ''}</extensions></wpt>`);
  });
  ((ex && ex.routes) || []).forEach(r => {
    const pts = (r.pts || []).filter(p => bkValidLL(+p[0], +p[1]));
    if (pts.length < 2) return;
    out.push('<trk>', `<name>${bkEsc(r.name || 'Ruta a mano alzada')}</name>`, `<desc>${bkEsc((r.date || '') + (r.note ? ' | ' + r.note : ''))}</desc>`, '<type>route</type>',
      `<extensions><md:color>${bkColor(r.color, '#3ecf7e')}</md:color><md:style>${bkStyle(r.style)}</md:style></extensions>`, '<trkseg>',
      ...pts.map(p => `<trkpt lat="${bkFix(p[0])}" lon="${bkFix(p[1])}"/>`), '</trkseg>', '</trk>');
  });
  out.push('</gpx>');
  return out.join('\n');
}

/** Arma el archivo de respaldo: { text, mime, ext } */
function buildBackup(fmt, saved, pois, ex) {
  const f = BACKUP_FORMATS[fmt] || BACKUP_FORMATS.geojson;
  const text = fmt === 'kml' ? buildKML(saved, pois, ex) : fmt === 'gpx' ? buildGPX(saved, pois, ex) : buildGeoJSON(saved, pois, ex);
  return { text, mime: f.mime, ext: f.ext };
}

// ---------- importación ----------
// Cada lector devuelve { measures, pois, holes, invalid }:
//   holes = polígonos con huecos (no soportados) · invalid = geometrías sin puntos válidos o de tipo no soportado
function bkNewModel() { return { measures: [], pois: [], rings: [], routes: [], holes: 0, invalid: 0, meta: null }; }

const bkDateRe = /^\d{1,2}\/\d{1,2}\/\d{4}$/;
function bkAddMeasure(model, { name, note, color, date, coords, poly, suffix, track, hidden, created }) {
  // coords: [[lng, lat], ...]
  let c = (coords || []).filter(x => Array.isArray(x) && bkValidLL(+x[1], +x[0])).map(x => [+x[0], +x[1]]);
  if (poly && c.length > 1 && c[0][0] === c[c.length - 1][0] && c[0][1] === c[c.length - 1][1]) c = c.slice(0, -1);
  if (c.length < (poly ? 3 : 2)) { model.invalid++; return; }
  model.measures.push({
    name: String(name || 'Importado') + (suffix || ''),
    mode: poly ? 'polygon' : 'line',
    ...(track && !poly ? { track: true } : {}),
    note: bkDateRe.test(String(note || '').trim()) ? '' : String(note || '').slice(0, 2000),
    color: bkColor(color, '#3ecf7e'),
    date: String(date || bkToday()).replace(/[<>&"']/g, '').slice(0, 40),
    points: c.map(x => ({ lat: x[1], lng: x[0] })),
    ...bkFlags(hidden, created)
  });
}
function bkAddPoi(model, { name, note, color, lat, lng, suffix, size, ref, active, hidden, created, park, car }) {
  if (!bkValidLL(+lat, +lng)) { model.invalid++; return; }
  model.pois.push({ name: String(name || 'POI importado') + (suffix || ''), note: String(note || ''), color: bkColor(color, '#f59e0b'), size: bkSize(size), lat: +lat, lng: +lng, ...(park === true && bkRef(ref) === null ? { park: true, ...(typeof car === 'boolean' ? { car } : {}) } : {}), ...(bkRef(ref) !== null ? { ref: bkRef(ref) } : {}), ...(bkRef(ref) !== null && (active === true || active === 1 || active === '1' || active === 'true') ? { active: true } : {}), ...bkFlags(hidden, created) });
}

function bkAddRing(model, { lat, lng, r, color, ang, title, hidden, created }) {
  if (!bkValidLL(+lat, +lng) || !(+r > 0) || +r > 2e7) { model.invalid++; return; }
  model.rings.push({ lat: +lat, lng: +lng, r: +r, color: bkColor(color, '#3ecf7e'), ...(title && String(title).trim() ? { name: String(title).replace(/[<>&"']/g, '').trim().slice(0, 60) } : {}), ...(Number.isFinite(+ang) && ang !== null && ang !== '' ? { ang: ((Math.round(+ang) % 360) + 360) % 360 } : {}), ...bkFlags(hidden, created) });
}
const bkStyle = (s) => (s === 'dot' || s === 'dashdot' ? s : 'dash');   // tipo de línea de las rutas a mano alzada
function bkAddRoute(model, { coords, color, date, name, note, style, hidden, created }) {
  const c = (coords || []).filter(x => Array.isArray(x) && bkValidLL(+x[1], +x[0])).map(x => [+x[1], +x[0]]);   // [lat, lng]
  if (c.length < 2) { model.invalid++; return; }
  const nm = String(name || '').trim().slice(0, 100);
  model.routes.push({ pts: c, color: bkColor(color, '#3ecf7e'), date: date ? String(date).replace(/[<>&"']/g, '').slice(0, 40) : null,
    name: nm === 'Ruta a mano alzada' ? '' : nm, note: bkDateRe.test(String(note || '').trim()) ? '' : String(note || '').slice(0, 2000), style: bkStyle(style), ...bkFlags(hidden, created) });
}

function parseGeoJSON(text) {
  const json = JSON.parse(text);
  const features = json.type === 'FeatureCollection' ? (json.features || []) : (json.type === 'Feature' ? [json] : []);
  const meta = json && typeof json.medidor === 'object' && json.medidor ? json.medidor : null;   // ajustes y planos que trae la copia completa
  if (!features.length && !meta) throw new Error('Sin features');
  const model = bkNewModel();
  model.meta = meta;
  features.forEach(f => {
    if (!f.geometry || !f.geometry.coordinates) { model.invalid++; return; }
    const t = f.geometry.type, g = f.geometry.coordinates, p = f.properties || {};
    const base = { name: p.name, note: typeof p.note === 'string' ? p.note : '', color: p.color, date: typeof p.date === 'string' ? p.date : null, track: p.track === true, hidden: p.hidden === true, created: p.created };
    const multi = (arr, fn) => (Array.isArray(arr) ? arr : []).forEach((x, i) => fn(x, ` (${i + 1})`));
    if (t === 'Point' && p.kind === 'ring') bkAddRing(model, { lat: g[1], lng: g[0], r: p.radius, color: p.color, ang: p.ang, title: p.title, hidden: base.hidden, created: base.created });
    else if (t === 'LineString' && p.kind === 'route') bkAddRoute(model, { coords: g, color: p.color, date: base.date, name: p.name, note: base.note, style: p.style, hidden: base.hidden, created: base.created });
    else if (t === 'Point') bkAddPoi(model, { name: p.name, note: p.note, color: p.color, size: p.size, ref: p.ref, park: p.park, car: p.car, active: p.refActive, lat: g[1], lng: g[0], hidden: base.hidden, created: base.created });
    else if (t === 'MultiPoint') multi(g, (c, s) => bkAddPoi(model, { name: p.name, note: p.note, color: p.color, size: p.size, lat: c && c[1], lng: c && c[0], suffix: s }));
    else if (t === 'LineString') bkAddMeasure(model, { ...base, coords: g, poly: false });
    else if (t === 'MultiLineString') multi(g, (l, s) => bkAddMeasure(model, { ...base, coords: l, poly: false, suffix: s }));
    else if (t === 'Polygon') { if (g.length === 1) bkAddMeasure(model, { ...base, coords: g[0], poly: true }); else model.holes++; }
    else if (t === 'MultiPolygon') multi(g, (poly, s) => { if (poly.length === 1) bkAddMeasure(model, { ...base, coords: poly[0], poly: true, suffix: s }); else model.holes++; });
    else model.invalid++;
  });
  return model;
}

const bkParseXml = (text) => {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('XML inválido');
  return doc;
};
const bkKids = (el, name) => Array.from(el.getElementsByTagNameNS('*', name));
const bkChild = (el, name) => Array.from(el.children).find(c => c.localName === name) || null;
const bkChildText = (el, name) => { const c = bkChild(el, name); return c ? c.textContent.trim() : ''; };
const bkPlain = (s) => String(s || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 500);   // KML trae HTML en las descripciones
const bkCoords = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).map(t => t.split(',').map(Number)).filter(a => a.length >= 2);

function parseKML(text) {
  const doc = bkParseXml(text);
  const placemarks = bkKids(doc, 'Placemark');
  if (!placemarks.length) throw new Error('Sin Placemark');
  const model = bkNewModel();
  // Estilos compartidos (Google Earth los define aparte y los referencia con styleUrl)
  const styleColor = (s) => {
    for (const tag of ['LineStyle', 'PolyStyle', 'IconStyle']) {
      const el = bkKids(s, tag)[0];
      const c = el && bkFromKmlColor(bkChildText(el, 'color'));
      if (c) return c;
    }
    return null;
  };
  const styles = {};
  bkKids(doc, 'Style').forEach(s => { const id = s.getAttribute('id'); const c = id && styleColor(s); if (c) styles['#' + id] = c; });
  bkKids(doc, 'StyleMap').forEach(sm => {
    const id = sm.getAttribute('id');
    bkKids(sm, 'Pair').forEach(pr => { if (bkChildText(pr, 'key') === 'normal' && id && styles[bkChildText(pr, 'styleUrl')]) styles['#' + id] = styles[bkChildText(pr, 'styleUrl')]; });
  });
  placemarks.forEach(pm => {
    const ext = {};
    bkKids(pm, 'Data').forEach(d => { ext[d.getAttribute('name')] = bkChildText(d, 'value'); });
    const inline = bkChild(pm, 'Style');
    const color = bkHex(ext.color) ? ext.color : ((inline && styleColor(inline)) || styles[bkChildText(pm, 'styleUrl')] || null);
    const name = bkChildText(pm, 'name');
    const desc = bkPlain(bkChildText(pm, 'description'));
    const date = ext.date || null;
    let found = 0;
    const points = bkKids(pm, 'Point'), lines = bkKids(pm, 'LineString'), polys = bkKids(pm, 'Polygon');
    const total = points.length + lines.length + polys.length;
    const sfx = (i) => total > 1 ? ` (${i})` : '';
    let n = 0;
    points.forEach(pt => {
      const c = bkCoords(bkChildText(pt, 'coordinates'))[0];
      n++; found++;
      if (ext.kind === 'ring') { bkAddRing(model, { lat: c && c[1], lng: c && c[0], r: ext.radius, color, ang: ext.ang, title: ext.title }); return; }
      bkAddPoi(model, { name, note: desc, color, size: ext.size, ref: ext.ref, active: ext.refActive, lat: c && c[1], lng: c && c[0], suffix: sfx(n) });
    });
    lines.forEach(ln => { n++; found++; if (ext.kind === 'route') { bkAddRoute(model, { coords: bkCoords(bkChildText(ln, 'coordinates')), color, date, name, note: desc, style: ext.style }); return; } bkAddMeasure(model, { name, note: desc, color, date, coords: bkCoords(bkChildText(ln, 'coordinates')), poly: false, suffix: sfx(n), track: ext.track === '1' }); });
    polys.forEach(pg => {
      n++; found++;
      if (bkKids(pg, 'innerBoundaryIs').length) { model.holes++; return; }
      const outer = bkKids(pg, 'outerBoundaryIs')[0];
      const cs = outer ? bkKids(outer, 'coordinates')[0] : null;
      bkAddMeasure(model, { name, note: desc, color, date, coords: bkCoords(cs ? cs.textContent : ''), poly: true, suffix: sfx(n) });
    });
    if (!found) model.invalid++;   // p. ej. gx:Track u otros tipos no soportados
  });
  return model;
}

function parseGPX(text) {
  const doc = bkParseXml(text);
  if (doc.documentElement.localName !== 'gpx') throw new Error('No es GPX');
  const model = bkNewModel();
  const colorOf = (el) => { const c = bkKids(el, 'color')[0]; return c ? c.textContent.trim() : null; };
  // atributo ausente => NaN (con +null daría 0 y un punto falso en 0°,0°)
  const attr = (el, n) => { const v = el.getAttribute(n); return v === null || String(v).trim() === '' ? NaN : +v; };
  const pts = (seg, tag) => bkKids(seg, tag).map(p => [attr(p, 'lon'), attr(p, 'lat')]);
  bkKids(doc, 'wpt').forEach(w => {
    const kind = (bkKids(w, 'kind')[0] || {}).textContent;
    if (kind === 'ring') { bkAddRing(model, { lat: attr(w, 'lat'), lng: attr(w, 'lon'), r: +((bkKids(w, 'radius')[0] || {}).textContent), color: colorOf(w), ang: (bkKids(w, 'ang')[0] || {}).textContent, title: (bkKids(w, 'title')[0] || {}).textContent }); return; }
    bkAddPoi(model, {
    name: bkChildText(w, 'name'), note: bkPlain(bkChildText(w, 'desc')), color: colorOf(w), size: (bkKids(w, 'size')[0] || {}).textContent, ref: (bkKids(w, 'ref')[0] || {}).textContent, active: (bkKids(w, 'refActive')[0] || {}).textContent,
    lat: attr(w, 'lat'), lng: attr(w, 'lon')
    });
  });
  bkKids(doc, 'rte').forEach(r => bkAddMeasure(model, { name: bkChildText(r, 'name'), color: colorOf(r), coords: pts(r, 'rtept'), poly: false }));
  bkKids(doc, 'trk').forEach(t => {
    const segs = bkKids(t, 'trkseg');
    const poly = bkChildText(t, 'type') === 'polygon';
    const desc = bkChildText(t, 'desc');
    const dm = /^(\d{1,2}\/\d{1,2}\/\d{4})(?:\s*\|\s*([\s\S]*))?$/.exec(desc.trim());   // la app guarda en desc la fecha y, si hay, " | nota"
    const date = dm ? dm[1] : null;
    const note = dm ? (dm[2] || '') : bkPlain(desc);
    if (bkChildText(t, 'type') === 'route') { segs.forEach(s => bkAddRoute(model, { coords: pts(s, 'trkpt'), color: colorOf(t), date, name: bkChildText(t, 'name'), note, style: (bkKids(t, 'style')[0] || {}).textContent })); if (!segs.length) model.invalid++; return; }
    segs.forEach((s, i) => bkAddMeasure(model, {
      name: bkChildText(t, 'name'), note, color: colorOf(t), date, coords: pts(s, 'trkpt'), poly, track: bkChildText(t, 'type') === 'track',
      suffix: segs.length > 1 ? ` (${i + 1})` : ''
    }));
    if (!segs.length) model.invalid++;
  });
  if (!model.measures.length && !model.pois.length && !model.rings.length && !model.routes.length && !model.invalid) throw new Error('Sin datos');
  return model;
}

/** Detecta el formato por extensión y, si no alcanza, por el contenido */
function detectBackupFormat(filename, text) {
  const ext = (String(filename || '').split('.').pop() || '').toLowerCase();
  if (ext === 'kml') return 'kml';
  if (ext === 'gpx') return 'gpx';
  if (ext === 'geojson' || ext === 'json') return 'geojson';
  const head = String(text || '').slice(0, 600).trimStart();
  if (head.startsWith('{')) return 'geojson';
  if (/<kml[\s>]/i.test(head)) return 'kml';
  if (/<gpx[\s>]/i.test(head)) return 'gpx';
  return null;
}
function parseBackup(fmt, text) {
  if (fmt === 'kml') return parseKML(text);
  if (fmt === 'gpx') return parseGPX(text);
  if (fmt === 'geojson') return parseGeoJSON(text);
  throw new Error('Formato no reconocido');
}
