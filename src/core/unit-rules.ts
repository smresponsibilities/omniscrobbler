import type { ScrobbleEvent } from '../types';
import { get, update } from './storage';
import { validObservedEpisode } from './episode-evidence';

export const UNIT_RULES_KEY = 'unit-mapping-rules';
export const UNIT_REVIEW_REQUIRED = 'destination-unit-conflict';
export const UNIT_NUMBER_REQUIRED = 'destination-unit-unmapped';
export type UnitReviewReason = typeof UNIT_REVIEW_REQUIRED | typeof UNIT_NUMBER_REQUIRED;

export function requiresUnitReview(value: string | undefined): value is UnitReviewReason {
  return value === UNIT_REVIEW_REQUIRED || value === UNIT_NUMBER_REQUIRED;
}

export class DestinationUnitConflictError extends Error {
  constructor(readonly reason: UnitReviewReason = UNIT_REVIEW_REQUIRED) {
    super(
      reason === UNIT_NUMBER_REQUIRED
        ? 'Destination needs an explicitly mapped whole episode number.'
        : 'Destination episode mapping conflicts with resolved identity; review the rule before queueing.',
    );
    this.name = 'DestinationUnitConflictError';
  }
}

export const UNIT_DESTINATIONS = ['trakt', 'simkl', 'anilist', 'mal'] as const;
export type UnitDestination = (typeof UNIT_DESTINATIONS)[number];

export interface UnitRule {
  destination?: UnitDestination;
  providerId?: string;
  hostname: string;
  title: string;
  kind: 'anime' | 'show';
  sourceSeason?: number;
  first: number;
  last: number;
  targetFirst: number;
  targetSeason?: number;
  createdAt: number;
}

function integer(value: unknown, min: number): value is number {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= 100000
  );
}

export function validUnitRule(raw: unknown): raw is UnitRule {
  if (!raw || typeof raw !== 'object') return false;
  const rule = raw as UnitRule;
  if (
    typeof rule.hostname !== 'string' ||
    !/^[a-z0-9.-]{1,253}$/.test(rule.hostname) ||
    typeof rule.title !== 'string' ||
    rule.title.trim() !== rule.title ||
    !rule.title ||
    rule.title.length > 500 ||
    !['anime', 'show'].includes(rule.kind) ||
    !validObservedEpisode(rule.first) ||
    !validObservedEpisode(rule.last) ||
    rule.last < rule.first ||
    (!(Number.isSafeInteger(rule.first) && Number.isSafeInteger(rule.last)) &&
      rule.first !== rule.last) ||
    !integer(rule.targetFirst, 1) ||
    rule.targetFirst + (rule.last - rule.first) > 100000 ||
    !Number.isSafeInteger(rule.createdAt) ||
    rule.createdAt < 0
  )
    return false;
  if (rule.destination !== undefined) {
    if (
      !UNIT_DESTINATIONS.includes(rule.destination) ||
      typeof rule.providerId !== 'string' ||
      !/^[1-9][0-9]{0,14}$/.test(rule.providerId)
    )
      return false;
    if (rule.kind === 'show' && !['trakt', 'simkl'].includes(rule.destination)) return false;
    if (rule.kind === 'anime' && rule.destination === 'trakt') return false;
  } else if (rule.providerId !== undefined) return false;
  if (rule.sourceSeason !== undefined && !integer(rule.sourceSeason, 0)) return false;
  return rule.kind === 'show' ? integer(rule.targetSeason, 0) : rule.targetSeason === undefined;
}

function covers(rule: UnitRule, episode: number): boolean {
  // A range numbers whole episodes only; a fractional singleton is a distinct source unit.
  if (!Number.isSafeInteger(episode) || !Number.isSafeInteger(rule.first))
    return rule.first === episode && rule.last === episode;
  return episode >= rule.first && episode <= rule.last;
}

function overlaps(a: UnitRule, b: UnitRule): boolean {
  if (!Number.isSafeInteger(a.first) || !Number.isSafeInteger(b.first)) return a.first === b.first;
  return a.first <= b.last && b.first <= a.last;
}

