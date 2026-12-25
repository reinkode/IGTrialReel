const path = require('node:path');
const os = require('node:os');

function loadConfig(env = process.env) {
  const loginType = env.LOGIN_TYPE || 'facebook';
  if (!['facebook', 'instagram'].includes(loginType)) {
    throw new Error('LOGIN_TYPE debe ser "facebook" o "instagram"');
  }
  const list = (value) => String(value || '').split(',').map((v) => v.trim().toLowerCase()).filter(Boolean);
  // Con IG_APP_ID la gente entra con Instagram; sin él, con Facebook usando APP_ID y APP_SECRET.
  const instagram = Boolean(env.IG_APP_ID && env.IG_APP_SECRET);
  const login = {
    provider: instagram ? 'instagram' : 'facebook',
    appId: instagram ? env.IG_APP_ID : (loginType === 'facebook' && env.APP_ID) || '',
    appSecret: instagram ? env.IG_APP_SECRET : (loginType === 'facebook' && env.APP_SECRET) || '',
    // Configuración de "Facebook Login for Business"; vacío = se piden los permisos uno a uno.
    configId: env.FB_CONFIG_ID || '',
    facebookOrigin: env.FB_AUTH_ORIGIN || 'https://www.facebook.com',
    redirectUri: env.IG_REDIRECT_URI || '',
    authOrigin: env.IG_AUTH_ORIGIN || 'https://www.instagram.com',
    tokenOrigin: env.IG_TOKEN_ORIGIN || 'https://api.instagram.com',
    graphOrigin: env.IG_GRAPH_ORIGIN || 'https://graph.instagram.com',
  };
  const allowedUsers = list(env.ALLOWED_USERS).map((u) => u.replace(/^@/, ''));
  login.enabled = Boolean(login.appId && login.appSecret && login.redirectUri && allowedUsers.length);
  // API_KEY es la llave del dueño: opcional si las personas entran con Instagram.
  if ((env.API_KEY || !login.enabled) && !(env.API_KEY?.length >= 16)) {
    throw new Error('Define API_KEY en .env (mínimo 16 caracteres)');
  }
  // Fuera de la carpeta de la app, para que un nuevo despliegue no borre videos ni historial.
  const dataDir = path.resolve(env.DATA_DIR || path.join(os.homedir(), '.trial-reels-data'));
  return {
    apiKey: env.API_KEY || '',
    login,
    allowedUsers,
    extensionIds: list(env.EXTENSION_IDS || 'celdiapgmhfncgkcefkikcahiiipamlb'),
    tokenKey: env.TOKEN_KEY || login.appSecret,
    contactEmail: env.CONTACT_EMAIL || '',
    // De qué proxy se acepta la IP real del visitante (para los límites de intentos).
    trustProxy: /^\d+$/.test(env.TRUST_PROXY || '') ? Number(env.TRUST_PROXY) : env.TRUST_PROXY || 'loopback',
    host: env.HOST || '127.0.0.1',
    port: Number(env.PORT || 8000),
    loginType,
    graphOrigin: env.GRAPH_API_ORIGIN
      || (loginType === 'instagram' ? 'https://graph.instagram.com' : 'https://graph.facebook.com'),
    ruploadOrigin: env.RUPLOAD_ORIGIN || 'https://rupload.facebook.com',
    version: env.GRAPH_API_VERSION || 'v26.0',
    igUserId: env.IG_USER_ID || '',
    accessToken: env.IG_ACCESS_TOKEN || '',
    appId: env.APP_ID || '',
    appSecret: env.APP_SECRET || '',
    redirectUri: env.REDIRECT_URI || 'http://localhost:8000/auth/callback',
    tlsKeyFile: env.TLS_KEY_FILE || '',
    tlsCertFile: env.TLS_CERT_FILE || '',
    pollIntervalMs: Number(env.POLL_INTERVAL_SECONDS || 30) * 1000,
    pollTimeoutMs: Number(env.POLL_TIMEOUT_SECONDS || 600) * 1000,
    allowFileUpload: env.ALLOW_FILE_UPLOAD === 'true',
    dataDir,
  };
}

module.exports = { loadConfig };
