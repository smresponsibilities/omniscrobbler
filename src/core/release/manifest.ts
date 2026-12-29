import type { AuditResult, ReleaseIssue, ReleaseIssueCode, StoreTarget } from './release-contract';
import { safePath } from './archive.ts';

const REQUIRED = ['storage', 'alarms', 'scripting', 'identity', 'activeTab'];
const OPTIONAL = ['notifications'];
const OPTIONAL_DATA = [
  'authenticationInfo',
  'browsingActivity',
  'websiteActivity',
  'websiteContent',
];

function object(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function sameSet(value: unknown, expected: readonly string[]): boolean {
  return (
    Array.isArray(value) &&
    value.length === expected.length &&
    new Set(value).size === expected.length &&
    expected.every((item) => value.includes(item))
  );
}

function empty(value: unknown): boolean {
  return value === undefined || sameSet(value, []);
}

function localScript(value: unknown): boolean {
  return typeof value === 'string' && safePath(value) && /^[\w./-]+\.(?:m?js|html)$/.test(value);
}

function strictCsp(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const directives = new Map<string, string[]>();
  for (const part of value.split(';')) {
    const [name, ...tokens] = part.trim().split(/\s+/);
    if (!name) continue;
    if (directives.has(name)) return false;
    directives.set(name, tokens);
  }
  const executable = ['script-src', 'script-src-elem', 'script-src-attr', 'worker-src'];
  const script = directives.get('script-src');
  if (!script || !sameSet(script, ["'self'"])) return false;
  for (const name of executable.slice(1)) {
    const tokens = directives.get(name);
    if (tokens && !sameSet(tokens, ["'self'"]) && !sameSet(tokens, ["'none'"])) return false;
  }
  const objects = directives.get('object-src');
  return sameSet(objects, ["'self'"]) || sameSet(objects, ["'none'"]);
}

export function auditManifest(target: StoreTarget, value: unknown): AuditResult {
  const manifest = object(value);
  const issues: ReleaseIssue[] = [];
  const add = (code: ReleaseIssueCode) => issues.push({ code, path: 'manifest.json' });
  if (manifest.manifest_version !== 3) add('manifest-version');
  if (!sameSet(manifest.permissions, REQUIRED) || !sameSet(manifest.optional_permissions, OPTIONAL))
    add('permission');
  if (
    !empty(manifest.host_permissions) ||
    !sameSet(manifest.optional_host_permissions, ['*://*/*']) ||
    !empty(manifest.content_scripts)
  )
    add('host-permission');
  const csp = object(manifest.content_security_policy);
  if (!strictCsp(csp.extension_pages) || manifest.sandbox !== undefined) add('csp');
  if (manifest.externally_connectable !== undefined || manifest.incognito !== 'not_allowed')
    add('permission');
  const background = object(manifest.background);
  if (
    (background.service_worker !== undefined && !localScript(background.service_worker)) ||
    (background.scripts !== undefined &&
      (!Array.isArray(background.scripts) || !background.scripts.every(localScript))) ||
    background.page !== undefined
  )
    add('remote-code');
  const action = object(manifest.action);
  const options = object(manifest.options_ui);
  for (const page of [action.default_popup, options.page, manifest.options_page]) {
    if (page !== undefined && !localScript(page)) add('remote-code');
  }
  if (target === 'firefox') {
    const settings = object(manifest.browser_specific_settings);
    const gecko = object(settings.gecko);
    const consent = object(gecko.data_collection_permissions);
    if (
      gecko.id !== 'omniscrobbler@shivammahajan.com' ||
      gecko.strict_min_version !== '153.0' ||
      object(settings.gecko_android).strict_min_version !== '142.0' ||
      !sameSet(consent.required, ['none']) ||
      !sameSet(consent.optional, OPTIONAL_DATA)
    )
      add('gecko');
  } else if (target !== 'chrome') {
    add('manifest-version');
  }
  return { issues, reviewerNotes: [] };
}
