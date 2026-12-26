import { describe, expect, it } from 'vitest';
import { parseHeartbeatReceipt } from './heartbeat-receipt';

const id = 'valid_occurrence';
const sample = {
  connectorId: 'generic-video',
  kind: 'movie',
  url: 'https://example.com/show',
  rawTitle: 'Fixture',
  progress: 0.7,
  paused: false,
  capturedAt: 12,
};
const queued = { id, status: 'queued', state: sample, createdAt: 12 };

describe('capture presentation protocol', () => {
  it('accepts only the declared version and events for the admitted occurrence', () => {
    expect(parseHeartbeatReceipt({ version: 1, occurrenceId: id, events: [queued] })).toEqual({
      version: 1,
      occurrenceId: id,
      events: [queued],
    });
    expect(parseHeartbeatReceipt({ version: 1, occurrenceId: id, events: [] })).toBeDefined();
    expect(parseHeartbeatReceipt({ version: 1, occurrenceId: null, events: [] })).toBeDefined();
  });

  it.each([
    [queued],
    { version: 2, occurrenceId: id, events: [queued] },
    { version: 1, occurrenceId: null, events: [queued] },
    { version: 1, occurrenceId: 'other', events: [queued] },
    { version: 1, occurrenceId: id, events: [{ ...queued, state: undefined }] },
    { version: 1, occurrenceId: '?invalid', events: [] },
    { version: 1, occurrenceId: id, events: Array.from({ length: 9 }, () => queued) },
  ])('refuses legacy or malformed evidence: %j', (value) => {
    expect(parseHeartbeatReceipt(value)).toBeUndefined();
  });
});
