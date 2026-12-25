const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadConfig } = require('../src/config');
const { createApp } = require('../src/app');

const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
const EXT = 'abcdefghijklmnopabcdefghijklmnop';
const BACK = `https://${EXT}.chromiumapp.org/`;
const SECRET = 'secreto-de-la-app';
const video = () => new Blob([Buffer.concat([Buffer.alloc(4), Buffer.from('ftypisom0000')])]);

// Instagram simulado: el código de autorización es el nombre de usuario.
async function setup(t, env = {}) {
  const calls = [];
  const meta = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString();
      const url = new URL(req.url, 'http://x');
      calls.push({ method: req.method, path: url.pathname, headers: req.headers, raw });
      const send = (body) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
      const id = (name) => ({ ana: '111', beto: '222', intruso: '333' })[name];
      if (url.pathname === '/oauth/access_token') {
        const name = new URLSearchParams(raw).get('code');
        return send({ access_token: `corto-${name}`, user_id: `9${id(name)}` });
      }
      if (url.pathname === '/access_token') return send({ access_token: url.searchParams.get('access_token').replace('corto', 'largo'), expires_in: 5184000 });
      if (url.pathname.endsWith('/me')) {
        const name = req.headers.authorization.split('-')[1];
        return send({ user_id: id(name), username: name });
      }
      if (url.pathname.endsWith('/media')) return send(req.method === 'GET' ? { data: [] } : { id: 'C1' });
      if (url.pathname.endsWith('/C1')) return send({ status_code: 'FINISHED' });
      if (url.pathname.endsWith('/media_publish')) return send({ id: 'M1' });
      send({ permalink: 'https://instagram.com/reel/x/', username: 'x' });
    });
  });
  const metaUrl = `http://127.0.0.1:${await listen(meta)}`;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'login-'));
  const config = loadConfig({
    IG_APP_ID: '55', IG_APP_SECRET: SECRET, IG_REDIRECT_URI: 'http://localhost/auth/instagram/callback',
    IG_AUTH_ORIGIN: metaUrl, IG_TOKEN_ORIGIN: metaUrl, IG_GRAPH_ORIGIN: metaUrl,
    ALLOWED_USERS: 'ana, @Beto', EXTENSION_IDS: EXT, DATA_DIR: dataDir, POLL_INTERVAL_SECONDS: '0.01', ...env,
  });
  const server = http.createServer(createApp(config).app);
  const base = `http://127.0.0.1:${await listen(server)}`;
  t.after(() => { server.close(); meta.close(); });

  const req = async (p, { token, json, form, headers = {}, method = 'GET' } = {}) => {
    const res = await fetch(base + p, {
      method, redirect: 'manual',
      headers: { ...(token && { authorization: `Bearer ${token}` }), ...(json && { 'content-type': 'application/json' }), ...headers },
      body: json ? JSON.stringify(json) : form,
    });
    const text = await res.text();
    let body = text;
    try { body = JSON.parse(text); } catch { /* HTML */ }
    return { status: res.status, body, headers: res.headers };
  };

  // Recorre el login como lo hacen el navegador y la extensión.
  async function signIn(name) {
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const start = await req(`/auth/instagram/start?redirect=${encodeURIComponent(BACK)}&challenge=${challenge}`);
    const state = new URL(start.headers.get('location')).searchParams.get('state');
    const cookie = start.headers.get('set-cookie').split(';')[0];
    const done = await req(`/auth/instagram/callback?code=${name}&state=${state}`, { headers: { cookie } });
    const back = new URL(done.headers.get('location'));
    const code = back.searchParams.get('code');
    if (!code) return { error: back.searchParams.get('error') };
    const session = await req('/auth/session', { method: 'POST', json: { code, verifier } });
    return { token: session.body.token, code, verifier };
  }
  const upload = async (token) => {
    const form = new FormData();
    form.set('video', video(), 'clip.mp4');
    return (await req('/api/videos', { method: 'POST', token, form })).body;
  };
  return { req, signIn, upload, calls, dataDir };
}

