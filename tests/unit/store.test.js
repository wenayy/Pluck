'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
require('../../src/shared/util.js');
require('../../src/content/store.js');
const { store, util } = globalThis.Pluck;

test('refreshing one post does not evict it or leave stale links after eviction', () => {
  const url = n => `https://video.twimg.com/fixture-${n}.mp4`;
  function add(id, n) {
    store.add(util.makePost({
      site: 'x', id: String(id), aliases: ['alias' + id], source: 'page',
      items: [{ type: 'video', url: url(n) }],
    }));
  }
  for (let i = 0; i < 4000; i++) add(1, i);
  assert.ok(store.get('x', '1'));
  assert.equal(store.get('x', 'alias1'), store.get('x', '1'));
  assert.equal(store.findByUrl(url(0)), null);
  assert.ok(store.findByUrl(url(3999)));

  for (let i = 2; i <= 3001; i++) add(i, i + 5000);
  assert.equal(store.get('x', '1'), null);
  assert.equal(store.get('x', 'alias1'), null);
  assert.equal(store.findByUrl(url(3999)), null);
  assert.equal(store.all().length, 3000);
});
