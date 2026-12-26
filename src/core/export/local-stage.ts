import { LedgerDatabase, readRequest } from '../ledger/database';
import type { ExportSink, StreamManifest } from './streaming-contract';
import { makeArchiveManifest } from '../hardening/archive-manifest';
import type { ArchiveManifest } from '../hardening/hardening-contract';
import {
  createScratchRegistry,
  SCRATCH_TTL,
  type OwnedScratch,
  type ScratchRegistry,
} from '../hardening/scratch';

const PART_BYTES = 8 * 1024 * 1024;

export interface StagedPart {
  readonly index: number;
  readonly filename: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly occurrenceCount?: number;
}

function hex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** A local, disk-backed staging area. Only one bounded part is assembled in memory. */
export class LocalExportStage implements ExportSink {
  private owned?: Promise<OwnedScratch>;
  private chained?: ArchiveManifest;
  private readonly registry: ScratchRegistry;
  private readonly registryDatabase?: LedgerDatabase;
  private readonly chunks: ArrayBuffer[] = [];
  private readonly parts: StagedPart[] = [];
  private bytes = 0;
  private completed?: StreamManifest;
  private closed = false;

  constructor(
    private readonly filename: string,
    private readonly mime: string,
    private readonly signal: AbortSignal,
    private readonly archive = false,
    registry?: ScratchRegistry,
  ) {
    if (registry) this.registry = registry;
    else {
      this.registryDatabase = new LedgerDatabase(indexedDB);
      this.registry = createScratchRegistry({
        database: this.registryDatabase,
        factory: indexedDB,
        now: Date.now,
        leaseMs: SCRATCH_TTL,
      });
    }
  }

  private async ownership(): Promise<OwnedScratch> {
    this.owned ??= this.registry.hold();
    return this.owned;
  }

  private check(): void {
    this.signal.throwIfAborted();
    if (this.closed || this.completed) throw new Error('Export stage is not writable');
  }

  async write(chunk: Uint8Array): Promise<void> {
    this.check();
    if (this.archive) throw new Error('Archive parts must be staged as complete files');
    let offset = 0;
    while (offset < chunk.byteLength) {
      const size = Math.min(PART_BYTES - this.bytes, chunk.byteLength - offset);
      this.chunks.push(Uint8Array.from(chunk.subarray(offset, offset + size)).buffer);
      this.bytes += size;
      offset += size;
      if (this.bytes === PART_BYTES) await this.flush();
    }
  }

  private async flush(): Promise<void> {
    if (!this.bytes) return;
    const blob = new Blob(this.chunks, { type: this.mime });
    await this.save(blob);
    this.chunks.length = 0;
    this.bytes = 0;
  }

  private async save(blob: Blob, occurrenceCount?: number): Promise<void> {
    this.check();
    const index = this.parts.length + 1;
    const sha256 = hex(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
    this.check();
    const filename = this.archive
      ? this.filename + '-part-' + index + '.json'
      : this.filename + '.part-' + index;
    const part: StagedPart = { index, filename, bytes: blob.size, sha256, occurrenceCount };
    const owned = await this.ownership();
    await owned.renew();
    await owned.database.transact(['meta'], 'readwrite', (tx, finish) => {
      this.check();
      tx.objectStore('meta').add({ key: String(index), blob });
      finish(undefined);
    });
    this.check();
    this.parts.push(part);
  }

  async writeArchivePart(blob: Blob, count: number): Promise<void> {
    if (!this.archive || blob.size > PART_BYTES) throw new Error('Invalid bounded archive part');
    await this.save(blob, count);
  }

  async prepare(): Promise<void> {
    this.check();
    await this.flush();
    if (this.archive) {
      const parts = this.parts.map((part) => {
        if (part.occurrenceCount === undefined) throw new Error('Missing archive count');
        return { ...part, occurrenceCount: part.occurrenceCount };
      });
      const count = parts.reduce((sum, part) => sum + part.occurrenceCount, 0);
      this.chained = await makeArchiveManifest(parts, count);
    }
    this.check();
  }

  async commit(manifest: StreamManifest): Promise<void> {
    this.check();
    if (this.bytes) throw new Error('Export stage has unprepared bytes');
    if (!this.archive && this.parts.length === 1) {
      const part = this.parts[0];
      if (part) this.parts[0] = { ...part, filename: this.filename };
    }
    if (this.archive && this.chained?.occurrenceCount !== manifest.occurrenceCount)
      throw new Error('Archive count changed before publication');
    this.completed = { ...manifest };
  }

  list(): readonly StagedPart[] {
    if (!this.completed || this.closed) throw new Error('Export has not completed');
    return this.parts.map((part) => ({ ...part }));
  }

  archiveManifest(): ArchiveManifest {
    if (!this.completed || this.closed || !this.chained) throw new Error('Archive not completed');
    return structuredClone(this.chained);
  }

  manifestFilename(): string {
    if (!this.completed || this.closed) throw new Error('Export has not completed');
    return this.archive ? this.filename + '-manifest.json' : 'omniscrobbler-export-manifest.json';
  }

  manifestFile(): Blob {
    if (!this.completed || this.closed) throw new Error('Export has not completed');
    return new Blob(
      [
        JSON.stringify(
          this.chained ?? {
            ...this.completed,
            format: 'ordered-byte-parts',
            parts: this.list(),
          },
          null,
          2,
        ),
      ],
      { type: 'application/json' },
    );
  }

  async part(index: number): Promise<Blob> {
    if (!this.completed || this.closed) throw new Error('Export has not completed');
    const owned = await this.ownership();
    await owned.renew();
    if (this.closed) throw new Error('Export no longer available');
    return owned.database.transact(['meta'], 'readonly', (tx, finish) => {
      readRequest(tx, tx.objectStore('meta').get(String(index)), (row) => {
        if (!(row?.blob instanceof Blob)) throw new Error('Missing staged export part');
        finish(row.blob as Blob);
      });
    });
  }

  async abort(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.chunks.length = 0;
    this.parts.length = 0;
    try {
      if (this.owned) await (await this.owned).dispose();
    } finally {
      this.registryDatabase?.close();
    }
  }
}
