/**
 * The options page is one document with one section visible at a time. The hash is the
 * single source of truth for which section that is, so a reload or a shared link lands on
 * the same view and the back button works.
 */

export type TabId =
  'sites' | 'history' | 'library' | 'stats' | 'accounts' | 'preferences' | 'learning' | 'journal';

export interface OptionsTab {
  id: TabId;
  label: string;
}

// `as const` makes this a tuple, so `OPTIONS_TABS[0]` below is a known element rather than a
// possibly-undefined array access, and every tab id stays its literal type.
export const OPTIONS_TABS = [
  { id: 'sites', label: 'Sites' },
  { id: 'history', label: 'History' },
  { id: 'library', label: 'Library' },
  { id: 'learning', label: 'Learning' },
  { id: 'journal', label: 'Journal' },
  { id: 'stats', label: 'Stats' },
  { id: 'accounts', label: 'Accounts' },
  { id: 'preferences', label: 'Preferences' },
] as const satisfies readonly OptionsTab[];

export const DEFAULT_TAB: TabId = OPTIONS_TABS[0].id;

// Tabs that existed before the IA consolidation folded rules, AI and backup under
// Preferences. Old bookmarks and shared links must keep resolving instead of dead-ending.
const LEGACY_HASH: Record<string, TabId> = {
  rules: 'preferences',
  ai: 'preferences',
  backup: 'preferences',
};

/** Unknown, empty or malformed hashes land on the default tab instead of an empty page. */
export function tabFromHash(hash: string): TabId {
  const id = hash.replace(/^#/, '').replace(/\/+$/, '');
  if (OPTIONS_TABS.some((tab) => tab.id === id)) return id as TabId;
  const legacy = LEGACY_HASH[id];
  if (legacy) return legacy;
  return DEFAULT_TAB;
}

export function hashForTab(tab: TabId): string {
  return `#${tab}`;
}
