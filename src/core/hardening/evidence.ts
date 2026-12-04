import type { DestinationEvidence } from './hardening-contract';

export type EvidenceSink = (evidence: DestinationEvidence) => Promise<void>;

export function projectEvidence(value: DestinationEvidence): DestinationEvidence | undefined {
  if (!value || typeof value !== 'object') return undefined;
  switch (value.stage) {
    case 'preflight':
      if (['consent', 'permission', 'disabled', 'identity'].includes(value.reason))
        return { stage: 'preflight', reason: value.reason };
      break;
    case 'backoff':
      if (Number.isSafeInteger(value.retryAt) && value.retryAt >= 0)
        return { stage: 'backoff', retryAt: value.retryAt };
      break;
    case 'account':
      if (value.reason === 'generation-mismatch') {
        return { stage: 'account', reason: value.reason };
      }
      break;
    case 'http':
      if (['2xx', '3xx', '4xx', '5xx'].includes(value.statusClass))
        return { stage: 'http', statusClass: value.statusClass };
      break;
    case 'transport':
      if (['timeout', 'network', 'aborted'].includes(value.reason))
        return { stage: 'transport', reason: value.reason };
      break;
    case 'settlement':
      if (['ok', 'failed', 'uncertain', 'paused'].includes(value.outcome))
        return { stage: 'settlement', outcome: value.outcome };
      break;
  }
  return undefined;
}

export async function emit(sink: EvidenceSink | undefined, evidence: DestinationEvidence) {
  try {
    await sink?.(evidence);
  } catch {
    // Diagnostic storage must never change delivery disposition.
  }
}
