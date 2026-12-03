import { describe, expect, it } from 'vitest';
import {
  buildWebhookTestPayload,
  describeHttpStatus,
  formatHeadersJson,
  parseHeadersJson,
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
