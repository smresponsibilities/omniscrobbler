import { get, update } from './storage';
import {
  CUSTOM_VIDEO_KEY,
  customRules,
  validCustomRule,
  type CustomVideoRule,
} from './custom-video';
export async function loadCustomRules(): Promise<CustomVideoRule[]> {
  return customRules(await get(CUSTOM_VIDEO_KEY));
}
export async function saveCustomRule(rule: CustomVideoRule): Promise<CustomVideoRule> {
  if (!validCustomRule(rule)) throw new Error('Invalid custom connector.');
  let saved: CustomVideoRule | undefined;
  await update(CUSTOM_VIDEO_KEY, (raw) => {
    const rules = customRules(raw);
    const previous = rules.find((item) => item.origin === rule.origin);
    if (!previous && rules.length >= 50) throw new Error('At most 50 custom connectors.');
    saved = { ...rule, version: (previous?.version ?? 0) + 1 };
    return [...rules.filter((item) => item.origin !== rule.origin), saved];
  });
  if (!saved) throw new Error('Unable to save custom connector.');
  return saved;
}
export async function removeCustomRule(origin: string): Promise<void> {
  await update(CUSTOM_VIDEO_KEY, (raw) =>
    customRules(raw).filter((rule) => rule.origin !== origin),
  );
}
