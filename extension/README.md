# Comparador de Trial Reels (extensión de Chrome)

Compara los reels que devuelve tu servidor (`GET /api/media`) con los que se ven en la pestaña **Reels**
de tu perfil. Un reel que está en la cuenta pero no en el perfil es un **posible** reel de prueba
(también podría estar archivado u oculto, o no haberse cargado todavía).

## Instalar

1. Abre `chrome://extensions` (en Edge, `edge://extensions`).
2. Activa **Modo de desarrollador**.
3. **Cargar descomprimida** y elige esta carpeta `extension`.

## Pestaña en el perfil

Junto a **Reels** aparece una pestaña con un matraz. Muestra en cuadrícula los posibles reels de prueba.
Al entrar en la pestaña Reels la extensión carga sola el resto de la lista (el matraz aparece atenuado mientras tanto) y después se activa. Para ello baja al final de la página durante dos fotogramas, tapados con una copia fija para que no se note.
Después de actualizar la extensión, pulsa **Recargar** en `chrome://extensions` y recarga Instagram.

## Usar

1. Abre `https://www.instagram.com/TU_USUARIO/reels/` y recarga la página.
2. Espera a que el matraz deje de estar atenuado.
3. Abre la extensión, guarda tu `API_KEY` (solo la primera vez) y pulsa **Comparar**.

## Notas

- Revisa los reels de las últimas 25 publicaciones de la cuenta.
- No publica nada por su cuenta: solo cuando pulsas Share con "Trial" activado.
- La `API_KEY` se guarda sin cifrar en el almacenamiento de la extensión.
- Para usar otro servidor, cambia `SERVER` en `popup.js` y `host_permissions` en `manifest.json`.
- Si Instagram cambia su página, puede dejar de detectar los reels.

Las celdas imitan las de la pestaña Reels. Si el servidor no envía miniatura, "me gusta" o comentarios, la extensión los toma de Instagram (con tu sesión). Las vistas solo llegan desde el servidor; mientras tanto se muestra "–".

Al pulsar una celda, el reel se abre en la misma ventana flotante que los reels normales (`bridge.js`); al cerrarla sigues en la pestaña de prueba. Usa piezas internas de Instagram: si cambian, se abre la página completa del reel. Ctrl+clic lo abre en otra pestaña.

## Publicar un trial reel desde Instagram

En el último paso de "New reel" (solo un video), debajo de **Schedule content**, está el interruptor **Trial** (**Prueba** en español), con los textos de la app móvil.
En **trial settings** se activa **Share to everyone automatically**: envía `SS_PERFORMANCE` en lugar de `MANUAL`.
Activado, al pulsar **Share** Instagram no publica nada: la extensión sube el video a tu servidor y este lo publica
como reel de prueba. Antes de publicar te avisa de lo que no se puede trasladar (recorte, silencio, filtros,
ocultar me gusta, texto alternativo, compartir en Facebook o Threads). No se puede programar.
La portada elegida, colaboradores, personas etiquetadas, etiqueta de IA y desactivar comentarios necesitan el
servidor actualizado. Cambiar solo el formato de recorte en el primer paso no se detecta: se sube el video original.

Al borrar un reel desde su ventana, la pestaña de prueba vuelve a pedir la lista.

Los textos salen en el idioma en que se muestra Instagram: español, inglés, portugués, francés, alemán o italiano (en otro idioma, en inglés). Están en `i18n.js`.

La pestaña solo aparece si hay algún reel de prueba. La primera vez hay que entrar en la pestaña Reels del perfil para que los busque.
