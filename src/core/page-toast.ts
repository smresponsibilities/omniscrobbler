const HOST_ID = 'omniscrobbler-toast-root';

/** Cover-tint tokens mirrored from `src/ui/cover-tint.ts`, so the page toast matches the popup hero. */
export interface ToastTint {
  posterGradient: string;
  glowA: string;
  cardTop: string;
  cardBot: string;
}

export interface PageToastOptions {
  mode: 'tracking' | 'started' | 'scrobbling' | 'saved-local' | 'needs-review';
  title: string;
  /** Position line, e.g. "S1E12" or "Ch 4"; appended after the status label. */
  detail?: string;
  eventId?: string;
  /** Short serif stamp on the cover plate: "Ep 12", "Ch 4", "Film". */
  posterText?: string;
  tint?: ToastTint;
  /** Absolute persisted deadline; omitted for local-only notices and older callers. */
  undoUntil?: number;
  onCancel: () => void | boolean | Promise<void | boolean>;
  onDismiss?: () => void;
  onReviewTitle?: (title: string) => Promise<boolean>;
  onBlockTitle?: () => Promise<boolean>;
}

export interface PageToast {
  show(opts: PageToastOptions): void;
  hide(): void;
}

// The Study 0 floating card: warm tinted surface, specular top rim, mini portrait plate with
// a serif position stamp, mono status eyebrow, two-line title, pill Cancel, inline SVG dismiss,
// and a 2px countdown hairline that drains over the 15s undo window. Font stacks are literal
// because Shadow DOM cannot see the host page's :root variables, and remote fonts are banned.
const TOAST_CSS = `
  :host {
    all: initial;
    position: fixed;
    right: 16px;
    bottom: 16px;
    z-index: 2147483647;
    pointer-events: auto;
  }
  .card {
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    width: min(280px, calc(100vw - 32px));
    border-radius: 16px;
    background: linear-gradient(155deg, rgba(64, 38, 45, 0.96) 0%, rgba(30, 18, 22, 0.98) 100%);
    border: 1px solid rgba(255, 210, 222, 0.12);
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.15),
      0 24px 48px -12px rgba(0, 0, 0, 0.6);
    overflow: hidden;
  }
  .body {
    display: flex;
    gap: 12px;
    padding: 12px 12px 10px;
    align-items: flex-start;
  }
  .plate {
    position: relative;
    flex: none;
    width: 32px;
    height: 44px;
    border-radius: 7px;
    border: 1px solid rgba(255, 255, 255, 0.16);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.2), 0 4px 12px rgba(0, 0, 0, 0.35);
  }
  .plate-badge {
    position: absolute;
    left: 4px;
    bottom: 4px;
    font-family: 'Instrument Serif', Georgia, 'Times New Roman', serif;
    font-size: 10px;
    line-height: 1;
    color: #fff;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.7);
  }
  .content {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .eyebrow {
    font-family: 'IBM Plex Mono', 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 10px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: rgba(246, 234, 237, 0.72);
    font-variant-numeric: tabular-nums;
  }
  .title {
    font-family: 'Space Grotesk', 'Plus Jakarta Sans', 'Segoe UI', system-ui, -apple-system, sans-serif;
    font-weight: 600;
    font-size: 13px;
    line-height: 1.3;
    color: #f6eaed;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 2px;
  }
  button {
    all: unset;
    cursor: pointer;
  }
  .cancel {
    border-radius: 999px;
    background: #f2d5da;
    color: #2a1419;
    font-size: 11px;
    font-weight: 600;
    padding: 4px 12px;
    box-shadow: 0 1px 0 rgba(255, 255, 255, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.35);
  }
  .edit {
    color: #f6eaed;
    font: 600 11px system-ui, sans-serif;
    padding: 5px;
  }
  .edit:focus-visible, .cancel:focus-visible, .dismiss:focus-visible, .review input:focus-visible {
    outline: 2px solid #fff;
    outline-offset: 2px;
  }
  .review {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    font: 12px system-ui, sans-serif;
    color: #f6eaed;
  }
  .review input {
    box-sizing: border-box;
    width: 100%;
    padding: 6px;
    color: #fff;
    background: #251a20;
    border: 1px solid #ba9da6;
    border-radius: 5px;
  }
  .review[hidden] { display: none; }
  .cancel:hover {
    filter: brightness(1.06);
  }
  .dismiss {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.08);
    color: rgba(246, 234, 237, 0.75);
  }
  .dismiss:hover {
    background: rgba(255, 255, 255, 0.16);
  }
  .dismiss svg {
    width: 12px;
    height: 12px;
    display: block;
  }
  .countdown {
    margin: 0 12px 10px;
    height: 2px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.14);
    transform-origin: left center;
  }
  .countdown.active {
    animation: omniscrobbler-countdown 15s linear forwards;
  }
  .countdown.idle {
    display: none;
  }
  @keyframes omniscrobbler-countdown {
    from { transform: scaleX(1); }
    to { transform: scaleX(0); }
  }
`;
function statusLabel(mode: PageToastOptions['mode'] | 'cancelled'): string {
  if (mode === 'scrobbling') return 'Queued to send';
  if (mode === 'saved-local') return 'Saved on this device';
  if (mode === 'needs-review') return 'Needs review in History';
  if (mode === 'started') return 'Started';
  if (mode === 'cancelled') return 'Cancelled';
  return 'Tracking';
}

