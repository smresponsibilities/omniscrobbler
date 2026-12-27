import type { ScrobbleEvent } from '../types';

/** Reopening is user initiated. Only known timestamp support changes the source URL. */
export function resumeSource(event: ScrobbleEvent): string | undefined {
  try {
    const url = new URL(event.state.url);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      return undefined;
    const position = event.state.position;
    if (
      event.startedOnly &&
      event.state.connectorId === 'youtube' &&
      ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname) &&
      url.pathname === '/watch' &&
      url.searchParams.get('v') &&
      typeof position === 'number' &&
      Number.isFinite(position) &&
      position > 0
    ) {
      url.searchParams.set('t', String(Math.floor(position)));
    }
    if (
      event.startedOnly &&
      !event.state.live &&
      typeof position === 'number' &&
      Number.isFinite(position) &&
      position > 0 &&
      url.protocol === 'https:'
    ) {
      const seconds = Math.floor(position);
      const time =
        Math.floor(seconds / 3600) +
        'h' +
        Math.floor((seconds % 3600) / 60) +
        'm' +
        (seconds % 60) +
        's';
      if (
        (['vimeo.com', 'www.vimeo.com'].includes(url.hostname) &&
          /^\/\d+\/?$/.test(url.pathname)) ||
        (url.hostname === 'player.vimeo.com' && /^\/video\/\d+\/?$/.test(url.pathname))
      ) {
        // Keep unlisted/private query parameters and unrelated fragment parameters.
        const fragment = new URLSearchParams(url.hash.slice(1));
        fragment.set('t', time);
        url.hash = fragment.toString();
      } else if (
        ['twitch.tv', 'www.twitch.tv', 'm.twitch.tv'].includes(url.hostname) &&
        /^\/videos\/\d+\/?$/.test(url.pathname)
      ) {
        url.searchParams.set('t', time);
      }
    }
    return url.href;
  } catch {
    return undefined;
  }
}
