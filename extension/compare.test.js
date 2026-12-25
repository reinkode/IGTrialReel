const test = require('node:test');
const assert = require('node:assert');
const { compareReels } = require('./compare');

const reel = (code, day, type = 'REELS') => ({
  media_product_type: type, permalink: `https://www.instagram.com/reel/${code}/`, timestamp: `2026-12-${day}T00:00:00+0000`,
});
const codes = (list) => list.map((m) => m.permalink.split('/')[4]);

test('separa visibles, ausentes y sin revisar', () => {
  const media = [reel('prueba', 25), reel('a', 20), reel('b', 15), reel('viejo', 10), reel('foto', 24, 'FEED')];
  const r = compareReels(media, ['a', 'b'], []);
  assert.deepEqual(codes(r.visible), ['a', 'b']);
  assert.deepEqual(codes(r.missing), ['prueba']);
  assert.deepEqual(codes(r.unchecked), ['viejo']);
});

test('un reel antiguo fijado no marca como ausentes los que faltan por cargar', () => {
  const media = [reel('a', 20), reel('b', 15), reel('fijado', 1)];
  const r = compareReels(media, ['fijado', 'a'], ['fijado']);
  assert.deepEqual(r.missing, []);
  assert.deepEqual(codes(r.unchecked), ['b']);
});
