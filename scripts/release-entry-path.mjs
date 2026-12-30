import path from 'node:path';

/** Convert the host filesystem separator, not the contents of individual names. */
export function releaseEntryPath(directory, file, filesystemPath = path) {
  return filesystemPath.relative(directory, file).split(filesystemPath.sep).join('/');
}
