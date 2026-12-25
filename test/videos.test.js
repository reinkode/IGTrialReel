const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadConfig } = require('../src/config');
const { createApp } = require('../src/app');

async function setup(t) {
  const config = loadConfig({
    API_KEY: 'test-api-key-0123456789',
    DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'videos-')),
  });
  const server = http.createServer(createApp(config).app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const auth = { 'x-api-key': config.apiKey };
  const upload = (content, filename, headers = auth) => {
    const form = new FormData();
    form.set('video', new Blob([content]), filename);
    return fetch(`${base}/api/videos`, { method: 'POST', headers, body: form });
  };
  return { base, auth, upload, config };
}

const MP4 = '\0\0\0\x18ftypmp42-contenido';

test('subir, ver en público, listar y borrar', async (t) => {
  const { base, auth, upload } = await setup(t);
  const created = await upload(MP4, 'Mi Video ñ.MP4');
  assert.equal(created.status, 201);
  const video = await created.json();
  assert.match(video.name, /^mi-video-[0-9a-f]{16}\.mp4$/);

  const pub = await fetch(base + video.path);
  assert.equal(pub.status, 200);
  assert.equal(pub.headers.get('content-type'), 'video/mp4');
  assert.equal(await pub.text(), MP4);
  const range = await fetch(base + video.path, { headers: { range: 'bytes=0-3' } });
  assert.equal(range.status, 206);

  const list = await (await fetch(`${base}/api/videos`, { headers: auth })).json();
  assert.deepEqual(list.videos.map((v) => v.name), [video.name]);

  const del = await fetch(`${base}/api/videos/${video.name}`, { method: 'DELETE', headers: auth });
  assert.equal(del.status, 200);
  assert.equal((await fetch(base + video.path)).status, 404);
});

test('exige la API key y rechaza lo que no es video', async (t) => {
  const { base, auth, upload, config } = await setup(t);
  assert.equal((await upload(MP4, 'a.mp4', {})).status, 401);
  assert.equal((await fetch(`${base}/api/videos`)).status, 401);
  assert.equal((await upload('<html></html>', 'a.mp4')).status, 400);
  assert.equal((await upload(MP4, 'a.html')).status, 400);
  const escape = await fetch(`${base}/api/videos/..%2Fjobs.json`, { method: 'DELETE', headers: auth });
  assert.equal(escape.status, 404);
  assert.deepEqual(fs.readdirSync(path.join(config.dataDir, 'videos')), []);
  assert.deepEqual(fs.readdirSync(path.join(config.dataDir, 'uploads')), []);
});

test('las portadas JPEG se suben y borran sin aparecer en la lista de videos', async (t) => {
  const { base, auth } = await setup(t);
  const send = (bytes) => {
    const form = new FormData();
    form.set('cover', new Blob([bytes]), 'cover.jpg');
    return fetch(`${base}/api/covers`, { method: 'POST', headers: auth, body: form });
  };
  assert.equal((await send('no es una imagen')).status, 400);
  const res = await send(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]));
  assert.equal(res.status, 201);
  const cover = await res.json();
  assert.equal((await fetch(base + cover.path)).headers.get('content-type'), 'image/jpeg');
  assert.deepEqual((await (await fetch(`${base}/api/videos`, { headers: auth })).json()).videos, []);
  assert.equal((await fetch(`${base}/api/videos/${cover.name}`, { method: 'DELETE', headers: auth })).status, 200);
});
