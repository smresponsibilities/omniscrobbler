import { describe, expect, it } from 'vitest';
import {
  brandMark,
  faviconUrl,
  siteHost,
  videoThumbnail,
  webArtwork,
  youtubeVideoId,
} from './site-art';

describe('youtubeVideoId', () => {
  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://m.youtube.com/watch?feature=share&v=dQw4w9WgXcQ&t=42', 'dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ?t=10', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/shorts/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/live/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://music.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
  ])('reads %s', (url, id) => {
    expect(youtubeVideoId(url)).toBe(id);
  });

  it.each([
    undefined,
    'not a url',
    'https://www.youtube.com/',
    'https://www.youtube.com/watch?v=short',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ%22onerror',
    'https://evil.example/watch?v=dQw4w9WgXcQ',
    'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ',
  ])('rejects %s', (url) => {
    expect(youtubeVideoId(url)).toBeUndefined();
  });
});

describe('videoThumbnail', () => {
  it('points at the one named thumbnail host', () => {
    expect(videoThumbnail('https://youtu.be/dQw4w9WgXcQ')).toBe(
      'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg',
    );
  });

  it('has nothing for other sites', () => {
    expect(videoThumbnail('https://www.netflix.com/watch/81234567')).toBeUndefined();
  });
});

describe('siteHost', () => {
  it('reads a page URL', () => {
    expect(siteHost('https://www.youtube.com/watch?v=x')).toBe('www.youtube.com');
  });

  it('reads a match pattern', () => {
    expect(siteHost('*://*.mangadex.org/*')).toBe('mangadex.org');
  });

  it('refuses wildcards and non-web schemes', () => {
    expect(siteHost('*://*/*')).toBeUndefined();
    expect(siteHost('file:///C:/a.pdf')).toBeUndefined();
    expect(siteHost(undefined)).toBeUndefined();
  });
});

describe('faviconUrl', () => {
  it('asks the site itself, never a third-party icon service', () => {
    expect(faviconUrl('mangadex.org')).toBe('https://mangadex.org/favicon.ico');
  });
});

describe('brandMark', () => {
  it.each([
    ['www.youtube.com', 'youtube'],
    ['youtu.be', 'youtube'],
    ['music.youtube.com', 'youtube'],
    ['www.netflix.com', 'netflix'],
    ['www.twitch.tv', 'twitch'],
    ['open.spotify.com', 'spotify'],
  ])('bundles a mark for %s', (host, mark) => {
    expect(brandMark(host)).toBe(mark);
  });

  it('has no mark for unknown or look-alike hosts', () => {
    expect(brandMark('mangadex.org')).toBeUndefined();
    expect(brandMark('youtube.com.evil.example')).toBeUndefined();
    expect(brandMark(undefined)).toBeUndefined();
  });
});

describe('webArtwork', () => {
  it('is off unless the user turned it on', () => {
    expect(webArtwork(undefined)).toBe(false);
    expect(webArtwork({})).toBe(false);
    expect(webArtwork({ webArtwork: 'yes' })).toBe(false);
    expect(webArtwork({ webArtwork: true })).toBe(true);
  });
});
