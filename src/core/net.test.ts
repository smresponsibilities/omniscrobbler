import { describe, expect, it, vi } from 'vitest';
import { validateEndpointUrl, fetchWithTimeout, fetchJsonWithTimeout, endpointBase } from './net';

describe('endpoint policy', () => {
  it.each([
    'http://example.com',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/plain,x',
    'chrome-extension://abc/',
    'moz-extension://abc/',
    'https://user:pass@example.com',
    'https://169.254.169.254',
    'http://[::ffff:169.254.169.254]',
    'https://[::ffff:a9fe:a9fe]',
    'http://0.0.0.0',
    'http://[::]',
    'http://[fe80::1]',
    'http://[febf::1]',
  ])('rejects %s even with local opt-in', (url) => {
    expect(() => validateEndpointUrl(url, { allowLocalNetwork: true })).toThrow();
  });

  it.each([
    '127.0.0.1',
    '2130706433',
    '0177.0.0.1',
    '0x7f000001',
    '[::1]',
    '[::ffff:127.0.0.1]',
    '[::ffff:7f00:1]',
    'localhost.',
    'app.localhost',
    '192.168.1.10',
    '10.0.0.1',
    '172.31.0.1',
    '100.64.0.1',
    '[fc00::1]',
    '[fd00::1]',
  ])('requires local opt-in for %s', (host) => {
    expect(() => validateEndpointUrl('https://' + host)).toThrow();
    expect(() => validateEndpointUrl('http://' + host)).toThrow();
    expect(validateEndpointUrl('http://' + host, { allowLocalNetwork: true })).toBeInstanceOf(URL);
  });

  it('accepts public HTTPS and normalizes host casing', () => {
    expect(validateEndpointUrl(' HTTPS://Example.COM/api/ ').href).toBe('https://example.com/api/');
    expect(() => validateEndpointUrl('http://example.com', { allowLocalNetwork: true })).toThrow();
  });

  it('forces redirect rejection and omits ambient credentials', async () => {
    const transport = vi.fn(async () => new Response('{}'));
    await fetchWithTimeout(transport, 'https://example.com', {
      redirect: 'follow',
      credentials: 'include',
    });
    expect(transport).toHaveBeenCalledWith(
      'https://example.com',
      expect.objectContaining({
        redirect: 'error',
        credentials: 'omit',
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it('aborts a stalled request and clears the timer', async () => {
    vi.useFakeTimers();
    try {
      const transport = vi.fn(
        (_url: string | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
              once: true,
            });
          }),
      );
      const request = fetchWithTimeout(transport, 'https://example.com', {}, 50);
      const rejected = expect(request).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(51);
      await rejected;
      expect(transport.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('request and base URL boundaries', () => {
  it('normalizes API paths and rejects query or fragment bases', () => {
    expect(endpointBase('https://example.com/api///')).toBe('https://example.com/api');
    expect(() => endpointBase('https://example.com/api?token=fixture')).toThrow();
    expect(() => endpointBase('https://example.com/api#fragment')).toThrow();
  });

  it('preserves the transport error when the caller cancels before the deadline', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    try {
      const transport = async (_url: string | URL, init?: RequestInit) =>
        ({
          ok: true,
          json: () =>
            new Promise((_resolve, reject) => {
              init?.signal?.addEventListener(
                'abort',
                () => reject(new TypeError('Caller cancelled')),
                { once: true },
              );
            }),
        }) as Response;
      const request = fetchJsonWithTimeout(
        transport,
        'https://example.com',
        { signal: controller.signal },
        50,
      );
      const rejected = expect(request).rejects.toThrow('Caller cancelled');
      await vi.advanceTimersByTimeAsync(10);
      controller.abort();
      await rejected;
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the deadline active while consuming a JSON response body', async () => {
    vi.useFakeTimers();
    try {
      const transport = vi.fn(
        async (_url: string | URL, init?: RequestInit) =>
          ({
            ok: true,
            json: () =>
              new Promise((_resolve, reject) => {
                init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
                  once: true,
                });
              }),
          }) as Response,
      );
      const request = fetchJsonWithTimeout(transport, 'https://example.com', {}, 50);
      const rejected = expect(request).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(51);
      await rejected;
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
