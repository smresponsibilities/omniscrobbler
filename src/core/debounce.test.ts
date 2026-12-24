import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { debounce } from './debounce';

describe('debounce', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('collapses a burst into one trailing call with the latest arguments', () => {
    const fn = vi.fn();
    const debounced = debounce(fn, 250);
    debounced('first');
    vi.advanceTimersByTime(100);
    debounced('second');
    vi.advanceTimersByTime(100);
    expect(fn).not.toHaveBeenCalled();
    expect(debounced.pending).toBe(true);
    vi.advanceTimersByTime(150);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith('second');
    expect(debounced.pending).toBe(false);
  });

  it('cancel drops the pending trailing call', () => {
    const fn = vi.fn();
    const debounced = debounce(fn, 250);
    debounced('dropped');
    expect(debounced.pending).toBe(true);
    debounced.cancel();
    expect(debounced.pending).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(fn).not.toHaveBeenCalled();
  });

  it('runs each window separately after the previous call fired', () => {
    const fn = vi.fn();
    const debounced = debounce(fn, 100);
    debounced('a');
    vi.advanceTimersByTime(100);
    debounced('b');
    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenNthCalledWith(1, 'a');
    expect(fn).toHaveBeenNthCalledWith(2, 'b');
  });

  it('rejects a negative or non-finite delay', () => {
    expect(() => debounce(() => {}, -1)).toThrow('Enter a valid debounce delay.');
    expect(() => debounce(() => {}, Number.NaN)).toThrow('Enter a valid debounce delay.');
  });
});