test('login con Instagram: sesión propia, token cifrado y publicación en su cuenta', async (t) => {
  const { req, signIn, upload, calls, dataDir } = await setup(t);
  const { token, code, verifier } = await signIn('ana');
  assert.ok(token);
  assert.equal((await req('/auth/session', { method: 'POST', json: { code, verifier } })).status, 400); // un solo uso
  assert.ok(!fs.readFileSync(path.join(dataDir, 'accounts.json'), 'utf8').includes('largo-ana'));
  assert.ok(!fs.readFileSync(path.join(dataDir, 'sessions.json'), 'utf8').includes(token));

  const saved = await upload(token);
  assert.match(saved.name, /^u111-/);
  const created = await req('/api/trial-reels', { method: 'POST', token, json: { videoUrl: `https://srv.example${saved.path}` } });
  assert.equal(created.status, 202);
  await new Promise((r) => setTimeout(r, 200));
  const call = calls.find((c) => c.method === 'POST' && c.path.endsWith('/111/media'));
  assert.equal(call.headers.authorization, 'Bearer largo-ana');
});

test('cada usuario solo ve y usa lo suyo', async (t) => {
  const { req, signIn, upload } = await setup(t);
  const ana = (await signIn('ana')).token;
  const beto = (await signIn('beto')).token;
  const deAna = await upload(ana);
  assert.equal((await req('/api/videos', { token: beto })).body.videos.length, 0);
  assert.equal((await req(`/api/videos/${deAna.name}`, { method: 'DELETE', token: beto })).status, 404);
  const robo = await req('/api/trial-reels', { method: 'POST', token: beto, json: { videoUrl: `https://srv.example${deAna.path}` } });
  assert.equal(robo.status, 400);
  assert.equal((await req('/api/videos', { token: ana })).body.videos.length, 1); // el rechazo no lo borra
  assert.equal((await req('/api/media?igUserId=111', { token: beto })).status, 400);

  const job = (await req('/api/trial-reels', { method: 'POST', token: ana, headers: { 'idempotency-key': 'k' }, json: { videoUrl: `https://srv.example${deAna.path}` } })).body;
  assert.equal((await req(`/api/trial-reels/${job.id}`, { token: beto })).status, 404);
  assert.equal((await req('/api/trial-reels', { token: beto })).body.jobs.length, 0);
  const otro = await upload(beto);
  const suyo = await req('/api/trial-reels', { method: 'POST', token: beto, headers: { 'idempotency-key': 'k' }, json: { videoUrl: `https://srv.example${otro.path}` } });
  assert.notEqual(suyo.body.id, job.id);
});

test('solo entran los permitidos, solo desde la extensión, y cerrar sesión borra el token', async (t) => {
  const { req, signIn, dataDir } = await setup(t);
  assert.equal((await signIn('intruso')).error, 'not_allowed');
  const otra = await req(`/auth/instagram/start?redirect=${encodeURIComponent('https://evil.example/')}&challenge=${'a'.repeat(43)}`);
  assert.equal(otra.status, 400);
  assert.equal((await req('/auth/instagram/callback?code=ana&state=falso')).status, 400);
  assert.equal((await req('/api/videos', { headers: { 'x-api-key': '' } })).status, 401); // sin API_KEY no hay llave maestra
  const { token } = await signIn('ana');
  await req('/auth/session', { method: 'DELETE', token });
  assert.equal((await req('/api/videos', { token })).status, 401);
  assert.ok(!fs.readFileSync(path.join(dataDir, 'accounts.json'), 'utf8').includes('ana'));
});

