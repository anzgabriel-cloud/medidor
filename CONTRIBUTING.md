# Cómo aportar a Medidor de Terrenos

¡Gracias por querer colaborar! Esta guía explica cómo proponer cambios y cómo queda registrado quién hizo qué.

## Licencia y autoría

- El proyecto es de código abierto bajo licencia **MIT** (ver `LICENSE`). Al enviar un aporte aceptás que se publique bajo esa misma licencia.
- Autor y mantenedor: **Gabriel Andrés Anz**.
- El nombre y la fecha de cada aporte quedan guardados automáticamente por GitHub (historial de *commits*, *Contributors* del repositorio). Por eso pedimos que firmes tus *commits* con tu **nombre real o tu usuario habitual** y que cada *commit* tenga un mensaje claro.

## Cómo proponer un cambio

1. Hacé un **fork** del repositorio `anzgabriel-cloud/medidor`.
2. Creá una rama con un nombre descriptivo (por ejemplo `mejora-lista-poi`).
3. Hacé el cambio y probalo en un teléfono (la app está pensada para iPhone/Safari y para usar sin conexión).
4. Enviá una **pull request** explicando qué cambia y por qué. Si es posible, agregá una captura de pantalla.
5. El mantenedor la revisa; si se acepta, tu aporte queda registrado con tu nombre y fecha.

También podés abrir un *issue* para avisar de un error o proponer una idea antes de programar.

## Reglas del proyecto

- **No cambiar `VERSION` en `sw.js`** (hoy `'medidor-v1'`): cambiarla borra los mapas guardados sin conexión de todos los usuarios. Si el cambio necesita tocar `sw.js`, avisá en la pull request.
- Cada cambio con código lleva un **número de versión nuevo** (`2026.12.25-v2-NNN`, que se actualiza en todos los archivos menos `sw.js`) y una entrada en la sección «Novedades» de `index.html` y en `CHANGELOG.md`.
- Los textos de la app están en **español rioplatense (voseo)**. Usar siempre «Hito de altitud».
- **Estilo visual:** color firma ámbar; paneles negros con borde crema; texto crema, datos medidos en blanco, íconos siempre ámbar; botones de un mismo estilo en toda la app. Antes de cambiar el aspecto de algo, mirá cómo lo resuelve el resto de la app y seguí el mismo criterio.
- Sin dependencias externas en tiempo de ejecución: las bibliotecas (Leaflet, Turf, Tailwind, Lucide) están incluidas en el repositorio.
- La app **no es un instrumento certificado**. No agregues textos ni funciones que sugieran valor legal de las mediciones.

## Antes de enviar

- Revisá la sintaxis de los `.js` que tocaste (`node --check archivo.js`).
- Abrí la app, recorré las pantallas que cambiaste y mirá la consola por errores.
- Probá con y sin conexión si tu cambio toca mapas, búsqueda o altitud.
