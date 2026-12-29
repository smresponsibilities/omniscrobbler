import { cleanTitle, defaultRules, type CleanRule } from './resolver/clean';
import {
  customMediaKind,
  explicitCustomChapter,
  validCustomRule,
  type CustomVideoRule,
} from './custom-video';

export const CONNECTOR_FIXTURE_FORMAT = 'omni-connector-fixture';
export const CONNECTOR_FIXTURE_VERSION = 1;

export interface ConnectorEvidence {
  rawTitle?: unknown;
  chapterText?: unknown;
  url?: unknown;
}

export interface ConnectorPreview {
  rawTitle: string;
  cleanedTitle: string;
  chapter?: number;
  season?: number;
  episode?: number;
}

function urlPath(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  try {
    const url = new URL(raw);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      ? url.pathname
      : undefined;
  } catch {
    return undefined;
  }
}

/** Only an explicit episode marker is evidence; a bare number or year is not. */
export function explicitCustomEpisode(
  text: string,
): { season?: number; episode: number } | undefined {
  const value = text.trim();
  if (!value || value.length > 1000) return undefined;
  const combined = /\bS(\d{1,2})[\s._-]*E(\d{1,3})\b/i.exec(value);
  if (combined) {
    const season = Number(combined[1]);
    const episode = Number(combined[2]);
    return Number.isSafeInteger(season) &&
      season >= 0 &&
      season <= 100 &&
      Number.isSafeInteger(episode) &&
      episode >= 1 &&
      episode <= 10_000
      ? { season, episode }
      : undefined;
  }
  const words = /\bSeason[\s._-]*(\d{1,2})\b.*?\bEpisode[\s._-]*(\d{1,4})\b/i.exec(value);
  if (words) {
    const season = Number(words[1]);
    const episode = Number(words[2]);
    return Number.isSafeInteger(season) &&
      season >= 0 &&
      season <= 100 &&
      Number.isSafeInteger(episode) &&
      episode >= 1 &&
      episode <= 10_000
      ? { season, episode }
      : undefined;
  }
  const only = /\b(?:Episode|Ep\.?)[\s._-]*(\d{1,4})\b/i.exec(value);
  if (!only) return undefined;
  const episode = Number(only[1]);
  return Number.isSafeInteger(episode) && episode >= 1 && episode <= 10_000
    ? { episode }
    : undefined;
}

/**
 * Preview the cleaned title and chapter or episode from live-tab selector evidence.
 * Returns null when the rule, title or required chapter is not usable.
 */
export function previewConnector(
  rule: CustomVideoRule,
  evidence: ConnectorEvidence,
  cleanupRules: readonly CleanRule[] = defaultRules,
): ConnectorPreview | null {
  if (!validCustomRule(rule) || !evidence) return null;
  const rawTitle = typeof evidence.rawTitle === 'string' ? evidence.rawTitle.trim() : '';
  if (!rawTitle || rawTitle.length > 500) return null;
  const cleanedTitle = cleanTitle(rawTitle, [...cleanupRules], customMediaKind(rule));
  if (!cleanedTitle || cleanedTitle.length > 500) return null;
  if (rule.kind === 'manga' || rule.kind === 'novel') {
    const chapter = explicitCustomChapter(
      typeof evidence.chapterText === 'string' ? evidence.chapterText : '',
    );
    return chapter === undefined ? null : { rawTitle, cleanedTitle, chapter };
  }
  const marker =
    explicitCustomEpisode(rawTitle) ?? explicitCustomEpisode(urlPath(evidence.url) ?? '');
  return { rawTitle, cleanedTitle, ...marker };
}

/**
 * Safe fixture export: bounded titles, selectors and numbers only. No page URL, query,
 * fragment, HTML, credentials or page source is included.
 */
export function connectorFixture(rule: CustomVideoRule, preview: ConnectorPreview): string {
  if (
    !validCustomRule(rule) ||
    !preview ||
    typeof preview.rawTitle !== 'string' ||
    !preview.rawTitle.trim() ||
    preview.rawTitle.length > 500 ||
    typeof preview.cleanedTitle !== 'string' ||
    !preview.cleanedTitle.trim() ||
    preview.cleanedTitle.length > 500 ||
    (preview.chapter !== undefined &&
      !(Number.isFinite(preview.chapter) && preview.chapter > 0 && preview.chapter <= 100_000)) ||
    (preview.season !== undefined &&
      !(Number.isSafeInteger(preview.season) && preview.season >= 0 && preview.season <= 100)) ||
    (preview.episode !== undefined &&
      !(Number.isSafeInteger(preview.episode) && preview.episode >= 1 && preview.episode <= 10_000))
  ) {
    throw new Error('Invalid connector fixture.');
  }
  return (
    JSON.stringify(
      {
        format: CONNECTOR_FIXTURE_FORMAT,
        version: CONNECTOR_FIXTURE_VERSION,
        connector: {
          version: rule.version ?? 1,
          origin: rule.origin,
          path: rule.path,
          kind: rule.kind ?? 'movie',
          titleSelector: rule.titleSelector,
          playerSelector: rule.playerSelector,
          ...(rule.chapterSelector ? { chapterSelector: rule.chapterSelector } : {}),
          ...(rule.shadowHostSelector ? { shadowHostSelector: rule.shadowHostSelector } : {}),
        },
        sample: {
          rawTitle: preview.rawTitle,
          cleanedTitle: preview.cleanedTitle,
          ...(preview.chapter !== undefined ? { chapter: preview.chapter } : {}),
          ...(preview.season !== undefined ? { season: preview.season } : {}),
          ...(preview.episode !== undefined ? { episode: preview.episode } : {}),
        },
      },
      null,
      2,
    ) + '\n'
  );
}
