# Configurar el inicio de sesión de la extensión

**Con tu app (Unified Login)** se usan `APP_ID`, `APP_SECRET` y el ID de una configuración (`FB_CONFIG_ID`).
Así se puede entrar con Instagram, sin página de Facebook.

## 0. Antes de empezar

- Cada cuenta de Instagram debe ser **profesional**.
- La app de Meta debe pertenecer a un **portafolio comercial**.
- El servidor debe tener HTTPS (`https://api.ytve.site`).

## 1. Subir el código

Sube `src/` completa y `public/index.html`. No subas tu `.env` local encima del del servidor.

## 2. Configurar Meta

En <https://developers.facebook.com/apps>, abre tu app:

1. **Use cases → Instagram API → Customize → API setup with Unified login**: crea una configuración.
   - Permisos: `instagram_basic` e `instagram_content_publish`.
   - Redirect URL: `https://api.ytve.site/auth/instagram/callback`
   - Debe indicar **Instagram Login Compatible**.
   - Copia su **Configuration ID**.
2. En **Facebook Login for Business → Settings**, comprueba que esa dirección esté en *Valid OAuth Redirect URIs*
   y pon el Deauthorize callback URL: `https://api.ytve.site/meta/deauthorize`
3. En **App settings → Basic**:
   - Privacy Policy URL: `https://api.ytve.site/privacy`
   - User data deletion (callback URL): `https://api.ytve.site/meta/data-deletion`

## 3. Variables en el servidor

    LOGIN_TYPE=facebook
    APP_ID=el ID de la app
    APP_SECRET=el secreto de la app (App settings → Basic)
    IG_REDIRECT_URI=https://api.ytve.site/auth/instagram/callback
    ALLOWED_USERS=*
    FB_CONFIG_ID=el Configuration ID
    TOKEN_KEY=una clave aleatoria
    CONTACT_EMAIL=tu correo

`ALLOWED_USERS` es el usuario de **Instagram**; `*` deja entrar a quien Meta permita.
Para generar claves: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`

Reinicia y comprueba `https://api.ytve.site/auth/instagram/config`: debe decir `{"enabled":true,"provider":"instagram"}`.

## 4. Instalar la extensión

En `chrome://extensions` (modo desarrollador), quita la versión anterior y usa **Cargar descomprimida** con
`extension/`. El ID debe ser `celdiapgmhfncgkcefkikcahiiipamlb`; si es otro, ponlo en `EXTENSION_IDS`.

## Caso A: solo testers (empieza aquí)

1. **App roles → Roles → Add People → Instagram Testers**: añade el usuario de cada persona.
2. Cada persona acepta en <https://www.instagram.com/accounts/manage_access/>, pestaña **Tester invites**.
3. Cada persona instala la extensión, pulsa **Iniciar sesión con Instagram** y, en la ventana de Meta, elige entrar
   con Instagram y marca **solo su cuenta**. Meta puede pedirle elegir o crear un portafolio comercial.

**Primera prueba:** publica un reel de prueba con tu cuenta y confirma en el móvil que salió como prueba.

Para retirar a alguien, quítalo de los roles. Para cortarle el acceso al momento, pon los usuarios permitidos
en `ALLOWED_USERS` sin incluirlo y reinicia.

## Caso B: abrirlo a cualquiera (más adelante)

1. **Verificación del negocio** en Meta Business.
2. Completa icono y categoría de la app, y revisa que `/privacy` describa lo que de verdad haces.
3. **App Review**: pide *Advanced Access* para los permisos del paso 2, con un video del login y de un envío.
4. Con la aprobación, pasa la app a **Live** y deja `ALLOWED_USERS=*`.
5. Para la Chrome Web Store, quita la línea `"key"` de `manifest.json` y añade el ID de la tienda a `EXTENSION_IDS`.
6. El servidor guarda todo en archivos JSON y es para pocas personas; con muchas conviene una base de datos.

---

## Proteger tus claves

**¿Es mala idea el `.env`?** No: es lo habitual. Lo peligroso es que se pueda descargar, leer o copiar.

- Déjalo **fuera de la carpeta pública** (`public_html`) y con permisos solo para ti: `chmod 600 .env`.
- Si tu hosting tiene un panel de **variables de entorno**, úsalo en lugar del archivo.
- Nunca lo subas a Git, ni lo pegues en chats, capturas o correos.
- **Cambia ya tu `API_KEY`** por una aleatoria nueva.
- Cuando el login funcione y ya no uses la página web de videos, **deja `API_KEY` vacía**: deja de existir una
  llave que lo abre todo. También puedes borrar `IG_USER_ID` e `IG_ACCESS_TOKEN`.
- Activa la verificación en dos pasos en Meta y en tu hosting.

**Si crees que se filtró algo:** cambia `API_KEY`; restablece `APP_SECRET` en el panel de Meta; cambia `TOKEN_KEY`;
borra `sessions.json` en la carpeta de datos y reinicia. Todos tendrán que volver a iniciar sesión.

## Qué hace el código para protegerte

- Ni el secreto de la app ni los tokens de Meta llegan a la extensión.
- Los tokens se guardan cifrados (AES-256-GCM) y de las sesiones solo se guarda una huella.
- Cada persona solo puede ver, subir, publicar y borrar lo suyo.
- El login solo vuelve a las extensiones autorizadas, y el código de entrada es de un solo uso.
- Límite de intentos fallidos, cabeceras de seguridad y borrado de videos tras el envío.

Nada de esto protege si alguien entra en el propio servidor: allí puede leer el `.env`.
