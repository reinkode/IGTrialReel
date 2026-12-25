// Cuentas disponibles: la del .env, las conectadas por OAuth y las de "Iniciar sesión con Instagram".
function createAccounts(config, store, cipher) {
  // Las que entran por la extensión guardan el token cifrado.
  const own = (a) => Boolean(a?.login);
  const all = () => {
    const map = { ...store.data };
    if (config.igUserId && config.accessToken && !own(map[config.igUserId])) {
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
      if (!own(a)) return { igUserId, token: a.token };
      // Las de Instagram Login van a graph.instagram.com; las de Facebook, al Graph de siempre.
      const origin = a.login === 'instagram' ? config.login.graphOrigin : config.graphOrigin;
      return { igUserId, token: cipher.open(a.token), origin };
    },
    info: (igUserId) => all()[igUserId],
    save(igUserId, account) {
      store.save({ ...store.data, [igUserId]: { ...account, token: cipher.seal(account.token) } });
    },
    update(igUserId, patch) {
      if (!store.data[igUserId]) return;
      const sealed = patch.token ? { token: cipher.seal(patch.token) } : {};
      store.save({ ...store.data, [igUserId]: { ...store.data[igUserId], ...patch, ...sealed } });
    },
    remove(igUserId) {
      const { [igUserId]: gone, ...rest } = store.data;
      store.save(rest);
    },
    // Meta puede identificar a la persona por cualquiera de sus dos identificadores.
    findByMetaId: (id) => Object.keys(store.data).find((key) => key === id || store.data[key].appUserId === id),
    add(found) {
      const next = { ...store.data };
      for (const a of found) next[a.igUserId] = { token: a.token, username: a.username };
      store.save(next);
    },
  };
}

module.exports = { createAccounts };
