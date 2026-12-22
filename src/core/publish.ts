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
  'CHROME_PUBLISHER_ID',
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
  const missing = required.filter((key) => !env[key]?.trim() || env[key]?.trim() === 'REPLACE_ME');
  return {
    valid: missing.length === 0,
    missing,
  };
}

export function getChromeWebStoreAuthUrl(): string {
  return 'https://oauth2.googleapis.com/token';
}

function chromeItem(publisherId: string, extensionId: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(publisherId) || !/^[a-p]{32}$/.test(extensionId))
    throw new Error('Invalid Chrome publisher or extension ID');
  return `publishers/${publisherId}/items/${extensionId}`;
}

export function getChromeWebStoreUploadUrl(publisherId: string, extensionId: string): string {
  return `https://chromewebstore.googleapis.com/upload/v2/${chromeItem(publisherId, extensionId)}:upload`;
}

export function getChromeWebStorePublishUrl(publisherId: string, extensionId: string): string {
  return `https://chromewebstore.googleapis.com/v2/${chromeItem(publisherId, extensionId)}:publish`;
}

export function getChromeWebStoreStatusUrl(publisherId: string, extensionId: string): string {
  return `https://chromewebstore.googleapis.com/v2/${chromeItem(publisherId, extensionId)}:fetchStatus`;
}

export async function submitChrome(
  publisherId: string,
  extensionId: string,
  expectedVersion: string,
  accessToken: string,
  archive: BodyInit,
  send: typeof fetch = fetch,
  sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
): Promise<string> {
  const name = chromeItem(publisherId, extensionId);
  if (!accessToken.trim() || !expectedVersion.trim())
    throw new Error('Missing Chrome release input');
  async function request(url: string, method: string, body?: BodyInit) {
    const response = await send(url, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(method === 'POST' && typeof body === 'string'
          ? { 'Content-Type': 'application/json' }
          : {}),
      },
      ...(body === undefined ? {} : { body }),
      redirect: 'error',
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) throw new Error('Chrome API request failed: ' + response.status);
    const result = (await response.json()) as Record<string, unknown> | null;
    if (!result || result.name !== name || result.itemId !== extensionId)
      throw new Error('Chrome API item identity mismatch');
    return result;
  }
  const upload = await request(
    getChromeWebStoreUploadUrl(publisherId, extensionId),
    'POST',
    archive,
  );
  if (upload.uploadState === 'IN_PROGRESS') {
    for (let i = 0; i < 12; i++) {
      await sleep(5000);
      const status = await request(getChromeWebStoreStatusUrl(publisherId, extensionId), 'GET');
      if (status.lastAsyncUploadState === 'IN_PROGRESS') continue;
      if (status.lastAsyncUploadState !== 'SUCCEEDED')
        throw new Error('Chrome async upload failed');
      // fetchStatus does not identify the version of an unsubmitted async upload.
      throw new Error(
        'Chrome async upload succeeded; verify exact draft version in dashboard before submission',
      );
    }
    throw new Error('Chrome async upload unresolved; reconcile in dashboard before retry');
  }
  if (upload.uploadState !== 'SUCCEEDED' || upload.crxVersion !== expectedVersion)
    throw new Error('Chrome upload not confirmed for the expected version');
  const submitted = await request(
    getChromeWebStorePublishUrl(publisherId, extensionId),
    'POST',
    JSON.stringify({ publishType: 'STAGED_PUBLISH', skipReview: false, blockOnWarnings: true }),
  );
  if (submitted.state !== 'PENDING_REVIEW' && submitted.state !== 'STAGED')
    throw new Error('Chrome submission state requires manual reconciliation');
  return submitted.state;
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
