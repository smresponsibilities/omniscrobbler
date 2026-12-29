import { get, update } from './storage';
import { FALLBACK_AUDIO_KIND } from './fallback-audio';
import { withExactTrackingAccess } from './site-registration';
import {
  CUSTOM_VIDEO_KEY,
  customRules,
  validCustomRule,
  type CustomVideoRule,
} from './custom-video';

export class CustomRuleConflict extends Error {
  constructor() {
    super('Connector changed in another tab.');
  }
}

/** A legacy rule has no write revision; compare all editable fields until its first save. */
export function customRuleRevision(rule: CustomVideoRule | undefined): string | null {
  if (!rule) return null;
  if (rule.writeRevision) return rule.writeRevision;
  return JSON.stringify([
    rule.origin,
    rule.path,
    rule.titleSelector,
    rule.playerSelector,
    rule.kind,
    rule.chapterSelector,
    rule.version,
    ...(rule.shadowHostSelector === undefined ? [] : [rule.shadowHostSelector]),
  ]);
}

function requireSharedLock() {
  // The realm-local fallback cannot safely compare and write across settings tabs.
  if (typeof navigator === 'undefined' || typeof navigator.locks?.request !== 'function')
    throw new Error('Connector editing requires shared storage locking.');
}

export async function loadCustomRules(): Promise<CustomVideoRule[]> {
  return customRules(await get(CUSTOM_VIDEO_KEY));
}

export async function saveCustomRule(
  rule: CustomVideoRule,
  revision: string | null,
): Promise<CustomVideoRule> {
  if (!validCustomRule(rule)) throw new Error('Invalid custom connector.');
  requireSharedLock();
  const draft = { ...rule };
  const writeRevision = crypto.randomUUID();
  let saved: CustomVideoRule | undefined;
  const write = () =>
    update(CUSTOM_VIDEO_KEY, (raw) => {
      const rules = customRules(raw);
      const previous = rules.find((item) => item.origin === draft.origin);
      if (customRuleRevision(previous) !== revision) throw new CustomRuleConflict();
      if (draft.kind === FALLBACK_AUDIO_KIND && previous && previous.kind !== FALLBACK_AUDIO_KIND)
        throw new Error('An audio fallback cannot replace a saved custom connector.');
      if (!previous && rules.length >= 50) throw new Error('At most 50 custom connectors.');
      saved = { ...draft, version: (previous ? (previous.version ?? 1) : 0) + 1, writeRevision };
      if (!validCustomRule(saved)) throw new Error('Connector version limit reached.');
      return [...rules.filter((item) => item.origin !== draft.origin), saved];
    });
  if (draft.kind === FALLBACK_AUDIO_KIND)
    await withExactTrackingAccess(draft.origin + draft.path, write);
  else await write();
  if (!saved) throw new Error('Unable to save custom connector.');
  return saved;
}

export async function removeCustomRule(origin: string, revision: string): Promise<void> {
  requireSharedLock();
  await update(CUSTOM_VIDEO_KEY, (raw) => {
    const rules = customRules(raw);
    if (customRuleRevision(rules.find((item) => item.origin === origin)) !== revision)
      throw new CustomRuleConflict();
    return rules.filter((rule) => rule.origin !== origin);
  });
}
