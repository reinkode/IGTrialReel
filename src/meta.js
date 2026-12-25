// Lo que Meta exige para abrir la app a cualquiera: aviso de privacidad, aviso de desautorización
// y borrado de datos. Las peticiones de Meta llegan firmadas con el secreto de la app.
const crypto = require('node:crypto');
const express = require('express');

const escape = (text) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

function readSigned(value, secret) {
  const [signature, payload] = String(value || '').split('.');
  if (!signature || !payload || !secret) return null;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest();
  const given = Buffer.from(signature, 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

function createMetaRouter({ config, accounts, forget }) {
  const router = express.Router();
  const form = express.urlencoded({ extended: false, limit: '10kb' });

  // Borra cuenta, sesiones, historial y archivos de la persona que indica Meta.
  function handle(req) {
    const data = readSigned(req.body?.signed_request, config.login.appSecret);
    if (!data?.user_id) return false;
    const igUserId = accounts.findByMetaId(String(data.user_id));
    if (igUserId) forget(igUserId);
    return true;
  }

  router.post('/meta/deauthorize', form, (req, res) => {
    if (!handle(req)) return res.status(400).json({ error: 'Firma no válida' });
    res.json({ ok: true });
  });

  router.post('/meta/data-deletion', form, (req, res) => {
    if (!handle(req)) return res.status(400).json({ error: 'Firma no válida' });
    const code = crypto.randomBytes(8).toString('hex');
    const origin = new URL(config.login.redirectUri).origin;
    res.json({ url: `${origin}/privacy#borrado`, confirmation_code: code });
  });

  router.get('/privacy', (req, res) => {
    const contact = escape(config.contactEmail || 'el administrador de este servidor');
    res.type('html').send(`<!DOCTYPE html><html lang="es"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Privacidad</title>
<body style="font:16px/1.6 system-ui;max-width:680px;margin:40px auto;padding:0 20px">
<h1>Política de privacidad</h1>
<p>Esta aplicación publica en tu cuenta de Instagram los reels de prueba que tú envías desde la extensión.</p>
<h2>Qué guarda</h2>
<ul>
<li>Tu identificador y nombre de usuario de Instagram, y el token de acceso (cifrado) que autorizas.</li>
<li>El historial de tus envíos: descripción, opciones, estado y enlace del reel.</li>
<li>El video y la portada, solo hasta que Instagram los recibe o el envío falla (como máximo 24 horas).</li>
</ul>
<p>No pide ni ve tu contraseña, y no vende ni comparte tus datos; solo se envían a Meta para publicar.</p>
<h2 id="borrado">Cómo borrar tus datos</h2>
<p>Quita la aplicación desde la configuración de tu cuenta de Facebook o Instagram, en el apartado de apps y sitios web:
Meta avisa a este servidor y se borran tu cuenta, sesiones, historial y archivos.
"Cerrar sesión" en la extensión borra el token. También puedes pedirlo a ${contact}.</p>
<h2>Contacto</h2><p>${contact}</p></body></html>`);
  });

  return router;
}

module.exports = { createMetaRouter, readSigned };
