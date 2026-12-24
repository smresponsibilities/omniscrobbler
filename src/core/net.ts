export interface EndpointOptions {
  allowLocalNetwork?: boolean;
}

type AddressClass = 'public' | 'local' | 'blocked';

function ipv4Class(a: number, b: number): AddressClass {
  if (a === 0 || (a === 169 && b === 254) || a >= 224) return 'blocked';
  if (
    a === 127 ||
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  )
    return 'local';
  return 'public';
}

function classify(hostname: string): AddressClass {
  const host = hostname
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return 'local';
  // URL canonicalizes decimal/octal/hex IPv4 forms to dotted quads.
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const [a = 0, b = 0] = host.split('.').map(Number);
    return ipv4Class(a, b);
  }
  if (!host.includes(':')) return 'public';
  // URL canonicalizes mapped IPv4 to two hexadecimal words.
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  if (mapped) {
    const word = Number.parseInt(mapped[1]!, 16);
    return ipv4Class(word >>> 8, word & 255);
  }
  if (host === '::1') return 'local';
  const first = Number.parseInt(host.split(':')[0] || '0', 16);
  if ((first & 0xfe00) === 0xfc00) return 'local';
  // Reject unspecified, obsolete IPv4-compatible, link-local, multicast and
  // non-global IPv6 ranges. Only global unicast and explicitly local ULA are supported.
  if ((first & 0xe000) !== 0x2000) return 'blocked';
  return 'public';
}

/**
 * A literal-address and scheme policy, not a DNS/SSRF sandbox. Browser extensions
 * have no preflight DNS resolution API. DNS rebinding and private addresses behind
 * hostnames remain outside this check; HTTPS, no redirects and scoped host access
 * are complementary controls. Never grant host permissions from this helper.
 */
export function validateEndpointUrl(raw: string, options: EndpointOptions = {}): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error('Invalid endpoint URL.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Endpoint must use HTTP or HTTPS.');
  }
  if (url.username || url.password)
    throw new Error('Credentials in endpoint URLs are not allowed.');
  if (url.hash) throw new Error('Endpoint fragments are not allowed.');
  const address = classify(url.hostname);
  if (address === 'blocked') throw new Error('Endpoint address is blocked.');
  if (address === 'local' && options.allowLocalNetwork !== true) {
    throw new Error('Local endpoint requires explicit local-network opt-in.');
  }
  if (url.protocol === 'http:' && address !== 'local') {
    throw new Error('Public endpoints must use HTTPS.');
  }
  return url;
}

/** Base URLs are joined with fixed API paths, never with a query or fragment. */
export function endpointBase(raw: string, options: EndpointOptions = {}): string {
  const url = validateEndpointUrl(raw, options);
  if (url.search) throw new Error('API base URLs cannot contain a query.');
  return url.href.replace(/\/+$/, '');
}

type Transport = (url: string | URL, init?: RequestInit) => Promise<Response>;

/** Bound the wait for response headers. Use fetchAndConsumeWithTimeout for a body deadline. */
export async function fetchWithTimeout(
  transport: Transport,
  url: string | URL,
  init: RequestInit = {},
  timeoutMs = 15_000,
): Promise<Response> {
  return fetchAndConsumeWithTimeout(transport, url, init, timeoutMs, async (response) => response);
}

/** The same deadline also covers JSON body consumption, not only response headers. */
export async function fetchJsonWithTimeout(
  transport: Transport,
  url: string | URL,
  init: RequestInit = {},
  timeoutMs = 15_000,
  errorBodyStatuses: readonly number[] = [],
): Promise<{ response: Response; body: unknown }> {
  return fetchAndConsumeWithTimeout(transport, url, init, timeoutMs, async (response) => ({
    response,
    body: response.ok
      ? await response.json()
      : errorBodyStatuses.includes(response.status)
        ? await response.json().catch(() => undefined)
        : undefined,
  }));
}

/** Keep the deadline active until the caller has consumed the response body. */
export async function fetchAndConsumeWithTimeout<T>(
  transport: Transport,
  url: string | URL,
  init: RequestInit,
  timeoutMs: number,
  consume: (response: Response) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new DOMException('Endpoint request timed out.', 'AbortError')),
    timeoutMs,
  );
  const signal = init.signal
    ? AbortSignal.any([init.signal, controller.signal])
    : controller.signal;
  try {
    return await consume(
      await transport(url, { ...init, redirect: 'error', credentials: 'omit', signal }),
    );
  } catch (error) {
    // Browser body readers may report a generic TypeError instead of the abort cause.
    // Only replace it if this deadline, not a caller signal, cancelled the request.
    if (controller.signal.aborted && signal.reason === controller.signal.reason)
      throw controller.signal.reason;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
