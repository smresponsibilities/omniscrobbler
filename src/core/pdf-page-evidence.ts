import type { MediaState } from '../types';
import { get, set, update, withStorageLock } from './storage';
import { renderedPlayerArea } from './player-visual-evidence';

export const PDF_OBSERVATIONS_KEY = 'pdf-observations:v1';
export interface PdfPageEvidence {
  page: number;
  pages: number;
}
interface PageArea {
  page: number;
  area: number;
}

/** Reject partial page lists, duplicate numbering, ties and invisible surfaces. */
export function choosePdfPage(rows: PageArea[]): PdfPageEvidence | undefined {
  if (
    !rows.length ||
    rows.length > 10000 ||
    rows.some(
      (row) =>
        !Number.isSafeInteger(row.page) ||
        row.page < 1 ||
        row.page > rows.length ||
        !Number.isFinite(row.area) ||
        row.area < 0,
    ) ||
    new Set(rows.map((row) => row.page)).size !== rows.length
  )
    return undefined;
  const sorted = [...rows].sort((a, b) => b.area - a.area);
  const top = sorted[0]!;
  if (top.area <= 0 || (sorted[1] && sorted[1].area >= top.area * 0.95)) return undefined;
  return { page: top.page, pages: rows.length };
}
const CLIPS = /^(auto|scroll|hidden|clip|overlay)$/;
const HIDDEN = '[hidden], [aria-hidden="true"]';

