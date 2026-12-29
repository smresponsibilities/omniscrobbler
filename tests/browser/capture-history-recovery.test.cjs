const assert = require('node:assert/strict');
const test = require('node:test');
const { verifyRecoveryLedger } = require('./capture-history-recovery.cjs');

const existing = { id: 'actual-start', startedOnly: true, state: { position: 4 } };
const revoked = {
  id: 'restart-no-longer-tracked',
  status: 'pending',
  resolutionPending: true,
  destinationIds: ['webhook'],
  state: { progress: 0.91 },
};
const kept = { ...revoked, id: 'restart-still-tracked' };
const before = { events: [existing, revoked, kept], queue: [], receipts: [] };
const passed = {
  events: [
    existing,
    { ...revoked, resolutionPending: false, destinationIds: [] },
    { ...kept, status: 'queued', resolutionPending: false },
  ],
  queue: [{ eventId: kept.id, attempts: 0 }],
  receipts: [],
};
test('recover permitted fixture work without changing genuine prior History or sending to providers', () => {
  verifyRecoveryLedger(before, passed);
});
for (const [name, mutate] of [
  [
    'revoked control requeued',
    (after) => {
      after.events[1].status = 'queued';
    },
  ],
  [
    'revoked observation rewritten',
    (after) => {
      after.events[1].state.progress = 0.1;
    },
  ],
  [
    'permitted control silently discarded',
    (after) => {
      after.events[2].status = 'pending';
    },
  ],
  [
    'genuine history rewritten',
    (after) => {
      after.events[0].state.position++;
    },
  ],
  [
    'wrong queue occurrence',
    (after) => {
      after.queue[0].eventId = revoked.id;
    },
  ],
  [
    'unexpected send',
    (after) => {
      after.queue[0].attempts++;
    },
  ],
  [
    'unexpected receipt',
    (after) => {
      after.receipts.push({});
    },
  ],
]) {
  test('refuse recovery evidence if ' + name, () => {
    const after = structuredClone(passed);
    mutate(after);
    assert.throws(() => verifyRecoveryLedger(before, after));
  });
}
