import { isManualHistoryRecord } from './manual-history-record';
import { get, update } from './storage';
import type { Backend, ScrobbleEvent } from '../types';
import type { ScrobbleThresholds } from './tracker';

export const SITE_POLICY_KEY = 'site-policy:v1';
export interface SitePolicy {
  origin: string;
  destinations?: string[];
  thresholds?: Partial<ScrobbleThresholds>;
}
export function siteOrigin(raw: string): string | undefined {
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}
export function validSitePolicy(raw: unknown): raw is SitePolicy {
  if (!raw || typeof raw !== 'object') return false;
  const policy = raw as SitePolicy;
  if (typeof policy.origin !== 'string' || siteOrigin(policy.origin) !== policy.origin)
    return false;
  if (
    policy.destinations !== undefined &&
    (!Array.isArray(policy.destinations) ||
      policy.destinations.length > 20 ||
      !policy.destinations.every(
        (id) => typeof id === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(id),
      ) ||
      new Set(policy.destinations).size !== policy.destinations.length)
  )
    return false;
  if (policy.thresholds !== undefined) {
    if (
      !policy.thresholds ||
      typeof policy.thresholds !== 'object' ||
      Array.isArray(policy.thresholds)
    )
      return false;
    for (const [key, value] of Object.entries(policy.thresholds)) {
      if (!Number.isFinite(value)) return false;
      if (key === 'videoThreshold' || key === 'readingThreshold') {
        if (value < 0 || value > 1) return false;
      } else if (key === 'minDurationSeconds' || key === 'readingDwellSeconds') {
        if (value <= 0 || value > 86400) return false;
      } else return false;
    }
  }
  return true;
}
export function sitePolicies(raw: unknown): SitePolicy[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 100 || !raw.every(validSitePolicy))
    throw new Error('Invalid site policy data.');
  if (new Set(raw.map((rule) => rule.origin)).size !== raw.length)
    throw new Error('Conflicting site policies.');
  return raw;
}
export async function loadSitePolicies(): Promise<SitePolicy[]> {
  return sitePolicies(await get(SITE_POLICY_KEY));
}
export class SitePolicyConflictError extends Error {
  constructor() {
    super('Site policy changed in another tab. Nothing was changed.');
    this.name = 'SitePolicyConflictError';
  }
}

function requirePolicyLock(): void {
  if (typeof navigator === 'undefined' || typeof navigator.locks?.request !== 'function')
    throw new Error('Cross-tab locking is unavailable. The site policy was not changed.');
}

/** Undefined review means create-only. An existing record must be reviewed before replacement. */
export async function saveSitePolicy(rule: SitePolicy, reviewed?: SitePolicy): Promise<void> {
  if (
    !validSitePolicy(rule) ||
    (reviewed && (!validSitePolicy(reviewed) || reviewed.origin !== rule.origin))
  )
    throw new Error('Invalid site policy.');
  requirePolicyLock();
  const snapshot = JSON.stringify(reviewed);
  await update(SITE_POLICY_KEY, (raw) => {
    const rows = sitePolicies(raw);
    const existing = rows.find((item) => item.origin === rule.origin);
    if (JSON.stringify(existing) !== snapshot) throw new SitePolicyConflictError();
    if (existing) return rows.map((item) => (item.origin === rule.origin ? rule : item));
    if (rows.length >= 100) throw new Error('At most 100 site policies.');
    return [...rows, rule];
  });
}

/** Removal can broaden future routing. It must name the exact reviewed rule, not only its origin. */
export async function removeSitePolicy(reviewed: SitePolicy): Promise<void> {
  if (!validSitePolicy(reviewed)) throw new Error('Invalid site policy.');
  requirePolicyLock();
  const snapshot = JSON.stringify(reviewed);
  await update(SITE_POLICY_KEY, (raw) => {
    const rows = sitePolicies(raw);
    const existing = rows.find((rule) => rule.origin === reviewed.origin);
    if (JSON.stringify(existing) !== snapshot) throw new SitePolicyConflictError();
    return rows.filter((rule) => rule.origin !== reviewed.origin);
  });
}
export function policyFor(url: string, rules: readonly SitePolicy[]): SitePolicy | undefined {
  return rules.find((rule) => rule.origin === siteOrigin(url));
}
export function restrictThresholds(
  global: ScrobbleThresholds,
  rule?: SitePolicy,
): ScrobbleThresholds {
  const overrides = rule?.thresholds ?? {};
  return {
    videoThreshold: Math.max(global.videoThreshold, overrides.videoThreshold ?? 0),
    minDurationSeconds: Math.max(global.minDurationSeconds, overrides.minDurationSeconds ?? 0),
    readingThreshold: Math.max(global.readingThreshold, overrides.readingThreshold ?? 0),
    readingDwellSeconds: Math.max(global.readingDwellSeconds, overrides.readingDwellSeconds ?? 0),
  };
}
export function allowedCandidates<T extends Pick<Backend, 'id'>>(
  event: ScrobbleEvent,
  candidates: readonly T[],
  rules: readonly SitePolicy[],
): T[] {
  if (
    isManualHistoryRecord(event) ||
    [
      'custom-video',
      'custom-reader',
      'custom-audio',
      'local-audio-fallback',
      'local-structured-reading',
      'local-structured-video',
      'custom-podcast',
      'custom-audiobook',
      'custom-article',
      'custom-pdf',
    ].includes(event.state.connectorId)
  )
    return [];
  const selected = policyFor(event.state.url, rules)?.destinations;
  return candidates.filter(
    (backend) =>
      (selected === undefined || selected.includes(backend.id)) &&
      (event.destinationIds === undefined || event.destinationIds.includes(backend.id)),
  );
}
export async function siteCandidates<T extends Pick<Backend, 'id'>>(
  event: ScrobbleEvent,
  candidates: readonly T[],
): Promise<T[]> {
  try {
    return allowedCandidates(event, candidates, await loadSitePolicies());
  } catch {
    return [];
  }
}
