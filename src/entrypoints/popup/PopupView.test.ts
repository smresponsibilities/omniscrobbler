import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import type { ComponentProps } from 'svelte';
import PopupView from './PopupView.svelte';
import type { ScrobbleEvent, TrackerSession } from '../../types';

const NOW = Date.now();
const MINUTE = 60_000;

/**
 * The popup's three states are decided entirely by the props the container hands it, so every
 * case below is one render call. The container (`App.svelte`) only reads storage and the active
 * tab; it is deliberately not covered here, because nothing about it is markup.
 */
function session(overrides: Partial<TrackerSession> = {}): TrackerSession {
  return {
    connectorId: 'generic-video',
    kind: 'movie',
    url: 'https://example.com/watch/1',
    rawTitle: 'Blade Runner 2049',
    bestProgress: 0.42,
    startedAt: NOW - 20 * MINUTE,
    lastSeenAt: NOW - 5 * MINUTE,
    scrobbled: false,
    ...overrides,
  };
}

function event(overrides: Partial<ScrobbleEvent> = {}): ScrobbleEvent {
  return {
    id: 'evt-1',
    state: {
      connectorId: 'generic-video',
      kind: 'movie',
      url: 'https://example.com/watch/1',
      rawTitle: 'Blade Runner 2049',
      progress: 1,
      paused: false,
      capturedAt: NOW,
    },
    status: 'sent',
    attempts: 1,
    delivered: {},
    createdAt: NOW,
    ...overrides,
  };
}

type PopupProps = ComponentProps<typeof PopupView>;

function popup(overrides: Partial<PopupProps> = {}): string {
  const props: PopupProps = {
    session: null,
    history: [],
    queue: { pending: 0, failed: 0 },
    pattern: 'https://example.com/*',
    tracked: true,
    toggleNote: null,
    syncing: false,
    syncNote: null,
    onToggle: () => {},
    onSync: () => {},
    onOpenOptions: () => {},
    ...overrides,
  };
  return render(PopupView, { props }).body;
}

describe('popup, nothing playing', () => {
  it('says so instead of leaving an empty card', () => {
    const body = popup();

    expect(body).toContain('Nothing playing');
    expect(body).not.toContain('Scrobbled');
  });

  it('says the history is empty when there is nothing recent', () => {
    expect(popup()).toContain('No scrobbles yet');
  });
});

describe('popup, playing', () => {
  it('shows the title, the position in the series, and the progress', () => {
    const body = popup({ session: session({ season: 2, episode: 5 }) });

    expect(body).toContain('Blade Runner 2049');
    expect(body).toContain('S2E5');
    expect(body).toContain('42%');
    expect(body).not.toContain('Nothing playing');
  });

  it('badges an unfinished session as watching and a finished one as scrobbled', () => {
    expect(popup({ session: session() })).toContain('Watching');
    expect(popup({ session: session({ scrobbled: true }) })).toContain('Scrobbled');
  });

  it('does not render a title when nothing is playing', () => {
    expect(popup({ session: null })).not.toContain('Blade Runner 2049');
  });
});

describe('popup, site toggle', () => {
  it('explains a denied permission prompt instead of looking like a dead control', () => {
    const body = popup({ tracked: false, toggleNote: 'Permission denied — nothing is tracked.' });

    expect(body).toContain('Permission denied');
  });

  it('stays quiet when the toggle succeeded', () => {
    expect(popup({ tracked: true, toggleNote: null })).not.toContain('Permission denied');
  });

  it('explains that the current page has no origin to track', () => {
    const body = popup({ pattern: null, tracked: false });

    expect(body).toContain('cannot be tracked');
    expect(body).not.toContain('Track this site');
  });
});

describe('popup, delivery health', () => {
  it('reports a failed delivery as a problem the user can act on', () => {
    const body = popup({ queue: { pending: 0, failed: 2 } });

    expect(body).toContain('2 events gave up');
  });

  it('counts down the events still waiting', () => {
    const body = popup({ queue: { pending: 1, failed: 0, nextAttemptAt: NOW + 2 * MINUTE } });

    expect(body).toContain('1 waiting to send');
    expect(body).toContain('next try');
  });

  it('reassures when everything is delivered', () => {
    expect(popup({ queue: { pending: 0, failed: 0 } })).toContain('Everything is delivered');
  });

  it('reports the outcome of a manual sync', () => {
    const body = popup({ syncNote: 'Queue drained.' });

    expect(body).toContain('Queue drained.');
  });
});

describe('popup, recent scrobbles', () => {
  it('lists the newest events first with their status', () => {
    const body = popup({
      history: [
        event({ id: 'older', createdAt: NOW - 10 * MINUTE }),
        event({
          id: 'newer',
          createdAt: NOW,
          status: 'queued',
          state: {
            connectorId: 'generic-video',
            kind: 'show',
            url: 'https://example.com/watch/2',
            rawTitle: 'The Newest One',
            episode: 3,
            progress: 1,
            paused: false,
            capturedAt: NOW,
          },
        }),
      ],
    });

    expect(body).toContain('The Newest One');
    expect(body.indexOf('The Newest One')).toBeLessThan(body.indexOf('Blade Runner 2049'));
    expect(body).toContain('Queued');
    expect(body).toContain('S1E3');
  });

  it('caps the list and still reports the full total', () => {
    const history = Array.from({ length: 12 }, (_, index) => event({ id: `evt-${index}` }));

    expect(popup({ history })).toContain('12 total');
  });
});

describe('popup, undo window for pending scrobbles (CS-078)', () => {
  it('renders pending scrobble and a cancel button during the undo window', () => {
    const pending = event({
      id: 'pending-1',
      status: 'queued',
      state: {
        connectorId: 'generic-video',
        kind: 'movie',
        url: 'https://example.com/watch/1',
        rawTitle: 'About To Scrobble Movie',
        progress: 1,
        paused: false,
        capturedAt: NOW,
      },
    });

    const body = popup({ pendingEvents: [pending] });
    expect(body).toContain('About to scrobble');
    expect(body).toContain('About To Scrobble Movie');
    expect(body).toContain('Cancel');
  });
});
