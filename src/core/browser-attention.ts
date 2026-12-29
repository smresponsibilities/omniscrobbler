interface NativeTab {
  id?: number;
  windowId?: number;
  active?: boolean;
  audible?: boolean;
  mutedInfo?: { muted: boolean };
}

interface NativeWindow {
  id?: number;
  focused?: boolean;
  tabs?: readonly NativeTab[];
}

export function tabIsAudible(tab: NativeTab): boolean {
  return tab.audible === true && tab.mutedInfo?.muted !== true;
}

/** `tabs.Tab.active` means selected within one window, not foreground browser focus. */
export async function tabHasBrowserFocus(
  tab: NativeTab,
  readWindow: (windowId: number) => Promise<NativeWindow>,
): Promise<boolean> {
  const { id, windowId } = tab;
  if (tab.active !== true || id === undefined || windowId === undefined || id < 0 || windowId < 0)
    return false;
  try {
    const window = await readWindow(windowId);
    // Check the owning window and selected tab in the same native snapshot.
    return (
      window.id === windowId &&
      window.focused === true &&
      window.tabs?.some((candidate) => candidate.id === id && candidate.active === true) === true
    );
  } catch {
    return false;
  }
}
