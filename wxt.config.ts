import { defineConfig } from 'wxt';

// See https://wxt.dev/api/config.html
export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-svelte'],
  targets: [
    'firefox-mv3',
  ],
  // Placeholder icons from the WXT template; replaced by real artwork in CS-041.
  manifest: {
    name: 'Content Scrobbler',
    // description and version are inherited from package.json so there is one source of truth.
    permissions: ['storage', 'alarms', 'scripting', 'identity', 'tabs'],
    optional_host_permissions: ['*://*/*'],
    browser_specific_settings: {
      gecko: {
        id: 'content-scrobbler@mattpocock',
      },
    },
  },
});
