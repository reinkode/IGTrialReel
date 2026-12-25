# Servidor de Trial Reels para Instagram

Servidor Node.js (API JSON) para crear **Trial Reels** con la Instagram Graph API. Toma como base
[insta_reels_publishing_api_sample](https://github.com/fbsamples/reels_publishing_apis/tree/main/insta_reels_publishing_api_sample)
de Meta y le añade `trial_params`.

> Para que cada persona entre con su cuenta, ver **[CONFIGURAR.md](CONFIGURAR.md)**.

## Requisitos

- Node.js 20 o superior.
- Cuenta de Instagram profesional (Business o Creator), pública y elegible para Trial Reels.
- App de Meta con permisos de publicación:
  - Facebook Login: `instagram_basic`, `instagram_content_publish`, `pages_read_engagement` (cuenta vinculada a una página).
  - Instagram Login: `instagram_business_basic`, `instagram_business_content_publish`.

## Instalación

    npm install
    copy .env.example .env      (macOS/Linux: cp .env.example .env)
    npm start

En `.env` define `API_KEY` y elige una de estas opciones:

- **Token fijo:** `LOGIN_TYPE`, `IG_USER_ID` e `IG_ACCESS_TOKEN`.
- **OAuth (solo Facebook Login):** `APP_ID` y `APP_SECRET`, registra `REDIRECT_URI` en tu app de Meta y abre
  `http://localhost:8000/auth/login`. Los tokens quedan en `accounts.json` (en la carpeta de datos) (sin cifrar; no lo compartas).

## Endpoints

Todos los `/api/*` requieren el header `x-api-key`.

| Método | Ruta | Uso |
|---|---|---|
| POST | `/api/trial-reels` | Crear un trial reel (responde 202 con el `id` del job) |
| GET | `/api/trial-reels/:id` | Ver estado y permalink |
| GET | `/api/trial-reels` | Listar jobs |
| POST | `/api/trial-reels/:id/publish` | Publicar un job en `ready` |
| GET | `/api/accounts` | Cuentas conectadas |
| GET | `/api/media` | Últimas 25 publicaciones de la cuenta |
| GET | `/api/publishing-limit` | Uso del límite de publicación (`?igUserId=`) |
| GET | `/health` | Comprobación de vida (sin clave) |

### Crear un trial reel

    curl -X POST http://localhost:8000/api/trial-reels \
      -H "x-api-key: TU_API_KEY" \
      -H "Content-Type: application/json" \
      -H "Idempotency-Key: reel-001" \
      -d '{"videoUrl":"https://tu-dominio.com/video.mp4","caption":"Prueba","graduationStrategy":"MANUAL"}'

En PowerShell:

    Invoke-RestMethod -Method Post -Uri http://localhost:8000/api/trial-reels `
      -Headers @{ "x-api-key" = "TU_API_KEY"; "Idempotency-Key" = "reel-001" } `
      -ContentType "application/json" `
      -Body '{"videoUrl":"https://tu-dominio.com/video.mp4","caption":"Prueba"}'

| Campo | Notas |
|---|---|
| `videoUrl` | Obligatorio. URL pública que Meta pueda descargar |
| `graduationStrategy` | `MANUAL` (por defecto) o `SS_PERFORMANCE` |
| `publish` | `true` por defecto. Con `false` queda en `ready` |
| `caption`, `coverUrl`, `thumbOffset`, `locationId`, `audioName` | Opcionales |
| `igUserId` | Necesario si hay varias cuentas y ninguna en `.env` |

`MANUAL`: compartes el reel con tus seguidores desde la app de Instagram.
`SS_PERFORMANCE`: Instagram lo hace solo si el reel rinde bien.

### Estados

`creating` → `uploading` (solo archivo) → `processing` → `ready` → `publishing` → `published`

- `failed`: ver `error`.
- `publish_unknown`: Meta no confirmó la publicación. **Revisa la cuenta antes de volver a enviar.**

El servidor nunca reintenta `media_publish` por su cuenta. Envía `Idempotency-Key` para que un reintento
de tu cliente no duplique el reel. Un contenedor sin publicar caduca a las 24 horas.

## Gestor de videos

En la página principal (`/`) puedes subir videos MP4 o MOV con tu `API_KEY`, copiar su enlace público y borrarlos.
Se guardan en `.trial-reels-data/videos/`, dentro de la carpeta del usuario (cámbialo con `DATA_DIR`). Cualquiera que tenga el enlace puede ver el video.

La página no envía nada a Instagram: los trial reels se crean desde la extensión. El video y la portada de cada
envío son temporales: el servidor los borra en cuanto Instagram los ha recibido (o si el envío falla).

| Método | Ruta | Uso |
|---|---|---|
| GET | `/api/videos` | Listar |
| POST | `/api/videos` | Subir (campo `video`) |
| DELETE | `/api/videos/:name` | Borrar |

## Subida de archivos locales (desactivada por defecto)

La documentación de Meta muestra `trial_params` con `video_url`, pero **no en sus ejemplos de subida
resumable**. Si Meta ignorase el parámetro, el reel llegaría a tus seguidores. Antes de usarlo, pon
`ALLOW_FILE_UPLOAD=true` (requiere `LOGIN_TYPE=facebook`) y compruébalo en una cuenta de pruebas:

    curl -X POST http://localhost:8000/api/trial-reels -H "x-api-key: TU_API_KEY" -F videoFile=@video.mp4

## Video

MP4 o MOV (moov al inicio), H264 o HEVC, AAC hasta 48 kHz, 23-60 FPS, 9:16 recomendado,
de 3 segundos a 15 minutos, máximo 300 MB.

## Límites de este servidor

- Un solo proceso; los jobs se guardan en `jobs.json` (en la carpeta de datos).
- Escucha en `127.0.0.1`. Para exponerlo, ponlo detrás de HTTPS.
- No programa publicaciones.

## Pruebas

    npm test

Usan una Graph API simulada; no publican nada.

## Referencias

- [Content Publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing)
- [Referencia IG User Media](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media)

## Opciones que usa la extensión

`POST /api/trial-reels` admite además `collaborators` (hasta 3 usuarios), `userTags`, `isAiGenerated` y
`disableComments`. `POST /api/covers` (campo `cover`, JPEG, máx. 8 MB) devuelve el enlace para `coverUrl`.
`GET /api/features` indica a la extensión que el servidor está actualizado.
