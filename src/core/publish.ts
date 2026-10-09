/**
 * Helper module for extension store publishing (Chrome Web Store Developer API & Mozilla AMO).
 * Validates configuration and formats API requests for release CI workflows.
 */

export type TargetStore = 'chrome' | 'firefox';

export interface PublishEnvValidation {
  valid: boolean;
  missing: string[];
}

const CHROME_REQUIRED_ENV = [
  'CHROME_EXTENSION_ID',
  'CHROME_CLIENT_ID',
  'CHROME_CLIENT_SECRET',
  'CHROME_REFRESH_TOKEN',
] as const;

const FIREFOX_REQUIRED_ENV = ['AMO_EXTENSION_ID', 'AMO_JWT_ISSUER', 'AMO_JWT_SECRET'] as const;

export function validatePublishEnv(
  env: Record<string, string | undefined>,
  target: TargetStore,
): PublishEnvValidation {
  const required = target === 'chrome' ? CHROME_REQUIRED_ENV : FIREFOX_REQUIRED_ENV;
  const missing = required.filter((key) => !env[key]);
  return {
    valid: missing.length === 0,
    missing,
  };
}

export function getChromeWebStoreAuthUrl(): string {
  return 'https://oauth2.googleapis.com/token';
}

export function getChromeWebStoreUploadUrl(extensionId: string): string {
  return `https://www.googleapis.com/upload/chromewebstore/v1.1/items/${encodeURIComponent(extensionId)}`;
}

export function getChromeWebStorePublishUrl(extensionId: string): string {
  return `https://www.googleapis.com/chromewebstore/v1.1/items/${encodeURIComponent(extensionId)}/publish`;
}

export function getAmoUploadUrl(): string {
  return 'https://addons.mozilla.org/api/v5/addons/upload/';
}

export function getAmoVersionCreateUrl(addonId: string): string {
  return `https://addons.mozilla.org/api/v5/addons/addon/${encodeURIComponent(addonId)}/versions/`;
}

export function formatAmoToken(jwt: string): string {
  return `JWT ${jwt}`;
}
