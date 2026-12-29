import { generateOccurrenceId } from '../id';
import { readRequest } from '../ledger/database';
import type {
  Arbitration,
  ArbitrationImplementation,
  Decision,
  Observation,
  Suppression,
} from './arbitration-contract';

const KEY = 'cs-109:arbitration';
const LEASE = 30_000;
const QUIET = 2_000;
const TTL = 24 * 60 * 60 * 1000;

interface Session {
  observation: Observation;
  occurrenceId: string;
  committed: boolean;
  superseded: string[];
  pending?: { unit: number; at: number };
  attentionInterruptedAt?: number;
}

interface Journal {
  key: string;
  sessions: Session[];
  primaryTab?: number;
  contender?: { tabId: number; canonicalKey: string; since: number };
}

function priority(input: Observation): number {
  if (!input.playing || input.preview) return 0;
  return input.pip ? 4 : input.audible ? 3 : input.focused ? 2 : 1;
}

function valid(input: Observation): boolean {
  return (
    Number.isSafeInteger(input.tabId) &&
    input.tabId >= 0 &&
    Number.isSafeInteger(input.observedAt) &&
    input.observedAt >= 0 &&
    Number.isFinite(input.progress) &&
    input.progress >= 0 &&
    input.progress <= 1 &&
    typeof input.canonicalKey === 'string' &&
    input.canonicalKey.length > 0 &&
    input.canonicalKey.length <= 8192 &&
    typeof input.documentId === 'string' &&
    input.documentId.length > 0 &&
    input.documentId.length <= 256 &&
    ['video', 'reading'].includes(input.kind) &&
    [input.audible, input.focused, input.pip, input.playing, input.preview].every(
      (value) => typeof value === 'boolean',
    ) &&
    (input.unit === undefined || (Number.isFinite(input.unit) && input.unit >= 0))
  );
}

