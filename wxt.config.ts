import { defineConfig } from 'wxt';

// See https://wxt.dev/api/config.html
export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-svelte'],
  // MV3 for every browser; the browser itself comes from the CLI (`pnpm build:firefox`). The
  // old `targets: ['firefox-mv3']` key is not part of the config type and was silently ignored.
  manifestVersion: 3,
  vite: () => ({
    build: { sourcemap: process.env.RELEASE_PROVENANCE === '1' ? 'hidden' : false },
  }),
  // Placeholder icons from the WXT template; replaced by real artwork in CS-041.
  manifest: {
    name: 'OmniScrobbler',
    incognito: 'not_allowed',
    // description and version are inherited from package.json so there is one source of truth.
    permissions: ['storage', 'alarms', 'scripting', 'identity', 'activeTab'],
    optional_permissions: ['notifications'],
    optional_host_permissions: ['*://*/*'],
    content_security_policy: { extension_pages: "script-src 'self'; object-src 'self'" },
    browser_specific_settings: {
      gecko: {
        // Pre-release owner-domain identity. Confirm existing AMO registration before shipping.
        id: 'omniscrobbler@shivammahajan.com',
        strict_min_version: '153.0',
        data_collection_permissions: {
          required: ['none'],
          optional: ['authenticationInfo', 'browsingActivity', 'websiteActivity', 'websiteContent'],
        },
      },
      gecko_android: {
        strict_min_version: '142.0',
      },
    },
  },
});
