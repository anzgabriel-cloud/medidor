"""Prueba: tarjetas de rumbo y de la mira (datos completos, números encolumnados, tamaño y botones)."""
import sys,subprocess,time,os
from playwright.sync_api import sync_playwright
RAIZ=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
srv=subprocess.Popen([sys.executable,'-m','http.server','8129','--bind','127.0.0.1','-d',RAIZ],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(1)
bad=0
def ck(n,c,x=''):
    global bad; bad+=(not c); print('OK ' if c else 'MAL',n,x)
MEDIR="""()=>{const x=e=>{const g=document.createRange();g.selectNodeContents(e);return g.getBoundingClientRect().x},w=s=>document.querySelector(s).getBoundingClientRect(),t=i=>document.getElementById(i).textContent;
return {rumbo:t('ccBrg'),rec:t('ccRec'),decl:t('ccDecl'),mdecl:t('miraDecl'),alt:t('miraAlt'),lat:miraTxt.children[0].textContent,xb:x(ccBrg),xl:x(miraTxt.children[0]),aw:w('#cmpCard').width,mw:w('#miraCard').width,ah:w('#cmpCard').height,mh:w('#miraCard').height,
copiar:document.elementFromPoint(w('#miraCopy').x+15,w('#miraCopy').y+15)?.closest('button')?.id,compartir:document.elementFromPoint(w('#miraShare').x+15,w('#miraShare').y+15)?.closest('button')?.id}}"""
try:
  with sync_playwright() as pw:
    b=pw.chromium.launch()
    c=b.new_context(viewport={'width':396,'height':760},is_mobile=True,has_touch=True,service_workers='block',geolocation={'latitude':-39,'longitude':-68,'accuracy':7},permissions=['geolocation']); p=c.new_page(); E=[]; p.on('pageerror',lambda e:E.append(str(e)))
    p.route('**/*',lambda r:r.continue_() if '127.0.0.1' in r.request.url else r.abort())
    p.goto('http://127.0.0.1:8129/index.html'); p.wait_for_timeout(2500)
    p.evaluate("(()=>{document.querySelector('#legalOk')?.click();document.querySelectorAll('.toast').forEach(t=>t.remove());updateUserLocation(-39,-68,7);map.setView([-39.739930,-71.335144],14,{animate:false});setInterval(()=>{compassSensor={h:237,t:Date.now(),acc:10,beta:20}},50)})()")
    for esc in (1.5,1):
        for f in ('dec','dms','utm'):
            p.evaluate("([n,f])=>{setCompassScale(n);settings.coords=f;updateMapDecl()}",[esc,f]); p.wait_for_timeout(500)
            r=p.evaluate(MEDIR); t=f'x{esc} {f}: '
            ck(t+'datos',r['rumbo']=='237°' and '57°' in r['rec'] and r['decl'].startswith('Decl.') and '°' in r['decl'] and '°' in r['mdecl'] and r['alt'] and r['lat'],r['lat'])
            ck(t+'encolumnado',abs(r['xb']-r['xl'])<=1.5,(r['xb'],r['xl']))
            ck(t+'mismo ancho y sin crecer',abs(r['aw']-r['mw'])<1 and r['aw']<=170 and r['ah']<=54 and r['mh']<=82,(r['aw'],r['ah'],r['mh']))
            ck(t+'botones',r['copiar']=='miraCopy' and r['compartir']=='miraShare')
    ck('sin errores',not E,E)
finally: srv.kill()
print('FALLAS:',bad)
sys.exit(1 if bad else 0)
