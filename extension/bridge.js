// Se ejecuta en el contexto de la propia página (world: MAIN). Abre un reel de prueba en la misma
// ventana flotante que los reels normales: se añade a la lista que usa esa ventana y se quita al cerrarla.
// Depende de piezas internas de Instagram; si cambian, content.js abre la página completa del reel.
(() => {
  const PREFIX = 'client:trc:';
  let list = null; // lista de reels de la cuadrícula a la que se ha añadido el de prueba

  const onReel = () => /^\/(?:[^/]+\/)?reel\//.test(location.pathname);

  function clean() {
    if (!list) return;
    for (let i = list.length - 1; i >= 0; i -= 1) if (list[i].__id?.startsWith(PREFIX)) list.splice(i, 1);
    list = null;
  }

  // Se quita antes de que Instagram vuelva a pintar la cuadrícula, para que no aparezca en Reels.
  window.addEventListener('popstate', () => { if (!onReel()) clean(); }, true);
  for (const name of ['pushState', 'replaceState']) {
    const original = history[name];
    history[name] = function (...args) {
      const result = original.apply(this, args);
      if (!onReel()) clean();
      return result;
    };
  }

  // La ventana usa el identificador numérico, que es el código del enlace escrito en base 64.
  function mediaId(code) {
    const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    let id = 0n;
    for (const char of code) id = id * 64n + BigInt(abc.indexOf(char));
    return String(id);
  }

  // Busca, desde una celda de Reels, el componente de la cuadrícula y lo que usa para abrir la ventana.
  function findGrid() {
    const cell = document.querySelector('main a[href*="/reel/"]:not(.trc-card)');
    let fiber = cell?.[Object.keys(cell).find((key) => key.startsWith('__reactFiber'))];
    for (; fiber; fiber = fiber.return) {
      const values = fiber.updateQueue?.memoCache?.data?.flat();
      if (!values) continue;
      const fn = (mark) => values.find((v) => typeof v === 'function' && v.toString().includes(mark));
      const open = fn('logPolarisPostModalOpen');
      const load = fn('usesPostQuery');
      const reels = values.find((v) => Array.isArray(v) && v[0]?.media?.code);
      if (open && load && reels) return { open, load, reels };
    }
    return null;
  }

  async function openModal(code, { open, load, reels }, env) {
    const pk = mediaId(code);
    const recordId = `XDTMediaDict:${pk}`;
    const record = () => env.getStore().getSource().get(recordId);
    load(code, pk, { withRelayContent: false });
    for (let i = 0; i < 40 && !record(); i += 1) await new Promise((resolve) => setTimeout(resolve, 200));
    if (!record()) throw new Error('sin datos');
    const id = PREFIX + code;
    env.commitUpdate((store) => {
      const entry = store.get(id) || store.create(id, 'XDTClipsItemDict');
      entry.setLinkedRecord(store.get(recordId), 'media');
    });
    clean();
    reels.push({ ...reels[0], __id: id, media: { ...reels[0].media, pk, code, id: record().id } });
    list = reels;
    open(pk);
  }

  // ----- Borrados: Instagram los anota en su estado; se avisa a content.js para refrescar la lista -----
  function codeOf(id) {
    const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    let n = BigInt(String(id).split('_')[0]);
    let code = '';
    for (; n > 0n; n /= 64n) code = abc[Number(n % 64n)] + code;
    return code;
  }

  const fiberOf = (node) => node?.[Object.keys(node).find((key) => key.startsWith('__reactFiber'))];
  const findFiber = (node, test) => {
    for (let fiber = fiberOf(node); fiber; fiber = fiber.return) if (test(fiber)) return fiber;
    return null;
  };

  let watching = false;
  function watchDeletes() {
    if (watching) return;
    const found = findFiber(document.querySelector('main'), (f) => f.memoizedProps?.store?.getState?.()?.posts?.deletedIds);
    if (!found) return;
    watching = true;
    const { store } = found.memoizedProps;
    const reported = new Set();
    store.getState().posts.deletedIds.forEach((id) => reported.add(id));
    store.subscribe(() => {
      store.getState().posts?.deletedIds?.forEach((id) => {
        if (reported.has(id) || !/^\d/.test(String(id))) return;
        reported.add(id);
        clean();
        document.dispatchEvent(new CustomEvent('trc-deleted', { detail: codeOf(id) }));
      });
    });
  }

  // ----- Ventana "New reel": marcar dónde va el interruptor y leer lo que se va a publicar -----
  const named = (part) => (fiber) => String(fiber.type?.displayName || '').includes(part);
  const creationState = (node) => findFiber(node, (f) => f.memoizedProps?.state?.media && f.memoizedProps?.dispatch)?.memoizedProps.state;

  function markCreation() {
    for (const input of document.querySelectorAll('[role="dialog"] input[role="switch"]')) {
      if (!findFiber(input, named('PolarisCreationModalComposeSchedulingSettings'))) continue;
      const state = creationState(input);
      const ids = state?.multiPostOrder;
      if (ids?.length !== 1 || state.media.get(ids[0])?.type !== 'video') return;
      if (!input.hasAttribute('data-trc-schedule')) input.setAttribute('data-trc-schedule', '');
      for (const button of input.closest('[role="dialog"]').querySelectorAll('[role="button"]')) {
        if (button.hasAttribute('data-trc-share') || button.querySelector('svg') || !button.textContent.trim()) continue;
        if (findFiber(button, named('PolarisCreationModalHeader'))) button.setAttribute('data-trc-share', '');
      }
    }
  }

  const username = (value) => (typeof value === 'string' ? value : value?.username ?? value?.user?.username ?? null);

  function snapshot() {
    const state = creationState(document.querySelector('input[data-trc-schedule]'));
    const item = state.media.get(state.multiPostOrder[0]);
    const cover = item.coverPhoto || {};
    const advanced = state.advancedSettings || {};
    return {
      video: item.video.file,
      duration: item.video.videoDurationSec,
      trim: item.trim && { start: item.trim.start, end: item.trim.end },
      muted: item.audio !== 'on',
      reframed: item.scale > 1 || Boolean(item.panningOffsetRatioX) || Boolean(item.panningOffsetRatioY),
      edited: (item.filters?.filterName || 'normal') !== 'normal' || Object.values(item.adjustmentParams || {}).some(Boolean),
      altText: Boolean(item.altText),
      cover: cover.selectedCoverPhoto?.file || null,
      coverTime: cover.selectedCoverPhotoTime,
      caption: state.caption || '',
      collaborators: [...(state.collaborators || [])].map(username),
      userTags: [...(item.tags?.values() || [])].map(username),
      location: state.location && {
        id: String(state.location.external_id || ''), source: state.location.external_id_source, name: state.location.name,
      },
      isAiGenerated: Boolean(state.isGenAiSelfDisclosure),
      scheduled: Boolean(state.scheduledPublishTime),
      disableComments: Boolean(advanced.hasCommentsDisabled),
      hideLikes: Boolean(advanced.hasLikeViewCountsDisabled),
      noAudioReuse: Boolean(advanced.hasAudioReuseDisabled),
      subtitles: Boolean(advanced.hasVideoSubtitlesEnabled),
      facebook: Boolean(state.facebookCrossPostingConfig?.shareToFacebookReels || state.facebookCrossPostingConfig?.shareToFacebookFeed),
      threads: Boolean(state.threadsCrossPostingConfig?.sharedToThreads),
      event: Boolean(state.upcomingEvent),
    };
  }

  document.addEventListener('trc-snapshot', (event) => {
    let message;
    try {
      message = { trc: 'snapshot', id: event.detail, data: snapshot() };
    } catch {
      message = { trc: 'snapshot', id: event.detail, data: null };
    }
    window.postMessage(message, location.origin);
  });

  // Segundo seguro: con "Trial reel" activado, Instagram no puede subir ni publicar por su cuenta.
  const blocked = (url) => document.documentElement.dataset.trcTrial === 'on'
    && /rupload_ig(video|photo)|\/media\/configure/.test(String(url));
  const nativeFetch = window.fetch;
  window.fetch = function (input, ...rest) {
    if (blocked(input?.url ?? input)) return Promise.reject(new TypeError('Bloqueado: se publica como trial reel'));
    return nativeFetch.call(this, input, ...rest);
  };
  const nativeOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.trcUrl = url;
    return nativeOpen.call(this, method, url, ...rest);
  };
  const nativeSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    if (blocked(this.trcUrl)) throw new Error('Bloqueado: se publica como trial reel');
    return nativeSend.apply(this, args);
  };

  new MutationObserver(() => {
    try {
      watchDeletes();
      markCreation();
    } catch { /* si Instagram cambia, no aparece el interruptor */ }
  }).observe(document.documentElement, { childList: true, subtree: true });

  document.addEventListener('trc-modal', (event) => {
    const code = event.detail;
    let grid;
    let env;
    try {
      grid = findGrid();
      const relay = window.require('PolarisRelayEnvironment');
      env = relay.default || relay;
    } catch {
      return;
    }
    if (!grid || !env?.commitUpdate) return;
    event.preventDefault(); // avisa a content.js de que se encarga esta página
    openModal(code, grid, env).catch(() => {
      clean();
      document.dispatchEvent(new CustomEvent('trc-modal-failed', { detail: code }));
    });
  });
})();
