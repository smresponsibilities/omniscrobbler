<script lang="ts">
import { onMount } from 'svelte';
import { browser } from 'wxt/browser';
import { isTrackingAllowed } from '../../core/site-registration';
import { originPattern } from '../../core/site-pattern';
import {
  customOrigin,
  customSelectorsValid,
  isLongformKind,
  matchingCustomRule,
  validCustomRule,
  type CustomVideoRule,
} from '../../core/custom-video';
import { loadCustomRules, removeCustomRule, saveCustomRule } from '../../core/custom-video-store';
let rows = $state<CustomVideoRule[]>([]);
let url = $state('');
let prefix = $state('/watch');
let title = $state('h1');
let player = $state('video');
let kind = $state<NonNullable<CustomVideoRule['kind']>>('movie');
let chapter = $state('.chapter-number');
let busy = $state(true);
let ready = $state(false);
let note = $state('');
let error = $state('');
let previewKey = $state('');
const rule = $derived({
  origin: customOrigin(url.trim()) ?? '',
  path: prefix.trim(),
  titleSelector: title.trim(),
  playerSelector: player.trim(),
  kind,
  ...(kind === 'manga' || kind === 'novel' ? { chapterSelector: chapter.trim() } : {}),
});
const fingerprint = $derived(JSON.stringify(rule));
onMount(async () => {
  try {
    rows = await loadCustomRules();
    ready = true;
  } catch {
    error = 'Unable to load custom connectors.';
  } finally {
    busy = false;
  }
});
function edit(item: CustomVideoRule) {
  if (busy || !ready) return;
  error = '';
  url = item.origin;
  prefix = item.path;
  title = item.titleSelector;
  player = item.playerSelector;
  kind = item.kind ?? 'movie';
  chapter = item.chapterSelector ?? '.chapter-number';
  previewKey = '';
  note = '';
}
async function preview() {
  if (busy || !ready) return;
  const current = { ...rule };
  const key = JSON.stringify(current);
  previewKey = '';
  error = '';
  note = '';
  if (!validCustomRule(current) || !customSelectorsValid(document, current)) {
    error =
      'Enter an exact HTTP(S) origin, path and valid CSS selectors. YouTube uses its dedicated connector.';
    return;
  }
  busy = true;
  try {
    const tabs = (await browser.tabs.query({ url: originPattern(current.origin) })).filter(
      (tab) => tab.id !== undefined && !!tab.url && !!matchingCustomRule(tab.url, [current]),
    );
    if (
      tabs.length !== 1 ||
      tabs[0]?.id === undefined ||
      !tabs[0].url ||
      !(await isTrackingAllowed(tabs[0].url))
    ) {
      error = 'Enable the site in Tracked sites, then open exactly one matching video page.';
      return;
    }
    const result = await browser.scripting.executeScript({
      target: { tabId: tabs[0].id },
      args: [current],
      func: (config: CustomVideoRule) => {
        const path = location.pathname;
        if (
          location.origin !== config.origin ||
          !(
            config.path === '/' ||
            path === config.path ||
            path.startsWith(config.path.endsWith('/') ? config.path : config.path + '/')
          )
        )
          return null;
        if (
          ['podcast', 'audiobook', 'article', 'pdf'].includes(config.kind ?? '') &&
          (path !== config.path || location.search || location.hash)
        )
          return null;
        const titles = document.querySelectorAll(config.titleSelector);
        const players = document.querySelectorAll(config.playerSelector);
        const found = players[0];
        const chapters = config.chapterSelector
          ? document.querySelectorAll(config.chapterSelector)
          : [];
        const chapterMatch = /^(?:(?:chapter|ch\.?|episode|ep\.?)\s*)?(\d+(?:\.\d+)?)$/i.exec(
          chapters[0]?.textContent?.trim() ?? '',
        );
        const number = Number(chapterMatch?.[1]);
        const reader = config.kind === 'novel' || config.kind === 'manga';
        const readerContent =
          reader &&
          found !== document.body &&
          found !== document.documentElement &&
          (config.kind === 'manga'
            ? !!found?.querySelector('img[src]')
            : (found?.textContent?.trim().length ?? 0) >= 80);
        const rect = found?.getBoundingClientRect();
        const visible = !!rect && rect.width > 0 && rect.height > 0;
        return {
          titles: titles.length,
          players: players.length,
          titlePresent: !!titles[0]?.textContent?.trim(),
          video: found?.tagName === 'VIDEO',
          audio: found?.tagName === 'AUDIO',
          pdf:
            !!found &&
            found !== document.body &&
            found !== document.documentElement &&
            !!found.querySelector('.page[data-page-number]'),
          article:
            found !== document.body &&
            found !== document.documentElement &&
            (found?.textContent?.trim().length ?? 0) >= 200,
          reader:
            readerContent &&
            chapters.length === 1 &&
            Number.isFinite(number) &&
            number > 0 &&
            number <= 100000,
          visible,
        };
      },
    });
    const found = result[0]?.result;
    if (key !== fingerprint) return;
    if (
      !found ||
      found.titles !== 1 ||
      found.players !== 1 ||
      !found.titlePresent ||
      (current.kind === 'movie'
        ? !found.video
        : current.kind === 'article'
          ? !found.article
          : current.kind === 'pdf'
            ? !found.pdf
            : isLongformKind(current.kind)
              ? !found.audio
              : !found.reader) ||
      (!isLongformKind(current.kind) || ['article', 'pdf'].includes(current.kind)
        ? !found.visible
        : false)
    ) {
      error =
        'Preview failed: require one title and one visible video or chapter surface with explicit chapter number.';
      return;
    }
    previewKey = key;
    note = 'Preview passed. Actual playback or reading evidence is checked separately.';
  } catch {
    error = 'Preview unavailable. Check the tab and permission, then retry.';
  } finally {
    busy = false;
  }
}
async function save() {
  if (busy || !ready || previewKey !== fingerprint || !validCustomRule(rule)) return;
  busy = true;
  error = '';
  try {
    if (!(await isTrackingAllowed(rule.origin))) {
      previewKey = '';
      note = '';
      error = 'Site access changed. Enable the site and preview again.';
      return;
    }
    await saveCustomRule({ ...rule });
    rows = await loadCustomRules();
    note = 'Local-only connector saved.';
    previewKey = '';
  } catch {
    error = 'Unable to save connector.';
  } finally {
    busy = false;
  }
}
async function remove(origin: string) {
  if (busy || !ready) return;
  busy = true;
  error = '';
  note = '';
  previewKey = '';
  try {
    await removeCustomRule(origin);
    rows = await loadCustomRules();
    note = 'Connector removed; normal site detection resumes.';
  } catch {
    error = 'Unable to remove connector.';
  } finally {
    busy = false;
  }
}
</script>

