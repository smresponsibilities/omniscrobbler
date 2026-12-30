<script lang="ts">
import { onMount } from 'svelte';
import { browser } from 'wxt/browser';
import { isTrackingAllowed } from '../../core/site-registration';
import { originPattern } from '../../core/site-pattern';
import {
  FALLBACK_AUDIO_KIND,
  FALLBACK_AUDIO_PLAYER,
  FALLBACK_AUDIO_TITLE,
  inspectFallbackAudio,
  isLocalFallbackKind,
} from '../../core/fallback-audio';
import {
  inspectStructuredLocalFallback,
  isStructuredFallbackKind,
  STRUCTURED_READING_KIND,
  STRUCTURED_VIDEO_KIND,
} from '../../core/structured-local-fallback';
import {
  customOrigin,
  customSelectorsValid,
  isLongformKind,
  matchingCustomRule,
  validCustomRule,
  usesOpenAudioRoot,
  type CustomVideoRule,
} from '../../core/custom-video';
import {
  connectorFixture,
  previewConnector,
  type ConnectorPreview,
} from '../../core/connector-wizard';
import { effectiveRuleSnapshot } from '../../core/rules-editor';
import {
  CustomRuleConflict,
  customRuleRevision,
  loadCustomRules,
  removeCustomRule,
  saveCustomRule,
} from '../../core/custom-video-store';
let rows = $state<CustomVideoRule[]>([]);
let url = $state('');
let prefix = $state('/watch');
let title = $state('h1');
let player = $state('video');
type EditableKind = Exclude<
  NonNullable<CustomVideoRule['kind']>,
  'audio-shadow' | 'podcast-shadow'
