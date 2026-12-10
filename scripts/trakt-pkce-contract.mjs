import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

function equal(left, right) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

// CI-only protocol contract; does not initiate authorization or persist credentials.
export function begin(clientId, redirectUri, entropy = randomBytes) {
  const redirect = new URL(redirectUri);
  if (
    redirect.protocol !== 'https:' ||
    redirect.username ||
    redirect.password ||
    redirect.search ||
    redirect.hash ||
    !clientId?.trim()
  )
    throw new Error('Invalid Trakt registration');
  const verifier = entropy(32).toString('base64url');
  const state = entropy(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const url = new URL('https://auth.trakt.tv/oauth/authorize');
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirect.href,
    response_type: 'code',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
  }).toString();
  return { url: url.href, verifier, state, clientId, redirectUri: redirect.href };
}

export async function exchange(session, callback, send = fetch) {
  const target = new URL(callback);
  const code = target.searchParams.get('code');
  const state = target.searchParams.get('state');
  const callbackBase = new URL(target.href);
  callbackBase.search = '';
  if (
    callbackBase.href !== session.redirectUri ||
    target.searchParams.has('error') ||
    target.searchParams.getAll('code').length !== 1 ||
    target.searchParams.getAll('state').length !== 1 ||
    !code ||
    !state ||
    !equal(state, session.state)
  )
    throw new Error('Invalid Trakt authorization callback');
  // Consume the single-use state before any network request.
  const verifier = session.verifier;
  if (!verifier) throw new Error('Trakt authorization already consumed');
  session.verifier = '';
  session.state = '';
  let response;
  try {
    response = await send('https://auth.trakt.tv/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        client_id: session.clientId,
        redirect_uri: session.redirectUri,
        code,
        code_verifier: verifier,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new Error('Trakt token exchange transport failed');
  }
  if (!response.ok) throw new Error('Trakt token exchange rejected: ' + response.status);
  const body = await response.json().catch(() => null);
  if (
    !body ||
    typeof body.access_token !== 'string' ||
    !body.access_token ||
    typeof body.refresh_token !== 'string' ||
    !body.refresh_token ||
    !Number.isFinite(body.expires_in) ||
    body.expires_in <= 0
  )
    throw new Error('Invalid Trakt token response');
  return body;
}
