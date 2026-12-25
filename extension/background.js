// Las peticiones al servidor salen de aquí: la sesión nunca entra en la página de Instagram.
const SERVER = 'https://api.ytve.site';
importScripts('icon.js');

// Los errores viajan como códigos: la página los escribe en su idioma (i18n.js).
const fail = (code, status, detail) => Object.assign(new Error(detail || code), { code, status, detail });
const asReply = (err) => ({ error: err.message, code: err.code, status: err.status, detail: err.detail });

// La sesión solo la lee la extensión, no los scripts que corren dentro de Instagram.
chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});

// La extensión ya no usa la API_KEY del servidor: se borra la que quedara guardada.
chrome.storage.local.remove('apiKey');

// Sesión de "Iniciar sesión con Instagram".
async function credentials() {
  const { session } = await chrome.storage.local.get('session');
  if (session) return { authorization: `Bearer ${session.token}` };
  throw fail('noKey');
}

async function request(path, { method = 'GET', json, form, headers = {} } = {}) {
  const auth = await credentials();
  let res;
  try {
    res = await fetch(SERVER + path, {
      method,
      headers: { ...auth, ...(json && { 'content-type': 'application/json' }), ...headers },
      body: json ? JSON.stringify(json) : form,
    });
  } catch {
    throw fail('network');
  }
  const body = await res.json().catch(() => ({}));
  if (res.status === 401) {
    await forgetAccount(); // sesión caducada o retirada
    throw fail('loginNeeded', 401);
  }
  if (!res.ok) {
    const detail = [body.error, ...(Array.isArray(body.details) ? body.details : [])].filter(Boolean).join(': ');
    throw fail('serverError', res.status, detail);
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

// El envío se refleja en el icono; la ventana solo se abre cuando pulsas la extensión.
let animation = null;
let rest = null;

const setIcon = (state) => chrome.action.setIcon({ imageData: { 16: trcIcon(16, state), 32: trcIcon(32, state) } });

function showOnIcon(state) {
  clearInterval(animation);
  clearTimeout(rest);
  // El visto verde dura unos segundos; un error se queda hasta que pulses "Listo".
  if (state?.status === 'done') rest = setTimeout(() => showOnIcon(), 5000);
  const active = state?.status === 'active';
  let phase = 0;
  setIcon(state);
  if (active) {
    const started = Date.now();
    animation = setInterval(() => {
      // Sin noticias en dos minutos (pestaña de Instagram cerrada), se detiene.
      if (Date.now() - started > 120000) clearInterval(animation);
      else setIcon({ ...state, phase: phase += 1 });
    }, 150);
  }
  chrome.action.setBadgeText({ text: !active ? '' : state.step === 0 ? `${state.percent || 0}%` : '2/3' });
  chrome.action.setBadgeBackgroundColor({ color: '#1f2937' });
}

async function progress({ state }) {
  await chrome.storage.session.set({ progress: { ...state, updated: Date.now() } });
  showOnIcon(state);
  return {};
}

// Al pulsar "Listo" en la ventana, el icono vuelve a su estado normal.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes.progress && !changes.progress.newValue) showOnIcon();
});

// ¿Hay un envío sin terminar? Primero el de este navegador; si no, lo que diga el servidor.
async function pending() {
  const { progress: last } = await chrome.storage.session.get('progress');
  if (last?.status === 'active' && Date.now() - last.updated < 120000) return { pending: true };
  const { jobs = [] } = await request('/api/trial-reels');
  return { pending: jobs.some((j) => ['creating', 'uploading', 'processing', 'publishing'].includes(j.status)) };
}

const forgetAccount = () => chrome.storage.local.remove(['session', 'username', 'trials']);
const base64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// Abre Instagram en una ventana aparte; tu contraseña solo la ve Instagram.
async function login() {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const query = new URLSearchParams({ redirect: chrome.identity.getRedirectURL(), challenge });
  let back;
  const awake = setInterval(() => chrome.runtime.getPlatformInfo(), 20000); // mientras escribes tus datos
  try {
    back = await chrome.identity.launchWebAuthFlow({ url: `${SERVER}/auth/instagram/start?${query}`, interactive: true });
  } catch {
    throw fail('loginCancelled');
  } finally {
    clearInterval(awake);
  }
  const answer = new URL(back).searchParams;
  const reasons = { not_allowed: 'notAllowed', no_account: 'noAccount' };
  if (answer.get('error')) throw fail(reasons[answer.get('error')] || 'loginCancelled');
  const res = await fetch(`${SERVER}/auth/session`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: answer.get('code'), verifier }),
  });
  const session = await res.json().catch(() => ({}));
  if (!res.ok) throw fail('serverError', res.status, session.error);
  await forgetAccount();
  await chrome.storage.local.set({ session, username: session.username });
  return { username: session.username };
}

async function logout() {
  const { session } = await chrome.storage.local.get('session');
  if (session) {
    await fetch(`${SERVER}/auth/session`, { method: 'DELETE', headers: { authorization: `Bearer ${session.token}` } }).catch(() => {});
  }
  await forgetAccount();
  return {};
}

// Para la ventana: si el servidor admite el login y con qué cuenta se ha entrado.
async function account() {
  const { session } = await chrome.storage.local.get('session');
  let online = true;
  const config = await fetch(`${SERVER}/auth/instagram/config`)
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => { online = false; return {}; });
  return { available: Boolean(config.enabled), provider: config.provider, online, username: session?.username };
}

const actions = {
  login,
  logout,
  account,
  // Lo que la página necesita recordar, sin acceso directo al almacenamiento.
  remembered: async () => {
    const { username, trials, session } = await chrome.storage.local.get(['username', 'trials', 'session']);
    return { username, trials, sessionUser: session?.username };
  },
  remember: async ({ trials }) => {
    await chrome.storage.local.set({ trials });
    return {};
  },
  pending,
  progress,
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
  // Entrar y salir solo se pide desde la ventana de la extensión, nunca desde una página.
  if (['login', 'logout'].includes(message.type) && !sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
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
