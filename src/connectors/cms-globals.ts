/**
 * Typed access to the global objects a CMS theme puts on the page's own `window`.
 *
 * Three connectors (Madara, DooPlay, PsyPlay) read their theme's globals before falling back to
 * the DOM. Those globals are third-party JavaScript written by the theme's author, so they are
 * declared here as the shapes that are actually read, and the one cast that reaches into `window`
 * lives in a single commented place instead of being repeated at every call site as an `any` cast.
 * A typo in a property name is then a compile error rather than a theme silently failing to match.
 *
 * Every field is optional. Themes fork and drop any one of them, and a missing field has to fall
 * through to the DOM fallback instead of throwing.
 */

/** A story as the Madara theme stores it: plain text, or an object with a name. */
export type CmsStory = string | { name?: string; title?: string };

/** What a Madara theme publishes under `wp_manga`. */
export interface MadaraGlobal {
  hooks?: { hooks?: Record<string, CmsStory | undefined> };
  curent_story?: CmsStory;
  curent_chapter?: CmsStory;
}

/**
 * Metadata a DooPlay or PsyPlay style theme puts on one of its globals. The two themes read the
 * same field names, so one shape covers `doo_media` / `doo_player` / `doo_doclub` and their
 * `psy_*` equivalents.
 */
export interface CmsMedia {
  title?: string;
  name?: string;
  movie_title?: string;
  type?: string;
  post_type?: string;
  season_number?: string | number;
  episode_number?: string | number;
}

/**
 * The page's globals as the loose map `isMadaraTheme`, `isDooPlayTheme` and `isPsyPlayTheme`
 * probe. Reading the window through `Record<string, unknown>` is the one crossing from a typed
 * extension into untyped page script; everything past it is declared above.
 *
 * `globalThis.window` rather than `window`: outside a page (a test, a worker) the `window`
 * binding does not exist at all, and a ReferenceError thrown inside `read()` would take the whole
 * heartbeat down instead of falling back to the DOM.
 */
export function pageGlobals(): Record<string, unknown> {
  const page = (globalThis as { window?: unknown }).window;
  if (!page || typeof page !== 'object') return {};
  return page as Record<string, unknown>;
}

/** One named global off the page window, typed as `T`, or undefined when the theme publishes none. */
export function cmsGlobal<T>(name: string): T | undefined {
  return pageGlobals()[name] as T | undefined;
}
