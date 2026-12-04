'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const U = require('../../src/shared/util.js');
const meta = require('../../src/shared/parsers/meta.js');
const X = require('../../src/shared/parsers/x.js');
const LI = require('../../src/shared/parsers/linkedin.js');

const fixture = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', name), 'utf8'));

test('instagram feed: real video post picks the largest rendition', () => {
  const posts = meta.extractPosts(fixture('ig-feed-timeline.json'), 'instagram', 'page');
  const video = posts.find((p) => p.id === 'DggvQ3uiGjv');
  assert.ok(video, 'video post found');
  assert.equal(video.items.length, 1);
  assert.equal(video.items[0].type, 'video');
  assert.equal(video.items[0].width, 720);
  assert.match(video.items[0].url, /\.mp4/);
  assert.equal(video.author, 'sample_user');
  assert.equal(video.takenAt, 1796354929000);
  assert.ok(video.aliases.includes('4044440332912847087'), 'pk is an alias');
  assert.ok(video.items[0].thumb.includes('904557366'), 'video keeps its cover as thumb');
});

test('instagram carousel: one post, children in order, best video per child', () => {
  const posts = meta.extractPosts(fixture('ig-feed-timeline.json'), 'instagram', 'page');
  const car = posts.filter((p) => p.id === 'DgCarousel1');
  assert.equal(car.length, 1, 'children are not reported as separate posts');
  assert.deepEqual(
    car[0].items.map((i) => i.type),
    ['image', 'video']
  );
  assert.equal(car[0].items[0].width, 1080);
  assert.match(car[0].items[1].url, /CCC_high\.mp4$/);
  assert.equal(car[0].caption, '');
});

test('instagram stories: posts keyed by code with pk alias, and reels grouped', () => {
  const json = fixture('ig-reels-media.json');
  const posts = meta.extractPosts(json, 'instagram', 'page');
  assert.equal(posts.length, 3);
  const story = posts.find((p) => p.aliases.includes('4044111265430479299'));
  assert.equal(story.id, 'DgfkQ8bITwD');
  assert.equal(story.items[0].type, 'video');
  // A highlight item without "code" falls back to its numeric pk.
  assert.ok(posts.find((p) => p.id === '3000000000000000001'));

  const reels = meta.extractReels(json);
  assert.deepEqual(
    reels.map((r) => [r.id, r.kind, r.user, r.postIds.length]),
    [
      ['1547627005', 'story', 'story_user', 2],
      ['highlight:17890000000000001', 'highlight', 'story_user', 1],
    ]
  );
  assert.equal(reels[1].title, 'Travel');
});

test('instagram embed page (signed-out fallback) is decoded', () => {
  const ctx = {
    context: { type: 'GraphVideo', shortcode: 'DfAWxdIFmVB' },
    gql_data: {
      shortcode_media: {
        __typename: 'GraphVideo',
        id: '1',
        shortcode: 'DfAWxdIFmVB',
        is_video: true,
        display_url: 'https://instagram.fna.fbcdn.net/v/cover_n.jpg',
        video_url: 'https://instagram.fna.fbcdn.net/o1/v/clip.mp4?x=1',
        dimensions: { width: 1080, height: 1920 },
        owner: { username: 'natgeo' },
      },
    },
  };
  const html = `<script>window.x = {"contextJSON":${JSON.stringify(JSON.stringify(ctx))}};</script>`;
  const [post] = meta.parseEmbedHtml(html);
  assert.equal(post.id, 'DfAWxdIFmVB');
  assert.equal(post.author, 'natgeo');
  assert.equal(post.items[0].type, 'video');
  assert.equal(post.items[0].height, 1920);
  assert.deepEqual(meta.parseEmbedHtml('<html>no data</html>'), []);
});

test('threads post nested in a thread item, with a quoted post', () => {
  const json = {
    data: {
      thread_items: [
        {
          post: {
            pk: '1',
            code: 'ThreadA',
            user: { username: 'poster' },
            image_versions2: { candidates: [{ url: 'https://scontent.cdninstagram.com/a_n.jpg', width: 1440, height: 1800 }] },
            text_post_app_info: {
              share_info: {
                quoted_post: {
                  pk: '2',
                  code: 'ThreadB',
                  user: { username: 'quoted' },
                  video_versions: [{ url: 'https://scontent.cdninstagram.com/b.mp4', width: 720, height: 1280 }],
                  image_versions2: { candidates: [{ url: 'https://scontent.cdninstagram.com/b_n.jpg', width: 720, height: 1280 }] },
                },
              },
            },
          },
        },
      ],
    },
  };
  const posts = meta.extractPosts(json, 'threads', 'page');
  assert.deepEqual(posts.map((p) => p.id).sort(), ['ThreadA', 'ThreadB']);
  assert.equal(posts.find((p) => p.id === 'ThreadB').items[0].type, 'video');
});

