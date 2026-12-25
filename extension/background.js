// Las peticiones al servidor salen de aquí: la API key nunca entra en la página de Instagram.
const SERVER = 'https://api.ytve.site';

// Los errores viajan como códigos: la página los escribe en su idioma (i18n.js).
const fail = (code, status, detail) => Object.assign(new Error(detail || code), { code, status, detail });
const asReply = (err) => ({ error: err.message, code: err.code, status: err.status, detail: err.detail });

async function request(path, { method = 'GET', json, form, headers = {} } = {}) {
  const { apiKey } = await chrome.storage.local.get('apiKey');
  if (!apiKey) throw fail('noKey');
  let res;
  try {
    res = await fetch(SERVER + path, {
      method,
      headers: { 'x-api-key': apiKey, ...(json && { 'content-type': 'application/json' }), ...headers },
      body: json ? JSON.stringify(json) : form,
    });
  } catch {
    throw fail('network');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = [body.error, ...(Array.isArray(body.details) ? body.details : [])].filter(Boolean).join(': ');
    throw fail(res.status === 401 ? 'badKey' : 'serverError', res.status, res.status === 401 ? undefined : detail);
  }
  return body;
}

async function load() {
  const { media, username } = await request('/api/media');
  // El historial confirma cuáles publicó tu servidor; si falla, se sigue sin él.
  const { jobs = [] } = await request('/api/trial-reels').catch(() => ({}));
  if (username) await chrome.storage.local.set({ username });
  return { media, username, confirmed: jobs.filter((j) => j.status === 'published').map((j) => j.mediaId) };
}

const actions = {
  load,
  // Un servidor sin actualizar no tiene esta ruta: solo admite lo básico.
  features: () => request('/api/features').catch((err) => {
    if (err.status === 404) return { features: [] };
    throw err;
  }),
  trial: ({ body, key }) => request('/api/trial-reels', { method: 'POST', json: body, headers: { 'idempotency-key': key } }),
  job: ({ id }) => request(`/api/trial-reels/${encodeURIComponent(id)}`),
  remove: ({ name }) => request(`/api/videos/${encodeURIComponent(name)}`, { method: 'DELETE' }),
};

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !Object.hasOwn(actions, message?.type)) return false;
  actions[message.type](message).then(reply, (err) => reply(asReply(err)));
  return true; // respuesta asíncrona
});

// El video llega por trozos: los mensajes de la extensión no admiten archivos.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'upload' || port.sender?.id !== chrome.runtime.id) return;
  const parts = [];
  let file;
  port.onMessage.addListener(async (message) => {
    if (message.type === 'start') file = message;
    if (message.type === 'chunk') {
      parts.push(Uint8Array.from(atob(message.data), (c) => c.charCodeAt(0)));
      port.postMessage({ next: true });
    }
    if (message.type !== 'end') return;
    try {
      const cover = file.kind === 'cover';
      const form = new FormData();
      form.set(cover ? 'cover' : 'video', new Blob(parts, { type: file.mime }), file.name);
      const saved = await request(cover ? '/api/covers' : '/api/videos', { method: 'POST', form });
      port.postMessage({ done: true, name: saved.name, url: SERVER + saved.path });
    } catch (err) {
      port.postMessage(asReply(err));
    }
  });
});
