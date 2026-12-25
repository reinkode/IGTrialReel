// Videos subidos a mano: gestión con API key, enlace público en /videos/<nombre>.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const multer = require('multer');

const SAFE_NAME = /^[a-z0-9_-]+\.(mp4|mov)$/;
const COVER_NAME = /^cover-[a-f0-9]+\.jpg$/;

// MP4 y MOV empiezan con una caja cuyo tipo está en los bytes 4-8.
function looksLikeVideo(file) {
  const head = Buffer.alloc(12);
  const fd = fs.openSync(file, 'r');
  try {
    fs.readSync(fd, head, 0, 12, 0);
  } finally {
    fs.closeSync(fd);
  }
  return ['ftyp', 'moov', 'mdat', 'wide', 'free'].includes(head.toString('latin1', 4, 8));
}

function createVideos(dataDir, maxBytes) {
  const dir = path.join(dataDir, 'videos');
  const tmp = path.join(dataDir, 'uploads');
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(tmp, { recursive: true });

  const badRequest = (message) => Object.assign(new Error(message), { status: 400 });
  const upload = multer({
    dest: tmp,
    limits: { fileSize: maxBytes, files: 1 },
    fileFilter(req, file, cb) {
      if (/\.(mp4|mov)$/i.test(file.originalname)) return cb(null, true);
      cb(badRequest('Solo se admiten archivos MP4 o MOV'));
    },
  }).single('video');

  const view = (name) => {
    const { size, mtime } = fs.statSync(path.join(dir, name));
    return { name, path: `/videos/${name}`, size, uploadedAt: mtime.toISOString() };
  };

  const api = express.Router();

  api.get('/', (req, res) => {
    const videos = fs.readdirSync(dir).filter((n) => SAFE_NAME.test(n)).map(view);
    videos.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
    res.json({ videos });
  });

  api.post('/', upload, (req, res) => {
    if (!req.file) throw badRequest('Falta el archivo (campo "video")');
    if (!looksLikeVideo(req.file.path)) throw badRequest('El archivo no parece un video MP4 o MOV');
    const ext = path.extname(req.file.originalname).toLowerCase();
    const base = path.basename(req.file.originalname, path.extname(req.file.originalname))
      .toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'video';
    // Sufijo aleatorio: el enlace no se puede adivinar ni pisa otro video.
    const name = `${base}-${crypto.randomBytes(8).toString('hex')}${ext}`;
    fs.renameSync(req.file.path, path.join(dir, name));
    res.status(201).json(view(name));
  });

  api.delete('/:name', (req, res) => {
    const file = path.join(dir, req.params.name);
    if (!(SAFE_NAME.test(req.params.name) || COVER_NAME.test(req.params.name)) || !fs.existsSync(file)) {
      return res.status(404).json({ error: 'No existe' });
    }
    fs.rmSync(file);
    res.json({ deleted: req.params.name });
  });

  // Portadas JPEG de los reels: se sirven junto a los videos, pero no salen en su lista.
  const covers = express.Router();
  covers.post('/', multer({ dest: tmp, limits: { fileSize: 8 * 1024 * 1024, files: 1 } }).single('cover'), (req, res) => {
    if (!req.file) throw badRequest('Falta el archivo (campo "cover")');
    const head = fs.readFileSync(req.file.path).subarray(0, 3);
    if (!head.equals(Buffer.from([0xff, 0xd8, 0xff]))) throw badRequest('La portada debe ser JPEG');
    const name = `cover-${crypto.randomBytes(8).toString('hex')}.jpg`;
    fs.renameSync(req.file.path, path.join(dir, name));
    res.status(201).json(view(name));
  });

  // El servidor es solo un paso intermedio: borra un video o portada propios a partir de su enlace.
  const discard = (url) => {
    let name;
    try {
      const { pathname } = new URL(url);
      if (!pathname.startsWith('/videos/')) return;
      name = pathname.slice('/videos/'.length);
    } catch {
      return;
    }
    if (SAFE_NAME.test(name) || COVER_NAME.test(name)) fs.rmSync(path.join(dir, name), { force: true });
  };

  const files = express.static(dir, {
    index: false,
    setHeaders: (res) => res.set('X-Content-Type-Options', 'nosniff'),
  });

  return { api, covers, files, discard };
}

module.exports = { createVideos };
