"""Prueba: lista «Pendientes y ángulos»: nombre, nota, búsqueda, borrar, copia completa y copia aparte (exportar, vaciar, importar)."""
import sys,subprocess,time,os,json
from playwright.sync_api import sync_playwright
RAIZ=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CAPTURA=sys.argv[1] if len(sys.argv)>1 else ''
srv=subprocess.Popen([sys.executable,'-m','http.server','8139','--bind','127.0.0.1','-d',RAIZ],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(1)
bad=0
def ck(n,c,x=''):
    global bad; bad+=(not c); print('OK ' if c else 'MAL',n,'' if c else x)
# fotos de mentira: [día (0 = hoy), color, grados, porcentaje, lat, lng]
SEMBRAR="""async(L)=>{for(let i=0;i<L.length;i++){const [dia,col,deg,pct,lat,lng]=L[i],c=document.createElement('canvas');c.width=1080;c.height=1500;const g=c.getContext('2d');g.fillStyle='#05080f';g.fillRect(0,0,1080,1500);g.fillStyle=col;g.beginPath();g.arc(540,520,470,0,7);g.fill();g.fillStyle='#fff';g.font='90px sans-serif';g.fillText('foto '+i,400,1200);
 const im=c.toDataURL('image/jpeg',.9),t=Date.now()-dia*864e5+i;const r={id:t,name:'pendiente_'+i+'.jpg',t,w:1080,h:1500,img:im};if(deg){r.deg=deg;r.pct=pct}if(lat!==null){r.lat=lat;r.lng=lng}await MedidorFotos.importAll({fotos:[r]})}}"""
try:
  with sync_playwright() as pw:
    b=pw.chromium.launch()
    def new(w=396,h=760):
        c=b.new_context(viewport={'width':w,'height':h},device_scale_factor=2,is_mobile=True,has_touch=True,service_workers='block',accept_downloads=True); p=c.new_page(); p.errs=[]; p.on('pageerror',lambda e:p.errs.append(str(e)))
        p.route('**/*',lambda r:r.continue_() if '127.0.0.1' in r.request.url else r.abort()); p.goto('http://127.0.0.1:8139/index.html'); p.wait_for_timeout(2500); p.evaluate("document.querySelector('#legalOk')?.click()"); p.wait_for_timeout(400); return p
    def lista(p): p.tap('#tpFolder'); p.wait_for_timeout(300); p.tap('#fmFoto'); p.wait_for_timeout(700)
    T=lambda p:p.evaluate("[...document.querySelectorAll('#fotoItems [data-nm]')].map(e=>e.textContent)")
    N=lambda p:p.evaluate("MedidorFotos.list().length")
    borrar=lambda p:(p.wait_for_timeout(300),p.evaluate("[...document.querySelectorAll('.toast button')].find(b=>b.textContent.trim()=='Borrar').click()"),p.wait_for_timeout(500))
    p=new(); lista(p); ck('lista vacia: lo explica',p.evaluate("fotoItems.textContent.includes('Todavía no hay')&&fotoAll.hidden")); p.tap('#fotoListClose'); p.wait_for_timeout(300); ck('cerrar vuelve a Listas',p.evaluate("fotoList.classList.contains('hidden')&&!folderMenu.classList.contains('hidden')")); p.tap('#fmClose')
    p.evaluate(SEMBRAR,[[3,'#446','',None,None,None],[2,'#844','25,3°','47,3 %',-40.1,-71.2],[0,'#484','12,0°','21,3 %',-38.95,-68.06],[0,'#a83','82,1°','720,7 %',-38.96,-68.07]])
    p.evaluate("folderMenu.classList.contains('hidden')&&0"); p.tap('#tpFolder'); p.wait_for_timeout(300); ck('Listas: cuenta',p.evaluate("fmFotoN.textContent")=='4')
    if CAPTURA: p.screenshot(path=CAPTURA.replace('.png','0.png'))
    r=p.evaluate("['fmPlanoN','fmFotoN'].map(i=>Math.round(document.getElementById(i).getBoundingClientRect().right))"); ck('Listas: numeros encolumnados',abs(r[0]-r[1])<=1,r)
    p.tap('#fmFoto'); p.wait_for_timeout(1200); ck('lista: de la mas nueva a la mas vieja',p.evaluate("[...document.querySelectorAll('#fotoItems .ft-v')].map(e=>e.textContent)")==['82,1° · 720,7 %','12,0° · 21,3 %','25,3° · 47,3 %',''],T(p))
    ck('lista: miniaturas chicas cargadas',p.evaluate("[...document.querySelectorAll('.ft-th')].every(i=>i.naturalWidth==270)")); ck('sin ubicacion: Ir apagado',p.evaluate("[...document.querySelectorAll('#fotoItems button[aria-label=Ir]')].map(b=>b.disabled)")==[False,False,False,True])
    if CAPTURA: p.screenshot(path=CAPTURA.replace('.png','1.png'))
    # nombre y nota
    p.tap('#fotoItems > div:nth-child(3) .ft-open'); p.wait_for_timeout(400); ck('ver: abre esa foto, sin repetir ni borrar todas',p.evaluate("[phTitle.textContent,phRedo.hidden,phFootAll.hidden]")==['Foto 3 de 4',True,True],p.evaluate("phTitle.textContent"))
    ck('nota plegada y disquete apagado al abrir',p.evaluate("[getComputedStyle(phTxt).display,phSave.disabled]")==['none',True]); p.fill('#phName','No va'); p.tap('#phX'); p.wait_for_timeout(500)
    boton=lambda t:(p.evaluate("t=>[...document.querySelectorAll('.toast button')].find(b=>b.textContent.trim()==t).click()",t),p.wait_for_timeout(500))
    ck('salir sin guardar: pregunta',p.evaluate("!phModal.hidden&&[...document.querySelectorAll('.toast')].some(t=>t.textContent.includes('sin guardar'))")); p.evaluate("document.querySelector('.toast .toast-xc').click()"); p.wait_for_timeout(400); ck('cancelar: sigue ahi con lo escrito',p.evaluate("phName.value")=='No va'); p.tap('#phNext'); p.wait_for_timeout(500); boton('Descartar'); ck('descartar: pasa a la otra y no cambia nada',p.evaluate("[phTitle.textContent,phName.value,phSave.disabled]")==['Foto 4 de 4','',True] and not p.evaluate("MedidorFotos.list().some(x=>x.title)")); p.tap('#phPrev'); p.wait_for_timeout(300)
    ck('foto anterior: dice horizontal o vertical al abrirla',p.evaluate("!phKind.hidden&&phKind.textContent")=='Medición horizontal',p.evaluate("phKind.textContent"))
    p.fill('#phName','Techo del galpón'); p.tap('#phNoteBtn'); p.fill('#phTxt','Chapa nueva (lado norte)'); p.wait_for_timeout(200)
    r=p.evaluate("(()=>{const c=document.querySelector('.ph-card').getBoundingClientRect(),i=phImg.getBoundingClientRect(),f=phFootOne.getBoundingClientRect(),m=phMeta.getBoundingClientRect();return [c.top,innerHeight-c.bottom,i.top-m.bottom,f.top-i.bottom,c.bottom-f.bottom,i.height-200]})()"); ck('ver: todo entra en la pantalla',min(r)>=0,r)
    if CAPTURA: p.screenshot(path=CAPTURA.replace('.png','2.png'))
    p.tap('#phSave'); p.wait_for_timeout(400)
    ck('guardar vuelve a la lista, con el nombre nuevo',p.evaluate("phModal.hidden&&!fotoList.classList.contains('hidden')") and T(p)[2]=='Techo del galpón',T(p))
    p.fill('#fotoSearch','norte'); p.wait_for_timeout(300); ck('buscar en la nota',T(p)==['Techo del galpón'] and p.evaluate("fotoAllT.textContent")=='Ver y compartir la foto',T(p))
    p.fill('#fotoSearch','pendiente'); p.wait_for_timeout(300); p.tap('#fotoAll'); p.wait_for_timeout(500); ck('compartir juntas: solo las que se ven',p.evaluate("[phTitle.textContent,phGrid.children.length,phAllDel.hidden]")==['3 fotos',3,True])
    with p.expect_download(timeout=6000) as dl: p.tap('#phPdf')
    d=open(dl.value.path(),'rb').read(); ck('PDF de las que se ven',d.count(b'/Type /Page ')==3,d.count(b'/Type /Page ')); p.tap('#phX'); p.wait_for_timeout(200); p.fill('#fotoSearch',''); p.wait_for_timeout(300)
    # ir
    p.tap('#fotoItems > div:nth-child(3) button[aria-label=Ir]'); p.wait_for_timeout(900); r=p.evaluate("[map.getCenter().lat,map.getCenter().lng,fotoList.classList.contains('hidden')]"); ck('Ir: centra el mapa y cierra',abs(r[0]+40.1)<1e-3 and abs(r[1]+71.2)<1e-3 and r[2],r)
    # siguen al recargar; la herramienta junta solo las de hoy
    p.reload(); p.wait_for_timeout(3300); ck('cuenta al arrancar sin leerlas',p.evaluate("fmFotoN.textContent")=='4' and N(p)==0,p.evaluate("fmFotoN.textContent")); lista(p); ck('nombre y nota siguen',p.evaluate("(x=>[x.title,x.note])(MedidorFotos.list()[1])")==['Techo del galpón','Chapa nueva (lado norte)']); p.tap('#fotoListClose'); p.tap('#fmClose')
    # v2-507: bandeja transitoria
    BJ=lambda p:p.evaluate("[MedidorFotos.tray().length,MedidorFotos.list().length,slPile.hidden?0:+slPileN.textContent,+fmFotoN.textContent]")
    SACAR="async n=>{for(let i=0;i<n;i++){const c=document.createElement('canvas');c.width=1080;c.height=1500;c.getContext('2d').fillStyle=['#a33','#3a3','#33a'][i%3];c.getContext('2d').fillRect(0,0,1080,1500);const b=await new Promise(r=>c.toBlob(r,'image/jpeg'));MedidorFotos.add({name:'pendiente_b'+i+'.jpg',buf:await b.arrayBuffer(),w:1080,h:1500,deg:'5,0°',pct:'8,7 %',lat:-40,lng:-71})}}"
    aviso=lambda p:p.evaluate("[...document.querySelectorAll('.toast')].filter(t=>/sin guardar/.test(t.textContent)).length"); on=lambda p:p.evaluate("MedidorPendientes.isOn()"); toca=lambda i:(p.evaluate("i=>document.getElementById(i).click()",i),p.wait_for_timeout(600))
    abrir=lambda:(p.evaluate("stripBottom.classList.contains('mcol-closed')&&tpMeasure.click()"),p.wait_for_timeout(500),toca('modeSlopeBtn'))   # con el menu desplegado, como se usa
    ck('las guardadas no aparecen en la bandeja',BJ(p)==[0,4,0,4],BJ(p)); abrir(); p.evaluate(SACAR,3); p.wait_for_timeout(300); ck('sacar: van a la bandeja y no a la lista',BJ(p)==[3,4,3,4],BJ(p))
    toca('modeSlopeBtn'); ck('cerrar con fotos: avisa y no cierra',aviso(p)==1 and on(p)); toca('modeSlopeBtn'); ck('un solo aviso',aviso(p)==1)
    if CAPTURA: p.screenshot(path=CAPTURA.replace('.png','4.png'))
    p.evaluate("document.querySelector('.toast .toast-xc').click()"); p.wait_for_timeout(500); ck('cancelar: sigue todo',on(p) and BJ(p)[0]==3)
    for i in ('tpFolder','tpSearch','modePoiBtn','modeScaleBtn'):
        toca(i); ck('avisa tambien con '+i,aviso(p)==1 and on(p) and BJ(p)[0]==3,(aviso(p),on(p))); p.evaluate("document.querySelector('.toast .toast-xc').click()"); p.wait_for_timeout(400)
    toca('modeSlopeBtn'); boton('Ver bandeja'); ck('ver bandeja',p.evaluate("[phTitle.textContent,phGrid.children.length,phAllSave.hidden,phAllDel.hidden]")==['Bandeja transitoria',3,False,False])
    if CAPTURA: p.screenshot(path=CAPTURA.replace('.png','5.png'))
    p.tap('#phGrid button'); p.wait_for_timeout(300); r=p.evaluate("[...phFootOne.children].filter(b=>!b.hidden).map(b=>[b.id,b.scrollWidth<=b.clientWidth,getComputedStyle(b).borderColor,Math.round(b.getBoundingClientRect().top)])"); ck('fila de acciones: disquete primero, mismo borde, mismo renglon y nada cortado',[x[0] for x in r]==['phSave','phShareOne','phRedo','phDel'] and all(x[1] for x in r) and len({(x[2],x[3]) for x in r})==1,r)
    if CAPTURA: p.screenshot(path=CAPTURA.replace('.png','3.png'))
    ck('en la bandeja el disquete esta activo',not p.evaluate("phSave.disabled")); p.fill('#phName','Rampa'); p.tap('#phSave'); p.wait_for_timeout(500); ck('disquete: pasa a la lista con su nombre y sale de la bandeja',BJ(p)==[2,5,2,5] and p.evaluate("MedidorFotos.list().slice(-1)[0].title")=='Rampa' and p.evaluate("phTitle.textContent")=='Foto 1 de 2',BJ(p))
    p.reload(); p.wait_for_timeout(2500); ck('si la app se cierra sola: cuenta bien la lista',p.evaluate("fmFotoN.textContent")=='5'); abrir(); ck('y la bandeja sigue',BJ(p)==[2,5,2,5],BJ(p))
    p.evaluate("slPile.click()"); p.wait_for_timeout(300); p.evaluate("MedidorFotos.tray().length"); p.tap('#phAllSave'); p.wait_for_timeout(500); ck('guardar todas: bandeja vacia y panel cerrado',BJ(p)==[0,7,0,7] and p.evaluate("phModal.hidden"),BJ(p)); toca('modeSlopeBtn'); ck('sin fotos pendientes cierra sin preguntar',aviso(p)==0 and not on(p))
    abrir(); p.evaluate(SACAR,2); p.wait_for_timeout(200); toca('tpFolder'); boton('Cerrar y perderlas'); ck('cerrar y perderlas: vacia la bandeja, no toca la lista y sigue con lo que tocaste',BJ(p)==[0,7,0,7] and not on(p) and p.evaluate("!folderMenu.classList.contains('hidden')"),BJ(p)); p.tap('#fmClose')
    p.reload(); p.wait_for_timeout(2500); p.evaluate("MedidorFotos.load()"); p.wait_for_timeout(500); ck('no vuelven',BJ(p)==[0,7,0,7],BJ(p)); abrir(); p.evaluate(SACAR,1); p.wait_for_timeout(200)
    # copia completa y copia aparte (con una foto en la bandeja, que no tiene que ir)
    with p.expect_download(timeout=8000) as dl: p.evaluate("exportBackup({full:true})")
    F1='/tmp/_copia.geojson'; dl.value.save_as(F1); J=json.load(open(F1)); ck('copia completa: lleva la lista y no la bandeja',len(J['medidor']['fotos']['fotos'])==7)
    with p.expect_download(timeout=8000) as dl: p.evaluate("exportFotos()")
    F2='/tmp/_fotos.json'; dl.value.save_as(F2); ck('copia aparte',json.load(open(F2))['format']=='medidor-fotos')
    FOTO="MedidorFotos.list().map(x=>[x.title||'',x.note||'',x.deg||'',x.pct||'',x.lat,x.t,x.buf.byteLength].join('|'))"; a0=p.evaluate(FOTO)
    p.set_input_files('#importFotosInput',F2); p.wait_for_timeout(1500); ck('importar de nuevo: no duplica',N(p)==7,N(p))
    q=new(); q.set_input_files('#importFotosInput',F2); q.wait_for_timeout(1800); a1=q.evaluate(FOTO); ck('otro telefono, copia aparte: identicas',a1==a0,(a0,a1)); q.reload(); q.wait_for_timeout(2500); q.evaluate("MedidorFotos.load()"); q.wait_for_timeout(500); ck('y quedan guardadas',q.evaluate(FOTO)==a0); ck('sin errores (2)',not q.errs,q.errs); q.context.close()
    q=new(); q.set_input_files('#importFullInput',F1); q.wait_for_timeout(5000); q.evaluate("MedidorFotos.load()"); q.wait_for_timeout(600); ck('otro telefono, copia completa: identicas',q.evaluate(FOTO)==a0,q.evaluate(FOTO)); q.set_input_files('#importPartsInput',F2); q.wait_for_timeout(500); ck('archivo de fotos en otra opcion: avisa',q.evaluate("[...document.querySelectorAll('.toast')].some(t=>t.textContent.includes('copia de fotos'))")); ck('sin errores (3)',not q.errs,q.errs); q.context.close()
    r=p.evaluate("MedidorFotos.importAll({fotos:[{},{id:1,t:1,w:5,h:5,img:'data:text/html;base64,AAAA'},{id:'x',t:1,w:5,h:5,img:'data:image/jpeg;base64,AAAA'}]})"); ck('copia rota: no entra nada',r['bad']==3 and r['added']==0,r)
    # borrar
    p.evaluate(SACAR,3); p.evaluate("slPile.click()"); p.wait_for_timeout(300); p.tap('#phSel'); p.wait_for_timeout(150); ck('bandeja: elegir, acciones apagadas',p.evaluate("[phTitle.textContent,phAllSave.disabled,phShare.disabled,phAllDel.disabled]")==['Elegí fotos',True,True,True]); p.tap('#phGrid button:nth-child(2)'); p.tap('#phGrid button:nth-child(4)'); p.wait_for_timeout(150); ck('bandeja: 2 elegidas',p.evaluate("phTitle.textContent")=='2 elegidas')
    if CAPTURA: p.screenshot(path=CAPTURA.replace('.png','6.png'))
    p.tap('#phAllSave'); p.wait_for_timeout(500); ck('bandeja: guarda solo las elegidas',BJ(p)==[2,9,2,9],BJ(p)); p.tap('#phSel'); p.tap('#phGrid button:nth-child(1)'); p.tap('#phAllDel'); borrar(p); ck('bandeja: borra solo la elegida',BJ(p)==[1,9,1,9] and p.evaluate("phSel.hidden"),BJ(p)); p.tap('#phX')
    toca('modeSlopeBtn'); boton('Cerrar y perderla'); lista(p); p.tap('#fotoItems > div:nth-child(4) button[aria-label=Borrar]'); borrar(p); ck('borrar desde la lista',N(p)==8 and len(T(p))==8 and p.evaluate("fmFotoN.textContent")=='8',(N(p),T(p))); p.tap('#fotoListClose'); p.tap('#fmClose')
    abrir(); p.evaluate(SACAR,2); p.wait_for_timeout(200); p.evaluate("slPile.click()"); p.wait_for_timeout(300); p.tap('#phAllDel'); borrar(p); ck('borrar todas: vacia la bandeja y deja la lista',BJ(p)==[0,8,0,8],BJ(p))
    ck('sin errores',not p.errs,p.errs)
    b.close()
finally: srv.kill()
print('FALLAS:',bad); sys.exit(1 if bad else 0)
