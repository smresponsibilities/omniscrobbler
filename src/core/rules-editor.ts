import { cleanTitle, defaultRules, type CleanRule } from './resolver/clean';
import { get, update } from './storage';
import { safeRegex } from './safe-regex';

/** Serialized form of a rule as it crosses storage and the editor UI. */
export interface RuleInput {
  name: string;
  source: string;
  flags?: string;
  replacement?: string;
  enabled?: boolean;
}

const SETTINGS_KEY = 'settings';
const RULES_FIELD = 'cleanupRules';

interface Settings {
  cleanupRulesRevision?: string;
  cleanupRules?: Array<{
    name: string;
    source: string;
    flags?: string;
    replacement: string;
    enabled: boolean;
  }>;
}

export interface ParseResult {
  rule?: CleanRule;
  error?: string;
}

/**
 * Compile a UI row into a CleanRule. An invalid regex is returned as `error`; it must
 * never reach the tracker (CS-026), so this is the only place a pattern is compiled.
 */
export function parseRule(input: RuleInput): ParseResult {
  if (
    !input ||
    typeof input.source !== 'string' ||
    typeof input.name !== 'string' ||
    (input.flags !== undefined && typeof input.flags !== 'string') ||
    (input.replacement !== undefined && typeof input.replacement !== 'string')
  ) {
    return { error: 'Invalid regex rule' };
  }
  const flags = input.flags ?? 'i';
  const reviewedDefault = defaultRules.some(
    (rule) => rule.pattern.source === input.source && rule.pattern.flags === flags,
  );
  if (
    (!reviewedDefault && !safeRegex(input.source, flags)) ||
    (input.replacement?.length ?? 0) > 200
  ) {
    return {
      error: 'Invalid regex: unsafe pattern length, repeated complex group or sticky flag',
    };
  }
  try {
    return {
      rule: {
        name: input.name,
        pattern: new RegExp(input.source, input.flags ?? 'i'),
        replacement: input.replacement ?? '',
        enabled: input.enabled ?? true,
      },
    };
  } catch {
    return { error: `Invalid regex: /${input.source}/${input.flags ?? ''}` };
  }
}

export interface RulePreview {
  /** the sample after the whole chain plus the draft has run */
  text: string;
  error?: string;
}

/**
 * Live preview for the rule editor: run the same `cleanTitle` the resolver runs, with the
 * draft appended (or replacing its reviewed user rule in place). An
 * invalid draft compiles to an error and the preview falls back to the stored chain.
 */
export function previewRules(
  sample: string,
  rules: readonly CleanRule[],
  draft: RuleInput,
  replaceUserAt = -1,
): RulePreview {
  const parsed = parseRule(draft);
  if (!draft.source) return { text: cleanTitle(sample, [...rules]) };
  if (!parsed.rule) return { text: cleanTitle(sample, [...rules]), error: parsed.error };
  const next = [...rules];
  if (replaceUserAt >= 0 && next[replaceUserAt]?.name === parsed.rule.name)
    next[replaceUserAt] = parsed.rule;
  else next.push(parsed.rule);
  return { text: cleanTitle(sample, next) };
}

async function readSettings(): Promise<Settings> {
  return ((await get(SETTINGS_KEY)) as Settings | undefined) ?? {};
}

export async function userRules(): Promise<CleanRule[]> {
  return parseStoredRules(await readSettings());
}

function parseStoredRules(settings: Settings): CleanRule[] {
  const stored = Array.isArray(settings.cleanupRules) ? settings.cleanupRules.slice(0, 100) : [];
  // Skip anything unparseable rather than poisoning the whole chain.
  return stored
    .map((row) => parseRule(row).rule)
    .filter((rule): rule is CleanRule => rule !== undefined);
}

function serializedRules(rules: readonly CleanRule[]) {
  return rules.map((rule) => ({
    name: rule.name,
    source: rule.pattern.source,
    flags: rule.pattern.flags,
    replacement: rule.replacement,
    enabled: rule.enabled,
  }));
}

function ruleBasis(settings: Settings, rules: readonly CleanRule[]): string {
  // The exact sequence matters: an unseen neighbor can change what a move or a
  // preview means. Compare serialized content as well as the saved revision.
  return JSON.stringify([settings.cleanupRulesRevision ?? null, serializedRules(rules)]);
}

export async function reviewedUserRules(): Promise<{ rules: CleanRule[]; basis: string }> {
  const settings = await readSettings();
  const rules = parseStoredRules(settings);
  return { rules, basis: ruleBasis(settings, rules) };
}

export class CleanupRulesChangedError extends Error {
  constructor() {
    super('Cleanup rules changed elsewhere.');
    this.name = 'CleanupRulesChangedError';
  }
}

async function editRules(
  edit: (rules: CleanRule[]) => CleanRule[],
  expectedBasis?: string,
): Promise<void> {
  await update(SETTINGS_KEY, (current) => {
    const settings = (current as Settings | undefined) ?? {};
    const stored = parseStoredRules(settings);
    if (expectedBasis !== undefined && expectedBasis !== ruleBasis(settings, stored))
      throw new CleanupRulesChangedError();
    return {
      ...current,
      cleanupRulesRevision: crypto.randomUUID(),
      [RULES_FIELD]: serializedRules(edit(stored)),
    };
  });
}

/** Validate then persist one user rule. Invalid regexes are rejected, never saved. */
export async function saveRule(input: RuleInput, expectedBasis?: string): Promise<ParseResult> {
  const parsed = parseRule(input);
  const rule = parsed.rule;
  if (!rule) return parsed;
  await editRules((rules) => {
    const existing = rules.findIndex((entry) => entry.name === rule.name);
    if (existing === -1) {
      if (rules.length >= 100) throw new Error('At most 100 cleanup rules.');
      rules.push(rule);
    } else rules[existing] = rule;
    return rules;
  }, expectedBasis);
  return parsed;
}

/** Options passes the exact reviewed chain to fence a stale toggle. */
export async function setRuleEnabled(
  name: string,
  enabled: boolean,
  expectedBasis?: string,
): Promise<void> {
  await editRules((rules) => {
    const rule = rules.find((entry) => entry.name === name);
    if (!rule) throw new Error('Rule no longer exists.');
    rule.enabled = enabled;
    return rules;
  }, expectedBasis);
}

export async function deleteRule(name: string, expectedBasis?: string): Promise<void> {
  await editRules((rules) => rules.filter((rule) => rule.name !== name), expectedBasis);
}

/** Move a user rule by -1/+1 within the user list (user rules always run after defaults). */
export async function moveRule(
  name: string,
  direction: number,
  expectedBasis?: string,
): Promise<void> {
  await editRules((rules) => {
    const from = rules.findIndex((rule) => rule.name === name);
    const to = from + direction;
    if (from === -1 || to < 0 || to >= rules.length) return rules;
    rules.splice(to, 0, ...rules.splice(from, 1));
    return rules;
  }, expectedBasis);
}

/**
 * The full ordered chain the resolver should use right now: defaults first, then user
 * rules. Read on every resolve; no caching; so an edit takes effect on the next
 * scrobble without reloading anything.
 */
export async function effectiveRuleSnapshot(): Promise<{ rules: CleanRule[]; revision: string }> {
  const settings = await readSettings();
  return {
    rules: [...defaultRules.map((rule) => ({ ...rule })), ...parseStoredRules(settings)],
    revision: settings.cleanupRulesRevision ?? 'initial',
  };
}

export async function effectiveRules(): Promise<CleanRule[]> {
  return (await effectiveRuleSnapshot()).rules;
}
