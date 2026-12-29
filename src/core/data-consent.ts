import { browser } from 'wxt/browser';
import { fetchWithTimeout, fetchJsonWithTimeout } from './net';

export type ConsentFeature =
  'tracker' | 'llm' | 'webhook' | 'encrypted-history' | 'encrypted-history-import';
type ConsentRequest = { data_collection: string[] };

interface ConsentPermissions {
  getAll(): Promise<{ data_collection?: string[] }>;
  contains(request: ConsentRequest): Promise<boolean>;
  request(request: ConsentRequest): Promise<boolean>;
}

/** Titles extracted from pages count as website content; optional headers/keys may authenticate. */
export function consentCategories(feature: ConsentFeature): string[] {
  if (feature === 'encrypted-history-import') return ['authenticationInfo'];
  const categories = ['authenticationInfo', 'websiteActivity', 'websiteContent'];
  return feature === 'webhook' || feature === 'encrypted-history'
    ? [...categories, 'browsingActivity']
    : categories;
}

export function createDataConsent(firefox: boolean, api?: ConsentPermissions) {
  return {
    async has(feature: ConsentFeature): Promise<boolean> {
      if (!firefox) return true;
      try {
        if (!api || !Array.isArray((await api.getAll()).data_collection)) return false;
        return await api.contains({ data_collection: consentCategories(feature) });
      } catch {
        return false;
      }
    },
    async request(feature: ConsentFeature): Promise<boolean> {
      if (!firefox) return true;
      try {
        // Call immediately in the click/submit handler; do not await a capability probe first.
        return (await api?.request({ data_collection: consentCategories(feature) })) === true;
      } catch {
        return false;
      }
    },
  };
}

const firefox = import.meta.env.BROWSER === 'firefox';

function consent() {
  return createDataConsent(firefox, browser.permissions as unknown as ConsentPermissions);
}

export function hasDataConsent(feature: ConsentFeature): Promise<boolean> {
  return consent().has(feature);
}

/** Only invoke from a user-activated handler, never from the worker. */
export function requestDataConsent(feature: ConsentFeature): Promise<boolean> {
  return consent().request(feature);
}

export class ConsentRequiredError extends Error {
  constructor(public readonly beforeMutation = false) {
    super('Data transmission paused. Allow the applicable data permissions in Options.');
    this.name = 'ConsentRequiredError';
  }
}

export async function requireDataConsent(feature: ConsentFeature): Promise<void> {
  if (!(await hasDataConsent(feature))) throw new ConsentRequiredError();
}

/** Only raised when an active delivery has affirmative proof that no media write started. */
export class BeforeMediaMutationError extends Error {
  constructor(cause: unknown) {
    super('Request failed before media mutation', { cause });
    this.name = 'BeforeMediaMutationError';
  }
}

/** Recheck grants for each outbound request, including refreshes and device polling. */
export function consentFetch(
  feature: ConsentFeature,
  transport: (url: string | URL, init?: RequestInit) => Promise<Response> = fetch,
) {
  // Track potentially mutating calls within this adapter instance. Concurrent requests
  // can make the result more conservative, never erase evidence of a dispatch.
  const attempts = new Set<{ mutationDispatched: boolean }>();
  async function dispatch<T>(
    init: RequestInit | undefined,
    preflight: boolean,
    perform: () => Promise<T>,
  ): Promise<T> {
    if (!(await hasDataConsent(feature))) {
      const beforeMutation =
        attempts.size === 1 && [...attempts].every((a) => !a.mutationDispatched);
      throw new ConsentRequiredError(beforeMutation);
    }
    const method = (init?.method ?? 'GET').toUpperCase();
    const readOnly = preflight || ['GET', 'HEAD', 'OPTIONS'].includes(method);
    if (!readOnly) {
      for (const attempt of attempts) attempt.mutationDispatched = true;
    }
    try {
      return await perform();
    } catch (error) {
      if (readOnly && attempts.size === 1 && [...attempts].every((a) => !a.mutationDispatched)) {
        throw new BeforeMediaMutationError(error);
      }
      throw error;
    }
  }
  const send = (url: string | URL, init?: RequestInit) =>
    dispatch(init, false, () => fetchWithTimeout(transport, url, init));
  return Object.assign(send, {
    /** Explicit token exchange/refresh preflight: never a media mutation. */
    preflight: (url: string | URL, init?: RequestInit) =>
      dispatch(init, true, () => fetchWithTimeout(transport, url, init)),
    json: (
      url: string | URL,
      init?: RequestInit,
      preflight = false,
      errorBodyStatuses: readonly number[] = [],
    ) =>
      dispatch(init, preflight, () =>
        fetchJsonWithTimeout(transport, url, init, undefined, errorBodyStatuses),
      ),
    async withDelivery<T>(work: () => Promise<T>): Promise<T> {
      const attempt = { mutationDispatched: false };
      attempts.add(attempt);
      try {
        return await work();
      } finally {
        attempts.delete(attempt);
      }
    },
  });
}

export function onDataConsentChange(handler: () => void): () => void {
  if (!firefox) return () => {};
  browser.permissions.onAdded.addListener(handler);
  browser.permissions.onRemoved.addListener(handler);
  return () => {
    browser.permissions.onAdded.removeListener(handler);
    browser.permissions.onRemoved.removeListener(handler);
  };
}
