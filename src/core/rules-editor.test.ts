import { beforeEach, describe, expect, it, vi } from 'vitest';

const { store } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        async get(key: string) {
          return store.has(key) ? { [key]: store.get(key) } : {};
        },
        async set(entries: Record<string, unknown>) {
          for (const [key, value] of Object.entries(entries)) {
            store.set(key, value);
          }
        },
        async remove(key: string) {
          store.delete(key);
        },
      },
    },
  },
}));

import {
  parseRule,
  saveRule,
  deleteRule,
  moveRule,
  effectiveRules,
  userRules,
} from './rules-editor';
import { cleanTitle, defaultRules, type CleanRule } from './resolver/clean';
import { resolveEvent } from './resolver/index';
import type { Backend } from '../types';

beforeEach(() => store.clear());

const VALID: CleanRule = {
  name: 'strip-suffix',
  pattern: /\s*-\s*now streaming$/i,
  replacement: '',
  enabled: true,
};

describe('parseRule', () => {
  it('accepts a valid regex source', () => {
    const parsed = parseRule({ name: 'r1', source: '1080p', flags: 'gi', replacement: '' });
    expect(parsed.rule?.pattern.source).toBe('1080p');
    expect(parsed.error).toBeUndefined();
  });

  it('returns an error for an invalid regex instead of throwing', () => {
    const parsed = parseRule({ name: 'r2', source: '[unclosed', flags: 'g', replacement: '' });
    expect(parsed.rule).toBeUndefined();
    expect(parsed.error).toMatch(/invalid/i);
  });
});

describe('user rule persistence', () => {
  it('saveRule rejects an invalid regex — nothing is written', async () => {
    const result = await saveRule({ name: 'bad', source: '(oops', replacement: '' });
    expect(result.error).toMatch(/invalid/i);
    expect(await userRules()).toHaveLength(0);
  });

  it('saves valid rules and preserves order across moves', async () => {
    await saveRule(VALID);
    await saveRule({ ...VALID, name: 'second', pattern: /xyz/ });
    await moveRule('second', -1);
    expect((await userRules()).map((rule) => rule.name)).toEqual(['second', 'strip-suffix']);
    await deleteRule('strip-suffix');
    expect((await userRules()).map((rule) => rule.name)).toEqual(['second']);
  });
});

describe('effectiveRules', () => {
  it('appends user rules after the defaults, in order', async () => {
    await saveRule(VALID);
    const rules = await effectiveRules();
    expect(rules.slice(0, -1)).toEqual(defaultRules.map((rule) => ({ ...rule })));
    expect(rules.at(-1)?.name).toBe('strip-suffix');
  });
});

describe('integration with the resolver', () => {
  it('a saved user rule affects cleaning on the next scrobble — no reload needed', async () => {
    const backend: Backend = {
      id: 'anilist',
      supports: ['anime'],
      isConnected: () => Promise.resolve(true),
      connect: () => Promise.resolve(),
      disconnect: () => Promise.resolve(),
      search: async (query) => {
        searches.push(query);
        return [];
      },
      scrobble: () => Promise.resolve(),
    };
    const searches: string[] = [];
    await resolveEvent(eventWith('Some Anime - now streaming'), { candidates: [backend] });
    expect(searches[0]).toContain('- now streaming'); // default behavior keeps it

    await saveRule({ name: 'strip-suffix', source: '\\s*-\\s*now streaming$', replacement: '' });
    await resolveEvent(eventWith('Some Anime - now streaming'), { candidates: [backend] });
    expect(searches[1]).not.toContain('- now streaming');
    expect(cleanTitle('X - now streaming', await effectiveRules())).toBe('X');

    function eventWith(rawTitle: string) {
      return {
        id: rawTitle,
        state: {
          connectorId: 'generic-video',
          kind: 'anime' as const,
          url: '',
          rawTitle,
          progress: 1,
          paused: false,
          capturedAt: 1,
        },
        status: 'queued' as const,
        attempts: 0,
        delivered: {},
        createdAt: 1,
      };
    }
  });
});
