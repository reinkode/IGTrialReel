// Login con Facebook, equivalente a /login, /callback y /pages del ejemplo de Meta.
const crypto = require('node:crypto');
const express = require('express');

const SCOPES = [
  'business_management',
  'pages_show_list',
  'pages_read_engagement',
  'instagram_basic',
  'instagram_content_publish',
];
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function createAuthRouter(config, accounts) {
  const router = express.Router();
  const states = new Map();

  // Conectar una cuenta cambia los tokens del servidor: solo desde esta máquina.
  router.use((req, res, next) => {
    const host = (req.headers.host || '').replace(/:\d+$/, '');
    if (!LOOPBACK.has(req.socket.remoteAddress) || !LOCAL_HOSTS.has(host) || req.headers['x-forwarded-for']) {
      return res.status(403).json({ error: 'El login solo se permite desde localhost' });
    }
    if (config.loginType !== 'facebook' || !config.appId || !config.appSecret) {
      return res.status(404).json({ error: 'Configura LOGIN_TYPE=facebook, APP_ID y APP_SECRET' });
    }
    next();
  });

  async function graphGet(path, params) {
    const url = new URL(`${config.graphOrigin}/${config.version}/${path}`);
    url.search = new URLSearchParams(params);
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    const body = await res.json();
    if (!res.ok || body.error) throw new Error(body.error?.message || `HTTP ${res.status}`);
    return body;
  }

  router.get('/login', (req, res) => {
    const state = crypto.randomBytes(16).toString('hex');
    states.set(state, Date.now() + 10 * 60_000);
    const url = new URL(`https://www.facebook.com/${config.version}/dialog/oauth`);
    url.search = new URLSearchParams({
      client_id: config.appId,
      redirect_uri: config.redirectUri,
      response_type: 'code',
      scope: SCOPES.join(','),
      state,
    });
    res.redirect(url.toString());
  });

  router.get('/callback', async (req, res) => {
    const { code, state } = req.query;
    const expires = states.get(state);
    states.delete(state);
    if (!code || !expires || expires < Date.now()) {
      return res.status(400).json({ error: 'Login inválido o caducado; empieza en /auth/login' });
    }
    try {
      const app = { client_id: config.appId, client_secret: config.appSecret };
      const short = await graphGet('oauth/access_token', { ...app, redirect_uri: config.redirectUri, code });
      const long = await graphGet('oauth/access_token', {
        ...app, grant_type: 'fb_exchange_token', fb_exchange_token: short.access_token,
      });
      const pages = await graphGet('me/accounts', {
        fields: 'access_token,instagram_business_account{id,username}',
        limit: '100',
        access_token: long.access_token,
      });
      const found = (pages.data || [])
        .filter((p) => p.instagram_business_account)
        .map((p) => ({
          igUserId: p.instagram_business_account.id,
          username: p.instagram_business_account.username,
          token: p.access_token,
        }));
      accounts.add(found);
      res.json({ connected: found.map(({ igUserId, username }) => ({ igUserId, username })) });
    } catch (err) {
      res.status(502).json({ error: err.message });
    }
  });

  return router;
}

module.exports = { createAuthRouter };
