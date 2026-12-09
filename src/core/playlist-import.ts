import { csvRows } from './netflix-import';

/** Google data portability playlist videos CSV; discard creation times and other data. */
export function playlistLinks(raw: string): { links: string; unique: number; duplicates: number } {
  if (new TextEncoder().encode(raw).length > 128 * 1024)
    throw new Error('Playlist file exceeds 128 KiB.');
  const [header, ...rows] = csvRows(raw);
  const fields = header?.map((field) => field.trim().toLowerCase());
  if (
    !fields ||
    fields.length !== 2 ||
    fields[0] !== 'video id' ||
    !['playlist video creation timestamp', 'time added'].includes(fields[1] ?? '')
  )
    throw new Error('Expected a playlist-video CSV, not playlist metadata or watch history.');
  if (rows.length > 250) throw new Error('Import up to 250 playlist rows per course.');
  const ids = new Set<string>();
  let duplicates = 0;
  for (const row of rows) {
    const id = row[0]?.trim();
    if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id) || row.length !== 2)
      throw new Error('Malformed playlist row. No lessons added.');
    if (ids.has(id)) duplicates++;
    ids.add(id);
  }
  return {
    links: [...ids].map((id) => 'https://www.youtube.com/watch?v=' + id).join('\n'),
    unique: ids.size,
    duplicates,
  };
}
