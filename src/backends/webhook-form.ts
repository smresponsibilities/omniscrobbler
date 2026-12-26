/**
 * Pure helpers for the webhook connect form: prefill formatting, header parsing, and the
 * explicit test ping. Validation is synchronous and requires no extension permission APIs.
 */
import { validateEndpointUrl } from '../core/net';

/** Pretty-print stored headers for the JSON form field; empty string when none exist. */
export function formatHeadersJson(headers?: Record<string, string>): string {
  return headers && Object.keys(headers).length > 0 ? JSON.stringify(headers, null, 2) : '';
}

/**
 * Parse and normalize user-entered headers JSON. Returns an empty object for an empty
 * field, the normalized string map for a valid object, or null when the input is not a
 * JSON object at all (invalid JSON, arrays, scalars).
 */
export function parseHeadersJson(raw: string): Record<string, string> | null {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  let candidate: unknown;
  try {
    candidate = JSON.parse(trimmed) as unknown;
  } catch {
    return null;
  }
  if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
    return null;
  }
  return Object.fromEntries(Object.entries(candidate).map(([key, value]) => [key, String(value)]));
}

/** Validate the exact draft before a user activation is spent requesting data consent. */
export function validateWebhookDraft(
  rawUrl: string,
  rawHeaders: string,
  allowLocalNetwork: boolean,
) {
  const headers = parseHeadersJson(rawHeaders);
  if (headers === null) throw new Error('Invalid JSON in headers.');
  const endpoint = validateEndpointUrl(rawUrl, { allowLocalNetwork });
  try {
    // Reject invalid names and values even when Save would not create a request yet.
    new Headers(headers);
  } catch {
    throw new Error('Invalid webhook headers.');
  }
  return { endpoint, headers, allowLocalNetwork };
}

/**
 * The single explicit test ping the "Test webhook" button sends straight to the user's
 * URL. It is a direct one-off POST, never queued and never retried.
 */
export function buildWebhookTestPayload(now: Date = new Date()): string {
  return JSON.stringify({
    event: 'omniscrobbler.test',
    source: 'omniscrobbler',
    sentAt: now.toISOString(),
  });
}

/** "200 OK" for 2xx, "HTTP 404" otherwise: exact, scannable result lines. */
export function describeHttpStatus(status: number): string {
  return status >= 200 && status < 300 ? `${status} OK` : `HTTP ${status}`;
}
