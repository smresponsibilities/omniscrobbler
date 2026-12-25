import { describe, expect, it } from 'vitest';
import { backupFilenameStem } from './backup-filename';

describe('multipart backup download names', () => {
  it('uses a distinct manifest-safe stem for each export at the exact same instant', () => {
    const moment = new Date('2026-12-25T23:32:37Z');
    const stems = Array.from({ length: 16 }, () => backupFilenameStem(moment));
    expect(new Set(stems).size).toBe(stems.length);
    for (const stem of stems) {
      expect(stem).toMatch(/^omniscrobbler-backup-2026-12-25-[a-f0-9-]{36}$/);
      expect(stem + '-part-12345.json').toMatch(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}\.json$/);
      expect(stem + '-manifest.json').toMatch(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}\.json$/);
    }
  });
});
