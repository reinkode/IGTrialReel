const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadConfig } = require('../src/config');
const { createApp } = require('../src/app');

const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));

// Graph API simulada
async function setup(t, behaviour = {}, env = {}) {
  const calls = [];
  let polls = 0;
  let published = false;
  const meta = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString();
      const url = new URL(req.url, 'http://x');
      calls.push({ method: req.method, path: url.pathname, headers: req.headers, raw });
      const send = (body, status = 200) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (url.pathname.endsWith('/media') && req.method === 'GET') return send({ data: [{ id: 'M1' }] });
      if (url.pathname.endsWith('/media')) return send({ id: 'C1' });
      if (url.pathname.includes('/ig-api-upload/')) return send({ success: true });
      if (url.pathname.endsWith('/C1')) {
        const code = published ? 'PUBLISHED' : behaviour.status || (++polls > 1 ? 'FINISHED' : 'IN_PROGRESS');
        return send({ status_code: code });
      }
      if (url.pathname.endsWith('/media_publish')) {
        if (behaviour.publishLost) { published = behaviour.publishLost === 'done'; return send({ error: { message: 'boom' } }, 500); }
        if (behaviour.publishRejected) return send({ error: { message: 'límite', code: 9 } }, 400);
        published = true;
        return send({ id: 'M1' });
      }
      if (url.pathname.endsWith('/M1')) return send({ permalink: 'https://instagram.com/reel/x/' });
      send({ error: { message: 'ruta desconocida' } }, 404);
    });
  });
  const metaUrl = `http://127.0.0.1:${await listen(meta)}`;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'trial-'));
  const config = loadConfig({
    API_KEY: 'test-api-key-0123456789', IG_USER_ID: '123', IG_ACCESS_TOKEN: 'test-token',
    GRAPH_API_ORIGIN: metaUrl, RUPLOAD_ORIGIN: metaUrl, DATA_DIR: dataDir,
    POLL_INTERVAL_SECONDS: '0.01', POLL_TIMEOUT_SECONDS: '0.3', ...env,
  });
  const server = http.createServer(createApp(config).app);
  const base = `http://127.0.0.1:${await listen(server)}`;
  t.after(() => { server.close(); meta.close(); });

  const api = async (p, { method = 'GET', json, form, headers = {} } = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: { 'x-api-key': config.apiKey, ...(json && { 'content-type': 'application/json' }), ...headers },
      body: json ? JSON.stringify(json) : form,
    });
    return { status: res.status, body: await res.json() };
  };
  const settle = async (id) => {
    for (let i = 0; i < 200; i++) {
      const { body } = await api(`/api/trial-reels/${id}`);
      if (['ready', 'published', 'failed', 'publish_unknown'].includes(body.status)) return body;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error('el job no terminó');
  };
  const create = (json, headers) => api('/api/trial-reels', { method: 'POST', json, headers });
  return { api, create, settle, calls, config };
}

const video = { videoUrl: 'https://example.com/v.mp4' };
const publishCalls = (calls) => calls.filter((c) => c.path.endsWith('/media_publish')).length;

test('crea y publica un trial reel', async (t) => {
  const { create, settle, calls } = await setup(t);
  const res = await create({ ...video, caption: 'hola', graduationStrategy: 'SS_PERFORMANCE' });
  assert.equal(res.status, 202);
  const job = await settle(res.body.id);
  assert.equal(job.status, 'published');
  assert.equal(job.permalink, 'https://instagram.com/reel/x/');
  const sent = JSON.parse(calls[0].raw);
  assert.deepEqual(sent.trial_params, { graduation_strategy: 'SS_PERFORMANCE' });
  assert.equal(sent.media_type, 'REELS');
  assert.equal(calls[0].headers.authorization, 'Bearer test-token');
});

test('lista las publicaciones de la cuenta', async (t) => {
  const { api, calls } = await setup(t);
  const res = await api('/api/media');
  assert.deepEqual(res.body, { media: [{ id: 'M1' }] });
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].path, '/v26.0/123/media');
});

test('publish:false deja el trial listo y se publica después', async (t) => {
  const { api, create, settle, calls } = await setup(t);
  const { body } = await create({ ...video, publish: false });
  assert.equal((await settle(body.id)).status, 'ready');
  assert.equal(publishCalls(calls), 0);
  const res = await api(`/api/trial-reels/${body.id}/publish`, { method: 'POST' });
  assert.equal(res.body.status, 'published');
  const again = await api(`/api/trial-reels/${body.id}/publish`, { method: 'POST' });
  assert.equal(again.status, 409);
  assert.equal(publishCalls(calls), 1);
});

