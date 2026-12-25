const path = require('node:path');
const os = require('node:os');

function loadConfig(env = process.env) {
  const loginType = env.LOGIN_TYPE || 'facebook';
  if (!['facebook', 'instagram'].includes(loginType)) {
    throw new Error('LOGIN_TYPE debe ser "facebook" o "instagram"');
  }
  if (!env.API_KEY || env.API_KEY.length < 16) {
    throw new Error('Define API_KEY en .env (mínimo 16 caracteres)');
  }
  // Fuera de la carpeta de la app, para que un nuevo despliegue no borre videos ni historial.
  const dataDir = path.resolve(env.DATA_DIR || path.join(os.homedir(), '.trial-reels-data'));
  return {
    apiKey: env.API_KEY,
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
