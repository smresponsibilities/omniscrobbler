import { describe, expect, it } from 'vitest';
import { bookTemplate } from './book-template';

describe('bookTemplate connector', () => {
  it('returns null when no book metadata is present', async () => {
    const result = await bookTemplate.read();
    expect(result).toBeNull();
  });

  it('has the expected connector id', () => {
    expect(bookTemplate.id).toBe('book-template');
  });
});
