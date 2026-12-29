import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import type { ComponentProps } from 'svelte';
import { CANCELLED_ERROR } from '../../core/queue';
import PopupView from './PopupView.svelte';
import type { ScrobbleEvent, TrackerSession } from '../../types';

const NOW = Date.now();
const MINUTE = 60_000;

/**
 * The popup's states are decided entirely by the props the container hands it, so every case
 * below is one render call. The container (`App.svelte`) only reads storage and the active
 * tab; it is deliberately not covered here, because nothing about it is markup.
 */
function session(overrides: Partial<TrackerSession> = {}): TrackerSession {
  return {
    connectorId: 'crunchyroll',
    kind: 'anime',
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
      connectorId: 'webtoons',
      kind: 'manga',
      url: 'https://example.com/watch/1',
      rawTitle: 'Solo Leveling',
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
    trackedSiteCount: 0,
    siteStatus: 'ready',
    historyStatus: 'ready',
    toggleNote: null,
    syncing: false,
    syncNote: null,
    onToggle: () => {},
    onRetry: () => {},
    onSync: () => {},
    onOpenOptions: () => {},
    ...overrides,
  };
  return render(PopupView, { props }).body;
}

describe('popup shell', () => {
  it('exposes accessible progress and a direct history link during capture', () => {
    const body = popup({ session: session(), onBlockTitle: () => {} });
    expect(body).toContain('role="progressbar"');
    expect(body).toContain('aria-valuenow="42"');
    expect(body).toContain('Block title');
    expect(body).toContain('View history');
  });

  it('renders the segmented Playing / Sites / Accounts pills and a settings action', () => {
    const body = popup();
    expect(body).toContain('Playing');
    expect(body).toContain('Sites');
    expect(body).toContain('Accounts');
    expect(body).toContain('Open settings');
  });
});

describe('started history', () => {
  it('offers cancellation for a durable start without implying a pending provider delivery', () => {
    const body = popup({
      session: session({ occurrenceId: 'evt-1' }),
      history: [event({ status: 'pending', startedOnly: true })],
      cancelBasis: { 'evt-1': 'durable-reviewed-fixture' },
      onCancel: () => {},
      onBlockTitle: () => {},
    });
    expect(body).toContain('Cancel this capture');
    expect(body).not.toContain('About to scrobble');
  });

  it('does not offer cancellation for a previously completed session', () => {
    const body = popup({
      session: session({ occurrenceId: 'evt-1', scrobbled: true }),
      cancelBasis: { 'evt-1': 'durable-reviewed-fixture' },
      onCancel: () => {},
      onBlockTitle: () => {},
    });
    expect(body).not.toContain('Cancel this capture');
  });

  it.each([
    ['movie', 'generic-video', 'https://vimeo.com/123', 'VIDEO', 'VIMEO'],
    ['movie', 'generic-video', 'https://www.hulu.com/watch/123', 'MOVIE', 'HULU'],
    ['anime', 'crunchyroll', 'https://www.crunchyroll.com/watch/ABC', 'ANIME', 'CRUNCHYROLL'],
    ['manga', 'mangadex', 'https://mangadex.org/chapter/123', 'MANGA', 'MANGADEX'],
    ['manga', 'webtoons', 'https://www.webtoons.com/en/viewer', 'MANGA', 'WEBTOONS'],
    ['novel', 'royal-road', 'https://royalroad.com/fiction/1/x/chapter/1', 'NOVEL', 'ROYAL ROAD'],
  ] as const)(
    'renders the correct media and site label for %s on %s',
    (kind, connectorId, url, label, brand) => {
      const active = session({ kind, connectorId, url, rawTitle: 'Fixture work' });
      const row = event({ status: 'pending', startedOnly: true });
      row.state = { ...row.state, kind, connectorId, url, rawTitle: active.rawTitle };
      const body = popup({ session: active, history: [row] });
      expect(body).toContain(label);
      expect(body).toContain(brand);
      expect(body).toContain('STARTED');
      expect(body).toContain('Fixture work');
      expect(body).not.toContain('>SENT<');
    },
  );

  it('does not imply that a local start was sent or completed', () => {
    const body = popup({
      history: [event({ status: 'pending', startedOnly: true })],
    });
    expect(body).toContain('STARTED');
    expect(body).not.toContain('>SENT<');
  });
});

