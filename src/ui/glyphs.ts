/**
 * Icon data as plain SVG path strings. The release audit forbids `{@html}`, so every icon
 * is a list of `<path>` parts the components render directly.
 */
import type { BrandMark } from './site-art';

const circle = (cx: number, cy: number, r: number) =>
  `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;

const rect = (x: number, y: number, w: number, h: number, r: number) =>
  `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}` +
  `h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}z`;

/** Line icons, stroked with currentColor on a 24-unit grid. */
export const GLYPHS = {
  video: rect(3, 5, 18, 14, 3.5) + 'M10.2 9.4v5.2l4.4-2.6z',
  movie: rect(3, 4, 18, 16, 2.5) + 'M7.5 4v16M16.5 4v16M3 9h4.5M3 15h4.5M16.5 9H21M16.5 15H21',
  show: rect(3, 7, 18, 13, 2.5) + 'M8 3l4 4 4-4',
  anime:
    'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM18.5 15.5l.8 1.7 1.7.8-1.7.8-.8 1.7-.8-1.7-1.7-.8 1.7-.8z',
  manga:
    'M3 5.5h5.5A3.5 3.5 0 0 1 12 9v11a2.5 2.5 0 0 0-2.5-2.5H3zM21 5.5h-5.5A3.5 3.5 0 0 0 12 9v11a2.5 2.5 0 0 1 2.5-2.5H21z',
  webtoon: rect(6.5, 2.5, 11, 19, 2.5) + 'M9.5 6.5h5M9.5 10.5h5M9.5 14.5h3',
  novel: 'M5 5a2 2 0 0 1 2-2h12v15H7a2 2 0 0 0-2 2zM5 20a2 2 0 0 0 2 2h12M9 7.5h6',
  music: 'M9 18V5.5l11-2V16' + circle(6, 18, 3) + circle(17, 16, 3),
  globe:
    circle(12, 12, 9) +
    'M3 12h18M12 3c2.6 2.8 3.8 5.8 3.8 9s-1.2 6.2-3.8 9c-2.6-2.8-3.8-5.8-3.8-9S9.4 5.8 12 3z',
  grid:
    rect(4, 4, 7, 7, 1.5) +
    rect(13, 4, 7, 7, 1.5) +
    rect(4, 13, 7, 7, 1.5) +
    rect(13, 13, 7, 7, 1.5),
  radar: circle(12, 12, 8.5) + circle(12, 12, 3.5) + 'M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3',
  key: circle(8, 15.5, 4) + 'M11 12.5l9-9M16.5 7l3 3',
  sliders:
    'M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1' +
    circle(15, 6, 2) +
    circle(9, 12, 2) +
    circle(17, 18, 2),
  wand: 'M4 20L14.5 9.5M15 3.5v2.5M20.5 9H18M18.8 5.2l-1.6 1.6M18.8 12.8l-1.6-1.6M11.2 5.2l1.6 1.6',
  feed: 'M5 4a15 15 0 0 1 15 15M5 10a9 9 0 0 1 9 9' + circle(6, 18, 1.5),
} as const;

export type GlyphName = keyof typeof GLYPHS;

export interface BrandPart {
  d: string;
  fill?: string;
  stroke?: string;
}

/** Recognisable marks for the services most history comes from, drawn locally. */
export const BRAND_MARKS: Record<BrandMark, BrandPart[]> = {
  youtube: [
    { d: rect(1, 5, 22, 14, 4.5), fill: '#ff0033' },
    { d: 'M9.8 8.9v6.2l5.4-3.1z', fill: '#fff' },
  ],
  netflix: [
    { d: rect(2, 2, 20, 20, 4.5), fill: '#141414' },
    { d: 'M8 4.5h2.8l2.4 7V4.5H16v15c-.9-.1-1.9-.2-2.8-.2l-2.4-7v7.3l-2.8.3z', fill: '#e50914' },
  ],
  twitch: [
    { d: rect(2, 2, 20, 20, 4.5), fill: '#9146ff' },
    {
      d: 'M7.5 5 6.5 7.6V17h3.2v2h1.8l2-2h2.6l3.4-3.4V5zm10.2 7.9-1.9 1.9h-2.9l-1.8 1.8v-1.8H8.6V6.8h9.1z',
      fill: '#fff',
    },
    { d: 'M14.4 8.8h1.6v3.9h-1.6zM11 8.8h1.6v3.9H11z', fill: '#fff' },
  ],
  spotify: [
    { d: circle(12, 12, 10.5), fill: '#1ed760' },
    {
      d: 'M6.6 9.4c3.7-1.1 7.9-.8 11 1.1M7.1 12.6c3-.9 6.4-.6 8.9 1M7.7 15.6c2.4-.7 5-.5 6.9.7',
      stroke: '#000',
    },
  ],
};

/** Which line icon stands in for a media kind or a catalog category. */
export function glyphFor(kind: string | undefined): GlyphName {
  switch (kind) {
    case 'movie':
    case 'movies-tv':
      return 'movie';
    case 'show':
      return 'show';
    case 'anime':
      return 'anime';
    case 'manga':
      return 'manga';
    case 'webtoons':
      return 'webtoon';
    case 'novel':
    case 'books-novels':
      return 'novel';
    case 'music':
      return 'music';
    case 'video-platforms':
      return 'video';
    default:
      return 'globe';
  }
}
