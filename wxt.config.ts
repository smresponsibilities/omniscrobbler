import { defineConfig } from 'wxt';

// See https://wxt.dev/api/config.html
export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-svelte'],
  // MV3 for every browser; the browser itself comes from the CLI (`pnpm build:firefox`). The
  // old `targets: ['firefox-mv3']` key is not part of the config type and was silently ignored.
  manifestVersion: 3,
  suppressWarnings: {
    firefoxDataCollection: true,
  },
  // Placeholder icons from the WXT template; replaced by real artwork in CS-041.
  manifest: {
    name: 'Content Scrobbler',
    // description and version are inherited from package.json so there is one source of truth.
    permissions: ['storage', 'alarms', 'scripting', 'identity', 'activeTab'],
    optional_host_permissions: ['*://*/*'],
    browser_specific_settings: {
      gecko: {
        id: 'content-scrobbler@mattpocock',
      },
    },
  },
});
