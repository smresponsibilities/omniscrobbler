import { cleanTitle, defaultRules, type CleanRule } from './resolver/clean';
import { get } from './storage';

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
 * Compile a UI row into a CleanRule. An invalid regex is returned as `error` — it must
 * never reach the tracker (CS-026), so this is the only place a pattern is compiled.
 */
export function parseRule(input: RuleInput): ParseResult {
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
 * draft appended, so what the user sees is exactly what the next scrobble will get. An
 * invalid draft compiles to an error and the preview falls back to the stored chain.
 */
export function previewRules(
  sample: string,
  rules: readonly CleanRule[],
  draft: RuleInput,
): RulePreview {
  const parsed = parseRule(draft);
  if (!draft.source) return { text: cleanTitle(sample, [...rules]) };
  if (!parsed.rule) return { text: cleanTitle(sample, [...rules]), error: parsed.error };
  return { text: cleanTitle(sample, [...rules, parsed.rule]) };
}

async function readSettings(): Promise<Settings> {
  return ((await get(SETTINGS_KEY)) as Settings | undefined) ?? {};
}

export async function userRules(): Promise<CleanRule[]> {
  const settings = await readSettings();
  const stored = settings.cleanupRules ?? [];
  // Skip anything unparseable rather than poisoning the whole chain.
  return stored
    .map((row) => parseRule(row).rule)
    .filter((rule): rule is CleanRule => rule !== undefined);
}

async function writeSettings(rules: Settings['cleanupRules']): Promise<void> {
  const current = await readSettings();
  const next = { ...current, [RULES_FIELD]: rules };
  await import('./storage').then((storage) => storage.set(SETTINGS_KEY, next));
}

/** Validate then persist one user rule. Invalid regexes are rejected, never saved. */
export async function saveRule(input: RuleInput): Promise<ParseResult> {
  const parsed = parseRule(input);
  if (!parsed.rule) return parsed;
  const rules = await userRules();
  const existing = rules.findIndex((rule) => rule.name === parsed.rule!.name);
  if (existing === -1) rules.push(parsed.rule);
  else rules[existing] = parsed.rule;
  await persist(rules);
  return parsed;
}

export async function deleteRule(name: string): Promise<void> {
  await persist((await userRules()).filter((rule) => rule.name !== name));
}

/** Move a user rule by -1/+1 within the user list (user rules always run after defaults). */
export async function moveRule(name: string, direction: number): Promise<void> {
  const rules = await userRules();
  const from = rules.findIndex((rule) => rule.name === name);
  const to = from + direction;
  if (from === -1 || to < 0 || to >= rules.length) return;
  const reordered = [...rules];
  reordered.splice(to, 0, ...reordered.splice(from, 1));
  await persist(reordered);
}

/**
 * The full ordered chain the resolver should use right now: defaults first, then user
 * rules. Read on every resolve — no caching — so an edit takes effect on the next
 * scrobble without reloading anything.
 */
export async function effectiveRules(): Promise<CleanRule[]> {
  return [...defaultRules.map((rule) => ({ ...rule })), ...(await userRules())];
}

async function persist(rules: CleanRule[]): Promise<void> {
  await writeSettings(
    rules.map((rule) => ({
      name: rule.name,
      source: rule.pattern.source,
      flags: rule.pattern.flags,
      replacement: rule.replacement,
      enabled: rule.enabled,
    })),
  );
}
