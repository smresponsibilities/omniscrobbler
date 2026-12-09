export const LEARNING_KEY = 'learning:v1';

export function youtubeId(raw: string, kind: 'video' | 'playlist'): string | undefined {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return undefined;
    const hosts = ['youtube.com', 'www.youtube.com', 'm.youtube.com'];
    const key = kind === 'video' ? 'v' : 'list';
    let id: string | null | undefined;
    if (hosts.includes(url.hostname)) {
      if (kind === 'playlist' && url.pathname === '/playlist') id = url.searchParams.get(key);
      if (kind === 'video' && url.pathname === '/watch') id = url.searchParams.get(key);
      if (kind === 'video')
        id ??= /^\/(?:shorts|live)\/([A-Za-z0-9_-]{11})\/?$/.exec(url.pathname)?.[1];
      if (url.searchParams.getAll(key).length > 1) return undefined;
    } else if (kind === 'video' && url.hostname === 'youtu.be') {
      id = /^\/([A-Za-z0-9_-]{11})\/?$/.exec(url.pathname)?.[1];
    }
    if (!id) return undefined;
    return (kind === 'video' ? /^[A-Za-z0-9_-]{11}$/ : /^[A-Za-z0-9_-]{10,100}$/).test(id)
      ? id
      : undefined;
  } catch {
    return undefined;
  }
}

/** UI hint only; the background makes the authoritative routing decision. */
export function selectedLearningVideos(raw: unknown): Set<string> {
  const result = new Set<string>();
  if (!raw || typeof raw !== 'object' || !('courses' in raw) || !Array.isArray(raw.courses))
    return result;
  for (const course of raw.courses.slice(0, 50)) {
    if (!course || !Array.isArray(course.lessons)) continue;
    for (const lesson of course.lessons.slice(0, 250)) {
      if (typeof lesson?.videoId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(lesson.videoId))
        result.add('youtube:' + lesson.videoId);
      else if (typeof lesson?.vimeoId === 'string' && /^\d{1,15}$/.test(lesson.vimeoId))
        result.add('vimeo:' + lesson.vimeoId);
    }
  }
  return result;
}

export function vimeoId(raw: string): string | undefined {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return undefined;
    const match = ['vimeo.com', 'www.vimeo.com'].includes(url.hostname)
      ? /^\/(\d{1,15})\/?$/.exec(url.pathname)
      : url.hostname === 'player.vimeo.com'
        ? /^\/video\/(\d{1,15})\/?$/.exec(url.pathname)
        : null;
    // Private/unlisted tokens are not retained or used for a reconstructed resume URL.
    if (url.searchParams.has('h')) return undefined;
    return match?.[1];
  } catch {
    return undefined;
  }
}
export function learningVideoKey(raw: string): string | undefined {
  const yt = youtubeId(raw, 'video');
  if (yt) return 'youtube:' + yt;
  const vimeo = vimeoId(raw);
  return vimeo ? 'vimeo:' + vimeo : undefined;
}
export function lessonKey(lesson: { videoId?: string; vimeoId?: string }): string | undefined {
  return lesson.videoId
    ? 'youtube:' + lesson.videoId
    : lesson.vimeoId
      ? 'vimeo:' + lesson.vimeoId
      : undefined;
}
