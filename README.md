# Medidor de Terrenos

**Llegar, ubicarse y medir**

Medir un terreno no es solo medir: es llegar, ubicarse, integrarse al lugar y resolver lo que haga falta en el camino. Por eso la app también navega, guarda puntos, tiene brújula, busca servicios y te dice cuándo se va el sol.

Se usa desde el navegador del teléfono, gratis y sin cuentas: <https://anzgabriel-cloud.github.io/medidor/>

## Estructura del código

Estructura de archivos (los `.js` se cargan desde `index.html` en este orden; comparten el mismo ámbito global):

- **index.html** — Estructura HTML: paneles, ajustes, ayuda y «Novedades». Solo markup y enlaces a CSS/JS.
- **styles.css** — Todos los estilos.
- **backup.js** — Exportación e importación de copias de seguridad en GeoJSON, KML y GPX (sin dependencias de la app).
- **wmm.js** — Modelo magnético WMM2025 (declinación sin conexión, coeficientes oficiales de NOAA).
- **base.js** — Estado, ajustes, unidades y coordenadas, borrador automático, íconos y avisos.
- **inicio.js** — Arranque, modos de medición, bloqueo de la interfaz, nombres por defecto.
- **medir.js** — Arrastre de puntos, etiquetas en vivo, rumbos, historial, dibujo y tarjeta de medidas.
- **brujula.js** — Brújula, navegación, consulta de mediciones (Puntos, Lados, Rumbos, Ángulos, Coord.), diagnóstico de brújula.
- **mapa.js** — Mapa, capas, ubicación y buscador (campo y paneles).
- **buscar.js** — Búsqueda de lugares, coordenadas, rubros y texto libre en el mapa visible; historial de búsquedas.
- **pois.js** — Puntos de interés, hitos de altitud y navegación hacia un POI.
- **guardado.js** — Listas, guardado y carga de mediciones.
- **datos.js** — Exportar / importar copias, borrar todo.
- **altitud.js** — Altitud (modelo de terreno), perfil, suavizado y curvas de nivel.
- **gps.js** — GPS y recorridos.
- **tiras.js** — Barras de íconos (Ajustes/Capas/GPS, Buscar/Medir/Carpeta, herramientas), toque largo, selector de colores, Escala, Pendientes y ángulos (`MedidorPendientes`) y sus fotos (`MedidorFotos`).
- **solluna.js** — Sol y Luna.
- **anillos.js** — Anillos con radio (crear, editar, consulta).
- **rutas.js** — Rutas/senderos a mano alzada.
- **tarjetas.js** — Tarjeta de Consulta compartida.
- **planos.js** — Planos superpuestos (georreferenciar una imagen sobre el mapa).
- **informe.js** — Resumen en PDF de una superficie.
- **app.js** — Archivo vacío (solo un comentario) que el service worker todavía lista.
- **tailwind-3.4.16.js**, **leaflet.js/css**, **turf.min.js**, **lucide.min.js** — Librerías locales.
- **sw.js** — Service worker: guarda la app y permite usarla sin conexión.
- **manifest.webmanifest** e **icon-*.png** — Hacen que la app se pueda instalar (pantalla completa en el iPhone).
- **pruebas/** — Pruebas automáticas (ver [pruebas/README.md](pruebas/README.md)); la app no las usa. GitHub las corre solas en cada propuesta.

## Versión (para no mezclar archivos)

La versión está escrita en varios lugares y deben coincidir; si no, la app avisa «Actualización incompleta»:

- `index.html` → `<meta name="app-version" content="…">`
- `styles.css` → `:root { --app-version: "…"; }`
- `base.js` → `const APP_VERSION = '…';`
- `backup.js` → `const BACKUP_VERSION = '…';`
- el resto de los `.js` de la app → primera línea `window.MV.<nombre> = '…';`

Al publicar cambios de versión, subir siempre todos los archivos de la app juntos. `sw.js` y `manifest.webmanifest` solo se suben si cambian. Si se agrega un `.js` nuevo a la app, hay que sumarlo también a `CORE_FILES` en `sw.js` (sin cambiar `VERSION`).

## Instalar en el iPhone (pantalla completa)

Safari → Compartir → **Añadir a pantalla de inicio**. La app instalada guarda sus datos aparte de Safari: hay que **Exportar** las mediciones y POI en Safari e **Importar** el archivo en la app instalada (los Ajustes se vuelven a configurar).

## Cómo usar

1. Serví la carpeta con un servidor local (necesario para geolocalización y service worker):
   ```bash
   python3 -m http.server 8080
   ```
2. Abrí `http://localhost:8080`

## Notas

- El código está repartido por tema (ver la lista de arriba); cada archivo empieza con un comentario que dice qué contiene.
- Hay texto de ayuda guardado en `brujula.js` (`HELP_TXT`) que hoy no se muestra: queda como material para la nueva ayuda.

## Dónde guarda los datos

Todo queda en el navegador del teléfono, nada se sube a un servidor:

- **localStorage** (claves `medidor_…`): mediciones, POI, ajustes, borrador e historial de búsquedas.
- **IndexedDB**: `medidor_planos_db` (planos superpuestos) y `medidor_fotos_db` (fotos de Pendientes; no van en la copia de seguridad).
- **Caché del service worker**: la app y los mosaicos del mapa.

## Altitud (s.n.m.) y perfil

- Fuente principal: mosaicos de terreno de AWS (Terrarium, ≈30 m, interpolación bilineal). Respaldos: [Open-Meteo](https://open-meteo.com/en/docs/elevation-api) (Copernicus DEM GLO-90, 90 m) y, en último lugar, Open Topo Data (SRTM).
- Hace falta conexión la primera vez; después queda guardada en el navegador (caché por punto y dentro de cada medición).
- Es un modelo de superficie: precisión de varios metros y, bajo monte, incluye la copa de los árboles.
- Superficies: media por malla interior (pesa por área) + mínimo, máximo y desnivel. Distancias y recorridos: perfil con subida y bajada acumuladas.


## Copias de seguridad y mosaicos
- Ajustes → Mis datos: elegir GeoJSON (copia completa), KML (Google Earth) o GPX (GPS). Al importar el formato se detecta solo. Los polígonos con huecos no se importan.
- Ajustes → Mapas (sin conexión) → Mapas guardados: cuenta y borra la caché `medidor-v1-tiles` del service worker (no toca mediciones ni POI). No cambiar `VERSION` en sw.js: borraría también esa caché.
- El service worker guarda los mosaicos pidiéndolos en modo CORS: las respuestas con error (404/500) no se guardan. Si el servidor no admite CORS, se usa el pedido normal.

## Listas y Consulta
- Las listas de POI y Mediciones se ordenan por cercanía a la ubicación GPS (si hay fix); una superficie en la que estás parado figura "estás adentro". Sin GPS mantienen el orden de creación.
- El menú ⋯ de Consulta ofrece Editar, Navegar (solo POI), Ir y Eliminar. Al editar una medición se puede cambiar el nombre.
- Borrar un punto de una superficie o distancia: tocarlo (sin arrastrar) lo selecciona y aparece "Borrar punto"; se recupera con Deshacer. Mínimo 3 puntos en superficie y 2 en distancia. No aplica a recorridos.

## Brújula (Modo vista)
Siempre visible arriba a la derecha (y en cualquier modo mientras hay una Consulta abierta). La **flecha verde** y su línea quedan fijas (hacia donde mirás) y la **rosa de los vientos gira** debajo; la etiqueta verde de abajo muestra el rumbo verdadero (V), el magnético (M) y el punto cardinal, p. ej. «341° V - 358° M - NNO». El mapa no rota. El rumbo sale del sensor del teléfono (corregido por declinación) y del GPS cuando te movés rápido (la etiqueta agrega «- GPS»). En iPhone, la primera vez hay que tocar la brújula para dar el permiso del sensor. Dos tamaños: 1× y 2× (botones a la izquierda).

## Navegación a un POI
La cuerda punteada lleva una etiqueta con rumbo y distancia que se mantiene siempre dentro de la pantalla (zoom o desplazamiento) y se actualiza con el GPS. En el POI donde estás parado (a menos de 15 m) "Navegar" queda desactivado ("Estás aquí"); al llegar, la navegación termina sola.

## Zoom alto en satélite
Donde Esri no tiene imagen a cierto zoom devuelve un mosaico gris "Map data not yet available". La app lo detecta (en zoom ≥ 13) y lo reemplaza por el mosaico del nivel anterior ampliado, hasta 8 niveles arriba. Requiere que el servidor permita leer los píxeles (CORS); si no, se muestra el mosaico tal cual.
Ajustes → Mapas (sin conexión) → "Zoom máximo de la imagen satelital": Automático (detecta el cartel) o un nivel fijo (16/17/18) como respaldo si la detección no funciona.

## Apertura con mala señal y almacenamiento
- `sw.js`: los archivos de la app se piden primero a la red, pero si ya hay copia guardada y la red no responde en 3 s (`NETWORK_TIMEOUT_MS`), se abre desde la copia y la versión nueva queda lista para la próxima vez.
- Ajustes → Mis datos: en una pestaña de Safari el recordatorio salta a los 6 días (el sistema puede borrar los datos de un sitio sin uso por ~7 días); instalada en la pantalla de inicio, a los 14. La app pide además almacenamiento persistente (`navigator.storage.persist()`); si no se concede y no está instalada, Ajustes lo advierte.
- Tests nuevos: `tests/gps-grabacion.test.js`, `tests/sw-y-respaldo.test.js`. Se ejecutan todos con `node --test tests/*.test.js`.

## Declinación magnética (WMM2025)
- `wmm.js` calcula la declinación con el modelo oficial WMM2025 (NOAA/NCEI y BGS), sin conexión. Se verificó contra los 100 valores de prueba de NOAA (`tests/datos/WMM2025_TestValues.txt`, `tests/wmm.test.js`): diferencia máxima 0,005° (el redondeo del archivo oficial).
- El valor manual de Ajustes sigue teniendo prioridad; "Auto" usa el modelo.
- **Vence a fines de 2029.** Entonces NOAA publica WMM2030: regenerar `WMM_COF` con el nuevo `WMM.COF` y actualizar `WMM_EPOCH` / `WMM_VALID_UNTIL`.
- Si `wmm.js` no carga, la app usa la estimación antigua (solo buena cerca de Buenos Aires).

## Ajustes (v2-399)
Menús desplegables, uno abierto a la vez: Pantalla · Mediciones · Altitud · Brújula y GPS · Mapas (sin conexión) · Mis datos · Guía de uso · Ficha técnica · Novedades · Acerca de. Los ids de los controles no cambiaron; el acordeón está en `base.js` (`initSettingsUI`) y `.set-acc` en `styles.css`.

## Documentos del repositorio

- **CHANGELOG.md** — registro de cambios por versión (desde la v2-438).
- **HISTORIAL-ANTERIOR.md** — Novedades de las versiones anteriores (registro incompleto).
- **CONTRIBUTING.md** — cómo aportar código y cómo queda registrado el autor.
- **LICENSE** — licencia MIT.
