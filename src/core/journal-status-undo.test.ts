import { describe, expect, it } from 'vitest';
import { addWork, journal, setWorkStatus, setWorkStatusReversible } from './journal';

describe('reversible work status change', () => {
  const fields = {
    title: 'Work',
    category: 'film' as const,
    creator: '',
    edition: '',
    status: 'planned' as const,
    note: '',
  };
  it('changes status and restores the prior one', () => {
    const data = addWork(journal(undefined), fields);
    const id = data.works[0]!.id;
    const result = setWorkStatusReversible(data, id, 'wishlist');
    expect(result.previous).toBe('planned');
    expect(result.data.works[0]!.status).toBe('wishlist');
    expect(setWorkStatus(result.data, id, result.previous!)).toEqual(data);
  });
  it('rejects unknown statuses and missing works', () => {
    const data = addWork(journal(undefined), fields);
    const id = data.works[0]!.id;
    expect(() => setWorkStatus(data, id, 'unknown' as 'planned')).toThrow();
    expect(() => setWorkStatus(data, 'missing', 'active')).toThrow();
  });
});
