const $ = (id) => document.getElementById(id);
const say = (text) => { $('status').textContent = text; };

// Idioma de la pestaña de Instagram; si no hay ninguna abierta, el del navegador.
async function translate(known) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  trcForced = known || await chrome.tabs.sendMessage(tab.id, { type: 'lang' }).catch(() => null) || navigator.language;
  document.documentElement.lang = trcLang();
  for (const node of document.querySelectorAll('[data-text]')) node.textContent = trcT(node.dataset.text);
}

// Avance del último envío de un reel de prueba.
let language = null;
async function showProgress() {
  const { progress } = await chrome.storage.session.get('progress');
  const recent = progress && Date.now() - progress.updated < 3600000;
  $('progress').hidden = !recent;
  if (!recent) return translate(language);
  language = progress.lang;
  await translate(language);
  // Sin noticias (pestaña de Instagram cerrada): se deja de animar.
  const stale = progress.status === 'active' && Date.now() - progress.updated > 120000;
  const status = stale ? 'waiting' : progress.status;
  [...$('steps').children].forEach((step, i) => {
    const state = i < progress.step || status === 'done' ? 'done' : i === progress.step ? status : '';
    // Solo se cambia si hace falta, para no reiniciar las animaciones.
    for (const name of ['active', 'done', 'error', 'waiting']) step.classList.toggle(name, name === state);
  });
  $('message').textContent = stale ? trcT('stillWorking') : progress.text;
  const link = progress.link?.startsWith('https://') ? progress.link : null;
  $('view').hidden = !link;
  if (link) $('view').href = link;
  $('dismiss').hidden = status === 'active';
}

$('dismiss').onclick = async () => {
  await chrome.storage.session.remove('progress');
};
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes.progress) showProgress().then(showAccount);
});
showProgress().then(showAccount);

async function showAccount() {
  const info = await chrome.runtime.sendMessage({ type: 'account' });
  const logged = Boolean(info.username);
  $('account').hidden = false;
  $('who').hidden = !logged;
  if (logged) $('who').textContent = trcT('connectedAs', info.username);
  $('logout').hidden = !logged;
  $('login').hidden = logged;
  $('login').disabled = !info.available;
  $('login').textContent = trcT(info.provider === 'facebook' ? 'loginFacebook' : 'login');
  // Sin sesión y sin poder entrar: se dice por qué.
  if (!logged && !info.available) say(trcT(info.online ? 'loginOff' : 'network'));
}

async function act(type) {
  say('');
  const response = await chrome.runtime.sendMessage({ type });
  if (!response || response.error) say(trcError(response));
  await showAccount();
}

$('login').onclick = () => act('login');
$('logout').onclick = () => act('logout');
