const SERVER = 'https://api.ytve.site';
const $ = (id) => document.getElementById(id);
const say = (text) => { $('status').textContent = text; };

const GROUPS = [['missing', 'popupMissing'], ['unchecked', 'popupUnchecked'], ['visible', 'popupVisible']];

// Idioma de la pestaña de Instagram; si no hay ninguna abierta, el del navegador.
async function translate() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  trcForced = await chrome.tabs.sendMessage(tab.id, { type: 'lang' }).catch(() => null) || navigator.language;
  document.documentElement.lang = trcLang();
  for (const node of document.querySelectorAll('[data-text]')) node.textContent = trcT(node.dataset.text);
}
translate();

function el(tag, textContent) {
  return Object.assign(document.createElement(tag), { textContent });
}

function item(reel) {
  const li = el('li', '');
  const link = el('a', new Date(reel.timestamp).toLocaleString(trcLang()));
  if (reel.permalink?.startsWith('https://www.instagram.com/')) link.href = reel.permalink;
  link.target = '_blank';
  li.append(link, el('div', (reel.caption || trcT('noCaption')).split('\n')[0].slice(0, 70)));
  return li;
}

async function readProfile() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let page;
  try {
    page = await chrome.tabs.sendMessage(tab.id, { type: 'seen' });
  } catch {
    throw new Error(trcT('popupOpenProfile'));
  }
  if (!page?.username) throw new Error(trcT('popupOpenReels'));
  if (!page.codes.length) throw new Error(trcT('popupNoneYet'));
  return page;
}

async function readServer() {
  const { apiKey } = await chrome.storage.local.get('apiKey');
  if (!apiKey) {
    $('settings').open = true;
    throw new Error(trcT('noKey'));
  }
  const res = await fetch(`${SERVER}/api/media`, { headers: { 'x-api-key': apiKey } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(trcError({ code: res.status === 401 ? 'badKey' : 'serverError', status: res.status, detail: body.error }));
  return body.media;
}

$('save').onclick = async () => {
  await chrome.storage.local.set({ apiKey: $('key').value.trim() });
  $('key').value = '';
  $('settings').open = false;
  say(trcT('popupSaved'));
};

$('compare').onclick = async () => {
  $('results').replaceChildren();
  say(trcT('popupComparing'));
  try {
    const page = await readProfile();
    const result = compareReels(await readServer(), page.codes, page.top);
    const total = result.visible.length + result.missing.length + result.unchecked.length;
    if (total && !result.visible.length) {
      say(trcT('popupNotYours', page.username));
      return;
    }
    say(trcT('popupSummary', page.username, total));
    for (const [name, title] of GROUPS) {
      if (!result[name].length) continue;
      const list = el('ul', '');
      list.append(...result[name].map(item));
      $('results').append(el('h2', `${trcT(title)}: ${result[name].length}`), list);
    }
  } catch (err) {
    say(err.message);
  }
};
