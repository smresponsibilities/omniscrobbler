import type { MediaKind } from '../types';

/**
 * Cover-tint engine: a deterministic palette per (kind, title) so every screen that shows a
 * piece of media tints itself from that title's artwork color, without fetching anything.
 * Two screens (popup hero, page toast, row thumbs) share the tokens, so the extension looks
 * like one product while nothing leaves the browser.
 */

export interface CoverPalette {
  /** Directional spotlight behind the cover plate, brightest near the artwork. */
  spot: string;
  /** Outer ambient aura, mid-strength. */
  glowA: string;
  /** Outer ambient aura, far falloff. */
  glowB: string;
  /** Card gradient start (top). */
  cardTop: string;
  /** Card gradient end (bottom). */
  cardBot: string;
  /** Pill / stepper background inside the tinted card. */
  pillBg: string;
  /** Ink color for text on top of `pillBg`. */
  pillInk: string;
  /** CSS `linear-gradient(...)` for portrait cover plates. */
  posterGradient: string;
}

interface PaletteSeed {
  spot: string;
  glowA: string;
  glowB: string;
  cardTop: string;
  cardBot: string;
  posterAccent: string;
  posterEdge: string;
  thumbAccent: string;
  pillBg: string;
  pillInk: string;
}

// Five curated palettes. Every value is a plain CSS color; no URLs ever enter a gradient.
const PALETTES: readonly PaletteSeed[] = [
  // Plum / Dusk (Study 0 primary hero: cool blue behind-poster spotlight over warm plum card)
  {
    spot: 'rgba(114, 155, 240, 0.3)',
    glowA: 'rgba(114, 155, 240, 0.28)',
    glowB: 'rgba(168, 92, 118, 0.34)',
    cardTop: '#4b2d34',
    cardBot: '#221318',
    posterAccent: '#3c5d87',
    posterEdge: '#825b49',
    thumbAccent: '#5f394c',
    pillBg: '#f2d5da',
    pillInk: '#2a1419',
  },
  // Slate / Indigo
  {
    spot: 'rgba(138, 180, 248, 0.3)',
    glowA: 'rgba(96, 110, 180, 0.38)',
    glowB: 'rgba(14, 16, 28, 0)',
    cardTop: '#333a5e',
    cardBot: '#12141f',
    posterAccent: '#46588c',
    posterEdge: '#26415c',
    thumbAccent: '#4c598a',
    pillBg: '#cdd6ff',
    pillInk: '#181c33',
  },
  // Emerald / Forest
  {
    spot: 'rgba(52, 211, 153, 0.26)',
    glowA: 'rgba(42, 140, 108, 0.36)',
    glowB: 'rgba(10, 24, 18, 0)',
    cardTop: '#1e4237',
    cardBot: '#11211c',
    posterAccent: '#2b6b57',
    posterEdge: '#6a8f4e',
    thumbAccent: '#649888',
    pillBg: '#cdeedd',
    pillInk: '#12291e',
  },
  // Amber / Terracotta
  {
    spot: 'rgba(208, 124, 72, 0.3)',
    glowA: 'rgba(190, 122, 74, 0.38)',
    glowB: 'rgba(28, 16, 10, 0)',
    cardTop: '#4f3323',
    cardBot: '#1f120c',
    posterAccent: '#9a5d38',
    posterEdge: '#4b3d5c',
    thumbAccent: '#a56a4b',
    pillBg: '#f5ddc4',
    pillInk: '#2b1a10',
  },
  // Crimson / Obsidian
  {
    spot: 'rgba(235, 118, 146, 0.28)',
    glowA: 'rgba(176, 66, 88, 0.4)',
    glowB: 'rgba(20, 8, 10, 0)',
    cardTop: '#4d232e',
    cardBot: '#170b0e',
    posterAccent: '#823143',
    posterEdge: '#3e2d4a',
    thumbAccent: '#7a3346',
    pillBg: '#f3cdd4',
    pillInk: '#2c1218',
  },
];

/** FNV-1a: stable, tiny, no dependencies. Collisions only shift which curated palette wins. */
function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function normalizeTitle(title: string): string {
  return title.trim().toLowerCase() || 'omniscrobbler';
}

function seedFor(kind: MediaKind, title: string): PaletteSeed {
  const key = `${kind}:${normalizeTitle(title)}`;
  const seed = PALETTES[fnv1a(key) % PALETTES.length];
  if (!seed) return PALETTES[0]!; // unreachable; index is always in range
  return seed;
}

/** Slight per-title angle jitter keeps two same-palette titles from looking identical. */
function angleFor(kind: MediaKind, title: string, salt: string): number {
  const key = `${kind}|${normalizeTitle(title)}|${salt}`;
  return 120 + (fnv1a(key) % 90);
}

export function coverPalette(kind: MediaKind, title: string): CoverPalette {
  const seed = seedFor(kind, title);
  return {
    spot: seed.spot,
    glowA: seed.glowA,
    glowB: seed.glowB,
    cardTop: seed.cardTop,
    cardBot: seed.cardBot,
    pillBg: seed.pillBg,
    pillInk: seed.pillInk,
    posterGradient: `linear-gradient(${angleFor(kind, title, 'poster')}deg, ${seed.posterAccent}, ${seed.cardBot}, ${seed.posterEdge})`,
  };
}

/** Small square-ish gradient for history/row thumbnails, distinct across titles. */
export function thumbGradient(kind: MediaKind, title: string): string {
  const seed = seedFor(kind, title);
  return `linear-gradient(${angleFor(kind, title, 'thumb')}deg, ${seed.cardTop}, ${seed.thumbAccent})`;
}
