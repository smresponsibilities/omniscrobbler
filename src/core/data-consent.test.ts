import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDataConsent, consentCategories } from './data-consent';

function setup(firefox = true) {
  let granted: string[] = [];
  const api = {
    getAll: vi.fn(async () => ({ data_collection: [...granted] })),
    contains: vi.fn(async ({ data_collection }: { data_collection: string[] }) =>
      data_collection.every((value) => granted.includes(value)),
    ),
    request: vi.fn(async ({ data_collection }: { data_collection: string[] }) => {
      granted = [...data_collection];
      return true;
    }),
  };
  return { api, consent: createDataConsent(firefox, api), revoke: () => (granted = []) };
}

describe('optional transmission consent', () => {
  it('does not send Firefox permission keys on Chromium', async () => {
    const { consent, api } = setup(false);
    expect(await consent.has('tracker')).toBe(true);
    expect(await consent.request('tracker')).toBe(true);
    expect(api.getAll).not.toHaveBeenCalled();
    expect(api.contains).not.toHaveBeenCalled();
    expect(api.request).not.toHaveBeenCalled();
  });

  it('requests synchronously within a gesture, without awaiting a capability probe', async () => {
    const { consent, api } = setup();
    const pending = consent.request('tracker');
    expect(api.request).toHaveBeenCalledWith({ data_collection: consentCategories('tracker') });
    expect(api.getAll).not.toHaveBeenCalled();
    expect(await pending).toBe(true);
  });

  it('fails closed before grant and after revocation', async () => {
    const { consent, revoke } = setup();
    expect(await consent.has('tracker')).toBe(false);
    expect(await consent.request('tracker')).toBe(true);
    expect(await consent.has('tracker')).toBe(true);
    revoke();
    expect(await consent.has('tracker')).toBe(false);
  });

  it('denial or unsupported Firefox never permits transmission', async () => {
    const { consent, api } = setup();
    api.request.mockResolvedValueOnce(false);
    expect(await consent.request('tracker')).toBe(false);
    api.getAll.mockRejectedValueOnce(new Error('unsupported'));
    expect(await consent.has('tracker')).toBe(false);
    api.request.mockRejectedValueOnce(new Error('unsupported'));
    expect(await consent.request('tracker')).toBe(false);
  });

  it('requires the categories of each actual payload', () => {
    expect(consentCategories('tracker')).toContain('authenticationInfo');
    expect(consentCategories('tracker')).not.toContain('browsingActivity');
    expect(consentCategories('llm')).toContain('websiteContent');
    expect(consentCategories('llm')).toContain('authenticationInfo');
    expect(consentCategories('webhook')).toContain('browsingActivity');
  });
});

describe('guarded transport', () => {
  afterEach(() => {
    vi.doUnmock('wxt/browser');
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('checks actual permissions before each Firefox request', async () => {
    const { api, consent, revoke } = setup();
    vi.stubEnv('BROWSER', 'firefox');
    vi.doMock('wxt/browser', () => ({ browser: { permissions: api } }));
    vi.resetModules();
    const { consentFetch, ConsentRequiredError } = await import('./data-consent');
    const transport = vi.fn(async () => new Response('{}'));
    const send = consentFetch('tracker', transport);
    await expect(send('https://example.com')).rejects.toBeInstanceOf(ConsentRequiredError);
    expect(transport).not.toHaveBeenCalled();
    await consent.request('tracker');
    await send('https://example.com');
    expect(transport).toHaveBeenCalledTimes(1);
    revoke();
    await expect(send('https://example.com')).rejects.toBeInstanceOf(ConsentRequiredError);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('never calls the permissions API on a Chromium build', async () => {
    const { api } = setup(false);
    vi.stubEnv('BROWSER', 'chrome');
    vi.doMock('wxt/browser', () => ({ browser: { permissions: api } }));
    vi.resetModules();
    const { consentFetch } = await import('./data-consent');
    const transport = vi.fn(async () => new Response('{}'));
    await consentFetch('webhook', transport)('https://example.com');
    expect(transport).toHaveBeenCalledTimes(1);
    expect(api.getAll).not.toHaveBeenCalled();
    expect(api.contains).not.toHaveBeenCalled();
  });
});