export function visiblePdfPage(container: HTMLElement, doc: Document): PdfPageEvidence | undefined {
  const view = doc.defaultView;
  if (!view || container === doc.body || container === doc.documentElement) return undefined;
  const root = container.getBoundingClientRect();
  const pages = container.querySelectorAll<HTMLElement>('.page[data-page-number]');
  if (pages.length > 10000) return undefined;

  const ancestors = new Map<Element, { hidden: boolean; x: boolean; y: boolean; box?: DOMRect }>();
  function ancestor(element: Element) {
    const prior = ancestors.get(element);
    if (prior || !view) return prior;
    const style = view.getComputedStyle(element);
    const hidden =
      element.matches(HIDDEN) ||
      style.display === 'none' ||
      style.opacity === '0' ||
      style.contentVisibility === 'hidden';
    const x = CLIPS.test(style.overflowX);
    const y = CLIPS.test(style.overflowY);
    const result = { hidden, x, y, box: x || y ? element.getBoundingClientRect() : undefined };
    ancestors.set(element, result);
    return result;
  }

  const rows = Array.from(pages, (element) => {
    const page = Number(element.dataset.pageNumber);
    const rect = element.getBoundingClientRect();
    let left = Math.max(rect.left, root.left, 0);
    let top = Math.max(rect.top, root.top, 0);
    let right = Math.min(rect.right, root.right, view.innerWidth);
    let bottom = Math.min(rect.bottom, root.bottom, view.innerHeight);
    if (
      !(right > left && bottom > top) ||
      !renderedPlayerArea(element) ||
      view.getComputedStyle(element).visibility !== 'visible'
    )
      return { page, area: 0 };

    // A preloaded PDF page may retain a large DOM box while its wrapper is
    // transparent or clips all of it. Only the remaining visible area votes.
    for (let parent: Element | null = element; parent; parent = parent.parentElement) {
      const result = ancestor(parent);
      if (!result || result.hidden) return { page, area: 0 };
      if (!result.box) continue;
      if (result.x) {
        left = Math.max(left, result.box.left);
        right = Math.min(right, result.box.right);
      }
      if (result.y) {
        top = Math.max(top, result.box.top);
        bottom = Math.min(bottom, result.box.bottom);
      }
      if (!(right > left && bottom > top)) return { page, area: 0 };
    }
    const area = (right - left) * (bottom - top);
    return { page, area: Number.isFinite(area) ? area : 0 };
  });
  return choosePdfPage(rows);
}
export interface PdfObservation extends PdfPageEvidence {
  id: string;
  url: string;
  title: string;
  owner: string;
  at: number;
  dwellMs: number;
  lastPageAt: number;
}
export function pdfObservation(
  prior: PdfObservation | undefined,
  state: MediaState,
  owner: string,
  attentionInterruptedAt?: number,
): PdfObservation | undefined {
  if (
    state.connectorId !== 'custom-pdf' ||
    state.kind !== 'movie' ||
    state.paused ||
    !owner ||
    !Number.isSafeInteger(state.position) ||
    !Number.isSafeInteger(state.duration) ||
    state.position! < 1 ||
    state.duration! > 10000 ||
    state.position! > state.duration! ||
    !Number.isSafeInteger(state.capturedAt) ||
    state.capturedAt < 0 ||
    !state.rawTitle.trim() ||
    state.rawTitle.length > 500
  )
    return prior;
  let url: URL;
  try {
    url = new URL(state.url);
  } catch {
    return prior;
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname === '/' ||
    url.href.length > 2000
  )
    return prior;
  const page = state.position!,
    pages = state.duration!;
  if (
    prior &&
    (state.capturedAt <= prior.at || (prior.owner !== owner && state.capturedAt - prior.at < 30000))
  )
    return prior;
  const same =
    prior && prior.url === url.href && prior.title === state.rawTitle && prior.pages === pages;
  if (!same)
    return {
      id: crypto.randomUUID(),
      url: url.href,
      title: state.rawTitle,
      owner,
      page,
      pages,
      at: state.capturedAt,
      lastPageAt: state.capturedAt,
      dwellMs: 0,
    };
  const elapsed = state.capturedAt - prior.at;
  return {
    ...prior,
    owner,
    page,
    at: state.capturedAt,
    lastPageAt: prior.page === page ? prior.lastPageAt : state.capturedAt,
    dwellMs:
      prior.page === page &&
      owner === prior.owner &&
      elapsed <= 15000 &&
      (attentionInterruptedAt === undefined || attentionInterruptedAt < prior.at)
        ? Math.min(86400000, prior.dwellMs + elapsed)
        : 0,
  };
}
function read(raw: unknown): PdfObservation[] {
  if (raw === undefined || raw === null) return [];
  if (
    !Array.isArray(raw) ||
    raw.length > 500 ||
    raw.some(
      (r) =>
        !r ||
        typeof r.id !== 'string' ||
        typeof r.url !== 'string' ||
        typeof r.title !== 'string' ||
        !Number.isSafeInteger(r.page) ||
        !Number.isSafeInteger(r.pages) ||
        r.page < 1 ||
        r.pages > 10000 ||
        r.page > r.pages ||
        !Number.isSafeInteger(r.at),
    )
  )
    throw new Error('Invalid PDF observations.');
  return raw;
}
export async function listPdfObservations() {
  return read(await get(PDF_OBSERVATIONS_KEY));
}
export async function removePdfObservation(id: string) {
  await update(PDF_OBSERVATIONS_KEY, (raw) => read(raw).filter((r) => r.id !== id));
}
export async function recordPdfObservation(
  state: MediaState,
  owner: string,
  canCapture: () => Promise<boolean>,
  attentionInterruptedAt?: number,
) {
  await withStorageLock(PDF_OBSERVATIONS_KEY, async () => {
    const rows = read(await get(PDF_OBSERVATIONS_KEY));
    const prior = rows.find(
      (r) => r.url === state.url && r.title === state.rawTitle && r.pages === state.duration,
    );
    const next = pdfObservation(prior, state, owner, attentionInterruptedAt);
    if (!next || next === prior) return;
    const result = [next, ...rows.filter((r) => r.id !== next.id)];
    if (
      result.length > 500 ||
      new TextEncoder().encode(JSON.stringify(result)).length > 1024 * 1024
    )
      throw new Error('PDF observation limit reached.');
    if (await canCapture()) await set(PDF_OBSERVATIONS_KEY, result);
  });
}
