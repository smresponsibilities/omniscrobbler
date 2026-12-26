// Independent, maintained public players. No provider or account routes.
const root = '/learning-area/javascript/apis/video-audio/finished/';
const mozillaHost = 'mdn.github.io';
const mozillaOrigin = 'https://' + mozillaHost;
const mozillaMedia = ['video/sintel-short.mp4', 'video/sintel-short.webm'].map(
  (asset) => root + asset,
);
const mozillaAssets = new Set([
  root,
  root + 'custom-player.js',
  root + 'style.css',
  ...['eot', 'woff', 'ttf'].map(
    (extension) => root + 'fonts/heydings_controls-webfont.' + extension,
  ),
  ...mozillaMedia,
]);

const publicDemos = {
  w3c: {
    source: 'https://www.w3.org/2010/05/video/mediaevents.html',
    hosts: ['www.w3.org', 'media.w3.org'],
    title: 'HTML5 Video',
    playButton: 'play()',
    scope: 'public-w3c-unmodified-demo',
    minimumDurationSeconds: 30,
  },
  mozilla: {
    // Published example linked from MDN's Video and audio APIs guide.
    source: mozillaOrigin + root,
    hosts: [mozillaHost],
    title: 'Video player example',
    playButton: 'play pause toggle',
    scope: 'public-mdn-unmodified-demo',
    minimumDurationSeconds: 60,
  },
};

function allowPublicRequest(demo, request) {
  const url = new URL(request.url());
  if (!['GET', 'HEAD'].includes(request.method()) || url.protocol !== 'https:') return false;
  if (demo === publicDemos.w3c)
    return (
      demo.hosts.includes(url.hostname) && /^\/2010\/05\/(?:video|sintel)\//.test(url.pathname)
    );
  if (demo !== publicDemos.mozilla) return false;
  return (
    url.origin === mozillaOrigin &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash &&
    mozillaAssets.has(url.pathname) &&
    (!request.isNavigationRequest?.() || url.pathname === root)
  );
}

function verifyMozillaPlayback(media) {
  return (
    media &&
    mozillaMedia.some((asset) => media.url === mozillaOrigin + asset) &&
    Number.isFinite(media.durationSeconds) &&
    media.durationSeconds >= publicDemos.mozilla.minimumDurationSeconds &&
    Number.isFinite(media.advancedSeconds) &&
    media.advancedSeconds >= 11 &&
    media.advancedSeconds < media.durationSeconds
  );
}

function classifyMozillaMediaTimeout(observed) {
  return observed?.time === 0 && observed.played === false ? 'media-did-not-advance' : null;
}

module.exports = {
  publicDemos,
  allowPublicRequest,
  verifyMozillaPlayback,
  classifyMozillaMediaTimeout,
};
