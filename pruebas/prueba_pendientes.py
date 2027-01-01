"""Prueba: Pendientes y ángulos. La cuenta contra una simulación en 3D, y la herramienta con cámara y sensor simulados."""
import sys,subprocess,time,os
from playwright.sync_api import sync_playwright
RAIZ=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CAPTURA=sys.argv[1] if len(sys.argv)>1 else ''
srv=subprocess.Popen([sys.executable,'-m','http.server','8133','--bind','127.0.0.1','-d',RAIZ],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(1)
bad=0
def ck(n,c,x=''):
    global bad; bad+=(not c); print('OK ' if c else 'MAL',n,x)
# Teléfono en (alfa,beta,gamma) según el estándar W3C, mirando de perfil una línea de pendiente s: ángulo con que se ve en pantalla y pendiente que calcula la app
SIM="""()=>{const D=Math.PI/180,M=window.MedidorPendientes;let peor=0,n=0,sg=0;
for(const al of[0,50,200])for(let be=50;be<=130;be+=10)for(let ga=-40;ga<=40;ga+=8)for(let s=-85;s<=85;s+=17){
 const a=al*D,b=be*D,g=ga*D,cA=Math.cos(a),sA=Math.sin(a),cB=Math.cos(b),sB=Math.sin(b),cG=Math.cos(g),sG=Math.sin(g);
 const R=[[cA*cG-sA*sB*sG,-cB*sA,cG*sA*sB+cA*sG],[cG*sA+cA*sB*sG,cA*cB,sA*sG-cA*cG*sB],[-cB*sG,sB,cB*cG]];
 const mira=[-R[0][2],-R[1][2]],m=Math.hypot(...mira);if(m<.45)continue;const h=mira.map(v=>v/m),lat=[h[1],-h[0],0];
 const d=[lat[0]*Math.cos(s*D),lat[1]*Math.cos(s*D),Math.sin(s*D)];
 const x=d[0]*R[0][0]+d[1]*R[1][0]+d[2]*R[2][0],y=d[0]*R[0][1]+d[1]*R[1][1]+d[2]*R[2][1];
 const r=M.slopeOf(Math.atan2(-y,x)/D,M.level(M.upVec(be,ga)));n++;peor=Math.max(peor,Math.abs(r.deg-Math.abs(s)));if(s&&r.sign!==Math.sign(s))sg++}
return {n,peor,sg}}"""
try:
  with sync_playwright() as pw:
    b=pw.chromium.launch(args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    def new(w=396,h=714,cam=True):
        c=b.new_context(viewport={'width':w,'height':h},device_scale_factor=2,is_mobile=True,has_touch=True,service_workers='block'); p=c.new_page(); p.errs=[]; p.on('pageerror',lambda e:p.errs.append(str(e)))
        p.add_init_script("""window._cam=0;const g=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);navigator.mediaDevices.getUserMedia=async(c)=>{window._cam++;%s const s=await g({video:true});window._s=s;return s}"""%('' if cam else "throw new DOMException('no','NotAllowedError');"))
        p.route('**/*',lambda r:r.continue_() if '127.0.0.1' in r.request.url else r.abort())
        p.goto('http://127.0.0.1:8133/index.html'); p.wait_for_timeout(2300)
        p.evaluate("document.querySelector('#legalOk')?.click();document.querySelector('#tpMeasure').click();window._o=[90,0];setInterval(()=>window._o&&dispatchEvent(new DeviceOrientationEvent('deviceorientation',{alpha:0,beta:_o[0],gamma:_o[1]})),30)"); p.wait_for_timeout(400); return p
    V=lambda p:p.evaluate("({deg:slDeg.textContent,pct:slPct.textContent,rel:slRatio.textContent,ayuda:slHint.textContent,on:!slopeTool.hidden,msg:slHint.classList.contains('note')?slHint.textContent:'',lente:slLens.innerText.trim(),cam:slCam.getAttribute('aria-pressed')=='true',vivo:!!(window._s&&_s.active),cams:_cam})")
    def girar(p,a):   # arrastra la manija hasta el ángulo a (positivo = sube hacia la derecha)
        import math
        for _ in range(14):   # el giro es relativo y según la velocidad: se repite hasta llegar, como haría una persona
            r=p.evaluate("(()=>{const h=slHandle.getBoundingClientRect(),t=slopeTool.getBoundingClientRect();return [h.x+h.width/2,h.y+h.height/2,t.x,t.y,+slRot.style.transform.match(/rotate\\((.+)deg/)[1]]})()")
            f=((-a-r[4]+540)%360)-180
            if abs(f)<.06: break
            p.mouse.move(r[0],r[1]); p.mouse.down(); g0=math.atan2(r[1]-r[3],r[0]-r[2]); fino=abs(f)<=2.5
            m=math.radians(f/.12 if fino else f*(1 if abs(f)>25 else 1.3)); n=max(2,math.ceil(abs(math.degrees(m))/.5)) if fino else 8   # despacio: pasos de medio grado de dedo, a unos 9 grados por segundo
            for i in range(1,n+1):
                if fino: p.wait_for_timeout(50)
                p.mouse.move(r[2]+130*math.cos(g0+m*i/n),r[3]+130*math.sin(g0+m*i/n))
            p.mouse.up(); p.wait_for_timeout(40)
        p.wait_for_timeout(150)
    p=new()
    r=p.evaluate(SIM); ck('cuenta contra la simulacion 3D (error en grados)',r['peor']<0.01 and r['sg']==0 and r['n']>3000,r)
    T=lambda d:p.evaluate("d=>MedidorPendientes.texts(d)",d)
    ck('porcentaje siempre con un decimal',[T(x)['pct'] for x in (82.1,87,5)]==['720,7 %','1.908,1 %','8,7 %'],[T(x)['pct'] for x in (82.1,87,5)])
    ck('cerca de la vertical: numeros, nunca la palabra',[(T(x)['pct'],T(x)['ratio']) for x in (80,86.9,87.1,88.4,89,89.9,90)]==[('567,1 %','Sube 1 m cada 0,18 m'),('1.846,4 %','Sube 1 m cada 0,05 m'),('1.974,0 %','Sube 1 m cada 0,05 m'),('3.580,1 %','Sube 1 m cada 0,03 m'),('5.729,0 %','Sube 1 m cada 0,02 m'),('57.295,7 %',''),('∞ %','')],[(T(x)['pct'],T(x)['ratio']) for x in (80,86.9,87.1,88.4,89,89.9,90)])
    ck('45 grados = 100 % = sube 1 m cada 1 m',T(45)=={'deg':'45,0°','pct':'100,0 %','ratio':'Sube 1 m cada 1 m'},T(45)); ck('18,43 grados = 33,3 % = sube 1 m cada 3 m',T(18.4349)=={'deg':'18,4°','pct':'33,3 %','ratio':'Sube 1 m cada 3 m'},T(18.4349)); ck('nivelado y vertical',T(0.1)['ratio']=='A nivel' and T(90)['pct']=='∞ %')
    p.evaluate("modeSlopeBtn.click()"); p.wait_for_timeout(900); v=V(p); ck('abre con camara, una sola vez',v['on'] and v['vivo'] and v['cams']==1 and v['msg']=='',v)
    girar(p,30); v=V(p); ck('regla a 30 con el telefono derecho',abs(float(v['deg'][:-1].replace(',','.'))-30)<=.3,v)
    p.evaluate("(()=>{const D=Math.PI/180,roll=12;_o=[Math.asin(Math.cos(roll*D))/D,90*-1]})()"); p.wait_for_timeout(1200)
    v=V(p); n=float(v['deg'][:-1].replace(',','.')); ck('telefono girado 12: cambia 12 el resultado',abs(abs(n-30)-12)<=.6,v)
    p.evaluate("_o=[90,0]"); p.wait_for_timeout(1200)
    A=lambda:p.evaluate("[parseFloat(slAng.textContent.replace(',','.')),slHint.textContent,slBubL.classList.contains('ok'),slBubP.classList.contains('ok'),+slBubL.getAttribute('cx')-131,131-slBubP.getAttribute('cy'),slVials.style.transform]")
    girar(p,30); a=A(); ck('derecho: angulo vivo = pendiente y las dos burbujas en verde',abs(a[0]-30)<=.3 and a[1]=='Medición vertical' and a[2] and a[3],a)
    p.evaluate("_o=[50,0]"); p.wait_for_timeout(1200); a=A(); v=V(p); ck('apuntando hacia abajo: muestra el angulo visto y la pendiente corregida',abs(a[0]-30)<=.3 and a[1]=='Vertical · corregida' and abs(float(v['deg'][:-1].replace(',','.'))-37)<=.4,(a,v['deg'])); ck('apuntando hacia abajo: nivel en verde, plomada corrida hacia abajo',a[2] and not a[3] and a[5]<-5,a)
    p.evaluate("_o=[96,0]"); p.wait_for_timeout(1200); a=A(); ck('apuntando hacia arriba: plomada corrida hacia arriba',a[2] and not a[3] and a[5]>5,a)
    p.evaluate("_o=[84,-90]"); p.wait_for_timeout(1200); a=A(); ck('ladeado con el lado derecho mas alto: nivel corrido a la derecha, plomada en verde',not a[2] and a[3] and a[4]>5,a)
    p.evaluate("_o=[0.01,-90]"); p.wait_for_timeout(1500); a=A(); ck('acostado de costado: burbujas en verde y giradas con el telefono',a[2] and a[3] and a[6]=='rotate(90deg)',a); p.evaluate("_o=[90,0]"); p.wait_for_timeout(1500)
    if CAPTURA:
        for i,(g,o) in enumerate([(33,'[90,0]'),(9,'[84.0,-90]'),(-62,'[90,0]')]):
            p.evaluate("document.querySelectorAll('.toast').forEach(t=>t.remove());_o="+o); p.wait_for_timeout(1200); girar(p,g)
            if i==2: p.evaluate("slPause.click()"); p.wait_for_timeout(100)
            p.screenshot(path=CAPTURA.replace('.png',f'{i}.png'),clip=dict(x=64,y=190,width=332,height=400))
        p.evaluate("slPause.click();_o=[90,0]"); p.wait_for_timeout(1200)
    N=lambda t:float(t.replace('°','').replace(',','.'))
    NIV=lambda:p.evaluate("[slLevel.style.transform,slBubL.getAttribute('cx'),slBubP.getAttribute('cy')]")
    PAR=lambda:p.evaluate("(()=>{const m=(slPar1.getAttribute('d')||'').match(/-?[\\d.]+/g);if(!m)return null;const v=m.map(Number),a=Math.atan2(v[3]-v[1],v[2]-v[0]),c=slLens.clientWidth/2,x=(v[0]+v[2])/2-c,y=(v[1]+v[3])/2-c;return {n:v.length/4,a1:a*180/Math.PI,sep:-x*Math.sin(a)+y*Math.cos(a),largo:parseFloat(slRot.style.width)}})()")
    import math
    import math
    seps=[]
    for g in (0,25,-40,150): girar(p,g); q=PAR(); seps.append(round(q['sep'],1)); ck(f'guia: una sola y paralela al nivel con la regla a {g}',q['n']==1 and abs(q['a1'])<.1,q)
    ck('guia: independiente de la regla desde el arranque',max(seps)-min(seps)<.2 and seps[0]>40,seps); girar(p,20)
    p.evaluate("_o=[84,-90]"); p.wait_for_timeout(1300); q=PAR(); ck('guia paralela al nivel con el telefono ladeado',abs(q['a1']-6)<.3 and q['sep']>0,q); p.evaluate("_o=[90,0]"); p.wait_for_timeout(1300)
    girar(p,25); p.evaluate("slPause.click()"); p.wait_for_timeout(200); a=V(p); n0=NIV(); ck('candado: camara viva',a['ayuda']=='Nivel fijo' and a['vivo'] and p.evaluate("!slVideo.paused&&slPause.getAttribute('aria-pressed')=='true'"),a)
    p.evaluate("_o=[78,-85]"); p.wait_for_timeout(1300); ck('candado: nivel y burbujas no se mueven',NIV()==n0 and V(p)['deg']==a['deg'],NIV())
    girar(p,40); ck('candado: la regla gira y mide contra el nivel fijo',abs(N(V(p)['deg'])-40)<=.3 and NIV()==n0,V(p)['deg'])
    if CAPTURA: girar(p,25); p.screenshot(path=CAPTURA.replace('.png','3.png'),clip=dict(x=64,y=190,width=332,height=450))
    p.evaluate("_o=[5,0]"); p.wait_for_timeout(1300); ck('candado con el telefono acostado: el nivel sigue fijo',NIV()==n0 and V(p)['deg']!='—')
    p.evaluate("slPause.click();_o=[84,-90]"); p.wait_for_timeout(1300); ck('al abrirlo, el nivel vuelve a moverse',NIV()!=n0 and V(p)['ayuda']=='Medición vertical',V(p)); p.evaluate("_o=[90,0]"); p.wait_for_timeout(1300)
    girar(p,25); r=p.evaluate("(()=>{const h=slHandle.getBoundingClientRect();return [h.x+h.width/2,h.y+h.height/2]})()"); vis=[]
    p.mouse.move(*r); p.mouse.down(); p.wait_for_timeout(200); ck('giro fino: al agarrar la manija no salta',V(p)['deg']=='25,0°',V(p)['deg'])
    for i in range(1,31): p.mouse.move(r[0]-i*.13,r[1]-i*.3); p.wait_for_timeout(50); vis.append(N(V(p)['deg']))
    p.mouse.up(); ck('giro fino: 10 px despacio pasan por cada decima, sin saltear',25.3<=vis[-1]<=25.7 and max(b-a for a,b in zip([25]+vis,vis))<=.11,vis)
    r=p.evaluate("(()=>{const h=slHandle.getBoundingClientRect();return [h.x+h.width/2,h.y+h.height/2]})()"); u=N(V(p)['deg']); p.mouse.move(*r); p.mouse.down()
    for i in range(1,13): p.mouse.move(r[0]-i*4,r[1]-i*8); p.wait_for_timeout(8)
    p.mouse.up(); p.wait_for_timeout(100); ck('giro rapido: acompana al dedo',N(V(p)['deg'])-u>25,(u,V(p)['deg']))
    H2="(()=>{const q=e=>{const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]},t=slopeTool.getBoundingClientRect(),a=q(slHandle),b=q(slHandle2),x=q(slBar);return {b,op:Math.abs(Math.atan2(a[1]-t.y,a[0]-t.x)-Math.atan2(t.y-b[1],t.x-b[0]))}})()"
    girar(p,30); q=p.evaluate(H2); ck('segunda perilla en el extremo opuesto',q['op']<.01,q); u=N(V(p)['deg']); p.mouse.move(*q['b']); p.mouse.down()
    for i in range(1,13): p.mouse.move(q['b'][0]+i*4,q['b'][1]+i*5); p.wait_for_timeout(8)
    p.mouse.up(); p.wait_for_timeout(100); ck('segunda perilla: gira la regla',N(V(p)['deg'])-u>12,(u,V(p)['deg']))
    for g in (-84,-60,84):
        girar(p,g); q=p.evaluate("[slData.getBoundingClientRect().top-slHandle.getBoundingClientRect().bottom,slData.getBoundingClientRect().top-slHandle2.getBoundingClientRect().bottom]"); ck(f'las perillas no pisan la tarjeta a {g}',min(q)>=3,q)
    if CAPTURA:
        for i,g in enumerate((-84,3)): girar(p,g); p.screenshot(path=CAPTURA.replace('.png',f'p{i}.png'))
    # guia suelta con la doble flecha
    MV=lambda:p.evaluate("(()=>{const r=slMove.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()")
    def arr(dx,dy):
        m=MV(); p.mouse.move(*m); p.mouse.down()
        for i in range(1,7): p.mouse.move(m[0]+dx*i/6,m[1]+dy*i/6); p.wait_for_timeout(16)
        p.mouse.up(); p.wait_for_timeout(100); return PAR()['sep']
    girar(p,0); ck('regla justo en 0: iluminada',p.evaluate("slRot.classList.contains('snap')"))
    if CAPTURA: p.screenshot(path=CAPTURA.replace('.png','n.png'))
    girar(p,12); ck('regla fuera del tope: normal',not p.evaluate("slRot.classList.contains('snap')"))
    girar(p,20); s0=PAR()['sep']; s1=arr(0,-70); ck('guia: se corre con la doble flecha y cruza el nivel',abs(s1-(s0-70))<1.5 and s1<0,(s0,s1))
    girar(p,50); ck('guia suelta: no la mueve la regla',abs(PAR()['sep']-s1)<.5,PAR())
    p.evaluate("_o=[78,-90]"); p.wait_for_timeout(1300); q=PAR(); s2=arr(-20,60); q2=PAR(); ck('guia suelta: paralela al nivel con el telefono ladeado y corre en su perpendicular',abs(q['a1']-12)<.3 and abs(q['sep']-s1)<.5 and abs(q2['a1']-12)<.3 and abs(s2-(s1+60*math.cos(math.radians(12))+20*math.sin(math.radians(12))))<1.5,(q,q2))
    if CAPTURA: p.screenshot(path=CAPTURA.replace('.png','g.png'))
    s3=arr(0,400); ck('guia: no se sale de la lente',s3<112 and s3>95,s3); m=MV(); p.mouse.move(*m); p.mouse.down(); p.mouse.up(); p.evaluate("_o=[90,0]"); p.wait_for_timeout(1300); girar(p,20); ck('guia: un toque sin arrastrar no la mueve',abs(PAR()['sep']-s3)<.6,PAR()); arr(0,-50)
    # v2-501: la doble flecha no pisa el angulo ni el punto de giro
    for y in (0,-50,50):
        arr(0,y); peor=[99,99]
        for g in (-75,-40,12,40,75):
            girar(p,g); q=p.evaluate("(()=>{const r=slMove.getBoundingClientRect(),a=slAng.getBoundingClientRect(),t=slopeTool.getBoundingClientRect(),x=r.x+12,y=r.y+12;return [Math.hypot(Math.max(a.left-x,0,x-a.right),Math.max(a.top-y,0,y-a.bottom))-12,Math.hypot(x-t.x,y-t.y)-12]})()"); peor=[min(a,b) for a,b in zip(peor,q)]
        ck(f'doble flecha libre del angulo y del centro (guia en {PAR()["sep"]:.0f})',peor[0]>=0 and peor[1]>=8,peor)
    # v2-509: la foto dice si es horizontal o vertical y como estaba el telefono
    p4=new(); p4.locator('#modeSlopeBtn').click(); p4.wait_for_timeout(700); p4.evaluate("(()=>{window._tx=[];const f=CanvasRenderingContext2D.prototype.fillText;CanvasRenderingContext2D.prototype.fillText=function(t){_tx.push(t);return f.apply(this,arguments)}})()")
    for nom,ori,g,quiere,no in (('parado, 20 grados',[90,0],20,['Medición vertical'],'plomada'),('apaisado sobre una tabla, 8 grados',[8,-90],90,['Medición horizontal','8,0°','14,1 %'],'plomada'),('parado, pared a 88 grados',[90,0],88,['Medición vertical','de la plomada'],'zz')):
        p4.evaluate("o=>{_o=o;_tx=[]}",ori); p4.wait_for_timeout(1300)
        if g!=90: girar(p4,g)
        else: girar(p4,90)
        p4.wait_for_timeout(300); p4.evaluate("slShot.click()"); p4.wait_for_timeout(500); t=' | '.join(p4.evaluate('_tx')); ck('foto '+nom,all(q in t for q in quiere) and no not in t,t)
        if CAPTURA: open(CAPTURA.replace('.png','_'+ori.__repr__().replace(' ','')[1:-1]+f'_{g}.jpg'),'wb').write(bytes(p4.evaluate("[...new Uint8Array(MedidorFotos.tray().slice(-1)[0].buf)]")))
    F4=p4.evaluate("MedidorFotos.tray().map(x=>[x.w,x.h,x.k].join())"); ck('foto: apaisada con el telefono apaisado, parada con el telefono parado',F4==['1080,1500,v','1700,1040,h','1080,1500,v'],F4)
    # v2-516: la herramienta acompana al telefono
    Q="(()=>{const a=getComputedStyle(slDataIn).transform.match(/[-\\d.]+/g).map(Number),r=e=>{const q=e.getBoundingClientRect();return [q.x,q.y,q.width,q.height].map(Math.round)},T=r(slData),I=r(slDataIn);return {giro:Math.round(Math.atan2(a[1],a[0])*180/Math.PI),lado:slopeTool.classList.contains('side'),dentro:I[0]>=T[0]&&I[1]>=T[1]&&I[0]+I[2]<=T[0]+T[2]&&I[1]+I[3]<=T[1]+T[3],texto:[...slDataIn.querySelectorAll('.sl-big')].every(e=>{const k=e.children;return k[0].offsetWidth+k[1].offsetWidth+2<=e.clientWidth})&&slRatio.scrollWidth<=slRatio.clientWidth+1&&[...slDataIn.children].reduce((h,e)=>h+e.offsetHeight,0)<=slDataIn.clientHeight,fijos:[slPause,slCam,slShot].map(r).join('|'),cuenta:slHint.textContent,regla:parseFloat(slAng.textContent)}})()"
    p4.add_style_tag(content='#slData,#slData *{font-family:"DejaVu Sans",Verdana,system-ui!important}')   # la mas ancha
    p4.evaluate("_o=[90,0]"); p4.wait_for_timeout(1500); girar(p4,15); p4.wait_for_timeout(300); q0=p4.evaluate(Q)
    for nom,ori,gi in (('a la izquierda',[0.01,-90],90),('a la derecha',[0.01,90],-90)):
        p4.evaluate("o=>_o=o",ori); p4.wait_for_timeout(1800); q=p4.evaluate(Q); ck(f'apaisado {nom}: los datos giran y entran; candado, camara y foto no se mueven',q['giro']==gi and q['lado'] and q['dentro'] and q['texto'] and q['fijos']==q0['fijos'],(q,q0['fijos'])); ck(f'apaisado {nom}: la regla acompana',abs(q['regla']-15)<=.3,q['regla']); girar(p4,-4 if gi==90 else 4); XL=p4.evaluate("(()=>{const b=slDeg.parentNode,o=[slDeg.textContent,slPct.textContent,b.className];slDeg.textContent='89,9°';slPct.textContent='57.295,8 %';b.classList.add('lng','xl');const r=slDeg.offsetWidth+slPct.offsetWidth+2<=b.clientWidth;[slDeg.textContent,slPct.textContent,b.className]=o;return r})()"); ck(f'apaisado {nom}: entra hasta 57.295,8 %',XL); q=p4.evaluate(Q); ck(f'apaisado {nom}: entran los numeros largos',q['texto'],p4.evaluate("slDataIn.innerText")); p4.evaluate("_o=[90,0]"); p4.wait_for_timeout(1800); girar(p4,15)
    # v2-518: el candado fija solo la linea roja y las burbujas; los datos y la foto siguen al telefono
    FIJO="[slLevel.style.transform,slVials.style.transform,slBubL.getAttribute('cx'),slBubP.getAttribute('cy'),slRot.style.transform,slDeg.textContent,slAng.textContent].join('|')"
    p4.evaluate("_o=[6,-90]"); p4.wait_for_timeout(1800); p4.evaluate("slPause.click()"); p4.wait_for_timeout(300); f0=p4.evaluate(FIJO); p4.evaluate("_o=[90,0]"); p4.wait_for_timeout(1800); q=p4.evaluate(Q)
    ck('candado: nivel, burbujas, regla y medida no se mueven al girar el telefono',p4.evaluate(FIJO)==f0,(f0,p4.evaluate(FIJO))); ck('candado: los datos giran igual',q['giro']==0 and not q['lado'] and q['cuenta']=='Nivel fijo',q)
    p4.evaluate("slShot.click()"); p4.wait_for_timeout(600); F5=p4.evaluate("(x=>[x.w,x.h,x.k].join())(MedidorFotos.tray().slice(-1)[0])"); ck('candado: foto parada, medida tomada apaisada',F5=='1080,1500,h',F5)
    p4.evaluate("slPause.click()"); p4.wait_for_timeout(4300); ck('al soltarlo, el nivel vuelve al telefono',p4.evaluate("slVials.style.transform")=='rotate(0deg)' and p4.evaluate("slHint.textContent")=='Medición vertical',p4.evaluate(FIJO)); girar(p4,15)
    # v2-518: topes de la regla en los cuadrantes de la lente, con el nivel inclinado 12 grados y en vivo
    p4.evaluate("window._v=[];navigator.vibrate=x=>{_v.push(x);return true};_o=[78,-90]"); p4.wait_for_timeout(1500); h=p4.evaluate("(()=>{const h=slHandle.getBoundingClientRect(),t=slopeTool.getBoundingClientRect();return [h.x+h.width/2,h.y+h.height/2,t.x,t.y]})()"); p4.evaluate("_v.length=0"); p4.mouse.move(h[0],h[1]); p4.mouse.down(); g=math.atan2(h[1]-h[3],h[0]-h[2]); paradas=[]
    for i in range(1,281):
        a=g+math.radians(i*1.5); p4.mouse.move(h[2]+130*math.cos(a),h[3]+130*math.sin(a)); p4.wait_for_timeout(16); n=p4.evaluate("_v.filter(x=>x==18).length")
        if n>len(paradas): p4.wait_for_timeout(40); paradas.append(round(p4.evaluate("+slRot.style.transform.match(/rotate\\((.+)deg/)[1]"))%360)
    p4.mouse.up(); ck('topes de la regla: 0, 90, 180 y 270 de la lente aunque el nivel este inclinado',set(paradas)=={0,90,180,270} and len(paradas)<=5 and abs(p4.evaluate("+slLevel.style.transform.match(/rotate\\((.+)deg/)[1]"))>10,(paradas,p4.evaluate("slLevel.style.transform"))); p4.evaluate("_o=[90,0]"); p4.wait_for_timeout(1500); girar(p4,15)
    # v2-517: muchas vueltas del telefono y de la regla: el angulo sigue entre 0 y 90
    vs=[]
    for k in range(4):
        for o in (([0.01,-90],[-90,0],[0.01,90],[90,0]) if k>1 else ([0.01,90],[-90,0],[0.01,-90],[90,0])): p4.evaluate("o=>_o=o",o); p4.wait_for_timeout(1100); vs.append(p4.evaluate("parseFloat(slAng.textContent.replace(',','.'))"))
    ck('16 cuartos de vuelta, a los dos lados: el angulo no pasa de 90',all(0<=v<=90 and abs(v-vs[0])<.6 for v in vs),vs)
    # v2-517: con el pulso de la mano (nivel en vivo), cruzar el tope no deja la regla pegada
    PULSO="clearInterval(window._j);window._j=setInterval(()=>{const r=.45*Math.sin(Date.now()/130);_o=[90-Math.abs(r),r>0?90:-90]},25)"; p4.evaluate(PULSO); p4.wait_for_timeout(600)
    # v2-517: dedo lento: del tope a 3 grados mas alla sin sentirla pegada
    p4.evaluate("window._v=[];navigator.vibrate=x=>{_v.push(x);return true}"); RN=lambda:(p4.evaluate("+slRot.style.transform.match(/rotate\\((.+)deg/)[1]")+180)%360-180
    for vel in (8,15,40):
        p4.evaluate("clearInterval(window._j);_o=[90,0]"); p4.wait_for_timeout(900); girar(p4,1.2); h=p4.evaluate("(()=>{const h=slHandle.getBoundingClientRect(),t=slopeTool.getBoundingClientRect();return [h.x+h.width/2,h.y+h.height/2,t.x,t.y]})()"); p4.mouse.move(h[0],h[1]); p4.mouse.down(); g=math.atan2(h[1]-h[3],h[0]-h[2]); tot=0; en=None; t0=time.time()
        while tot<70 and RN()<3: tot=vel*(time.time()-t0); a=g+math.radians(tot); p4.mouse.move(h[2]+130*math.cos(a),h[3]+130*math.sin(a)); p4.wait_for_timeout(15); en=tot if en is None and abs(RN())<.006 else en
        p4.mouse.up(); ck(f'tope con dedo lento ({vel} grados/s): con 12 grados de dedo ya esta a 3 del tope',en is not None and tot-en<=12.5,(round(tot-en,1) if en else None,round(RN(),1)))
    p4.evaluate("window._v=[];navigator.vibrate=x=>{_v.push(x);return true}")
    for vel,giro in ((20,150),(40,150),(90,170)):   # desde 5 grados antes del tope, cruzarlo una vez
        p4.evaluate("clearInterval(_j);_o=[90,0]"); p4.wait_for_timeout(1300); girar(p4,5); p4.evaluate(PULSO); p4.wait_for_timeout(500); p4.evaluate("_v.length=0")
        h=p4.evaluate("(()=>{const h=slHandle.getBoundingClientRect(),t=slopeTool.getBoundingClientRect();return [h.x+h.width/2,h.y+h.height/2,t.x,t.y]})()"); RA=lambda:p4.evaluate("+slRot.style.transform.match(/rotate\\((.+)deg/)[1]"); p4.mouse.move(h[0],h[1]); p4.mouse.down(); g=math.atan2(h[1]-h[3],h[0]-h[2]); tot=0
        while tot<giro and RA()<12: tot+=vel*.03; a=g+math.radians(tot); p4.mouse.move(h[2]+130*math.cos(a),h[3]+130*math.sin(a)); p4.wait_for_timeout(22)
        p4.mouse.up(); n=p4.evaluate("_v.filter(x=>x==18).length"); ck(f'tope con pulso, dedo a {vel} grados/s: atrapa una sola vez y sigue',n==1 and RA()>=8,(n,round(RA(),1),round(tot)))
    p4.evaluate("clearInterval(_j);_o=[90,0]"); p4.wait_for_timeout(1500); girar(p4,15)
    p4.evaluate("_o=[0.01,-90]"); p4.wait_for_timeout(1500); p4.evaluate("_o=[3,-3]"); p4.wait_for_timeout(1500); ck('acostado boca arriba: mantiene la ultima orientacion',p4.evaluate(Q)['giro']==90)
    ck('foto: guarda la posicion del telefono',p4.evaluate("MedidorFotos.tray().map(x=>x.pos).join()")=='parado,apaisado,parado,apaisado',p4.evaluate("MedidorFotos.tray().map(x=>x.pos).join()")); ck('foto h/v: sin errores',not p4.errs,p4.errs); p4.context.close()
    # v2-502: iPad (la pantalla se considera natural en apaisado; el sensor, siempre parado): el nivel queda horizontal en las cuatro posiciones, con y sin window.orientation
    p3=new(820,1180); p3.locator('#modeSlopeBtn').click(); p3.wait_for_timeout(600)
    for wo,an,ty,ori in ((0,90,'portrait-primary',[90,0]),(90,180,'landscape-secondary',[0,-90]),(-90,0,'landscape-primary',[0,90]),(180,270,'portrait-secondary',[-90,0])):
        for con in (True,False):
            p3.evaluate("([w,a,t,o])=>{Object.defineProperty(window,'orientation',{value:w===null?undefined:w,configurable:true});Object.defineProperty(screen,'orientation',{value:{angle:a,type:t},configurable:true});_o=o}",[wo if con else None,an,ty,ori]); p3.wait_for_timeout(1200)
            r=float(p3.evaluate("slLevel.style.transform.match(/rotate\\((.+)deg/)[1]")); r=(r+180)%360-180; ck(f'iPad {ty} (window.orientation {con}): nivel horizontal',min(abs(r),abs(abs(r)-360))<.5,r)
    ck('iPad: sin errores',not p3.errs,p3.errs); p3.context.close()
    # v2-501: sin vibracion (iPhone), un «tic» de sonido por tope; el audio se suspende al cerrar
    p2=new(); p2.evaluate("(()=>{Object.defineProperty(navigator,'vibrate',{value:undefined,configurable:true});window._t=0;const A=AudioContext.prototype,o=A.createOscillator;A.createOscillator=function(){window._ac=this;_t++;return o.call(this)}})()")
    p2.locator('#modeSlopeBtn').click(); p2.wait_for_timeout(1200); girar(p2,8); t0=p2.evaluate('_t'); girar(p2,-8); girar(p2,-30); t1=p2.evaluate('_t'); ck('tic: suena al llegar al tope',t1>t0,(t0,t1)); ck('tic: audio andando',p2.evaluate("_ac.state")=='running'); girar(p2,-40); ck('tic: lejos de los topes no suena',p2.evaluate('_t')==t1)
    p2.locator('#modeSlopeBtn').click(); p2.wait_for_timeout(400); ck('tic: el audio se suspende al cerrar',p2.evaluate("_ac.state")=='suspended'); p2.locator('#modeSlopeBtn').click(); p2.wait_for_timeout(500); ck('tic: vuelve al abrir',p2.evaluate("_ac.state")=='running'); ck('tic: sin errores',not p2.errs,p2.errs); p2.context.close()
    # topes de la regla
    ANG=lambda:float(p.evaluate("slRot.style.transform.match(/rotate\\((.+)deg/)[1]"))
    p.evaluate("window._v=[];navigator.vibrate=x=>{_v.push(x);return true}")
    for ini,obj in ((1.5,0),(88.5,90)):
        girar(p,ini); r=p.evaluate("(()=>{const h=slHandle.getBoundingClientRect(),t=slopeTool.getBoundingClientRect();return [h.x+h.width/2,h.y+h.height/2,t.x,t.y]})()"); g0=math.atan2(r[1]-r[3],r[0]-r[2]); sg=1 if obj==0 else -1; vs=[]
        p.evaluate('_v.length=0')
        p.mouse.move(r[0],r[1]); p.mouse.down()
        for i in range(1,91): p.mouse.move(r[2]+139*math.cos(g0+sg*math.radians(i*.3)),r[3]+139*math.sin(g0+sg*math.radians(i*.3))); p.wait_for_timeout(45); vs.append(round(-ANG(),2))
        p.mouse.up(); n=sum(abs(x-obj)<.006 for x in vs); nv=p.evaluate('_v.splice(0).filter(x=>x==18).length'); ck(f'tope de la regla en {obj}: un toque de vibracion',nv==1,nv); des=[x for x in vs if (x-obj)*sg<-.006]; ck(f'tope de la regla en {obj}: se detiene justo y despues sigue desde ahi',9<=n<=13 and des and abs(des[0]-obj)<.2 and max(abs(a-b) for a,b in zip(vs,vs[1:]))<=.85,(n,vs[::6]))
    Z=lambda:p.evaluate("[slZoomTxt.textContent,slVideo.getBoundingClientRect().width/slArc.getBoundingClientRect().width,slZoomOut.disabled,slZoomIn.disabled]")
    ROLL=lambda:float(p.evaluate("slLevel.style.transform.match(/rotate\\((.+)deg/)[1]"))
    BURB=lambda:float(p.evaluate("slBubL.getAttribute('cx')"))
    def lad(b,g,t=1300): p.evaluate(f"_o=[{b},{g}]"); p.wait_for_timeout(t); return ROLL()
    lad(86,-90); a=p.evaluate("slLevel.classList.contains('snap')"); lad(89.8,-90); ck('nivel enganchado: la linea se destaca',not a and p.evaluate("slLevel.classList.contains('snap')")); p.wait_for_timeout(200); ck('linea mas gruesa y centrada',p.evaluate("[slLevel.offsetHeight,getComputedStyle(slLevel).marginTop]")==[5,'-2.5px'])
    e=[lad(88,-90),lad(89.5,-90),lad(89,-90),lad(88.5,-90)]; ck('tope: engancha en 0 y suelta pasado 1,2 grados',abs(e[0]-2)<.1 and e[1]==0 and e[2]==0 and abs(e[3]-1.5)<.1,e)
    lad(89.5,-90); b0=BURB(); r1=lad(89,-90); ck('tope: la burbuja sigue mostrando la inclinacion real',r1==0 and BURB()>b0>131,(b0,BURB()))
    p.evaluate("slPause.click()"); lad(80,-90); ck('tope: el candado conserva la linea enganchada',ROLL()==0,ROLL()); p.evaluate("slPause.click()")
    L=lambda:p.evaluate("[slLvDeg.textContent,slLvPct.textContent]")
    r=[]
    for be,ga in ((90,0),(80,-90),(89.5,-90),(10,-90)): lad(be,ga); r.append(L())
    ck('renglon rojo: inclinacion del nivel (derecho, 10 grados, enganchado = 0 exacto, de costado)',all(abs(N(x[0])-y)<=.11 and abs(float(x[1][:-2].replace(',','.'))-math.tan(math.radians(y))*100)<=.25 for x,y in zip(r,(0,10,0,10))) and r[2]==['0,0°','0,0 %'],r)
    lad(89.5,-90); lad(89,-90); p.evaluate("slPause.click()"); lad(84,-90); ck('candado sobre el enganche: nivel exactamente 0',L()==['0,0°','0,0 %'] and ROLL()==0,L()); p.evaluate("slPause.click()")
    if CAPTURA: lad(80,-90); p.screenshot(path=CAPTURA.replace('.png','r.png'))
    p.evaluate("window._n=0;const q=slopeTool.getBoundingClientRect(),mk=L.marker(map.containerPointToLatLng([215,150])).addTo(map);mk.on('click',()=>_n++)"); p.wait_for_timeout(300)
    T1=lambda:(p.mouse.click(215,135),p.wait_for_timeout(150),p.evaluate("_n"))[2]
    n1=T1(); p.evaluate("modeSlopeBtn.click()"); p.wait_for_timeout(300); n2=T1(); p.evaluate("modeSlopeBtn.click()"); p.wait_for_timeout(900); ck('con la herramienta abierta, tocar el mapa no abre consultas; cerrada, si',n1==0 and n2==1,(n1,n2))
    ck('tope: tambien a 90',lad(0.5,-90)==90 and abs(lad(3,-90)-87)<.1,ROLL()); lad(90,0); ck('barra de escala oculta',p.evaluate("getComputedStyle(mapScale).display")=='none' and p.evaluate("document.body.classList.contains('center-tool')"))
    girar(p,25); a=V(p); z0=Z(); p.tap('#slZoomIn'); z1=Z(); p.tap('#slZoomIn'); z2=Z(); ck('zoom: acerca de a un paso',z0==['x1',1,True,False] and z1[0]=='x1,5' and abs(z1[1]-1.5)<.01 and z2[0]=='x2' and abs(z2[1]-2)<.01,(z0,z1,z2))
    ck('zoom: el centro de la imagen sigue en el punto de giro y el angulo no cambia',V(p)['deg']==a['deg'] and p.evaluate("(()=>{const v=slVideo.getBoundingClientRect(),t=slopeTool.getBoundingClientRect();return Math.hypot(v.x+v.width/2-t.x,v.y+v.height/2-t.y)<.6})()"))
    if CAPTURA: p.screenshot(path=CAPTURA.replace('.png','4.png'))
    for _ in range(3): p.tap('#slZoomIn')
    ck('zoom: tope x5',Z()[0]=='x5' and Z()[3],Z()); p.tap('#slZoomOut'); ck('zoom: aleja',Z()[0]=='x4' and not Z()[3],Z())
    p.evaluate("slPause.click()"); p.wait_for_timeout(100); p.evaluate("modeSlopeBtn.click()"); p.wait_for_timeout(200); p.evaluate("modeSlopeBtn.click()"); p.wait_for_timeout(700); ck('al reabrir, el candado esta abierto',p.evaluate("slPause.getAttribute('aria-pressed')")=='false'); ck('al reabrir, el zoom vuelve a x1',Z()[0]=='x1',Z())
    p.evaluate("_o=[5,0]"); p.wait_for_timeout(1500); v=V(p); ck('telefono acostado: avisa',v['deg']=='—' and v['ayuda']=='Levantá el teléfono',v)
    p.evaluate("modeSlopeBtn.click()"); p.wait_for_timeout(200); v=V(p); ck('al cerrar se apaga la camara',not v['on'] and not v['vivo'],v)
    p.evaluate("modeScaleBtn.click();modeSlopeBtn.click()"); p.wait_for_timeout(300); ck('abrirla cierra la Escala',p.evaluate("scaleTool.hidden&&!slopeTool.hidden"))
    p.evaluate("modeScaleBtn.click()"); p.wait_for_timeout(300); ck('la Escala la cierra',p.evaluate("!scaleTool.hidden&&slopeTool.hidden")); ck('barra de escala oculta con Escala',p.evaluate("document.body.classList.contains('center-tool')")); p.evaluate("modeScaleBtn.click()")
    p.evaluate("modeSlopeBtn.click()"); p.wait_for_timeout(500); p.evaluate("tpMeasure.click()"); p.wait_for_timeout(900); v=V(p); ck('plegar el menu la cierra',not v['on'] and not v['vivo'],v)
    ck('sin errores',not p.errs,p.errs)
    p=new(); p.evaluate("modeSlopeBtn.click()"); p.wait_for_timeout(900); p.evaluate("document.querySelectorAll('.toast').forEach(t=>t.remove())"); p.tap('#slCam'); p.wait_for_timeout(300); v=V(p); ck('boton de camara: la apaga y sigue midiendo',not v['cam'] and not v['vivo'] and v['deg']=='20,0°' and p.evaluate("slVideo.hidden&&slZoomIn.disabled"),v)
    if CAPTURA: p.screenshot(path=CAPTURA.replace('.png','c.png'))
    p.evaluate("modeSlopeBtn.click();modeSlopeBtn.click()"); p.wait_for_timeout(500); v=V(p); ck('recuerda la camara apagada',not v['cam'] and v['cams']==1,v)
    p.tap('#slCam'); p.wait_for_timeout(700); v=V(p); ck('boton de camara: la prende',v['cam'] and v['vivo'] and v['cams']==2 and p.evaluate("!slVideo.hidden&&!slVideo.paused&&!slZoomIn.disabled"),v); ck('sin errores',not p.errs,p.errs)
    # foto de la medicion
    import base64
    p.evaluate("""(()=>{window._f=[];navigator.canShare=()=>true;navigator.share=async d=>{for(const f of d.files)_f.push({n:f.name,t:f.type,b:await new Promise(r=>{const q=new FileReader();q.onload=()=>r(q.result.split(',')[1]);q.readAsDataURL(f)})})}})()""")
    p.evaluate("updateUserLocation(-40.158,-71.353,6);_o=[82,-90]"); p.wait_for_timeout(1300); girar(p,25)
    def foto(nom):
        p.tap('#slShot'); p.wait_for_timeout(500); f=p.evaluate("(()=>{const o=MedidorFotos.tray().slice(-1)[0],a=new Uint8Array(o.buf);let s='';for(let i=0;i<a.length;i+=8192)s+=String.fromCharCode(...a.subarray(i,i+8192));return {n:o.name,t:'',b:btoa(s)}})()"); d=base64.b64decode(f['b'])
        if CAPTURA: open(CAPTURA.replace('.png',nom+'.jpg'),'wb').write(d)
        return f['n'],f['t'],len(d),d[:3]==b'\xff\xd8\xff',p.evaluate("""async b=>{const i=new Image();i.src='data:image/jpeg;base64,'+b;await i.decode();const c=document.createElement('canvas');c.width=i.width;c.height=i.height;const g=c.getContext('2d');g.drawImage(i,0,0);const m=(x,y)=>[...g.getImageData(x,y,1,1).data].slice(0,3);return {w:i.width,h:i.height,centro:m(540,250),dato:[...g.getImageData(60,1030,960,70).data].filter((v,k)=>k%4==0&&v>200).length}}""",f['b'])
    r=foto('f1'); ck('foto: sale un jpg con la imagen de la camara y los datos',r[0].startswith('pendiente_') and r[0].endswith('.jpg') and r[3] and r[4]['w']==1080 and r[4]['centro'][1]>90 and r[4]['dato']>1500,r)
    ck('foto: avisa y la camara sigue',V(p)['ayuda']=='Foto 1 lista' and p.evaluate('_f.length')==0 and V(p)['vivo'],V(p))
    p.tap('#slCam'); p.wait_for_timeout(300); r=foto('f2'); ck('foto con la camara apagada: fondo negro',max(r[4]['centro'])<40 and r[4]['dato']>1500,r)
    foto('f3'); N3=lambda:p.evaluate("[MedidorFotos.tray().length,slPile.hidden?0:+slPileN.textContent]"); ck('fotos: se acumulan sin salir a compartir',N3()==[3,3] and p.evaluate('_f.length')==0,N3())
    if CAPTURA: p.wait_for_timeout(400); p.screenshot(path=CAPTURA.replace('.png','s0.png'))
    r=p.evaluate("(()=>{const q=e=>e.getBoundingClientRect(),a=q(slPile),b=q(slShot),z=q(slZoom),n=q(slPileN);return [b.left-a.right,n.top-z.bottom,a.width]})()"); ck('miniatura: no toca el boton rojo ni el zoom',r[0]>=8 and r[1]>=0,r)
    ids=lambda:p.evaluate("MedidorFotos.tray().map(o=>o.id+'|'+o.name+'|'+o.t)")
    toque=lambda t:p.evaluate("t=>{const b=[...document.querySelectorAll('.toast button')].find(x=>x.textContent.trim()===t);b.click()}",t)
    a0=ids(); p.tap('#slPile'); p.wait_for_timeout(300); ck('fotos: panel con las tres',p.evaluate("[phTitle.textContent,phGrid.children.length,phModal.hidden]")==['Bandeja transitoria',3,False])
    if CAPTURA: p.screenshot(path=CAPTURA.replace('.png','s1.png'))
    p.tap('#phGrid button:nth-child(2)'); p.wait_for_timeout(300); ck('fotos: ver una en grande',p.evaluate("[phTitle.textContent,phImg.naturalWidth]")==['Foto 2 de 3',1080])
    if CAPTURA: p.screenshot(path=CAPTURA.replace('.png','s2.png'))
    r=p.evaluate("(()=>{const c=document.querySelector('.ph-card').getBoundingClientRect(),f=phFootOne.getBoundingClientRect();return [c.top,innerHeight-c.bottom,c.bottom-f.bottom,f.top-phImg.getBoundingClientRect().bottom]})()"); ck('fotos: el panel entra en la pantalla',min(r)>=0,r)
    p.tap('#phRedo'); p.wait_for_timeout(1100); ck('repetir: vuelve a la lente y avisa',V(p)['ayuda']=='Repetí la foto 2' and p.evaluate("phModal.hidden"),V(p)['ayuda']); p.tap('#slShot'); p.wait_for_timeout(500); a1=ids(); ck('repetir: reemplaza solo la 2',len(a1)==3 and a1[0]==a0[0] and a1[2]==a0[2] and a1[1]!=a0[1] and V(p)['ayuda']=='Foto 2 repetida',(a0,a1))
    p.tap('#slPile'); p.wait_for_timeout(200); p.tap('#phShare'); p.wait_for_timeout(900); r=p.evaluate("_n2=_f.splice(0).map(x=>[x.n,x.t])"); ck('compartir: las tres fotos juntas',len(r)==3 and all(x[1]=='image/jpeg' for x in r) and len({x[0] for x in r})==3,r)
    p.tap('#phPdf'); p.wait_for_timeout(900); r=p.evaluate("_f.splice(0)"); d=base64.b64decode(r[0]['b']); import re
    x=int(re.search(rb'startxref\n(\d+)',d).group(1)); of=[int(m) for m in re.findall(rb'(\d{10}) 00000 n',d[x:])]; ck('compartir: PDF valido con una hoja por foto',len(r)==1 and r[0]['n'].endswith('.pdf') and d[:5]==b'%PDF-' and d[x:x+4]==b'xref' and len(of)==12 and all(d[o:].startswith(b'%d 0 obj'%(k+1)) for k,o in enumerate(of)) and d.count(b'/Type /Page ')==3,(r[0]['n'],len(d),len(of)))
    if CAPTURA: open(CAPTURA.replace('.png','.pdf'),'wb').write(d)
    p.tap('#phGrid button:nth-child(1)'); p.wait_for_timeout(200); p.tap('#phDel'); p.wait_for_timeout(500); p.evaluate("document.querySelector('.toast .toast-xc').click()"); p.wait_for_timeout(400); n1=N3()[0]; p.tap('#phDel'); p.wait_for_timeout(500); toque('Borrar'); p.wait_for_timeout(500); a2=ids(); ck('borrar: pide confirmacion y saca solo esa',n1==3 and a2==a1[1:],(n1,a2))
    p.reload(); p.wait_for_timeout(2300); p.evaluate("modeSlopeBtn.click()"); p.wait_for_timeout(900); ck('fotos: siguen al volver a abrir la app',ids()==a2 and N3()==[2,2],(ids(),a2))
    p.evaluate("document.querySelectorAll('.toast').forEach(t=>t.remove());navigator.canShare=()=>false"); p.tap('#slPile'); p.wait_for_timeout(300)
    with p.expect_download(timeout=5000) as dl: p.tap('#phPdf')
    ck('sin hoja de compartir: se descarga',dl.value.suggested_filename.endswith('.pdf'),dl.value.suggested_filename); p.tap('#phAllDel'); p.wait_for_timeout(500); toque('Borrar'); p.wait_for_timeout(500); ck('borrar todas: vacia y cierra',N3()==[0,0] and p.evaluate("phModal.hidden"),N3()); p.reload(); p.wait_for_timeout(2300); p.evaluate("modeSlopeBtn.click();window._o=[90,0];setInterval(()=>window._o&&dispatchEvent(new DeviceOrientationEvent('deviceorientation',{alpha:0,beta:_o[0],gamma:_o[1]})),30)"); p.wait_for_timeout(900); ck('borrar todas: no vuelven',N3()==[0,0],N3()); p.evaluate("_o=[5,0]"); p.wait_for_timeout(1500); ck('foto: inactiva sin nivel',p.evaluate("slShot.disabled")); ck('sin errores',not p.errs,p.errs)
    p=new(cam=False); p.evaluate("modeSlopeBtn.click()"); p.wait_for_timeout(700); v=V(p); ck('sin permiso de camara: avisa fuera de la lente y el nivel sigue',v['msg']=='Cámara sin permiso' and v['lente']=='' and not v['cam'] and v['deg']!='—',v); p.evaluate("modeSlopeBtn.click();modeSlopeBtn.click()"); p.wait_for_timeout(6500); ck('el aviso se va solo',V(p)['ayuda']=='Medición vertical',V(p)); ck('sin permiso: al reabrir no vuelve a pedirla',V(p)['cams']==1 and not V(p)['cam'],V(p)); ck('sin errores',not p.errs,p.errs)
    for w,h in ((396,714),(375,667),(375,553),(320,568)):
        p=new(w,h); p.evaluate("modeSlopeBtn.click()"); p.wait_for_timeout(600)
        r=p.evaluate("""(()=>{const q=e=>e.getBoundingClientRect(),l=q(slLens),f=q(slFoot),b=q(modeSlopeBtn),s=q(stripBottom),c=q(cmpCol);const d=q(slFoot),k=q(slCam),pz=q(slPause),zi=q(slZoomIn),zo=q(slZoomOut);return {camara:Math.abs(k.right-pz.right)<1&&k.top>pz.bottom&&zi.right<=k.left&&zo.left>=d.left-1&&zi.width>=40&&(x=>x.top>=k.bottom+6&&x.width>=46&&Math.abs(x.width-x.height)<1&&x.bottom<=innerHeight-22&&Math.abs(x.left+x.width/2-l.left-l.width/2)<1&&Math.abs(d.left+d.width/2-l.left-l.width/2)<1)(q(slShot)),pie:d.left-s.right,pieDer:innerWidth-d.right,lente:Math.round(l.width),izq:l.left-s.right,arriba:l.top-c.bottom,abajo:innerHeight-f.bottom,der:innerWidth-l.right,boton:innerHeight-b.bottom,datos:(slData.querySelectorAll('span').forEach(e=>e.style.fontFamily='DejaVu Sans, Verdana, system-ui'),slRatio.textContent='Sube 1 m cada 0,78 m',slHint.textContent='Horizontal · corregida',slData.scrollWidth<=slData.clientWidth)}})()""")
        ck(f'entra en {w}x{h}',r['izq']>=0 and r['abajo']>=0 and r['der']>=20 and r['boton']>=0 and r['arriba']>=0 and r['pie']>=0 and r['pieDer']>=0 and r['datos'] and r['camara'],r)
finally: srv.kill()
print('FALLAS:',bad)
sys.exit(1 if bad else 0)
