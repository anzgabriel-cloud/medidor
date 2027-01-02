window.MV = window.MV || {}; window.MV.buscar = '2026.12.25-v2-527';   // versión: debe coincidir con app.js (se controla al iniciar)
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
  si.value = ''; searchSeq++; setTyping(false);
  document.getElementById('clearSearchBtn').classList.add('hidden');
  document.getElementById('pasteSearchBtn').classList.remove('hidden');
  si.blur();
}
function goSearchHist(h) {
  document.getElementById('searchInput').blur(); clearSearchField(); closeSearchCard();
  addSearchHist(h);   // vuelve al principio de la lista
  if (h.kind === 'place') showGotoMarker(h.lat, h.lng, h.label, { place: true, ask: true });
  else showGotoMarker(h.lat, h.lng, h.label);
  map.flyTo([h.lat, h.lng], h.kind === 'place' ? 16 : 17, { duration: 1.1 });
}
// v2-416: una sola tarjeta. Arriba (fijo): pestañas y rubros; en el medio el campo; abajo la lista (historial o resultados)
function setSrCats(node) { const c = document.getElementById('srCats'); if (!c) return; c.innerHTML = ''; if (node) c.appendChild(node); }
function renderSrTop() { const t = document.getElementById('srTop'); if (t && !t.firstChild) { t.appendChild(searchTabs()); try { lucide.createIcons(); } catch (e) {} } }
function setTyping(on) { document.body.classList.toggle('sr-typing', !!on); }   // escribiendo: se esconden los rubros para dejar lugar al teclado
function closeSearchCard() { if (document.body.classList.contains('search-open')) { const tp = document.getElementById('tpSearch'); if (tp) tp.click(); } }
function showSearchHist() {
  sizeSearchPanel();
  const box = document.getElementById('searchResults'); box.dataset.view = '';
  const a = loadSearchHist();
  box.innerHTML = '';
  setTyping(false); renderSrTop(); setSrCats(catChips());   // v2-416: pestañas y rubros arriba (fijos); acá abajo solo el historial
  const head = document.createElement('div');
  head.className = 'sh-head';
  const t = document.createElement('span'); t.textContent = 'Búsquedas recientes';
  const clr = document.createElement('button'); clr.type = 'button'; clr.className = 'sh-clear'; clr.innerHTML = '<i data-lucide="trash-2" class="w-3.5 h-3.5"></i><span>Borrar historial</span>';
  clr.onclick = (e) => { e.stopPropagation(); saveSearchHist([]); showSearchHist(); };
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
let srAdj = -4, srLugTries = 0;   // v2-423: ajuste (px) para que el centro de «Lugares» coincida con el de la lupa; se mide y se corrige solo
function sizeSearchPanel() {
  try {
    const st = document.getElementById('stripBottom'), hd = document.querySelector('header');
    if (!st || !hd) return;
    // v2-417: la tarjeta nace a la altura de la lupa y crece hacia abajo; lo que se achica es la parte de abajo cuando sale el teclado
    const pan = +document.body.dataset.pan || 0;   // desplazamiento que Safari le hace a la pantalla al abrir el teclado (se compensa abajo)
    const tp = document.getElementById('tpSearch'), top = Math.round((tp ? tp.getBoundingClientRect().top : 200) - pan + srAdj);
    const vv = window.visualViewport, vb = (vv ? vv.offsetTop + vv.height : window.innerHeight) - pan;
    const h = Math.max(170, Math.floor(vb - top - 12));   // v2-419: la tarjeta ocupa todo el alto hasta abajo; solo el teclado la achica
    document.documentElement.style.setProperty('--sr-top', top + 'px');
    document.documentElement.style.setProperty('--sr-max', h + 'px');
    if (document.body.classList.contains('search-open') && srLugTries < 6) requestAnimationFrame(() => {   // v2-423: medir y corregir hasta que la diferencia sea < 0,5 px
      try {
        const lb = document.querySelector('#srTop button'), t2 = document.getElementById('tpSearch');
        if (!lb || !t2) return;
        const l = lb.getBoundingClientRect(), r = t2.getBoundingClientRect();
        if (l.height < 8) { srLugTries++; return sizeSearchPanel(); }
        const diff = (l.top + l.height / 2) - (r.top + r.height / 2);
        if (Math.abs(diff) > 0.5) { srAdj -= diff; srLugTries++; sizeSearchPanel(); } else srLugTries = 0;
      } catch (e) {}
    });
  } catch (e) {}
}
window.addEventListener('resize', sizeSearchPanel);
if (window.visualViewport) { window.visualViewport.addEventListener('resize', sizeSearchPanel); window.visualViewport.addEventListener('scroll', sizeSearchPanel); }

/* v2-453: «Neuquén capital», «Neuquén ciudad», «ciudad de Neuquén»… En OpenStreetMap la ciudad se llama «Neuquén» a secas y el buscador exige que coincidan todas
   las palabras: con «capital» encontraba calles llamadas Neuquén en los departamentos Capital de otras provincias. Se saca esa palabra y se pide solo ciudades. */
function cityQuery(q) {
  const t = String(q).trim().replace(/\s+/g, ' ');
  if (/^capital federal$/i.test(t)) return 'Buenos Aires';
  const m = t.match(/^(.{2,}?),? (?:capital|ciudad|localidad|pueblo)$/i) || t.match(/^(?:la )?(?:ciudad|capital|localidad|pueblo) (?:de )?(.{2,})$/i);
  return m ? m[1].trim() : '';
}
/** v2-473: todos los nombres que el lugar tiene en OpenStreetMap (el que se muestra, el oficial, el local, los de otros idiomas): «London», «Londres» y «Londra» son la misma ciudad */
function placeNames(it) {
  const out = [String(it.display_name).split(',')[0]], nd = it.namedetails || {};
  Object.keys(nd).forEach(k => { if (/^(name|official_name|alt_name|short_name|loc_name|int_name)(:|$)/.test(k)) String(nd[k]).split(';').forEach(n => { if (n.trim()) out.push(n); }); });
  return out;
}
function isCityNamed(it, name) {
  const b = normTxt(name);
  return isTownAsked(it, name) || placeNames(it).some(n => { const a = normTxt(n); return /^(ciudad|municipio)\b/.test(a) && a.endsWith(' de ' + b); });
}
/** v2-462: ¿es la población que se escribió? Compara sin tildes y sin el «Paraje», «Colonia»… que muchas llevan delante en OpenStreetMap («guatambu misiones» = «Paraje Guatambú») */
function isTownAsked(it, q) {
  const cut = (t) => normTxt(t).replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/^(paraje|barrio|colonia|villa|puerto|pueblo|municipio|ciudad|localidad|comuna|caserio|aldea|distrito)( de)? (?=\S)/, '');
  const b = cut(q);
  return placeNames(it).some(n => { const a = cut(n); return !!a && (b === a || b.startsWith(a + ' ')); });
}
/** v2-473: poblaciones de cualquier tamaño (no países, provincias ni departamentos, ni calles o comercios) */
const TOWN_TYPES = ['city', 'town', 'village', 'hamlet', 'municipality', 'suburb', 'neighbourhood', 'quarter', 'borough', 'city_district', 'district', 'isolated_dwelling', 'locality', 'croft'];
const isTown = (it) => TOWN_TYPES.includes(it.addresstype) && /^(place|boundary)$/.test(it.class || 'place');
/** v2-473: país donde se está (código de dos letras). Se consulta una vez y se recuerda; se vuelve a consultar al alejarse más de 30 km.
    Sin respuesta: el último conocido y, si nunca hubo, Argentina. La ubicación se envía redondeada (≈1 km). */
