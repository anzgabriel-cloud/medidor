"""Prueba: Buscar lugares por cercanía en distintas partes del mundo.
Las respuestas de OpenStreetMap se simulan con una muestra fija: no usa internet."""
import sys,subprocess,time,json,os
RAIZ=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
from urllib.parse import urlparse,parse_qs
from playwright.sync_api import sync_playwright
srv=subprocess.Popen([sys.executable,'-m','http.server','8124','--bind','127.0.0.1','-d',RAIZ],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(1)
# nombre, donde, lat, lon, tipo, pais, otros nombres
D=[('Guatambu','Santa Catarina, Brasil',-27.112,-52.781,'municipality','br',{}),('Paraje Guatambú','Mojón Grande, Misiones, Argentina',-27.718,-55.116,'hamlet','ar',{}),('Paraje Guatambú','Montecarlo, Misiones, Argentina',-26.592,-54.706,'hamlet','ar',{}),
('Córdoba','Andalucía, España',37.885,-4.776,'city','es',{'name:en':'Córdoba','alt_name:en':'Cordova'}),('Córdoba','Andalucía, España (prov)',37.957,-4.848,'province','es',{}),('Córdoba','Córdoba, Argentina',-31.417,-64.183,'city','ar',{}),('Córdoba','Argentina',-32.1,-63.8,'state','ar',{}),('Córdoba','Veracruz, México',18.884,-96.925,'city','mx',{}),
('Santa Rosa','La Pampa, Argentina',-36.620,-64.291,'city','ar',{}),('Santa Rosa','California, Estados Unidos',38.440,-122.714,'city','us',{}),('Santa Rosa','Río Grande del Sur, Brasil',-27.864,-54.478,'town','br',{}),('Santa Rosa de Copán','Honduras',14.767,-88.778,'municipality','hn',{}),
('Londres','Inglaterra, Reino Unido',51.507,-0.128,'city','gb',{'name':'London','name:es':'Londres'}),('Londres','Belén, Catamarca, Argentina',-27.713,-67.136,'village','ar',{}),('London','Ontario, Canadá',42.984,-81.246,'city','ca',{'name':'London'}),
('Guadalupe','Cáceres, España',39.452,-5.327,'village','es',{}),('Guadalupe','Évora, Portugal',38.568,-8.025,'village','pt',{}),
('Neuquén','Confluencia, Neuquén, Argentina',-38.952,-68.059,'city','ar',{}),('Neuquén','Argentina',-38.4,-70.1,'state','ar',{}),('Neuquén','Santa Rosa, La Pampa',-36.61,-64.29,'road','ar',{})]
import unicodedata
nz=lambda t:''.join(c for c in unicodedata.normalize('NFD',t.lower()) if not unicodedata.combining(c))
calls=[];mode={'fail':'','cc':'ar'}
def nom(route):
    u=urlparse(route.request.url);q={k:v[0] for k,v in parse_qs(u.query).items()};calls.append((u.path,q))
    if mode['fail'] and mode['fail'] in route.request.url: return route.fulfill(status=500,body='x')
    H={'Access-Control-Allow-Origin':'*'}
    if u.path=='/reverse': return route.fulfill(json={'address':{'country_code':mode['cc']}},headers=H)
    o=[]
    for i,(n,w,la,lo,t,cc,nd) in enumerate(D):
        hay=nz(' '.join([n,w]+list(nd.values())))
        if not all(x in hay.replace(',',' ').split() for x in nz(q['q']).split()): continue
        if 'countrycodes' in q and cc!=q['countrycodes']: continue
        if q.get('featureType')=='city' and t in('state','province','road','hamlet'):continue
        if q.get('featureType')=='settlement' and t in('road','state'):continue
        if q.get('bounded'):
            a,b,c,d=map(float,q['viewbox'].split(','))
            if not(a<=lo<=c and d<=la<=b):continue
        if t in('hamlet','village') and 'countrycodes' not in q:   # OSM esconde los chicos salvo cerca
            a,b,c,d=map(float,q['viewbox'].split(','))
            if not(a<=lo<=c and d<=la<=b):continue
        o.append({'place_id':i*100+len(calls),'osm_type':'node','osm_id':i,'lat':str(la),'lon':str(lo),'class':'highway' if t=='road' else 'place','addresstype':t,'display_name':n+', '+w,'namedetails':{'name':n,**nd}})
    route.fulfill(json=o,headers=H)
import re
OV=[dict(type='way',id=1,center=dict(lat=-38.949,lon=-68.155),tags={'aeroway':'aerodrome','name':'Aeropuerto Presidente Perón'}),dict(type='way',id=2,center=dict(lat=-38.95,lon=-68.14),tags={'highway':'residential','name':'Calle del Aeropuerto'}),
dict(type='node',id=3,lat=-38.957,lon=-68.06,tags={'railway':'station','name':'Neuquén'}),dict(type='node',id=4,lat=-38.96,lon=-68.10,tags={'amenity':'bus_station'}),dict(type='node',id=5,lat=-38.95,lon=-68.05,tags={'shop':'gift','name':'Artesanías Ñandú'}),
dict(type='way',id=6,center=dict(lat=-38.951,lon=-68.05),tags={'highway':'residential','name':'Los Ñandúes'}),dict(type='way',id=7,center=dict(lat=-38.952,lon=-68.051),tags={'highway':'residential','name':'Los Ñandúes'})]
qls=[]
EXTRA=[]
def over(route):   # imita Overpass: etiqueta con lista de valores, o nombre por expresión regular
    ql=parse_qs(route.request.post_data)['data'][0]; qls.append(ql); o=[]
    for e in OV+[dict(type='node',id=100+n,lat=-38.95-n/1000,lon=-68.09,**x) for n,x in enumerate(EXTRA)]:
        for k,v,ci in re.findall(r'nwr\["(\w+)"~"([^"]+)"(,i)?\]',ql):
            t=e['tags'].get(k)
            if t and re.search(v,t,re.I if ci else 0): o.append(e); break
    route.fulfill(json={'elements':o},headers={'Access-Control-Allow-Origin':'*'})
bad=0
def ck(n,c,x=''):
    global bad; bad+=(not c); print('OK ' if c else 'MAL',n,x)
try:
  with sync_playwright() as pw:
    b=pw.chromium.launch()
    def new(la,lo,gps=True):
        c=b.new_context(viewport={'width':396,'height':760},is_mobile=True,has_touch=True,service_workers='block',geolocation={'latitude':la,'longitude':lo,'accuracy':7},permissions=['geolocation'] if gps else [])
        p=c.new_page();p.errs=[];p.on('pageerror',lambda e:p.errs.append(str(e)))
        p.route('**/*',lambda r:r.continue_() if '127.0.0.1' in r.request.url else (nom(r) if 'nominatim' in r.request.url else over(r) if 'interpreter' in r.request.url else r.abort()))
        p.goto('http://127.0.0.1:8124/index.html');p.wait_for_timeout(2500)
        if gps:p.evaluate(f"updateUserLocation({la},{lo},7)")
        return p
    def S(p,q):
        calls.clear();p.evaluate("q=>doSearch(q)",q);p.wait_for_timeout(250)
        return p.evaluate("[...document.querySelectorAll('#searchResults .res-row:not(.res-here)')].map(r=>r.querySelector('b').textContent+' | '+r.querySelector('small').textContent)")
    L=dict(nqn=(-38.95,-68.06,'ar'),mad=(40.4,-3.7,'es'),mis=(-27.4,-55.0,'ar'),lon=(51.5,-0.1,'gb'),badajoz=(38.88,-6.97,'es'))
    def at(k,gps=True): mode['cc']=L[k][2]; return new(*L[k][:2],gps)
    p=at('nqn')
    r=S(p,'Guatambú');ck('NQN guatambu: parajes argentinos primero','Misiones' in r[0] and 'Misiones' in r[1] and 'Brasil' in r[2],r)
    n1=len(calls);r=S(p,'Córdoba');ck('NQN cordoba',r[0].endswith('Córdoba, Argentina') and r[1].find('México')>0,r);ck('pais consultado una sola vez',n1==5 and len(calls)==4,(n1,len(calls)))
    r=S(p,'Santa Rosa');ck('NQN santa rosa','La Pampa' in r[0] and 'Brasil' in r[1] and 'Honduras' in r[-1],r)
    r=S(p,'Neuquén');ck('NQN neuquen ciudad',r[0].startswith('Neuquén | Ciudad'),r)
    r=S(p,'Neuquén capital');ck('NQN neuquen capital',r and r[0].startswith('Neuquén | Ciudad'),r)
    r=S(p,'Santa Rosa La Pampa');ck('con provincia','La Pampa' in r[0],r)
    ck('sin errores',not p.errs,p.errs)
    p.evaluate("map.setView([-38.95,-68.09],12,{animate:false})")
    def T(q):
        r=S(p,q); t=p.evaluate("(document.querySelector('#searchResults .res-here')||{}).textContent||''").strip(); p.evaluate("document.querySelector('#searchResults .res-here').click()"); p.wait_for_timeout(500)
        return t,p.evaluate("[...document.querySelectorAll('#searchResults .res-row')].map(r=>r.querySelector('b').textContent+' | '+r.querySelector('small').textContent)")
    t,r=T('aeropuerto');ck('texto en el mapa visible: aeropuerto, sin la calle',t=='Buscar «aeropuerto»Solo en el mapa visible' and r==['Aeropuerto Presidente Perón | Aeropuerto'],(t,r))
    for q in ('estación de tren','Estaciones de trenes','tren'): t,r=T(q);ck('texto: '+q,r==['Neuquén | Estación de tren'],r)
    for q in ('ómnibus','terminal de omnibus','micros'): t,r=T(q);ck('texto: '+q,r==['Terminal de ómnibus | Sin nombre en el mapa'],r)
    t,r=T('nandu');ck('texto por nombre, sin acentos ni enie; una sola vez cada calle',len(r)==2 and any('Artesanías' in x for x in r) and any(x=='Los Ñandúes | Calle o camino' for x in r),r)
    t,r=T('zapallo');ck('texto sin resultados: avisa',r==[] and 'No se encontró «zapallo»' in p.inner_text('#searchResults'))
    # v2-527: Bomberos, Defensa Civil y Entes publicos; el mapa de prueba suma elementos propios
    EXTRA.extend([{'tags':{'amenity':'fire_station','name':'Bomberos Voluntarios'}},{'tags':{'amenity':'police','name':'Comisaría 1'}},{'tags':{'emergency':'disaster_response'}},{'tags':{'building':'yes','name':'Protección Civil Neuquén'}},{'tags':{'highway':'residential','name':'Calle Defensa Civil'}},{'tags':{'office':'government','name':'Registro de la Propiedad'}},{'tags':{'building':'yes','name':'ANSES'}},{'tags':{'shop':'yes','name':'Ansestral Deco'}}])
    def R(i): p.evaluate("i=>searchCategory(CAT_SEARCH.find(c=>c.id===i))",i); p.wait_for_timeout(600); return p.evaluate("[...document.querySelectorAll('#searchResults .res-row b')].map(r=>r.textContent)")
    r=R('bomb');ck('rubro Bomberos: solo bomberos',r==['Bomberos Voluntarios'],r); r=R('seg');ck('rubro Policía: sin bomberos',r==['Comisaría 1'],r)
    r=R('defc');ck('rubro Defensa Civil: por tipo y por nombre, sin calles',sorted(r)==['Defensa Civil','Protección Civil Neuquén'],r)
    r=R('ente');ck('rubro Entes públicos: por tipo y por nombre entero',sorted(r)==['ANSES','Registro de la Propiedad'],r)
    for q,i in (('bomberos','bomb'),('Defensa Civil','defc'),('oficinas públicas','ente'),('comisaría','seg')): ck('escrito: '+q,p.evaluate("q=>catMatch(q)?.id",q)==i)
    ck('cada palabra lleva a un solo rubro',p.evaluate("(()=>{const k=[...CAT_SEARCH,...TEXT_KINDS].flatMap(c=>[...new Set(c.kw.map(kwNorm))]);return k.filter((x,i)=>k.indexOf(x)!==i)})()")==[],p.evaluate("(()=>{const k=[...CAT_SEARCH,...TEXT_KINDS].flatMap(c=>[...new Set(c.kw.map(kwNorm))]);return k.filter((x,i)=>k.indexOf(x)!==i)})()"))
    ck('todos los rubros tienen nombre corto, icono y respaldo',p.evaluate("CAT_SEARCH.every(c=>CAT_SHORT[c.id]&&(CAT_ICON[c.id]||c.id==='defc')&&CAT_NOM[c.id]&&CAT_DEFAULT_ORDER.includes(c.id))")); EXTRA.clear()
    t,r=T('farmacias');ck('un rubro escrito sigue siendo el rubro',t=='Ver farmaciasSolo en el mapa visible',t)
    S(p,'a"](1);x\\');ql0=p.evaluate("textCat('a\\\"](1);x').name");ck('texto con signos: no rompe la consulta',not re.search(r'["\\();]',ql0),ql0)
    ck('sin errores',not p.errs,p.errs)
    p=at('mad');r=S(p,'Cordoba');ck('MADRID cordoba: la de España',r[0].startswith('Córdoba | Ciudad · Andalucía'),r);ck('pais es',any(c[1].get('countrycodes')=='es' for c in calls))

    r=S(p,'guatambu');ck('MADRID guatambu',len(r)>=1,r)
    p=at('badajoz');r=S(p,'Guadalupe');ck('FRONTERA: la portuguesa, mas cerca, primero','Portugal' in r[0] and 'España' in r[1],r)
    p=at('lon');r=S(p,'London');ck('LONDRES escrito London','Inglaterra' in r[0] and 'Ontario' in r[1],r)
    p=at('mis');r=S(p,'Guatambu');ck('MISIONES','Mojón' in r[0] and 'Montecarlo' in r[1] and 'Brasil' in r[2],r)
    mode['fail']='/reverse';p=at('nqn');r=S(p,'Guatambú');ck('sin respuesta del pais: sigue','Misiones' in r[0],r)
    mode['fail']='settlement';r=S(p,'Córdoba');ck('fallan poblaciones: sigue',len(r)>0,r)
    mode['fail']='nominatim';r=S(p,'Córdoba');ck('falla todo: avisa','No se pudo' in p.inner_text('#searchResults'))
    mode['fail']='';p=at('nqn',False);p.evaluate("map.setView([40.4,-3.7],8,{animate:false})");mode['cc']='es';r=S(p,'Córdoba');ck('sin GPS: centro del mapa','Andalucía' in r[0],r)
    ck('sin errores',not p.errs,p.errs)
finally: srv.kill()
print('FALLAS:',bad)
sys.exit(1 if bad else 0)
