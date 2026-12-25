// Ciclo de vida de un Trial Reel:
// creating -> uploading (solo archivo) -> processing -> ready -> publishing -> published
// Finales alternativos: failed, publish_unknown
const fs = require('node:fs');
const crypto = require('node:crypto');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function createJobs({ config, graph, store, accounts, discard }) {
  const running = new Set();

  function update(job, patch) {
    Object.assign(job, patch, { updatedAt: new Date().toISOString() });
    store.save();
    return job;
  }

  const fail = (job, err) => update(job, {
    status: 'failed',
    error: { message: err.message, ...(err.details || {}) },
  });

  // Cuando Instagram ya tiene el video (o el envío terminó mal) se borran las copias del servidor,
  // salvo que otro envío en curso use el mismo enlace.
  const ACTIVE = ['creating', 'uploading', 'processing'];
  function discardFiles(job) {
    for (const url of [job.params.video_url, job.params.cover_url]) {
      if (!url) continue;
      const shared = store.data.some((j) => j !== job && ACTIVE.includes(j.status)
        && (j.params.video_url === url || j.params.cover_url === url));
      if (!shared) discard(url);
    }
  }

  async function waitUntilFinished(job, acc) {
    const deadline = Date.now() + config.pollTimeoutMs;
    let lastError;
    while (Date.now() < deadline) {
      try {
        const { status_code: code, status } = await graph.containerStatus(acc, job.containerId);
        lastError = undefined;
        if (code === 'FINISHED' || code === 'PUBLISHED') return code;
        if (code === 'ERROR' || code === 'EXPIRED') {
          throw Object.assign(new Error(`Contenedor ${code}: ${status || 'sin detalle'}`), { terminal: true });
        }
      } catch (err) {
        if (err.terminal) throw err;
        lastError = err; // fallo transitorio: se reintenta hasta el límite
      }
      await sleep(config.pollIntervalMs);
    }
    throw new Error(`Se agotó el tiempo esperando el video${lastError ? `: ${lastError.message}` : ''}`);
  }

  async function markPublished(job, mediaId) {
    update(job, { status: 'published', mediaId, error: undefined });
    if (job.disableComments) {
      try {
        await graph.disableComments(accounts.get(job.igUserId), mediaId);
      } catch (err) {
        update(job, { warning: `Publicado, pero no se pudieron desactivar los comentarios: ${err.message}` });
      }
    }
    try {
      const media = await graph.media(accounts.get(job.igUserId), mediaId);
      update(job, { permalink: media.permalink });
    } catch { /* el permalink es opcional */ }
  }

  // media_publish nunca se reintenta solo: podría duplicar el reel.
  async function publish(job) {
    const acc = accounts.get(job.igUserId);
    update(job, { status: 'publishing', error: undefined });
    try {
      const { id } = await graph.publish(acc, job.containerId);
      await markPublished(job, id);
    } catch (err) {
      let code;
      try {
        ({ status_code: code } = await graph.containerStatus(acc, job.containerId));
      } catch { /* se trata abajo */ }
      if (code === 'PUBLISHED') {
        update(job, { status: 'published', error: undefined });
      } else if (err.ambiguous) {
        update(job, {
          status: 'publish_unknown',
          error: { message: `${err.message}. Revisa la cuenta antes de crear otro.` },
        });
      } else if (code === 'FINISHED') {
        // Meta rechazó la publicación (p. ej. límite diario): se puede reintentar.
        update(job, { status: 'ready', error: { message: err.message, ...(err.details || {}) } });
      } else {
        fail(job, err);
      }
    }
  }

  async function run(job) {
    if (running.has(job.id)) return;
    running.add(job.id);
    try {
      const acc = accounts.get(job.igUserId);
      if (!job.containerId) {
        const { id } = await graph.createContainer(acc, job.params);
        update(job, { containerId: id, status: job.filePath ? 'uploading' : 'processing' });
      }
      if (job.status === 'uploading') {
        await graph.uploadFile(acc, job.containerId, job.filePath);
        update(job, { status: 'processing' });
      }
      const code = await waitUntilFinished(job, acc);
      if (code === 'PUBLISHED') update(job, { status: 'published' });
      else if (job.autoPublish) await publish(job);
      else update(job, { status: 'ready' });
    } catch (err) {
      fail(job, err);
    } finally {
      if (job.filePath) fs.rm(job.filePath, { force: true }, () => {});
      discardFiles(job);
      running.delete(job.id);
    }
  }

  return {
    create({ igUserId, params, autoPublish, filePath, idempotencyKey, disableComments }) {
      const now = new Date().toISOString();
      const job = {
        id: crypto.randomUUID(),
        igUserId,
        status: 'creating',
        params,
        autoPublish,
        filePath,
        idempotencyKey,
        disableComments,
        createdAt: now,
        updatedAt: now,
      };
      store.data.push(job);
      store.save();
      run(job);
      return job;
    },
    find: (id) => store.data.find((j) => j.id === id),
    // La clave de repetición es de cada cuenta: no se puede leer el envío de otra.
    findByKey: (key, igUserId) => store.data.find((j) => j.idempotencyKey === key && j.igUserId === igUserId),
    uses: (name) => store.data.some((j) => ACTIVE.includes(j.status)
      && [j.params.video_url, j.params.cover_url].some((url) => url?.endsWith(`/${name}`))),
    removeAll(igUserId) {
      store.save(store.data.filter((j) => j.igUserId !== igUserId));
    },
    list: () => [...store.data].reverse(),
    publish,
    // Al reiniciar: retoma lo que es seguro retomar.
    resume() {
      for (const job of store.data) {
        if (job.status === 'processing') run(job);
        else if (job.status === 'creating' || job.status === 'uploading') {
          fail(job, new Error('El servidor se reinició antes de completar la creación'));
          discardFiles(job);
        } else if (job.status === 'publishing') {
          update(job, {
            status: 'publish_unknown',
            error: { message: 'El servidor se reinició al publicar. Revisa la cuenta.' },
          });
          discardFiles(job);
        }
      }
    },
  };
}

module.exports = { createJobs };
