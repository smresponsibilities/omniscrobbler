import type { LedgerDatabase } from '../ledger/database';

export interface ScratchLease {
  readonly name: string;
  readonly epoch: number;
  readonly expiresAt: number;
}

export interface ArchivePart {
  readonly index: number;
  readonly filename: string;
  readonly bytes: number;
  readonly occurrenceCount: number;
  readonly sha256: string;
}

export interface ArchiveManifest {
  readonly schemaVersion: 2;
  readonly format: 'portable-backup-v2-chain';
  readonly occurrenceCount: number;
  readonly parts: readonly ArchivePart[];
  readonly chainSha256: string;
}

export interface ArchiveFile {
  readonly filename: string;
  readonly blob: Blob;
}

export interface StagedArchive {
  readonly manifest: ArchiveManifest;
  part(index: number): Promise<ArchiveFile>;
  dispose(): Promise<void>;
}

export interface RestoreSummary {
  readonly inserted: number;
  readonly existing: number;
}

export interface RestorePreview {
  readonly summary: {
    readonly parts: number;
    readonly newEntries: number;
    readonly existing: number;
  };
  commit(signal: AbortSignal): Promise<RestoreSummary>;
  dispose(): Promise<void>;
}

export type DestinationEvidence =
  | {
      readonly stage: 'preflight';
      readonly reason: 'consent' | 'permission' | 'disabled' | 'identity';
    }
  | { readonly stage: 'backoff'; readonly retryAt: number }
  | { readonly stage: 'account'; readonly reason: 'generation-mismatch' }
  | { readonly stage: 'http'; readonly statusClass: '2xx' | '3xx' | '4xx' | '5xx' }
  | { readonly stage: 'transport'; readonly reason: 'timeout' | 'network' | 'aborted' }
  | { readonly stage: 'settlement'; readonly outcome: 'ok' | 'failed' | 'uncertain' | 'paused' };

export interface DestinationTrace {
  readonly destinationId: string;
  readonly observedAt: number;
  readonly evidence: DestinationEvidence;
}

export interface DestinationInput extends DestinationTrace {
  readonly tabId: number;
  readonly documentId: string;
}

export interface HardeningDependencies {
  readonly database: LedgerDatabase;
  readonly factory: IDBFactory;
  readonly now: () => number;
  readonly leaseMs: number;
}

export interface HardeningEngine {
  acquireScratch(): Promise<ScratchLease>;
  renewScratch(lease: ScratchLease): Promise<ScratchLease | undefined>;
  releaseScratch(lease: ScratchLease): Promise<boolean>;
  sweepScratch(): Promise<readonly string[]>;
  exportArchive(signal: AbortSignal): Promise<StagedArchive>;
  previewArchiveRestore(
    manifest: ArchiveManifest,
    files: readonly ArchiveFile[],
    signal: AbortSignal,
  ): Promise<RestorePreview>;
  restoreArchive(
    manifest: ArchiveManifest,
    files: readonly ArchiveFile[],
    signal: AbortSignal,
  ): Promise<RestoreSummary>;
  beginDocument(tabId: number, documentId: string): Promise<void>;
  recordDestination(input: DestinationInput): Promise<boolean>;
  inspectDestination(tabId: number): Promise<readonly DestinationTrace[]>;
}

export interface HardeningImplementation {
  createHardeningEngine(dependencies: HardeningDependencies): HardeningEngine;
}
