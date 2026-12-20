'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Content scripts attach themselves to globalThis.Pluck; load them in order.
require('../../src/shared/util.js');
const meta = require('../../src/shared/parsers/meta.js');
const X = require('../../src/shared/parsers/x.js');
for (const f of ['content/store.js', 'content/bulk/automation.js', 'content/bulk/collect.js', 'content/bulk/delete.js']) {
  require(path.join('../../src', f));
}
const { store, bulk } = globalThis.Pluck;
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', name), 'utf8'));

// Seed the store the way the content script does.
for (const p of meta.extractPosts(fixture('ig-reels-media.json'), 'instagram', 'page')) store.add(p);
for (const r of meta.extractReels(fixture('ig-reels-media.json'))) store.addReel('instagram', r);
for (const p of meta.extractPosts(fixture('ig-feed-timeline.json'), 'instagram', 'page')) store.add(p);
for (const p of X.extractPosts(fixture('x-tweet-detail.json'), 'page')) store.add(p);

test('detect: profile, stories, highlights and reserved paths', () => {
  const d = bulk.collect.detect;
  assert.equal(d('instagram', '/natgeo/').kind, 'profile');
  assert.equal(d('instagram', '/natgeo/reels/').tab, 'reels');
  assert.equal(d('instagram', '/explore/').kind, 'none');
  assert.equal(d('instagram', '/p/ABCDE/').kind, 'none');
  assert.deepEqual(d('instagram', '/stories/story_user/4044111265430479299/').user, 'story_user');
  assert.equal(d('instagram', '/stories/highlights/17890000000000001/').id, 'highlight:17890000000000001');
  assert.equal(d('x', '/space_photos/with_replies').tab, 'with_replies');
  assert.equal(d('x', '/home').kind, 'none');
  assert.equal(d('x', '/i/bookmarks').kind, 'none');
  assert.equal(d('threads', '/@zuck/media').tab, 'media');
});

test('matching + select: profile owner only, reposts optional, type and reply filters', () => {
  const t = bulk.collect.detect('x', '/space_photos');
  const own = bulk.collect.select(bulk.collect.matching(t, {}), {});
  assert.equal(own.length, 1);
  assert.equal(own[0].indices.length, 2);

  const rp = bulk.collect.detect('x', '/reposter');
  assert.equal(bulk.collect.matching(rp, { reposts: false }).length, 0);
  assert.equal(bulk.collect.matching(rp, { reposts: true }).length, 1, 'reposted media counts when asked');

  const vm = bulk.collect.detect('x', '/video_maker');
  assert.equal(bulk.collect.select(bulk.collect.matching(vm, {}), { noReplies: true }).length, 0);
  assert.equal(bulk.collect.select(bulk.collect.matching(vm, {}), { videos: false }).length, 0);
});

test('matching: all stories of a user; one highlight or every loaded highlight', () => {
  const st = bulk.collect.detect('instagram', '/stories/story_user/1/');
  const s = bulk.collect.select(bulk.collect.matching(st, {}), {});
  assert.equal(s.length, 2);
  const hl = bulk.collect.detect('instagram', '/stories/highlights/17890000000000001/');
  assert.equal(bulk.collect.matching(hl, {}).length, 1);
  assert.equal(bulk.collect.matching(hl, { allHighlights: true }).length, 1);
});

test('select: dates (unknown dates excluded when a range is set) and limit', () => {
  const st = bulk.collect.detect('instagram', '/stories/story_user/1/');
  const posts = bulk.collect.matching(st, {});
  assert.equal(bulk.collect.select(posts, { from: '2026-12-03' }).length, 2);
  assert.equal(bulk.collect.select(posts, { to: '2020-01-01' }).length, 0);
  assert.equal(bulk.collect.select(posts, { limit: 1 }).length, 1);
});

test('store: lookup by asset file name returns the exact carousel item', () => {
  const hit = store.findByUrl('https://scontent.cdninstagram.com/v/t51.2885-15/111_aaa_n.jpg?a=other-size');
  assert.equal(hit.post.id, 'DgCarousel1');
  assert.equal(hit.index, 0);
  assert.equal(store.get('instagram', '4044111265430479299').id, 'DgfkQ8bITwD', 'story pk alias');
});

test('delete safety helpers', () => {
  const R = bulk.remove;
  const keep = R.parseKeepList('https://x.com/me/status/1866203389234266379\nhttps://www.instagram.com/p/DggvQ3uiGjv/\n123');
  assert.ok(keep.has('1866203389234266379'));
  assert.ok(keep.has('DggvQ3uiGjv'));
  assert.ok(!keep.has('123'), 'short numbers are not ids');
  const post = { takenAt: Date.parse('2024-05-01') };
  assert.equal(R.inDateRange(post, {}), true);
  assert.equal(R.inDateRange(post, { before: '2025-01-01' }), true);
  assert.equal(R.inDateRange(post, { before: '2024-01-01' }), false);
  assert.equal(R.inDateRange(post, { after: '2024-06-01' }), false);
  assert.equal(R.inDateRange({}, { before: '2025-01-01' }), false, 'unknown date never deleted under a date filter');
  assert.equal(R.requiredPage('x', 'posts', 'me').path, '/me/with_replies');
  assert.equal(R.requiredPage('x', 'likes', 'me').path, '/i/history/likes');
  assert.equal(R.requiredPage('instagram', 'posts', 'me').path, '/me/');
  assert.ok(R.SPEEDS.instagram.safe.gap[0] >= 2000, 'Careful Instagram pace keeps a real gap');
  assert.ok(R.SPEEDS.instagram.normal.gap[0] >= 1000, 'even Fast Instagram pace is never instant');
});


test('rank the whole selection before taking the limit, including late arrivals and ties', () => {
  const posts = Array.from({ length: 350 }, (_, id) => ({
    id, views: id < 348 ? null : '2500', items: [{ type: 'video' }],
  }));
  const top = bulk.collect.select(posts, { sort: 'most-viewed', limit: 2 });
  assert.deepEqual(top.map(x => x.post.id), [348, 349]);
  assert.equal(posts[0].id, 0);
});

test('file count uses only matching items and preserves the original carousel indices', () => {
  const posts = [
    { id: 'a', items: ['video', 'image', 'image', 'image'].map(type => ({ type })) },
    { id: 'b', items: ['image', 'video', 'video'].map(type => ({ type })) },
  ];
  const [first] = bulk.collect.select(posts, { photos: false, sort: 'most-files', limit: 1 });
  assert.equal(first.post.id, 'b');
  assert.deepEqual(first.indices, [1, 2]);
});

test('date filters include both edges of a local calendar day and exclude unknown dates', () => {
  const posts = [null, new Date(2026, 2, 8).getTime(), new Date(2026, 2, 8, 23, 59, 59, 999).getTime(),
    new Date(2026, 2, 9).getTime()].map((takenAt, id) => ({ takenAt, id, items: [{ type: 'image' }] }));
  const day = bulk.collect.select(posts, { sort: 'oldest', from: '2026-03-08', to: '2026-03-08' });
  assert.deepEqual(day.map(x => x.post.id), [1, 2]);
});

test('fewest comments ranks zero before positive values and unavailable counters last', () => {
  const posts = ['hidden', '10', '', 0, null, 3].map((comments, id) => ({ id, comments, items: [{ type: 'image' }] }));
  const sorted = bulk.collect.select(posts, { sort: 'least-commented' });
  assert.deepEqual(sorted.map(x => x.post.id), [3, 5, 1, 0, 2, 4]);
});
