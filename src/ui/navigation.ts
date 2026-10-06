/**
 * The options page is one document with one section visible at a time. The hash is the
 * single source of truth for which section that is, so a reload or a shared link lands on
 * the same view and the back button works.
 */

export type TabId = 'sites' | 'accounts' | 'rules' | 'history' | 'stats' | 'backup' | 'ai';

export interface OptionsTab {
  id: TabId;
  label: string;
}

// `as const` makes this a tuple, so `OPTIONS_TABS[0]` below is a known element rather than a
// possibly-undefined array access, and every tab id stays its literal type.
export const OPTIONS_TABS = [
  { id: 'sites', label: 'Sites' },
  { id: 'accounts', label: 'Accounts' },
  { id: 'rules', label: 'Rules' },
  { id: 'history', label: 'History' },
  { id: 'stats', label: 'Stats' },
  { id: 'ai', label: 'AI match' },
  { id: 'backup', label: 'Backup' },
] as const satisfies readonly OptionsTab[];

export const DEFAULT_TAB: TabId = OPTIONS_TABS[0].id;

/** Unknown, empty or malformed hashes land on the default tab instead of an empty page. */
export function tabFromHash(hash: string): TabId {
  const id = hash.replace(/^#/, '').replace(/\/+$/, '');
  return OPTIONS_TABS.some((tab) => tab.id === id) ? (id as TabId) : DEFAULT_TAB;
}

export function hashForTab(tab: TabId): string {
  return `#${tab}`;
}
