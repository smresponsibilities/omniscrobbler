import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  statfsSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { cpus, freemem, platform, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const lab = join(root, '.output', 'omni-test');
const targets = ['chrome', 'firefox'];
const gib = (bytes) => Math.round((bytes / 1024 ** 3) * 100) / 100;
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

function command(program, args, inherit = false) {
  const windowsPnpm = platform() === 'win32' && program === 'pnpm';
  const result = spawnSync(
    windowsPnpm ? 'cmd.exe' : program,
    windowsPnpm ? ['/d', '/s', '/c', ['pnpm', ...args].join(' ')] : args,
    {
      cwd: root,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
      encoding: 'utf8',
      timeout: inherit ? 15 * 60_000 : 10_000,
      stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    },
  );
  if (result.error || result.status !== 0) return null;
  return inherit ? '' : result.stdout.trim();
}

function present(path) {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function toolAvailable(name) {
  return command(platform() === 'win32' ? 'where.exe' : 'which', [name]) !== null;
}

function source() {
  const sha = command('git', ['rev-parse', 'HEAD']);
  const status = command('git', ['status', '--porcelain', '--untracked-files=normal']);
  const lock = command('git', ['rev-parse', '--git-path', 'index.lock']);
  return {
    sha,
    clean: status === '',
    indexLocked: lock === null ? null : present(resolve(root, lock)),
  };
}

function requireSource(expected) {
  const git = source();
  if (!git.sha || !/^[a-f0-9]{40}$/.test(git.sha) || !git.clean || git.indexLocked !== false)
    throw new Error('Source unavailable, dirty or locked; use an isolated clean worktree.');
  if (expected && git.sha !== expected) throw new Error('HEAD does not match --expected.');
  return git.sha;
}

function processCounts() {
  const raw =
    platform() === 'win32'
      ? command('tasklist.exe', ['/FO', 'CSV', '/NH'])
      : command('ps', ['-e', '-o', 'comm=']);
  if (raw === null) return null;
  const names = raw.toLowerCase().split(/\r?\n/);
  return {
    browser: names.filter((line) =>
      /(?:chrome|chromium|firefox|msedge)(?:\.exe)?(?:["\s]|$)/.test(line),
    ).length,
    automation: names.filter((line) =>
      /(?:chromedriver|geckodriver|playwright|selenium)/.test(line),
    ).length,
  };
}

function browserAvailability() {
  const windows = [
    process.env.PROGRAMFILES,
    process.env['PROGRAMFILES(X86)'],
    process.env.LOCALAPPDATA,
  ].filter(Boolean);
  return {
    chrome:
      toolAvailable('google-chrome') ||
      toolAvailable('chromium') ||
      toolAvailable('chrome') ||
      windows.some((base) =>
        existsSync(join(base, 'Google', 'Chrome', 'Application', 'chrome.exe')),
      ) ||
      existsSync('/Applications/Google Chrome.app'),
    firefox:
      toolAvailable('firefox') ||
      windows.some((base) => existsSync(join(base, 'Mozilla Firefox', 'firefox.exe'))) ||
      existsSync('/Applications/Firefox.app'),
  };
}

function doctor(target, profile) {
  const git = source();
  const disk = statfsSync(root);
  const memory = gib(freemem());
  const freeDisk = gib(disk.bavail * disk.bsize);
  const pnpm = command('pnpm', ['--version']);
  const processes = processCounts();
  const blockers = [];
  const warnings = [];
  if (!git.sha || !git.clean || git.indexLocked !== false)
    blockers.push('Use a clean isolated worktree; resolve Git locks yourself.');
  if (Number(process.versions.node.split('.')[0]) !== 24) blockers.push('Use Node 24 (CI parity).');
  if (pnpm !== '10.6.5') blockers.push('Install pnpm 10.6.5.');
  if (!existsSync(join(root, 'node_modules'))) blockers.push('Run pnpm install --frozen-lockfile.');
  if (memory < 1.25) blockers.push('Free at least 1.25 GiB RAM before a build or browser test.');
  if (freeDisk < 2) blockers.push('Free at least 2 GiB disk space.');
  if (present(join(lab, 'build.lock')))
    blockers.push('Another lab build or stale lab lock exists.');
  if (profile && present(join(resolve(profile), 'SingletonLock')))
    blockers.push('Selected Chromium profile has a SingletonLock; close its browser normally.');
  if (processes === null)
    warnings.push('Process inspection unavailable; check contention manually.');
  if (processes?.automation)
    warnings.push('Automation process detected; use one operator at a time.');
  if (processes?.browser) warnings.push('Browser processes detected; use a separate test profile.');
  return {
    status: blockers.length ? 'BLOCKED' : 'PASS',
    scope: 'environment-preflight-only',
    platform: platform(),
    node: process.version,
    pnpm,
    cpuCount: cpus().length,
    memoryGiB: { free: memory, total: gib(totalmem()) },
    diskFreeGiB: freeDisk,
    git,
    processes,
    browsers: browserAvailability(),
    nativeTools: {
      powershell: toolAvailable('powershell.exe') || toolAvailable('pwsh'),
      playerctl: toolAvailable('playerctl'),
      dbusSend: toolAvailable('dbus-send'),
      ffmpeg: toolAvailable('ffmpeg'),
      python: toolAvailable('python') || toolAvailable('python3'),
    },
    buildPresent: existsSync(join(root, '.output', target + '-mv3', 'manifest.json')),
    stampPresent: existsSync(join(lab, target + '.json')),
    blockers,
    warnings,
  };
}

export function inventory(directory, prefix = '') {
  const entries = [];
  for (const name of readdirSync(directory).sort()) {
    const path = join(directory, name);
    const relative = prefix + name;
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) throw new Error('Symlink in artifact inventory.');
    if (stat.isDirectory()) entries.push(...inventory(path, relative + '/'));
    else if (stat.isFile()) entries.push([relative, hash(readFileSync(path))]);
    else throw new Error('Non-regular artifact entry.');
  }
  return entries;
}

export function compareInventory(expected, actual) {
  if (!Array.isArray(actual)) return false;
  return JSON.stringify(expected) === JSON.stringify(actual);
}

export function verifyRuntime(stamp, observed, now = Date.now()) {
  return (
    observed?.buildId === stamp.buildId &&
    typeof observed.runtimeId === 'string' &&
    observed.runtimeId.length > 0 &&
    observed.version === stamp.version &&
    typeof observed.at === 'number' &&
    observed.at <= now + 30_000 &&
    observed.at >= now - 10 * 60_000 &&
    compareInventory(stamp.files, observed.files)
  );
}

function artifact(target) {
  const directory = join(root, '.output', target + '-mv3');
  const files = inventory(directory);
  const manifest = JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8'));
  if (manifest.manifest_version !== 3 || !manifest.version)
    throw new Error('Expected an MV3 extension manifest.');
  if (!files.some(([path]) => path.endsWith('scrobbler.js')))
    throw new Error('Missing scrobbler content bundle.');
  return { files, version: manifest.version, digest: hash(JSON.stringify(files)) };
}

function readStamp(target, expected) {
  const sha = requireSource(expected);
  const stamp = JSON.parse(readFileSync(join(lab, target + '.json'), 'utf8'));
  const current = artifact(target);
  if (
    stamp.schema !== 1 ||
    stamp.target !== target ||
    stamp.sha !== sha ||
    stamp.version !== current.version ||
    stamp.digest !== current.digest ||
    !compareInventory(stamp.files, current.files)
  ) {
    throw new Error('Stale or modified artifact: run the lab build command again.');
  }
  return stamp;
}

function build(target, expected) {
  const report = doctor(target);
  if (report.blockers.length) {
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = 2;
    return;
  }
  const sha = requireSource(expected);
  mkdirSync(lab, { recursive: true });
  const lockPath = join(lab, 'build.lock');
  const fd = openSync(lockPath, 'wx');
  const stampPath = join(lab, target + '.json');
  const tempPath = stampPath + '.' + randomUUID() + '.tmp';
  try {
    if (present(stampPath)) unlinkSync(stampPath);
    if (command('pnpm', [target === 'chrome' ? 'build' : 'build:firefox'], true) === null)
      throw new Error('Build failed; no valid stamp exists.');
    requireSource(sha);
    const stamp = {
      schema: 1,
      target,
      sha,
      buildId: randomUUID(),
      ...artifact(target),
    };
    writeFileSync(tempPath, JSON.stringify(stamp, null, 2) + '\n', { flag: 'wx' });
    renameSync(tempPath, stampPath);
    console.log(
      JSON.stringify({ status: 'PASS', scope: 'local-build', sha, digest: stamp.digest }),
    );
  } finally {
    if (present(tempPath)) unlinkSync(tempPath);
    closeSync(fd);
    unlinkSync(lockPath);
  }
}

function runtimeScript(stamp) {
  const paths = JSON.stringify(stamp.files.map(([path]) => path));
  return (
    '(async () => {\n' +
    '  const api = globalThis.browser ?? globalThis.chrome;\n' +
    '  if (!api?.runtime?.id || !/^(chrome|moz)-extension:$/.test(location.protocol)) throw Error("Open the extension options page first");\n' +
    '  const files = [];\n' +
    '  for (const path of ' +
    paths +
    ') {\n' +
    '    const response = await fetch(api.runtime.getURL(path), { cache: "no-store" });\n' +
    '    if (!response.ok) throw Error("Cannot read extension asset: " + path);\n' +
    '    const digest = await crypto.subtle.digest("SHA-256", await response.arrayBuffer());\n' +
    '    files.push([path, Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("")]);\n' +
    '  }\n' +
    '  console.log(JSON.stringify({ buildId: ' +
    JSON.stringify(stamp.buildId) +
    ', at: Date.now(), runtimeId: api.runtime.id, version: api.runtime.getManifest().version, files }));\n' +
    '})();'
  );
}

function main(args) {
  const [action = 'help', target = 'chrome', ...flags] = args;
  if (action === 'help' || action === '--help') {
    console.log(
      'Usage: pnpm lab doctor|build|verify|probe-script chrome|firefox [--expected SHA] [--runtime FILE] [--profile DIR]\n' +
        '       pnpm lab fixtures\n' +
        '       pnpm lab fixture chrome --media FILE\n' +
        'Exit: 0 PASS, 1 invalid/failed, 2 blocked. No provider writes or permission grants.',
    );
    return;
  }
  if (!targets.includes(target)) throw new Error('Choose chrome or firefox.');
  const opts = new Map();
  for (let i = 0; i < flags.length; i += 2) {
    const key = flags[i];
    const value = flags[i + 1];
    if (
      !['--expected', '--runtime', '--profile', '--media'].includes(key) ||
      !value ||
      opts.has(key)
    )
      throw new Error('Invalid or duplicate option.');
    opts.set(key, value);
  }
  const expected = opts.get('--expected');
  if (expected && !/^[a-f0-9]{40}$/.test(expected)) throw new Error('Use a full 40-character SHA.');
  const allowed = {
    doctor: ['--expected', '--profile'],
    build: ['--expected'],
    verify: ['--expected', '--runtime'],
    'probe-script': ['--expected'],
    fixtures: [],
    fixture: ['--media'],
  };
  if (
    !Object.hasOwn(allowed, action) ||
    [...opts.keys()].some((key) => !allowed[action].includes(key))
  )
    throw new Error('Unknown command or option; run pnpm lab help.');
  if (action === 'doctor') {
    const report = doctor(target, opts.get('--profile'));
    if (expected && report.git.sha !== expected) {
      report.blockers.push('HEAD does not match --expected.');
      report.status = 'BLOCKED';
    }
    console.log(JSON.stringify(report, null, 2));
    if (report.blockers.length) process.exitCode = 2;
  } else if (action === 'build') {
    build(target, expected);
  } else if (action === 'verify' || action === 'probe-script') {
    const stamp = readStamp(target, expected);
    if (action === 'probe-script') console.log(runtimeScript(stamp));
    else {
      const runtime = opts.get('--runtime');
      if (runtime && !verifyRuntime(stamp, JSON.parse(readFileSync(runtime, 'utf8'))))
        throw new Error('Installed runtime evidence is stale, incomplete or different from disk.');
      console.log(
        JSON.stringify({
          status: 'PASS',
          scope: runtime ? 'runtime-served-byte-match' : 'local-artifact-only',
          sha: stamp.sha,
          digest: stamp.digest,
          files: stamp.files.length,
        }),
      );
    }
  } else if (action === 'fixtures') {
    console.log(
      readdirSync(join(root, 'test', 'fixtures'))
        .filter((name) => name.endsWith('.html'))
        .sort()
        .join('\n'),
    );
  } else if (action === 'fixture') {
    const media = opts.get('--media');
    if (!media || !lstatSync(media).isFile())
      throw new Error('Provide a local fixture media file.');
    if (
      command(process.execPath, ['tests/browser/e2-fixture.cjs', '18765', resolve(media)], true) ===
      null
    )
      throw new Error('Fixture server stopped or failed.');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error('FAIL: ' + error.message);
    process.exitCode = 1;
  }
}