const HOME_CC_KEY = 'medidor_pais';
async function originCountry(ll, get) {
  let c = null; try { c = JSON.parse(localStorage.getItem(HOME_CC_KEY) || 'null'); } catch (e) {}
  const ok = c && /^[a-z]{2}$/.test(c.cc) && isFinite(c.lat) && isFinite(c.lng);
  if (ok && ll.distanceTo(L.latLng(c.lat, c.lng)) < 30000) return c.cc;
  try {
    const p = ll.wrap(), r = await get(`https://nominatim.openstreetmap.org/reverse?format=json&zoom=3&lat=${p.lat.toFixed(2)}&lon=${p.lng.toFixed(2)}`);
    const cc = r && r.address && r.address.country_code;
    if (/^[a-z]{2}$/.test(cc || '')) { try { localStorage.setItem(HOME_CC_KEY, JSON.stringify({ cc, lat: +p.lat.toFixed(2), lng: +p.lng.toFixed(2) })); } catch (e) {} return cc; }
  } catch (e) {}
  return ok ? c.cc : 'ar';
}
/** Recuadro de unos 500 km alrededor de un punto, para que el buscador dé preferencia a lo cercano */
function nearBox(ll) {
  const p = ll.wrap(), lon = (v) => Math.max(-180, Math.min(180, v)).toFixed(3), lat = (v) => Math.max(-89, Math.min(89, v)).toFixed(3);
  return `${lon(p.lng - 6)},${lat(p.lat + 5)},${lon(p.lng + 6)},${lat(p.lat - 5)}`;
}
/** Qué es cada resultado (para no confundir la provincia, la ciudad y una calle con el mismo nombre) */
const PLACE_KIND = { country: 'País', state: 'Provincia', state_district: 'Departamento', county: 'Departamento', municipality: 'Municipio', city: 'Ciudad', town: 'Localidad', village: 'Pueblo', hamlet: 'Paraje', city_district: 'Distrito', district: 'Distrito', borough: 'Distrito', province: 'Provincia', region: 'Región', locality: 'Paraje', isolated_dwelling: 'Paraje', suburb: 'Barrio', neighbourhood: 'Barrio', quarter: 'Barrio', road: 'Calle', residential: 'Calle' };
function placeKind(it) {
  const k = PLACE_KIND[it.addresstype] || '';
  return it.addresstype === 'state' && !/argentina\s*$/i.test(String(it.display_name)) ? 'Estado o región' : k;
}
async function doSearch(q) {
  sizeSearchPanel();
  const box = document.getElementById('searchResults'); box.dataset.view = '';
  const here = noAccent(q).length >= 3 ? catRow(catMatch(q) || textCat(q)) : null;   // v2-497: siempre a mano, buscar lo escrito solo en el mapa visible
  const info = (html) => { box.innerHTML = `<div class="p-3 text-xs text-slate-400 text-center">${html}</div>`; if (here && navigator.onLine !== false) { box.prepend(here); try { lucide.createIcons(); } catch (e) {} } box.classList.remove('hidden'); };
  const pc = parseSearchCoords(q);
  if (pc) { showCoordResult(pc); return; }
  if (navigator.onLine === false) return info('Sin conexión: la búsqueda de lugares necesita internet.');
  const seq = ++searchSeq;
  info('<span class="srch-wait"><svg class="srch-glass" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 22h14M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/></svg><span>Buscando…</span></span>');
  try {
    const og = await searchOrigin();   // v2-415: distancias desde tu ubicación (v2-473: también decide qué se busca primero)
    if (seq !== searchSeq) return;
    const ctl = new AbortController();
    const tm = setTimeout(() => ctl.abort(), 14000);
    let data;
    try {
      // v2-473: el mismo criterio en todo el mundo. OpenStreetMap devuelve lo que considera más importante y se guarda los lugares chicos, así que se pide por partes:
      //   1) lo que está en el mapa visible · 2) el mundo, con preferencia por lo cercano · 3) poblaciones del país donde estás · 4) poblaciones cercanas aunque sean de otro país
      const b0 = map.getBounds();
      const vb = `${b0.getWest().toFixed(5)},${b0.getNorth().toFixed(5)},${b0.getEast().toFixed(5)},${b0.getSouth().toFixed(5)}`, nb = nearBox(og.ll);
      const get = async (url) => { const res = await fetch(url, { signal: ctl.signal }); if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); };
      const cq = cityQuery(q), town = cq || q;
      const ask = (text, extra) => get(`https://nominatim.openstreetmap.org/search?format=json&accept-language=es&namedetails=1&q=${encodeURIComponent(text)}&${extra}`);
      const val = (r) => (r.status === 'fulfilled' && Array.isArray(r.value)) ? r.value : [];
      const getView = () => ask(q, `limit=12&bounded=1&viewbox=${vb}`);
      let [rv, rg] = await Promise.allSettled([cq ? ask(cq, `featureType=city&limit=20&viewbox=${nb}`) : getView(), ask(q, `limit=20&viewbox=${nb}`)]);
      if (seq !== searchSeq) return;
      if (cq && !val(rv).some(it => isCityNamed(it, cq))) [rv] = await Promise.allSettled([getView()]);   // no hay ninguna ciudad con ese nombre («Ciudad Deportiva»): sigue la búsqueda común
      if (rv.status === 'rejected' && rg.status === 'rejected') throw rv.reason;
      const cc = await originCountry(og.ll, get);
      if (seq !== searchSeq) return;
      const [rc, rn] = await Promise.allSettled([ask(town, `featureType=settlement&countrycodes=${cc}&limit=40&viewbox=${nb}`), ask(town, `featureType=settlement&limit=40&viewbox=${nb}`)]);   // si fallan, queda la búsqueda común
      const seen = new Set();
      data = val(rv).concat(val(rg), val(rc), val(rn)).filter(it => { const k = it.osm_type ? it.osm_type + it.osm_id : String(it.place_id); if (seen.has(k)) return false; seen.add(k); return true; });
      data.forEach(it => { it._city = isTown(it) && (isTownAsked(it, town) || (!!cq && isCityNamed(it, cq))); });
    } finally { clearTimeout(tm); }
    if (seq !== searchSeq) return; // llegó una respuesta vieja
    if (!data.length) return info('Sin resultados por nombre. Probá en el mapa visible, con otro nombre o agregando la ciudad o el país.');
    box.innerHTML = '';
    if (here) box.appendChild(here);
    // v2-428: una sola lista ordenada del más cercano al más lejano respecto de tu ubicación (antes: primero el mapa visible y después el mundo)
    data.forEach(it => { it._d = og.ll.distanceTo(L.latLng(+it.lat, +it.lon)); });
    data.sort((x, y) => (y._city ? 1 : 0) - (x._city ? 1 : 0) || x._d - y._d);   // primero las poblaciones con ese nombre, de cualquier país; después el resto (calles, comercios, provincias, nombres parecidos). Cada grupo, por distancia
    data.forEach(item => {
      const div = document.createElement('div');
      div.className = 'sh-row res-row';
      const parts = String(item.display_name).split(','), nm = parts[0].trim() || String(item.display_name), rest = parts.slice(1).join(',').trim();
      div.innerHTML = '<span class="res-ic"><i data-lucide="map-pin"></i></span><span class="sh-txt"><b></b><small></small></span>' + (og.me ? '<span class="res-d">' + resDistHtml(resDist(og, +item.lat, +item.lon)) + '</span>' : '');
      div.querySelector('b').textContent = nm; div.querySelector('small').textContent = [placeKind(item), rest].filter(Boolean).join(' · ') || 'Lugar';
      div.onclick = () => {
        const short = String(item.display_name).split(',')[0];
        addSearchHist({ kind: 'place', label: short, q: String(item.display_name).slice(0, 160), lat: +item.lat, lng: +item.lon });
        clearSearchField();   // el texto no queda "colgado" en el campo: queda en el historial
        closeSearchCard();    // v2-416: al elegir un lugar se cierra la tarjeta y se ve el mapa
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
  { id: 'seg', label: 'Policía', one: 'Policía', tags: ['amenity=police'], kw: ['policia', 'comisaria', 'destacamento', 'destacamento policial'] },
  { id: 'bomb', label: 'Bomberos', one: 'Bomberos', tags: ['amenity=fire_station'], kw: ['bomberos', 'bombero', 'cuartel de bomberos', 'bomberos voluntarios'] },
  // v2-527: Defensa Civil y Entes públicos se buscan también por nombre, porque en el mapa no siempre están cargados con su tipo
  { id: 'defc', label: 'Defensa Civil', one: 'Defensa Civil', tags: ['emergency=disaster_response|ses_station', 'government=emergency'], name: '(defensa|protecci[oóÓ]n) civil', kw: ['defensa civil', 'proteccion civil'] },
  { id: 'ente', label: 'Entes públicos', one: 'Ente público', tags: ['office=government', 'amenity=public_building|courthouse'], name: '^(anses|afip|arca|pami|senasa|inta|inti|renaper|vialidad (nacional|provincial)|registro (civil|de las personas)|direcci[oóÓ]n (general|provincial) de rentas)( |$)', kw: ['ente publico', 'entes publicos', 'oficina publica', 'oficinas publicas', 'organismo publico', 'organismos publicos', 'edificio publico', 'gobierno'] },
  { id: 'vet', label: 'Veterinarias', one: 'Veterinaria', tags: ['amenity=veterinary'], kw: ['veterinaria', 'veterinarias', 'veterinario', 'veterinarios'] },
  { id: 'escr', label: 'Escribanías', one: 'Escribanía', tags: ['office=notary'], kw: ['escribania', 'escribanias', 'escribano', 'escribanos', 'notaria'] },
  { id: 'muni', label: 'Municipalidad', one: 'Municipalidad', tags: ['amenity=townhall'], kw: ['municipalidad', 'municipalidades', 'municipio', 'intendencia', 'comuna', 'ayuntamiento'] }
];
const noAccent = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
/** Palabras clave sin artículos ni plurales: «estaciones de tren» = «estación de tren» */
const kwNorm = (s) => noAccent(s).split(' ').filter(w => w && !/^(de|del|la|el|los|las|un|una|y)$/.test(w)).map(w => w.length > 4 && /[^aeiou]es$/.test(w) ? w.slice(0, -2) : w.length > 3 && /s$/.test(w) ? w.slice(0, -1) : w).join(' ');
const kwFind = (list, q) => { const n = kwNorm(q); return n ? list.find(c => c.kw.some(k => kwNorm(k) === n)) || null : null; };
function catMatch(q) { return kwFind(CAT_SEARCH, q); }
// v2-497: tipos de lugar que no tienen botón de rubro, pero se entienden al escribirlos (qué es en español -> cómo está cargado en OpenStreetMap)
const TEXT_KINDS = [
  ['Aeropuerto', 'aeroway=aerodrome|airstrip', 'aeropuerto,aerodromo,aeroparque,pista de aterrizaje,aeroclub'], ['Helipuerto', 'aeroway=helipad|heliport', 'helipuerto'],
  ['Estación de tren', 'railway=station|halt', 'estacion de tren,tren,trenes,ferrocarril,estacion de ferrocarril,estacion ferroviaria,estacion de trenes'], ['Estación de subte', 'station=subway', 'subte,estacion de subte,metro'],
  ['Terminal de ómnibus', 'amenity=bus_station', 'omnibus,terminal de omnibus,terminal,colectivo,micro,estacion de omnibus,estacion de autobuses,estacion de micros,terminal de micros,terminal de colectivos,bus,buses,autobus'], ['Parada de colectivo', 'highway=bus_stop', 'parada,parada de colectivo,parada de omnibus,parada de bus,parada de micro'],
  ['Taxi / remís', 'amenity=taxi', 'taxi,remis,parada de taxi,remiseria'], ['Puerto / muelle', 'man_made=pier;amenity=ferry_terminal;leisure=marina;industrial=port', 'puerto,muelle,embarcadero,ferry,marina'], ['Peaje', 'barrier=toll_booth', 'peaje'], ['Aduana / paso fronterizo', 'barrier=border_control;government=customs', 'aduana,paso fronterizo,frontera,migraciones'],
  ['Escuela', 'amenity=school|kindergarten|college', 'escuela,colegio,jardin de infantes,secundario'], ['Universidad', 'amenity=university', 'universidad,facultad'], ['Templo', 'amenity=place_of_worship', 'iglesia,templo,capilla,parroquia,catedral'], ['Cementerio', 'landuse=cemetery;amenity=grave_yard', 'cementerio'],
  ['Parque / plaza', 'leisure=park|playground;place=square', 'plaza,parque,plazoleta,juegos infantiles'], ['Baño público', 'amenity=toilets', 'bano,bano publico,sanitarios'], ['Agua potable', 'amenity=drinking_water', 'agua potable,agua,canilla'], ['Correo', 'amenity=post_office', 'correo,correo argentino,oficina de correo'],
  ['Museo', 'tourism=museum', 'museo'], ['Mirador', 'tourism=viewpoint', 'mirador'], ['Información turística', 'tourism=information', 'informacion turistica,oficina de turismo,turismo'], ['Biblioteca', 'amenity=library', 'biblioteca'], ['Cine / teatro', 'amenity=cinema|theatre', 'cine,teatro'], ['Casino', 'amenity=casino', 'casino'], ['Juzgado', 'amenity=courthouse', 'juzgado,tribunales,tribunal'], ['Consulado', 'office=diplomatic', 'consulado,embajada'],
  ['Kiosco', 'shop=kiosk|newsagent', 'kiosco,quiosco'], ['Librería', 'shop=books|stationery', 'libreria'], ['Carnicería', 'shop=butcher', 'carniceria'], ['Heladería', 'amenity=ice_cream;shop=ice_cream', 'heladeria'], ['Shopping', 'shop=mall|department_store', 'shopping,centro comercial'], ['Ropa', 'shop=clothes', 'ropa,indumentaria'], ['Óptica', 'shop=optician', 'optica'], ['Bicicletería', 'shop=bicycle', 'bicicleteria,bicicletas'], ['Vivero', 'shop=garden_centre;landuse=plant_nursery', 'vivero'], ['Aserradero', 'craft=sawmill;industrial=sawmill', 'aserradero'],
  ['Peluquería', 'shop=hairdresser', 'peluqueria,barberia'], ['Lavadero de autos', 'amenity=car_wash', 'lavadero,lavadero de autos'], ['Lavandería', 'shop=laundry|dry_cleaning', 'lavanderia,laverap,tintoreria'], ['Cargador eléctrico', 'amenity=charging_station', 'cargador,cargador electrico,carga electrica'], ['Alquiler de autos', 'amenity=car_rental', 'alquiler de autos,rentacar,rent a car'], ['Concesionaria', 'shop=car', 'concesionaria,agencia de autos'], ['Repuestos', 'shop=car_parts', 'repuestos,repuestos de autos'], ['Inmobiliaria', 'office=estate_agent', 'inmobiliaria'], ['Dentista', 'amenity=dentist', 'dentista,odontologo'], ['Laboratorio', 'healthcare=laboratory', 'laboratorio,analisis clinicos'],
  ['Gimnasio', 'leisure=fitness_centre', 'gimnasio'], ['Club / polideportivo', 'leisure=sports_centre|stadium', 'club,polideportivo,estadio'], ['Cancha', 'leisure=pitch', 'cancha,cancha de futbol'], ['Pileta', 'leisure=swimming_pool|water_park', 'pileta,natatorio,piscina'],
  ['Cascada', 'waterway=waterfall', 'cascada,salto de agua'], ['Refugio', 'tourism=alpine_hut|wilderness_hut;amenity=shelter', 'refugio'], ['Cerro', 'natural=peak|volcano', 'cerro,volcan,pico,cumbre'], ['Playa', 'natural=beach', 'playa,balneario'], ['Vertiente', 'natural=spring', 'vertiente,manantial'], ['Vado', 'ford=yes', 'vado']
].map(k => ({ one: k[0], tags: k[1].split(';'), kw: k[2].split(',') }));
/** Búsqueda de un texto cualquiera dentro del mapa visible: por tipo de lugar (si se reconoce) y por nombre, con o sin acentos */
function textCat(q) {
  const t = String(q).trim().slice(0, 60), k = kwFind(TEXT_KINDS, t), V = { a: '[aáàâãÁ]', e: '[eéèêÉ]', i: '[iíìîÍ]', o: '[oóòôõÓ]', u: '[uúùûüÚ]', n: '[nñÑ]' };
  const re = noAccent(t).split('').map(c => V[c] || (c === ' ' ? '.{1,3}' : c)).join('');
  return { id: 'txt', label: '«' + t + '»', one: k ? k.one : 'Lugar', tags: k ? k.tags : [], name: re, text: t, typed: !!k };
}
// ----- v2-415: rubros con ícono, orden por uso, pestañas y distancia desde tu ubicación -----
/** v2-426: Estacionamientos = círculo con la «E» (dibujada con el mismo trazo que los íconos lucide); los demás rubros usan su ícono lucide */
const E_ICON = '<svg class="e-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M15.5 7.5H9.5v9h6M9.5 12h4.5"/></svg>';
/** Defensa Civil: su emblema, un triángulo dentro de un círculo */
const DC_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 6.5l5 8.7H7z"/></svg>';
function catIconHtml(id) { return id === 'park' ? E_ICON : id === 'defc' ? DC_ICON : '<i data-lucide="' + (CAT_ICON[id] || 'map-pin') + '"></i>'; }
const CAT_ICON = { farm: 'pill', fuel: 'fuel', salud: 'heart-pulse', aloj: 'bed-double', comida: 'utensils', super: 'shopping-basket', ferre: 'hammer', banco: 'landmark', taller: 'wrench', park: 'square-parking', seg: 'shield', bomb: 'flame', ente: 'file-text', vet: 'paw-print', escr: 'stamp', muni: 'building-2' };
const CAT_SHORT = { farm: 'Farmacias', fuel: 'Combustible', salud: 'Salud', aloj: 'Alojamiento', comida: 'Comida', super: 'Almacén', ferre: 'Ferretería', banco: 'Bancos', taller: 'Taller', park: 'Estaciona\u00ADmientos', seg: 'Policía', bomb: 'Bomberos', defc: 'Defensa Civil', ente: 'Entes públicos', vet: 'Veterinarias', escr: 'Escribanías', muni: 'Municipa\u00ADlidad' };
const CAT_DEFAULT_ORDER = ['fuel', 'farm', 'park', 'aloj', 'comida', 'super', 'salud', 'banco', 'taller', 'ferre', 'seg', 'bomb', 'defc', 'muni', 'ente', 'vet', 'escr'];
const CAT_USE_KEY = 'medidor_cat_use', CAT_VISIBLE = 8;
let catExpanded = false;
function catUse() { try { const o = JSON.parse(localStorage.getItem(CAT_USE_KEY) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; } }
function bumpCatUse(id) { try { const o = catUse(); o[id] = (o[id] || 0) + 1; localStorage.setItem(CAT_USE_KEY, JSON.stringify(o)); } catch (e) {} }
/** Los rubros que más usás van primero; sin uso, el orden de fábrica */
function catOrder() {
  const u = catUse(), rank = (c) => { const i = CAT_DEFAULT_ORDER.indexOf(c.id); return i < 0 ? 99 : i; };
  return CAT_SEARCH.slice().sort((a, b) => ((u[b.id] || 0) - (u[a.id] || 0)) || (rank(a) - rank(b)));
}
const ARROW_SVG = (deg) => '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" style="transform:rotate(' + Math.round(deg) + 'deg)"><path d="M12 2.5l6.5 17-6.5-4-6.5 4z" fill="currentColor"/></svg>';
/** Desde dónde se miden las distancias: tu ubicación (GPS) y, si no hay, el centro del mapa */
function searchOriginNow() {
  try { if (userLocMarker) return { ll: userLocMarker.getLatLng(), me: true }; } catch (e) {}
  return { ll: map.getCenter(), me: false };
}
async function searchOrigin() {
  const now = searchOriginNow();
  if (now.me || !navigator.geolocation) return now;
  try {   // sin ubicación todavía: si el permiso ya está dado, se pide una vez (rápido)
    const st = navigator.permissions && navigator.permissions.query ? await navigator.permissions.query({ name: 'geolocation' }) : null;
    if (st && st.state === 'granted') {
      await new Promise((res) => navigator.geolocation.getCurrentPosition((pos) => { try { updateUserLocation(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy); } catch (e) {} res(); }, () => res(), { enableHighAccuracy: false, timeout: 3000, maximumAge: 120000 }));
    }
  } catch (e) {}
  return searchOriginNow();
}
function resDist(og, lat, lon) {
  const to = L.latLng(lat, lon), d = og.ll.distanceTo(to), brg = trueBearing(og.ll, to);
  return { d, brg, txt: d < 1000 ? Math.round(d) + ' m' : d < 10000 ? (d / 1000).toFixed(2).replace('.', ',') + ' km' : d < 100000 ? (d / 1000).toFixed(1).replace('.', ',') + ' km' : Math.round(d / 1000).toLocaleString('es-AR') + ' km', card: bearingCardinal(brg) };
}
function resDistHtml(r) { return '<span class="rd-n">' + escapeHtml(r.txt) + '</span><span class="rd-b">' + ARROW_SVG(r.brg) + '<em>' + escapeHtml(r.card) + '</em></span>'; }

function catRow(cat) {
  const div = document.createElement('div');
  div.className = 'sh-row res-row';
  div.innerHTML = '<span class="res-ic">' + catIconHtml(cat.id) + '</span><span class="sh-txt"><b></b><small>Solo en el mapa visible</small></span><i data-lucide="chevron-right" class="w-4 h-4 text-slate-400 flex-shrink-0"></i>';
  div.querySelector('b').textContent = cat.id === 'txt' ? 'Buscar ' + cat.label : 'Ver ' + cat.label.toLowerCase();
  div.classList.add('res-here');
  div.onclick = () => { const si = document.getElementById('searchInput'); if (si) si.blur(); setTyping(false); searchCategory(cat); };
  return div;
}
/** Pestañas: Lugares (esta pantalla) · Mediciones (las listas de mediciones) */
function searchTabs() {
  const w = document.createElement('div'); w.className = 'srch-top';
  w.innerHTML = '<div class="srch-tab on"><i data-lucide="map-pin"></i><span>Lugares</span></div><button type="button" class="srch-tab"><span class="fe-ic"><i data-lucide="folder"></i></span><span>Mediciones</span></button>';
  w.children[1].onclick = (e) => { e.stopPropagation(); if (typeof window.reopenFolder === 'function') window.reopenFolder(); };
  return w;
}
function catTile(c) {
  const b = document.createElement('button'); b.type = 'button'; b.className = 'cat-tile';
  b.innerHTML = '' + catIconHtml(c.id) + '<span></span>';
  b.querySelector('span').textContent = CAT_SHORT[c.id] || c.label;
  b.onclick = (e) => { e.stopPropagation(); searchCategory(c); };
  return b;
}
function catChips() {
  const wrap = document.createElement('div');
  wrap.className = 'cat-chips';
  const t = document.createElement('div'); t.className = 'sh-head'; t.innerHTML = '<span>Servicios cerca · en el mapa visible</span>';
  wrap.appendChild(t);
  const grid = document.createElement('div'); grid.className = 'cat-grid';
  const list = catOrder();
  (catExpanded ? list : list.slice(0, CAT_VISIBLE)).forEach(c => grid.appendChild(catTile(c)));
  const more = document.createElement('button'); more.type = 'button'; more.className = 'cat-tile cat-more';
  more.innerHTML = '<i data-lucide="' + (catExpanded ? 'chevron-up' : 'ellipsis') + '"></i><span>' + (catExpanded ? 'Menos' : 'Más rubros') + '</span>';
  more.onclick = (e) => { e.stopPropagation(); catExpanded = !catExpanded; showSearchHist(); };
  grid.appendChild(more);
  wrap.appendChild(grid);
  return wrap;
}
/** Rubro elegido: una sola línea; tocarla vuelve a los rubros para cambiar */
function catStrip(active) {
  const b = document.createElement('button'); b.type = 'button'; b.className = 'cat-sel';
  b.innerHTML = '' + catIconHtml(active.id) + '<span class="cs-t"></span><span class="cs-c">' + (active.id === 'txt' ? 'Ver rubros' : 'Cambiar rubro') + '</span><i data-lucide="chevron-down"></i>';
  b.querySelector('.cs-t').textContent = (CAT_SHORT[active.id] || active.label).replace(/\u00AD/g, '');
  b.onclick = (e) => { e.stopPropagation(); showSearchHist(); };
  return b;
}
function centerCatStrip(box) { try { const s = box.querySelector('.cat-strip'), on = s && s.querySelector('.on'); if (on) s.scrollLeft = Math.max(0, on.offsetLeft - 24); } catch (e) {} }
// Pines de «Ver todos en el mapa» (v2-422: se recorren con ‹ › en un panel abajo; el marcado es el que valen Ruta / Navegar / Guardar POI)
let catPins = null, catList = [], catIdx = -1, catCur = null, catPanel = null;
function catPinIcon(cat, sel) { return L.divIcon({ className: '', html: '<div class="cat-pin' + (sel ? ' sel' : '') + '">' + catIconHtml(cat.id) + '</div>', iconSize: sel ? [44, 44] : [30, 30], iconAnchor: sel ? [22, 22] : [15, 15] }); }
function clearCatPins() {
  if (catPins) { map.removeLayer(catPins); catPins = null; }
  catList = []; catIdx = -1; catCur = null;
  if (catPanel) { catPanel.remove(); catPanel = null; }
  document.body.classList.remove('cat-browsing');
}
function catPanelBox() {
  if (catPanel) return catPanel;
  const el = document.createElement('div'); el.id = 'catPinPanel';
  el.innerHTML = '<div class="cp-top"><span class="cp-ic"></span><b class="cp-ttl"></b><button type="button" class="cp-x" aria-label="Quitar los pines">' + '<i data-lucide="x"></i></button></div>'
    + '<div class="cp-nav"><button type="button" class="cp-ar" data-d="-1" aria-label="Pin anterior"><i data-lucide="chevron-left"></i></button>'
    + '<div class="cp-nm"><b></b><small></small><div class="cp-dd"></div></div>'
    + '<button type="button" class="cp-ar" data-d="1" aria-label="Pin siguiente"><i data-lucide="chevron-right"></i></button></div>'
    + '<div class="cp-acts"><button type="button" class="cp-go" data-a="route">' + ROUTE_ICON + '<span>Ruta</span></button>'
    + '<button type="button" class="cp-go" data-a="nav"><i data-lucide="navigation"></i><span>Navegar</span></button>'
    + '<button type="button" class="cp-go main" data-a="poi"><i data-lucide="map-pin"></i><span>Guardar POI</span></button></div>';
  document.body.appendChild(el); catPanel = el;
  el.addEventListener('click', (e) => e.stopPropagation());
  el.querySelector('.cp-x').onclick = () => clearCatPins();
  el.querySelectorAll('.cp-ar').forEach(bt => bt.onclick = () => selectCatPin((catIdx + (+bt.dataset.d) + catList.length) % catList.length, true));
  el.querySelectorAll('.cp-go').forEach(bt => bt.onclick = () => {
    const it = catList[catIdx]; if (!it) return;
    const name = it.r.name, ll = L.latLng(it.r.lat, it.r.lon);
    if (bt.dataset.a === 'route') openRouteApp(ll.lat, ll.lng, name);
    else if (bt.dataset.a === 'nav') { clearCatPins(); startNavToPoi({ id: 'goto:tmp', name, lat: ll.lat, lng: ll.lng, color: POI_DEFAULT_COLOR }); }
    else { clearCatPins(); placePoiHere(ll, name); }
  });
  return el;
}
function selectCatPin(i, pan) {
  const it = catList[i]; if (!it || !catCur) return;
  const prev = catList[catIdx];
  if (prev) { prev.m.setIcon(catPinIcon(catCur, false)); prev.m.setZIndexOffset(900); try { prev.m.unbindTooltip(); prev.m.bindTooltip(escapeHtml(prev.r.name), { direction: 'top', offset: [0, -16], className: 'poi-label' }); } catch (e) {} }
  catIdx = i;
  it.m.setIcon(catPinIcon(catCur, true)); it.m.setZIndexOffset(1500);
  try { it.m.unbindTooltip(); it.m.bindTooltip(escapeHtml(it.r.name), { permanent: true, direction: 'top', offset: [0, -26], className: 'poi-label' }); } catch (e) {}
  const el = catPanelBox();
  el.querySelector('.cp-ic').innerHTML = '' + catIconHtml(catCur.id) + '';
  el.querySelector('.cp-ttl').textContent = catCur.label + ' · ' + (i + 1) + ' de ' + catList.length;
  el.querySelector('.cp-nm b').textContent = it.r.name;
  el.querySelector('.cp-nm small').textContent = it.r.addr || (it.r.named ? catCur.one : 'Sin nombre en el mapa');
  el.querySelector('.cp-dd').innerHTML = resDistHtml(it.r);
  try { lucide.createIcons(); } catch (e) {}
  if (pan) keepCatPinInView(it);
}
/** Si el pin marcado quedó fuera de la zona libre (tapado por el panel, la botonera o el borde), el mapa se desplaza lo justo */
function keepCatPinInView(it) {
  try {
    const sz = map.getSize(), pt = map.latLngToContainerPoint([it.r.lat, it.r.lon]);
    const pr = catPanel ? catPanel.getBoundingClientRect() : null, mr = map.getContainer().getBoundingClientRect();
    const bottom = (pr ? pr.top - mr.top : sz.y) - 70, top = 90, left = 76, right = sz.x - 40;
    const dx = pt.x < left ? pt.x - left : pt.x > right ? pt.x - right : 0, dy = pt.y < top ? pt.y - top : pt.y > bottom ? pt.y - bottom : 0;
    if (dx || dy) map.panBy([dx, dy], { animate: true, duration: 0.35 });
  } catch (e) {}
}
function showCatPins(cat, rows) {
  clearCatPins();
  catPins = L.layerGroup().addTo(map); catCur = cat;
  const pts = [];
  rows.slice(0, 40).forEach((r, i) => {
    const m = L.marker([r.lat, r.lon], { icon: catPinIcon(cat, false), zIndexOffset: 900 }).addTo(catPins);
    m.bindTooltip(escapeHtml(r.name), { direction: 'top', offset: [0, -16], className: 'poi-label' });
    m.on('click', (e) => { L.DomEvent.stopPropagation(e); const k = catList.findIndex(x => x.m === m); if (k >= 0) selectCatPin(k, true); });
    catList.push({ r, m });
    pts.push([r.lat, r.lon]);
  });
  try { lucide.createIcons(); } catch (e) {}
  const sb = document.body;
  if (sb.classList.contains('search-open')) { const tp = document.getElementById('tpSearch'); if (tp) tp.click(); }
  sb.classList.add('cat-browsing');
  selectCatPin(0, false);   // arranca con el más cercano a tu ubicación (la lista ya viene ordenada por distancia)
  const ph = catPanel ? catPanel.getBoundingClientRect().height : 190;
  try { if (pts.length) map.fitBounds(L.latLngBounds(pts), { paddingTopLeft: [80, 90], paddingBottomRight: [30, ph + 40], maxZoom: 17, animate: true }); } catch (e) {}
}
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
// Términos que entiende Nominatim (respaldo cuando Overpass no responde)
const CAT_NOM = { park: ['parking'], farm: ['pharmacy'], fuel: ['fuel', 'gas station'], salud: ['hospital', 'clinic'], aloj: ['hotel', 'hostel', 'guest house', 'camp site'], comida: ['restaurant', 'cafe'], super: ['supermarket', 'convenience'], ferre: ['hardware'], banco: ['bank', 'atm'], taller: ['car repair', 'tyres'], seg: ['police'], bomb: ['fire station', 'bomberos'], defc: ['defensa civil'], ente: ['government office', 'registro civil', 'anses'], vet: ['veterinary'], escr: ['notary'], muni: ['town hall'] };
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
  const txt = cat.id === 'txt'; if (!txt) bumpCatUse(cat.id); clearCatPins();
  const info = (html) => { box.innerHTML = ''; renderSrTop(); setSrCats(catStrip(cat)); const d = document.createElement('div'); d.className = 'p-3 text-xs text-slate-400 text-center'; d.innerHTML = html; box.appendChild(d); box.classList.remove('hidden'); try { lucide.createIcons(); } catch (e) {} centerCatStrip(box); };
  if (navigator.onLine === false) return info('Sin conexión: esta búsqueda necesita internet.');
  if (map.getZoom() < (txt ? 9 : 11)) return info('Acercá el mapa (zoom) a la zona donde querés buscar: la búsqueda se hace dentro de lo que ves.');
  const seq = ++searchSeq;
  info('<span class="srch-wait"><svg class="srch-glass" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 22h14M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/></svg><span>Buscando ' + escapeHtml(cat.label.toLowerCase()) + ' en el mapa visible…</span></span>');
  const b = map.getBounds();
  const bb = [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()].map(x => x.toFixed(5)).join(',');
  const parts = [];
  cat.tags.forEach(t => { const [k, v] = t.split('='); parts.push(`nwr["${k}"~"^(${v})$"](${bb});`); });
  if (cat.name) parts.push(`nwr["name"~"${cat.name}",i](${bb});`);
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
    const terms = txt ? [cat.text] : CAT_NOM[cat.id] || [];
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
  const og = await searchOrigin();
  if (seq !== searchSeq) return;
  const seen = {};
  const rows = (data.elements || []).map(e => {
    const lat = e.lat != null ? e.lat : (e.center && e.center.lat), lon = e.lon != null ? e.lon : (e.center && e.center.lon), tg = e.tags || {};
    if (lat == null || lon == null) return null;
    if (cat.id === 'park' && (tg.access === 'private' || tg.access === 'no')) return null;   // estacionamientos privados: no sirven
    const road = !!tg.highway && tg.highway !== 'bus_stop'; if (road && (cat.typed || !txt)) return null; if (!txt && cat.name && tg.amenity === 'place_of_worship') return null;   // «Calle del Aeropuerto» no es un aeropuerto
    const name = tg.name || tg.brand || tg.operator || '';
    const addr = [tg['addr:street'], tg['addr:housenumber']].filter(Boolean).join(' ');
    return { lat, lon, name: name || cat.one, named: !!name, road, addr, ...resDist(og, lat, lon) };
  }).filter(r => { if (!r) return false; const k = r.road ? 'calle ' + r.name : r.lat.toFixed(4) + r.lon.toFixed(4) + r.name; if (seen[k]) return false; seen[k] = 1; return true; });
  rows.sort((x, y) => (x.d - y.d));
  if (!rows.length && txt) return info('No se encontró ' + escapeHtml(cat.label) + ' en el mapa visible. Alejá un poco el mapa o probá con otra palabra.');
  if (!rows.length) return info('Sin resultados de ' + escapeHtml(cat.label) + ' en OpenStreetMap dentro de esta zona. Probá alejando un poco el mapa.');
  box.innerHTML = '';
  renderSrTop(); setSrCats(catStrip(cat));
  const hd = document.createElement('div'); hd.className = 'sh-head';
  hd.innerHTML = '<span></span>'; hd.firstChild.textContent = rows.length + (rows.length >= 120 ? '+' : '') + ' en la zona' + via + ' · ' + (og.me ? 'desde tu ubicación' : 'desde el centro del mapa (sin GPS)');
  box.appendChild(hd);
  if (rows.length > 1) {
    const all = document.createElement('button'); all.type = 'button'; all.className = 'res-all';
    all.innerHTML = '<i data-lucide="map-pinned"></i><span>Ver todos en el mapa</span>';
    all.onclick = (e) => { e.stopPropagation(); showCatPins(cat, rows); };
    box.appendChild(all);
  }
  rows.slice(0, 40).forEach(r => {
    const div = document.createElement('div');
    div.className = 'sh-row res-row';
    div.innerHTML = '<span class="res-ic">' + catIconHtml(cat.id) + '</span><span class="sh-txt"><b></b><small></small></span><span class="res-d">' + resDistHtml(r) + '</span>';
    div.querySelector('b').textContent = r.name;
    div.querySelector('small').textContent = r.addr || (r.named ? (r.road ? 'Calle o camino' : cat.one) : 'Sin nombre en el mapa');
    div.onclick = () => {
      closeSearchCard();
      showGotoMarker(r.lat, r.lon, r.name, { place: true, ask: true });
      map.flyTo([r.lat, r.lon], 17, { duration: 1.1 });
    };
    box.appendChild(div);
  });
  lucide.createIcons();
  box.classList.remove('hidden');
  centerCatStrip(box);
}


// v2-418: al abrir el teclado, Safari corre toda la pantalla hacia arriba y deja un hueco entre la lupa y el teclado.
// Se vuelve a la posición original (scrollTo) y, si Safari insiste, se compensa moviendo la página el mismo desplazamiento.
(function () {
  const vv = window.visualViewport; if (!vv) return;
  const body = document.body;
  function apply(y) { body.dataset.pan = String(y); body.style.transform = y > 0 ? 'translateY(' + y + 'px)' : ''; }
  function fix() {
    if (!body.classList.contains('search-open')) { if (+body.dataset.pan) { apply(0); } return; }
    if (vv.offsetTop > 1) {
      try { window.scrollTo(0, 0); document.documentElement.scrollTop = 0; body.scrollTop = 0; } catch (e) {}
      setTimeout(() => { if (body.classList.contains('search-open') && vv.offsetTop > 1) { apply(Math.round(vv.offsetTop)); sizeSearchPanel(); } }, 120);
    } else if (+body.dataset.pan) { apply(0); sizeSearchPanel(); }
    sizeSearchPanel();
  }
  vv.addEventListener('scroll', fix); vv.addEventListener('resize', fix);
  new MutationObserver(fix).observe(body, { attributes: true, attributeFilter: ['class'] });
  const si = document.getElementById('searchInput');
  if (si) {
    let t = null;
    si.addEventListener('focus', () => { clearTimeout(t); body.classList.add('sr-kb'); [0, 120, 350, 700].forEach(ms => setTimeout(fix, ms)); });
    si.addEventListener('blur', () => { clearTimeout(t); t = setTimeout(() => { body.classList.remove('sr-kb'); [0, 350, 700].forEach(ms => setTimeout(fix, ms)); }, 450); });
  }
})();
