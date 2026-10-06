import { describe, expect, it } from 'vitest';
import { cleanTitle, defaultRules } from './clean';

/**
 * Fixture table: real messy page titles from the streaming/reading sites named in
 * RESEARCH.md, each mapping to the query a resolver should search for.
 */
const FIXTURES: Array<[string, string]> = [
  // Netflix-style
  ['Some Movie | Netflix Official Site', 'Some Movie'],
  ['Series X: S1:E3 - The Episode', 'Series X'],
  ['Watch Series X | Netflix', 'Series X'],
  // Crunchyroll / anime
  ['Anime Y Episode 12 Watch Online Free - Crunchyroll', 'Anime Y'],
  ['Anime Z Season 2 Episode 5 English Dub', 'Anime Z'],
  ['[SubsPlease] Anime W - 08 (1080p) [AAC].mkv', 'Anime W'],
  ['Anime V - Episode 7 - Watch on Crunchyroll', 'Anime V'],
  ['Shingeki no Kyojin Final Season EP 28', 'Shingeki no Kyojin Final Season'],
  // MangaDex / manga readers
  ['Manga M - Chapter 145.5 - MangaDex', 'Manga M'],
  ['Read Manga N Chapter 12 Online Free', 'Manga N'],
  ['Manga O Vol. 3 Ch. 21 : The Title', 'Manga O'],
  ['Solo Leveling Chapter 179 - Read Solo Leveling Manga Online', 'Solo Leveling'],
  ['One Piece Chapter 1100 - MangaDex', 'One Piece'],
  // Webtoons
  ['Episode 45 - Webtoon Title | WEBTOON', 'Webtoon Title'],
  ['Tower of God - Season 2 Ep. 88', 'Tower of God'],
  // Generic streaming
  ['The Movie (2019) 1080p WEB-DL x264', 'The Movie'],
  ['Show Name S02E04 720p HDTV', 'Show Name'],
  ['Documentary D (2021) 4K UHD HDR', 'Documentary D'],
  ['Watch Movie P Full Movie Online in HD Free', 'Movie P'],
  ['Movie Q [2020] BluRay 1080p', 'Movie Q'],
  // Prime Video / Disney+ style
  ['Prime Video: Series S - Season 1', 'Series S'],
  ['Series T | Disney+', 'Series T'],
  ['Watch Anime A Sub & Dub | Hulu', 'Anime A'],
  // Reading platforms
  ['Novel N - Read Novel N Online - Chapter 55', 'Novel N'],
  ['Chapter 101 - I Was Reincarnated as the Hero', 'I Was Reincarnated as the Hero'],
  ['Manhwa K Chapter 33 – Read Manhwa K Manhwa online', 'Manhwa K'],
  // Separator noise
  ['Movie R – Extended Cut', 'Movie R'],
  ['Anime C :: Official Trailer', 'Anime C'],
  ['Title With   Multiple    Spaces', 'Title With Multiple Spaces'],
  ['Just A Movie (2022)', 'Just A Movie'],
];

describe('cleanTitle fixtures', () => {
  it.each(FIXTURES)('cleans %j → %j', (raw, expected) => {
    expect(cleanTitle(raw)).toBe(expected);
  });
});

describe('rule data shape', () => {
  it('rules are plain serializable data the user can edit later', () => {
    for (const rule of defaultRules) {
      expect(typeof rule.name).toBe('string');
      expect(rule.pattern).toBeInstanceOf(RegExp);
      expect(typeof rule.replacement).toBe('string');
      expect(typeof rule.enabled).toBe('boolean');
      expect(
        JSON.parse(
          JSON.stringify({
            name: rule.name,
            source: rule.pattern.source,
            flags: rule.pattern.flags,
            replacement: rule.replacement,
            enabled: rule.enabled,
          }),
        ),
      ).toBeTruthy();
    }
  });

  it('a disabled rule is skipped and custom rules can replace defaults', () => {
    const raw = 'Some Movie 1080p';
    const disabled = defaultRules.map((rule) => ({ ...rule, enabled: false }));
    expect(cleanTitle(raw, disabled)).toBe('Some Movie 1080p');
    expect(
      cleanTitle(raw, [
        ...defaultRules,
        { ...defaultRules[0]!, pattern: /1080p/, replacement: '' },
      ]),
    ).toBe('Some Movie');
  });
});
