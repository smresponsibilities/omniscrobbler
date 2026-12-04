/** Legacy credential snapshots get a stable binding until explicit connection generations exist. */
export async function accountIdentityFor(
  config: Record<string, unknown> | undefined,
): Promise<string | undefined> {
  if (!config || !Object.keys(config).length) return undefined;
  if (typeof config.accountId === 'string' && config.accountId.trim()) return config.accountId;
  const sorted = Object.fromEntries(
    Object.entries(config).sort(([left], [right]) => left.localeCompare(right)),
  );
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(sorted)),
  );
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
  return `legacy:${hex}`;
}
