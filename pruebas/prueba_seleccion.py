"""Prueba: selección múltiple en las ocho listas: elegir, buscar, todas, compartir en cada formato, copia que se puede volver a importar, borrar y deshacer."""
import sys,subprocess,time,os,json
from playwright.sync_api import sync_playwright
RAIZ=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CAPTURA=sys.argv[1] if len(sys.argv)>1 else ''
srv=subprocess.Popen([sys.executable,'-m','http.server','8141','--bind','127.0.0.1','-d',RAIZ],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(1)
bad=0
def ck(n,c,x=''):
    global bad; bad+=(not c); print('OK ' if c else 'MAL',n,'' if c else x)
F=[]; ms=1766000000000
def add(p,g,c):
    global ms; ms+=60000; F.append(dict(type='Feature',properties=dict(p,created=ms,color='#3ecf7e',date='30/12/2026'),geometry=dict(type=g,coordinates=c)))
for i,n in enumerate(('Lote del bajo','Potrero norte','Corral')): x=-71.2+i*.01; add(dict(name=n,note='n%d'%i,mode='polygon'),'Polygon',[[[x,-40.1],[x+.003,-40.1],[x+.003,-40.103],[x,-40.1]]])
for i in range(2): add(dict(name='Cerco %d'%i,mode='line'),'LineString',[[-71.2,-40.11-i*.01],[-71.19,-40.11-i*.01]])
for i in range(2): add(dict(name='Senda %d'%i,mode='line',track=True),'LineString',[[-71.2,-40.15-i*.01],[-71.19,-40.15-i*.01],[-71.18,-40.16]])
for i,n in enumerate(('Estacionamiento centro','Estacionamiento sur','Tranquera','Pozo')): add(dict(kind='poi',name=n,note='',size='m'),'Point',[-71.2+i*.01,-40.2])
for i in range(2): add(dict(kind='poi',name='Hito %d'%i,ref=800+i,size='m'),'Point',[-71.2+i*.01,-40.21])
for i in range(2): add(dict(kind='ring',name='Anillo',title='Zona %d'%i,radius=300+i),'Point',[-71.2+i*.01,-40.22])
for i in range(3): add(dict(kind='route',name='Ruta %d'%i,note='',style='dash'),'LineString',[[-71.2,-40.23-i*.01],[-71.19,-40.235-i*.01]])
SRC='/tmp/_sel_base.geojson'; json.dump(dict(type='FeatureCollection',features=F),open(SRC,'w'))
IMGS="""async()=>{const c=document.createElement('canvas');c.width=300;c.height=400;c.getContext('2d').fillStyle='#a55';c.getContext('2d').fillRect(0,0,300,400);const im=c.toDataURL('image/jpeg');
 for(let i=0;i<3;i++)await MedidorFotos.importAll({fotos:[{id:1766000000000+i,name:'p'+i+'.jpg',t:1766000000000+i,w:300,h:400,img:im,title:'Techo '+i,deg:'20,0°',pct:'36,4 %'}]});
 return await MedidorPlanos.importAll({planos:[0,1].map(i=>({id:'px'+i,name:'Plano '+i,c:[[-40.3,-71.2+i*.1],[-40.3,-71.19+i*.1],[-40.31,-71.19+i*.1],[-40.31,-71.2+i*.1]],w:300,h:400,op:.6,ts:1766000000000+i,img:im}))})}"""
try:
  with sync_playwright() as pw:
    b=pw.chromium.launch()
    def new(w=396,h=760):
        c=b.new_context(viewport={'width':w,'height':h},device_scale_factor=2,is_mobile=True,has_touch=True,service_workers='block',accept_downloads=True); p=c.new_page(); p.add_init_script("localStorage.setItem('medidor_last_backup',Date.now())"); p.errs=[]; p.on('pageerror',lambda e:p.errs.append(str(e)))
        p.route('**/*',lambda r:r.continue_() if '127.0.0.1' in r.request.url else r.abort()); p.goto('http://127.0.0.1:8141/index.html'); p.wait_for_timeout(2500); p.evaluate("document.querySelector('#legalOk')?.click()"); p.wait_for_timeout(400); return p
    # todo lo guardado, como texto: sirve para comparar antes y despues
    TODO="JSON.stringify([saved,pois.map(p=>({...p,elev:0,elevAt:0})),MedidorAnillos.list(),MedidorRutas.list(),MedidorFotos.list().map(o=>[o.id,o.title,o.buf.byteLength])])"
    p=new(); p.set_input_files('#importFullInput',SRC); p.wait_for_timeout(2500); r=p.evaluate(IMGS); p.wait_for_timeout(500)
    if p.url: p.reload(); p.wait_for_timeout(2500); p.evaluate("document.querySelectorAll('.toast').forEach(t=>t.remove());MedidorFotos.load()"); p.wait_for_timeout(600)
    ck('datos de prueba cargados',p.evaluate("[saved.length,pois.length,MedidorAnillos.list().length,MedidorRutas.list().length,MedidorPlanos.count(),MedidorFotos.count()]")==[7,6,2,3,2,3],p.evaluate("[saved.length,pois.length,MedidorAnillos.list().length,MedidorRutas.list().length,MedidorPlanos.count(),MedidorFotos.count()]"))
    L={'fmPolygon':('savedDrawer','savedDrawerPanel','savedList',3,'superficies'),'fmLine':('savedDrawer','savedDrawerPanel','savedList',2,'distancias'),'fmTrack':('savedDrawer','savedDrawerPanel','savedList',2,'recorridos'),'fmPoi':('poiDrawer','poiDrawerPanel','poiList',4,'POI'),'fmHito':('poiDrawer','poiDrawerPanel','poiList',2,'hitos de altitud'),'fmFree':('freeList','freeList','freeItems',3,'rutas'),'fmRing':('ringList','ringList','ringItems',2,'anillos'),'fmPlano':('planoList','planoList','planoItems',2,'planos'),'fmFoto':('fotoList','fotoList','fotoItems',3,'fotos')}
    limpiar=lambda:p.evaluate("document.querySelectorAll('.toast').forEach(t=>t.remove())")
    def abrir(k,pg=None):
        q=pg or p; q.evaluate("document.querySelectorAll('.toast').forEach(t=>t.remove());folderMenu.classList.contains('hidden')&&tpFolder.click()"); q.wait_for_timeout(350); q.tap('#'+k); q.wait_for_timeout(700)
    def cerrar(k): p.evaluate("k=>document.querySelector('#'+k+' .x-close').click()",L[k][1]); p.wait_for_timeout(250); p.evaluate("folderMenu.classList.contains('hidden')||fmClose.click()"); p.wait_for_timeout(250)
    card=lambda k,i:f'#{L[k][2]} > [data-sid] >> nth={i}'
    acc=lambda k,a:p.locator(f'#{L[k][1]} .sel-bar [data-a={a}]')
    tit=lambda k:p.evaluate("k=>document.querySelector('#'+k+' .sel-head b').textContent",L[k][1]); modo=lambda k:p.evaluate("k=>document.getElementById(k).classList.contains('sel-on')",L[k][1])
    toast=lambda t:(p.evaluate("t=>[...document.querySelectorAll('.toast button')].find(b=>b.textContent.trim()==t).click()",t),p.wait_for_timeout(700))
    for k,(root,panel,box,n,w) in L.items():
        a0=p.evaluate(TODO); pl0=p.evaluate("MedidorPlanos.exportAll().then(o=>JSON.stringify(o.planos))"); abrir(k)
        r=p.evaluate("b=>{const s=document.querySelector('#'+b+' .sel-go').getBoundingClientRect(),i=document.querySelector('#'+b+' input').getBoundingClientRect();return [Math.abs(s.top-i.top),s.left-i.right,i.width]}",panel); ck(f'{w}: boton Seleccionar al lado del buscador',r[0]<=3 and r[1]>=4 and r[2]>120,r)
        p.tap(f'#{panel} .sel-go'); p.wait_for_timeout(200); ck(f'{w}: sin elegir, acciones apagadas',modo(k) and p.evaluate("b=>[...document.querySelectorAll('#'+b+' .sel-bar button')].every(x=>x.disabled)",panel))
        p.tap(card(k,0)); p.tap(card(k,1)); p.wait_for_timeout(100); ck(f'{w}: dos elegidos, y no abre nada',tit(k).startswith('2 elegid') and p.evaluate("r=>!document.getElementById(r).classList.contains('hidden')&&phModal.hidden",root),tit(k))
        r=p.evaluate("b=>{const e=document.getElementById(b),r=e.getBoundingClientRect(),q=e.querySelector('.sel-bar').getBoundingClientRect();return [innerHeight-r.bottom,r.bottom-q.bottom,...[...e.querySelectorAll('.sel-bar button')].map(x=>x.clientWidth-x.scrollWidth)]}",panel); ck(f'{w}: barra entera en pantalla',min(r)>=0,r)
        if CAPTURA and k in ('fmPolygon','fmPoi','fmFoto'): p.screenshot(path=CAPTURA.replace('.png',k+'.png'))
        p.tap(card(k,1)); p.locator(f'#{panel} .sel-head [data-a=all]').tap(); ck(f'{w}: todos',tit(k).startswith(f'{n} elegid'),tit(k)); p.locator(f'#{panel} .sel-head [data-a=all]').tap(); ck(f'{w}: ninguno',tit(k)=='Tocá para elegir'); p.tap(card(k,0)); p.tap(card(k,1))
        # copia
        with p.expect_download(timeout=8000) as dl: acc(k,'copy').tap()
        C=f'/tmp/_sel_{k}.json'; dl.value.save_as(C); J=json.load(open(C)); m=len(J.get('features') or J.get('planos') or J.get('fotos') or []); ck(f'{w}: copia con solo los 2 elegidos',m==2,(m,dl.value.suggested_filename)); p.wait_for_timeout(300); ck(f'{w}: al terminar vuelve al modo normal',not modo(k))
        # ocultar y mostrar
        if k!='fmFoto':
            VIS="[...saved,...pois].filter(x=>x.visible===false).length+MedidorAnillos.list().filter(x=>x.hidden).length+MedidorRutas.list().filter(x=>x.hidden).length"
            hid=lambda:p.evaluate("MedidorPlanos.exportAll().then(o=>o.planos.filter(x=>x.hidden).length+"+VIS+")"); vis=lambda:acc(k,'vis').text_content().strip()
            capas=lambda:p.evaluate("lockedLayers.length") if root=='savedDrawer' else 0; c0=capas()
            limpiar(); p.tap(f'#{panel} .sel-go'); p.tap(card(k,0)); p.tap(card(k,1)); e1=vis(); acc(k,'vis').tap(); p.wait_for_timeout(500); h1=hid(); c1=capas(); limpiar(); p.tap(f'#{panel} .sel-go'); p.tap(card(k,0)); p.tap(card(k,1)); e2=vis(); acc(k,'vis').tap(); p.wait_for_timeout(500); h2=hid()
            ck(f'{w}: ocultar 2 y volver a mostrar',(e1,h1,e2,h2)==('Ocultar',2,'Mostrar',0) and capas()==c0 and (root!='savedDrawer' or c1==c0-2),(e1,h1,e2,h2,c0,c1)); a0=p.evaluate(TODO); pl0=p.evaluate("MedidorPlanos.exportAll().then(o=>JSON.stringify(o.planos))")
        # borrar y deshacer
        limpiar(); p.tap(f'#{panel} .sel-go'); p.tap(card(k,0)); p.tap(card(k,1)); acc(k,'del').tap(); p.wait_for_timeout(400); t=p.evaluate("[...document.querySelectorAll('.toast')].map(t=>t.textContent).join()"); ck(f'{w}: pregunta con la cantidad',f'¿Borrar 2 {w}?' in t,t)
        if CAPTURA and k=='fmPolygon': p.screenshot(path=CAPTURA.replace('.png','borrar.png'))
        p.evaluate("document.querySelector('.toast .toast-xc').click()"); p.wait_for_timeout(300); ck(f'{w}: cancelar no borra',p.evaluate(TODO)==a0 and modo(k)); acc(k,'del').tap(); p.wait_for_timeout(300); toast('Borrar 2'); q=p.evaluate("b=>document.querySelectorAll('#'+b+' > [data-sid]').length",box); ck(f'{w}: borra solo los elegidos',q==n-2,(q,n))
        if CAPTURA and k=='fmPolygon': p.screenshot(path=CAPTURA.replace('.png','deshacer.png'))
        toast('Deshacer'); p.wait_for_timeout(400); q=p.evaluate("MedidorPlanos.exportAll().then(o=>JSON.stringify(o.planos))"); ck(f'{w}: deshacer deja todo igual',p.evaluate(TODO)==a0 and q==pl0,(len(p.evaluate(TODO)),len(a0),len(q),len(pl0))); cerrar(k)
    p.reload(); p.wait_for_timeout(2500); p.evaluate("MedidorFotos.load()"); p.wait_for_timeout(600); ck('deshecho: tambien quedo guardado',p.evaluate(TODO)==a0 and p.evaluate("MedidorPlanos.exportAll().then(o=>JSON.stringify(o.planos))")==pl0)
    # compartir: cada formato
    def bajar(k,f,cuantos=2):
        limpiar()
        if not modo(k): p.tap(f'#{L[k][1]} .sel-go')
        for i in range(cuantos): p.tap(card(k,i))
        acc(k,'share').tap(); p.wait_for_timeout(100)
        if CAPTURA and (k,f)==('fmPolygon','kml'): p.screenshot(path=CAPTURA.replace('.png','formatos.png'))
        r=p.evaluate("b=>[...document.querySelectorAll('#'+b+' .sel-bar button')].map(x=>x.clientWidth-x.scrollWidth)",L[k][1])
        if min(r)<0: ck('formatos: ningun texto cortado',False,r)
        with p.expect_download(timeout=8000) as dl: acc(k,f).tap()
        p.wait_for_timeout(300); return dl.value.suggested_filename,open(dl.value.path(),'rb').read().decode('latin1')
    for k,f,cuenta in (('fmPolygon','kml','<Placemark'),('fmPolygon','gpx','<trk>'),('fmPolygon','dxf','LWPOLYLINE'),('fmPolygon','geojson','"Feature"'),('fmPoi','kml','<Placemark'),('fmPoi','gpx','<wpt'),('fmLine','kml','<Placemark'),('fmTrack','gpx','<trk>'),('fmFree','kml','<Placemark'),('fmRing','kml','<Placemark')):
        abrir(k); nm,d=bajar(k,f); ck(f'compartir {L[k][4]} en {f}: solo 2',(d.count(cuenta)==2 or (f=='dxf' and d.count('POLYLINE')>=2)) and nm.endswith('.'+f),(nm,d.count(cuenta))); cerrar(k)
    abrir('fmPolygon'); nm,d=bajar('fmPolygon','kml',1); ck('uno solo: el archivo lleva su nombre',nm.split('_')[0] in ('lote-del-bajo','potrero-norte','corral'),nm); cerrar('fmPolygon')
    abrir('fmFoto'); nm,d=bajar('fmFoto','pdf'); ck('fotos en PDF: 2 hojas',d.count('/Type /Page ')==2,nm); cerrar('fmFoto')
    # buscar y elegir; lo elegido no se pierde al cambiar la busqueda
    abrir('fmPoi'); p.tap('#poiDrawerPanel .sel-go'); p.fill('#poiSearch','estaciona'); p.wait_for_timeout(400); p.locator('#poiDrawerPanel .sel-head [data-a=all]').tap(); ck('todos: solo los de la busqueda',tit('fmPoi')=='2 elegidos',tit('fmPoi')); p.fill('#poiSearch','pozo'); p.wait_for_timeout(400); ck('avisa lo que no se ve',tit('fmPoi')=='2 elegidos (2 fuera de la búsqueda)',tit('fmPoi')); cerrar('fmPoi'); abrir('fmHito'); ck('cerrar termina la seleccion, y la busqueda vieja no queda',not modo('fmHito') and p.evaluate("poiList.querySelectorAll(':scope > [data-sid]').length")==2); cerrar('fmHito')
    # v2-520: todas las listas llegan hasta abajo, y no queda reservado el hueco del teclado
    for k in L:
        q=[]
        for pas in ('normal','teclado abierto','despues'):
            if pas=='teclado abierto': p.evaluate("document.documentElement.style.setProperty('--kb','300px')")
            if pas=='despues': p.evaluate("document.activeElement.blur();document.body.appendChild(Object.assign(document.createElement('input'),{id:'_i'}));_i.focus({preventScroll:true});_i.blur();_i.remove()"); p.wait_for_timeout(500)
            abrir(k); q.append(p.evaluate("k=>{const e=document.getElementById(k),r=(getComputedStyle(e).backgroundColor==='rgba(0, 0, 0, 0)'||e.id.endsWith('Drawer')?document.getElementById(e.id+'Panel')||e:e).getBoundingClientRect();return Math.round(innerHeight-r.bottom)}",L[k][1])); p.evaluate("k=>document.querySelector('#'+k+' .x-close').click()",L[k][1]); p.wait_for_timeout(250)
        ck(f'lista {L[k][4]}: llega hasta abajo; con teclado, hasta el teclado',q==[12,312,12],q)
    # v2-511: el ojo del menu segun lo que se ve en el mapa
    OJO="k=>{const b=document.getElementById(k),e=b.querySelector('.fm-eye');return [e.classList.contains('off')?'cerrado':'abierto',b.classList.contains('has-item-hidden')]}"
    ocultar=lambda k,i:(abrir(k),p.evaluate("([b,i])=>document.querySelectorAll('#'+b+' > [data-sid]')[i].querySelector('[aria-label=Ocultar],[aria-label=Mostrar]').click()",[L[k][2],i]),p.wait_for_timeout(250),p.evaluate("k=>document.querySelector('#'+k+' .x-close').click()",L[k][1]),p.wait_for_timeout(300))
    toque=lambda k:(p.evaluate("k=>document.querySelector('#'+k+' .fm-eye').click()",k),p.wait_for_timeout(300)); ver=lambda k:p.evaluate(OJO,k)
    for k in L:
        if k=='fmFoto': continue
        n=L[k][3]; e0=ver(k); ocultar(k,0); e1=ver(k); [ocultar(k,i) for i in range(1,n)]; e2=ver(k); ck(f'ojo {L[k][4]}: todo a la vista, algunos y ninguno',(e0,e1,e2)==(['abierto',False],['abierto',True],['cerrado',False]),(e0,e1,e2))
        toque(k); e3=ver(k); ocultar(k,0); toque(k); e4=ver(k); toque(k); e5=ver(k); ck(f'ojo {L[k][4]}: abrirlo muestra todos; con uno oculto, cerrar y abrir lo respeta',(e3,e4,e5)==(['abierto',False],['cerrado',False],['abierto',True]),(e3,e4,e5)); ocultar(k,0); ck(f'ojo {L[k][4]}: vuelve a todo visible',ver(k)==['abierto',False],ver(k))
    p.evaluate("folderMenu.classList.contains('hidden')||fmClose.click()"); ck('mapa: se dibuja todo de nuevo',p.evaluate("lockedLayers.length")==7,p.evaluate("lockedLayers.length"))
    # hito de referencia: borrar y deshacer conserva la calibracion
    p.evaluate("(()=>{const h=pois.find(x=>x.name=='Hito 0');settings.elevRefId=h.id;settings.elevOffset=12.5;saveSettings()})()"); abrir('fmHito'); p.tap('#poiDrawerPanel .sel-go'); p.locator('#poiDrawerPanel .sel-head [data-a=all]').tap(); acc('fmHito','del').tap(); p.wait_for_timeout(300); toast('Borrar 2'); r0=p.evaluate("[settings.elevOffset,settings.elevRefId]"); toast('Deshacer'); r1=p.evaluate("[settings.elevOffset,!!settings.elevRefId]"); ck('hito de referencia: la calibracion se va y vuelve',r0==[0,''] and r1==[12.5,True],(r0,r1)); cerrar('fmHito')
    # la copia de lo elegido se importa en otro telefono
    q=new(); q.set_input_files('#importPartsInput','/tmp/_sel_fmPolygon.json'); q.wait_for_timeout(1500); q.set_input_files('#importPartsInput','/tmp/_sel_fmPoi.json'); q.wait_for_timeout(1500); q.set_input_files('#importPlanosInput','/tmp/_sel_fmPlano.json'); q.wait_for_timeout(1200); q.set_input_files('#importFotosInput','/tmp/_sel_fmFoto.json'); q.wait_for_timeout(1200); r=q.evaluate("[saved.length,pois.length,MedidorPlanos.count(),MedidorFotos.count(),saved.map(s=>s.note).join()]"); ck('copias parciales: se importan en otro telefono',r[:4]==[2,2,2,2] and 'n' in r[4],r); ck('sin errores (2)',not q.errs,q.errs); q.context.close()
    ck('sin errores',not p.errs,p.errs); b.close()
finally: srv.kill()
print('FALLAS:',bad); sys.exit(1 if bad else 0)
