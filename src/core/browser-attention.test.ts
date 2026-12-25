import { describe, expect, it, vi } from 'vitest';
import { tabHasBrowserFocus, tabIsAudible } from './browser-attention';

const tab = { id: 12, active: true, windowId: 5 };
const selected = { id: 5, focused: true, tabs: [tab] };

describe('native selected-tab attention', () => {
  it('uses the exact owning window and current selected tab, not the sender snapshot alone', async () => {
    const lookup = vi.fn(async () => selected);
    expect(await tabHasBrowserFocus(tab, lookup)).toBe(true);
    expect(lookup).toHaveBeenCalledExactlyOnceWith(5);
    expect(await tabHasBrowserFocus(tab, async () => ({ ...selected, focused: false }))).toBe(
      false,
    );
    expect(await tabHasBrowserFocus(tab, async () => ({ ...selected, id: 9 }))).toBe(false);
    expect(
      await tabHasBrowserFocus(tab, async () => ({
        ...selected,
        tabs: [{ id: 13, active: true }],
      })),
    ).toBe(false);
    expect(
      await tabHasBrowserFocus(tab, async () => ({
        ...selected,
        tabs: [{ id: 12, active: false }],
      })),
    ).toBe(false);
  });

  it('fails closed on an inactive/missing tab or a denied native window lookup', async () => {
    const resolve = vi.fn(async () => selected);
    expect(await tabHasBrowserFocus({ ...tab, active: false }, resolve)).toBe(false);
    expect(await tabHasBrowserFocus({ ...tab, windowId: -1 }, resolve)).toBe(false);
    expect(await tabHasBrowserFocus({ ...tab, id: undefined }, resolve)).toBe(false);
    expect(resolve).not.toHaveBeenCalled();
    expect(
      await tabHasBrowserFocus(tab, async () => {
        throw new Error('closed');
      }),
    ).toBe(false);
  });

  it.each([
    [{ audible: true }, true],
    [{ audible: true, mutedInfo: { muted: false } }, true],
    [{ audible: true, mutedInfo: { muted: true } }, false],
    [{ audible: false, mutedInfo: { muted: false } }, false],
    [{}, false],
  ])('classifies output audibility independently of window focus: %j', (candidate, expected) => {
    expect(tabIsAudible(candidate)).toBe(expected);
  });
});
