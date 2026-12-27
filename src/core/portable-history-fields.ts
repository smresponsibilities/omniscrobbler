/** Code-point arithmetic avoids emitting literal noncharacters in browser bundles. */
export function portableText(value: string): string {
  let result = '';
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    const invalid =
      (code >= 55296 && code <= 57343) || (code >= 64976 && code <= 65007) || code % 65536 >= 65534;
    result += invalid ? String.fromCharCode(65533) : character;
  }
  return result;
}

/** Portable occurrence identifiers are keys, not display text; never replace code points in them. */
export function isPortableOccurrenceId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 256 &&
    portableText(value) === value
  );
}

/** Omit userinfo and fragments; retain only unambiguous, reviewed media identity parameters. */
export function portableMediaUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value || value.length > 8192) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    // Preserve only reviewed identity parameters, never arbitrary query strings or userinfo.
    const base = url.origin + url.pathname;
    const videoId = url.searchParams.get('v');
    if (
      ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(
        url.hostname,
      ) &&
      url.pathname === '/watch' &&
      url.searchParams.getAll('v').length === 1 &&
      videoId &&
      /^[A-Za-z0-9_-]{11}$/.test(videoId)
    ) {
      return base + '?v=' + videoId;
    }
    if (
      ['webtoons.com', 'www.webtoons.com', 'm.webtoons.com'].includes(url.hostname) &&
      /\/viewer\/?$/.test(url.pathname)
    ) {
      const title = url.searchParams.getAll('title_no');
      const episode = url.searchParams.getAll('episode_no');
      const valid = (values: string[]) =>
        values.length === 1 && /^\d{1,20}$/.test(values[0]!) && !/^0+$/.test(values[0]!);
      if (valid(title) && valid(episode)) {
        const params = new URLSearchParams({
          title_no: title[0]!.replace(/^0+/, ''),
          episode_no: episode[0]!.replace(/^0+/, ''),
        });
        return base + '?' + params.toString();
      }
    }
    return base;
  } catch {
    return undefined;
  }
}
