import { describe, expect, it, vi } from 'vitest';
import { parseHTML } from 'linkedom';
import { createPageToast } from './page-toast';

function setupDom() {
  const { document } = parseHTML('<!doctype html><html><body></body></html>');
  return document as unknown as Document;
}

function rootOf(doc: Document): { host: HTMLElement | null; root: HTMLElement } {
  const host = doc.getElementById('omniscrobbler-toast-root');
  const root = (host?.shadowRoot ?? host) as HTMLElement | null;
  if (!root) throw new Error('toast root missing');
  return { host, root };
}

function dispatch(target: Element | null, doc: Document, type: string, trusted = true): void {
  // Linkedom has no browser input transport. Mock only its test Event object;
  // real installed Firefox also exercises actual keyboard and pointer input.
  const event = new (doc.defaultView?.Event ?? Event)(type, { cancelable: true, bubbles: true });
  Object.defineProperty(event, 'isTrusted', { value: trusted });
  target?.dispatchEvent(event);
}

function click(target: Element | null, doc: Document, trusted = true): void {
  dispatch(target, doc, 'click', trusted);
}

describe('createPageToast', () => {
  it('mounts an isolated shadow host with cover thumb, status line, title and controls', () => {
    const doc = setupDom();
    const toast = createPageToast(doc);
    toast.show({
      mode: 'scrobbling',
      undoUntil: Date.now() + 15_000,
      title: 'Attack on Titan',
      detail: 'S1E12',
      posterText: 'Ep 12',
      tint: {
        posterGradient: 'linear-gradient(140deg, #333a5e 0%, #12141f 100%)',
        glowA: 'rgba(96, 110, 180, 0.38)',
        cardTop: '#333a5e',
        cardBot: '#12141f',
      },
      onCancel: () => {},
    });

    const { host, root } = rootOf(doc);
    expect(host).not.toBeNull();
    const status = root.querySelector('[role="status"]');
    expect(status).not.toBeNull();
    const text = status?.textContent ?? '';
    expect(text).toContain('Queued to send · S1E12');
    expect(text).toContain('Attack on Titan');

    const thumb = root.querySelector('[data-thumb]');
    expect(thumb).not.toBeNull();
    expect(thumb?.getAttribute('style') ?? '').toContain('linear-gradient');
    const cardStyle = status?.getAttribute('style') ?? '';
    expect(cardStyle).toContain('#333a5e');
    expect(cardStyle).toContain('#12141f');
    expect(cardStyle).toContain('rgba(96, 110, 180, 0.38)');

    expect(root.querySelector('button[data-action="cancel"]')).not.toBeNull();
    const dismiss = root.querySelector('button[data-action="dismiss"]');
    expect(dismiss).not.toBeNull();
    expect(dismiss?.innerHTML ?? '').toContain('<svg');
  });

  it('edits a started title only after an acknowledged review request', async () => {
    const doc = setupDom();
    const toast = createPageToast(doc);
    const onReviewTitle = vi.fn(async (_title: string) => true);
    toast.show({ mode: 'started', title: 'Original', onCancel: () => {}, onReviewTitle });
    const { root } = rootOf(doc);
    click(root.querySelector('[data-action="edit"]'), doc);
    const input = root.querySelector<HTMLInputElement>('input')!;
    input.value = 'Corrected';
    click(root.querySelector('[data-action="save-review"]'), doc);
    await vi.waitFor(() => {
      expect(onReviewTitle).toHaveBeenCalledWith('Corrected');
      expect(root.querySelector('.eyebrow')?.textContent).toBe('Title saved for review');
      expect(root.querySelector('.title')?.textContent).toBe('Corrected');
    });
    toast.hide();
  });

  it('preserves the original title when a review request is refused', async () => {
    const doc = setupDom();
    const toast = createPageToast(doc);
    const onReviewTitle = vi.fn(async (_title: string) => false);
    toast.show({ mode: 'started', title: 'Original', onCancel: () => {}, onReviewTitle });
    const { root } = rootOf(doc);
    click(root.querySelector('[data-action="edit"]'), doc);
    root.querySelector<HTMLInputElement>('input')!.value = 'Corrected';
    click(root.querySelector('[data-action="save-review"]'), doc);
    await vi.waitFor(() => {
      expect(root.querySelector('.review [role="status"]')?.textContent).toBe(
        'Capture changed or is no longer editable.',
      );
      expect(root.querySelector('.title')?.textContent).toBe('Original');
    });
    toast.hide();
  });

  it('does not replace a cancellation with a late title acknowledgement', async () => {
    const doc = setupDom();
    const toast = createPageToast(doc);
    let acknowledge!: (accepted: boolean) => void;
    const onReviewTitle = () =>
      new Promise<boolean>((resolve) => {
        acknowledge = resolve;
      });
    toast.show({ mode: 'started', title: 'Original', onCancel: () => true, onReviewTitle });
    const { root } = rootOf(doc);
    click(root.querySelector('[data-action="edit"]'), doc);
    root.querySelector<HTMLInputElement>('input')!.value = 'Corrected';
    click(root.querySelector('[data-action="save-review"]'), doc);
    click(root.querySelector('[data-action="cancel"]'), doc);
    acknowledge(true);
    await Promise.resolve();
    expect(root.querySelector('.eyebrow')?.textContent).toBe('Cancelled');
    expect(root.querySelector('.title')?.textContent).toBe('Original');
    toast.hide();
  });

  it('does not allow a host-page synthetic click to block a title', () => {
    const doc = setupDom();
    const toast = createPageToast(doc);
    const onBlockTitle = vi.fn(async () => true);
    toast.show({ mode: 'started', title: 'Original', onCancel: () => {}, onBlockTitle });
    const { root } = rootOf(doc);
    const block = root.querySelector<HTMLButtonElement>('[data-action="block"]')!;
    expect(block.style.display).toBe('');
    click(block, doc, false);
    expect(onBlockTitle).not.toHaveBeenCalled();
    toast.hide();
  });

  it('rejects a form submission without a trusted Save control gesture', () => {
    const doc = setupDom();
    const toast = createPageToast(doc);
    const onReviewTitle = vi.fn(async () => true);
    const onCancel = vi.fn();
    const onDismiss = vi.fn();
    toast.show({ mode: 'started', title: 'Original', onCancel, onDismiss, onReviewTitle });
    const { host, root } = rootOf(doc);
    const form = root.querySelector('form')!;
    click(root.querySelector('[data-action="edit"]'), doc, false);
    expect(form.hidden).toBe(true);
    click(root.querySelector('[data-action="edit"]'), doc);
    expect(form.hidden).toBe(false);
    dispatch(form, doc, 'submit');
    click(root.querySelector('[data-action="save-review"]'), doc, false);
    click(root.querySelector('[data-action="cancel"]'), doc, false);
    click(root.querySelector('[data-action="dismiss"]'), doc, false);
    expect(onReviewTitle).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(onDismiss).not.toHaveBeenCalled();
    expect(host?.getAttribute('data-visible')).toBe('true');
    toast.hide();
  });

  it('relocates an existing toast when container fullscreen changes', () => {
    const doc = setupDom();
    const player = doc.createElement('div');
    doc.body.appendChild(player);
    const toast = createPageToast(doc);
    toast.show({ mode: 'started', title: 'Fixture', onCancel: () => {} });
    const host = rootOf(doc).host;
    expect(host?.parentElement).toBe(doc.body);
    Object.defineProperty(doc, 'fullscreenElement', { configurable: true, value: player });
    doc.dispatchEvent(new (doc.defaultView?.Event ?? Event)('fullscreenchange'));
    expect(host?.parentElement).toBe(player);
    Object.defineProperty(doc, 'fullscreenElement', { configurable: true, value: null });
    doc.dispatchEvent(new (doc.defaultView?.Event ?? Event)('fullscreenchange'));
    expect(host?.parentElement).toBe(doc.body);
    toast.hide();
  });

  it('shows a plain tracking state with no percent sign anywhere', () => {
    const doc = setupDom();
    const toast = createPageToast(doc);
    toast.show({
      mode: 'tracking',
      title: 'Solo Leveling',
      detail: 'Ch 4',
      onCancel: () => {},
    });

    const { root } = rootOf(doc);
    const text = root.querySelector('[role="status"]')?.textContent ?? '';
    expect(text).toContain('Tracking · Ch 4');
    expect(text).not.toContain('%');
  });

  it('activates the countdown bar only while scrobbling', () => {
    const doc = setupDom();
    const toast = createPageToast(doc);
    toast.show({
      mode: 'scrobbling',
      title: 'X',
      undoUntil: Date.now() + 15_000,
      onCancel: () => {},
    });
    expect(rootOf(doc).root.querySelector('.countdown')?.getAttribute('data-countdown')).toBe(
      'active',
    );

    toast.show({ mode: 'tracking', title: 'X', onCancel: () => {} });
    expect(rootOf(doc).root.querySelector('.countdown')?.getAttribute('data-countdown')).toBe(
      'idle',
    );
  });

  it('cancel switches to the cancelled state, hides the cancel button, and stops the countdown', () => {
    const doc = setupDom();
    const onCancel = vi.fn();
    const toast = createPageToast(doc);
    toast.show({
      mode: 'scrobbling',
      title: 'Inception',
      detail: 'Film',
      undoUntil: Date.now() + 15_000,
      onCancel,
    });

    const cancel = rootOf(doc).root.querySelector('button[data-action="cancel"]');
    click(cancel, doc);
    expect(onCancel).toHaveBeenCalledTimes(1);

    const { root } = rootOf(doc);
    expect(root.querySelector('[role="status"]')?.textContent ?? '').toContain('Cancelled');
    const hiddenCancel = root.querySelector('button[data-action="cancel"]') as HTMLElement | null;
    expect(hiddenCancel?.style.display).toBe('none');
    expect(root.querySelector('.countdown')?.getAttribute('data-countdown')).toBe('idle');
  });

  it('dismiss hides the toast and reports it through onDismiss', () => {
    const doc = setupDom();
    const onDismiss = vi.fn();
    const toast = createPageToast(doc);
    toast.show({ mode: 'tracking', title: 'X', onCancel: () => {}, onDismiss });

    const dismiss = rootOf(doc).root.querySelector('button[data-action="dismiss"]');
    click(dismiss, doc);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(rootOf(doc).host?.getAttribute('data-visible')).toBe('false');
  });
});

