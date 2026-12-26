import { render } from 'svelte/server';
import { describe, expect, test } from 'vitest';
import History from './History.svelte';

describe('History first render', () => {
  test('announces a pending local read without presenting an empty library or zero count', () => {
    const { body } = render(History);

    expect(body).toMatch(/role="status"[^>]*>\s*Loading History/);
    expect(body).not.toContain('No scrobbles yet.');
    expect(body).not.toContain('0 entries');
    expect(body).not.toContain('0 total');
  });
});
