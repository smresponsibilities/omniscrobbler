import { auditManifest } from './manifest.ts';
import type { AuditResult, DisclosureInput, ReleaseIssue } from './release-contract';

export function auditPrivacy(input: DisclosureInput): AuditResult {
  const issues: ReleaseIssue[] = [];
  const fail = (path: string) => issues.push({ code: 'disclosure', path });
  for (const target of ['chrome', 'firefox'] as const) {
    if (auditManifest(target, input.manifests[target]).issues.length) fail(target + ':manifest');
  }
  for (const path of ['privacy', 'chrome', 'firefox'] as const) {
    const text = input[path].replace(/\s+/g, ' ').toLowerCase();
    const required = [
      'no telemetry',
      'analytics',
      'local indexeddb history',
      'browser.storage.local settings',
      'explicit consent',
      'storage:',
      'alarms:',
      'scripting:',
      'identity:',
      'activetab:',
      'notifications: optional',
      'local aggregate counts',
      'optional host access per origin',
      'no default granted sites',
    ];
    if (
      required.some((phrase) => !text.includes(phrase)) ||
      /all history in browser\.storage\.local|encrypted by the browser|5,000 entries/.test(text)
    )
      fail(path);
    for (const destination of input.destinations) {
      const id = destination.id.toLowerCase();
      const line = text
        .split(/(?<=[.!?])\s+|;\s*(?=[a-z]+:)/)
        .find((part) => part.startsWith(id + ':'));
      if (!line) {
        fail(path + ':' + id);
        continue;
      }
      if (destination.availability === 'disabled') {
        if (!line.includes('disabled')) fail(path + ':' + id);
        continue;
      }
      if (
        destination.connectionAvailability === 'disabled' &&
        !line.includes('existing accounts only')
      )
        fail(path + ':' + id);
      if (destination.endpointKind === 'configured' && !line.includes('user-configured endpoint'))
        fail(path + ':' + id);
      if (id === 'webhook' && !line.includes('consent')) fail(path + ':' + id);
      for (const origin of destination.origins) {
        if (!line.includes(origin.toLowerCase())) fail(path + ':' + id);
      }
    }
  }
  return { issues, reviewerNotes: [] };
}