test('Idempotency-Key evita duplicados', async (t) => {
  const { create, settle, calls } = await setup(t);
  const a = await create(video, { 'idempotency-key': 'k1' });
  const b = await create(video, { 'idempotency-key': 'k1' });
  assert.equal(b.status, 200);
  assert.equal(a.body.id, b.body.id);
  await settle(a.body.id);
  assert.equal(publishCalls(calls), 1);
});

test('valida la petición y la API key', async (t) => {
  const { api, create, calls } = await setup(t);
  assert.equal((await create({ ...video, graduationStrategy: 'OTRA' })).status, 400);
  assert.equal((await create({})).status, 400);
  assert.equal((await create({ ...video, igUserId: '999' })).status, 400);
  assert.equal((await api('/api/accounts', { headers: { 'x-api-key': 'mala' } })).status, 401);
  assert.equal(calls.length, 0);
});

test('contenedor con ERROR termina en failed', async (t) => {
  const { create, settle, calls } = await setup(t, { status: 'ERROR' });
  const { body } = await create(video);
  assert.equal((await settle(body.id)).status, 'failed');
  assert.equal(publishCalls(calls), 0);
});

test('respuesta perdida al publicar: no reintenta', async (t) => {
  for (const [mode, expected] of [['done', 'published'], ['maybe', 'publish_unknown']]) {
    const { create, settle, calls } = await setup(t, { publishLost: mode });
    const { body } = await create(video);
    assert.equal((await settle(body.id)).status, expected);
    assert.equal(publishCalls(calls), 1);
  }
});

test('publicación rechazada vuelve a ready', async (t) => {
  const { create, settle } = await setup(t, { publishRejected: true });
  const { body } = await create(video);
  const job = await settle(body.id);
  assert.equal(job.status, 'ready');
  assert.equal(job.error.code, 9);
});

const fileForm = () => {
  const form = new FormData();
  form.set('videoFile', new Blob(['video-falso']), 'clip.mp4');
  return form;
};

test('subida de archivo desactivada por defecto', async (t) => {
  const { api, calls } = await setup(t);
  const res = await api('/api/trial-reels', { method: 'POST', form: fileForm() });
  assert.equal(res.status, 400);
  assert.equal(calls.length, 0);
});

test('subida de archivo activada usa rupload', async (t) => {
  const { api, settle, calls, config } = await setup(t, {}, { ALLOW_FILE_UPLOAD: 'true' });
  const { body } = await api('/api/trial-reels', { method: 'POST', form: fileForm() });
  assert.equal((await settle(body.id)).status, 'published');
  const up = calls.find((c) => c.path.includes('/ig-api-upload/'));
  assert.equal(up.headers.file_size, '11');
  assert.equal(up.raw, 'video-falso');
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(fs.readdirSync(path.join(config.dataDir, 'uploads')), []);
});

test('envía colaboradores, etiquetas y etiqueta de IA, y desactiva los comentarios al publicar', async (t) => {
  const { api, create, settle, calls } = await setup(t);
  assert.ok((await api('/api/features')).body.features.includes('cover'));
  const res = await create({
    ...video, collaborators: ['una'], userTags: ['otra.cuenta'], isAiGenerated: true, disableComments: true,
  });
  await settle(res.body.id);
  const sent = JSON.parse(calls[0].raw);
  assert.deepEqual(sent.collaborators, ['una']);
  assert.deepEqual(sent.user_tags, [{ username: 'otra.cuenta' }]);
  assert.equal(sent.is_ai_generated, true);
  assert.equal(sent.disableComments, undefined);
  for (let i = 0; i < 50 && !calls.some((c) => c.method === 'POST' && c.path.endsWith('/M1')); i += 1) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.ok(calls.some((c) => c.method === 'POST' && c.path.endsWith('/M1')));
  assert.equal((await create({ ...video, collaborators: ['a b'] })).status, 400);
});

test('borra del servidor el video y la portada cuando Instagram ya los tiene, o si el envío falla', async (t) => {
  for (const behaviour of [{}, { status: 'ERROR' }]) {
    const { api, create, settle, config } = await setup(t, behaviour);
    const form = new FormData();
    form.set('video', new Blob([Buffer.concat([Buffer.alloc(4), Buffer.from('ftypisom0000')])]), 'clip.mp4');
    const { body: saved } = await api('/api/videos', { method: 'POST', form });
    const dir = path.join(config.dataDir, 'videos');
    assert.equal(fs.readdirSync(dir).length, 1);
    const { body } = await create({ videoUrl: `https://mi-servidor.example${saved.path}` });
    await settle(body.id);
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(fs.readdirSync(dir), []);
  }
});
