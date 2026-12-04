import { describe, expect, it, vi } from 'vitest';
import { fakeStorage } from './fake-storage';

describe('serialized storage fake', () => {
  it('clones both boundaries and handles all get forms', async () => {
    const storage = fakeStorage();
    const original = { nested: { count: 1 } };
    await storage.local.set({ a: original, b: 2 });
    original.nested.count = 10;
    const result = await storage.local.get('a');
    expect(result.a).toEqual({ nested: { count: 1 } });
    (result.a as typeof original).nested.count = 20;
    expect(await storage.local.get(['a', 'missing'])).toEqual({ a: { nested: { count: 1 } } });
    expect(await storage.local.get({ a: null, missing: 3 })).toEqual({
      a: { nested: { count: 1 } },
      missing: 3,
    });
    expect(await storage.local.get(null)).toEqual(await storage.local.get());
  });

  it('rejects an uncloneable batch before changing any key', async () => {
    const storage = fakeStorage();
    await storage.local.set({ old: 1 });
    await expect(storage.local.set({ old: 2, bad: () => 0 })).rejects.toThrow();
    expect(await storage.local.get()).toEqual({ old: 1 });
  });

  it('emits changes by area and supports removal, clear and unsubscribe', async () => {
    const storage = fakeStorage();
    const listener = vi.fn();
    storage.onChanged.addListener(listener);
    await storage.local.set({ a: 1, b: 2 });
    expect(listener).toHaveBeenLastCalledWith({ a: { newValue: 1 }, b: { newValue: 2 } }, 'local');
    await storage.local.remove(['a', 'missing']);
    expect(listener).toHaveBeenLastCalledWith({ a: { oldValue: 1 } }, 'local');
    await storage.sync.set({ a: 3 });
    expect(listener).toHaveBeenLastCalledWith({ a: { newValue: 3 } }, 'sync');
    await storage.local.clear();
    expect(listener).toHaveBeenLastCalledWith({ b: { oldValue: 2 } }, 'local');
    storage.onChanged.removeListener(listener);
    await storage.sync.clear();
    expect(listener).toHaveBeenCalledTimes(4);
  });
});