test('x graphql: photos at original size, best mp4 variant, visibility wrapper, reply flag', () => {
  const posts = X.extractPosts(fixture('x-tweet-detail.json'), 'page');
  const photo = posts.find((p) => p.id === '1866203389234266379' && !p.repostedBy);
  assert.equal(photo.author, 'space_photos');
  assert.deepEqual(
    photo.items.map((i) => i.url),
    ['https://pbs.twimg.com/media/GeAbCdEfGh1?format=jpg&name=orig', 'https://pbs.twimg.com/media/GeAbCdEfGh2?format=png&name=orig']
  );
  assert.equal(photo.items[1].ext, 'png');

  const video = posts.find((p) => p.id === '1866000000000000002');
  assert.equal(video.author, 'video_maker');
  assert.equal(video.reply, true);
  assert.equal(video.items[0].url, 'https://video.twimg.com/amplify_video/1866000000000000002/vid/avc1/1920x1080/high.mp4');
  // The <video> poster on the page matches the item's thumb key.
  assert.equal(U.assetKey('https://pbs.twimg.com/amplify_video_thumb/1866000000000000002/img/ThUmB123?format=jpg&name=small'), video.items[0].key);
});

test('x repost: media belongs to the original tweet, reposter is remembered', () => {
  const posts = X.extractPosts(fixture('x-tweet-detail.json'), 'page');
  const rp = posts.find((p) => p.repostedBy === 'reposter');
  assert.ok(rp, 'repost recorded');
  assert.equal(rp.id, '1866203389234266379');
  assert.equal(rp.author, 'space_photos');
});

test('x syndication: GIF as mp4 and the quoted tweet', () => {
  const posts = X.extractPosts(fixture('x-syndication.json'), 'syndication');
  const gif = posts.find((p) => p.id === '1700000000000000009');
  assert.equal(gif.items[0].type, 'video');
  assert.equal(gif.items[0].gif, true);
  assert.equal(gif.author, 'gif_fan');
  assert.ok(posts.find((p) => p.id === '1600000000000000001'));
  assert.match(X.syndicationToken('1866203389234266379'), /^[0-9a-z]+$/);
});

test('linkedin: best progressive mp4, keyed by asset id shared with the poster', () => {
  const [post] = LI.extractPosts(fixture('linkedin-voyager.json'), 'page');
  assert.equal(post.id, 'D5605AQH1a2b3c4d5e');
  assert.match(post.items[0].url, /mp4-720p/);
  assert.equal(post.items[0].thumb, 'https://media.licdn.com/dms/image/v2/D5605AQH1a2b3c4d5e/videocover-high/cover1280.jpg');
  assert.equal(LI.assetIdFromUrl('https://media.licdn.com/dms/image/v2/D5605AQH1a2b3c4d5e/videocover-high/cover.jpg?e=1'), 'D5605AQH1a2b3c4d5e');
  const sources = LI.parseDataSources('[{"src":"https://dms.licdn.com/playlist/vid/v2/X1234567890/mp4-720p-30fp-crf28/a","type":"video/mp4"},{"src":"blob:x"}]');
  assert.equal(sources.length, 1);
  assert.equal(sources[0].height, 720);
});

test('instagram reels grid: video without file address stays a video, with views', () => {
  const posts = meta.extractPosts(fixture('ig-reels-grid.json'), 'instagram', 'page');
  const top = posts.find((p) => p.id === 'ReelTop0002');
  assert.equal(top.items[0].type, 'video');
  assert.equal(top.items[0].pending, true, 'address must be fetched later');
  assert.equal(top.views, 5026384);
  assert.equal(top.likes, 311105);
  assert.equal(U.hasPending(top), true);
  assert.equal(U.compactNumber(5026384), '5M');
  assert.equal(U.compactNumber(1534), '1.5K');
});

test('x: the newer payload (text in details, counts, media_entities2, reply_to_results)', () => {
  const x = require('../../src/shared/parsers/x.js');
  const json = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '../fixtures/x-timeline-2026.json'), 'utf8'));
  const meta = x.extractTweetMeta(json);
  assert.deepEqual(meta.map((m) => m.id), ['101', '102', '103', '104']);
  assert.equal(meta[0].author, 'tester');
  assert.equal(meta[1].likes, 9);
  assert.equal(meta[0].takenAt, 1788100664000);
  assert.deepEqual(meta.map((m) => m.reply), [false, false, false, true]);
  const posts = x.extractPosts(json, 'test');
  assert.deepEqual(posts.map((p) => p.id), ['102', '103']);
  assert.match(posts[0].items[0].url, /name=orig/);
  assert.match(posts[1].items[0].url, /hi\.mp4$/);
  assert.equal(posts[0].caption, 'a photo');
});
