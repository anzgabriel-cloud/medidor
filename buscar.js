window.MV = window.MV || {}; window.MV.buscar = '2026.12.25-v2-414';   // versión: debe coincidir con app.js (se controla al iniciar)
/* [buscar.js] Búsqueda de lugares y por rubro. Parte de la lógica principal; se carga en el orden de index.html. */
// ========== BÚSQUEDA DE LUGARES ==========
let searchSeq = 0;
function looksLikeCoordinates(q) {
  return /^[\d\s.,;:°'"′″\-+−NSEOWnseow]+$/.test(q) && (q.match(/\d+/g) || []).length >= 2;
}
// ----- Historial de búsquedas (recientes: se puede borrar uno o todo) -----
const SEARCH_HIST_KEY = 'medidor_search_hist', SEARCH_HIST_MAX = 15;
function loadSearchHist() {
  try {
    const a = JSON.parse(localStorage.getItem(SEARCH_HIST_KEY) || '[]');
    if (!Array.isArray(a)) return [];
    return a.filter(h => h && validLL(h) && typeof h.label === 'string').slice(0, SEARCH_HIST_MAX)
      .map(h => ({ kind: h.kind === 'coords' ? 'coords' : 'place', label: h.label.slice(0, 120), q: String(h.q || '').slice(0, 160), lat: +h.lat, lng: +h.lng }));
  } catch (e) { return []; }
}
function saveSearchHist(a) { try { localStorage.setItem(SEARCH_HIST_KEY, JSON.stringify(a.slice(0, SEARCH_HIST_MAX))); } catch (e) {} }
function addSearchHist(h) {
  if (!validLL(h)) return;
  const a = loadSearchHist().filter(x => !(Math.abs(x.lat - h.lat) < 1e-6 && Math.abs(x.lng - h.lng) < 1e-6));
  a.unshift(h);
  saveSearchHist(a);
}
/** Vacía el campo de búsqueda y deja la interfaz lista (sin texto colgado) */
function clearSearchField() {
  const si = document.getElementById('searchInput'); if (!si) return;
  si.value = ''; searchSeq++;
  document.getElementById('clearSearchBtn').classList.add('hidden');
  document.getElementById('pasteSearchBtn').classList.remove('hidden');
  si.blur();
}
function goSearchHist(h) {
  document.getElementById('searchResults').classList.add('hidden');
  document.getElementById('searchInput').blur();
  addSearchHist(h);   // vuelve al principio de la lista
  if (h.kind === 'place') showGotoMarker(h.lat, h.lng, h.label, { place: true, ask: true });
  else showGotoMarker(h.lat, h.lng, h.label);
  map.flyTo([h.lat, h.lng], h.kind === 'place' ? 16 : 17, { duration: 1.1 });
}
function showSearchHist() {
  sizeSearchPanel();
  const box = document.getElementById('searchResults'); box.dataset.view = '';
  const a = loadSearchHist();
  box.innerHTML = '';
  box.appendChild(catChips());
  const head = document.createElement('div');
  head.className = 'sh-head';
  const t = document.createElement('span'); t.textContent = 'Búsquedas recientes';
  const clr = document.createElement('button'); clr.type = 'button'; clr.className = 'sh-clear'; clr.innerHTML = '<i data-lucide="trash-2" class="w-3.5 h-3.5"></i><span>Borrar historial</span>';
  clr.onclick = (e) => { e.stopPropagation(); saveSearchHist([]); box.classList.add('hidden'); };
  head.append(t, clr);
  if (a.length) box.appendChild(head);
  a.forEach((h, i) => {
    const row = document.createElement('div');
    row.className = 'sh-row';
    row.innerHTML = '<i data-lucide="' + (h.kind === 'coords' ? 'crosshair' : 'history') + '" class="w-4 h-4 text-amber-400 flex-shrink-0"></i><span class="sh-txt"><b></b><small></small></span><button type="button" class="sh-del" aria-label="Quitar de la lista"><i data-lucide="x" class="w-4 h-4"></i></button>';
    row.querySelector('b').textContent = h.label;
    const sm = row.querySelector('small');
    sm.textContent = h.kind === 'coords' ? 'Coordenadas' : (h.q && h.q !== h.label ? h.q : 'Lugar');
    row.onclick = () => goSearchHist(h);
    row.querySelector('.sh-del').onclick = (e) => { e.stopPropagation(); const l = loadSearchHist(); l.splice(i, 1); saveSearchHist(l); showSearchHist(); };
    box.appendChild(row);
  });
  lucide.createIcons();
  box.classList.remove('hidden');
}

/** El panel de rubros / historial / resultados llega hasta la altura de la columna de modos (arriba de la tira de herramientas) */
function sizeSearchPanel() {
  try {
    const st = document.getElementById('stripBottom'), hd = document.querySelector('header');
    if (!st || !hd) return;
    const top = st.getBoundingClientRect().top, bottom = hd.getBoundingClientRect().top - 4;
    const h = Math.max(224, Math.floor(bottom - top));
    document.documentElement.style.setProperty('--sr-max', h + 'px');
  } catch (e) {}
}
window.addEventListener('resize', sizeSearchPanel);
if (window.visualViewport) window.visualViewport.addEventListener('resize', sizeSearchPanel);

async function doSearch(q) {
  sizeSearchPanel();
  const box = document.getElementById('searchResults'); box.dataset.view = '';
  const info = (html) => { box.innerHTML = `<div class="p-3 text-xs text-slate-400 text-center">${html}</div>`; box.classList.remove('hidden'); };
  const pc = parseSearchCoords(q);
  if (pc) { showCoordResult(pc); return; }
  if (navigator.onLine === false) return info('Sin conexión: la búsqueda de lugares necesita internet.');
  const seq = ++searchSeq;
  info('<span class="srch-wait"><svg class="srch-glass" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 22h14M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/></svg><span>Buscando…</span></span>');
  try {
    const ctl = new AbortController();
    const tm = setTimeout(() => ctl.abort(), 10000);
    let data;
    try {
      // v2-373: primero lo que está dentro del mapa visible y, además, lugares de todo el mundo (como al principio)
      const b0 = map.getBounds();
      const vb = `${b0.getWest().toFixed(5)},${b0.getNorth().toFixed(5)},${b0.getEast().toFixed(5)},${b0.getSouth().toFixed(5)}`;
      const base = `https://nominatim.openstreetmap.org/search?format=json&accept-language=es&q=${encodeURIComponent(q)}`;
      const get = async (url) => { const res = await fetch(url, { signal: ctl.signal }); if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); };
      const [rv, rg] = await Promise.allSettled([get(`${base}&limit=12&bounded=1&viewbox=${vb}`), get(`${base}&limit=12&viewbox=${vb}`)]);
      if (rv.status === 'rejected' && rg.status === 'rejected') throw rv.reason;
      const vis = rv.status === 'fulfilled' ? rv.value : [], glob = rg.status === 'fulfilled' ? rg.value : [];
      vis.forEach(it => { it._view = true; });
      const seen = new Set(vis.map(it => String(it.place_id)));
      data = vis.concat(glob.filter(it => !seen.has(String(it.place_id))));
    } finally { clearTimeout(tm); }
    if (seq !== searchSeq) return; // llegó una respuesta vieja
    const cat = catMatch(q);
    if (!data.length) {
      if (!cat) return info('Sin resultados. Probá con otro nombre o agregá la ciudad o el país.');
      box.innerHTML = ''; box.appendChild(catRow(cat)); lucide.createIcons(); box.classList.remove('hidden'); return;
    }
    box.innerHTML = '';
    if (cat) box.appendChild(catRow(cat));
    let sect = null; const anyView = data.some(x => x._view);
    data.forEach(item => {
      const want = item._view ? 'v' : 'g';
      if (want !== sect && anyView) {
        const hd = document.createElement('div'); hd.className = 'sh-head'; hd.innerHTML = '<span></span>';
        hd.firstChild.textContent = want === 'v' ? 'En el mapa visible' : 'En todo el mundo';
        box.appendChild(hd);
      }
      sect = want;
      const div = document.createElement('div');
      div.className = 'p-2.5 text-xs text-slate-200 hover:bg-slate-800 cursor-pointer border-b border-slate-800/50 flex items-center gap-2';
      div.innerHTML = `<i data-lucide="map-pin" class="w-4 h-4 text-amber-400 flex-shrink-0"></i><span class="truncate">${escapeHtml(item.display_name)}</span>`;
      div.onclick = () => {
        box.classList.add('hidden');
        const short = String(item.display_name).split(',')[0];
        addSearchHist({ kind: 'place', label: short, q: String(item.display_name).slice(0, 160), lat: +item.lat, lng: +item.lon });
        clearSearchField();   // el texto no queda "colgado" en el campo: queda en el historial
        showGotoMarker(+item.lat, +item.lon, short, { place: true, ask: true });
        map.flyTo([+item.lat, +item.lon], 16, { duration: 1.1 });
      };
      box.appendChild(div);
    });
    lucide.createIcons();
    box.classList.remove('hidden');
  } catch (e) {
    if (seq !== searchSeq) return;
    info('No se pudo conectar con el buscador (tardó demasiado o no hay señal). Probá de nuevo.');
  }
}

