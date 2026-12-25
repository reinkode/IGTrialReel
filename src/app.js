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
const { createLogin } = require('./login');
const { createMetaRouter } = require('./meta');
const { createCipher, createCounter, headers } = require('./security');

const MAX_FILE_BYTES = 300 * 1024 * 1024; // límite de Reels en la referencia de la API

function createApp(config) {
  const graph = createGraphClient(config);
  const accounts = createAccounts(config, createStore(path.join(config.dataDir, 'accounts.json'), {}),
    createCipher(config.tokenKey));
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

  // Límites por IP: intentos de login y claves equivocadas.
  const logins = createCounter(40, 10 * 60_000);
  const failures = createCounter(20, 10 * 60_000);
  const tooMany = (res) => res.status(429).json({ error: 'Demasiados intentos; espera unos minutos' });
  const limit = (req, res, next) => {
    if (logins.blocked(req.ip)) return tooMany(res);
    logins.add(req.ip);
    next();
  };

  const sessions = createStore(path.join(config.dataDir, 'sessions.json'), {});
  const login = createLogin({ config, accounts, sessions, limit });

  // Dos formas de entrar: la sesión de Instagram (solo ve lo suyo) o la API_KEY del dueño.
  const digest = (s) => crypto.createHash('sha256').update(s).digest();
  const expected = config.apiKey ? digest(config.apiKey) : null;
  const authenticate = (req, res, next) => {
    if (failures.blocked(req.ip)) return tooMany(res);
    const bearer = req.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
    if (bearer) {
      req.user = login.userFor(bearer);
      if (req.user) {
        login.refresh(req.user.igUserId);
        return next();
      }
    } else if (expected && crypto.timingSafeEqual(digest(req.get('x-api-key') || ''), expected)) return next();
    failures.add(req.ip);
    res.status(401).json({ error: bearer ? 'La sesión caducó: vuelve a iniciar sesión' : 'x-api-key ausente o incorrecta' });
  };
  // Cuenta sobre la que actúa la petición: un usuario nunca puede elegir otra.
  const accountFor = (req, requested) => {
    if (!req.user) return accounts.resolveId(requested);
    return !requested || requested === req.user.igUserId ? req.user.igUserId : null;
  };
  const jobFor = (req) => {
    const job = jobs.find(req.params.id);
    return job && (!req.user || job.igUserId === req.user.igUserId) ? job : null;
  };

  const forget = (igUserId) => {
    login.endSessions(igUserId);
    jobs.removeAll(igUserId);
    videos.removeAll(igUserId);
    accounts.remove(igUserId);
  };
  const sweep = () => videos.sweep(jobs.uses);
  sweep();
  setInterval(sweep, 3_600_000).unref();

  const view = ({ filePath, idempotencyKey, params, ...job }) => ({
    ...job,
    graduationStrategy: params.trial_params.graduation_strategy,
    caption: params.caption,
    videoUrl: params.video_url,
  });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy); // el proxy del hosting indica la IP real
  app.use(headers);
  app.use('/videos', videos.files);
  app.get('/', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));
  app.get('/health', (req, res) => res.json({ ok: true }));
  app.use('/auth/instagram', login.router);
  app.use('/auth/session', login.session);
  app.use('/auth', createAuthRouter(config, accounts));
  app.use(createMetaRouter({ config, accounts, forget }));

  const api = express.Router();
  api.use(authenticate, express.json({ limit: '100kb' }));

  // La extensión lo consulta para saber qué opciones puede enviar.
  api.get('/features', (req, res) => res.json({
    features: ['cover', 'collaborators', 'userTags', 'isAiGenerated', 'disableComments'],
  }));

  api.get('/accounts', (req, res) => res.json({
    accounts: accounts.list().filter((a) => !req.user || a.igUserId === req.user.igUserId),
  }));

  // Solo lectura: las 25 publicaciones más recientes de la cuenta.
  api.get('/media', async (req, res) => {
    const igUserId = accountFor(req, req.query.igUserId);
    if (!igUserId) return res.status(400).json({ error: 'Indica un igUserId conectado' });
    const acc = accounts.get(igUserId);
    const { data = [] } = await graph.listMedia(acc);
    const username = await graph.username(acc).catch(() => undefined);
    res.json({ media: data, username });
  });

  api.get('/publishing-limit', async (req, res) => {
    const igUserId = accountFor(req, req.query.igUserId);
    if (!igUserId) return res.status(400).json({ error: 'Indica un igUserId conectado' });
    res.json(await graph.publishingLimit(accounts.get(igUserId)));
  });

  api.post('/trial-reels', upload, (req, res) => {
    const reject = (status, body) => {
      if (req.file) fs.rmSync(req.file.path, { force: true });
      if (status >= 400) {
        [req.body.videoUrl, req.body.coverUrl]
          .filter((url) => !req.user || videos.belongs(url, req.user.igUserId))
          .forEach(videos.discard);
      }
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

    // Con sesión de Instagram solo se publican los videos que esa persona subió aquí.
    if (req.user && (req.file || [req.body.videoUrl, req.body.coverUrl]
      .some((url, i) => (i === 0 || url) && !videos.belongs(url, req.user.igUserId)))) {
      return reject(400, { error: 'El video y la portada deben ser archivos que subiste a este servidor' });
    }

    const igUserId = accountFor(req, req.body.igUserId);
    if (!igUserId) return reject(400, { error: 'Indica un igUserId conectado' });

    // Repetir la petición con la misma Idempotency-Key no crea un reel duplicado.
    const key = req.get('idempotency-key');
    const existing = key && jobs.findByKey(key, igUserId);
    if (existing) return reject(200, view(existing));

    const job = jobs.create({
      igUserId, params, autoPublish, disableComments, idempotencyKey: key, filePath: req.file?.path,
    });
    res.status(202).location(`/api/trial-reels/${job.id}`).json(view(job));
  });

  api.get('/trial-reels', (req, res) => res.json({
    jobs: jobs.list().filter((j) => !req.user || j.igUserId === req.user.igUserId).map(view),
  }));

  api.get('/trial-reels/:id', (req, res) => {
    const job = jobFor(req);
    if (!job) return res.status(404).json({ error: 'No existe' });
    res.json(view(job));
  });

  api.post('/trial-reels/:id/publish', async (req, res) => {
    const job = jobFor(req);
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
