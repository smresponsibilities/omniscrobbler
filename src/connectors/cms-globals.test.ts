import { afterEach, describe, expect, it } from 'vitest';
import { cmsGlobal, pageGlobals, type MadaraGlobal } from './cms-globals';

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
});

describe('pageGlobals', () => {
  it('reads the page window as the loose map the theme probe expects', () => {
    Object.assign(globalThis, { window: { wp_manga: { hooks: {} } } });
    expect(pageGlobals().wp_manga).toEqual({ hooks: {} });
  });

  it('is an empty map when there is no window at all', () => {
    expect(pageGlobals()).toEqual({});
  });
});

describe('cmsGlobal', () => {
  it('returns the declared global when the page carries it', () => {
    Object.assign(globalThis, { window: { wp_manga: { hooks: {} } } });
    const globals = cmsGlobal<MadaraGlobal>('wp_manga');
    expect(globals?.hooks).toEqual({});
  });

  it('returns undefined for a global the page does not have', () => {
    Object.assign(globalThis, { window: {} });
    expect(cmsGlobal<MadaraGlobal>('wp_manga')).toBeUndefined();
  });
});
