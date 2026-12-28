import { beforeEach, describe, expect, it, vi } from 'vitest';

const { store } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
  },
}));

import {
  CleanupRulesChangedError,
  parseRule,
  previewRules,
  saveRule,
  setRuleEnabled,
  deleteRule,
  moveRule,
  effectiveRules,
  userRules,
  reviewedUserRules,
  type RuleInput,
} from './rules-editor';
import { cleanTitle, defaultRules, type CleanRule } from './resolver/clean';
import { resolveEvent } from './resolver/index';
import { readCache, writeCache } from './resolver/cache';
import type { Backend, MediaState, ResolvedMedia } from '../types';

beforeEach(() => store.clear());

// saveRule takes the serialized RuleInput shape: a regex source and flags, not a RegExp.
const VALID: RuleInput = {
  name: 'strip-suffix',
  source: '\\s*-\\s*now streaming$',
  flags: 'i',
  replacement: '',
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
  it('saveRule rejects an invalid regex; nothing is written', async () => {
    const writes = vi.spyOn(store, 'set');
    writes.mockClear();
    const result = await saveRule({ name: 'bad', source: '(oops', replacement: '' });
    expect(result.error).toMatch(/invalid/i);
    expect(await userRules()).toHaveLength(0);
    expect(writes).not.toHaveBeenCalled();
    writes.mockRestore();
  });

  it('does not recreate a rule deleted by another editor', async () => {
    await saveRule(VALID);
    await deleteRule(VALID.name);
    await expect(setRuleEnabled(VALID.name, false)).rejects.toThrow('Rule no longer exists');
    expect(await userRules()).toEqual([]);
  });

  it('changes only enabled state without overwriting a concurrent rule edit', async () => {
    await saveRule(VALID);
    await saveRule({ ...VALID, replacement: 'updated' });
    await setRuleEnabled(VALID.name, false);
    expect(await userRules()).toMatchObject([{ replacement: 'updated', enabled: false }]);
  });

  it('rejects a new rule beyond the readable limit without dropping existing rules', async () => {
    for (let i = 0; i < 100; i++) {
      await saveRule({ ...VALID, name: 'rule-' + i });
    }
    await expect(saveRule({ ...VALID, name: 'overflow' })).rejects.toThrow('At most 100');
    expect(await userRules()).toHaveLength(100);
    await saveRule({ ...VALID, name: 'rule-99', replacement: 'edited' });
    expect((await userRules()).at(-1)?.replacement).toBe('edited');
  });

  it('saves valid rules and preserves order across moves', async () => {
    await saveRule(VALID);
    await saveRule({ ...VALID, name: 'second', source: 'xyz' });
    await moveRule('second', -1);
    expect((await userRules()).map((rule) => rule.name)).toEqual(['second', 'strip-suffix']);
    await deleteRule('strip-suffix');
    expect((await userRules()).map((rule) => rule.name)).toEqual(['second']);
  });
});

