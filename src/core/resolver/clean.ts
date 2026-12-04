import type { MediaKind } from '../../types';

/**
 * One cleanup rule as plain data, portable to storage so the user can edit the list later
 * (CS-022; the shape follows Pano Scrobbler's RegexEdit, flattened for video/reading).
 */
export interface CleanRule {
  name: string;
  pattern: RegExp;
  replacement: string;
  enabled: boolean;
}

/**
 * Ordered defaults: rules run top to bottom on every title. Tail-consuming rules (SxxEyy,
 * season, "watch on site") come after prefix-stripping so phrase rules can't eat a title.
 */
export const defaultRules: CleanRule[] = [
  // Leading "Watch"/"Read" prefixes so later phrase rules can't eat the whole title.
  { name: 'watch-prefix', pattern: /^\s*(Watch|Stream)\s+/i, replacement: '', enabled: true },
  { name: 'read-prefix', pattern: /^\s*Read\s+(?!or\b)/i, replacement: '', enabled: true },
  // SxxEyy markers; consume the rest of the line; what follows is metadata, not title.
  {
    name: 'sxxeyy',
    pattern: /[-–\u2014:]?\s*S\d{1,2}[: ]?E\d{1,3}\b.*$/gi,
    replacement: '',
    enabled: true,
  },
  { name: 'season-to-end', pattern: /\bSeason\s*\d+\b.*$/gi, replacement: '', enabled: true },
  // "Vol. 3 Ch. 21 : The Title"; the subtitle belongs to the chapter, drop it too.
  // (Runs before the standalone chapter rule so the pair is consumed together.)
  {
    name: 'vol-ch-with-subtitle',
    pattern: /\bVol\.\s*\d+(\.\d+)?\s+Ch\.\s*\d+(\.\d+)?\s*[-–\u2014:].*$/gi,
    replacement: '',
    enabled: true,
  },
  {
    name: 'episode-word',
    pattern: /(?:^|\s)[-–\u2014|:,.]*\s*\bEp(isode)?\s*\.?\s*\d+(\.\d+)?\b/gi,
    replacement: '',
    enabled: true,
  },
  {
    name: 'chapter-word',
    pattern: /(?:^|\s)[-–\u2014|:,.]*\s*\bCh(apter)?\s*\.?\s*\d+(\.\d+)?\b/gi,
    replacement: '',
    enabled: true,
  },
  {
    name: 'episode-number-dash',
    pattern: /(?:^|\s)[-–\u2014]\s*\d+(\.\d+)?(?=\s|$)/g,
    replacement: '',
    enabled: true,
  },
  // Release tags
  {
    name: 'release-tags',
    pattern:
      /\b(1080p|720p|480p|4K|UHD|HDR|WEB[ .-]?DL|WEBRip|BluRay|BDRip|HDTV|x264|x265|HEVC|AAC)\b/gi,
    replacement: '',
    enabled: true,
  },
  // "watch online" phrasing
  {
    name: 'watch-online',
    pattern: /\b(Watch|Read|Stream)\b.*\bOnline\b(\s+(Free|in HD))?/gi,
    replacement: '',
    enabled: true,
  },
  {
    name: 'online-tail',
    pattern: /(?:\s*[-–\u2014|:,]\s*Online\b.*|\s+Online\s+(?:Free|in HD)\b.*)$/i,
    replacement: '',
    enabled: true,
  },
  { name: 'full-movie', pattern: /\bFull\s+(Movie|Episode)\b/gi, replacement: '', enabled: true },
  {
    name: 'sub-dub',
    pattern: /\b(English\s+)?(Sub|Dub)(bed)?\b/gi,
    replacement: '',
    enabled: true,
  },
  { name: 'extended-cut', pattern: /\bExtended\s+Cut\b/gi, replacement: '', enabled: true },
  {
    name: 'official-trailer',
    pattern: /::\s*Official\s+Trailer\b/gi,
    replacement: '',
    enabled: true,
  },
  // "- Watch on Crunchyroll" tails
  {
    name: 'watch-on-site',
    pattern: /[–\u2014|-]\s*(Watch|Stream)\s+on\b.*$/gi,
    replacement: '',
    enabled: true,
  },
  // Site names (sites from RESEARCH.md; extend as connectors land)
  {
    name: 'site-suffix',
    pattern:
      /[\s\-–\u2014|:,.]*\b(Netflix( Official Site)?|Crunchyroll|MangaDex|WEBTOON|Hulu|Disney\+|Prime Video)\s*$/gi,
    replacement: '',
    enabled: true,
  },
  {
    name: 'site-prefix',
    pattern:
      /^(Netflix|Crunchyroll|MangaDex|WEBTOON|Hulu|Disney\+|Prime Video)\s*[:\-–\u2014|]\s*/i,
    replacement: '',
    enabled: true,
  },
  {
    name: 'read-site-phrasing',
    pattern: /[\s\-–\u2014|]*-\s*Read\b.*$/gi,
    replacement: '',
    enabled: true,
  },
  // Bracketed groups and years kept only when trailing
  { name: 'bracketed-groups', pattern: /\[[^\]]*\]|\{[^}]*\}/g, replacement: '', enabled: true },
  { name: 'empty-parens', pattern: /\(\s*\)/g, replacement: '', enabled: true },
  { name: 'video-extension', pattern: /\.(mkv|mp4|avi|m4v)$/gi, replacement: '', enabled: true },
  {
    name: 'trailing-year',
    pattern: /[([]\s*(19|20)\d{2}\s*[)\]]\s*$/g,
    replacement: '',
    enabled: true,
  },
  // Trailing separators and whitespace collapse; always last.
  { name: 'trailing-separators', pattern: /[\s\-–\u2014|:,.&]+$/g, replacement: '', enabled: true },
  { name: 'leading-separators', pattern: /^[\s\-–\u2014|:,]+/g, replacement: '', enabled: true },
  { name: 'collapse-whitespace', pattern: /\s{2,}/g, replacement: ' ', enabled: true },
];

/**
 * Apply an ordered rule list to a raw page title. Empty results fall back to the raw
 * input minus whitespace; a bad custom rule must never erase the query entirely.
 */
export function cleanTitle(
  raw: string,
  rules: CleanRule[] = defaultRules,
  kind?: MediaKind,
): string {
  raw = raw.slice(0, 4096);
  let result = raw;
  for (const rule of rules) {
    if (!rule.enabled || (kind === 'anime' && rule.name === 'season-to-end')) continue;
    result = result.replace(rule.pattern, rule.replacement).slice(0, 4096);
    if (result.trim() === '') return raw.trim();
  }
  return result.replace(/\s{2,}/g, ' ').trim();
}
