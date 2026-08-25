import { defineConfig } from 'wxt';

// See https://wxt.dev/api/config.html
export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-svelte'],
  // Placeholder icons from the WXT template; replaced by real artwork in CS-041.
  manifest: {
    name: 'Content Scrobbler',
    description:
      'Automatically logs what you watch and read, and syncs it to the tracking services you already use.',
    version: '0.0.1',
    permissions: ['storage', 'alarms', 'scripting', 'identity'],
    optional_host_permissions: ['*://*/*'],
  },
});