describe('reviewed cleanup chain writes', () => {
  it('rejects stale replacement, toggle, deletion and reorder without changing saved state', async () => {
    await saveRule(VALID);
    await saveRule({ ...VALID, name: 'second' });
    const reviewed = await reviewedUserRules();
    await saveRule({ ...VALID, replacement: 'peer updated' }, reviewed.basis);
    const latest = store.get('settings');
    for (const change of [
      () => saveRule({ ...VALID, replacement: 'stale' }, reviewed.basis),
      () => setRuleEnabled(VALID.name, false, reviewed.basis),
      () => deleteRule(VALID.name, reviewed.basis),
      () => moveRule('second', -1, reviewed.basis),
    ]) {
      await expect(change()).rejects.toBeInstanceOf(CleanupRulesChangedError);
      expect(store.get('settings')).toEqual(latest);
    }
    const approved = await reviewedUserRules();
    await moveRule('second', -1, approved.basis);
    const moved = await reviewedUserRules();
    expect(moved.rules.map(({ name }) => name)).toEqual(['second', VALID.name]);
    await setRuleEnabled(VALID.name, false, moved.basis);
    expect((await userRules()).at(-1)).toMatchObject({
      replacement: 'peer updated',
      enabled: false,
    });
  });

  it('compares chain content even when imported legacy settings have no revision', async () => {
    const config = { name: 'a', source: 'alpha', flags: 'i', replacement: 'before', enabled: true };
    store.set('settings', { cleanupRules: [config], unrelated: 'keep' });
    const reviewed = await reviewedUserRules();
    store.set('settings', {
      cleanupRules: [{ ...config, replacement: 'after' }],
      unrelated: 'keep',
    });
    await expect(deleteRule('a', reviewed.basis)).rejects.toBeInstanceOf(CleanupRulesChangedError);
    expect((await userRules())[0]?.replacement).toBe('after');
  });

  it('allows only one atomic writer for a shared rule review', async () => {
    await saveRule(VALID);
    await saveRule({ ...VALID, name: 'second' });
    const reviewed = await reviewedUserRules();
    const result = await Promise.allSettled([
      moveRule('second', -1, reviewed.basis),
      deleteRule(VALID.name, reviewed.basis),
    ]);
    expect(result.map(({ status }) => status)).toEqual(['fulfilled', 'rejected']);
    expect((await userRules()).map(({ name }) => name)).toEqual(['second', VALID.name]);
  });

  it('previews same-name replacement in the saved slot, never after the full chain', () => {
    const chain: CleanRule[] = [
      { name: 'first', pattern: /alpha/, replacement: 'beta', enabled: true },
      { name: 'second', pattern: /beta/, replacement: 'gamma', enabled: true },
    ];
    const draft = { name: 'first', source: 'alpha', replacement: 'delta' };
    expect(previewRules('alpha', chain, draft, 0).text).toBe('delta');
    expect(previewRules('alpha', chain, draft).text).toBe('gamma');
    expect(previewRules('alpha', chain, draft, 1).text).toBe('gamma');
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
  it('a saved user rule affects cleaning on the next scrobble; no reload needed', async () => {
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

describe('previewRules', () => {
  const chain: CleanRule[] = [
    { name: 'strip-tags', pattern: /\[1080p\]/gi, replacement: '', enabled: true },
  ];

  it('previews the stored chain alone when the draft has no pattern yet', () => {
    expect(previewRules('Show [1080p]', chain, { name: '', source: '' })).toEqual({
      text: 'Show',
      error: undefined,
    });
  });

  it('applies the draft on top of the chain, the way the resolver would', () => {
    const preview = previewRules('Show [1080p] - watch online', chain, {
      name: 'online',
      source: '\\s*-\\s*watch online$',
      replacement: '',
    });
    expect(preview.error).toBeUndefined();
    expect(preview.text).toBe('Show');
  });

  it('reports an invalid regex and still previews the chain', () => {
    const preview = previewRules('Show [1080p]', chain, {
      name: 'broken',
      source: '([unclosed',
    });
    expect(preview.error).toMatch(/Invalid regex/);
    expect(preview.text).toBe('Show');
  });

  it('skips disabled rules in the chain', () => {
    const preview = previewRules(
      '[1080p] Show',
      [{ name: 'off', pattern: /\[1080p\]\s*/gi, replacement: '', enabled: false }],
      { name: '', source: '' },
    );
    expect(preview.text).toBe('[1080p] Show');
  });

  it('keeps the raw sample rather than previewing an empty string', () => {
    const preview = previewRules(
      'Keep me',
      [{ name: 'wipe', pattern: /.*/g, replacement: '', enabled: true }],
      {
        name: '',
        source: '',
      },
    );
    expect(preview.text).toBe('Keep me');
  });
});

describe('DEF-017 safe rules and cache invalidation', () => {
  it.each(['(a+)+$', '([a-z]+)*', '(a|aa)+$', 'a'.repeat(201)])(
    'rejects unsafe or oversized regex %s',
    (source) => {
      expect(parseRule({ name: 'unsafe', source }).rule).toBeUndefined();
    },
  );

  it('accepts all built-in cleanup expressions and a safe optional group', () => {
    for (const rule of defaultRules) {
      expect(
        parseRule({
          name: rule.name,
          source: rule.pattern.source,
          flags: rule.pattern.flags,
          replacement: rule.replacement,
        }).error,
      ).toBeUndefined();
    }
    expect(parseRule({ name: 'optional', source: 'Title(?: - HD)?$' }).rule).toBeDefined();
  });

  it('rejects stateful sticky expressions', () => {
    expect(parseRule({ name: 'sticky', source: 'a', flags: 'y' }).rule).toBeUndefined();
  });

  it('invalidates automatic matches atomically while preserving explicit choices', async () => {
    const alias = { title: 'User choice' };
    store.set('alias:anime:fixture:generic-video', alias);
    store.set('not-media:anime:junk:generic-video', true);
    const state: MediaState = {
      connectorId: 'generic-video',
      kind: 'anime',
      url: 'https://fixture.invalid/watch',
      rawTitle: 'Fixture',
      progress: 1,
      paused: false,
      capturedAt: 1,
    };
    const media: ResolvedMedia = {
      kind: 'anime',
      title: 'Fixture',
      ids: { anilist: 21 },
      source: 'search',
      confidence: 1,
    };
    const edits = [
      () => saveRule(VALID),
      () => saveRule({ ...VALID, replacement: 'new' }),
      () => saveRule({ ...VALID, name: 'second' }),
      () => moveRule('second', -1),
      () => deleteRule(VALID.name),
    ];
    for (const edit of edits) {
      await writeCache(state, media);
      expect(await readCache(state)).toEqual(media);
      await edit();
      expect(await readCache(state)).toBeUndefined();
      expect(store.get('alias:anime:fixture:generic-video')).toEqual(alias);
      expect(store.get('not-media:anime:junk:generic-video')).toBe(true);
    }
  });

  it('does not repopulate the current cache with a search from before a rule edit', async () => {
    const state: MediaState = {
      connectorId: 'generic-video',
      kind: 'anime',
      url: 'https://fixture.invalid/watch',
      rawTitle: 'Fixture',
      progress: 1,
      paused: false,
      capturedAt: 1,
    };
    const media: ResolvedMedia = {
      kind: 'anime',
      title: 'Fixture',
      ids: { anilist: 21 },
      source: 'search',
      confidence: 1,
    };
    await saveRule(VALID);
    await writeCache(state, media, Date.now(), 'initial');
    expect(await readCache(state)).toBeUndefined();
    await writeCache(state, media);
    expect(await readCache(state)).toEqual(media);
  });
});
