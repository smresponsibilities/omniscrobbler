import { expect, it } from 'vitest';
import { parseHTML } from 'linkedom';
import { detectSelfHostedPlayer } from './selfhosted-media-heuristics';

const url = new URL('https://media.example:8443/web');
const data = { title: 'Episode name', album: 'Show · S2 E3', artist: '' };

it('uses explicit scoped provider and positive video evidence', () => {
  const { document } = parseHTML('<div class="videoOsdBottom"><video></video></div>');
  const scope = { origin: url.origin, platform: 'jellyfin' as const };
  expect(detectSelfHostedPlayer(document, url, scope, data)).toMatchObject({
    kind: 'show',
    season: 2,
    episode: 3,
  });
  expect(
    detectSelfHostedPlayer(document, url, { ...scope, origin: 'https://media.example' }, data),
  ).toBeNull();
  expect(detectSelfHostedPlayer(document, url, { ...scope, platform: 'plex' }, data)).toBeNull();
});
it('never assumes audio from absent video; needs a specific UI surface and an audio element', () => {
  const scope = { origin: url.origin, platform: 'audiobookshelf' as const };
  const { document } = parseHTML('<div id="audiobookshelf-player"></div>');
  expect(detectSelfHostedPlayer(document, url, scope, data)).toBeNull();
  document.querySelector('div')?.append(document.createElement('audio'));
  expect(detectSelfHostedPlayer(document, url, scope, data)).toMatchObject({
    kind: 'audio',
    title: 'Episode name',
  });
  document.querySelector('div')?.append(document.createElement('video'));
  expect(detectSelfHostedPlayer(document, url, scope, data)).toBeNull();
});
