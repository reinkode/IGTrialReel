// Ventana "New reel": añade el interruptor "Trial reel". Activado, "Share" no publica en Instagram:
// envía el video y sus opciones a tu servidor, que lo publica como reel de prueba.
(() => {
  const CHUNK = 3 * 1024 * 1024; // múltiplo de 3: cada trozo es base64 independiente
  let on = false;
  let busy = false;
  let auto = false; // "Share to everyone automatically"
  let queued = false; // hay un reel de prueba todavía procesándose

  const ICONS = {
    hidden: 'M3 3l18 18M2.5 13.5C4.5 9 8 7 12 7c1.2 0 2.300.2 3.300.5M18.500 9.200c1.300 1.100 2.300 2.500 3 4.300M9.500 13a3 3 0 0 0 3.500 3.500',
    profile: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20ZM12 7a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7ZM5.800 19.500C7 17 9.300 16 12 16s5 1 6.200 3.500',
    auto: 'M6 18 18 6M8 6h10v10',
  };

  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [key, value] of Object.entries({
      viewBox: '0 0 24 24', width: 24, height: 24, fill: 'none', stroke: 'currentColor',
      'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
    })) svg.setAttribute(key, value);
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', ICONS[name]);
    svg.append(path);
    return svg;
  }

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const make = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };

  async function call(message) {
    const response = await chrome.runtime.sendMessage(message);
    if (!response || response.error) throw new Error(trcError(response));
    return response;
  }

  function flag() {
    if (on) document.documentElement.dataset.trcTrial = 'on';
    else delete document.documentElement.dataset.trcTrial;
  }

  // Con el interruptor activado y otro envío en curso, "Share" queda deshabilitado.
  function paint() {
    const blocked = on && queued;
    for (const share of document.querySelectorAll('[data-trc-share]')) {
      share.toggleAttribute('data-trc-blocked', blocked);
      if (blocked) share.setAttribute('aria-disabled', 'true');
      else share.removeAttribute('aria-disabled');
    }
    const note = document.getElementById('trc-queued');
    if (note) note.hidden = !blocked;
  }

  async function checkQueue() {
    try {
      // Sin respuesta del servidor no se bloquea: el fallo se verá al enviar.
      queued = Boolean((await chrome.runtime.sendMessage({ type: 'pending' }))?.pending);
    } catch {
      queued = false;
    }
    paint();
    return queued;
  }
  setInterval(() => { if (document.getElementById('trc-row')) checkQueue(); }, 4000);

  function switcher(label, checked, change) {
    const node = make('button', { type: 'button', className: 'trc-switch' });
    node.setAttribute('role', 'switch');
    node.setAttribute('aria-label', label);
    node.setAttribute('aria-checked', String(checked));
    node.addEventListener('click', () => {
      const next = node.getAttribute('aria-checked') !== 'true';
      node.setAttribute('aria-checked', String(next));
      change(next);
    });
    return node;
  }

  const closeSettings = () => document.getElementById('trc-sheet')?.remove();

  function openSettings() {
    closeSettings();
    const line = (name, ...content) => make('div', { className: 'trc-item' }, icon(name), make('div', {}, ...content));
    const ok = make('button', { type: 'button', className: 'trc-ok', textContent: trcT('gotIt') });
    ok.addEventListener('click', closeSettings);
    const card = make('div', { className: 'trc-card-settings' },
      make('h2', { textContent: trcT('settingsTitle') }),
      line('hidden', make('p', { textContent: trcT('hidden') })),
      line('profile', make('p', { textContent: trcT('profile') })),
      line('auto',
        make('div', { className: 'trc-line' }, make('span', { textContent: trcT('auto') }),
          switcher(trcT('auto'), auto, (value) => { auto = value; })),
        make('p', { className: 'trc-muted', textContent: trcT('autoAbout') })),
      ok,
      make('a', { href: 'https://creators.instagram.com/blog/instagram-trial-reels', target: '_blank', rel: 'noopener', textContent: trcT('learnMore') }));
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-label', trcT('settingsTitle'));
    const sheet = make('div', { id: 'trc-sheet' }, card);
    sheet.addEventListener('click', (event) => { if (event.target === sheet) closeSettings(); });
    document.body.append(sheet);
    ok.focus();
  }

  // Escape cierra solo esta ventana, no el borrador de Instagram.
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !document.getElementById('trc-sheet')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    closeSettings();
  }, true);

  function render() {
    const schedule = document.querySelector('input[data-trc-schedule]');
    if (!schedule || !document.querySelector('[data-trc-share]')) {
      if (!schedule && !busy) {
        on = false;
        auto = false;
        flag();
        closeSettings();
      }
      return;
    }
    if (document.getElementById('trc-row')) return paint();
    // La fila de "Schedule content" es el mayor contenedor que solo contiene su texto.
    let row = schedule.parentElement;
    while (row.parentElement && !row.textContent.trim()) row = row.parentElement;
    while (row.parentElement && row.parentElement.textContent === row.textContent) row = row.parentElement;

    const settings = make('button', { type: 'button', className: 'trc-link', textContent: trcT('settings') });
    settings.addEventListener('click', openSettings);
    const box = make('div', { id: 'trc-row' },
      make('div', { className: 'trc-line' }, make('span', { textContent: trcT('trial') }),
        switcher(trcT('trial'), on, (value) => { on = value; flag(); paint(); checkQueue(); })),
      make('p', { id: 'trc-queued', textContent: trcT('queued'), hidden: true }),
      make('p', { className: 'trc-muted' }, trcT('about'), settings, '.'));
    row.after(box);
    checkQueue();
  }

  // El avance se ve en la ventana de la extensión, no sobre la página.
  const report = (step, status, text, extra = {}) => chrome.runtime
    .sendMessage({ type: 'progress', state: { step, status, text, lang: trcLang(), ...extra } })
    .catch(() => {});

  function snapshot() {
    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID();
      const timer = setTimeout(() => done(null), 3000);
      function listen(event) {
        if (event.source === window && event.data?.trc === 'snapshot' && event.data.id === id) done(event.data.data);
      }
      function done(data) {
        clearTimeout(timer);
        window.removeEventListener('message', listen);
        if (data?.video) resolve(data);
        else reject(new Error(trcT('cannotRead')));
      }
      window.addEventListener('message', listen);
      document.dispatchEvent(new CustomEvent('trc-snapshot', { detail: id }));
    });
  }

  const base64 = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

  function upload(file, kind, name, progress) {
    return new Promise((resolve, reject) => {
      const port = chrome.runtime.connect({ name: 'upload' });
      let offset = 0;
      // Mantiene despierto el servicio de la extensión mientras el servidor recibe el archivo.
      const alive = setInterval(() => port.postMessage({ type: 'ping' }), 20000);
      const finish = (fn, value) => {
        clearInterval(alive);
        port.disconnect();
        fn(value);
      };
      const next = async () => {
        try {
          if (offset >= file.size) {
            port.postMessage({ type: 'end' });
            return;
          }
          const data = await base64(file.slice(offset, offset + CHUNK));
          offset += CHUNK;
          progress?.(Math.min(100, Math.round((offset / file.size) * 100)));
          port.postMessage({ type: 'chunk', data });
        } catch (err) {
          finish(reject, err);
        }
      };
      port.onMessage.addListener((message) => {
        if (message.next) next();
        else if (message.done) finish(resolve, message);
        else finish(reject, new Error(trcError(message)));
      });
      port.onDisconnect.addListener(() => {
        clearInterval(alive);
        reject(new Error(trcT('uploadCut')));
      });
      port.postMessage({ type: 'start', kind, name, mime: file.type });
      next();
    });
  }

  // Prepara la petición y anota lo que no se puede trasladar a un reel de prueba.
  function plan(post, features, shareAutomatically) {
    const has = (name) => features.includes(name);
    const lost = [];
    const body = { caption: post.caption, publish: true, graduationStrategy: shareAutomatically ? 'SS_PERFORMANCE' : 'MANUAL' };
    const old = trcT('oldServer');

    if (post.isAiGenerated) {
      if (!has('isAiGenerated')) throw new Error(trcT('aiNeedsUpdate'));
      body.isAiGenerated = true;
    }
    for (const [field, label] of [['collaborators', trcT('collaborators')], ['userTags', trcT('userTags')]]) {
      if (!post[field].length) continue;
      if (!has(field)) lost.push(`${label} (${old})`);
      else if (post[field].some((name) => !name)) lost.push(label);
      else body[field] = post[field];
    }
    if (post.location) {
      if (post.location.source === 'facebook_places' && post.location.id) body.locationId = post.location.id;
      else lost.push(trcT('location'));
    }
    if (post.disableComments) {
      if (has('disableComments')) body.disableComments = true;
      else lost.push(`${trcT('commentsOff')} (${old})`);
    }
    const seconds = Number(post.coverTime);
    if (!has('cover')) {
      if (Number.isFinite(seconds)) body.thumbOffset = Math.round(seconds * 1000);
      lost.push(`${trcT('cover')} (${old})`);
    }
    if (post.trim && (post.trim.start > 0.1 || post.trim.end < post.duration - 0.1)) lost.push(trcT('trim'));
    if (post.muted) lost.push(trcT('muted'));
    if (post.reframed) lost.push(trcT('reframed'));
    if (post.edited) lost.push(trcT('edited'));
    if (post.hideLikes) lost.push(trcT('hideLikes'));
    if (post.noAudioReuse) lost.push(trcT('noAudioReuse'));
    if (post.subtitles) lost.push(trcT('subtitles'));
    if (post.altText) lost.push(trcT('altText'));
    if (post.facebook) lost.push(trcT('facebook'));
    if (post.threads) lost.push(trcT('threads'));
    if (post.event) lost.push(trcT('event'));
    return { body, lost };
  }

  // Descarta el borrador de Instagram, que ya no se va a publicar desde allí. La ventana y su
  // confirmación se hacen invisibles: a la vista, se cierra como si se hubiera enviado normalmente.
  async function discard(dialog) {
    const layers = new Set();
    const hide = () => {
      for (let node of document.querySelectorAll('[role="dialog"]')) {
        // La capa entera (fondo oscuro incluido), sin llegar a tocar el contenido de la página.
        while (node.parentElement && node.parentElement !== document.body && !node.parentElement.querySelector('main')) {
          node = node.parentElement;
        }
        node.style.setProperty('opacity', '0', 'important');
        layers.add(node);
      }
    };
    const observer = new MutationObserver(hide); // actúa antes de que se pinte la confirmación
    observer.observe(document.body, { childList: true, subtree: true });
    hide();
    try {
      const before = new Set(document.querySelectorAll('[role="dialog"]'));
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true }));
      for (let i = 0; i < 30; i += 1) {
        await sleep(50);
        const confirmation = [...document.querySelectorAll('[role="dialog"]')]
          .find((node) => !before.has(node) && node.querySelector('button'));
        if (!confirmation) continue;
        confirmation.querySelector('button').click();
        break;
      }
      await sleep(600);
    } finally {
      observer.disconnect();
      // Si algo sigue abierto, se vuelve a mostrar.
      layers.forEach((node) => node.style.removeProperty('opacity'));
    }
  }

  async function follow(job, files) {
    for (let i = 0; i < 180; i += 1) {
      if (job.status === 'published') {
        report(2, 'done', trcT(job.warning ? 'commentsFailed' : 'published'), { link: job.permalink });
        document.dispatchEvent(new CustomEvent('trc-published'));
        break;
      }
      if (job.status === 'failed' || job.status === 'publish_unknown' || job.status === 'ready') {
        report(1, 'error', trcT('failed', job.error?.message || job.status));
        break;
      }
      report(1, 'active', trcT('processing'));
      await sleep(5000);
      try {
        job = await call({ type: 'job', id: job.id });
      } catch { /* fallo puntual: se vuelve a preguntar */ }
    }
    if (job.status === 'published' || job.status === 'failed') {
      for (const name of files) await call({ type: 'remove', name }).catch(() => {});
    } else if (job.status !== 'ready' && job.status !== 'publish_unknown') {
      report(1, 'waiting', trcT('stillWorking'));
    }
  }

  async function publish(dialog) {
    busy = true;
    // Se comprueba otra vez al pulsar, sin tocar el avance del envío que ya está en marcha.
    if (await checkQueue()) {
      busy = false;
      return;
    }
    const files = [];
    let shade;
    let sent = false;
    let step = 0;
    try {
      // Nombre de la opción tal como la muestra Instagram.
      const schedule = dialog.querySelector('input[data-trc-schedule]');
      let row = schedule?.parentElement;
      while (row?.parentElement && !row.textContent.trim()) row = row.parentElement;
      const scheduleName = row?.textContent.trim();
      if (schedule?.checked) throw new Error(trcT('noSchedule', scheduleName));
      const shareAutomatically = auto;
      // Si la ventana no es de la cuenta con la que entraste, se avisa antes de publicar.
      const { sessionUser } = await call({ type: 'remembered' });
      if (sessionUser && !dialog.innerText.toLowerCase().includes(sessionUser.toLowerCase())
        && !window.confirm(trcT('otherAccount', sessionUser))) return;
      const post = await snapshot();
      if (post.scheduled) throw new Error(trcT('noSchedule', scheduleName));
      if (!/\.(mp4|mov)$/i.test(post.video.name)) throw new Error(trcT('format'));
      if (post.video.size > 300 * 1024 * 1024) throw new Error(trcT('tooBig'));
      const { features } = await call({ type: 'features' });
      const { body, lost } = plan(post, features, shareAutomatically);
      if (lost.length && !window.confirm(trcT('confirmLost', lost.join('\n• ')))) return;

      shade = make('div', { id: 'trc-shade' });
      document.body.append(shade);
      await report(0, 'active', trcT('uploading', 0), { percent: 0 });
      const video = await upload(post.video, 'video', post.video.name,
        (p) => report(0, 'active', trcT('uploading', p), { percent: p }));
      files.push(video.name);
      body.videoUrl = video.url;
      if (features.includes('cover') && post.cover) {
        const cover = await upload(post.cover, 'cover', 'cover.jpg');
        files.push(cover.name);
        body.coverUrl = cover.url;
      }
      step = 1;
      report(1, 'active', trcT('creating'));
      const key = crypto.randomUUID();
      let job;
      sent = true;
      try {
        job = await call({ type: 'trial', body, key });
      } catch {
        job = await call({ type: 'trial', body, key }); // misma clave: no se duplica
      }
      shade.remove();
      await discard(dialog);
      busy = false;
      await follow(job, files);
    } catch (err) {
      report(step, 'error', trcT(sent ? 'checkAccount' : 'nothingPublished', err.message));
      if (!sent) for (const name of files) await call({ type: 'remove', name }).catch(() => {});
    } finally {
      shade?.remove();
      busy = false;
      render();
    }
  }

  // Con el interruptor activado, la pulsación de "Share" no llega a Instagram.
  function intercept(event) {
    if (!on) return;
    const share = event.target.closest?.('[data-trc-share]');
    if (!share) return;
    if (event.type !== 'click' && event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type !== 'keyup' && event.isTrusted && !busy) publish(share.closest('[role="dialog"]'));
  }
  for (const type of ['click', 'keydown', 'keyup']) window.addEventListener(type, intercept, true);

  new MutationObserver(render).observe(document.documentElement, {
    childList: true, subtree: true, attributes: true, attributeFilter: ['data-trc-schedule', 'data-trc-share'],
  });
  render();
})();
