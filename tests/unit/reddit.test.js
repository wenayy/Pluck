'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
require('../../src/shared/util');
globalThis.Pluck.sites = { common: {} };
require('../../src/content/sites/reddit');
const { util, sites } = globalThis.Pluck;
const { fromData } = sites.reddit._test;

test('Reddit gallery follows post order and preserves genuine zero counts', () => {
  const post = fromData({
    name: 't3_abc123', score: 0, num_comments: 0,
    gallery_data: { items: [{ media_id: 'two' }, { media_id: 'one' }] },
    media_metadata: { one: { s: { u: 'https://i.redd.it/one.jpg' } }, two: { s: { u: 'https://preview.redd.it/two.jpg?a=1&amp;b=2' } } },
  });
  assert.equal(post.id, 'abc123');
  assert.equal(post.likes, 0);
  assert.equal(post.views, null);
  assert.deepEqual(post.items.map(it => it.url), ['https://preview.redd.it/two.jpg?a=1&b=2', 'https://i.redd.it/one.jpg']);
});

test('Reddit limits downloads to native media and distinguishes videos with identical filenames', () => {
  assert.equal(fromData({ name: 't3_abc123', url: 'https://i.redd.it.example.test/file.jpg' }), null);
  assert.equal(fromData({ name: 't3_abc123', media: { reddit_video: { fallback_url: 'https://v.redd.it/asset1/HLSPlaylist.m3u8' } } }), null);
  const video = fromData({ name: 't3_abc123', media: { reddit_video: { fallback_url: 'https://v.redd.it/asset1/DASH_720.mp4' } } });
  assert.equal(video.items[0].type, 'video');
  assert.notEqual(video.items[0].key, util.assetKey('https://v.redd.it/asset2/DASH_720.mp4'));
});

test('sorts negative and zero scores, with unknown metrics last in either direction', () => {
  const scores = [null, -3, 0, 15].map(likes => ({ likes }));
  for (const ascending of [true, false]) {
    const actual = scores.slice().sort((a, b) => util.comparePostMetric(a, b, 'likes', ascending)).map(post => post.likes);
    assert.deepEqual(actual, ascending ? [-3, 0, 15, null] : [15, 0, -3, null]);
  }
});