function remainingUndo(opts: PageToastOptions): number {
  return opts.mode === 'scrobbling' &&
    typeof opts.undoUntil === 'number' &&
    Number.isFinite(opts.undoUntil)
    ? Math.max(0, opts.undoUntil - Date.now())
    : 0;
}

function canCancel(opts: PageToastOptions): boolean {
  return opts.mode === 'tracking' || opts.mode === 'started' || remainingUndo(opts) > 0;
}

/**
 * Render an isolated Shadow DOM notification on the active page showing when OmniScrobbler
 * has admitted, saved or queued an occurrence. Cancel is available only while tracking or before a
 * persisted undo deadline. The card
 * is styled from Study 0 and never reads the host page's CSS, so no site style can leak in.
 */
export function createPageToast(doc: Document): PageToast {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let host: HTMLElement | null = null;
  let rootContainer: ShadowRoot | HTMLElement | null = null;
  let cardEl: HTMLElement | null = null;
  let currentOpts: PageToastOptions | null = null;
  let eyebrowEl: HTMLElement | null = null;
  let titleEl: HTMLElement | null = null;
  let plateEl: HTMLElement | null = null;
  let plateBadgeEl: HTMLElement | null = null;
  let cancelBtn: HTMLButtonElement | null = null;
  let dismissBtn: HTMLButtonElement | null = null;
  let editBtn: HTMLButtonElement | null = null;
  let blockBtn: HTMLButtonElement | null = null;
  let reviewForm: HTMLFormElement | null = null;
  let reviewInput: HTMLInputElement | null = null;
  let countdownEl: HTMLElement | null = null;
  let reviewAttempt = 0;

  function clearTimer(): void {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  }

  function ensureMounted(): boolean {
    const fullscreen = doc.fullscreenElement;
    const container = fullscreen && !['VIDEO', 'IFRAME', 'CANVAS'].includes(fullscreen.tagName);
    const parent = (container ? fullscreen : undefined) ?? doc.body ?? doc.documentElement;
    if (!parent) return false;
    if (host && rootContainer) {
      if (host.parentElement !== parent) parent.appendChild(host);
      return true;
    }

    const existing = doc.getElementById(HOST_ID);
    host = existing ?? doc.createElement('div');
    host.id = HOST_ID;
    host.setAttribute('data-visible', 'false');
    if (host.parentElement !== parent) parent.appendChild(host);

    if (host.shadowRoot) {
      rootContainer = host.shadowRoot;
    } else if (typeof host.attachShadow === 'function') {
      try {
        rootContainer = host.attachShadow({ mode: 'open' });
      } catch {
        rootContainer = host;
      }
    } else {
      rootContainer = host;
    }

    rootContainer.replaceChildren();

    const style = doc.createElement('style');
    style.textContent = TOAST_CSS;
    rootContainer.appendChild(style);

    cardEl = doc.createElement('div');
    cardEl.className = 'card';
    cardEl.setAttribute('role', 'status');
    cardEl.setAttribute('aria-live', 'polite');
    cardEl.setAttribute('data-state', 'tracking');

    const body = doc.createElement('div');
    body.className = 'body';

    plateEl = doc.createElement('span');
    plateEl.className = 'plate';
    plateEl.setAttribute('data-thumb', '');
    plateEl.setAttribute('style', 'background:linear-gradient(150deg, #333a5e 0%, #14161f 100%)');

    plateBadgeEl = doc.createElement('span');
    plateBadgeEl.className = 'plate-badge';
    plateBadgeEl.textContent = 'Film';
    plateEl.appendChild(plateBadgeEl);

    const content = doc.createElement('div');
    content.className = 'content';

    eyebrowEl = doc.createElement('span');
    eyebrowEl.className = 'eyebrow';
    eyebrowEl.textContent = 'Tracking';

    titleEl = doc.createElement('div');
    titleEl.className = 'title';

    const actions = doc.createElement('div');
    actions.className = 'actions';

    cancelBtn = doc.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'cancel';
    cancelBtn.setAttribute('data-action', 'cancel');
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', (event) => {
      const opts = currentOpts;
      if (!event.isTrusted || !opts || !canCancel(opts)) return;
      clearTimer();
      reviewAttempt++;
      if (reviewForm) reviewForm.hidden = true;
      if (editBtn) editBtn.style.display = 'none';
      if (blockBtn) blockBtn.style.display = 'none';
      if (cancelBtn) cancelBtn.style.display = 'none';
      if (countdownEl) {
        countdownEl.setAttribute('data-countdown', 'idle');
        countdownEl.classList.remove('active');
      }
      const finish = (accepted: boolean) => {
        if (currentOpts !== opts) return;
        if (cardEl)
          cardEl.setAttribute('data-state', accepted ? 'cancelled' : 'cancel-unavailable');
        if (eyebrowEl)
          eyebrowEl.textContent = accepted
            ? statusLabel('cancelled')
            : 'Cancellation not confirmed';
        timer = setTimeout(() => hide(), 2500);
      };
      try {
        const result = opts.onCancel();
        if (result instanceof Promise) {
          if (eyebrowEl) eyebrowEl.textContent = 'Cancelling…';
          void result.then(
            (accepted) => finish(accepted !== false),
            () => finish(false),
          );
        } else {
          finish(result !== false);
        }
      } catch {
        finish(false);
      }
    });

    editBtn = doc.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'edit';
    editBtn.textContent = 'Edit title';
    editBtn.setAttribute('data-action', 'edit');
    reviewForm = doc.createElement('form');
    reviewForm.className = 'review';
    reviewForm.hidden = true;
    reviewInput = doc.createElement('input');
    reviewInput.type = 'text';
    reviewInput.maxLength = 500;
    reviewInput.setAttribute('aria-label', 'Title to review');
    const save = doc.createElement('button');
    save.type = 'button';
    save.className = 'edit';
    save.setAttribute('data-action', 'save-review');
    save.textContent = 'Save for review';
    const close = doc.createElement('button');
    close.type = 'button';
    close.className = 'edit';
    close.textContent = 'Back';
    const message = doc.createElement('span');
    message.setAttribute('role', 'status');
    reviewForm.append(reviewInput, save, close, message);
    editBtn.addEventListener('click', (event) => {
      if (!event.isTrusted || !currentOpts?.onReviewTitle || !reviewForm || !reviewInput) return;
      clearTimer();
      reviewInput.value = titleEl?.textContent ?? currentOpts.title;
      message.textContent = '';
      save.disabled = false;
      reviewForm.hidden = false;
      reviewInput.focus();
    });
    const closeReview = () => {
      reviewAttempt++;
      if (reviewForm) reviewForm.hidden = true;
      editBtn?.focus();
      clearTimer();
      timer = setTimeout(hide, 8000);
    };
    close.addEventListener('click', (event) => {
      if (event.isTrusted) closeReview();
    });
    // Page scripts can reach the open shadow root. A form submission is not
    // itself evidence of a user gesture; accept only the trusted control input.
    reviewForm.addEventListener('submit', (event) => event.preventDefault());
    reviewForm.addEventListener('keydown', (event) => {
      if (!event.isTrusted || !reviewForm || reviewForm.hidden) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeReview();
      } else if (event.key === 'Enter' && event.target === reviewInput && !event.isComposing) {
        event.preventDefault();
        saveReview();
      }
    });
    save.addEventListener('click', (event) => {
      if (event.isTrusted) saveReview();
    });
    function saveReview(): void {
      const opts = currentOpts;
      const title = reviewInput?.value.trim();
      if (
        !reviewForm ||
        reviewForm.hidden ||
        !opts?.onReviewTitle ||
        !title ||
        title.length > 500 ||
        save.disabled
      )
        return;
      const attempt = ++reviewAttempt;
      save.disabled = true;
      message.textContent = 'Saving…';
      void opts.onReviewTitle(title).then(
        (accepted) => {
          if (currentOpts !== opts || reviewAttempt !== attempt) return;
          save.disabled = false;
          if (!accepted) {
            message.textContent = 'Capture changed or is no longer editable.';
            return;
          }
          if (titleEl) titleEl.textContent = title;
          if (eyebrowEl) eyebrowEl.textContent = 'Title saved for review';
          if (reviewForm) reviewForm.hidden = true;
          editBtn?.focus();
          timer = setTimeout(hide, 8000);
        },
        () => {
          if (currentOpts !== opts || reviewAttempt !== attempt) return;
          save.disabled = false;
          message.textContent = 'Unable to save title.';
        },
      );
    }

    blockBtn = doc.createElement('button');
    blockBtn.type = 'button';
    blockBtn.className = 'edit';
    blockBtn.textContent = 'Block title';
    blockBtn.setAttribute('data-action', 'block');
    blockBtn.addEventListener('click', (event) => {
      // The open shadow root is visible to the host page. Synthetic clicks cannot block titles.
      const opts = currentOpts;
      if (!event.isTrusted || !opts?.onBlockTitle || !blockBtn || blockBtn.disabled) return;
      if (!doc.defaultView?.confirm('Block future matches of this title? Existing history stays.'))
        return;
      clearTimer();
      const attempt = ++reviewAttempt;
      blockBtn.disabled = true;
      if (reviewForm) reviewForm.hidden = true;
      void opts.onBlockTitle().then(
        (accepted) => finishBlock(accepted),
        () => finishBlock(false),
      );
      function finishBlock(accepted: boolean) {
        if (currentOpts !== opts || reviewAttempt !== attempt) return;
        if (blockBtn) blockBtn.disabled = false;
        if (eyebrowEl) eyebrowEl.textContent = accepted ? 'Title blocked' : 'Block not confirmed';
        if (accepted) {
          if (blockBtn) blockBtn.style.display = 'none';
          if (editBtn) editBtn.style.display = 'none';
        }
        timer = setTimeout(hide, 8000);
      }
    });

    dismissBtn = doc.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'dismiss';
    dismissBtn.setAttribute('data-action', 'dismiss');
    dismissBtn.setAttribute('aria-label', 'Hide');
    const svgNs = 'http://www.w3.org/2000/svg';
    const closeSvg = doc.createElementNS(svgNs, 'svg');
    closeSvg.setAttribute('viewBox', '0 0 12 12');
    closeSvg.setAttribute('aria-hidden', 'true');
    const closePath = doc.createElementNS(svgNs, 'path');
    closePath.setAttribute('d', 'M2 2l8 8M10 2l-8 8');
    closePath.setAttribute('stroke', 'currentColor');
    closePath.setAttribute('stroke-width', '1.6');
    closePath.setAttribute('stroke-linecap', 'round');
    closePath.setAttribute('fill', 'none');
    closeSvg.appendChild(closePath);
    dismissBtn.appendChild(closeSvg);
    dismissBtn.addEventListener('click', (event) => {
      if (!event.isTrusted) return;
      currentOpts?.onDismiss?.();
      hide();
    });

    actions.appendChild(cancelBtn);
    actions.appendChild(editBtn);
    actions.appendChild(blockBtn);
    actions.appendChild(dismissBtn);

    content.appendChild(eyebrowEl);
    content.appendChild(titleEl);
    content.appendChild(actions);
    content.appendChild(reviewForm);

    body.appendChild(plateEl);
    body.appendChild(content);

    countdownEl = doc.createElement('div');
    countdownEl.className = 'countdown idle';
    countdownEl.setAttribute('data-countdown', 'idle');

    cardEl.appendChild(body);
    cardEl.appendChild(countdownEl);
    rootContainer.appendChild(cardEl);

    return true;
  }
  function show(opts: PageToastOptions): void {
    if (
      !ensureMounted() ||
      !host ||
      !cardEl ||
      !eyebrowEl ||
      !titleEl ||
      !plateEl ||
      !plateBadgeEl ||
      !cancelBtn ||
      !countdownEl
    ) {
      return;
    }
    clearTimer();
    currentOpts = opts;
    reviewAttempt++;
    if (reviewForm) {
      reviewForm.hidden = true;
      const submit = reviewForm.querySelector<HTMLButtonElement>('button[type="submit"]');
      if (submit) submit.disabled = false;
    }
    if (editBtn)
      editBtn.style.display = opts.onReviewTitle && opts.mode === 'started' ? '' : 'none';

    if (blockBtn) {
      blockBtn.disabled = false;
      blockBtn.style.display = opts.onBlockTitle && opts.mode === 'started' ? '' : 'none';
    }

    const status = statusLabel(opts.mode);
    eyebrowEl.textContent = opts.detail ? `${status} · ${opts.detail}` : status;
    titleEl.textContent = opts.title;
    plateBadgeEl.textContent = opts.posterText ?? 'Media';
    const gradient =
      opts.tint?.posterGradient ?? 'linear-gradient(150deg, #333a5e 0%, #14161f 100%)';
    plateEl.setAttribute('style', `background:${gradient}`);

    const cardTop = opts.tint?.cardTop ?? 'rgba(64, 38, 45, 0.96)';
    const cardBot = opts.tint?.cardBot ?? 'rgba(30, 18, 22, 0.98)';
    const glowA = opts.tint?.glowA ?? 'rgba(168, 92, 118, 0.36)';
    cardEl.setAttribute(
      'style',
      `background:radial-gradient(200px 110px at 16% 50%, ${glowA}, transparent 72%), linear-gradient(155deg, ${cardTop} 0%, ${cardBot} 100%);box-shadow:inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 0 32px -6px ${glowA}, 0 24px 48px -12px rgba(0, 0, 0, 0.6)`,
    );

    cardEl.setAttribute('data-state', opts.mode);
    const remaining = remainingUndo(opts);
    cancelBtn.style.display = canCancel(opts) ? 'inline-block' : 'none';

    if (remaining > 0) {
      countdownEl.setAttribute('data-countdown', 'active');
      countdownEl.classList.remove('active');
      // A reflow between remove and add restarts the keyframes cleanly on every show().
      void countdownEl.offsetWidth;
      countdownEl.style.animationDuration = `${remaining}ms`;
      countdownEl.classList.add('active');
    } else {
      countdownEl.setAttribute('data-countdown', 'idle');
      countdownEl.classList.remove('active');
    }

    doc.removeEventListener('fullscreenchange', relocate);
    doc.addEventListener('fullscreenchange', relocate);
    host.setAttribute('data-visible', 'true');
    if (host.style) host.style.display = 'block';

    const autoHideMs = remaining > 0 ? Math.max(2500, remaining) : 8_000;
    timer = setTimeout(() => hide(), autoHideMs);
  }

  function relocate(): void {
    if (currentOpts) ensureMounted();
  }

  function hide(): void {
    doc.removeEventListener('fullscreenchange', relocate);
    clearTimer();
    currentOpts = null;
    reviewAttempt++;
    if (!host) return;
    host.setAttribute('data-visible', 'false');
    if (host.style) host.style.display = 'none';
  }

  return { show, hide };
}