// ========== Búsqueda por rubro cerca (OpenStreetMap vía Overpass) ==========
const CAT_SEARCH = [
  { id: 'farm', label: 'Farmacias', one: 'Farmacia', tags: ['amenity=pharmacy'], kw: ['farmacia', 'farmacias'] },
  { id: 'fuel', label: 'Combustible', one: 'Estación de servicio', tags: ['amenity=fuel'], kw: ['nafta', 'combustible', 'estacion de servicio', 'estaciones de servicio', 'surtidor', 'gasolinera'] },
  { id: 'salud', label: 'Salud', one: 'Centro de salud', tags: ['amenity=hospital|clinic|doctors'], kw: ['hospital', 'hospitales', 'clinica', 'sanatorio', 'salita', 'centro de salud', 'guardia'] },
  { id: 'aloj', label: 'Alojamiento', one: 'Alojamiento', tags: ['tourism=hotel|hostel|guest_house|motel|chalet|apartment|camp_site'], kw: ['hotel', 'hoteles', 'hostel', 'alojamiento', 'hospedaje', 'cabanas', 'camping'] },
  { id: 'comida', label: 'Comida', one: 'Comida', tags: ['amenity=restaurant|cafe|fast_food|bar'], kw: ['restaurante', 'restaurantes', 'comer', 'parrilla', 'cafe', 'bar'] },
  { id: 'super', label: 'Almacén / Supermercado', one: 'Comercio', tags: ['shop=supermarket|convenience|general|greengrocer|bakery'], kw: ['supermercado', 'supermercados', 'almacen', 'autoservicio', 'panaderia'] },
  { id: 'ferre', label: 'Ferretería', one: 'Ferretería', tags: ['shop=hardware|doityourself|trade'], kw: ['ferreteria', 'ferreterias', 'corralon'] },
  { id: 'banco', label: 'Bancos / Cajeros', one: 'Banco / cajero', tags: ['amenity=bank|atm'], kw: ['banco', 'bancos', 'cajero', 'cajeros', 'atm'] },
  { id: 'taller', label: 'Taller / Gomería', one: 'Taller', tags: ['shop=car_repair|tyres|motorcycle|motorcycle_repair', 'craft=mechanic'], kw: ['taller', 'gomeria', 'mecanico', 'neumaticos', 'mecanica'] },
  { id: 'park', label: 'Estacionamientos', one: 'Estacionamiento', tags: ['amenity=parking|motorcycle_parking'], kw: ['estacionamiento', 'estacionamientos', 'playa de estacionamiento', 'cochera', 'cocheras', 'parking', 'garage'] },
  { id: 'seg', label: 'Policía / Bomberos', one: 'Policía / Bomberos', tags: ['amenity=police|fire_station'], kw: ['policia', 'comisaria', 'bomberos', 'bombero', 'cuartel de bomberos', 'destacamento'] },
  { id: 'vet', label: 'Veterinarias', one: 'Veterinaria', tags: ['amenity=veterinary'], kw: ['veterinaria', 'veterinarias', 'veterinario', 'veterinarios'] },
  { id: 'escr', label: 'Escribanías', one: 'Escribanía', tags: ['office=notary'], kw: ['escribania', 'escribanias', 'escribano', 'escribanos', 'notaria'] },
  { id: 'muni', label: 'Municipalidad', one: 'Municipalidad', tags: ['amenity=townhall'], kw: ['municipalidad', 'municipalidades', 'municipio', 'intendencia', 'comuna', 'ayuntamiento'] }
];
const noAccent = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
function catMatch(q) { const n = noAccent(q); if (!n) return null; return CAT_SEARCH.find(c => c.kw.indexOf(n) >= 0) || null; }
function catRow(cat) {
  const div = document.createElement('div');
  div.className = 'p-2.5 text-xs font-bold text-amber-300 cursor-pointer border-b border-slate-800/50 flex items-center gap-2';
  div.innerHTML = '<i data-lucide="map-pin" class="w-4 h-4 text-amber-400 flex-shrink-0"></i><span class="truncate"></span>';
  div.querySelector('span').textContent = 'Ver ' + cat.label.toLowerCase() + ' en el mapa visible';
  div.onclick = () => searchCategory(cat);
  return div;
}
function catChips() {
  const wrap = document.createElement('div');
  wrap.className = 'cat-chips';
  const t = document.createElement('div'); t.className = 'sh-head'; t.innerHTML = '<span>Buscar en el mapa visible</span>';
  wrap.appendChild(t);
  const row = document.createElement('div'); row.className = 'cat-row';
  CAT_SEARCH.forEach(c => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'cat-chip'; b.textContent = c.label;
    b.onclick = (e) => { e.stopPropagation(); searchCategory(c); };
    row.appendChild(b);
  });
  wrap.appendChild(row);
  return wrap;
}
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
// Términos que entiende Nominatim (respaldo cuando Overpass no responde)
const CAT_NOM = { park: ['parking'], farm: ['pharmacy'], fuel: ['fuel', 'gas station'], salud: ['hospital', 'clinic'], aloj: ['hotel', 'hostel', 'guest house', 'camp site'], comida: ['restaurant', 'cafe'], super: ['supermarket', 'convenience'], ferre: ['hardware'], banco: ['bank', 'atm'], taller: ['car repair', 'tyres'], seg: ['police', 'fire station'], vet: ['veterinary'], escr: ['notary'], muni: ['town hall'] };
async function fetchJsonTo(url, opts, ms) {
  const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, { ...opts, signal: ctl.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally { clearTimeout(tm); }
}
async function searchCategory(cat) {
  sizeSearchPanel();
  const box = document.getElementById('searchResults'); box.dataset.view = 'cat';   // v2-393: la X de esta lista vuelve a los rubros
  const info = (html) => { box.innerHTML = `<div class="p-3 text-xs text-slate-400 text-center">${html}</div>`; box.classList.remove('hidden'); };
  if (navigator.onLine === false) return info('Sin conexión: esta búsqueda necesita internet.');
  if (map.getZoom() < 11) return info('Acercá el mapa (zoom) a la zona donde querés buscar: la búsqueda se hace dentro de lo que ves.');
  const seq = ++searchSeq;
  info('<span class="srch-wait"><svg class="srch-glass" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 22h14M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/></svg><span>Buscando ' + escapeHtml(cat.label.toLowerCase()) + ' en el mapa visible…</span></span>');
  const b = map.getBounds(), ctr = map.getCenter();
  const bb = [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()].map(x => x.toFixed(5)).join(',');
  const parts = [];
  cat.tags.forEach(t => { const [k, v] = t.split('='); parts.push(`nwr["${k}"~"^(${v})$"](${bb});`); });
  const ql = `[out:json][timeout:15];(${parts.join('')});out center 120;`;
  let elements = null, via = '', lastErr = '';
  for (const ep of OVERPASS) {   // 1) Overpass (consulta por rubro exacta)
    try {
      const data = await fetchJsonTo(ep, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' }, body: 'data=' + encodeURIComponent(ql) }, 9000);
      if (data && Array.isArray(data.elements)) { elements = data.elements; break; }
      lastErr = 'respuesta vacía';
    } catch (e) { lastErr = String(e && e.message || e); }
    if (seq !== searchSeq) return;
  }
  if (elements === null) {   // 2) respaldo: buscador de lugares (Nominatim) limitado al mapa visible
    const vb = `${b.getWest().toFixed(5)},${b.getNorth().toFixed(5)},${b.getEast().toFixed(5)},${b.getSouth().toFixed(5)}`;
    const terms = CAT_NOM[cat.id] || [];
    try {
      const lists = await Promise.all(terms.map(t => fetchJsonTo(`https://nominatim.openstreetmap.org/search?format=json&accept-language=es&limit=40&bounded=1&viewbox=${vb}&q=${encodeURIComponent(t)}`, {}, 10000).catch(() => null)));
      if (lists.some(l => Array.isArray(l))) {
        elements = [];
        lists.forEach(l => (l || []).forEach(it => elements.push({ lat: +it.lat, lon: +it.lon, tags: { name: String(it.name || '').trim() || String(it.display_name || '').split(',')[0] } })));
        via = ' (por el buscador de lugares)';
      }
    } catch (e) { lastErr += ' / ' + String(e && e.message || e); }
  }
  if (seq !== searchSeq) return;
  const data = elements === null ? null : { elements };
  if (seq !== searchSeq) return;
  if (!data) return info('No se pudo consultar el mapa (sin señal o el servicio está ocupado). Probá de nuevo.<br><span class="text-[10px] text-slate-500">Detalle: ' + escapeHtml(lastErr || 'sin respuesta') + '</span>');
  const seen = {};
  const rows = (data.elements || []).map(e => {
    const lat = e.lat != null ? e.lat : (e.center && e.center.lat), lon = e.lon != null ? e.lon : (e.center && e.center.lon), tg = e.tags || {};
    if (lat == null || lon == null) return null;
    if (cat.id === 'park' && (tg.access === 'private' || tg.access === 'no')) return null;   // estacionamientos privados: no sirven
    const name = tg.name || tg.brand || tg.operator || '';
    const addr = [tg['addr:street'], tg['addr:housenumber']].filter(Boolean).join(' ');
    return { lat, lon, name: name || cat.one, named: !!name, addr, d: ctr.distanceTo(L.latLng(lat, lon)) };
  }).filter(r => { if (!r) return false; const k = r.lat.toFixed(4) + r.lon.toFixed(4) + r.name; if (seen[k]) return false; seen[k] = 1; return true; });
  rows.sort((x, y) => (x.d - y.d));
  if (!rows.length) return info('No hay ' + escapeHtml(cat.label.toLowerCase()) + ' cargados en OpenStreetMap dentro de esta zona. Probá alejando un poco el mapa.');
  box.innerHTML = '';
  const hd = document.createElement('div'); hd.className = 'sh-head';
  hd.innerHTML = '<span></span>'; hd.firstChild.textContent = cat.label + ' · ' + rows.length + (rows.length >= 120 ? '+' : '') + ' en la zona' + via + ' · cercanos al centro del mapa';
  box.appendChild(hd);
  rows.slice(0, 40).forEach(r => {
    const div = document.createElement('div');
    div.className = 'sh-row';
    div.innerHTML = '<i data-lucide="map-pin" class="w-4 h-4 text-amber-400 flex-shrink-0"></i><span class="sh-txt"><b></b><small></small></span>';
    div.querySelector('b').textContent = r.name;
    div.querySelector('small').textContent = (r.addr ? r.addr + ' · ' : '') + 'a ' + fmtLenShort(r.d) + ' del centro';
    div.onclick = () => {
      box.classList.add('hidden');
      showGotoMarker(r.lat, r.lon, r.name, { place: true, ask: true });
      map.flyTo([r.lat, r.lon], 17, { duration: 1.1 });
    };
    box.appendChild(div);
  });
  lucide.createIcons();
  box.classList.remove('hidden');
}

