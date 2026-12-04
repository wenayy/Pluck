'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const U = require('../../src/shared/util.js');

test('parseJsonLoose handles prefixes and streamed lines', () => {
  assert.deepEqual(U.parseJsonLoose('for (;;);{"a":1}'), [{ a: 1 }]);
  assert.deepEqual(U.parseJsonLoose('{"a":1}\n{"b":2}\n{"partial'), [{ a: 1 }, { b: 2 }]);
  assert.deepEqual(U.parseJsonLoose('<html>'), []);
  assert.deepEqual(U.parseJsonLoose(''), []);
});

test('walk visits every object once and survives cycles', () => {
  const a = { n: 1 };
  const b = { n: 2, a };
  a.b = b;
  const seen = [];
  U.walk({ list: [a, b, a] }, (o) => {
    if (o.n) seen.push(o.n);
  });
  assert.deepEqual(seen.sort(), [1, 2]);
});

test('shortcodeToId matches known Instagram ids', () => {
  assert.equal(U.shortcodeToId('DggvQ3uiGjv'), '4044440332912847087');
  assert.equal(U.shortcodeToId('bad*code'), null);
});

test('assetKey ignores size, query and extension', () => {
  assert.equal(U.assetKey('https://pbs.twimg.com/media/HYrEWS5XUAAYaQt?format=jpg&name=small'), 'hyrews5xuaayaqt');
  assert.equal(U.assetKey('https://pbs.twimg.com/media/HYrEWS5XUAAYaQt.jpg'), 'hyrews5xuaayaqt');
  assert.equal(U.assetKey('https://x.fbcdn.net/v/t51/123_456_n.jpg?stp=dst-jpg_s640x640'), '123_456_n');
});

test('buildFilename: tokens, folders, unsafe characters, single-item index', () => {
  const info = { site: 'x', author: 'a/b:c', id: '42', index: 1, total: 3, type: 'image', ext: 'jpg', takenAt: Date.UTC(2026, 0, 5, 12) };
  assert.equal(U.buildFilename('Pluck/{site}/{author}_{id}_{index}', info), 'Pluck/x/abc_42_2.jpg');
  assert.equal(U.buildFilename('{date}-{id}', info), '2026-01-05-42.jpg');
  assert.equal(U.buildFilename('', { ...info, total: 1 }), 'Pluck/x/abc_42_1.jpg');
  assert.equal(U.buildFilename('../../{id}', info), '42.jpg', 'no parent-folder escape');
  assert.equal(U.buildFilename('{caption}', { ...info, caption: 'Hi: "there" <you>' }), 'Hi there you.jpg');
});

test('pickLargest prefers area, then bitrate', () => {
  const best = U.pickLargest([
    { url: 'a', width: 640, height: 640 },
    { url: 'b', width: 1080, height: 1080, bitrate: 1 },
    { url: 'c', width: 1080, height: 1080, bitrate: 5000000 },
  ]);
  assert.equal(best.url, 'c');
  assert.equal(U.pickLargest([]), null);
});

test('extFromUrl', () => {
  assert.equal(U.extFromUrl('https://pbs.twimg.com/media/X?format=png&name=orig', 'image'), 'png');
  assert.equal(U.extFromUrl('https://v.cdn/clip.MP4?x', 'video'), 'mp4');
  assert.equal(U.extFromUrl('https://v.cdn/a.jpeg', 'image'), 'jpg');
  assert.equal(U.extFromUrl('https://v.cdn/noext', 'video'), 'mp4');
});
