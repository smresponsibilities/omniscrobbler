<script lang="ts">
import Glyph from './Glyph.svelte';
import { BRAND_MARKS, type GlyphName } from './glyphs';
import { brandMark, faviconUrl } from './site-art';

let {
  host,
  glyph = 'globe',
  web = false,
  size = 32,
}: { host?: string; glyph?: GlyphName; web?: boolean; size?: number } = $props();

const brand = $derived(brandMark(host));
let failedHost = $state<string | undefined>();
const favicon = $derived(!brand && web && host && failedHost !== host ? faviconUrl(host) : '');
</script>

<span class="site-art" class:brand style="--size: {size}px;" aria-hidden="true">
  {#if brand}
    <svg data-brand={brand} viewBox="0 0 24 24" focusable="false">
      {#each BRAND_MARKS[brand] as part, index (index)}
        <path
          d={part.d}
          fill={part.fill ?? 'none'}
          stroke={part.stroke}
          stroke-width={part.stroke ? 1.7 : undefined}
          stroke-linecap="round"
          fill-rule="evenodd"
        />
      {/each}
    </svg>
  {:else if favicon}
    <img
      src={favicon}
      alt=""
      width={Math.round(size * 0.62)}
      height={Math.round(size * 0.62)}
      loading="lazy"
      decoding="async"
      referrerpolicy="no-referrer"
      onerror={() => (failedHost = host)}
    />
  {:else}
    <Glyph name={glyph} size={Math.round(size * 0.56)} />
  {/if}
</span>

<style>
.site-art {
  flex: none;
  display: inline-grid;
  place-items: center;
  width: var(--size);
  height: var(--size);
  border-radius: calc(var(--size) * 0.28);
  background: var(--accent-soft);
  color: var(--accent);
  border: 1px solid var(--border);
}
.site-art.brand {
  background: transparent;
  border-color: transparent;
}
.site-art svg {
  width: 100%;
  height: 100%;
  display: block;
}
.site-art img {
  display: block;
  object-fit: contain;
}
@media (forced-colors: active) {
  .site-art {
    border-color: CanvasText;
  }
}
</style>
