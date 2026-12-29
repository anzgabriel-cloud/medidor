"""Revisa que la entrega esté completa: misma versión en todos los archivos, sw.js sin tocar, y Novedades y CHANGELOG al día."""
import glob, os, re, subprocess, sys
os.chdir(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
leer = lambda f: open(f, encoding='utf8').read()
fallas = 0
def revisar(que, bien, detalle=''):
    global fallas
    fallas += not bien
    print('OK ' if bien else 'MAL', que, detalle)

html, sw = leer('index.html'), leer('sw.js')
m = re.search(r'name="app-version" content="([^"]+)"', html)
version = m.group(1) if m else ''
revisar('index.html tiene versión', bool(version), version)

encontradas = {}
for f in sorted(glob.glob('*.js')) + ['styles.css', 'index.html']:
    if '.min.' in f or f.startswith(('leaflet', 'tailwind')): continue
    for v in re.findall(r"(?:window\.MV\.\w+ = |APP_VERSION = |BACKUP_VERSION = |--app-version: |content=)['\"](\d{4}\.\d\d\.\d\d-v2-\d+)['\"]", leer(f)):
        encontradas.setdefault(v, set()).add(f)
revisar('todos los archivos con la misma versión', list(encontradas) == [version], {v: len(a) if v == version else sorted(a) for v, a in encontradas.items()})

# Cambiar VERSION borra los mapas guardados sin conexión de todos los usuarios
revisar("sw.js conserva VERSION 'medidor-v1'", re.search(r"VERSION\s*=\s*'medidor-v1'", sw) is not None)

corta = version.split('-')[-2] + '-' + version.split('-')[-1] if version else '?'
revisar('Novedades menciona ' + corta, f'<b>{corta}</b>' in html)
revisar('CHANGELOG menciona ' + corta, f'**{corta}**' in leer('CHANGELOG.md'))

for f in re.findall(r'<script[^>]+src="(?:\./)?([^":?]+\.js)', html):
    revisar('existe ' + f, os.path.exists(f))
for f in sorted(glob.glob('*.js')):
    r = subprocess.run(['node', '--check', f], capture_output=True, text=True)
    if r.returncode: revisar('sintaxis de ' + f, False, r.stderr[:300])
print('FALLAS:', fallas)
sys.exit(1 if fallas else 0)
