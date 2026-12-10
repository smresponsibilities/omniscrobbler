/**
 * Public OAuth client registrations. Client IDs are not secret (AGENTS.md section 2) but each
 * value must come from an application YOU register with the service before shipping a build.
 * Register at:
 *   trakt   — https://trakt.tv/oauth/applications
 *   simkl   — https://simkl.com/settings/developer/
 *   anilist — https://anilist.co/settings/developer
 *   mal     — https://myanimelist.net/apiconfig/application/create
 * New Trakt registrations use secretless S256 PKCE. The optional legacy device-flow secret
 * is retained only for existing registrations and fixtures; do not ship new client secrets.
 */
/** Public OAuth registration; optional legacy device-flow field. */
export interface OAuthClient {
  clientId: string;
  clientSecret?: string;
}

const clients: Record<'trakt' | 'simkl' | 'anilist' | 'mal', OAuthClient> = {
  trakt: { clientId: 'REPLACE_ME', clientSecret: 'REPLACE_ME' },
  // AUTH V2 needs a newly registered V2 client ID; legacy V1 IDs are not interchangeable.
  simkl: { clientId: 'REPLACE_ME' },
  anilist: { clientId: 'REPLACE_ME' },
  mal: { clientId: 'REPLACE_ME' },
};

export const appConfig = { clients } as const;

/** Public OAuth registration must be supplied before opening an authorization flow. */
export function requireOAuthClient(client: OAuthClient): void {
  if (
    !client.clientId.trim() ||
    client.clientId.trim() === 'REPLACE_ME' ||
    client.clientSecret === 'REPLACE_ME'
  )
    throw new Error('OAuth client registration is not configured.');
}
