import { describe, expect, it } from 'vitest';
import {
  buildWebhookTestPayload,
  describeHttpStatus,
  formatHeadersJson,
  parseHeadersJson,
  validateWebhookDraft,
} from './webhook-form';

describe('formatHeadersJson', () => {
  it('pretty-prints stored headers for the form field', () => {
    expect(formatHeadersJson({ Authorization: 'Bearer x' })).toBe(
      '{\n  "Authorization": "Bearer x"\n}',
    );
  });

  it('renders empty for missing or empty headers', () => {
    expect(formatHeadersJson()).toBe('');
    expect(formatHeadersJson({})).toBe('');
  });
});

describe('parseHeadersJson', () => {
  it('parses a user-entered object and stringifies every value', () => {
    expect(parseHeadersJson('{"X-Key": 7}')).toEqual({ 'X-Key': '7' });
  });

  it('returns an empty object for an empty field', () => {
    expect(parseHeadersJson('')).toEqual({});
    expect(parseHeadersJson('   ')).toEqual({});
  });

  it('returns null for invalid JSON or a non-object shape', () => {
    expect(parseHeadersJson('nope')).toBeNull();
    expect(parseHeadersJson('[1,2]')).toBeNull();
    expect(parseHeadersJson('"str"')).toBeNull();
  });
});

describe('buildWebhookTestPayload', () => {
  it('is a single explicit test ping with a fixed shape and sentAt', () => {
    const payload = JSON.parse(buildWebhookTestPayload(new Date('2026-01-02T03:04:05.000Z')));
    expect(payload).toEqual({
      event: 'omniscrobbler.test',
      source: 'omniscrobbler',
      sentAt: '2026-01-02T03:04:05.000Z',
    });
  });
});

describe('describeHttpStatus', () => {
  it('reads 2xx as "OK" and anything else verbatim', () => {
    expect(describeHttpStatus(200)).toBe('200 OK');
    expect(describeHttpStatus(204)).toBe('204 OK');
    expect(describeHttpStatus(404)).toBe('HTTP 404');
    expect(describeHttpStatus(500)).toBe('HTTP 500');
  });
});

describe('validateWebhookDraft', () => {
  it('checks local network authorization and endpoint safety before asking for consent', () => {
    expect(() => validateWebhookDraft('http://127.0.0.1:8124/hook', '', false)).toThrow(
      'Local endpoint requires explicit local-network opt-in.',
    );
    expect(() => validateWebhookDraft('http://example.test/hook', '', true)).toThrow(
      'Public endpoints must use HTTPS.',
    );
    expect(() => validateWebhookDraft('https://secret@example.test/hook', '', true)).toThrow(
      'Credentials in endpoint URLs are not allowed.',
    );
    expect(() => validateWebhookDraft('https://example.test/hook#fragment', '', false)).toThrow(
      'Endpoint fragments are not allowed.',
    );
  });

  it('rejects invalid header inputs before asking for consent', () => {
    expect(() => validateWebhookDraft('https://example.test/hook', '[]', false)).toThrow(
      'Invalid JSON in headers.',
    );
    const bad = JSON.stringify({ 'X-Ok': 'bad\nheader' });
    expect(() => validateWebhookDraft('https://example.test/hook', bad, false)).toThrow(
      'Invalid webhook headers.',
    );
  });

  it('retains the canonical endpoint and explicit local-network choice', () => {
    const draft = validateWebhookDraft(' http://127.0.0.1:8124/hook ', '{"X-Value":7}', true);
    expect(draft).toEqual({
      endpoint: new URL('http://127.0.0.1:8124/hook'),
      headers: { 'X-Value': '7' },
      allowLocalNetwork: true,
    });
  });
});
