// visible: está en el perfil. missing: debería verse y no está (posible prueba).
// unchecked: es anterior a lo que se ha cargado; hay que seguir bajando.
function shortcode(permalink) {
  return permalink?.match(/\/(?:reel|p)\/([A-Za-z0-9_-]+)/)?.[1];
}

function compareReels(media, codes, top = []) {
  const seen = new Set(codes);
  const reels = media.filter((m) => m.media_product_type === 'REELS');
  // Fecha del reel más antiguo cargado, sin contar los posibles fijados.
  const times = reels
    .filter((m) => seen.has(shortcode(m.permalink)) && !top.includes(shortcode(m.permalink)))
    .map((m) => Date.parse(m.timestamp));
  const limit = times.length ? Math.min(...times) : Infinity;
  const result = { visible: [], missing: [], unchecked: [] };
  for (const reel of reels) {
    if (seen.has(shortcode(reel.permalink))) result.visible.push(reel);
    else if (Date.parse(reel.timestamp) > limit) result.missing.push(reel);
    else result.unchecked.push(reel);
  }
  return result;
}

if (typeof module !== 'undefined') module.exports = { compareReels, shortcode };
