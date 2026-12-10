import { describe, expect, it, vi } from 'vitest';
import { musicAutoSession } from './music-auto-session';
import type { ObservedListen } from './music-observation';
import type { ListenReceipt } from './listenbrainz-delivery';

const row = (id: string, listenedAt: number): ObservedListen => ({
  id,
  listenedAt,
  videoId: 'abcdefghijk',
  title: 'Track',
  artist: 'Artist',
  duration: 100,
  observedSeconds: 50,
});

function fixture(canContinue?: () => Promise<void>) {
  let now = 100000;
  const rows = [row('old', now - 1)];
  const receipts: ListenReceipt[] = [];
  const status = vi.fn();
  const send = vi.fn(
    async (
      id: string,
      _signal: AbortSignal,
      _guard: () => Promise<void>,
    ): Promise<ListenReceipt['outcome']> => {
      receipts.push({ id, account: 'alice', outcome: 'accepted', at: now });
      return 'accepted';
    },
  );
  const session = musicAutoSession({
    listens: async () => rows,
    receipts: async () => receipts,
    send,
    canContinue,
    status,
    now: () => now,
  });
  return { rows, receipts, status, send, session, advance: (ms: number) => (now += ms) };
}

describe('automatic music session', () => {
  it('sends future listens only, serializes ticks and skips durable receipts', async () => {
    const x = fixture();
    x.rows.push(row('same-time', 100000), row('new', x.advance(1)), row('later', x.advance(1)));
    await Promise.all([x.session.tick(), x.session.tick()]);
    expect(x.send).toHaveBeenCalledTimes(1);
    expect(x.send.mock.calls[0]?.[0]).toBe('new');
    await x.session.tick();
    expect(x.send).toHaveBeenCalledTimes(1);
    x.advance(15000);
    await x.session.tick();
    expect(x.send.mock.calls[1]?.[0]).toBe('later');
    x.advance(15000);
    await x.session.tick();
    expect(x.send).toHaveBeenCalledTimes(2);
  });

  it('stops on uncertainty and never retries within the session', async () => {
    const x = fixture();
    x.send.mockResolvedValueOnce('uncertain');
    x.rows.push(row('new', x.advance(1)));
    await x.session.tick();
    x.advance(30000);
    await x.session.tick();
    expect(x.send).toHaveBeenCalledTimes(1);
    expect(x.status).toHaveBeenLastCalledWith(false, expect.stringContaining('uncertain'));
  });

  it('aborts an in-flight request and prevents future sends on stop', async () => {
    const x = fixture();
    let captured: AbortSignal | undefined;
    let settle!: (outcome: ListenReceipt['outcome']) => void;
    x.send.mockImplementationOnce((_id, signal) => {
      captured = signal;
      return new Promise((resolve) => (settle = resolve));
    });
    x.rows.push(row('new', x.advance(1)));
    const pending = x.session.tick();
    await vi.waitFor(() => expect(captured).toBeDefined());
    x.session.stop();
    expect(captured?.aborted).toBe(true);
    settle('uncertain');
    await pending;
    x.advance(30000);
    await x.session.tick();
    expect(x.send).toHaveBeenCalledTimes(1);
  });

  it('ends idle authorization on permission loss and never resumes after regrant', async () => {
    let granted = true;
    const x = fixture(async () => {
      if (!granted) throw new Error('revoked');
    });
    granted = false;
    await x.session.tick();
    expect(x.status).toHaveBeenLastCalledWith(false, expect.stringContaining('permission'));
    granted = true;
    x.rows.push(row('new', x.advance(1)));
    await x.session.tick();
    expect(x.send).not.toHaveBeenCalled();
  });

  it('rechecks expiry after a delayed provider preflight', async () => {
    const x = fixture();
    let dispatched = false;
    x.send.mockImplementationOnce(async (_id, _signal, guard) => {
      x.advance(8 * 3600000);
      await guard();
      dispatched = true;
      return 'accepted';
    });
    x.rows.push(row('new', x.advance(1)));
    await x.session.tick();
    expect(dispatched).toBe(false);
    expect(x.status).toHaveBeenLastCalledWith(false, expect.any(String));
  });

  it('paces the next view attempt from the previous completion', async () => {
    const x = fixture();
    x.send.mockImplementationOnce(async (id) => {
      x.advance(20000);
      x.receipts.push({ id, account: 'alice', outcome: 'accepted', at: 120001 });
      return 'accepted';
    });
    x.rows.push(row('first', x.advance(1)), row('second', x.advance(1)));
    await x.session.tick();
    await x.session.tick();
    expect(x.send).toHaveBeenCalledTimes(1);
    x.advance(15000);
    await x.session.tick();
    expect(x.send).toHaveBeenCalledTimes(2);
    expect(x.send.mock.calls[1]?.[0]).toBe('second');
  });

  it('refuses a large backlog or expired authorization window', async () => {
    const x = fixture();
    for (let i = 0; i < 11; i++) x.rows.push(row(String(i), x.advance(1)));
    await x.session.tick();
    expect(x.send).not.toHaveBeenCalled();
    const y = fixture();
    y.rows.push(row('new', y.advance(8 * 3600000)));
    await y.session.tick();
    expect(y.send).not.toHaveBeenCalled();
  });
});
