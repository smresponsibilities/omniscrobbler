<script lang="ts">
let { onsuccess: _onsuccess } = $props<{ onsuccess?: () => void }>();
</script>

<p class="alert">
  New NeoDB sign-in is disabled until server-side PKCE is supported. Existing connections remain
  usable.
</p>
