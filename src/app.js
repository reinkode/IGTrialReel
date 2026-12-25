const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const express = require('express');
const multer = require('multer');
const { createGraphClient } = require('./graph');
const { createStore } = require('./store');
const { createAccounts } = require('./accounts');
const { createJobs } = require('./jobs');
const { createAuthRouter } = require('./auth');
const { buildReelRequest } = require('./validate');
const { createVideos } = require('./videos');

const MAX_FILE_BYTES = 300 * 1024 * 1024; // límite de Reels en la referencia de la API

function createApp(config) {
  const graph = createGraphClient(config);
  const accounts = createAccounts(config, createStore(path.join(config.dataDir, 'accounts.json'), {}));
  const videos = createVideos(config.dataDir, MAX_FILE_BYTES);
  const jobs = createJobs({
    config, graph, accounts, discard: videos.discard, store: createStore(path.join(config.dataDir, 'jobs.json'), []),
  });

  const uploadDir = path.join(config.dataDir, 'uploads');
  fs.mkdirSync(uploadDir, { recursive: true });
  const upload = multer({
    dest: uploadDir,
    limits: { fileSize: MAX_FILE_BYTES, files: 1 },
    fileFilter(req, file, cb) {
      if (/\.(mp4|mov)$/i.test(file.originalname)) return cb(null, true);
      cb(Object.assign(new Error('Solo se admiten archivos MP4 o MOV'), { status: 400 }));
    },
  }).single('videoFile');

  const digest = (s) => crypto.createHash('sha256').update(s).digest();
  const expected = digest(config.apiKey);
  const requireApiKey = (req, res, next) => {
    if (crypto.timingSafeEqual(digest(req.get('x-api-key') || ''), expected)) return next();
    res.status(401).json({ error: 'x-api-key ausente o incorrecta' });
  };

  const view = ({ filePath, idempotencyKey, params, ...job }) => ({
    ...job,
    graduationStrategy: params.trial_params.graduation_strategy,
    caption: params.caption,
    videoUrl: params.video_url,
  });

  const app = express();
  app.disable('x-powered-by');
  app.use('/videos', videos.files);
  app.get('/', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));
  app.get('/health', (req, res) => res.json({ ok: true }));
  app.use('/auth', createAuthRouter(config, accounts));

  const api = express.Router();
  api.use(requireApiKey, express.json({ limit: '100kb' }));

  // La extensión lo consulta para saber qué opciones puede enviar.
  api.get('/features', (req, res) => res.json({
    features: ['cover', 'collaborators', 'userTags', 'isAiGenerated', 'disableComments'],
  }));

  api.get('/accounts', (req, res) => res.json({ accounts: accounts.list() }));

  // Solo lectura: las 25 publicaciones más recientes de la cuenta.
  api.get('/media', async (req, res) => {
    const igUserId = accounts.resolveId(req.query.igUserId);
    if (!igUserId) return res.status(400).json({ error: 'Indica un igUserId conectado' });
    const acc = accounts.get(igUserId);
    const { data = [] } = await graph.listMedia(acc);
    const username = await graph.username(acc).catch(() => undefined);
    res.json({ media: data, username });
  });

  api.get('/publishing-limit', async (req, res) => {
    const igUserId = accounts.resolveId(req.query.igUserId);
    if (!igUserId) return res.status(400).json({ error: 'Indica un igUserId conectado' });
    res.json(await graph.publishingLimit(accounts.get(igUserId)));
  });

  api.post('/trial-reels', upload, (req, res) => {
    const reject = (status, body) => {
      if (req.file) fs.rmSync(req.file.path, { force: true });
      if (status >= 400) [req.body.videoUrl, req.body.coverUrl].forEach(videos.discard);
      return res.status(status).json(body);
    };
    // La subida resumable solo existe con Facebook Login.
    if (req.file && (!config.allowFileUpload || config.loginType !== 'facebook')) {
      return reject(400, {
        error: 'Subida de archivos no disponible (requiere ALLOW_FILE_UPLOAD=true y LOGIN_TYPE=facebook). Usa videoUrl.',
      });
    }
    const { errors, params, autoPublish, disableComments } = buildReelRequest(req.body, Boolean(req.file));
    if (errors.length) return reject(400, { error: 'Petición inválida', details: errors });

    const igUserId = accounts.resolveId(req.body.igUserId);
    if (!igUserId) return reject(400, { error: 'Indica un igUserId conectado' });

    // Repetir la petición con la misma Idempotency-Key no crea un reel duplicado.
    const key = req.get('idempotency-key');
    const existing = key && jobs.findByKey(key);
    if (existing) return reject(200, view(existing));

    const job = jobs.create({
      igUserId, params, autoPublish, disableComments, idempotencyKey: key, filePath: req.file?.path,
    });
    res.status(202).location(`/api/trial-reels/${job.id}`).json(view(job));
  });

  api.get('/trial-reels', (req, res) => res.json({ jobs: jobs.list().map(view) }));

  api.get('/trial-reels/:id', (req, res) => {
    const job = jobs.find(req.params.id);
    if (!job) return res.status(404).json({ error: 'No existe' });
    res.json(view(job));
  });

  api.post('/trial-reels/:id/publish', async (req, res) => {
    const job = jobs.find(req.params.id);
    if (!job) return res.status(404).json({ error: 'No existe' });
    if (job.status !== 'ready') {
      return res.status(409).json({ error: `Solo se publica un trial en estado ready (actual: ${job.status})` });
    }
    await jobs.publish(job);
    res.status(job.status === 'published' ? 200 : 502).json(view(job));
  });

  api.use('/videos', videos.api);
  api.use('/covers', videos.covers);

  app.use('/api', api);

  app.use((err, req, res, next) => {
    if (req.file) fs.rmSync(req.file.path, { force: true });
    const status = err.name === 'GraphError' ? 502
      : err.name === 'MulterError' ? 400
        : err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? 'Error interno' : err.message, details: err.details });
  });

  return { app, jobs };
}

module.exports = { createApp };
