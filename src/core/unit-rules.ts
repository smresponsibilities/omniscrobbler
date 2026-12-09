import type { ScrobbleEvent } from '../types';
import { get, update } from './storage';

export const UNIT_RULES_KEY = 'unit-mapping-rules';

export interface UnitRule {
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
    !integer(rule.first, 0) ||
    !integer(rule.last, rule.first) ||
    !integer(rule.targetFirst, 0) ||
    rule.targetFirst + rule.last - rule.first > 100000 ||
    !Number.isSafeInteger(rule.createdAt) ||
    rule.createdAt < 0
  )
    return false;
  return rule.kind === 'show'
    ? (rule.sourceSeason === undefined || integer(rule.sourceSeason, 0)) &&
        integer(rule.targetSeason, 0)
    : rule.sourceSeason === undefined && rule.targetSeason === undefined && rule.targetFirst >= 1;
}

export function unitRuleKey(rule: UnitRule): string {
  return JSON.stringify([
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
  if (!validUnitRule(rule)) throw new Error('Invalid episode rule.');
  await update(UNIT_RULES_KEY, (raw) => {
    const rules = unitRules(raw).filter((row) => unitRuleKey(row) !== unitRuleKey(rule));
    if (
      rules.some(
        (row) =>
          row.hostname === rule.hostname &&
          row.title === rule.title &&
          row.kind === rule.kind &&
          row.sourceSeason === rule.sourceSeason &&
          row.first <= rule.last &&
          rule.first <= row.last,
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
  if (state.episode === undefined || !Number.isSafeInteger(state.episode)) return event;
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
      rule.createdAt <= event.createdAt &&
      rule.hostname === hostname &&
      rule.kind === state.kind &&
      rule.title === state.rawTitle &&
      rule.sourceSeason === state.season &&
      episode >= rule.first &&
      episode <= rule.last,
  );
  const rule = matching[0];
  if (matching.length !== 1 || !rule) return event;
  return {
    ...event,
    capturedUnit: { season: state.season, episode: state.episode, chapter: state.chapter },
    state: {
      ...state,
      episode: rule.targetFirst + episode - rule.first,
      ...(rule.kind === 'show' ? { season: rule.targetSeason } : {}),
    },
    corrected: true,
  };
}
