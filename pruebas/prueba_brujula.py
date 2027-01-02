"""Prueba de la brujula con un iPhone simulado: sensor magnetico, giroscopo y GPS. Mide cuanto se apartan la aguja y el numero de la direccion real en cada situacion."""
import sys,subprocess,time,os
from playwright.sync_api import sync_playwright
RAIZ=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
srv=subprocess.Popen([sys.executable,'-m','http.server','8143','--bind','127.0.0.1','-d',RAIZ],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(1)
bad=0
def ck(n,c,x=''):
    global bad; bad+=(not c); print('OK ' if c else 'MAL',n,x)
# s: {dur, real(t) rumbo verdadero, iman(t,real) lo que marca el sensor (magnetico), gps(t,real) o null, beta, acc, sinGiro, android}. Devuelve cada 100 ms [t, real, aguja, numero, fuente]
SIM="""s=>{const W=x=>((x%360)+360)%360,ev=k=>s[k]?eval('('+s[k]+')'):null,real=ev('real'),iman=ev('iman'),gps=ev('gps'),acc=ev('acc'),beta=ev('beta'),corte=ev('corte'); let seed=7; window.rnd=()=>{seed=(seed*16807)%2147483647;return seed/2147483647-.5};
 const D=magneticDeclination(-40.15,-71.35),base=Date.now(),a0=123; window._r=[]; let nG=-1,lento=0; const C=[]; clearInterval(window._s);
 window._s=setInterval(()=>{const t=(Date.now()-base)/1000; if(t>s.dur){clearInterval(window._s);return}
  const T=real(t),m=W((iman?iman(t,T,D):T-D)+rnd()*(s.ruido||0)); C.push([t,m]); while(C.length>1&&C[0][0]<t-.12)C.shift();
  if(!(corte&&corte(t))){const e=new Event(s.android?'deviceorientationabsolute':'deviceorientation'); const p={alpha:s.sinGiro?null:W(s.android?-m:a0-T),beta:beta?beta(t):20,gamma:0,absolute:!!s.android}; if(!s.android){p.webkitCompassHeading=C[0][1];p.webkitCompassAccuracy=acc?acc(t):8} for(const k in p)Object.defineProperty(e,k,{value:p[k]}); window.dispatchEvent(e)}
  if(gps&&Math.floor(t)!==nG){nG=Math.floor(t);const g=gps(t,T);if(g){noteGpsHeading({speed:g.v,heading:g.h,accuracy:6});gpsSpeed={v:g.v,t:Date.now()}}}
 },16);
 window._m=setInterval(()=>{const t=(Date.now()-base)/1000;if(t>s.dur){clearInterval(window._m);return}
  const q=/rotate\\((-?[\\d.]+)/.exec(compassRose.getAttribute('transform')||''),p=pickHeading(); _r.push([+t.toFixed(1),W(real(t)),q?W(-q[1]):null,parseFloat(ccBrg.textContent),p?p.src:null])},100)}"""
dif=lambda a,b:abs((a-b+180)%360-180)
try:
  with sync_playwright() as pw:
    b=pw.chromium.launch(); c=b.new_context(viewport={'width':396,'height':760},is_mobile=True,has_touch=True,service_workers='block'); p=c.new_page(); E=[]; p.on('pageerror',lambda e:E.append(str(e)))
    p.route('**/*',lambda r:r.continue_() if '127.0.0.1' in r.request.url else r.abort()); p.clock.install()
    p.goto('http://127.0.0.1:8143/index.html'); p.clock.run_for(3000); p.evaluate("document.querySelector('#legalOk')?.click()"); p.clock.run_for(500); p.evaluate("updateUserLocation(-40.15,-71.35,7)")
    def sim(antes='',**s):
        p.evaluate("()=>{corrForget();vehT=0;compassGps={h:null,speed:0,t:0};gpsSpeed={v:null,t:0};document.querySelectorAll('.toast').forEach(t=>t.remove());compassActive(false);"+antes+"}"); p.clock.run_for(6000); p.evaluate("compassActive(true)"); p.evaluate(SIM,s)
        for _ in range(int(s['dur'])+1): p.clock.run_for(1000)
        return p.evaluate("_r")
    def peor(R,a,z,i=2): return round(max([dif(r[1],r[i]) if r[i] is not None else 180 for r in R if a<=r[0]<=z] or [999]),1)
    r=sim(dur=8,real="t=>80",ruido=4); v=[x[3] for x in r if x[0]>4]; ck('quieto: aguja y numero justos',peor(r,3,8)<=1.5 and peor(r,3,8,3)<=1.6,(peor(r,3,8),peor(r,3,8,3))); n=sum(a!=b for a,b in zip(v,v[1:])); ck('quieto: el numero no tiembla',n<=4,n)
    for g in (40,90): r=sim(dur=12,real=f"t=>t<4?10:10+(t-4)*{g}"); ck(f'girando {g}°/s: la aguja acompaña',peor(r,5,12)<=(5 if g==40 else 11),peor(r,5,12)); d=max(dif(x[2],x[3]) for x in r if x[0]>5); ck(f'girando {g}°/s: aguja y numero dicen lo mismo',d<=1.6,round(d,1))
    r=sim(dur=16,real="t=>t<4?30:t<6?30+(t-4)*50:130",iman="(t,T,D)=>t>4&&t<9?30-D:T-D"); ck('sensor duro 5 s mientras giras: la aguja sigue y no salta',peor(r,4,16)<=8,peor(r,4,16))
    r=sim(dur=16,real="t=>t<4?30:t<5?30+(t-4)*50:t<6?80-(t-5)*50:t<8?30-(t-6)*50:-70",iman="(t,T,D)=>t>5&&t<11?80-D:T-D"); ck('sensor duro justo cuando cambias el sentido del giro',peor(r,4,16)<=8,peor(r,4,16))
    r=sim(dur=14,real="t=>200",iman="(t,T,D)=>t>5&&t<9?0:T-D",acc="t=>t>5&&t<9?-1:8"); ck('sensor sin dato (0 y sin calibrar) 4 s: no salta al norte',peor(r,3,14)<=3,peor(r,3,14))
    r=sim(dur=20,real="t=>100",iman="(t,T,D)=>(t<5?60:0)+T-D"); ck('arranque mal calibrado: al corregirse el sensor, la aguja llega en 3 s',peor(r,8.5,20)<=3,peor(r,8.5,20))
    r=sim(dur=25,real="t=>60",iman="(t,T,D)=>T-D+(t>6&&t<6.8?70:0)"); ck('iman que pasa menos de 1 s: no mueve la aguja',peor(r,4,25)<=4,peor(r,4,25))
    G="(t,T)=>({v:1.4,h:%s})"
    r=sim(dur=20,real="t=>t<8?90:t<9.5?90+(t-8)*60:180",gps=G%90); ck('caminando y apuntando a un costado: sigue al telefono',peor(r,4,20)<=8,(peor(r,4,20),set(x[4] for x in r)))
    r=sim(dur=24,real="t=>t<8?90:t<9.5?90+(t-8)*60:180",iman="(t,T,D)=>(t>7?90:T)-D",gps=G%90); ck('iOS 26 en marcha (el sensor repite el rumbo de marcha): sigue al telefono',peor(r,4,18)<=12,peor(r,4,18))
    r=sim(dur=20,real="t=>90",iman="(t,T,D)=>T-D+100",gps=G%90); ck('caminando con el sensor 100° corrido: manda el GPS',peor(r,5,20)<=6,(peor(r,5,20),set(x[4] for x in r)))
    r=sim(dur=30,real="t=>t<20?90:t<21?90+(t-20)*90:180",iman="(t,T,D)=>T-D+100",gps="(t,T)=>({v:1.4,h:t<21?90:180})"); ck('sensor corrido y doblas caminando: acompaña el giro',peor(r,5,30)<=15,peor(r,5,30))
    r=sim(dur=75,real="t=>90",iman="(t,T,D)=>T-D+66",gps="(t,T)=>t<55?{v:1.5,h:90}:{v:0,h:null}"); ck('corrimiento de 66°: lo aprende caminando y lo mantiene parado',peor(r,40,54)<=4 and peor(r,62,75)<=4,(peor(r,40,54),peor(r,62,75)))
    r=sim(dur=60,real="t=>90",gps="(t,T)=>t<45?{v:1.5,h:94}:{v:0,h:null}"); ck('diferencia de 4° con el GPS al caminar: no corre el norte',peor(r,52,60)<=1.5,(peor(r,52,60),p.evaluate("corrStatusText()")))
    TT="[...document.querySelectorAll('.toast')].map(t=>t.textContent).join('|')"
    r=sim(dur=60,real="t=>90",iman="(t,T,D)=>T-D+15",gps="(t,T)=>({v:.9,h:90})"); t=p.evaluate(TT); ck('corrido 15°: no corrige ni avisa',p.evaluate("corrNow()")==0 and 'corregida' not in t,(p.evaluate("corrNow()"),t))
    r=sim(dur=45,real="t=>90",iman="(t,T,D)=>T-D+66",gps="(t,T)=>({v:.9,h:90})"); t=p.evaluate(TT); ck('corrido 66°, a paso lento: corrige y avisa',abs(p.evaluate("corrNow()")-294)<3 and 'Brújula corregida −66°' in t,(p.evaluate("corrNow()"),t))
    if len(sys.argv)>1: p.screenshot(path=sys.argv[1])
    p.evaluate("[...document.querySelectorAll('.toast-btn')].find(b=>b.textContent.trim()==='No corregir').click()"); ck('«No corregir» la apaga',p.evaluate("corrNow()===0&&!corrOn&&localStorage.getItem('medidor_comp_corr_on')==='0'")); p.evaluate("setCorr(true)")
    r=sim(antes="corrSaved={c:270,r:.95,ts:Date.now()};",dur=25,real="t=>40",gps="(t,T)=>({v:.8,h:42})"); ck('correccion equivocada de −90°: caminando despacio se borra sola',p.evaluate("corrNow()===0") and peor(r,18,25)<=2,(p.evaluate("corrStatusText()"),peor(r,18,25)))
    r=sim(antes="corrSaved={c:270,r:.95,ts:Date.now()-895000+6000};",dur=5,real="t=>40"); ck('correccion vencida a los 15 min',p.evaluate("Date.now()-corrSaved.ts>9e5||corrNow()!==0")); r=sim(antes="corrSaved={c:270,r:.95,ts:Date.now()-9e5};",dur=5,real="t=>40"); ck('vencida: no corre el norte',peor(r,3,5)<=1.5,peor(r,3,5))
    r=sim(dur=8,real="t=>250",gps="(t,T)=>({v:15,h:250})",iman="(t,T,D)=>T-D+80"); ck('en auto: manda el GPS',peor(r,3,8)<=1.5,peor(r,3,8))
    r=sim(dur=12,real="t=>t<4?10:t<7?10+(t-4)*40:130",sinGiro=1); ck('sin giroscopo: sigue al sensor solo',peor(r,8,12)<=2,peor(r,8,12))
    r=sim(dur=12,real="t=>t<4?10:t<7?10+(t-4)*40:130",android=1); ck('Android: acompaña y llega',peor(r,8,12)<=2 and peor(r,4,12)<=11,(peor(r,8,12),peor(r,4,12)))
    r=sim(dur=14,real="t=>t<4?10:t<7?10+(t-4)*40:130",beta="t=>t>3?88:30"); ck('telefono vertical: sin giros locos',peor(r,8,14)<=3,peor(r,8,14))
    r=sim(dur=14,real="t=>120",corte="t=>t>5&&t<9"); ck('sensor cortado 4 s (app en segundo plano): vuelve al rumbo',peor(r,10,14)<=2,peor(r,10,14))
    for ang in (90,-90):
        r=sim(antes=f"Object.defineProperty(window,'orientation',{{value:{ang},configurable:true}});",dur=5,real="t=>40"); w=round(r[-1][2]); ck(f'apaisado {ang}°: el rumbo es el de la parte de arriba de la pantalla',dif(w,40+ang)<=1.5,w)
    p.evaluate("Object.defineProperty(window,'orientation',{value:0,configurable:true})")
    r=sim(antes="setCompassNorth('M');",dur=6,real="t=>90"); D=p.evaluate("magneticDeclination(-40.15,-71.35)"); ck('norte magnetico: resta la declinacion',dif(r[-1][3],90-D)<=1.1 and dif(r[-1][2],90-D)<=1.1,(r[-1][2:4],round(D,1))); p.evaluate("setCompassNorth('V')")
    p.evaluate("localStorage.setItem('medidor_comp_corr',JSON.stringify({c:270,r:.95,n:40,ts:Date.now()}))"); p.reload(); p.clock.run_for(3000); ck('la guardada por versiones anteriores se descarta al abrir',p.evaluate("corrNow()===0&&localStorage.getItem('medidor_comp_corr')===null"))
    # v2-526: permiso del sensor del iPhone. Cartel segun el caso y reintento
    p.evaluate("()=>{window._res='granted';DeviceOrientationEvent.requestPermission=async()=>_res;const A=window.addEventListener.bind(window);window._alta=0;window.addEventListener=(n,...r)=>{if(n==='deviceorientation')_alta++;return A(n,...r)};compassActive(false);compassSensor={h:null,t:0,acc:null,beta:null};compassPerm='';compassActive(true);renderCompass()}")
    M=lambda:p.evaluate("ccMsg.textContent"); T=lambda:p.evaluate("[...document.querySelectorAll('.toast')].map(t=>t.textContent).join('|')"); pasa=lambda ms:p.clock.run_for(ms)
    pasa(500); ck('sin pedir: dice Tocá la brújula',M()=='Tocá la brújula',M())
    p.evaluate("compassBtn.click()"); pasa(1000); ck('recien dado: espera',M()=='Sin rumbo…',M()); n=p.evaluate("_alta"); pasa(12000); ck('dado y sin datos: lo dice y reintenta solo',M()=='Sin datos' and p.evaluate("_alta")>=n+2,(M(),n,p.evaluate("_alta")))
    n=p.evaluate("_alta"); pasa(120000); k=p.evaluate("_alta")-n; ck('sigue intentando, espaciado',5<=k<=10,k)
    p.evaluate("compassBtn.click()"); pasa(500); ck('al tocar explica que hacer','no entrega el rumbo' in T() and 'Cerrá'.lower() in T().lower(),T())
    EV="()=>{const e=new Event('deviceorientation');for(const[k,v]of Object.entries({alpha:100,beta:20,gamma:0,absolute:false,webkitCompassHeading:80,webkitCompassAccuracy:5}))Object.defineProperty(e,k,{value:v});dispatchEvent(e)}"
    pasa(1000); p.evaluate(EV); pasa(200); ck('vuelven los datos: vuelve el rumbo',p.evaluate("compassCaption.classList.contains('has-h')")); 
    p.evaluate("()=>{document.querySelectorAll('.toast').forEach(t=>t.remove());_res='denied';compassPerm='';compassSensor={h:null,t:0,acc:null,beta:null};compassBtn.click()}"); pasa(600); ck('rechazado: dice Sin permiso y como arreglarlo',M()=='Sin permiso' and 'Permitir' in T(),(M(),T()))
    p.evaluate("()=>{_res='granted';compassBtn.click()}"); pasa(300); p.evaluate(EV); pasa(200); ck('permitido despues: rumbo',p.evaluate("compassCaption.classList.contains('has-h')"))
    ck('sin errores',not E,E); b.close()
finally: srv.kill()
print('FALLAS:',bad)
sys.exit(1 if bad else 0)