export function unitRuleKey(rule: UnitRule): string {
  return JSON.stringify([
    ...(rule.destination ? [rule.destination] : []),
    rule.hostname,
    rule.title,
    rule.kind,
    rule.sourceSeason,
    rule.first,
    rule.last,
  ]);
}

export function unitRules(raw: unknown): UnitRule[] {
  return Array.isArray(raw) ? raw.slice(0, 100).filter(validUnitRule) : [];
}

export async function loadUnitRules(): Promise<UnitRule[]> {
  return unitRules(await get(UNIT_RULES_KEY));
}

export async function saveUnitRule(rule: UnitRule): Promise<void> {
  if (!validUnitRule(rule))
    throw new Error(
      'Use a whole-number range or repeat one exact fractional source. The destination must be a positive whole episode.',
    );
  await update(UNIT_RULES_KEY, (raw) => {
    const rules = unitRules(raw).filter((row) => unitRuleKey(row) !== unitRuleKey(rule));
    if (
      rules.some(
        (row) =>
          (row.destination === rule.destination || !row.destination || !rule.destination) &&
          row.hostname === rule.hostname &&
          row.title === rule.title &&
          row.kind === rule.kind &&
          row.sourceSeason === rule.sourceSeason &&
          overlaps(row, rule),
      )
    )
      throw new Error('Overlapping episode rules. Remove the earlier rule first.');
    if (rules.length >= 100) throw new Error('At most 100 episode rules.');
    return [...rules, rule];
  });
}

export async function removeUnitRule(key: string): Promise<void> {
  await update(UNIT_RULES_KEY, (raw) => unitRules(raw).filter((row) => unitRuleKey(row) !== key));
}

/** Rules operate on a completed occurrence, never tracker identity or observed coverage. */
export function applyUnitRule(event: ScrobbleEvent, rules: readonly UnitRule[]): ScrobbleEvent {
  if (event.startedOnly || event.capturedUnit || event.corrected || event.reviewTitle) return event;
  const state = event.state;
  if (!validObservedEpisode(state.episode)) return event;
  let hostname: string;
  try {
    hostname = new URL(state.url).hostname;
  } catch {
    return event;
  }
  const episode = state.episode;
  const matching = rules.filter(
    (rule) =>
      validUnitRule(rule) &&
      rule.destination === undefined &&
      rule.createdAt <= event.createdAt &&
      rule.hostname === hostname &&
      rule.kind === state.kind &&
      rule.title === state.rawTitle &&
      rule.sourceSeason === state.season &&
      covers(rule, episode),
  );
  const rule = matching[0];
  if (matching.length !== 1 || !rule) return event;
  return {
    ...event,
    capturedUnit: { season: state.season, episode: state.episode, chapter: state.chapter },
    state: {
      ...state,
      episode: rule.targetFirst + (episode - rule.first),
      ...(rule.kind === 'show' ? { season: rule.targetSeason } : {}),
    },
    corrected: true,
  };
}

export interface DestinationUnitConflict {
  destination: UnitDestination;
  reason: string;
}

export interface DestinationUnitPreview {
  units: ScrobbleEvent['destinationUnits'];
  conflicts: DestinationUnitConflict[];
}

