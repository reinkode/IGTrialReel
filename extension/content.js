// Anota los reels de la pestaña Reels y añade a su lado la pestaña de reels de prueba.
// Al entrar en Reels carga el resto de la lista por sí sola, sin que se vea moverse la página.
(() => {
  const PROFILE = /^\/([A-Za-z0-9._]+)\/(?:reels\/?|tagged\/?|saved\/?)?$/;
  const REELS = /^\/([A-Za-z0-9._]+)\/reels\/?$/;
  const seen = new Map(); // usuario -> { codes, top }
  let ownUsername = null;
  let hidden = []; // contenido de Instagram oculto mientras se ve nuestra pestaña
  let openedAt = null;
  let timer = null;
  const ready = new Set(); // usuarios con la lista ya cargada
  const loading = new Set();
  let pendingOpen = null; // abrir nuestra pestaña en cuanto Reels esté cargado y a la vista
  let modal = false; // hay un reel de prueba abierto en la ventana flotante
  let lastLayout = null;
  const removed = new Set(); // borrados en esta sesión, aunque el servidor aún los devuelva
  let panelUser = null;
  let trials = {}; // usuario -> cuántos había la última vez (para mostrar la pestaña antes de cargar)
  const opened = new Set(); // reels de prueba abiertos: no se cuentan como reels normales
  const REEL = /^\/(?:[A-Za-z0-9._]+\/)?reel\//;
  const CELL = 'main a[href*="/reel/"]:not(.trc-card)';

  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };

  function data(username) {
    if (!seen.has(username)) seen.set(username, { codes: new Set(), top: [] });
    return seen.get(username);
  }

  function collect() {
    const username = location.pathname.match(REELS)?.[1];
    if (!username) return;
    const { codes, top } = data(username);
    for (const a of document.querySelectorAll('main a[href]')) {
      if (a.closest('#trc-panel, #trc-cover')) continue;
      const code = shortcode(a.getAttribute('href'));
      if (!code || opened.has(code)) continue;
      codes.add(code);
      if (top.length < 3 && !top.includes(code)) top.push(code);
    }
  }

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));

  async function loadMedia() {
    try {
      return await chrome.runtime.sendMessage({ type: 'load' });
    } catch {
      return { error: trcT('updated') };
    }
  }

  // Instagram solo carga más reels si el final de la página llega a pintarse. Se baja durante dos
  // fotogramas con una copia fija de la columna por encima, para que no se vea el salto.
  async function nudge() {
    const main = document.querySelector('main');
    const column = main?.querySelector('[role="tablist"]')?.parentElement;
    if (!column) return;
    // Con la pestaña del navegador en segundo plano no se pintan fotogramas: se espera a que vuelva.
    while (document.hidden) await sleep(500);
    const rect = main.getBoundingClientRect();
    // Solo se tapa la columna del perfil, para no ocultar el menú lateral.
    const area = column.getBoundingClientRect();
    const left = Math.max(rect.left, area.left - 24);
    const cover = el('div', { id: 'trc-cover' });
    cover.style.cssText = `position:fixed;top:0;height:100vh;left:${left}px;width:${area.right + 24 - left}px;overflow:hidden;`
      + `pointer-events:none;z-index:2147483000;background:${getComputedStyle(document.body).backgroundColor}`;
    const copy = main.cloneNode(true);
    copy.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
    copy.style.cssText += `;position:absolute;left:${rect.left - left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;margin:0`;
    cover.append(copy);
    document.body.append(cover);
    const y = window.scrollY;
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
    await frame();
    await frame();
    window.scrollTo({ top: y, behavior: 'instant' });
    await frame();
    cover.remove();
  }

  // Reels de prueba entre lo ya cargado.
  function missingNow(username) {
    const { codes, top, media } = data(username);
    if (!media || !codes.size) return 0;
    const result = compareReels(media.filter((m) => !removed.has(shortcode(m.permalink))),
      [...codes].filter((c) => !removed.has(c)), top.filter((c) => !removed.has(c)));
    // En un perfil ajeno no coincide ningún reel: no son reels de prueba.
    return result.visible.length || username === ownUsername ? result.missing.length : 0;
  }

  // Mientras no termina de cargar (o fuera de Reels) vale también lo recordado.
  function trialCount(username) {
    const found = missingNow(username);
    const { codes, media } = data(username);
    if (!ready.has(username) || !media || !codes.size) return found || trials[username] || 0;
    if (trials[username] !== found) remember(username, found);
    return found;
  }

  function remember(username, total) {
    trials = { ...trials, [username]: total };
    chrome.runtime.sendMessage({ type: 'remember', trials }).catch(() => {});
  }

  function showState() {
    const tab = document.getElementById('trc-tab');
    const username = location.pathname.match(PROFILE)?.[1];
    if (!tab || !username) return;
    // Sin reels de prueba que enseñar, la pestaña no aparece.
    const none = !trialCount(username);
    document.querySelector('[data-trc-wrapper]')?.classList.toggle('trc-hidden', none);
    if (none && openedAt) close();
    const busy = loading.has(username);
    tab.classList.toggle('trc-loading', busy);
    tab.setAttribute('aria-disabled', String(busy));
    tab.title = busy ? trcT('loadingReels', data(username).codes.size) : trcT('tab');
    tab.setAttribute('aria-label', trcT('tab'));
  }

  async function loadAll(username) {
    loading.add(username);
    showState();
    const here = () => location.pathname.match(REELS)?.[1] === username;
    const { codes } = data(username);
    try {
      const response = await loadMedia();
      if (response.error) {
        ready.add(username); // la pestaña mostrará el error al abrirla
        return;
      }
      data(username).media = response.media;
      if (response.username) ownUsername = response.username;
      showState();
      // Basta con llegar al reel más antiguo que devuelve la API.
      const oldest = response.media.filter((m) => m.media_product_type === 'REELS')
        .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp))[0];
      const target = shortcode(oldest?.permalink);
      for (let i = 0; i < 20 && !codes.size && here(); i += 1) {
        await sleep(250);
        collect();
      }
      let misses = 0;
      for (let i = 0; i < 200 && here() && codes.size && !codes.has(target) && misses < 2; i += 1) {
        const before = codes.size;
        await nudge();
        for (let t = 0; t < 20 && codes.size === before && here(); t += 1) {
          await sleep(150);
          collect();
        }
        misses = codes.size === before ? misses + 1 : 0;
        showState();
      }
      if (here()) ready.add(username);
    } finally {
      loading.delete(username);
      showState();
      openPending();
    }
  }

  // La pestaña se abre siempre sobre Reels, que es donde están la cuadrícula a imitar y su ventana.
  function openPending() {
    const tab = document.getElementById('trc-tab');
    if (!tab || !pendingOpen || openedAt || !ready.has(pendingOpen)) return;
    if (location.pathname !== `/${pendingOpen}/reels/`) return;
    if (data(pendingOpen).codes.size && !document.querySelector(CELL)) return;
    const username = pendingOpen;
    pendingOpen = null;
    if (trialCount(username)) open(tab, username);
  }

  function close() {
    modal = false;
    hidden.forEach((node) => node.classList.remove('trc-hidden'));
    hidden = [];
    openedAt = null;
    document.getElementById('trc-panel')?.remove();
    document.querySelector('.trc-open')?.classList.remove('trc-open');
    const tab = document.getElementById('trc-tab');
    if (tab) {
      tab.classList.remove('trc-active');
      tab.style.removeProperty('border-bottom-color');
      tab.style.removeProperty('color');
      tab.querySelector('svg')?.style.removeProperty('color');
    }
  }

  // Mide la cuadrícula real de Instagram para usar las mismas columnas, proporción y ancho.
  // Solo vale una fila completa: con una o dos celdas las tarjetas saldrían enormes.
  function measureGrid() {
    const rects = [...document.querySelectorAll(CELL)].slice(0, 12)
      .map((a) => a.getBoundingClientRect()).filter((r) => r.width > 50 && r.height > 50);
    const row = rects.filter((r) => Math.abs(r.top - rects[0].top) < 5);
    if (row.length >= 3) {
      lastLayout = {
        columns: row.length,
        gap: Math.max(0, Math.round(row[1].left - row[0].right)),
        ratio: `${Math.round(rects[0].width)} / ${Math.round(rects[0].height)}`,
        width: Math.round(row[row.length - 1].right - row[0].left),
      };
    }
    return lastLayout;
  }

  function count(n) {
    if (n === undefined) return '–';
    return new Intl.NumberFormat(document.documentElement.lang || 'es', { notation: 'compact' }).format(n);
  }

  // Mismos iconos y medidas que las celdas de la pestaña Reels.
  const EYE = 'M23.441 11.819C23.413 11.74 20.542 4 12 4S.587 11.74.559 11.819a1 1 0 0 0 1.881.677 10.282 10.282 0 0 1 19.12 0 1 1 0 0 0 1.881-.677Zm-7.124 2.368a3.359 3.359 0 0 1-1.54-.1 3.56 3.56 0 0 1-2.365-2.362 3.35 3.35 0 0 1-.103-1.542.99.99 0 0 0-1.134-1.107 5.427 5.427 0 0 0-3.733 2.34 5.5 5.5 0 0 0 8.446 6.97 5.402 5.402 0 0 0 1.536-3.09.983.983 0 0 0-1.107-1.109Z';
  const HEART = 'M12 21.6C11.5 21.6 1 15 1 8.4 1 5 3.5 2.6 6.7 2.6c2.2 0 4.100 1.200 5.300 3.100 1.200-1.900 3.100-3.100 5.300-3.100C20.500 2.600 23 5 23 8.400c0 6.600-10.500 13.200-11 13.200Z';
  const COMMENT = 'M12 2a10 10 0 1 0 4.600 18.900L22 22l-1.100-5.400A10 10 0 0 0 12 2Z';

  function icon(d, size) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [name, value] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'currentColor' })) {
      svg.setAttribute(name, value);
    }
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill-rule', 'evenodd');
    svg.append(path);
    return svg;
  }

  // Como Instagram: sin "me gusta" no se pinta el corazón y los comentarios quedan centrados.
  function stats(likes, comments) {
    const heart = String(likes) === '0' ? [] : [el('span', {}, icon(HEART, 19), el('b', { textContent: likes }))];
    return [...heart, el('span', {}, icon(COMMENT, 19), el('b', { textContent: comments }))];
  }

  function card(reel, confirmed) {
    const link = el('a', { className: 'trc-card' });
    if (reel.permalink?.startsWith('https://www.instagram.com/')) link.href = reel.permalink;
    label(link, confirmed, reel.caption);
    const code = shortcode(reel.permalink);
    link.dataset.code = code || '';
    link.addEventListener('click', (event) => {
      if (!code || event.button || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      show(code);
    });
    // Sin miniatura del servidor se usa la de Instagram (con tu sesión).
    const source = reel.thumbnail_url?.startsWith('https://') ? reel.thumbnail_url : code && `/p/${code}/media/?size=l`;
    if (source) {
      const image = el('img', { src: source, alt: '' });
      image.addEventListener('error', () => image.remove());
      link.append(image);
    }
    link.append(
      el('div', { className: 'trc-views' }, icon(EYE, 16), el('b', { textContent: count(reel.view_count) })),
      el('div', { className: 'trc-hover' }, ...stats(count(reel.like_count ?? 0), count(reel.comments_count ?? 0))),
    );
    return link;
  }

  // Abre el reel en la misma ventana flotante que los reels normales (ver bridge.js).
  function show(code) {
    opened.add(code);
    modal = true;
    const handled = !document.dispatchEvent(new CustomEvent('trc-modal', { detail: code, cancelable: true }));
    if (!handled) showPage(code);
  }

  // Si Instagram cambia por dentro, se abre la página completa del reel sin recargar.
  function showPage(code) {
    const username = location.pathname.match(REELS)?.[1];
    if (!username) return;
    modal = false;
    pendingOpen = username;
    const state = { key: `trc-${Date.now()}` };
    history.pushState(state, '', `/${username}/reel/${code}/`);
    window.dispatchEvent(new PopStateEvent('popstate', { state }));
  }

  document.addEventListener('trc-modal-failed', (event) => showPage(event.detail));

  // Instagram no muestra etiquetas en sus celdas: el tipo queda solo como texto accesible.
  function label(link, confirmed, caption) {
    const kind = trcT(confirmed ? 'trialReel' : 'maybeTrial');
    link.setAttribute('aria-label', caption ? `${kind}: ${caption.slice(0, 200)}` : kind);
  }

  const previews = new Map(); // shortcode -> cifras leídas de la página del reel

  // El servidor aún puede no enviar "me gusta" y comentarios: se leen de la página del reel.
  async function preview(code) {
    if (!previews.has(code)) {
      const response = await fetch(`/reel/${code}/`);
      if (!response.ok) return {};
      const page = new DOMParser().parseFromString(await response.text(), 'text/html');
      const description = page.querySelector('meta[property="og:description"]')?.content || '';
      const found = description.match(/^\s*([\d.,]+\s?[KkMm]?)\s\D+?,\s*([\d.,]+\s?[KkMm]?)\s/);
      previews.set(code, { likes: found?.[1], comments: found?.[2] });
    }
    return previews.get(code);
  }

  async function complete(link, reel) {
    const code = shortcode(reel.permalink);
    if (!code || reel.like_count !== undefined) return;
    let data;
    try {
      data = await preview(code);
    } catch {
      return;
    }
    if (data.likes !== undefined) {
      link.querySelector('.trc-hover').replaceChildren(...stats(data.likes, data.comments ?? 0));
    }
  }

  async function fill(panel, username) {
    panel.replaceChildren(el('p', { textContent: trcT('loading') }));
    const { codes, top } = data(username);
    if (!codes.size) {
      panel.replaceChildren(el('p', { textContent: trcT('openReelsFirst') }));
      return;
    }
    const response = await loadMedia();
    if (response.error) {
      panel.replaceChildren(el('p', { textContent: trcError(response) }));
      return;
    }
    data(username).media = response.media;
    const media = response.media.filter((m) => !removed.has(shortcode(m.permalink)));
    const result = compareReels(media, [...codes].filter((c) => !removed.has(c)), top.filter((c) => !removed.has(c)));
    if (ready.has(username) && !missingNow(username)) {
      remember(username, 0);
      close();
      showState();
      return;
    }
    if (!result.visible.length && (result.missing.length || result.unchecked.length)) {
      panel.replaceChildren(el('p', { textContent: trcT('notYourProfile') }));
      return;
    }
    const cards = result.missing.map((reel) => card(reel, response.confirmed.includes(reel.id)));
    panel.replaceChildren(el('div', { className: 'trc-grid' }, ...cards));
    if (result.unchecked.length) {
      panel.append(el('p', {
        textContent: trcT('unchecked', result.unchecked.length),
      }));
    }
    // De una en una, para no lanzar muchas peticiones seguidas a Instagram.
    for (let i = 0; i < Math.min(cards.length, 30) && panel.isConnected; i += 1) {
      await complete(cards[i], result.missing[i]);
    }
  }

  function open(tab, username) {
    close();
    // Estructura de Instagram: <div><div role="tablist">…</div></div> y la cuadrícula a continuación.
    const tablist = tab.closest('[role="tablist"]');
    if (!tablist) return;
    const bar = tablist.parentElement;
    const layout = measureGrid();
    const rest = [];
    for (let node = tablist.nextElementSibling; node; node = node.nextElementSibling) rest.push(node);
    for (let node = bar.nextElementSibling; node; node = node.nextElementSibling) rest.push(node);
    rest.forEach((node) => node.classList.add('trc-hidden'));
    hidden = rest;

    const panel = el('div', { id: 'trc-panel' });
    if (layout) {
      panel.style.setProperty('--trc-columns', layout.columns);
      panel.style.setProperty('--trc-gap', `${layout.gap}px`);
      panel.style.setProperty('--trc-ratio', layout.ratio);
      panel.style.maxWidth = `${layout.width}px`;
    }
    bar.after(panel);

    const color = getComputedStyle(tablist).color;
    tablist.classList.add('trc-open');
    tab.classList.add('trc-active');
    tab.style.borderBottomColor = color;
    tab.style.color = color;
    const icon = tab.querySelector('svg');
    if (icon) icon.style.color = color;
    openedAt = location.pathname;
    panelUser = username;
    fill(panel, username);
  }

  // Vuelve a pedir la lista; si Instagram salió de la pestaña, regresa a ella.
  function refresh(username) {
    const panel = document.getElementById('trc-panel');
    if (panel) {
      fill(panel, username);
      return;
    }
    pendingOpen = username;
    if (location.pathname !== `/${username}/reels/`) {
      document.querySelector(`main [role="tablist"] a[href="/${username}/reels/"]`)?.click();
    } else openPending();
  }

  document.addEventListener('trc-deleted', (event) => {
    const code = event.detail;
    removed.add(code);
    const wasOpen = Boolean(openedAt) && (opened.has(code) || Boolean(document.querySelector(`.trc-card[data-code="${CSS.escape(code)}"]`)));
    document.querySelector(`.trc-card[data-code="${CSS.escape(code)}"]`)?.remove();
    // Se espera a que Instagram cierre su ventana.
    if (wasOpen) setTimeout(() => (trialCount(panelUser) ? refresh(panelUser) : showState()), 1500);
    else showState();
  });

  document.addEventListener('trc-published', async () => {
    const username = ownUsername || location.pathname.match(PROFILE)?.[1];
    if (!username) return;
    remember(username, Math.max(1, trials[username] || 0));
    const response = await loadMedia();
    if (!response.error) data(username).media = response.media;
    showState();
    const panel = document.getElementById('trc-panel');
    if (panel) fill(panel, panelUser);
  });

  function addTab() {
    const username = location.pathname.match(PROFILE)?.[1];
    if (!username || document.getElementById('trc-tab')) return;
    if (ownUsername && username !== ownUsername) return;
    const tablist = document.querySelector('main [role="tablist"]');
    const reels = tablist?.querySelector(`a[href="/${username}/reels/"]`);
    if (!reels) return;
    // Cada pestaña va en su propio contenedor: se copia el de una NO seleccionada.
    const wrapperOf = (link) => [...tablist.children].find((child) => child.contains(link));
    const reelsWrapper = wrapperOf(reels);
    const other = tablist.querySelector('a[aria-selected="false"]') || reels;
    const wrapper = wrapperOf(other).cloneNode(true);
    const tab = wrapper.matches('a') ? wrapper : wrapper.querySelector('a');
    tab.id = 'trc-tab';
    tab.setAttribute('href', '#');
    tab.setAttribute('aria-selected', 'false');
    tab.setAttribute('aria-label', trcT('tab'));
    tab.title = trcT('tab');

    const icon = tab.querySelector('svg');
    const flask = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [name, value] of Object.entries({
      class: icon?.getAttribute('class') || '', viewBox: '0 0 24 24',
      width: icon?.getAttribute('width') || '24', height: icon?.getAttribute('height') || '24',
      fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      role: 'img', 'aria-label': trcT('tab'),
    })) flask.setAttribute(name, value);
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M8.5 2.5h7M10 2.5v6.2L4.3 18.4A2 2 0 0 0 6 21.5h12a2 2 0 0 0 1.700-3.100L14 8.700V2.500M7.3 14h9.4');
    flask.append(path);
    const holder = icon?.parentElement || tab;
    // Deja solo el icono (otras extensiones añaden contadores dentro de la pestaña).
    if (holder === tab) tab.replaceChildren(flask);
    else {
      holder.replaceChildren(flask);
      tab.replaceChildren(holder);
    }
    tab.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (loading.has(username)) return;
      pendingOpen = username;
      if (location.pathname === `/${username}/reels/`) {
        if (ready.has(username)) openPending();
        return;
      }
      // Desde otra pestaña: pasa primero por Reels.
      close();
      document.querySelector(`main [role="tablist"] a[href="/${username}/reels/"]`)?.click();
    });
    wrapper.dataset.trcWrapper = '';
    wrapper.classList.add('trc-hidden');
    reelsWrapper.after(wrapper);
  }

  function update() {
    timer = null;
    const floating = modal && REEL.test(location.pathname); // la pestaña sigue detrás de la ventana
    if (openedAt && !floating && (openedAt !== location.pathname || !document.getElementById('trc-panel'))) close();
    collect();
    addTab();
    openPending();
    const username = location.pathname.match(REELS)?.[1];
    if (username && document.getElementById('trc-tab') && !ready.has(username) && !loading.has(username)) loadAll(username);
    showState();
  }

  // Al pulsar otra pestaña se restaura el contenido de Instagram.
  document.addEventListener('click', (event) => {
    const link = event.target.closest?.('a[href]');
    if (openedAt && link && link.id !== 'trc-tab' && !link.closest('#trc-panel, [role="dialog"]')) close();
  }, true);

  new MutationObserver(() => { timer ??= setTimeout(update, 300); })
    .observe(document.documentElement, { childList: true, subtree: true });

  chrome.runtime.sendMessage({ type: 'remembered' }).then((stored) => {
    ownUsername = stored.username || null;
    trials = stored.trials || {};
    update();
  });

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type === 'lang') return reply(document.documentElement.lang);
    if (message?.type !== 'seen') return;
    collect();
    const username = location.pathname.match(REELS)?.[1] || null;
    const { codes, top } = username ? data(username) : { codes: [], top: [] };
    reply({ username, codes: [...codes], top });
  });
})();
