/** Normalize explicit site intent, never blanket host permissions. */
export function permissionPattern(pattern: string): string {
  const match = /^(\*|https?):\/\/([^/\s]+)(\/.*)?$/i.exec(pattern.trim());
  if (!match) return '';
  const scheme = match[1]!.toLowerCase();
  const raw = match[2]!.toLowerCase();
  const wildcard = raw.startsWith('*.');
  const hostPort = wildcard ? raw.slice(2) : raw;
  if (!/^(?:[a-z0-9.-]+|\[[0-9a-f:]+\])(?::\d+)?$/i.test(hostPort)) return '';
  try {
    const url = new URL('http://' + hostPort);
    const host = url.hostname.replace(/\.$/, '');
    if (!host || host.includes('..') || (wildcard && (!host.includes('.') || /^\d|^\[/.test(host))))
      return '';
    if (wildcard && /^[a-z]{2,3}\.[a-z]{2}$/.test(host)) return '';
    return scheme + '://' + (wildcard ? '*.' : '') + host + '/*';
  } catch {
    return '';
  }
}

export function originPattern(href: string): string {
  const url = new URL(href);
  if (url.username || url.password) throw new Error('Credential-bearing tracking URL');
  const pattern = permissionPattern(url.protocol + '//' + url.host + '/*');
  if (!pattern) throw new Error('Not a trackable HTTP(S) origin');
  return pattern;
}

export function normalizeCustomSitePattern(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return (
    permissionPattern(/^(?:\*|https?):\/\//i.test(trimmed) ? trimmed : '*://' + trimmed) || null
  );
}

/** Match parsed host and scheme, never a string prefix. Permission patterns ignore ports. */
export function matchesSite(pattern: string, href: string): boolean {
  const match = /^(\*|https?):\/\/((?:\*\.)?[^/]+)\/\*$/.exec(pattern);
  if (!match) return false;
  try {
    const url = new URL(href);
    if (url.username || url.password) return false;
    const scheme = url.protocol.slice(0, -1);
    if (scheme !== 'http' && scheme !== 'https') return false;
    if (match[1] !== '*' && match[1] !== scheme) return false;
    const host = match[2]!;
    return host.startsWith('*.')
      ? url.hostname === host.slice(2) || url.hostname.endsWith('.' + host.slice(2))
      : url.hostname === host;
  } catch {
    return false;
  }
}

/** Match a connector path against a parsed HTTP(S) authority, never URL credentials. */
export function matchConnectorPattern(pattern: string, href: string): boolean {
  if (typeof pattern !== 'string' || pattern.length > 4096) return false;
  const parsed = /^(\*|https?):\/\/([^/]+)\/(.*)$/.exec(pattern);
  if (!parsed) return false;
  const [, scheme = '', host = '', path = ''] = parsed;
  const origin = permissionPattern(scheme + '://' + host + '/*');
  if (!origin || !matchesSite(origin, href)) return false;
  try {
    const url = new URL(href);
    const explicitPort = /:(\d+)$/.exec(host)?.[1];
    if (explicitPort && (url.port || (url.protocol === 'https:' ? '443' : '80')) !== explicitPort)
      return false;
    // Match literal segments in order instead of compiling untrusted wildcard regexes.
    const target = url.pathname + url.search + url.hash;
    const glob = '/' + path;
    if (!glob.includes('*')) return target === glob;
    const segments = glob.split(/\*+/);
    const first = segments.shift() ?? '';
    const last = segments.pop() ?? '';
    if (
      !target.startsWith(first) ||
      !target.endsWith(last) ||
      first.length + last.length > target.length
    )
      return false;
    let offset = first.length;
    const limit = target.length - last.length;
    for (const segment of segments) {
      const next = target.indexOf(segment, offset);
      if (next < 0 || next + segment.length > limit) return false;
      offset = next + segment.length;
    }
    return true;
  } catch {
    return false;
  }
}