/** Preview mappings without throwing so conflicts can be reviewed before queueing. */
export function previewDestinationUnits(
  event: ScrobbleEvent,
  rules: readonly UnitRule[],
  reviewedAfterCapture = false,
): DestinationUnitPreview {
  const conflicts: DestinationUnitConflict[] = [];
  const units: NonNullable<ScrobbleEvent['destinationUnits']> = {};
  const source = event.state;
  if (
    event.startedOnly ||
    event.corrected ||
    event.capturedUnit ||
    !event.resolved ||
    event.resolved.kind !== source.kind ||
    !validObservedEpisode(source.episode)
  )
    return { units: undefined, conflicts };
  let host: string;
  try {
    host = new URL(source.url).hostname;
  } catch {
    return { units: undefined, conflicts };
  }
  const episode = source.episode;
  for (const destination of UNIT_DESTINATIONS) {
    if (!event.destinationIds?.includes(destination)) continue;
    const matching = rules.filter(
      (rule) =>
        validUnitRule(rule) &&
        rule.destination === destination &&
        rule.hostname === host &&
        rule.title === source.rawTitle &&
        rule.kind === source.kind &&
        rule.sourceSeason === source.season &&
        (reviewedAfterCapture || rule.createdAt <= event.createdAt) &&
        covers(rule, episode),
    );
    if (!matching.length) continue;
    if (matching.length !== 1) {
      conflicts.push({ destination, reason: 'Overlapping destination episode rules.' });
      continue;
    }
    const rule = matching[0]!;
    if (String(event.resolved.ids[destination] ?? '') !== rule.providerId) {
      conflicts.push({
        destination,
        reason: 'Mapping provider identity does not match the resolved identity.',
      });
      continue;
    }
    units[destination] = {
      episode: rule.targetFirst + (episode - rule.first),
      ...(rule.kind === 'show' ? { season: rule.targetSeason } : {}),
      providerId: rule.providerId!,
    };
  }
  return { units: Object.keys(units).length ? units : undefined, conflicts };
}

/** Freeze on ordinary enqueue, not at delivery time. Explicit corrections take precedence. */
export function freezeDestinationUnits(
  event: ScrobbleEvent,
  rules: readonly UnitRule[],
  reviewedAfterCapture = false,
): ScrobbleEvent['destinationUnits'] {
  const preview = previewDestinationUnits(event, rules, reviewedAfterCapture);
  if (preview.conflicts.length) throw new DestinationUnitConflictError();
  const destinationNeedsEpisode = (destination: string) =>
    event.state.kind === 'show'
      ? destination === 'trakt' || destination === 'simkl'
      : event.state.kind === 'anime' &&
        (destination === 'simkl' || destination === 'anilist' || destination === 'mal');
  if (
    event.destinationIds?.some(
      (destination) =>
        destinationNeedsEpisode(destination) &&
        !integer(
          preview.units?.[destination as UnitDestination]?.episode ?? event.state.episode,
          1,
        ),
    )
  )
    throw new DestinationUnitConflictError(UNIT_NUMBER_REQUIRED);
  return preview.units;
}

/** Validated, bounded local projection. Unknown data cannot become a provider mutation. */
export function validatedDestinationUnits(
  raw: unknown,
  kind: ScrobbleEvent['state']['kind'],
): ScrobbleEvent['destinationUnits'] {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new Error('Invalid destination units.');
  const units: NonNullable<ScrobbleEvent['destinationUnits']> = {};
  for (const [key, value] of Object.entries(raw)) {
    const id = key as UnitDestination;
    const unit = value as { episode?: unknown; season?: unknown; providerId?: unknown } | null;
    if (
      !UNIT_DESTINATIONS.includes(id) ||
      !unit ||
      typeof unit !== 'object' ||
      !integer(unit.episode, 1) ||
      typeof unit.providerId !== 'string' ||
      !/^[1-9][0-9]{0,14}$/.test(unit.providerId) ||
      (kind === 'show'
        ? !['trakt', 'simkl'].includes(id) || !integer(unit.season, 0)
        : kind !== 'anime' || id === 'trakt' || unit.season !== undefined)
    )
      throw new Error('Invalid destination unit.');
    units[id] = {
      episode: unit.episode,
      ...(typeof unit.season === 'number' ? { season: unit.season } : {}),
      providerId: unit.providerId,
    };
  }
  return Object.keys(units).length ? units : undefined;
}

export function projectDestinationUnit(event: ScrobbleEvent, destination: string): ScrobbleEvent {
  const { destinationUnits, ...base } = event;
  const unit = validatedDestinationUnits(destinationUnits, event.state.kind)?.[
    destination as UnitDestination
  ];
  if (!unit) return base;
  if (String(event.resolved?.ids[destination as UnitDestination] ?? '') !== unit.providerId)
    throw new Error('Frozen mapping identity changed.');
  return { ...base, state: { ...base.state, episode: unit.episode, season: unit.season } };
}
