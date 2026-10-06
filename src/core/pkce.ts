/**
 * PKCE helpers, RFC 7636. Every backend that uses an authorization code flow needs the same
 * three things, and having one copy of each is what stops them drifting: the two copies this
 * replaced had already diverged, and the Simkl one was wrong in a way no test could see, because
 * both sides of its exchange came from the same broken encoder.
 *
 * `btoa`, `crypto.getRandomValues`, `crypto.subtle` and `crypto.randomUUID` all exist in an MV3
 * service worker, which is the only context these run in.
 */

/**
 * base64url without padding: the standard alphabet with `+` and `/` swapped for `-` and `_`, and
 * the trailing `=` removed. RFC 7636 asks for exactly this for both the verifier and the S256
 * challenge, and `btoa` is the platform's own base64 encoder.
 */
export function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/**
 * A fresh code verifier: 32 random bytes, which encodes to 43 characters, the shortest length
 * RFC 7636 allows (43 to 128).
 */
export function generateCodeVerifier(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return base64url(bytes);
}

/** The `S256` code challenge: base64url of the SHA-256 digest of the verifier. */
export async function codeChallengeS256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

/**
 * A fresh opaque `state`, echoed back by the authorization server and compared before the code
 * is exchanged. It is what stops a login CSRF, so it must be unpredictable.
 */
export function randomState(): string {
  return crypto.randomUUID();
}
