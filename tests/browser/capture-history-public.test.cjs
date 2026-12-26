const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  publicDemos,
  allowPublicRequest,
  classifyMozillaMediaTimeout,
} = require('./capture-history-public.cjs');

const mdnPage = 'https://mdn.github.io/learning-area/javascript/apis/video-audio/finished/';
const allowed = (demo, url, method = 'GET') =>
  allowPublicRequest(demo, { url: () => url, method: () => method });

test('Mozilla only reads the exact first-party page and reviewed player assets', () => {
  assert.equal(publicDemos.mozilla.source, mdnPage);
  assert.equal(publicDemos.mozilla.minimumDurationSeconds, 60);
  for (const suffix of [
    '',
    'style.css',
    'custom-player.js',
    'fonts/heydings_controls-webfont.woff',
    'video/sintel-short.mp4',
    'video/sintel-short.webm',
  ]) {
    assert.equal(allowed(publicDemos.mozilla, mdnPage + suffix), true, suffix);
  }
  assert.equal(allowed(publicDemos.mozilla, mdnPage, 'HEAD'), true);
  for (const url of [
    mdnPage + '?anything=1',
    mdnPage + 'unreviewed.js',
    mdnPage + '../',
    mdnPage.replace('https:', 'http:'),
    mdnPage.replace('mdn.github.io', 'mdn.github.io:444'),
    mdnPage.replace('mdn.github.io', 'external.example'),
    'https://studio.blender.org/films/sintel/',
    'https://www.w3.org/2010/05/video/mediaevents.html',
  ])
    assert.equal(allowed(publicDemos.mozilla, url), false, url);
  assert.equal(allowed(publicDemos.mozilla, mdnPage, 'POST'), false);
  const navigate = (url) =>
    allowPublicRequest(publicDemos.mozilla, {
      url: () => url,
      method: () => 'GET',
      isNavigationRequest: () => true,
    });
  assert.equal(navigate(mdnPage), true);
  assert.equal(navigate(mdnPage + 'video/sintel-short.mp4'), false);
});

test('W3C keeps its original route policy and short-duration setting', () => {
  assert.equal(publicDemos.w3c.minimumDurationSeconds, 30);
  assert.equal(allowed(publicDemos.w3c, 'https://www.w3.org/2010/05/video/mediaevents.html'), true);
  assert.equal(allowed(publicDemos.w3c, 'https://media.w3.org/2010/05/sintel/trailer.mp4'), true);
  assert.equal(allowed(publicDemos.w3c, mdnPage), false);
});

test('any observed Mozilla playback precludes classifying a later timeout as unavailable', () => {
  assert.equal(classifyMozillaMediaTimeout({ time: 0, played: false }), 'media-did-not-advance');
  assert.equal(classifyMozillaMediaTimeout({ time: 2, played: true }), null);
  assert.equal(classifyMozillaMediaTimeout({ time: 0, played: true }), null);
  assert.equal(classifyMozillaMediaTimeout(null), null);
});
