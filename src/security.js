// Cifrado de los tokens guardados, límite de intentos y cabeceras de protección.
const crypto = require('node:crypto');

// AES-256-GCM. La clave sale de un secreto del .env, que no está en la carpeta de datos.
function createCipher(secret) {
  if (!secret) return { seal: (v) => v, open: (v) => v };
  const key = Buffer.from(crypto.hkdfSync('sha256', secret, 'trial-reels', 'tokens', 32));
  return {
    seal(value) {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
      return ['v1', iv, cipher.getAuthTag(), data].map((p) => (typeof p === 'string' ? p : p.toString('base64url'))).join('.');
    },
    open(value) {
      const [, iv, tag, data] = value.split('.').map((p) => Buffer.from(p, 'base64url'));
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    },
  };
}

// Contador por IP en memoria.
function createCounter(max, windowMs) {
  const hits = new Map();
  const read = (ip) => {
    const entry = hits.get(ip);
    return entry && entry.until > Date.now() ? entry : null;
  };
  return {
    blocked: (ip) => (read(ip)?.count || 0) >= max,
    add(ip) {
      if (hits.size > 5000) hits.clear();
      const entry = read(ip) || { count: 0, until: Date.now() + windowMs };
      entry.count += 1;
      hits.set(ip, entry);
    },
  };
}

function headers(req, res, next) {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Strict-Transport-Security': 'max-age=31536000',
  });
  if (/^\/(api|auth)\//.test(req.path)) res.set('Cache-Control', 'no-store');
  next();
}

module.exports = { createCipher, createCounter, headers };
