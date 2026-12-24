// Cuentas disponibles: la del .env y las conectadas por OAuth.
function createAccounts(config, store) {
  const all = () => {
    const map = { ...store.data };
    if (config.igUserId && config.accessToken) {
      map[config.igUserId] = { token: config.accessToken, username: map[config.igUserId]?.username };
    }
    return map;
  };
  return {
    list: () => Object.entries(all()).map(([igUserId, a]) => ({ igUserId, username: a.username })),
    // Sin id: la única cuenta disponible o la del .env
    resolveId(requested) {
      const ids = Object.keys(all());
      if (requested) return ids.includes(requested) ? requested : null;
      if (config.igUserId && ids.includes(config.igUserId)) return config.igUserId;
      return ids.length === 1 ? ids[0] : null;
    },
    get(igUserId) {
      const a = all()[igUserId];
      if (!a) throw new Error(`No hay token para la cuenta ${igUserId}`);
      return { igUserId, token: a.token };
    },
    add(found) {
      const next = { ...store.data };
      for (const a of found) next[a.igUserId] = { token: a.token, username: a.username };
      store.save(next);
    },
  };
}

module.exports = { createAccounts };