test('borrado de datos firmado por Meta, privacidad y límite de intentos', async (t) => {
  const { req, signIn, upload, dataDir } = await setup(t);
  const { token } = await signIn('ana');
  await upload(token);
  const payload = Buffer.from(JSON.stringify({ user_id: '9111' })).toString('base64url');
  const sign = (secret) => `${crypto.createHmac('sha256', secret).update(payload).digest('base64url')}.${payload}`;
  const send = (secret) => req('/meta/data-deletion', { method: 'POST', form: new URLSearchParams({ signed_request: sign(secret) }) });
  assert.equal((await send('otro')).status, 400);
  const ok = await send(SECRET);
  assert.ok(ok.body.confirmation_code);
  assert.equal(fs.readdirSync(path.join(dataDir, 'videos')).length, 0);
  assert.equal((await req('/api/videos', { token })).status, 401);
  assert.equal((await req('/privacy')).status, 200);
  for (let i = 0; i < 25; i += 1) await req('/api/videos', { headers: { 'x-api-key': 'mala' } });
  assert.equal((await req('/api/videos', { headers: { 'x-api-key': 'mala' } })).status, 429);
});

test('con Facebook Login: entra la cuenta de Instagram vinculada a la página y publica con su token', async (t) => {
  const seen = [];
  const graph = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    seen.push({ method: req.method, path: url.pathname, auth: req.headers.authorization });
    const send = (body) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (url.pathname.endsWith('/oauth/access_token')) return send({ access_token: url.searchParams.get('code') || 'largo-usuario' });
    if (url.pathname.endsWith('/me')) return send({ id: '900' });
    if (url.pathname.endsWith('/me/accounts')) {
      return send({ data: [{ access_token: 'token-pagina', instagram_business_account: { id: '111', username: 'ana' } }] });
    }
    if (url.pathname.endsWith('/media')) return send(req.method === 'GET' ? { data: [] } : { id: 'C1' });
    if (url.pathname.endsWith('/C1')) return send({ status_code: 'FINISHED' });
    send({ id: 'M1' });
  });
  const url = `http://127.0.0.1:${await listen(graph)}`;
  t.after(() => graph.close());
  const { req, signIn, upload, dataDir } = await setup(t, {
    IG_APP_ID: '', IG_APP_SECRET: '', APP_ID: '77', APP_SECRET: SECRET, FB_CONFIG_ID: '123',
    FB_AUTH_ORIGIN: url, GRAPH_API_ORIGIN: url,
  });
  assert.deepEqual((await req('/auth/instagram/config')).body, { enabled: true, provider: 'instagram' });
  const start = await req(`/auth/instagram/start?redirect=${encodeURIComponent(BACK)}&challenge=${'a'.repeat(43)}`);
  const dialog = new URL(start.headers.get('location'));
  assert.equal(dialog.searchParams.get('config_id'), '123');
  assert.equal(dialog.searchParams.get('scope'), null);
  const { token } = await signIn('ana');
  assert.ok(token);
  assert.ok(!fs.readFileSync(path.join(dataDir, 'accounts.json'), 'utf8').includes('token-pagina'));
  const saved = await upload(token);
  await req('/api/trial-reels', { method: 'POST', token, json: { videoUrl: `https://srv.example${saved.path}` } });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(seen.find((c) => c.method === 'POST' && c.path.endsWith('/111/media')).auth, 'Bearer token-pagina');
});

test('Unified Login: cuenta asignada sin página de Facebook y token de sistema', async (t) => {
  const seen = [];
  const graph = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    seen.push(url.pathname);
    const send = (body, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (url.searchParams.get('grant_type') === 'fb_exchange_token') return send({ error: { message: 'no' } }, 400);
    if (url.pathname.endsWith('/oauth/access_token')) return send({ access_token: 'token-sistema' });
    if (url.pathname.endsWith('/me')) return send({ id: '900' });
    if (url.pathname.endsWith('/me/assigned_instagram_accounts')) return send({ data: [{ id: '111', username: 'ana' }] });
    return send({ data: [] });
  });
  const url = `http://127.0.0.1:${await listen(graph)}`;
  t.after(() => graph.close());
  const { signIn } = await setup(t, {
    IG_APP_ID: '', IG_APP_SECRET: '', APP_ID: '77', APP_SECRET: SECRET, FB_CONFIG_ID: '123',
    FB_AUTH_ORIGIN: url, GRAPH_API_ORIGIN: url,
  });
  assert.ok((await signIn('ana')).token);
  assert.ok(!seen.some((p) => p.endsWith('/me/accounts')));
});
