import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function verifyDispatch(env, actual) {
  if (!stable.test(actual)) throw new Error('Invalid stable package version');
  if (env.GITHUB_EVENT_NAME === 'push') {
    if (env.GITHUB_REF !== 'refs/tags/v' + actual) throw new Error('Wrong release tag');
    return;
  }
  if (
    env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
    env.GITHUB_REF !== 'refs/heads/master' ||
    !env.GITHUB_REPOSITORY_OWNER ||
    env.GITHUB_ACTOR !== env.GITHUB_REPOSITORY_OWNER ||
    env.VERSION !== actual
  )
    throw new Error('Explicit owner dispatch on master with matching version required');
  if ((env.CHROME === 'true' || env.FIREFOX === 'true') && env.DRAFT !== 'true')
    throw new Error('Store submission requires verified draft creation');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  verifyDispatch(process.env, JSON.parse(readFileSync('package.json', 'utf8')).version);
}
