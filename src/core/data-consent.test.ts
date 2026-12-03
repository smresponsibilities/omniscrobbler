import { describe, expect, it, vi } from 'vitest';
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
