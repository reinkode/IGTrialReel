// Inicio de sesión para la extensión (con Facebook o con Instagram, según la app de Meta) y las
// sesiones de cada usuario. El secreto de la app y los tokens no salen del servidor.
const crypto = require('node:crypto');
const express = require('express');

const SCOPES = ['instagram_business_basic', 'instagram_business_content_publish'];
const FACEBOOK_SCOPES = [
  'business_management',
  'pages_show_list',
  'pages_read_engagement',
  'instagram_basic',
  'instagram_content_publish',
];
const DAY = 86_400_000;
const SESSION_TTL = 60 * DAY;
const random = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
const sha256 = (value) => crypto.createHash('sha256').update(value).digest('base64url');

function createLogin({ config, accounts, sessions, limit }) {
  const states = new Map(); // state -> inicio de login pendiente
  const codes = new Map(); // código de un solo uso -> sesión por entregar

  const prune = (map) => {
    for (const [key, value] of map) if (value.expires < Date.now()) map.delete(key);
    while (map.size > 500) map.delete(map.keys().next().value);
  };

  const allowed = (username) => config.allowedUsers.includes('*')
    || config.allowedUsers.includes(String(username).toLowerCase());

  // La sesión se guarda como hash: quien lea el archivo no puede usarla.
  function userFor(token) {
    const found = sessions.data[sha256(token)];
    if (!found || found.expires < Date.now()) return null;
    const account = accounts.info(found.igUserId);
    if (!account || !allowed(account.username)) return null; // quitado de ALLOWED_USERS
    try {
      accounts.get(found.igUserId); // si cambió la clave de cifrado, hay que volver a entrar
    } catch {
      return null;
    }
    return { igUserId: found.igUserId, username: account.username };
  }

  function endSessions(igUserId) {
    const rest = Object.entries(sessions.data).filter(([, s]) => s.igUserId !== igUserId);
    sessions.save(Object.fromEntries(rest));
  }

  async function json(url, options) {
    const res = await fetch(url, { ...options, signal: AbortSignal.timeout(30_000) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.error) throw new Error(body.error?.message || body.error_message || `HTTP ${res.status}`);
    return body;
  }

  // Unified Login y Facebook Login: mismo diálogo y mismo Graph.
  // - Unified Login (con FB_CONFIG_ID): las cuentas de Instagram vienen asignadas, sin página de Facebook.
  // - Si no, es la cuenta vinculada a una página que la persona autoriza.
  async function exchangeFacebook(code) {
    const graph = `${config.graphOrigin}/${config.version}`;
    const app = { client_id: config.login.appId, client_secret: config.login.appSecret };
    const token = (params) => json(`${graph}/oauth/access_token?${new URLSearchParams({ ...app, ...params })}`);
    const short = await token({ redirect_uri: config.login.redirectUri, code });
    const extend = token({ grant_type: 'fb_exchange_token', fb_exchange_token: short.access_token });
    // El token de usuario del sistema no caduca y puede no admitir la ampliación.
    const long = await (config.login.configId ? extend.catch(() => short) : extend);
    const auth = { headers: { Authorization: `Bearer ${long.access_token}` } };
    const list = async (path) => (await json(`${graph}/${path}&limit=100`, auth)).data || [];

    let linked = [];
    if (config.login.configId) {
      const assigned = await list('me/assigned_instagram_accounts?fields=id,username').catch(() => []);
      linked = assigned.map((a) => ({ id: a.id, username: a.username, token: long.access_token }));
    }
    if (!linked.length) {
      const pages = await list('me/accounts?fields=access_token,instagram_business_account{id,username}');
      linked = pages.filter((p) => p.instagram_business_account)
        .map((p) => ({ ...p.instagram_business_account, token: p.access_token }));
    }
    if (!linked.length) return null;
    const account = linked.find((a) => allowed(a.username)) || linked[0];
    const me = await json(`${graph}/me?fields=id`, auth);
    return { igUserId: String(account.id), appUserId: String(me.id), username: account.username, token: account.token };
  }

  async function exchange(code) {
    if (config.login.provider === 'facebook') return exchangeFacebook(code);
    const short = await json(`${config.login.tokenOrigin}/oauth/access_token`, {
      method: 'POST',
      body: new URLSearchParams({
        client_id: config.login.appId,
        client_secret: config.login.appSecret,
        grant_type: 'authorization_code',
        redirect_uri: config.login.redirectUri,
        code,
      }),
    });
    const first = short.data?.[0] || short; // Meta usa las dos formas
    const url = new URL(`${config.login.graphOrigin}/access_token`);
    url.search = new URLSearchParams({
      grant_type: 'ig_exchange_token', client_secret: config.login.appSecret, access_token: first.access_token,
    });
    const long = await json(url);
    const me = await json(`${config.login.graphOrigin}/${config.version}/me?fields=user_id,username`, {
      headers: { Authorization: `Bearer ${long.access_token}` },
    });
    return {
      igUserId: String(me.user_id),
      appUserId: String(first.user_id || me.id || ''),
      username: me.username,
      token: long.access_token,
      expiresAt: Date.now() + (long.expires_in || 60 * 86400) * 1000,
    };
  }

  // El token de Instagram dura 60 días: se renueva solo mientras la persona lo usa.
  async function refresh(igUserId) {
    const account = accounts.info(igUserId);
    if (account?.login !== 'instagram' || Date.now() - account.refreshedAt < 7 * DAY) return;
    accounts.update(igUserId, { refreshedAt: Date.now() });
    try {
      const url = new URL(`${config.login.graphOrigin}/refresh_access_token`);
      url.search = new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: accounts.get(igUserId).token });
      const next = await json(url);
      accounts.update(igUserId, { token: next.access_token, expiresAt: Date.now() + next.expires_in * 1000 });
    } catch (err) {
      console.error(`No se pudo renovar un token: ${err.message}`);
    }
  }

  const router = express.Router();
  router.get('/config', (req, res) => res.json({
    enabled: config.login.enabled,
    // Para el texto del botón: con una configuración de Unified Login se puede entrar con Instagram.
    provider: config.login.configId ? 'instagram' : config.login.provider,
  }));
  router.use((req, res, next) => (config.login.enabled
    ? next() : res.status(404).json({ error: 'El inicio de sesión no está configurado' })));

  // Solo se vuelve a las extensiones de la lista: otra no puede pedir una sesión.
  const validReturn = (value) => config.extensionIds.some((id) => value === `https://${id}.chromiumapp.org/`);

  router.get('/start', limit, (req, res) => {
    const { redirect, challenge } = req.query;
    if (!validReturn(redirect) || !/^[A-Za-z0-9_-]{43}$/.test(challenge || '')) {
      return res.status(400).json({ error: 'Inicia sesión desde la extensión (revisa EXTENSION_IDS)' });
    }
    prune(states);
    const state = random();
    states.set(state, { redirect, challenge, expires: Date.now() + 10 * 60_000 });
    // La cookie ata el retorno al mismo navegador que empezó el login.
    res.cookie('ig_state', state, {
      httpOnly: true, secure: config.login.redirectUri.startsWith('https:'), sameSite: 'lax',
      path: '/auth/instagram', maxAge: 10 * 60_000,
    });
    const params = { client_id: config.login.appId, redirect_uri: config.login.redirectUri, response_type: 'code', state };
    let url;
    if (config.login.provider === 'instagram') {
      url = new URL(`${config.login.authOrigin}/oauth/authorize`);
      params.scope = SCOPES.join(',');
    } else {
      url = new URL(`${config.login.facebookOrigin}/${config.version}/dialog/oauth`);
      if (config.login.configId) {
        // prompt=login: Meta ofrece entrar con Instagram además de con Facebook.
        Object.assign(params, { config_id: config.login.configId, override_default_response_type: 'true', prompt: 'login' });
      } else {
        params.scope = FACEBOOK_SCOPES.join(',');
      }
    }
    url.search = new URLSearchParams(params);
    res.redirect(url.toString());
  });

  router.get('/callback', limit, async (req, res) => {
    const { code, state } = req.query;
    const pending = states.get(state);
    states.delete(state);
    const cookie = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith('ig_state='))?.slice(9);
    if (!pending || pending.expires < Date.now() || cookie !== state) {
      return res.status(400).json({ error: 'Login inválido o caducado; vuelve a empezar desde la extensión' });
    }
    const back = (params) => res.redirect(`${pending.redirect}?${new URLSearchParams(params)}`);
    if (!code) return back({ error: 'denied' });
    try {
      const found = await exchange(code);
      if (!found) return back({ error: 'no_account' });
      const { igUserId, ...account } = found;
      if (!allowed(account.username)) return back({ error: 'not_allowed' });
      accounts.save(igUserId, { ...account, login: config.login.provider, refreshedAt: Date.now() });
      prune(codes);
      const once = random();
      codes.set(once, { igUserId, challenge: pending.challenge, expires: Date.now() + 2 * 60_000 });
      back({ code: once });
    } catch (err) {
      console.error(`Inicio de sesión: ${err.message}`);
      back({ error: 'failed' });
    }
  });

  // La extensión canjea el código con el secreto que solo ella conoce (PKCE).
  const session = express.Router();
  session.post('/', limit, express.json({ limit: '2kb' }), (req, res) => {
    const { code, verifier } = req.body || {};
    const pending = codes.get(code);
    codes.delete(code);
    if (!pending || pending.expires < Date.now() || typeof verifier !== 'string' || sha256(verifier) !== pending.challenge) {
      return res.status(400).json({ error: 'Código inválido o caducado' });
    }
    const token = random();
    const live = Object.entries(sessions.data).filter(([, s]) => s.expires > Date.now());
    sessions.save({ ...Object.fromEntries(live), [sha256(token)]: { igUserId: pending.igUserId, expires: Date.now() + SESSION_TTL } });
    res.json({ token, username: accounts.info(pending.igUserId).username });
  });

  // Cerrar sesión; al cerrar la última se borra también el token de Instagram.
  session.delete('/', (req, res) => {
    const token = (req.get('authorization') || '').replace(/^Bearer /, '');
    const found = sessions.data[sha256(token)];
    if (found) {
      const { [sha256(token)]: gone, ...rest } = sessions.data;
      sessions.save(rest);
      if (!Object.values(rest).some((s) => s.igUserId === found.igUserId)) accounts.remove(found.igUserId);
    }
    res.json({ ok: true });
  });

  return { router, session, userFor, refresh, endSessions };
}

module.exports = { createLogin };
