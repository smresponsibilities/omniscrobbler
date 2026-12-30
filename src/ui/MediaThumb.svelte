<script lang="ts">
import SiteArt from './SiteArt.svelte';
import { thumbGradient } from './cover-tint';
import { glyphFor } from './glyphs';
import { siteHost, videoThumbnail } from './site-art';
import type { MediaKind } from '../types';

let {
  url,
  kind,
  title,
  web = false,
  progress,
  large = false,
}: {
  url?: string;
  kind: MediaKind;
  title: string;
  web?: boolean;
  /** 0..1; drawn as a bar along the bottom edge when set. */
  progress?: number;
  large?: boolean;
} = $props();

const host = $derived(siteHost(url));
let failedUrl = $state<string | undefined>();
const still = $derived(web && failedUrl !== url ? videoThumbnail(url) : undefined);
const percent = $derived(
  progress === undefined ? undefined : Math.round(Math.min(1, Math.max(0, progress)) * 100),
);
</script>

<span
  class="thumb"
  class:large
  class:has-still={still}
  style="background: {thumbGradient(kind, title)};"
  aria-hidden="true"
>
  {#if still}
    <img
      src={still}
      alt=""
      loading="lazy"
      decoding="async"
      referrerpolicy="no-referrer"
      onerror={() => (failedUrl = url)}
    />
    <span class="corner"
      ><SiteArt {host} glyph={glyphFor(kind)} {web} size={large ? 22 : 16} /></span
    >
  {:else}
    <span class="center"
      ><SiteArt {host} glyph={glyphFor(kind)} {web} size={large ? 44 : 26} /></span
    >
  {/if}
  {#if percent !== undefined}
    <span class="progress"><span style="width: {percent}%"></span></span>
  {/if}
</span>

<style>
.thumb {
  position: relative;
  flex: none;
  display: block;
  width: 96px;
  aspect-ratio: 16 / 9;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid var(--border);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1);
}
.thumb.large {
  width: 100%;
  border-radius: 10px;
}
.thumb img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.center {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
}
/* The tile behind a glyph is translucent, so lift it off the cover tint. */
.center :global(.site-art:not(.brand)) {
  background: color-mix(in srgb, var(--surface) 70%, transparent);
  backdrop-filter: blur(2px);
}
.corner {
  position: absolute;
  left: 5px;
  bottom: 7px;
  filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.5));
}
.progress {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 3px;
  background: rgba(0, 0, 0, 0.45);
}
.progress span {
  display: block;
  height: 100%;
  background: var(--accent);
}
@media (forced-colors: active) {
  .thumb {
    forced-color-adjust: none;
    border-color: CanvasText;
  }
}
</style>
