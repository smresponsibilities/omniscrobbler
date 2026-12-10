import { describe, expect, it } from 'vitest';
import { createPageAccessGate } from './page-access-gate';

const href = 'https://mangadex.org/chapter/example';

describe('page access gate', () => {
  it('fails closed until matching explicit tracking intent is available', () => {
    const gate = createPageAccessGate();
    expect(gate.allowed).toBe(false);
    expect(gate.update(undefined, href)).toBe(false);
    expect(gate.update(['https://other.example/*', 1], href)).toBe(false);
    expect(gate.update(['*://*.mangadex.org/*'], href)).toBe(true);
    expect(gate.accepts(gate.epoch)).toBe(true);
  });

  it('rejects outstanding heartbeat responses even after explicit restoration', () => {
    const gate = createPageAccessGate();
    gate.update(['https://mangadex.org/*'], href);
    const before = gate.epoch;
    expect(gate.update([], href)).toBe(true);
    expect(gate.accepts(before)).toBe(false);
    gate.update(['https://mangadex.org/*'], href);
    expect(gate.accepts(before)).toBe(false);
    expect(gate.accepts(gate.epoch)).toBe(true);
  });

  it('does not invalidate another authorized origin or identical intent', () => {
    const gate = createPageAccessGate();
    gate.update(['https://mangadex.org/*', 'https://other.example/*'], href);
    const before = gate.epoch;
    expect(gate.update(['https://mangadex.org/*'], href)).toBe(false);
    expect(gate.accepts(before)).toBe(true);
  });
});
