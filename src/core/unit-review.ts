import { connectedBackends, registry } from '../backends';
import type { ResolvedMedia, ScrobbleEvent } from '../types';
import { accountIdentityFor } from './account-identity';
import { blocklist, eventBlocked } from './blocklist';
import { hasDataConsent } from './data-consent';
import { applicationLedger, usesLedger } from './ledger/runtime';
import { isLocalMangaOccurrence } from './media-identity';
import { hasUsableId } from './resolver';
import { siteCandidates } from './site-policy';
import { isTrackingAllowed } from './site-registration';
import { get } from './storage';
import {
  inspectEpisodeDelivery,
  loadUnitRules,
  requiresUnitReview,
  unitReviewSnapshot,
  type EpisodePreviewRow,
} from './unit-rules';

export interface EpisodeDeliveryReview {
  rows: EpisodePreviewRow[];
  reasons: string[];
  ready: boolean;
  basis: string;
  snapshot: string;
  units: ScrobbleEvent['destinationUnits'];
  accounts: Record<string, string>;
}

/** Only reads permission levels, credentials' local connection state, and current ledger/rules. */
export async function previewEpisodeReview(
  id: string,
  selected?: ResolvedMedia,
): Promise<EpisodeDeliveryReview | undefined> {
  if (!usesLedger()) return;
  const ledger = await applicationLedger();
  const event = await ledger.getEvent(id);
  if (
    !event ||
    event.status !== 'needs-confirmation' ||
    !requiresUnitReview(event.lastError) ||
    event.startedOnly ||
    isLocalMangaOccurrence(event)
  )
    return;
  const snapshot = unitReviewSnapshot(event);
  const destinationIds = [...new Set(event.destinationIds ?? [])].sort();
  const choice = selected ?? event.resolved;
  const candidate = { ...event, destinationIds, resolved: choice };
  const { rows, units, reason } = inspectEpisodeDelivery(candidate, await loadUnitRules(), true);
  const reasons: string[] = [];
  const allowed = await siteCandidates(candidate, registry);
  const supporting = allowed.filter(
    (backend) =>
      backend.supports.includes(event.state.kind) &&
      choice?.kind === event.state.kind &&
      hasUsableId(backend, choice),
  );
  const connected = await connectedBackends(supporting);
  const accounts: Record<string, string> = {};
  for (const row of rows) {
    const backend = allowed.find((item) => item.id === row.destination);
    let unavailable: string | undefined;
    if (!backend) unavailable = 'No longer allowed by this site’s destination selection.';
    else if (!supporting.some((item) => item.id === row.destination))
      unavailable = 'Select the correct series identity for this destination.';
    else if (!connected.some((item) => item.id === row.destination))
      unavailable = 'Destination is not connected.';
    else if (!(await hasDataConsent(backend.capabilities.consentFeature)))
      unavailable = 'Destination data permission is not granted.';
    else {
      const account = await accountIdentityFor(await get(`backends:${row.destination}`));
      if (account) accounts[row.destination] = account;
      else unavailable = 'Destination account could not be verified.';
    }
    if (unavailable) {
      reasons.push(`${row.destination}: ${unavailable}`);
      // Keep a numerical conflict visible even if the destination is also unavailable.
      row.reason = row.reason ? `${row.reason} ${unavailable}` : unavailable;
    }
  }
  if (Object.keys(event.delivered).length)
    reasons.push('This occurrence already has delivery evidence. Inspect it in Accounts.');
  if (!destinationIds.length) reasons.push('No destinations were saved for this occurrence.');
  if (reason) reasons.push('Delivery is held until all episode numbers match.');
  if (eventBlocked(candidate, await blocklist())) reasons.push('This title or site is blocked.');
  if (!(await isTrackingAllowed(event.state.url)))
    reasons.push('Tracking permission for the source is not active.');
  const current = await ledger.getEvent(id);
  if (!current || unitReviewSnapshot(current) !== snapshot) return;
  const basis = JSON.stringify([snapshot, choice, rows, reasons, accounts]);
  return { rows, reasons, ready: reasons.length === 0, basis, snapshot, units, accounts };
}
