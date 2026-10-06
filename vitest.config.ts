import { compile } from 'svelte/compiler';
import { defineConfig, type Plugin } from 'vitest/config';

/**
 * Compile `.svelte` files for server rendering.
 *
 * Component tests here assert on the markup a view produces, which needs neither a browser nor
 * Svelte's client runtime: `svelte/compiler` and `svelte/server` both ship with the `svelte`
 * already installed, so this costs no dependency and no DOM environment. The build itself is
 * compiled by `@wxt-dev/module-svelte`, which only runs inside a WXT build.
 */
function svelteServerRender(): Plugin {
  return {
    name: 'svelte-server-render',
    enforce: 'pre',
    transform(code, id) {
      if (!id.endsWith('.svelte')) return null;
      const compiled = compile(code, { generate: 'server', filename: id, dev: true });
      return { code: compiled.js.code, map: compiled.js.map };
    },
  };
}

export default defineConfig({
  plugins: [svelteServerRender()],
  test: {
    include: ['src/**/*.test.ts'],
    // The default 5 s is too tight for the whole suite in parallel: `format.test.ts` calls
    // `toLocaleDateString()`, whose first call loads the ICU locale data, and under load that
    // single call has taken over 5 s and failed a test that passes in under a second alone.
    testTimeout: 20_000,
  },
});
