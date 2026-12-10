import { describe, expect, it } from 'vitest';
import {
  formatAmoToken,
  getChromeWebStoreAuthUrl,
  submitChrome,
  validatePublishEnv,
} from './publish';

describe('CS-081: automated store publishing', () => {
  it('validates missing environment variables for Chrome Web Store', () => {
    const res = validatePublishEnv({}, 'chrome');
    expect(res.valid).toBe(false);
    expect(res.missing).toContain('CHROME_PUBLISHER_ID');
    expect(res.missing).toContain('CHROME_EXTENSION_ID');
    expect(res.missing).toContain('CHROME_CLIENT_ID');
    expect(res.missing).toContain('CHROME_CLIENT_SECRET');
    expect(res.missing).toContain('CHROME_REFRESH_TOKEN');
  });

  it('validates missing environment variables for Firefox AMO', () => {
    const res = validatePublishEnv({}, 'firefox');
    expect(res.valid).toBe(false);
    expect(res.missing).toContain('AMO_EXTENSION_ID');
    expect(res.missing).toContain('AMO_JWT_ISSUER');
    expect(res.missing).toContain('AMO_JWT_SECRET');
  });

  it('passes validation when required environment variables are set', () => {
    const chromeEnv = {
      CHROME_PUBLISHER_ID: 'publisher123',
      CHROME_EXTENSION_ID: 'id123',
      CHROME_CLIENT_ID: 'client123',
      CHROME_CLIENT_SECRET: 'secret123',
      CHROME_REFRESH_TOKEN: 'token123',
    };
    expect(validatePublishEnv(chromeEnv, 'chrome')).toEqual({ valid: true, missing: [] });

    const firefoxEnv = {
      AMO_EXTENSION_ID: 'omniscrobbler@mattpocock',
      AMO_JWT_ISSUER: 'issuer123',
      AMO_JWT_SECRET: 'secret123',
    };
    expect(validatePublishEnv(firefoxEnv, 'firefox')).toEqual({ valid: true, missing: [] });
  });

  it('generates Chrome Web Store oauth token URL', () => {
    const url = getChromeWebStoreAuthUrl();
    expect(url).toBe('https://oauth2.googleapis.com/token');
  });

  it('submits only a confirmed v2 upload for staged review', async () => {
    const itemId = 'a'.repeat(32);
    const name = `publishers/fixture/items/${itemId}`;
    const calls: Array<{ url: string; method?: string; body?: BodyInit | null }> = [];
    const send: typeof fetch = async (url, init) => {
      calls.push({ url: String(url), method: init?.method, body: init?.body });
      return Response.json({
        name,
        itemId,
        ...(calls.length === 1
          ? { uploadState: 'SUCCEEDED', crxVersion: '1.0.0' }
          : { state: 'PENDING_REVIEW' }),
      });
    };
    await expect(submitChrome('fixture', itemId, '1.0.0', 'token', new Blob(), send)).resolves.toBe(
      'PENDING_REVIEW',
    );
    expect(calls.map(({ url, method }) => [method, url])).toEqual([
      ['POST', `https://chromewebstore.googleapis.com/upload/v2/${name}:upload`],
      ['POST', `https://chromewebstore.googleapis.com/v2/${name}:publish`],
    ]);
    expect(JSON.parse(String(calls[1]?.body))).toMatchObject({
      publishType: 'STAGED_PUBLISH',
      skipReview: false,
    });
  });

  it('does not submit a mismatched or asynchronously unbound version', async () => {
    const itemId = 'a'.repeat(32);
    const name = `publishers/fixture/items/${itemId}`;
    for (const uploadState of ['SUCCEEDED', 'IN_PROGRESS']) {
      const methods: string[] = [];
      const send: typeof fetch = async (_url, init) => {
        methods.push(init?.method ?? '');
        return Response.json({
          name,
          itemId,
          uploadState,
          crxVersion: '0.0.1',
          lastAsyncUploadState: 'SUCCEEDED',
        });
      };
      await expect(
        submitChrome('fixture', itemId, '1.0.0', 'token', new Blob(), send, async () => {}),
      ).rejects.toThrow();
      expect(methods).toEqual(uploadState === 'IN_PROGRESS' ? ['POST', 'GET'] : ['POST']);
    }
  });

  it('formats AMO JWT authorization header', () => {
    const header = formatAmoToken('mock.jwt.token');
    expect(header).toBe('JWT mock.jwt.token');
  });
});
