import type { MediaKind } from '../../types';
import type { LedgerDatabase } from '../ledger/database';

export type StreamFormat = 'ndjson' | 'json' | 'csv';
export type DeliveryStatus = 'delivered' | 'uncertain' | 'failed' | 'pending';

export interface StreamFilter {
  readonly since?: number;
  readonly until?: number;
  readonly kinds?: readonly MediaKind[];
  readonly destinationId?: string;
  /** Only valid together with destinationId; never serialized into an export. */
  readonly accountId?: string;
}

export interface StreamOptions {
  readonly filter?: StreamFilter;
  /** Maximum occurrences per indexed page (1–1000). */
  readonly pageSize?: number;
  readonly signal?: AbortSignal;
}

export interface PortableDelivery {
  readonly destinationId: string;
  readonly status: DeliveryStatus;
  readonly outcomeAt?: number;
}

export interface PortableOccurrence {
  readonly id: string;
  readonly createdAt: number;
  readonly manualDate?: string;
  readonly kind: MediaKind;
  readonly title: string;
  readonly url?: string;
  readonly creator?: string;
  readonly season?: number;
  readonly episode?: number;
  readonly chapter?: number;
  readonly volume?: number;
  readonly progress: number;
  readonly startedOnly?: boolean;
  readonly deliveries: readonly PortableDelivery[];
}

export interface StreamManifest {
  readonly schemaVersion: 1;
  readonly occurrenceCount: number;
  readonly deliveryCount: number;
  readonly skippedMalformed: number;
}

export type StreamRecord =
  | { readonly type: 'occurrence'; readonly value: PortableOccurrence }
  | { readonly type: 'complete'; readonly manifest: StreamManifest };

/** Sink stages bytes locally; commit is the only publication boundary. */
export interface ExportSink {
  write(chunk: Uint8Array): Promise<void>;
  /** Flush staged bytes before the final ledger revision check. */
  prepare?(): Promise<void>;
  commit(manifest: StreamManifest): Promise<void>;
  abort(): Promise<void>;
}

export type DeliveryCounts = Readonly<Record<DeliveryStatus, number>>;

export interface ActivityBucket {
  readonly key: string;
  readonly count: number;
}

export interface AnalyticsOptions extends StreamOptions {
  readonly asOf: number;
  readonly days?: number;
  readonly weeks?: number;
  readonly months?: number;
  readonly topLimit?: number;
}

export interface StreamingAnalytics {
  readonly schemaVersion: 1;
  readonly totalOccurrences: number;
  readonly activeOccurrences: number;
  readonly byKind: Readonly<Record<MediaKind, number>>;
  readonly byDestination: Readonly<Record<string, DeliveryCounts>>;
  readonly daily: readonly ActivityBucket[];
  readonly weekly: readonly ActivityBucket[];
  readonly monthly: readonly ActivityBucket[];
  readonly currentStreak: number;
  readonly longestStreak: number;
  readonly topTitles: readonly { readonly title: string; readonly count: number }[];
  readonly skippedMalformed: number;
}

/** The implementation is deliberately absent at the red-first checkpoint. */
export interface StreamingImplementation {
  streamOccurrences(database: LedgerDatabase, options?: StreamOptions): AsyncIterable<StreamRecord>;
  exportHistory(
    database: LedgerDatabase,
    format: StreamFormat,
    sink: ExportSink,
    options?: StreamOptions,
  ): Promise<StreamManifest>;
  analyzeHistory(database: LedgerDatabase, options: AnalyticsOptions): Promise<StreamingAnalytics>;
}
