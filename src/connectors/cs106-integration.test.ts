import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { describe, expect, it } from 'vitest';
import { getExtraction, projectExtraction } from '../core/extractors/provenance';
import { readStreamingVideoState, type DocumentLike } from './generic-video';

function fixture() {
  const { document } = parseHTML(readFileSync('test/fixtures/cs106-v2-drift.html', 'utf8'));
  Object.assign(document.querySelector('video')!, {
    duration: 120,
    currentTime: 60,
    paused: false,
    getBoundingClientRect: () => ({ width: 640, height: 360 }),
  });
  return document as unknown as DocumentLike;
}

describe('CS-106 active streaming adapter integration', () => {
  it('preserves structured drift recovery and provenance through the shared adapter', () => {
    const state = readStreamingVideoState(
      'netflix',
      'movie',
      fixture(),
      'https://fixture.invalid/watch/1',
      1,
    );
    expect(state?.rawTitle).toBe('Drift Film');
    expect(state && getExtraction(state)).toEqual({ tierUsed: 1, fallbackReason: 'none' });
  });

  it('rejects a login route even when a player and structured metadata are present', () => {
    expect(
      readStreamingVideoState('netflix', 'movie', fixture(), 'https://fixture.invalid/login', 1),
    ).toBeNull();
  });

  it('projects only approved diagnostic fields', () => {
    expect(
      projectExtraction({ tierUsed: 2, fallbackReason: 'structured-missing', title: 'PRIVATE' }),
    ).toEqual({
      tierUsed: 2,
      fallbackReason: 'structured-missing',
    });
    expect(projectExtraction({ tierUsed: 1, fallbackReason: 'PRIVATE' })).toBeUndefined();
  });
});
