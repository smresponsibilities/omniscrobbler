/** Give each bundle one stem so a browser never implicitly renames the parts of another same-day export. */
export function backupFilenameStem(now = new Date()): string {
  return 'omniscrobbler-backup-' + now.toISOString().slice(0, 10) + '-' + crypto.randomUUID();
}
