import { describe, expect, it } from 'vitest';
import type { Connector } from '../types';
import { connectorLabel, curatedConnectors, groupConnectors } from './connector-groups';

function connector(id: string, kind: Connector['kind'], matches: string[] = []): Connector {
  return { id, kind, matches, read: () => null };
}

const everything: Connector[] = [
  connector('zeta-stream', 'movie', ['*://zeta.tv/*']),
  connector('alpha-reader', 'manga', ['*://alpha.to/*']),
  connector('beta-anime', 'anime', ['*://beta.tv/*']),
  connector('generic-video', 'movie', ['*://*/*']),
  connector('generic-reading', 'manga', ['*://*/*']),
  connector('madara', 'manga'),
  connector('omega-novel', 'novel', ['*://omega.com/*']),
];

describe('curatedConnectors', () => {
  it('drops the two generic fallbacks', () => {
    const ids = curatedConnectors(everything).map((c) => c.id);
    expect(ids).not.toContain('generic-video');
    expect(ids).not.toContain('generic-reading');
  });

  it('drops connectors that claim no site, since there is nothing to toggle', () => {
    const ids = curatedConnectors(everything).map((c) => c.id);
    expect(ids).not.toContain('madara');
  });

  it('sorts by id so the list never jumps around between builds', () => {
    expect(curatedConnectors(everything).map((c) => c.id)).toEqual([
      'alpha-reader',
      'beta-anime',
      'omega-novel',
      'zeta-stream',
    ]);
  });

  it('does not mutate or alias the input', () => {
    const input = [...everything];
    curatedConnectors(input);
    expect(input).toEqual(everything);
  });
});

describe('groupConnectors', () => {
  it('splits video kinds from reading kinds', () => {
    const groups = groupConnectors(everything);
    const video = groups.find((group) => group.id === 'video');
    const reading = groups.find((group) => group.id === 'reading');
    expect(groups.map((group) => group.id)).toEqual(['video', 'reading']);
    expect(video?.connectors.map((c) => c.id)).toEqual(['beta-anime', 'zeta-stream']);
    expect(reading?.connectors.map((c) => c.id)).toEqual(['alpha-reader', 'omega-novel']);
  });

  it('omits an empty group rather than rendering a blank heading', () => {
    const groups = groupConnectors([connector('zeta-stream', 'movie', ['*://zeta.tv/*'])]);
    expect(groups.map((group) => group.id)).toEqual(['video']);
  });

  it('gives every group a label', () => {
    for (const group of groupConnectors(everything)) {
      expect(group.label.length).toBeGreaterThan(0);
    }
  });
});

describe('connectorLabel', () => {
  it('uses the actual catalog brand instead of a generic adapter label', () => {
    expect(connectorLabel('generic-video', 'https://vimeo.com/123')).toBe('Vimeo');
    expect(connectorLabel('generic-video', 'https://vimeo.com.invalid/123')).toBe('Generic Video');
  });

  it('prettifies hyphenated connector ids', () => {
    expect(connectorLabel('pluto-tv')).toBe('Pluto TV');
    expect(connectorLabel('amazon-prime')).toBe('Amazon Prime');
    expect(connectorLabel('mangadex')).toBe('MangaDex');
    expect(connectorLabel('batoto')).toBe('Bato.to');
  });
});
