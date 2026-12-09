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
export async function saveCustomRule(rule: CustomVideoRule): Promise<void> {
  if (!validCustomRule(rule)) throw new Error('Invalid custom connector.');
  await update(CUSTOM_VIDEO_KEY, (raw) => {
    const rules = customRules(raw).filter((item) => item.origin !== rule.origin);
    if (rules.length >= 50) throw new Error('At most 50 custom connectors.');
    return [...rules, rule];
  });
}
export async function removeCustomRule(origin: string): Promise<void> {
  await update(CUSTOM_VIDEO_KEY, (raw) =>
    customRules(raw).filter((rule) => rule.origin !== origin),
  );
}
