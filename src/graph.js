// Cliente mínimo de la Instagram Graph API. El token viaja en el header, nunca en la URL.
const fs = require('node:fs');

class GraphError extends Error {
  constructor(message, { status, details, ambiguous = false } = {}) {
    super(message);
    this.name = 'GraphError';
    this.status = status;
    this.details = details;
    // true: no sabemos si Meta llegó a ejecutar la operación
    this.ambiguous = ambiguous;
  }
}

function createGraphClient(config) {
  async function send(url, options) {
    let res;
    let body;
    try {
      res = await fetch(url, options);
      body = await res.json();
    } catch (err) {
      throw new GraphError(`Sin respuesta válida de Meta: ${err.message}`, {
        status: res?.status, ambiguous: true,
      });
    }
    if (!res.ok || body.error) {
      const e = body.error || body.debug_info || {};
      throw new GraphError(e.error_user_msg || e.message || `HTTP ${res.status}`, {
        status: res.status,
        details: { code: e.code, subcode: e.error_subcode, type: e.type, fbtrace_id: e.fbtrace_id },
        ambiguous: res.status >= 500,
      });
    }
    return body;
  }

  function call(method, path, token, { query, body } = {}) {
    const url = new URL(`${config.graphOrigin}/${config.version}/${path}`);
    for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, v);
    const headers = { Authorization: `Bearer ${token}` };
    if (body) headers['Content-Type'] = 'application/json';
    return send(url, {
      method,
      headers,
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
  }

  return {
    createContainer: (acc, params) =>
      call('POST', `${acc.igUserId}/media`, acc.token, { body: params }),

    async uploadFile(acc, containerId, filePath) {
      const file = await fs.openAsBlob(filePath);
      return send(`${config.ruploadOrigin}/ig-api-upload/${config.version}/${containerId}`, {
        method: 'POST',
        headers: {
          Authorization: `OAuth ${acc.token}`,
          offset: '0',
          file_size: String(file.size),
        },
        body: file,
      });
    },

    containerStatus: (acc, containerId) =>
      call('GET', containerId, acc.token, { query: { fields: 'status_code,status' } }),

    publish: (acc, containerId) =>
      call('POST', `${acc.igUserId}/media_publish`, acc.token, { body: { creation_id: containerId } }),

    media: (acc, mediaId) =>
      call('GET', mediaId, acc.token, { query: { fields: 'id,permalink,media_product_type,timestamp' } }),

    async publishingLimit(acc) {
      const res = await call('GET', `${acc.igUserId}/content_publishing_limit`, acc.token, {
        query: { fields: 'config,quota_usage' },
      });
      return res.data?.[0];
    },
  };
}

module.exports = { createGraphClient, GraphError };