describe('persisted undo state', () => {
  it.each([
    ['saved-local', 'Saved on this device'],
    ['needs-review', 'Needs review in History'],
    ['scrobbling', 'Queued to send'],
  ] as const)('shows %s without an invented undo window', (mode, label) => {
    const doc = setupDom();
    const toast = createPageToast(doc);
    const onCancel = vi.fn();
    toast.show({ mode, title: 'Fixture', onCancel });
    const { root } = rootOf(doc);
    const cancel = root.querySelector<HTMLElement>('.cancel')!;
    expect(root.querySelector('.eyebrow')?.textContent).toBe(label);
    expect(root.querySelector('.countdown')?.getAttribute('data-countdown')).toBe('idle');
    expect(cancel.style.display).toBe('none');
    click(cancel, doc);
    expect(onCancel).not.toHaveBeenCalled();
    toast.hide();
  });

  it('uses the actual deadline and hides undo when it has expired', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1000);
      const doc = setupDom();
      const toast = createPageToast(doc);
      toast.show({ mode: 'scrobbling', title: 'Fixture', undoUntil: 6000, onCancel: () => true });
      const root = rootOf(doc).root;
      expect((root.querySelector('.countdown') as HTMLElement).style.animationDuration).toBe(
        '5000ms',
      );
      toast.show({ mode: 'scrobbling', title: 'Fixture', undoUntil: 1000, onCancel: () => false });
      expect((root.querySelector('.cancel') as HTMLElement).style.display).toBe('none');
      expect(root.querySelector('.countdown')?.getAttribute('data-countdown')).toBe('idle');
      toast.hide();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not report success when a claimed delivery refuses undo', async () => {
    const doc = setupDom();
    const toast = createPageToast(doc);
    toast.show({
      mode: 'scrobbling',
      title: 'Fixture',
      undoUntil: Date.now() + 15_000,
      onCancel: async () => false,
    });
    click(rootOf(doc).root.querySelector('.cancel'), doc);
    await Promise.resolve();
    expect(rootOf(doc).root.querySelector('[role="status"]')?.textContent).toContain(
      'Cancellation not confirmed',
    );
    toast.hide();
  });
});
