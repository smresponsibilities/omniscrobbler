/** Transport foundation only. Callers must keep a durable one-attempt receipt before sending. */
export interface ScopedListenBrainzEndpoint {
  readonly apiRoot: string;
  readonly origin: string;
  readonly permission: string;
}

export function customListenBrainzEndpoint(
  raw: string,
  preset: 'koito' | 'custom',
): ScopedListenBrainzEndpoint {
  const safe = raw.trim();
  if (
    safe.length > 512 ||
    !/^(https:\/\/[a-z\d.-]+|http:\/\/127\.0\.0\.1)(?::[0-9]{1,5})?(?:\/[a-z\d._~/-]*)?$/i.test(
      safe,
    )
  )
    throw new Error('Use a clean HTTPS server URL, or exact HTTP 127.0.0.1.');
  if (safe.split('/').some((part) => part === '.' || part === '..'))
    throw new Error('Path traversal is not an API root.');
  const url = new URL(safe);
  if (url.hostname.replace(/\.$/, '') === 'api.listenbrainz.org')
    throw new Error('Use the built-in ListenBrainz destination for the official service.');
  let path = url.pathname.replace(/\/+$/, '');
  if (path.includes('//')) throw new Error('Use a normalized API path.');
  if (preset === 'koito') {
    if (!/\/apis\/listenbrainz(?:\/1)?$/.test(path)) {
      if (path.includes('/apis/listenbrainz') || /\/1$/.test(path))
        throw new Error('Ambiguous Koito API path.');
      path += '/apis/listenbrainz';
    }
  }
  if (!path.endsWith('/1')) path += '/1';
  return Object.freeze({
    apiRoot: url.origin + path,
    origin: url.origin,
    permission: url.protocol + '//' + url.hostname + '/*',
  });
}

/** Prepare one explicit audio submission; never sends, stores credentials remotely, or retries. */
export function makeApprovedListenRequest(
  endpoint: ScopedListenBrainzEndpoint,
  approvedOrigin: string,
  token: string,
  sample: { kind: string; artist: string; title: string; listenedAtSec: number },
  stillApproved: () => boolean,
): Request {
  const root = new URL(endpoint.apiRoot);
  if (
    root.origin !== approvedOrigin ||
    root.origin !== endpoint.origin ||
    (root.protocol !== 'https:' && (root.protocol !== 'http:' || root.hostname !== '127.0.0.1')) ||
    root.username ||
    root.password ||
    root.search ||
    root.hash ||
    root.hostname.replace(/\.$/, '') === 'api.listenbrainz.org' ||
    !root.pathname.endsWith('/1')
  )
    throw new Error('Destination no longer matches the reviewed server.');
  const { artist, title, listenedAtSec } = sample;
  if (
    sample.kind !== 'audio' ||
    !artist.trim() ||
    !title.trim() ||
    artist.length > 500 ||
    title.length > 500 ||
    !Number.isSafeInteger(listenedAtSec) ||
    listenedAtSec <= 0 ||
    listenedAtSec > Math.floor(Date.now() / 1000)
  )
    throw new Error('Only an observed music listen may be submitted.');
  if (!/^[!-~]{8,256}$/.test(token)) throw new Error('Invalid token.');
  if (!stillApproved()) throw new Error('Review browser and tracker permissions again.');
  return new Request(root.href + '/submit-listens', {
    method: 'POST',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    headers: { Authorization: 'Token ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      listen_type: 'single',
      payload: [
        {
          listened_at: listenedAtSec,
          track_metadata: { artist_name: artist.trim(), track_name: title.trim() },
        },
      ],
    }),
  });
}
