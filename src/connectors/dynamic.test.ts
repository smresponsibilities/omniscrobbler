import { describe, it, expect } from 'vitest';
import { dynamic, extractMetadata } from './dynamic';

describe('Dynamic Connector', () => {
  it('declares itself with id "dynamic" and kind "movie"', () => {
    expect(dynamic.id).toBe('dynamic');
    expect(dynamic.kind).toBe('movie');
  });

  it('has a read function', () => {
    expect(typeof dynamic.read).toBe('function');
  });

  it('has match patterns from DYNAMIC_DOMAINS', () => {
    expect(dynamic.matches).toBeDefined();
    expect(Array.isArray(dynamic.matches)).toBe(true);
  });

  it('should detect dynamic domains', async () => {
    const mockDomain = 'https://www.example-streaming-site.com/video/123';
    const result = await dynamic.read(mockDomain);

    expect(result).toBeDefined();
    if (result) {
      expect(result.url).toBe(mockDomain);
    }
  });

  it('extracts metadata from HTML', () => {
    const html =
      '<html><head><meta property="og:title" content="Test Title"><script type="application/ld+json">{ "name": "JSON-LD Title", "@type": "Movie" }</script></head></html>';
    const metadata = extractMetadata(html);
    expect(metadata).not.toBeNull();
    expect(metadata?.title).toBe('JSON-LD Title');
  });
});
