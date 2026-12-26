<script lang="ts">
import { onMount } from 'svelte';
import {
  DEFAULT_TAB,
  OPTIONS_TABS,
  hashForTab,
  tabFromHash,
  type TabId,
} from '../../ui/navigation';
import { applyDocumentLocale, localeFromLanguage, translate } from '../../ui/i18n';
import Sites from './Sites.svelte';
import History from './History.svelte';
import Library from './Library.svelte';
import Learning from './Learning.svelte';
import Journal from './Journal.svelte';
import Stats from './Stats.svelte';
import Accounts from './Accounts.svelte';
import Preferences from './Preferences.svelte';

// The hash is the router: a reload, the back button, and a shared link all land on the
// same tab without any extra state to keep in sync.
let tab = $state<TabId>(tabFromHash(location.hash));
const locale = localeFromLanguage(
  typeof navigator === 'undefined' ? undefined : navigator.language,
);
const tabs = OPTIONS_TABS.map((item) => ({
  ...item,
  label: translate(locale, `tab.${item.id}` as Parameters<typeof translate>[1]),
}));

onMount(() => {
  applyDocumentLocale(locale);
  if (!location.hash) location.hash = hashForTab(DEFAULT_TAB);
  const onHashChange = () => (tab = tabFromHash(location.hash));
  window.addEventListener('hashchange', onHashChange);
  return () => window.removeEventListener('hashchange', onHashChange);
});
</script>

<div class="page">
  <a
    class="skip"
    href="#settings-content"
    onclick={(e) => {
      e.preventDefault();
      document.getElementById('settings-content')?.focus();
    }}>{translate(locale, 'skip.link')}</a
  >
  <header class="page-head">
    <h1>OmniScrobbler</h1>
  </header>

  <div class="shell">
    <nav class="rail" aria-label={translate(locale, 'tabs.label')}>
      {#each tabs as item (item.id)}
        <a
          href={hashForTab(item.id)}
          class:active={tab === item.id}
          aria-current={tab === item.id ? 'page' : undefined}
        >
          {item.label}
        </a>
      {/each}
    </nav>

    <main class="panel" id="settings-content" tabindex="-1">
      {#if tab === 'sites'}
        <Sites />
      {:else if tab === 'history'}
        <History />
      {:else if tab === 'library'}
        <Library />
      {:else if tab === 'learning'}
        <Learning />
      {:else if tab === 'journal'}
        <Journal />
      {:else if tab === 'stats'}
        <Stats />
      {:else if tab === 'accounts'}
        <Accounts />
      {:else}
        <Preferences />
      {/if}
    </main>
  </div>
</div>

<style>
.skip {
  position: absolute;
  top: -100px;
  inset-inline-start: 1rem;
  padding: 0.5rem;
  background: var(--surface);
  color: var(--text);
  z-index: 2;
}
.skip:focus {
  top: 0.5rem;
}
.rail a:focus-visible,
.skip:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.page {
  min-height: 100vh;
  padding: 1.25rem 1rem 3rem;
  background: var(--bg);
}

.page-head {
  max-width: 860px;
  margin: 0 auto 1rem;
}

.shell {
  max-width: 860px;
  margin: 0 auto;
}

/* Sidebar rail on desktop, horizontal pill strip under it. */
@media (min-width: 760px) {
  .shell {
    display: flex;
    align-items: flex-start;
    gap: 1.5rem;
  }

  .rail {
    width: 210px;
    flex: none;
    position: sticky;
    top: 1.25rem;
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    padding: 0.4rem;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: var(--specular);
  }

  .rail a {
    border-radius: 999px;
    padding: 0.45rem 0.9rem;
  }
}

.rail a {
  text-decoration: none;
  color: var(--muted);
  font-weight: 550;
  font-size: 0.85rem;
}

.rail a:hover {
  background: var(--surface-2);
  color: var(--text);
}

.rail a.active {
  background: var(--pill-bg);
  color: var(--pill-ink);
}

@media (max-width: 759px) {
  .rail {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
    margin-bottom: 1rem;
    padding-bottom: 0.5rem;
    border-bottom: 1px solid var(--border);
  }

  .rail a {
    border-radius: 999px;
    padding: 0.3rem 0.75rem;
    border: 1px solid var(--border);
  }
}

@media (forced-colors: active) {
  .rail a.active {
    border: 2px solid Highlight;
    color: LinkText;
    background: Canvas;
    font-weight: 700;
  }
}

.panel {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 1rem;
  min-width: 0;
}
</style>
