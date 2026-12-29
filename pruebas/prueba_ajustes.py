"""Prueba: opciones de curvas de nivel (paso elegido, ampliado y reducido), valores viejos guardados y textos de Ajustes."""
import sys,subprocess,time,os
from playwright.sync_api import sync_playwright
RAIZ=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
srv=subprocess.Popen([sys.executable,'-m','http.server','8126','--bind','127.0.0.1','-d',RAIZ],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(1)
bad=0
def ck(n,c,x=''):
    global bad; bad+=(not c); print('OK ' if c else 'MAL',n,x)
# Ladera pareja de 1 km de lado entre las alturas a y b
CURVAS="""([paso,a,b])=>{settings.contour=paso;const n=41,z=[];for(let j=0;j<n;j++)for(let i=0;i<n;i++)z.push(a+(b-a)*i/(n-1));
const r=buildContours([[-1,-1],[1001,-1],[1001,1001],[-1,1001]],n,n,0,0,25,25,z);return {paso:r.step,n:r.levels.length,mas:!!r.capped,menos:!!r.reduced,plano:r.flat}}"""
try:
  with sync_playwright() as pw:
    b=pw.chromium.launch()
    def new(guardado=None):
        c=b.new_context(viewport={'width':396,'height':760},is_mobile=True,has_touch=True,service_workers='block'); p=c.new_page(); p.errs=[]; p.on('pageerror',lambda e:p.errs.append(str(e)))
        if guardado: p.add_init_script("if(!localStorage.getItem('_p')){localStorage.setItem('_p','1');localStorage.setItem('medidor_settings',JSON.stringify({contour:'%s'}))}"%guardado)
        p.route('**/*',lambda r:r.continue_() if '127.0.0.1' in r.request.url else r.abort())
        p.goto('http://127.0.0.1:8126/index.html'); p.wait_for_timeout(2500); return p
    p=new()
    ops=p.evaluate("[...document.querySelectorAll('#setContour option')].map(o=>o.value)")
    ck('opciones',ops==['c100','c70','c50','c30','c20','c10','c5','c2'],ops)
    ck('todas las opciones tienen valor',p.evaluate("[...document.querySelectorAll('#setContour option')].every(o=>CONTOUR_DENS[o.value]===+o.value.slice(1))"))
    ck('de fabrica 10 m',p.evaluate("settings.contour")=='c10')
    for paso,a,z,esp in (('c30',801,1299,(30,17,False,False)),('c70',801,1299,(70,7,False,False)),('c50',801,1299,(50,9,False,False))):
        r=p.evaluate(CURVAS,[paso,a,z]); ck('paso '+paso,(r['paso'],r['n'],r['mas'],r['menos'])==esp,r)
    r=p.evaluate(CURVAS,['c2',801,1299]); ck('demasiadas: paso mayor y avisa',r['mas'] and r['n']<=80,r)
    r=p.evaluate(CURVAS,['c50',812,829]); ck('ninguna: paso menor y avisa',r['menos'] and r['n']>=2 and r['paso']<50,r)
    r=p.evaluate(CURVAS,['c50',812,814]); ck('casi plano: no dibuja',r['plano'],r)
    ck('sin errores',not p.errs,p.errs)
    clave=p.evaluate("SETTINGS_KEY"); ck('clave de ajustes',clave=='medidor_settings',clave)
    p=new('muchas'); ck('valor viejo «muchas» pasa a 10 m',p.evaluate("settings.contour")=='c10',p.evaluate("settings.contour"))
    p=new('c50'); ck('se respeta 50 m guardado',p.evaluate("settings.contour")=='c50')
    t=p.evaluate("(()=>{const c=document.getElementById('settingsModal').cloneNode(true);c.querySelectorAll('p').forEach(e=>{if(/^v2-\\d+/.test(e.textContent.trim()))e.remove()});return c.textContent})()")   # sin las Novedades
    for viejo in ('Poner a cero','PONER A CERO','sacá una captura','Menos error máximo','unas 5 curvas'): ck('sin «'+viejo+'»',viejo not in t)
    ck('sin errores',not p.errs,p.errs)
finally: srv.kill()
print('FALLAS:',bad)
sys.exit(1 if bad else 0)
