/**
 * Public OAuth client registrations. Client IDs are not secret (AGENTS.md section 2) but each
 * value must come from an application YOU register with the service before shipping a build.
 * Register at:
 *   trakt   — https://trakt.tv/oauth/applications
 *   simkl   — https://simkl.com/settings/developer/
 *   anilist — https://anilist.co/settings/developer
 *   mal     — https://myanimelist.net/apiconfig/application/create
 * See ARCHITECTURE.md section 3a for each flow; only Trakt's device flow needs a clientSecret,
 * exposed for the same reason Kodi/Plex ship theirs (public client, not a real secret).
 */
export const appConfig = {
  clients: {
    trakt: { clientId: 'REPLACE_ME', clientSecret: 'REPLACE_ME' },
    simkl: { clientId: 'REPLACE_ME' },
    anilist: { clientId: 'REPLACE_ME' },
    mal: { clientId: 'REPLACE_ME' },
  },
} as const;
