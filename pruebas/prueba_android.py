"""Android simulado (Motorola, Samsung y Xiaomi): boton Atras, instalar, avisos, Ruta, importar y que todo entre en pantallas de distinto tamano. Tambien, que en iPhone nada de eso se active."""
import sys,subprocess,time,os,json
from playwright.sync_api import sync_playwright
RAIZ=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
srv=subprocess.Popen([sys.executable,'-m','http.server','8147','--bind','127.0.0.1','-d',RAIZ],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(1)
bad=0
def ck(n,c,x=''):
    global bad; bad+=(not c); print('OK ' if c else 'MAL',n,x)
UA='Mozilla/5.0 (Linux; Android 14; %s) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36'
IOS='Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1'
EQ=[('Motorola chico','moto g04',360,640,2),('Samsung','SM-A155M',360,780,3),('Xiaomi','23106RN0DA',393,873,2.75)]
try:
  with sync_playwright() as pw:
    b=pw.chromium.launch()
    def new(ua,w,h,dpr=2):
        c=b.new_context(viewport={'width':w,'height':h},device_scale_factor=dpr,user_agent=ua,is_mobile=True,has_touch=True,service_workers='block'); p=c.new_page(); p.errs=[]; p.on('pageerror',lambda e:p.errs.append(str(e)))
        p.add_init_script("localStorage.setItem('medidor_last_backup',Date.now())"); p.route('**/*',lambda r:r.continue_() if '127.0.0.1' in r.request.url else r.abort())
        p.goto('http://127.0.0.1:8147/index.html'); p.wait_for_timeout(2200); return p
    def limpio(p): p.evaluate("document.querySelectorAll('.toast').forEach(t=>t.remove())"); p.wait_for_timeout(150)
    def tocar(p,sel): p.locator(sel).first.tap(); p.wait_for_timeout(650)
    def atras(p): p.evaluate("history.back()"); p.wait_for_timeout(650)
    V=lambda p,id:p.evaluate("id=>{const e=document.getElementById(id);return !!e&&!e.classList.contains('hidden')&&e.getBoundingClientRect().height>0}",id)
    aviso=lambda p:p.evaluate("[...document.querySelectorAll('.toast')].map(t=>t.textContent).join('|')")
    for i,(nom,mod,w,h,dpr) in enumerate(EQ):
        p=new(UA%mod,w,h,dpr)
        p.evaluate("legalOk.click()"); p.wait_for_timeout(600); limpio(p)
        tocar(p,'#tpFolder'); q=p.evaluate("[folderMenu.getBoundingClientRect().right<=innerWidth-4,folderMenu.scrollWidth<=folderMenu.clientWidth+1,document.querySelector('.fm-tt').getBoundingClientRect().right<=fmClose.getBoundingClientRect().left+1]"); ck(f'{nom}: el panel de Listas entra entero',all(q),q); tocar(p,'#fmPoi'); ck(f'{nom}: la lista de POI vacia tambien abre',V(p,'poiDrawer') and 'Sin puntos' in p.evaluate("poiList.textContent")); atras(p)
        if V(p,'folderMenu'): atras(p)
        p.evaluate("pois.push({id:1,name:'Casa',lat:-40,lng:-71,color:'#000000',visible:true});persistPois()")
        tocar(p,'#tpFolder'); tocar(p,'#fmPoi'); ck(f'{nom}: lista abierta',V(p,'poiDrawer')); atras(p); ck(f'{nom}: Atras cierra la lista',not V(p,'poiDrawer'))
        if V(p,'folderMenu'): atras(p)
        ck(f'{nom}: Atras cierra el menu de Listas',not V(p,'folderMenu')); limpio(p)
        p.evaluate("openSettings()"); p.wait_for_timeout(300); p.locator('#setAcc1 summary').first.tap(); p.wait_for_timeout(600); ck(f'{nom}: Ajustes abierto',V(p,'settingsModal')); q=p.evaluate("document.querySelector('#settingsModal > div').scrollWidth<=document.querySelector('#settingsModal > div').clientWidth+1"); ck(f'{nom}: Ajustes no se sale de la pantalla',q); atras(p); ck(f'{nom}: Atras cierra Ajustes',not V(p,'settingsModal'))
        if p.evaluate("document.getElementById('modeSlopeBtn').getBoundingClientRect().height===0"): tocar(p,'#tpMeasure')
        limpio(p); p.evaluate("modeSlopeBtn.click()"); p.wait_for_timeout(800); p.evaluate("document.body.click()"); p.wait_for_timeout(500); limpio(p)
        r=p.evaluate("['slData','slPause','slCam','slShot','slZoom'].map(i=>{const q=document.getElementById(i).getBoundingClientRect();return q.left>=0&&q.top>=0&&q.right<=innerWidth&&q.bottom<=innerHeight})"); ck(f'{nom}: el clinometro entra entero',all(r),r)
        if len(sys.argv)>1: p.screenshot(path=sys.argv[1]%i)
        atras(p); ck(f'{nom}: Atras cierra el clinometro',not p.evaluate("MedidorPendientes.isOn()")); limpio(p)
        p.evaluate("modePolyBtn.click()"); p.wait_for_timeout(500); p.evaluate("document.body.click()"); p.wait_for_timeout(500); limpio(p); ck(f'{nom}: midiendo',p.evaluate("appView")=='medir'); atras(p); ck(f'{nom}: sin puntos, Atras vuelve al mapa',p.evaluate("appView")=='ver',p.evaluate("appView")); limpio(p)
        u=p.url; atras(p); ck(f'{nom}: desde el mapa avisa antes de salir','otra vez para salir' in aviso(p) and p.url==u and p.evaluate("!(history.state&&history.state.mv)"),aviso(p)); ck(f'{nom}: sin errores',not p.errs,p.errs); p.context.close()
    # v2-524: candado del panel de grabacion
    for w in (360,375,390,430):
        p=new(IOS,w,780); p.evaluate("legalOk.click()"); p.wait_for_timeout(600); p.evaluate("()=>{const q={coords:{latitude:-40.15,longitude:-71.35,accuracy:5},timestamp:Date.now()};navigator.geolocation.watchPosition=a=>{setTimeout(()=>a(q),50);return 7};navigator.geolocation.getCurrentPosition=a=>a(q);modeTrackBtn.click()}"); p.wait_for_timeout(900); limpio(p); G="['label','trackStep','colorBtn'].map(i=>{const r=(i==='label'?document.querySelector('#trackStepRow label'):document.getElementById(i)).getBoundingClientRect();return [r.left,r.right,innerHeight-(r.top+r.bottom)/2].map(Math.round)})"; g0=p.evaluate(G); p.evaluate("newBtn.click()"); p.wait_for_timeout(1500); limpio(p)
        g1=p.evaluate(G); m=p.evaluate("(()=>{const r=recLockBtn.getBoundingClientRect();return innerHeight-(r.top+r.bottom)/2})()"); ck(f'renglon {w}: igual antes y durante la grabacion, centrado con el candado',g0==g1 and all(abs(x[2]-m)<=1 for x in g1),(g0,g1,m))
        J="""(()=>{trackStep.value='10000';const R=e=>e.getBoundingClientRect(),l=R(recLockBtn),B=['newBtn','trackPauseBtn','trackStopBtn','saveBtn','undoBtn','redoBtn','clearBtn','colorBtn','trackStep'].map(i=>R(document.getElementById(i))),c=document.createElement('canvas').getContext('2d'),s=getComputedStyle(trackStep);c.font=s.fontWeight+' '+s.fontSize+' '+s.fontFamily;
          return {fila:new Set(B.slice(0,7).map(r=>Math.round(r.top))).size===1,libre:B.every(r=>r.right<=l.left||r.left>=l.right||r.bottom<=l.top||r.top>=l.bottom),valor:c.measureText('10.000 m').width+parseFloat(s.paddingLeft)+parseFloat(s.paddingRight)<=trackStep.clientWidth+1,dentro:l.right<=innerWidth-16&&l.height>=40,texto:recLockBtn.innerText.trim()}})()"""
        q=p.evaluate(J); ck(f'candado {w}: abierto, entra y no tapa nada',q['fila'] and q['libre'] and q['valor'] and q['dentro'] and q['texto']=='Bloquear',q)
        tocar(p,'#recLockBtn'); q=p.evaluate(J); t=aviso(p); ck(f'candado {w}: cerrado, ambar y con aviso',q['libre'] and q['texto']=='Bloqueado' and p.evaluate("getComputedStyle(recLockBtn).backgroundColor")=='rgb(251, 191, 36)' and 'candado' in t and 'huella' not in t,(q,t))
        r=p.evaluate("(()=>{const r=trackStopBtn.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()"); p.touchscreen.tap(*r); p.wait_for_timeout(500); ck(f'candado {w}: detener no responde',p.evaluate("gpsWatchId!==null"))
        p.touchscreen.tap(*p.evaluate("(()=>{const r=colorBtn.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()")); p.wait_for_timeout(500); ck(f'candado {w}: la paleta no se abre',not p.evaluate("!!document.getElementById('colorHoney')"))
        limpio(p); tocar(p,'#recLockBtn'); ck(f'candado {w}: se abre de nuevo',p.evaluate("!mainControls.classList.contains('rec-locked')")); p.touchscreen.tap(*p.evaluate("(()=>{const r=colorBtn.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()")); p.wait_for_timeout(500); ck(f'candado {w}: abierto, la paleta funciona',p.evaluate("!!document.getElementById('colorHoney')")); ck(f'candado {w}: sin errores',not p.errs,p.errs); p.context.close()
    p=new(UA%'SM-A155M',360,780); ck('aviso legal: abierto',V(p,'legalModal')); p.touchscreen.tap(180,300); p.wait_for_timeout(600); atras(p); ck('aviso legal: Atras no lo saltea',V(p,'legalModal')); p.evaluate("legalOk.click()"); p.wait_for_timeout(600); limpio(p)
    # con algo sin guardar o grabando, no se pierde nada
    p.evaluate("modePolyBtn.click()"); p.wait_for_timeout(500); p.evaluate("for(const q of [[-40.1,-71.2],[-40.1,-71.21],[-40.11,-71.21]])points.push(L.latLng(q[0],q[1]));rebuildMarkers();redraw();document.body.click()"); p.wait_for_timeout(600); limpio(p)
    for k in range(4): atras(p)
    ck('medicion sin guardar: 4 veces Atras y sigue ahi',p.evaluate("points.length")==3 and p.url.endswith('index.html'),(p.evaluate("points.length"),aviso(p))); p.evaluate("points.length=0;rebuildMarkers();redraw();viewVerBtn.click()"); p.wait_for_timeout(500); limpio(p)
    p.evaluate("gpsWatchId=99;document.body.click()"); p.wait_for_timeout(500); atras(p); atras(p); atras(p); ck('grabando: Atras no sale','Grabación en curso' in aviso(p) and p.url.endswith('index.html'),aviso(p)); p.evaluate("gpsWatchId=null"); limpio(p)
    # seleccion multiple: primero sale de la seleccion
    p.evaluate("pois.push({id:1,name:'A',lat:-40,lng:-71,color:'#000000',visible:true});persistPois();tpFolder.click()"); p.wait_for_timeout(500); tocar(p,'#fmPoi'); tocar(p,'#poiDrawer .sel-go'); ck('seleccion: activa',p.evaluate("!!document.querySelector('.sel-on')")); atras(p); ck('seleccion: Atras sale de elegir y deja la lista',not p.evaluate("!!document.querySelector('.sel-on')") and V(p,'poiDrawer')); atras(p); ck('y despues cierra la lista',not V(p,'poiDrawer')); limpio(p)
    # un aviso con botones se cierra antes que lo demas
    p.evaluate("openRouteApp(-40,-71,'Casa');document.body.click()"); p.wait_for_timeout(600); t=aviso(p); ck('Ruta: sin Apple Maps, con Google y Waze','Apple' not in t and 'Google Maps' in t and 'Waze' in t,t); atras(p); p.wait_for_timeout(300); ck('Ruta: Atras la cierra',aviso(p)=='' ,aviso(p))
    # instalar
    ck('instalar: oculto si el navegador no lo ofrece',p.evaluate("installBtn.hidden")); p.evaluate("(()=>{const e=new Event('beforeinstallprompt',{cancelable:true});e.prompt=async()=>{window._inst=1};dispatchEvent(e);window._pd=e.defaultPrevented})();openSettings()"); p.wait_for_timeout(500); ck('instalar: aparece en Ajustes',V(p,'installBtn') and p.evaluate("_pd"))
    if len(sys.argv)>1: p.screenshot(path=sys.argv[1]%3)
    tocar(p,'#installBtn'); ck('instalar: lo pide y se oculta',p.evaluate("_inst===1&&installBtn.hidden")); atras(p)
    # brujula y clinometro: Android no manda datos con el telefono quieto
    p.evaluate("compassActive(true);dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute',{alpha:270,beta:0,gamma:0,absolute:true}))"); p.wait_for_timeout(4500); t=p.evaluate("compassCaption.className+'|'+ccBrg.textContent"); ck('brujula: quieto 4,5 s y sigue el rumbo','has-h' in t,t)
    limpio(p); p.evaluate("folderMenu.classList.contains('hidden')||fmClose.click()"); p.wait_for_timeout(500)
    if p.evaluate("modeSlopeBtn.getBoundingClientRect().height===0"): tocar(p,'#tpMeasure')   # al abrir Listas la columna se pliega
    p.evaluate("modeSlopeBtn.click()"); p.wait_for_timeout(500); ck('clinometro: abierto',p.evaluate("MedidorPendientes.isOn()")); p.evaluate("dispatchEvent(new DeviceOrientationEvent('deviceorientation',{alpha:0,beta:90,gamma:0}))"); p.wait_for_timeout(3500); t=p.evaluate("slLvDeg.textContent"); ck('clinometro: quieto 3,5 s y sigue el nivel',t!='—',t); p.evaluate("modeSlopeBtn.click()"); p.wait_for_timeout(400); limpio(p)
    # permiso de ubicacion: rechazado, explica los dos pasos; al concederlo arranca sin recargar
    p.evaluate("""(()=>{window._ok=0;window._w=0;const G={getCurrentPosition(a,b){setTimeout(()=>_ok?a({coords:{latitude:-40.15,longitude:-71.35,accuracy:8}}):b({code:1}),30)},watchPosition(a,b){const i=++_w;setTimeout(()=>_ok?a({coords:{latitude:-40.15,longitude:-71.35,accuracy:8}}):b({code:1}),30);return i},clearWatch(){}};Object.defineProperty(navigator,'geolocation',{value:G,configurable:true});userLocWatchId=null;locateMe()})()"""); p.wait_for_timeout(700)
    t=aviso(p); ck('permiso rechazado: explica los dos pasos','Permisos de ubicación de apps' in t and 'Configuración de sitios' in t and '127.0.0.1' in t and p.evaluate("userLocWatchId===null&&gpsStatus.err===1"),t)
    if len(sys.argv)>1: p.screenshot(path=sys.argv[1]%4)
    q=p.evaluate("(()=>{const r=document.querySelector('.toast').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight})()"); ck('permiso rechazado: el aviso entra en la pantalla',q)
    p.evaluate("_ok=1;document.dispatchEvent(new Event('visibilitychange'))"); p.wait_for_timeout(1800); ck('permiso concedido: al volver aparece el punto azul y centra',p.evaluate("userLocWatchId!==null&&gpsStatus.err===0&&!!userLocMarker&&Math.abs(map.getCenter().lat+40.15)<.02"),p.evaluate("map.getCenter().lat")); limpio(p)
    # importar y avisos
    ck('importar: se pueden elegir GPX, KML y GeoJSON',p.evaluate("['importFullInput','importPartsInput','importPlanosInput','importFotosInput'].every(i=>!document.getElementById(i).hasAttribute('accept'))"))
    t=p.evaluate("[1,2].map(c=>geoErrorInfo({code:c})).join('|')+DL_HINT"); ck('avisos: no nombran iPhone ni Safari','iPhone' not in t and 'Safari' not in t,t); ck('sin errores',not p.errs,p.errs); p.context.close()
    # iPhone: igual que antes
    p=new(IOS,390,760); p.evaluate("legalOk.click()"); p.wait_for_timeout(600); limpio(p); n=p.evaluate("history.length"); tocar(p,'#tpFolder'); tocar(p,'#fmPoi'); t=p.evaluate("[1,2].map(c=>geoErrorInfo({code:c})).join('|')+DL_HINT")
    ck('iPhone: sin pasos de historial, con sus avisos y el filtro de archivos',p.evaluate("history.length")==n and 'iPhone' in t and 'Safari' in t and p.evaluate("importPartsInput.accept")=='.json,.geojson,.kml,.gpx' and p.evaluate("installBtn.hidden"),(n,t)); ck('iPhone: la lista de POI vacia abre',V(p,'poiDrawer')); p.evaluate("openRouteApp(-40,-71,'Casa')"); p.wait_for_timeout(300); ck('iPhone: Ruta con Apple Maps','Apple Maps' in aviso(p)); limpio(p); p.evaluate("compassSensor={h:10,t:Date.now()-4000,acc:5,beta:0}"); ck('iPhone: sin dato del sensor en 4 s no muestra rumbo viejo',p.evaluate("pickHeading()===null")); ck('iPhone: sin errores',not p.errs,p.errs); b.close()
finally: srv.kill()
print('FALLAS:',bad)
sys.exit(1 if bad else 0)