<details class="card">
  <summary>Custom video / reader connector wizard</summary>
  <p class="muted">
    For an already enabled website, define the page path, title selector and video or
    chapter-content selector. Test on an open tab before saving. One rule per exact origin. Custom
    captures remain local; no downloaded scripts, remote metadata requests or automatic provider
    deliveries. A matching rule replaces ordinary detection even when the selectors fail.
  </p>
  <label class="field"
    >Site origin <input
      type="url"
      bind:value={url}
      placeholder="https://example.com"
      disabled={busy || !ready}
    /></label
  >
  <label class="field"
    >Page path prefix <input
      bind:value={prefix}
      placeholder="/watch"
      disabled={busy || !ready}
      maxlength="500"
    /></label
  >
  <label class="field"
    >Title CSS selector <input
      bind:value={title}
      disabled={busy || !ready}
      maxlength="300"
    /></label
  >
  <label class="field"
    >Media type <select bind:value={kind} disabled={busy || !ready}
      ><option value="movie">Video</option><option value="manga">Manga chapter</option><option
        value="novel">Novel chapter</option
      ><option value="podcast">Podcast episode</option><option value="audiobook"
        >Audiobook part</option
      ><option value="article">Article</option><option value="pdf">Web PDF viewer</option></select
    ></label
  >
  {#if kind === 'manga' || kind === 'novel'}<label class="field"
      >Chapter number CSS selector <input
        bind:value={chapter}
        disabled={busy || !ready}
        maxlength="300"
      /></label
    >{/if}
  <label class="field"
    >Video, audio or reading-content CSS selector <input
      bind:value={player}
      disabled={busy || !ready}
      maxlength="300"
    /></label
  >
  {#if isLongformKind(kind)}<p class="muted">
      Use the exact individual item path, not a prefix. URLs with query strings or fragments are
      excluded. Audio must use an HTML audio element. Only foreground observations are stored,
      locally in Journal.
    </p>{/if}
  {#if kind === 'pdf'}<p class="muted">
      Select the exact web viewer container containing numbered .page[data-page-number] elements
      (PDF.js-style). Built-in PDF viewers and virtualized partial page lists are unsupported. No
      document text is collected.
    </p>{/if}
  <div class="split">
    <button disabled={busy || !ready} onclick={preview}>Preview on open tab</button><button
      class="primary"
      disabled={busy || !ready || previewKey !== fingerprint}
      onclick={save}>Save custom connector</button
    >
  </div>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if note}<p role="status">{note}</p>{/if}
  {#each rows as item (item.origin)}
    <p>{item.origin}{item.path} · {item.titleSelector} · {item.playerSelector}</p>
    <div class="split">
      <button disabled={busy || !ready} onclick={() => edit(item)}>Edit connector</button><button
        disabled={busy || !ready}
        onclick={() => remove(item.origin)}>Remove connector</button
      >
    </div>
  {/each}
</details>

<style>
p {
  overflow-wrap: anywhere;
}
</style>
