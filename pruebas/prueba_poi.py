"""Prueba: ubicar y editar POI (nombre, color y tamaño en vivo, en todos los caminos)."""
import sys,subprocess,time,os
RAIZ=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
from playwright.sync_api import sync_playwright
srv=subprocess.Popen([sys.executable,'-m','http.server','8123','--bind','127.0.0.1','-d',RAIZ],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
time.sleep(1)
bad=0
def ck(n,c,x=''):
    global bad; bad+=(not c); print('OK ' if c else 'MAL',n,x)
try:
  with sync_playwright() as pw:
    b=pw.chromium.launch(); 
    def new():
        c=b.new_context(viewport={'width':396,'height':760},has_touch=True,is_mobile=True,service_workers='block',geolocation={'latitude':-39.28,'longitude':-65.67,'accuracy':7},permissions=['geolocation'])
        p=c.new_page(); p.errs=[]; p.on('pageerror',lambda e:p.errs.append(str(e)))
        p.route('**/*',lambda r:r.continue_() if '127.0.0.1' in r.request.url else r.abort())
        p.goto('http://127.0.0.1:8123/index.html'); p.wait_for_timeout(2500)
        p.evaluate("document.querySelectorAll('.toast').forEach(t=>t.remove())")
        p.evaluate("()=>{const m=[...document.querySelectorAll('button')].find(b=>/Entendido|Acepto|Aceptar/i.test(b.textContent)&&b.offsetParent);if(m)m.click()}")
        p.evaluate("map.setView([-39.280192,-65.669789],17,{animate:false})"); p.wait_for_timeout(500); return p
    click=lambda p,s:p.evaluate("s=>document.querySelector(s).click()",s)
    size=lambda p,s:click(p,f'#poiSizeRow [data-poi-size="{s}"]')
    color=lambda p,c:click(p,f'.color-swatch[data-color="{c}"]')
    last=lambda p,i=-1:p.evaluate("i=>{const q=pois.at(i);if(!q)return null;const m=poiLayers.find(l=>l._poi===q),s=m&&m.getElement().querySelector('svg.poi-pin');return {n:q.name,note:q.note,s:q.size,c:q.color,h:s&&s.style.height,f:s&&s.querySelector('path').getAttribute('fill')}}",i)
    stored=lambda p:p.evaluate("JSON.parse(localStorage.getItem('medidor_pois')||'[]')")
    def chk(p,t):
        a=last(p); size(p,'s'); x=last(p); ck(t+' chico',x['s']=='s' and x['h']!=a['h'],f"{a['h']}->{x['h']}")
        size(p,'l'); x=last(p); ck(t+' grande',x['s']=='l',x['h'])
        color(p,'#e10600'); x=last(p); ck(t+' rojo',x['f']=='#e10600',x['f'])
    def place(p): click(p,'#poiPlaceHeaderBtn'); p.wait_for_timeout(1100)
    def drag(p): p.evaluate("map.fire('dragstart');map.panBy([90,60],{animate:false})")
    # A modo medicion
    p=new(); click(p,'#viewMedirBtn'); click(p,'#modePoiBtn'); p.wait_for_timeout(300)
    p.fill('#editNameInput','Shell'); place(p); chk(p,'medicion')

    ck('no guardado antes del disquete',len(stored(p))==0)
    drag(p); p.fill('#editNameInput','Shell Norte'); color(p,'#3b82f6'); size(p,'m'); x=last(p); ck('tras mover, el anterior no cambia',x['c']=='#e10600' and x['s']=='l',x)
    place(p); x=last(p); ck('segundo toma lo nuevo',x['c']=='#3b82f6' and x['s']=='m',x)
    chk(p,'segundo'); x=last(p,-2); ck('primero intacto',x['n']=='Shell' and x['s']=='l',x)
    click(p,'#undoBtn') if p.query_selector('#undoBtn') else p.evaluate('undoPoi()'); color(p,'#8b5a2b'); ck('deshacer: no pinta el anterior',last(p)['c']=='#e10600',last(p)['c'])
    p.evaluate('redoPoi()'); color(p,'#8a2be2'); ck('rehacer: vuelve a verse',last(p)['c']=='#8a2be2',last(p)['c'])
    click(p,'#poiDoneBtn'); s=stored(p); ck('guardado',len(s)==2 and s[1]['color']=='#8a2be2' and s[0]['size']=='l',[(q['name'],q['size'],q['color']) for q in s])
    color(p,'#ffe600'); ck('despues de guardar no cambia',last(p)['c']=='#8a2be2')
    # editar
    p.evaluate("startEditPoi(pois[0])"); p.wait_for_timeout(300)
    size(p,'s'); color(p,'#48cae4'); x=last(p,0); ck('editar en vivo',x['s']=='s' and x['f']=='#48cae4',x)
    click(p,'#editPanelClose'); p.wait_for_timeout(200); ck('editar y cerrar restaura',last(p,0)['c']=='#e10600')
    p.evaluate("startEditPoi(pois[0])"); size(p,'s'); color(p,'#48cae4'); click(p,'#poiDoneBtn'); ck('editar y guardar',stored(p)[0]['size']=='s' and stored(p)[0]['color']=='#48cae4')
    ck('sin errores A',not p.errs,p.errs)
    # B mira: pulsacion larga
    p=new(); r=p.evaluate("(()=>{const r=map.getContainer().getBoundingClientRect(),q=map.latLngToContainerPoint(map.getCenter());return [r.left+q.x,r.top+q.y]})()")
    p.mouse.move(*r); p.mouse.down(); p.wait_for_timeout(2300); p.mouse.up(); ok=p.query_selector('#lpPoi'); ck('menu de la mira',bool(ok))
    if ok:
        click(p,'#lpPoi'); p.wait_for_timeout(1500); place(p); chk(p,'mira'); click(p,'#poiDoneBtn'); ck('mira guardado',stored(p)[0]['color']=='#e10600')
    ck('sin errores B',not p.errs,p.errs)
    # C busqueda lugar/rubro
    p=new(); p.evaluate("placePoiHere(L.latLng(-39.280192,-65.669789),'Shell')"); p.wait_for_timeout(700); chk(p,'busqueda')
    p.evaluate('undoPoi()'); place(p); size(p,'m'); chk(p,'busqueda deshacer y +')
    click(p,'#poiDoneBtn'); ck('busqueda guardado',stored(p)[0]['size']=='l')
    ck('sin errores C',not p.errs,p.errs)
    # C2 busqueda y pan antes de cambiar
    p=new(); p.evaluate("placePoiHere(L.latLng(-39.280192,-65.669789),'Shell')"); p.wait_for_timeout(700); drag(p); chk(p,'busqueda tras mover')
    # D hito / estacionamiento
    p=new(); click(p,'#viewMedirBtn'); click(p,'#modePoiBtn'); p.wait_for_timeout(200); click(p,'#editPoiLot'); place(p); color(p,'#e10600'); size(p,'l'); x=last(p); ck('estacionamiento fijo',x['s']=='m',x)
    drag(p); click(p,'#editPoiHito'); place(p); color(p,'#3b82f6'); size(p,'l'); x=last(p); ck('hito fijo',x['c']=='#ffffff' and x['s']=='m',x)
    ck('sin errores D',not p.errs,p.errs)
    b.close()
finally: srv.kill()
print('FALLAS:',bad)
sys.exit(1 if bad else 0)
