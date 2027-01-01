# Pruebas automáticas

GitHub las corre solas con cada propuesta (*pull request*) y con cada cambio en `main`. Tilde verde: todo bien. Cruz roja: algo falló; conviene no aceptar la propuesta hasta corregirlo.

- `revisar_archivos.py`: misma versión en todos los archivos, `VERSION` de `sw.js` sin cambios, Novedades y `CHANGELOG.md` al día, sintaxis correcta.
- `prueba_poi.py`: ubicar y editar POI desde modo medición, desde la mira y desde la búsqueda; color y tamaño en vivo, deshacer, guardar.
- `prueba_buscar.py`: Buscar lugares ordena por cercanía desde Neuquén, Misiones, Madrid, Londres y una frontera, con y sin GPS, y con fallas de conexión. Usa una muestra fija de lugares: no consulta internet.
- `prueba_ajustes.py`: curvas de nivel (paso elegido, ampliado o reducido), valores viejos guardados y textos de Ajustes.
- `prueba_tarjetas.py`: tarjetas de rumbo y de la mira: datos completos, números encolumnados, tamaño y botones.
- `prueba_pendientes.py`: Pendientes y ángulos: la cuenta contra una simulación en 3D, cámara y sensor simulados, candado, permisos y tamaños de pantalla.
- `prueba_android.py`: Android simulado en tres tamaños de pantalla: botón Atrás, instalar, avisos, Ruta e importar; y que en iPhone nada cambie.
- `prueba_brujula.py`: brújula con un iPhone simulado (sensor, giróscopo y GPS): giros, sensor duro, imanes, caminata, vehículo, apaisado y Android.
- `prueba_fotos.py`: lista «Pendientes y ángulos»: nombre, nota, buscar, borrar, y copia completa y aparte (exportar e importar en otro teléfono).
- `prueba_seleccion.py`: selección múltiple en las ocho listas: elegir, compartir en cada formato, copia, borrar y deshacer.

No forman parte de la app: la app no las carga. Prueban en un navegador Chromium con tamaño de teléfono; no reemplazan la prueba en un iPhone.

Para correrlas a mano: `pip install playwright && playwright install chromium`, y después `python pruebas/prueba_poi.py`.
