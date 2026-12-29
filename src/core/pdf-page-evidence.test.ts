import { describe, expect, it } from 'vitest';
import { choosePdfPage, pdfObservation, visiblePdfPage } from './pdf-page-evidence';
import type { MediaState } from '../types';
const base: MediaState = {
  connectorId: 'custom-pdf',
  kind: 'movie',
  url: 'https://example.com/viewer',
  rawTitle: 'Book',
  position: 2,
  duration: 3,
  progress: 2 / 3,
  paused: false,
  capturedAt: 1000,
};
describe('local PDF page evidence', () => {
  it('rejects nonconsecutive, ambiguous and invisible pages', () => {
    expect(
      choosePdfPage([
        { page: 1, area: 0 },
        { page: 2, area: 100 },
        { page: 3, area: 20 },
      ]),
    ).toEqual({ page: 2, pages: 3 });
    expect(choosePdfPage([{ page: 2, area: 100 }])).toBeUndefined();
    expect(
      choosePdfPage([
        { page: 1, area: 100 },
        { page: 2, area: 100 },
      ]),
    ).toBeUndefined();
    expect(choosePdfPage([{ page: 1, area: 0 }])).toBeUndefined();
  });
  it.each(['opacity', 'overflow', 'aria-hidden'] as const)(
    'excludes a large PDF page hidden by its %s ancestor instead of losing the visible page',
    (mode) => {
      const box = (left: number, top: number, width: number, height: number) => ({
        left,
        top,
        width,
        height,
        bottom: top + height,
        right: left + width,
      });
      class Node {
        parentElement: Node | null = null;
        readonly dataset: { pageNumber?: string };
        readonly style = {
          visibility: 'visible',
          display: 'block',
          opacity: '1',
          contentVisibility: 'visible',
          overflowX: 'visible',
          overflowY: 'visible',
        };
        hidden = false;
        constructor(
          readonly rect: ReturnType<typeof box>,
          page?: number,
        ) {
          this.dataset = { pageNumber: page?.toString() };
        }
        getBoundingClientRect() {
          return this.rect;
        }
        matches() {
          return this.hidden;
        }
      }
      const container = Object.assign(new Node(box(0, 0, 700, 500)), {
        querySelectorAll: () => [visible, preloaded],
      });
      const wrapper = new Node(box(0, 0, 650, 10));
      const visible = new Node(box(0, 0, 260, 205), 1);
      const preloaded = new Node(box(0, 35, 650, 400), 2);
      visible.parentElement = wrapper.parentElement = container;
      preloaded.parentElement = wrapper;
      const doc = {
        defaultView: {
          innerWidth: 800,
          innerHeight: 600,
          getComputedStyle: (el: Node) => el.style,
        },
      };
      const readPage = () =>
        visiblePdfPage(container as unknown as HTMLElement, doc as unknown as Document);
      expect(readPage()).toEqual({ page: 2, pages: 2 });
      if (mode === 'opacity') wrapper.style.opacity = '0';
      if (mode === 'overflow') wrapper.style.overflowY = 'hidden';
      if (mode === 'aria-hidden') wrapper.hidden = true;
      expect(readPage()).toEqual({ page: 1, pages: 2 });
    },
  );

  it('restarts same-page dwell after an interruption without losing the stable page bookmark', () => {
    const first = pdfObservation(undefined, base, 'one')!;
    const prior = pdfObservation(first, { ...base, capturedAt: 11000 }, 'one')!;
    const next = pdfObservation(prior, { ...base, capturedAt: 21000 }, 'one', 17000)!;
    expect(next).toMatchObject({ id: first.id, page: 2, dwellMs: 0, lastPageAt: first.lastPageAt });
    expect(pdfObservation(next, { ...base, capturedAt: 31000 }, 'one', 17000)?.dwellMs).toBe(10000);
  });

  it('keeps only current page evidence and never infers completion', () => {
    const row = pdfObservation(undefined, base, 'one')!;
    const next = pdfObservation(row, { ...base, capturedAt: 11000 }, 'one')!;
    expect(next.dwellMs).toBe(10000);
    expect(pdfObservation(next, { ...base, position: 3, capturedAt: 21000 }, 'one')).toMatchObject({
      page: 3,
      dwellMs: 0,
    });
    expect(pdfObservation(next, { ...base, capturedAt: 21000 }, 'other')).toBe(next);
    expect(pdfObservation(next, { ...base, paused: true, capturedAt: 21000 }, 'one')).toBe(next);
    expect(
      pdfObservation(undefined, { ...base, url: base.url + '?token=secret' }, 'one'),
    ).toBeUndefined();
  });
});
