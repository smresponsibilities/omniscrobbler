import { describe, expect, it } from 'vitest';
import { formatAmoToken, getChromeWebStoreAuthUrl, validatePublishEnv } from './publish';

describe('CS-081: automated store publishing', () => {
  it('validates missing environment variables for Chrome Web Store', () => {
    const res = validatePublishEnv({}, 'chrome');
    expect(res.valid).toBe(false);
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
      CHROME_EXTENSION_ID: 'id123',
      CHROME_CLIENT_ID: 'client123',
      CHROME_CLIENT_SECRET: 'secret123',
      CHROME_REFRESH_TOKEN: 'token123',
    };
    expect(validatePublishEnv(chromeEnv, 'chrome')).toEqual({ valid: true, missing: [] });

    const firefoxEnv = {
      AMO_EXTENSION_ID: 'content-scrobbler@mattpocock',
      AMO_JWT_ISSUER: 'issuer123',
      AMO_JWT_SECRET: 'secret123',
    };
    expect(validatePublishEnv(firefoxEnv, 'firefox')).toEqual({ valid: true, missing: [] });
  });

  it('generates Chrome Web Store oauth token URL', () => {
    const url = getChromeWebStoreAuthUrl();
    expect(url).toBe('https://oauth2.googleapis.com/token');
  });

  it('formats AMO JWT authorization header', () => {
    const header = formatAmoToken('mock.jwt.token');
    expect(header).toBe('JWT mock.jwt.token');
  });
});