describe('popup, nothing playing', () => {
  it('says so instead of leaving an empty hero', () => {
    expect(popup()).toContain('Nothing playing');
  });

  it('shows single first-run guidance with a "Choose sites to track" action', () => {
    const body = popup({ tracked: false, history: [], session: null });
    expect(body).toContain('Choose sites to track');
    expect(body).not.toContain('Nothing playing');
  });

  it.each([{ siteStatus: 'loading' }, { historyStatus: 'loading' }] as const)(
    'never misreports an unresolved read as first-run: %j',
    (loading) => {
      const body = popup({ tracked: false, ...loading });
      expect(body).toContain('Checking this tab and local activity');
      expect(body).not.toContain('Start tracking');
      if ('siteStatus' in loading) expect(body).not.toContain('Track site');
      if ('historyStatus' in loading) expect(body).not.toContain('No scrobbles yet.');
    },
  );

  it('distinguishes a set-up profile without captures from an entirely new profile', () => {
    const body = popup({ tracked: false, trackedSiteCount: 2 });
    expect(body).toContain('Tracking is off for this site.');
    expect(body).toContain('Track site');
    expect(body).not.toContain('Start tracking');
  });

  it('directs a set-up profile on an internal tab back to a website without offering access', () => {
    const body = popup({ pattern: null, tracked: false, trackedSiteCount: 1 });
    expect(body).toContain('Open a trackable website tab');
    expect(body).not.toContain('Start tracking');
    expect(body).not.toContain('Track site');
  });

  it.each([
    [{ siteStatus: 'error' }, 'Could not verify site access.', true],
    [{ historyStatus: 'error' }, 'Could not read local history.', false],
  ] as const)(
    'offers a read retry rather than onboarding on error: %j',
    (failure, note, hideTrack) => {
      const body = popup({ tracked: false, ...failure });
      expect(body).toContain(note);
      expect(body).toContain('Try again');
      expect(body).not.toContain('Start tracking');
      if (hideTrack) expect(body).not.toContain('Track site');
    },
  );
});

describe('popup, playing', () => {
  it('shows the title, the eyebrow, and the stepper position without any percent sign', () => {
    const body = popup({
      session: session({ season: 2, episode: 5 }),
      onStep: () => {},
    });

    expect(body).toContain('Blade Runner 2049');
    expect(body).toContain('ANIME · CRUNCHYROLL');
    expect(body).toContain('S2 E5');
    expect(body).toContain('Ep 5');
    expect(body).not.toContain('%');
  });

  it('never renders a percent for high progress values either', () => {
    const body = popup({ session: session({ bestProgress: 0.69 }) });
    expect(body).not.toContain('%');
  });

  it('renders the chapter stepper and stamp for reading sessions', () => {
    const body = popup({
      session: session({ kind: 'manga', connectorId: 'webtoons', chapter: 4, episode: undefined }),
      onStep: () => {},
    });
    expect(body).toContain('Ch 4');
  });

  it.each([
    ['manga', 'mangadex', 'Manga'],
    ['novel', 'royal-road', 'Novel'],
    ['anime', 'crunchyroll', 'Anime'],
    ['show', 'netflix', 'Series'],
    ['movie', 'youtube', 'Video'],
    ['movie', 'generic-video', 'Video'],
    ['movie', 'netflix', 'Film'],
  ] as const)('uses a meaningful cover stamp for %s on %s', (kind, connectorId, stamp) => {
    const body = popup({ session: session({ kind, connectorId }) });
    expect(body).toContain(`>${stamp}</span>`);
    if (stamp !== 'Film') expect(body).not.toContain('>Film</span>');
  });

  it('omits the stepper when no onStep handler is provided', () => {
    const body = popup({ session: session({ season: 2, episode: 5 }) });
    expect(body).not.toContain('S2 E5');
  });
});

describe('popup mutation safety', () => {
  it('keeps delivery and undo controls visible before the first history row loads', () => {
    const body = popup({
      tracked: false,
      pendingEvents: [event({ status: 'queued' })],
      queue: { pending: 1, failed: 0 },
    });
    expect(body).toContain('About to scrobble');
    expect(body).toContain('Sync now');
    expect(body).not.toContain('Choose sites to track');
  });

  it('shows the queued receipt without enabling Cancel when its evidence could not be reviewed', () => {
    const body = popup({
      pendingEvents: [event({ status: 'queued' })],
      onCancel: () => {},
    });
    expect(body).toMatch(/<button[^>]*aria-label="Cancel scrobble for Solo Leveling"[^>]*disabled/);
  });

  it('disables the site toggle and capture mutations while a write is pending', () => {
    const body = popup({
      actionBusy: true,
      session: session({ occurrenceId: 'evt-1' }),
      cancelBasis: { 'evt-1': 'durable-reviewed-fixture' },
      onCancel: () => {},
      history: [event({ status: 'pending', startedOnly: true })],
      onReviewTitle: async () => false,
      onBlockTitle: () => {},
    });
    expect(body).toMatch(/<button[^>]*disabled[^>]*>\s*Pause site/);
    expect(body).toMatch(/<button[^>]*disabled[^>]*>Cancel this capture/);
    expect(body).toMatch(/<button[^>]*disabled[^>]*>Correct title/);
    expect(body).toMatch(/<button[^>]*disabled[^>]*>\s*Block title/);
  });
});

