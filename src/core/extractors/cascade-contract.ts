import type { MediaKind } from '../../types';

export interface ExtractInput {
  readonly html: string;
  readonly url: string;
  readonly documentTitle: string;
  readonly selectorVersion: number;
  readonly selectors: readonly string[];
  readonly mediaSession?: { readonly title: string; readonly kind: MediaKind };
}

export type Tier = 1 | 2 | 3;
export type Reason = 'structured-missing' | 'selector-missing' | 'insufficient' | 'none';

export interface Extraction {
  readonly title: string;
  readonly kind: MediaKind;
  readonly tierUsed: Tier;
}

export interface Provenance {
  readonly tierUsed: Tier | null;
  readonly fallbackReason: Reason;
}

export interface CascadeImplementation {
  extract(input: ExtractInput, diagnostic: (value: Provenance) => void): Extraction | null;
}
