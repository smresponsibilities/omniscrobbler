// CS-062: one PKCE implementation for every backend. MAL and Simkl each carried their own copy,
// and the copies had already drifted apart: Simkl's emitted one 6-bit character per input byte,
// which is not base64, so its S256 challenge could never be recomputed from the verifier. The
// RFC 7636 vector below is the check that a third drift cannot pass unnoticed.

import { describe, expect, it } from 'vitest';
import { base64url, codeChallengeS256, generateCodeVerifier, randomState } from './pkce';

/** Bytes of the ASCII text, which is what the PKCE inputs are. */
function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

describe('base64url', () => {
  it('encodes without padding', () => {
    expect(base64url(utf8('foo'))).toBe('Zm9v');
    expect(base64url(utf8('fo'))).toBe('Zm8'); // 'Zm8=' in standard base64
    expect(base64url(utf8('f'))).toBe('Zg'); // 'Zg==' in standard base64
  });

  it('uses the URL-safe alphabet instead of + and /', () => {
    // 0xff 0xff is '+/8=' in standard base64, so both substitutions are exercised.
    expect(base64url(new Uint8Array([255, 255]))).toBe('__8');
  });

  it('handles empty input and a full 32-byte hash', () => {
    expect(base64url(new Uint8Array([]))).toBe('');
    expect(base64url(new Uint8Array(32))).toBe('A'.repeat(43));
  });
});

describe('generateCodeVerifier', () => {
  it('is 43 characters of the alphabet PKCE allows', () => {
    expect(generateCodeVerifier()).toMatch(/^[A-Za-z0-9\-_]{43}$/);
  });

  it('never repeats itself', () => {
    const verifiers = Array.from({ length: 50 }, generateCodeVerifier);
    expect(new Set(verifiers).size).toBe(50);
  });
});

describe('codeChallengeS256', () => {
  it('reproduces the RFC 7636 appendix B vector', async () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';

    await expect(codeChallengeS256(verifier)).resolves.toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });

  it('is not the verifier itself, unlike the plain method MAL is limited to', async () => {
    const verifier = generateCodeVerifier();
    await expect(codeChallengeS256(verifier)).resolves.not.toBe(verifier);
  });

  it('always produces the same challenge for the same verifier', async () => {
    const verifier = generateCodeVerifier();
    const [first, second] = await Promise.all([
      codeChallengeS256(verifier),
      codeChallengeS256(verifier),
    ]);
    expect(first).toBe(second);
  });
});

describe('randomState', () => {
  it('returns a distinct non-empty value per call', () => {
    const states = Array.from({ length: 20 }, randomState);
    expect(new Set(states).size).toBe(20);
    for (const state of states) expect(state.length).toBeGreaterThan(0);
  });
});
