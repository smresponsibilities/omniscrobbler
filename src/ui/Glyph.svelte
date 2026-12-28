<script lang="ts">
import { GLYPHS, type GlyphName } from './glyphs';

let { name, size = 18 }: { name: GlyphName; size?: number } = $props();
</script>

<svg
  class="glyph"
  data-glyph={name}
  viewBox="0 0 24 24"
  width={size}
  height={size}
  aria-hidden="true"
  focusable="false"
>
  <path
    d={GLYPHS[name]}
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
</svg>

<style>
.glyph {
  display: block;
  flex: none;
}
</style>
