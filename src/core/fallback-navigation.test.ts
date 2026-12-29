import { describe, expect, it, vi } from 'vitest';
import { createFallbackEpochFence, createFallbackNavigation } from './fallback-navigation';
import { longformStep } from './longform';
import { STRUCTURED_VIDEO_ID } from './structured-local-fallback';

describe('teardown-safe local fallback route observation', () => {
  const approved = 'https://samples.example/item';
  it('remembers an out-and-back history change even before the coalesced next heartbeat', () => {
    const tasks: Array<() => void> = [];
    const wake = vi.fn();
    const tracker = createFallbackNavigation(approved, wake, (job) => tasks.push(job));
    expect(tracker.sample(approved)).toBe(0);
    tracker.observe(approved + '?excluded=1');
    expect(tracker.sample(approved)).toBeUndefined();
    tracker.observe(approved);
    expect(tracker.sample(approved)).toBe(2);
    expect(tasks).toHaveLength(1);
    tasks[0]?.();
    expect(wake).toHaveBeenCalledOnce();
    expect(tracker.observe(approved, true)).toBe(true);
    expect(tracker.sample(approved)).toBe(3);
  });

  it('cannot leave a scheduled wake behind after BFCache suspension, restoration or disposal', () => {
    const tasks: Array<() => void> = [];
    const wake = vi.fn();
    const tracker = createFallbackNavigation(approved, wake, (job) => tasks.push(job));
    tracker.observe(approved + '#alternate');
    tracker.suspend();
    expect(tracker.sample(approved + '#alternate')).toBeUndefined();
    tracker.resume(approved);
    tasks[0]?.();
    expect(wake).not.toHaveBeenCalled();
    expect(tracker.sample(approved)).toBe(2);
    tracker.observe(approved, true);
    tracker.dispose();
    tasks[1]?.();
    tracker.resume(approved);
    expect(wake).not.toHaveBeenCalled();
    expect(tracker.sample(approved)).toBeUndefined();
  });

  it('does not allow an old asynchronous writer or credit interval to survive a new epoch', () => {
    const fence = createFallbackEpochFence();
    const first = fence.accept(0, 1000)!;
    const state = {
      connectorId: STRUCTURED_VIDEO_ID,
      kind: 'movie' as const,
      url: approved,
      rawTitle: 'Approved local video',
      paused: false,
      progress: 0.1,
      duration: 60,
      position: 6,
      capturedAt: 1000,
    };
    const old = longformStep(undefined, state, 'same-document', first.interruptedAt)!;
    const after = fence.accept(2, 6000)!;
    expect(first.unchanged()).toBe(false);
    expect(after.unchanged()).toBe(true);
    expect(fence.accept(1, 6500)).toBeUndefined();
    expect(fence.accept(-1, 6500)).toBeUndefined();
    expect(fence.accept(2.5, 6500)).toBeUndefined();
    expect(fence.accept(Number.MAX_SAFE_INTEGER, 6500)).toBeUndefined();
    expect(fence.accept('2', 6500)).toBeUndefined();
    const resumed = longformStep(
      old,
      { ...state, capturedAt: 6100, position: 11 },
      'same-document',
      after.interruptedAt,
    )!;
    expect(resumed.id).toBe(old.id);
    expect(resumed.intervals).toEqual([]);
    const next = longformStep(
      resumed,
      { ...state, capturedAt: 7200, position: 12 },
      'same-document',
      after.interruptedAt,
    )!;
    expect(next.intervals).toEqual([[11, 12]]);
  });
});
