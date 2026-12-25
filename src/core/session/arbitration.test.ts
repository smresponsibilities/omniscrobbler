import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LedgerDatabase } from '../ledger/database';
import type { ArbitrationImplementation, Observation } from './arbitration-contract';

const modules = import.meta.glob<ArbitrationImplementation>('./arbitration-engine.ts', {
  eager: true,
});

let database: LedgerDatabase;
const diagnostic = vi.fn();

function engine() {
  const module = modules['./arbitration-engine.ts'];
  if (!module) throw new Error('CS-109 red-first: missing arbitration-engine.ts');
  return module.createArbitration({ database, diagnostic });
}

function observation(overrides: Partial<Observation> = {}): Observation {
  return {
    tabId: 1,
    documentId: 'doc-1',
    canonicalKey: 'movie:42',
    kind: 'video',
    progress: 0.4,
    observedAt: 100_000,
    audible: true,
    focused: true,
    pip: false,
    playing: true,
    preview: false,
    ...overrides,
  };
}

beforeEach(() => {
  database = new LedgerDatabase(new IDBFactory());
  diagnostic.mockClear();
});

afterEach(() => database.close());

describe('CS-109 arbitration', () => {
  it('protects a primary that became audible since its last heartbeat', async () => {
    const a = engine();
    await a.observe(observation({ audible: false, progress: 0 }));
    const next = await a.observe(
      observation({ tabId: 2, audible: false, focused: true, observedAt: 101_000 }),
      [1],
    );
    expect(next).toMatchObject({ primaryTab: 1, reason: 'background', commit: false });
    expect(next.occurrenceId).toBeUndefined();
  });

  it('does not treat unrelated audible tabs as the primary', async () => {
    const a = engine();
    await a.observe(observation({ audible: false, progress: 0 }));
    const next = await a.observe(
      observation({ tabId: 2, audible: false, focused: true, observedAt: 101_000 }),
      [99],
    );
    expect(next.reason).toBe('background');
    const stable = await a.observe(
      observation({ tabId: 2, audible: false, focused: true, observedAt: 104_000 }),
      [99],
    );
    expect(stable.reason).toBeUndefined();
    expect(stable.primaryTab).toBe(2);
  });

  it('rejects a transient focused silent contender even if native audio is temporarily absent', async () => {
    const a = engine();
    await a.observe(observation({ audible: false, progress: 0 }));
    expect(
      await a.observe(
        observation({ tabId: 2, audible: false, focused: true, observedAt: 101_000 }),
        [],
      ),
    ).toMatchObject({ reason: 'background', primaryTab: 1 });
    expect(
      await a.observe(
        observation({ tabId: 2, audible: false, focused: false, observedAt: 104_000 }),
        [],
      ),
    ).toMatchObject({ reason: 'background', primaryTab: 1 });
  });

  it('does not erase recent positive primary audio evidence with an empty native query', async () => {
    const a = engine();
    await a.observe(observation());
    expect(
      await a.observe(
        observation({ tabId: 2, audible: false, focused: true, observedAt: 101_000 }),
        [],
      ),
    ).toMatchObject({ reason: 'background', primaryTab: 1 });
  });

  it('allows a solitary muted player to start immediately', async () => {
    const a = engine();
    const first = await a.observe(observation({ audible: false, progress: 0 }));
    expect(first.occurrenceId).toBeTruthy();
    expect(first.reason).toBeUndefined();
  });

  it('never opens a solitary silent background watch, even if playback nears completion', async () => {
    const a = engine();
    const silent = observation({ audible: false, focused: false, progress: 0.98 });
    const denied = await a.observe(silent);
    expect(denied).toMatchObject({ reason: 'background', commit: false });
    expect(denied.occurrenceId).toBeUndefined();
    expect(denied.primaryTab).toBeUndefined();
    const admitted = await a.observe({
      ...silent,
      focused: true,
      observedAt: 101_000,
      progress: 0.2,
    });
    expect(admitted.occurrenceId).toBeTruthy();
    expect(admitted.reason).toBeUndefined();
  });

  it('preserves the occurrence across an unfocused interval and reports the gap on return', async () => {
    const a = engine();
    const initial = await a.observe(observation({ audible: false }));
    const denied = await a.observe(
      observation({ audible: false, focused: false, progress: 0.95, observedAt: 104_000 }),
    );
    expect(denied).toMatchObject({
      reason: 'background',
      commit: false,
      occurrenceId: initial.occurrenceId,
    });
    const resumed = await a.observe(
      observation({ audible: false, progress: 0.48, observedAt: 108_000 }),
    );
    expect(resumed).toMatchObject({
      occurrenceId: initial.occurrenceId,
      attentionInterruptedAt: 104_000,
    });
    expect(resumed.reason).toBeUndefined();
  });

  it('preserves the existing video attention break after a same-source document reload', async () => {
    const a = engine();
    const initial = await a.observe(observation({ audible: false }));
    expect(
      await a.observe(
        observation({
          documentId: 'new-document',
          audible: false,
          focused: false,
          observedAt: 104_000,
        }),
      ),
    ).toMatchObject({ reason: 'background', occurrenceId: initial.occurrenceId });
    expect(
      await a.observe(
        observation({
          documentId: 'new-document',
          audible: false,
          focused: true,
          observedAt: 108_000,
        }),
      ),
    ).toMatchObject({
      occurrenceId: initial.occurrenceId,
      attentionInterruptedAt: 104_000,
    });
  });

  it.each([
    { audible: true, focused: false },
    { audible: false, focused: false, pip: true },
  ])(
    'preserves background unmuted audio and selected PiP as separate admission witnesses: %j',
    async (flags) => {
      const decision = await engine().observe(observation(flags));
      expect(decision.occurrenceId).toBeTruthy();
      expect(decision.reason).toBeUndefined();
    },
  );

  it('denies background reading even with audio or PiP and restarts the foreground quiet window', async () => {
    const a = engine();
    const reading = observation({
      kind: 'reading',
      canonicalKey: 'book:1',
      unit: 1,
      audible: true,
      pip: true,
      focused: false,
    });
    const denied = await a.observe(reading);
    expect(denied).toMatchObject({ reason: 'background', commit: false });
    expect(denied.occurrenceId).toBeUndefined();
    const initial = await a.observe({ ...reading, focused: true, observedAt: 100_500 });
    expect(initial.readingReady).toBe(false);
    expect(await a.observe({ ...reading, observedAt: 101_000 })).toMatchObject({
      reason: 'background',
      occurrenceId: initial.occurrenceId,
    });
    expect(await a.observe({ ...reading, focused: true, observedAt: 103_000 })).toMatchObject({
      readingReady: false,
      attentionInterruptedAt: 101_000,
      occurrenceId: initial.occurrenceId,
    });
    expect(await a.observe({ ...reading, focused: true, observedAt: 105_000 })).toMatchObject({
      readingReady: true,
      occurrenceId: initial.occurrenceId,
    });
  });

  it('preserves audible primary against muted background autoplay', async () => {
    const a = engine();
    await a.observe(observation());
    expect(
      await a.observe(
        observation({ tabId: 2, audible: false, focused: false, observedAt: 101_000 }),
      ),
    ).toMatchObject({ primaryTab: 1, commit: false, reason: 'background' });
  });

  it('suppresses concurrent duplicate source IDs without blocking a later separate watch', async () => {
    const a = engine();
    const canonicalKey = 'source:youtube:movie:abc';
    const first = await a.observe(observation({ canonicalKey }));
    const concurrent = await a.observe(
      observation({ canonicalKey, tabId: 2, documentId: 'doc-2', observedAt: 101_000 }),
    );
    expect(concurrent.reason).toBe('background');
    const later = await a.observe(
      observation({ canonicalKey, tabId: 2, documentId: 'doc-2', observedAt: 140_000 }),
    );
    expect(later.occurrenceId).not.toBe(first.occurrenceId);
  });

  it('does not allow an audible hover preview to steal a PiP primary', async () => {
    const a = engine();
    await a.observe(observation({ pip: true, focused: false }));
    expect(
      await a.observe(observation({ tabId: 2, preview: true, observedAt: 101_000 })),
    ).toMatchObject({ primaryTab: 1, commit: false, reason: 'preview' });
  });

  it('ignores an idle unfocused tab', async () => {
    const a = engine();
    await a.observe(observation());
    expect(
      await a.observe(
        observation({ tabId: 2, playing: false, focused: false, observedAt: 101_000 }),
      ),
    ).toMatchObject({ primaryTab: 1, commit: false });
  });

  it('resumes the same occurrence across a document reload and engine reopen', async () => {
    const first = await engine().observe(observation());
    database.close();
    const next = await engine().observe(
      observation({ documentId: 'doc-2', progress: 0.41, observedAt: 102_000 }),
    );
    expect(first.occurrenceId).toBeTruthy();
    expect(next.occurrenceId).toBe(first.occurrenceId);
  });

  it('does not duplicate a completed occurrence on quality switch or brief stall', async () => {
    const a = engine();
    const first = await a.observe(observation({ progress: 0.95 }));
    const next = await a.observe(
      observation({ documentId: 'quality-2', progress: 0.95, observedAt: 102_000 }),
    );
    expect(next.occurrenceId).toBe(first.occurrenceId);
    expect(next.commit).toBe(false);
  });

  it('does not reuse an occurrence for a different canonical media key', async () => {
    const a = engine();
    const first = await a.observe(observation());
    const next = await a.observe(
      observation({ canonicalKey: 'movie:43', documentId: 'doc-2', observedAt: 102_000 }),
    );
    expect(next.occurrenceId).toBeTruthy();
    expect(next.occurrenceId).not.toBe(first.occurrenceId);
  });

  it('suppresses an accidental scrub-back without creating a rewatch', async () => {
    const a = engine();
    const first = await a.observe(observation({ progress: 0.95 }));
    const next = await a.observe(observation({ progress: 0.1, observedAt: 102_000 }));
    expect(next).toMatchObject({ occurrenceId: first.occurrenceId, commit: false });
  });

  it('permits an explicit post-completion replay with a distinct occurrence', async () => {
    const a = engine();
    const first = await a.observe(observation({ progress: 0.95 }));
    await a.observe(observation({ progress: 0.02, observedAt: 102_000, explicitReplay: true }));
    const next = await a.observe(observation({ progress: 0.95, observedAt: 200_000 }));
    expect(next.occurrenceId).not.toBe(first.occurrenceId);
    expect(next.commit).toBe(true);
  });

  it('coalesces rapid reading skips into one final checkpoint', async () => {
    const a = engine();
    for (const unit of [1, 2, 3]) {
      expect(
        await a.observe(
          observation({ kind: 'reading', unit, progress: 1, observedAt: 100_000 + unit * 100 }),
        ),
      ).toMatchObject({ commit: false });
    }
    const commits = (await a.flush(110_000)).filter((row) => row.commit);
    expect(commits).toHaveLength(1);
    expect(commits[0]?.unit).toBe(3);
    expect(await a.flush(120_000)).toEqual([]);
  });

  it('emits only a bounded suppression reason, not private media keys', async () => {
    const a = engine();
    await a.observe(observation());
    await a.observe(
      observation({
        tabId: 2,
        canonicalKey: 'private-title?secret=token',
        preview: true,
        observedAt: 101_000,
      }),
    );
    expect(diagnostic).toHaveBeenCalledExactlyOnceWith('preview');
  });
});