>;
let kind = $state<EditableKind>('movie');
let chapter = $state('.chapter-number');
let shadowHost = $state('');
let version = $state(1);
let busy = $state(true);
let ready = $state(false);
let note = $state('');
let error = $state('');
let previewKey = $state('');
let previewRevision: string | null = null;
let previewSample = $state<ConnectorPreview | null>(null);
const rule = $derived<CustomVideoRule>({
  origin: customOrigin(url.trim()) ?? '',
  path: prefix.trim(),
  titleSelector:
    kind === FALLBACK_AUDIO_KIND
      ? FALLBACK_AUDIO_TITLE
      : isStructuredFallbackKind(kind)
        ? 'script[type="application/ld+json"]'
        : title.trim(),
  playerSelector:
    kind === FALLBACK_AUDIO_KIND
      ? FALLBACK_AUDIO_PLAYER
      : kind === STRUCTURED_READING_KIND
        ? 'article'
        : kind === STRUCTURED_VIDEO_KIND
          ? 'video[controls]'
          : player.trim(),
  kind: (kind === 'audio' || kind === 'podcast') && shadowHost.trim() ? `${kind}-shadow` : kind,
  version,
  ...(kind === 'manga' || kind === 'novel' ? { chapterSelector: chapter.trim() } : {}),
  ...((kind === 'audio' || kind === 'podcast') && shadowHost.trim()
    ? { shadowHostSelector: shadowHost.trim() }
    : {}),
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
  kind =
    item.kind === 'audio-shadow'
      ? 'audio'
      : item.kind === 'podcast-shadow'
        ? 'podcast'
        : (item.kind ?? 'movie');
  chapter = item.chapterSelector ?? '.chapter-number';
  shadowHost = item.shadowHostSelector ?? '';
  version = item.version ?? 1;
  previewKey = '';
  previewSample = null;
  note = '';
}
async function preview() {
  if (busy || !ready) return;
  const current = { ...rule };
  const key = JSON.stringify(current);
  const existing = rows.find((item) => item.origin === current.origin);
  const revision = customRuleRevision(existing);
  previewKey = '';
  previewSample = null;
  error = '';
  note = '';
  if (isLocalFallbackKind(current.kind) && existing && !isLocalFallbackKind(existing.kind)) {
    error = 'A local fallback does not replace your existing custom connector.';
    return;
  }
  if (!validCustomRule(current) || !customSelectorsValid(document, current)) {
    error = isLocalFallbackKind(current.kind)
      ? 'Use the exact item path of an enabled site without a dedicated connector.'
      : 'Enter an exact HTTP(S) origin, a literal path or one trailing /* pattern, and valid CSS selectors. YouTube uses its dedicated connector.';
    return;
  }
  busy = true;
  try {
    const originTabs = (await browser.tabs.query({ url: originPattern(current.origin) })).filter(
      (tab) => !tab.incognito && tab.id !== undefined && !!tab.url,
    );
    const tabs = originTabs.filter((tab) => !!tab.url && !!matchingCustomRule(tab.url, [current]));
    if (!tabs.length && originTabs.length) {
      error = 'Path pattern matched no open page on this origin. Check the pattern or open one.';
      return;
    }
    if (
      tabs.length !== 1 ||
      tabs[0]?.id === undefined ||
      !tabs[0].url ||
      !(await isTrackingAllowed(tabs[0].url, isLocalFallbackKind(current.kind)))
    ) {
      error = isLocalFallbackKind(current.kind)
        ? 'Enable this exact HTTP(S) site in Tracked sites, then open exactly one matching page.'
        : 'Enable the site in Tracked sites, then open exactly one matching page.';
      return;
    }
    if (isStructuredFallbackKind(current.kind)) {
      const [result] = await browser.scripting.executeScript({
        target: { tabId: tabs[0].id },
        args: [current.origin, current.path, current.kind],
        func: inspectStructuredLocalFallback,
      });
      if (key !== fingerprint) return;
      const found = result?.result;
      if (!found) {
        error =
          'Preview needs one visible media surface and matching Schema.org metadata for this exact page.';
        return;
      }
      previewKey = key;
      previewRevision = revision;
      previewSample = { rawTitle: found.rawTitle, cleanedTitle: found.rawTitle };
      note =
        'Preview passed. An existing connector still takes precedence; observations stay in Journal.';
      return;
    }
    if (isLocalFallbackKind(current.kind)) {
      const [result] = await browser.scripting.executeScript({
        target: { tabId: tabs[0].id },
        args: [current.origin, current.path],
        func: inspectFallbackAudio,
      });
      if (key !== fingerprint) return;
      const found = result?.result;
      if (!found) {
        error =
          'Audio fallback needs one heading and one loaded, visible HTML audio control. No autoplay or looping.';
        return;
      }
      previewKey = key;
      previewRevision = revision;
      previewSample = { rawTitle: found.rawTitle, cleanedTitle: found.rawTitle };
      note =
        'Preview passed. Journal records foreground playback only when no existing connector applies.';
      return;
    }
    const result = await browser.scripting.executeScript({
      target: { tabId: tabs[0].id },
      args: [current],
      func: (config: CustomVideoRule) => {
        const path = location.pathname;
        const base = config.path.endsWith('/*') ? config.path.slice(0, -2) : config.path;
        const pathAllowed =
          config.path === '/' ||
          (config.path.endsWith('/*')
            ? path === base || path.startsWith(base + '/')
            : path === config.path ||
              path.startsWith(config.path.endsWith('/') ? config.path : config.path + '/'));
        if (location.origin !== config.origin || !pathAllowed) return null;
        if (
          [
            'audio',
            'audio-shadow',
            'podcast',
            'podcast-shadow',
            'audiobook',
            'article',
            'pdf',
          ].includes(config.kind ?? '') &&
          (path !== config.path || location.search || location.hash)
        )
          return null;
        // This function runs in the authorized tab, so it cannot close over imported
        // helpers. Mirror the capture reader: one explicitly selected open root only.
        let root: Document | ShadowRoot = document;
        const needsOpenRoot = config.kind === 'audio-shadow' || config.kind === 'podcast-shadow';
        if (needsOpenRoot) {
          if (!config.shadowHostSelector) return null;
          const hosts = document.querySelectorAll(config.shadowHostSelector);
          const host = hosts[0];
          if (hosts.length !== 1 || !host?.isConnected || host.shadowRoot?.mode !== 'open')
            return null;
          root = host.shadowRoot;
        }
        const titles = root.querySelectorAll(config.titleSelector);
        const players = root.querySelectorAll(config.playerSelector);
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
        const style = found && getComputedStyle(found);
        const visible =
          !!rect &&
          rect.width > 0 &&
          rect.height > 0 &&
          style?.visibility === 'visible' &&
          style?.opacity !== '0' &&
          style?.contentVisibility !== 'hidden' &&
          !found?.closest('[hidden], [aria-hidden="true"]') &&
          found?.checkVisibility?.({
            opacityProperty: true,
            visibilityProperty: true,
            contentVisibilityAuto: true,
          }) !== false;
        const localAudio = config.kind === 'audio' || needsOpenRoot;
        const audioSource =
          found instanceof HTMLAudioElement && localAudio && found.currentSrc
            ? URL.parse(found.currentSrc)
            : null;
        return {
          titles: titles.length,
          players: players.length,
          titlePresent: !!titles[0]?.textContent?.trim(),
          titleText: titles[0]?.textContent?.trim() ?? '',
          chapterText: chapters[0]?.textContent?.trim() ?? '',
          video: found?.tagName === 'VIDEO',
          audio:
            found instanceof HTMLAudioElement &&
            (!localAudio ||
              (found.isConnected &&
                found.mediaKeys === null &&
                !!audioSource &&
                (audioSource.protocol === 'http:' || audioSource.protocol === 'https:') &&
                !audioSource.username &&
                !audioSource.password)),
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
        current.kind === 'audio' || usesOpenAudioRoot(current.kind)
          ? 'Preview needs one title and a loaded HTML audio player with a regular HTTP(S) source.'
          : current.kind === 'podcast' || current.kind === 'audiobook'
            ? 'Preview needs one title and a loaded HTML audio player.'
            : 'Preview failed: require one title and the selected media surface.';
      return;
    }
    const cleanup = await effectiveRuleSnapshot();
    if (key !== fingerprint) return;
    const sample = previewConnector(
      current,
      { rawTitle: found.titleText, chapterText: found.chapterText, url: tabs[0].url },
      cleanup.rules,
    );
    if (!sample) {
      error = 'Preview failed: the cleaned title or chapter could not be extracted.';
      return;
    }
    previewKey = key;
    previewRevision = revision;
    previewSample = sample;
    note = 'Preview passed. Actual playback or reading evidence is checked separately.';
  } catch {
    error = 'Preview unavailable. Check the tab and permission, then retry.';
  } finally {
    busy = false;
  }
}
async function save() {
  if (busy || !ready || previewKey !== fingerprint || !previewSample || !validCustomRule(rule))
    return;
  const current = { ...rule };
  const revision = previewRevision;
  busy = true;
  error = '';
  try {
    if (!(await isTrackingAllowed(current.origin, isLocalFallbackKind(current.kind)))) {
      previewKey = '';
      previewSample = null;
      note = '';
      error = 'Site access changed. Enable the site and preview again.';
      return;
    }
    const saved = await saveCustomRule(current, revision);
    version = saved.version ?? version;
    rows = await loadCustomRules();
    note = 'Local-only connector saved (version ' + (saved.version ?? 1) + ').';
    previewKey = '';
    previewSample = null;
  } catch (cause) {
    if (cause instanceof CustomRuleConflict) await showConflict();
    else error = 'Unable to save connector.';
  } finally {
    busy = false;
  }
}
function downloadFixture() {
  if (!ready || previewKey !== fingerprint || !previewSample) return;
  try {
    const text = connectorFixture(rule, previewSample);
    const fixtureUrl = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = fixtureUrl;
    link.download =
      'connector-fixture-' + new URL(rule.origin).hostname + '-v' + (rule.version ?? 1) + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(fixtureUrl), 60_000);
    note = 'Safe connector fixture exported.';
  } catch {
    error = 'Unable to export connector fixture.';
  }
}
async function showConflict() {
  previewKey = '';
  previewSample = null;
  note = '';
  try {
    rows = await loadCustomRules();
    error =
      'Connector changed in another tab. Your draft is still here. Review the saved rule and preview again before saving.';
  } catch {
    ready = false;
    error =
      'Connector changed in another tab. Your draft is still here, but the saved rule could not be loaded.';
  }
}
async function remove(item: CustomVideoRule) {
  if (busy || !ready) return;
  busy = true;
  error = '';
  note = '';
  previewKey = '';
  previewSample = null;
  try {
    const revision = customRuleRevision(item);
    if (revision === null) return;
    await removeCustomRule(item.origin, revision);
    rows = await loadCustomRules();
    note = 'Connector removed; normal site detection resumes.';
  } catch (cause) {
    if (cause instanceof CustomRuleConflict) await showConflict();
    else error = 'Unable to remove connector.';
  } finally {
    busy = false;
  }
}
</script>

<details class="card">
  <summary>Custom video / reader connector wizard</summary>
  <p class="muted">
    For an already enabled website, define a page path pattern, title selector and video or
    chapter-content selector. Test on one open matching tab, review the cleaned title and chapter or
    episode, then save a versioned local connector and export a safe fixture. One rule per exact
    origin. Patterns that match no open page are refused. Custom captures remain local; no
    downloaded scripts, remote metadata requests or automatic provider deliveries. A manual selector
    rule replaces ordinary detection even when its selectors fail. A fallback never takes precedence
    over an existing result.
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
    >Page path pattern <input
      bind:value={prefix}
      placeholder="/watch or /watch/*"
      disabled={busy || !ready}
      maxlength="500"
    /></label
  >
  <p class="muted">
    Use a literal path or prefix such as /watch, or one trailing wildcard such as /watch/*. Longform
    kinds use the exact item path.
  </p>
  {#if !isLocalFallbackKind(kind)}<label class="field"
      >Title CSS selector <input
        bind:value={title}
        disabled={busy || !ready}
        maxlength="300"
      /></label
    >{/if}
  <label class="field"
    >Media type <select bind:value={kind} disabled={busy || !ready}
      ><option value="movie">Video</option><option value="manga">Manga chapter</option><option
        value="novel">Novel chapter</option
      ><option value="audio">Audio (local only)</option><option value={FALLBACK_AUDIO_KIND}
        >Audio fallback (Journal only)</option
      ><option value={STRUCTURED_READING_KIND}>Structured reading fallback (Journal only)</option
      ><option value={STRUCTURED_VIDEO_KIND}>Structured video fallback (Journal only)</option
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
  {#if !isLocalFallbackKind(kind)}<label class="field"
      >Video, audio or reading-content CSS selector <input
        bind:value={player}
        disabled={busy || !ready}
        maxlength="300"
      /></label
    >
  {/if}
  {#if kind === FALLBACK_AUDIO_KIND}<p class="muted">
      Uses the single visible native audio control and heading on this exact page after you preview
      and save. It never overrides a built-in or saved custom connector, does not use private tabs,
      and never sends playback to a provider. Revoking the tracked site removes this rule.
    </p>{/if}
  {#if isStructuredFallbackKind(kind)}<p class="muted">
      Uses one visible article or native video and exact-page Schema.org metadata. Preview this page
      before saving; working built-in connectors and saved custom connectors still take precedence.
      Observations stay in Journal. Revoking the site removes this rule.
    </p>{/if}
  {#if isLongformKind(kind)}<p class="muted">
      Use the exact individual item path, not a prefix. URLs with query strings or fragments are
      excluded. Audio must use an HTML audio element. Only foreground observations are stored,
      locally in Journal.
    </p>{/if}
  {#if kind === 'audio' || kind === 'podcast'}
    <label class="field">
      Open shadow host CSS selector (optional)
      <input
        bind:value={shadowHost}
        placeholder="#audio-player"
        disabled={busy || !ready}
        maxlength="300"
      />
    </label>
    <p class="muted">
      Enter one open shadow host if it contains both the title and audio player. Leave it blank for
      regular page elements. Closed roots, detached players and protected media are not used. Audio
      or podcast progress is recorded only during live foreground playback on this exact page.
    </p>
  {/if}
  {#if kind === 'pdf'}<p class="muted">
      Select the exact web viewer container containing numbered .page[data-page-number] elements
      (PDF.js-style). Built-in PDF viewers and virtualized partial page lists are unsupported. No
      document text is collected.
    </p>{/if}
  <div class="split">
    <button disabled={busy || !ready} onclick={preview}>Preview on open tab</button><button
      class="primary"
      disabled={busy || !ready || previewKey !== fingerprint || !previewSample}
      onclick={save}>Save custom connector</button
    ><button
      disabled={busy || !ready || previewKey !== fingerprint || !previewSample}
      onclick={downloadFixture}>Export safe fixture</button
    >
  </div>
  {#if previewSample}
    <p>
      {isLocalFallbackKind(kind) ? 'Page title:' : 'Cleaned title:'}
      <strong>{previewSample.cleanedTitle}</strong>
      {#if previewSample.chapter !== undefined}
        · Chapter {previewSample.chapter}
      {/if}
      {#if previewSample.season !== undefined}
        · Season {previewSample.season}
      {/if}
      {#if previewSample.episode !== undefined}
        · Episode {previewSample.episode}
      {/if}
    </p>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if note}<p role="status">{note}</p>{/if}
  {#each rows as item (item.origin)}
    <p>
      {item.origin}{item.path}
      {#if isLocalFallbackKind(item.kind)}· {item.kind === FALLBACK_AUDIO_KIND
          ? 'Audio fallback'
          : item.kind === STRUCTURED_READING_KIND
            ? 'Structured reading fallback'
            : 'Structured video fallback'}{:else}· {item.titleSelector}
        ·
        {item.playerSelector}{/if}
      {#if item.shadowHostSelector}
        · Open root: {item.shadowHostSelector}{/if}
      · v{item.version ?? 1}
    </p>
    <div class="split">
      <button disabled={busy || !ready} onclick={() => edit(item)}>Edit connector</button><button
        disabled={busy || !ready}
        onclick={() => remove(item)}>Remove connector</button
      >
    </div>
  {/each}
</details>

<style>
p {
  overflow-wrap: anywhere;
}
</style>
