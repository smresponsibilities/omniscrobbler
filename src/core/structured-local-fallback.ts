import type { Connector, MediaState } from '../types';

export const STRUCTURED_READING_KIND = 'structured-reading-fallback';
export const STRUCTURED_VIDEO_KIND = 'structured-video-fallback';
export const STRUCTURED_READING_ID = 'local-structured-reading';
export const STRUCTURED_VIDEO_ID = 'local-structured-video';

export function isStructuredFallbackKind(
  kind: unknown,
): kind is typeof STRUCTURED_READING_KIND | typeof STRUCTURED_VIDEO_KIND {
  return kind === STRUCTURED_READING_KIND || kind === STRUCTURED_VIDEO_KIND;
}

/** Also used as the serialized preview function in the already-granted top frame. */
export function inspectStructuredLocalFallback(
  origin: string,
  path: string,
  kind: 'structured-reading-fallback' | 'structured-video-fallback',
  doc: Document = document,
) {
  try {
    const page = new URL(doc.URL);
    if (
      page.origin !== origin ||
      page.pathname !== path ||
      page.search ||
      page.hash ||
      page.username ||
      page.password ||
      !['https:', 'http:'].includes(page.protocol)
    )
      return null;
    const videoMode = kind === 'structured-video-fallback';
    if (!videoMode && kind !== 'structured-reading-fallback') return null;
    const blocks = doc.querySelectorAll('script[type="application/ld+json"]');
    if (!blocks.length || blocks.length > 12) return null;
    const nodes: unknown[] = [];
    let total = 0;
    for (const block of blocks) {
      const text = block.textContent ?? '';
      total += text.length;
      if (total > 64 * 1024) return null;
      try {
        nodes.push(JSON.parse(text));
      } catch {
        // An unrelated malformed JSON-LD block isn't evidence for playback.
      }
    }
    const exact = (raw: unknown): boolean => {
      if (typeof raw !== 'string' || !raw || raw.length > 2000) return false;
      const address = new URL(raw, page);
      return address.href === page.href;
    };
    const schemaTypes = videoMode
      ? ['VideoObject']
      : ['Article', 'BlogPosting', 'NewsArticle', 'TechArticle'];
    let found: Record<string, unknown> | undefined;
    for (let i = 0; i < nodes.length; i++) {
      if (nodes.length > 96) return null;
      const node = nodes[i];
      if (Array.isArray(node)) {
        if (node.length > 24) return null;
        nodes.push(...node);
        continue;
      }
      if (!node || typeof node !== 'object') continue;
      const row = node as Record<string, unknown>;
      if (row['@graph']) nodes.push(row['@graph']);
      if (row.mainEntity) nodes.push(row.mainEntity);
      const types = Array.isArray(row['@type']) ? row['@type'] : [row['@type']];
      if (
        !types.some(
          (type) =>
            typeof type === 'string' &&
            schemaTypes.includes(type.replace(/^https?:\/\/schema\.org\//, '')),
        )
      )
        continue;
      const binding = row.mainEntityOfPage;
      const own =
        binding && typeof binding === 'object'
          ? ((binding as Record<string, unknown>)['@id'] ??
            (binding as Record<string, unknown>).url)
          : binding;
      const canonical = own ?? row.url;
      if (!exact(canonical) || (row.url !== undefined && !exact(row.url))) continue;
      if (found) return null;
      found = row;
    }
    const title = found?.headline ?? found?.name;
    if (typeof title !== 'string' || !title.trim() || title.length > 500 || /[\p{Cc}]/u.test(title))
      return null;
    const inactive = doc.hidden || !doc.hasFocus();
    if (!videoMode) {
      const articles = doc.querySelectorAll('article');
      const article = articles[0];
      if (
        articles.length !== 1 ||
        !article?.isConnected ||
        doc.querySelectorAll('video,audio').length !== 0 ||
        (article.textContent?.trim().length ?? 0) < 400 ||
        article.closest('[hidden], [aria-hidden="true"]') ||
        article.checkVisibility?.({
          opacityProperty: true,
          visibilityProperty: true,
          contentVisibilityAuto: true,
        }) !== true
      )
        return null;
      return { rawTitle: title.trim(), paused: inactive };
    }

    const media = doc.querySelectorAll('video,audio');
    const player = media[0] as HTMLVideoElement | undefined;
    if (
      media.length !== 1 ||
      player?.tagName !== 'VIDEO' ||
      player.ownerDocument !== doc ||
      !player.isConnected ||
      !player.controls ||
      player.loop ||
      player.autoplay ||
      player.mediaKeys !== null ||
      player.srcObject !== null ||
      player.closest('[hidden], [aria-hidden="true"]') ||
      player.checkVisibility?.({
        opacityProperty: true,
        visibilityProperty: true,
        contentVisibilityAuto: true,
      }) !== true ||
      !Number.isFinite(player.duration) ||
      player.duration < 30 ||
      player.duration > 86400 ||
      !Number.isFinite(player.currentTime) ||
      player.currentTime < 0 ||
      player.currentTime > player.duration
    )
      return null;
    const bounds = player.getBoundingClientRect();
    if (
      bounds.width < 120 ||
      bounds.height < 80 ||
      typeof found?.contentUrl !== 'string' ||
      found.contentUrl.length > 2000
    )
      return null;
    const content = new URL(found.contentUrl, page);
    if (
      content.origin !== origin ||
      content.search ||
      content.hash ||
      content.username ||
      content.password ||
      content.href !== player.currentSrc
    )
      return null;
    return {
      rawTitle: title.trim(),
      duration: player.duration,
      position: player.currentTime,
      paused:
        inactive ||
        player.paused ||
        player.seeking ||
        player.ended ||
        player.muted ||
        player.volume === 0 ||
        player.readyState < 3,
    };
  } catch {
    return null;
  }
}

/** An existing result always wins. Only the matching stock generic may abstain. */
export function withStructuredFallback(
  builtin: Connector | null,
  abstainingGeneric: Connector,
  fallback: () => MediaState | null,
): Connector {
  if (builtin && builtin !== abstainingGeneric) return builtin;
  return {
    id: 'local-structured-fallback',
    kind: 'movie',
    matches: [],
    read: () => builtin?.read() ?? fallback(),
  };
}