describe('popup, site toggle', () => {
  it('explains a denied permission prompt instead of looking like a dead control', () => {
    const body = popup({
      tracked: false,
      toggleNote: 'Permission denied, nothing is tracked.',
      history: [event()],
    });

    expect(body).toContain('Permission denied');
  });

  it('pill toggle reads Pause site when tracked and Track site otherwise', () => {
    expect(popup({ tracked: true })).toContain('Pause site');
    expect(popup({ tracked: false, toggleNote: null, history: [event()] })).toContain('Track site');
  });

  it('explains that the current page has no origin to track', () => {
    const body = popup({ pattern: null, tracked: false, history: [event()] });

    expect(body).toContain('Open a trackable website tab');
    expect(body).not.toContain('Track site');
    expect(body).not.toContain('Pause site');
  });
});

describe('popup, destinations', () => {
  it('lists connected destinations as plain text inside the hero subbar and falls back to Local only', () => {
    const body = popup({ destinations: ['AniList', 'Webhook'] });
    expect(body).toContain('AniList · Webhook');
    const heroEnd = body.indexOf('</section>', body.indexOf('hy-hero-wrap'));
    expect(body.indexOf('hy-subbar')).toBeLessThan(heroEnd);
    expect(popup({})).toContain('Local only');
  });
});

describe('popup, delivery health', () => {
  it('hides the delivery section entirely when everything is quiet', () => {
    const body = popup();
    expect(body).not.toContain('Delivery');
    expect(body).not.toContain('waiting to send');
  });

  it('reports a failed delivery as a problem the user can act on', () => {
    const body = popup({ queue: { pending: 0, failed: 2 } });

    expect(body).toContain('2 events need attention');
  });

  it('counts down the events still waiting', () => {
    const body = popup({ queue: { pending: 1, failed: 0, nextAttemptAt: NOW + 2 * MINUTE } });

    expect(body).toContain('1 waiting to send');
    expect(body).toContain('next try');
  });

  it('appears when a sync note exists even with a healthy queue', () => {
    const body = popup({ syncNote: 'Queue drained.' });
    expect(body).toContain('Queue drained.');
  });
});
describe('popup, recent scrobbles', () => {
  it('distinguishes local completion, processing and records that need review', () => {
    const body = popup({
      history: [
        event({ id: 'local', status: 'pending', resolutionPending: false }),
        event({ id: 'processing', status: 'pending', resolutionPending: true }),
        event({ id: 'review', status: 'needs-confirmation' }),
      ],
    });
    expect(body).toContain('>LOCAL</span>');
    expect(body).toContain('>PROCESSING</span>');
    expect(body).toContain('NEEDS REVIEW');
  });

  it('lists the newest events first with mono status stamps', () => {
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
    expect(body.indexOf('The Newest One')).toBeLessThan(body.indexOf('Solo Leveling'));
    expect(body).toContain('QUEUED');
    expect(body).toContain('SENT');
    expect(body).toContain('Ep 3');
  });

  it('stamps a user-cancelled event as VOID and never as a failure', () => {
    const body = popup({
      history: [
        event({ id: 'void-1', status: 'failed', lastError: CANCELLED_ERROR }),
        event({ id: 'fail-1', status: 'failed', lastError: 'connection reset' }),
      ],
    });

    expect(body).toContain('VOID');
    expect(body).toContain('FAIL');
    const voidIndex = body.indexOf('VOID');
    expect(body.indexOf('FAIL')).toBeGreaterThan(voidIndex);
  });

  it('never renders a domain badge, destination pills, command footer, or initials in thumbs', () => {
    const body = popup({
      history: [event()],
      destinations: ['Trakt'],
    });
    expect(body).not.toContain('crunchyroll.com');
    expect(body).not.toContain('⌘');
    // Cover thumbs carry only a gradient, never letter monograms.
    expect(body).not.toContain('>SL<');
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

describe('DEF-028 popup error and empty states', () => {
  it('offers tracking the active origin even on first run', () => {
    expect(popup({ tracked: false })).toContain('Track site');
  });

  it('preserves a visible user-facing error in the first-run state', () => {
    expect(popup({ tracked: false, toggleNote: 'Permission denied' })).toContain(
      'Permission denied',
    );
  });

  it('describes future retry as a future interval rather than just now', () => {
    const body = popup({
      queue: { pending: 1, failed: 0, nextAttemptAt: Date.now() + 5 * MINUTE },
    });
    expect(body).toContain('next try');
    expect(body).not.toContain('next try just now');
  });
});