export const createArbitration: ArbitrationImplementation['createArbitration'] = (
  deps,
): Arbitration => {
  function change<T>(now: number, fn: (journal: Journal) => T): Promise<T> {
    return deps.database.transact(['meta'], 'readwrite', (tx, finish) => {
      const store = tx.objectStore('meta');
      readRequest(tx, store.get(KEY), (raw: Journal | undefined) => {
        const data = raw ?? { key: KEY, sessions: [] };
        data.sessions = data.sessions.filter((row) => now - row.observation.observedAt <= TTL);
        const result = fn(data);
        data.sessions.sort((a, b) => b.observation.observedAt - a.observation.observedAt);
        data.sessions = data.sessions.slice(0, 128);
        store.put(data);
        finish(result);
      });
    });
  }

  async function observe(input: Observation, audibleTabs?: readonly number[]): Promise<Decision> {
    if (!valid(input)) return { commit: false, reason: 'stale' };
    const result = await change(input.observedAt, (data): Decision => {
      const primary = data.sessions.find((row) => row.observation.tabId === data.primaryTab);
      const prior = data.sessions.find((row) => row.observation.tabId === input.tabId);
      const reject = (reason: Suppression): Decision => ({
        commit: false,
        primaryTab: data.primaryTab,
        occurrenceId: prior?.occurrenceId,
        reason,
      });
      if (
        prior &&
        (input.observedAt < prior.observation.observedAt ||
          input.observedAt < (prior.attentionInterruptedAt ?? 0) ||
          prior.superseded.includes(input.documentId))
      )
        return reject('stale');
      if (input.preview) return reject('preview');
      if (!input.focused && (input.kind === 'reading' || (!input.audible && !input.pip))) {
        // Reading has no background audio or PiP exception. An unfocused silent video
        // cannot advance either. Keep only an attention break for an existing occurrence.
        if (
          prior?.observation.kind === input.kind &&
          prior.observation.canonicalKey === input.canonicalKey &&
          (input.kind === 'video' || prior.observation.documentId === input.documentId)
        ) {
          prior.attentionInterruptedAt = Math.max(
            prior.attentionInterruptedAt ?? 0,
            input.observedAt,
          );
          if (input.kind === 'reading') {
            delete prior.pending;
            prior.observation = { ...prior.observation, focused: false, playing: false };
          }
        }
        if (data.contender?.tabId === input.tabId) delete data.contender;
        return reject('background');
      }
      // The native audio indicator can change between content-script samples.
      // Refresh only the known primary's audio priority, never elect an unrelated tab.
      const nativePrimaryAudio =
        primary !== undefined && audibleTabs?.includes(primary.observation.tabId) === true;
      const primaryPriority = primary
        ? Math.max(priority(primary.observation), nativePrimaryAudio ? 3 : 0)
        : 0;
      const livePrimary =
        primary &&
        input.observedAt - primary.observation.observedAt <= LEASE &&
        primaryPriority >= 3;
      if (
        livePrimary &&
        primary.observation.tabId !== input.tabId &&
        priority(input) < primaryPriority
      )
        return reject('background');
      // A newly focused silent player must establish stable focus before displacing an
      // existing active video. Native audible flags can lag a tab switch on either browser.
      // A solitary player, audible takeover or PiP does not incur this debounce.
      if (
        primary &&
        primary.observation.kind === 'video' &&
        input.kind === 'video' &&
        primary.observation.tabId !== input.tabId &&
        primary.observation.playing &&
        input.observedAt - primary.observation.observedAt <= LEASE &&
        input.playing &&
        !input.audible &&
        !input.pip
      ) {
        const contender = data.contender;
        if (contender?.tabId !== input.tabId || contender.canonicalKey !== input.canonicalKey) {
          data.contender = {
            tabId: input.tabId,
            canonicalKey: input.canonicalKey,
            since: input.observedAt,
          };
          return reject('background');
        }
        if (input.observedAt - contender.since < QUIET) return reject('background');
      }
      // Two simultaneously active tabs of the same known source item are not two watches.
      // Keep the existing owner during the lease; a later independent watch is still possible.
      if (
        input.canonicalKey.startsWith('source:') &&
        !input.explicitReplay &&
        data.sessions.some(
          (row) =>
            row.observation.tabId !== input.tabId &&
            row.observation.canonicalKey === input.canonicalKey &&
            row.observation.playing &&
            input.observedAt >= row.observation.observedAt &&
            input.observedAt - row.observation.observedAt <= LEASE,
        )
      ) {
        return reject('background');
      }
      if (input.playing) {
        if (data.primaryTab !== input.tabId) delete data.contender;
        data.primaryTab = input.tabId;
      }
      const same =
        prior &&
        prior.observation.canonicalKey === input.canonicalKey &&
        prior.observation.kind === input.kind;
      const replay =
        same && prior.committed && input.explicitReplay === true && input.progress <= 0.1;
      const session: Session =
        same && !replay
          ? prior
          : {
              observation: input,
              occurrenceId: generateOccurrenceId(input.observedAt),
              committed: false,
              superseded: [],
            };
      if (prior && prior.observation.documentId !== input.documentId) {
        session.superseded = [...prior.superseded, prior.observation.documentId].slice(-32);
      }
      const scrub =
        same && !replay && session.committed && input.progress < prior.observation.progress;
      session.observation = input;
      data.sessions = data.sessions.filter((row) => row.observation.tabId !== input.tabId);
      data.sessions.push(session);
      const decision = {
        primaryTab: data.primaryTab,
        occurrenceId: session.occurrenceId,
        ...(session.attentionInterruptedAt !== undefined
          ? { attentionInterruptedAt: session.attentionInterruptedAt }
          : {}),
      };
      if (scrub) return { ...decision, commit: false, reason: 'scrub-back' };
      if (!input.playing) return { ...decision, commit: false };
      if (input.kind === 'reading' && input.unit !== undefined) {
        if (session.pending?.unit !== input.unit) {
          session.pending = { unit: input.unit, at: input.observedAt };
        }
        const readingReady = input.observedAt - session.pending.at >= QUIET;
        return { ...decision, commit: false, reason: 'debounce', readingReady };
      }
      const commit = !session.committed && input.progress >= 0.9;
      if (commit) session.committed = true;
      return { ...decision, commit };
    });
    if (result.reason) deps.diagnostic(result.reason);
    return result;
  }

  function flush(now: number): Promise<readonly Decision[]> {
    return change(now, (data) => {
      const decisions: Decision[] = [];
      for (const row of data.sessions) {
        const pending = row.pending;
        if (!pending || now - pending.at < QUIET) continue;
        delete row.pending;
        if (row.committed || !row.observation.playing || row.observation.progress < 0.9) continue;
        row.committed = true;
        decisions.push({ occurrenceId: row.occurrenceId, unit: pending.unit, commit: true });
      }
      return decisions;
    });
  }

  return { observe, flush };
};
