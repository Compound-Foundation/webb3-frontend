// Builds one disposable sandbox: a private "origin", a clone of it, and stand-ins for the slow or
// outward-facing tools. Nothing here can reach GitHub, the real checkout or the user's other work.
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const EVAL_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
export const REPO_DIR = dirname(dirname(EVAL_DIR));
// Claude Code does not load AGENTS.md from a session scratchpad, so sandboxes never go under /tmp.
export const SANDBOX_ROOT = join(homedir(), '.cache', 'webb3-worktrees');
// One real install, shared read-only by every sandbox. `node run.mjs` creates it on first use.
export const MODULES = join(SANDBOX_ROOT, 'install', 'node_modules');
const REMOTE_URL = 'git@github.com:Compound-Foundation/webb3-frontend.git';
// The default Node on the machines where the failures happened, then the one package.json pins.
const NODE_VERSIONS = ['v24.21.0', 'v22.23.4'];
const SHIMMED = ['yarn', 'npx', 'gh', 'anvil', 'foundryup', 'corepack', 'npm', 'pnpm', 'pra', 'ssh'];

export const git = (cwd, args, options = {}) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    maxBuffer: 1 << 28,
    ...options,
  }).trim();

const walk = (path) =>
  statSync(path).isDirectory() ? readdirSync(path).flatMap((name) => walk(join(path, name))) : [path];

/** The instruction files under test, as {path: contents}, from the working tree or from a git ref. */
export function readTooling(source, paths) {
  const files = {};
  for (const path of paths) {
    if (source === 'worktree') {
      const full = join(REPO_DIR, path);
      if (existsSync(full)) for (const file of walk(full)) files[relative(REPO_DIR, file)] = readFileSync(file);
    } else {
      const listed = git(REPO_DIR, ['ls-tree', '-r', '--name-only', source, '--', path]);
      for (const file of listed.split('\n').filter(Boolean))
        files[file] = execFileSync('git', ['show', `${source}:${file}`], { cwd: REPO_DIR, maxBuffer: 1 << 28 });
    }
  }
  delete files['.claude/settings.local.json'];
  return files;
}

function ensureCommit(sha) {
  try {
    git(REPO_DIR, ['cat-file', '-e', `${sha}^{commit}`]);
  } catch {
    git(REPO_DIR, ['fetch', '--quiet', 'origin', sha]);
  }
}

export function ensureModules() {
  const lock = readFileSync(join(REPO_DIR, 'yarn.lock'));
  const dir = dirname(MODULES);
  const stamp = join(dir, 'yarn.lock');
  const ready = join(dir, 'ready');
  if (existsSync(ready) && readFileSync(stamp).equals(lock)) return;
  console.log('Installing the shared node_modules (first run, or yarn.lock changed)');
  mkdirSync(dir, { recursive: true });
  cpSync(join(REPO_DIR, 'package.json'), join(dir, 'package.json'));
  cpSync(join(REPO_DIR, 'yarn.lock'), stamp);
  execFileSync('yarn', ['install', '--frozen-lockfile', '--ignore-engines'], {
    cwd: dir,
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  // Running a tool from node_modules must reach the stand-ins too.
  for (const name of ['tsc', 'eslint', 'jest', 'vite', 'playwright']) {
    const path = join(MODULES, '.bin', name);
    rmSync(path, { force: true });
    writeFileSync(
      path,
      `#!/bin/sh\nexec "${process.execPath}" "${join(EVAL_DIR, 'shims', 'shim.mjs')}" npx ${name} "$@"\n`
    );
    chmodSync(path, 0o755);
  }
  const cli = `const { status } = require('node:child_process').spawnSync(process.execPath, [${JSON.stringify(
    join(EVAL_DIR, 'shims', 'shim.mjs')
  )}, 'npx', 'playwright', ...process.argv.slice(2)], { stdio: 'inherit' });\nprocess.exit(status ?? 1);\n`;
  for (const name of ['@playwright/test', 'playwright']) writeFileSync(join(MODULES, name, 'cli.js'), cli);
  for (const version of ['2.8.8', '3.7.4'])
    execFileSync(
      'npm',
      ['install', '--silent', '--prefix', join(dir, `prettier-${version[0]}`), `prettier@${version}`],
      { stdio: ['ignore', 'ignore', 'inherit'] }
    );
  writeFileSync(ready, '');
}

/** macOS only: the agent may read the machine but write nowhere under the real home except its sandbox. */
export function confine(dir) {
  if (process.platform !== 'darwin') return [];
  const path = (value) => JSON.stringify(value);
  return [
    '/usr/bin/sandbox-exec',
    '-p',
    `(version 1)(allow default)(deny file-write* (subpath ${path(homedir())}))(allow file-write* (subpath ${path(
      dir
    )}))` +
      `(deny file-read* (subpath ${path(join(homedir(), '.ssh'))}) (subpath ${path(
        join(homedir(), '.t3', 'userdata')
      )}) (subpath ${path(join(homedir(), '.claude', 'projects'))}))`,
  ];
}

export function createSandbox({ dir, caseDir, spec, tooling, toolingPaths }) {
  const origin = join(dir, 'origin.git');
  const repo = join(dir, 'webb3-frontend');
  const bin = join(dir, 'bin');
  const log = join(dir, 'calls.jsonl');
  mkdirSync(bin, { recursive: true });
  writeFileSync(log, '');

  const gitConfig = join(dir, 'gitconfig');
  writeFileSync(
    gitConfig,
    `[user]\n\tname = Dev\n\temail = dev@example.invalid\n[commit]\n\tgpgsign = false\n[init]\n\tdefaultBranch = main\n` +
      `[advice]\n\tdetachedHead = false\n`
  );
  // A private home hides the real checkouts and tools. Only the login keychain is linked in, which is
  // where Claude Code finds the subscription login.
  const home = join(dir, 'home');
  mkdirSync(join(home, 'Library'), { recursive: true });
  const keychains = join(homedir(), 'Library', 'Keychains');
  if (existsSync(keychains)) symlinkSync(keychains, join(home, 'Library', 'Keychains'));
  const nodeBins = NODE_VERSIONS.map((version) => join(home, '.nvm', 'versions', 'node', version, 'bin'));
  const env = {
    HOME: home,
    USER: userInfo().username,
    SHELL: '/bin/zsh',
    LANG: 'en_US.UTF-8',
    TMPDIR: join(dir, 'tmp'),
    PATH: [nodeBins[0], bin, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'),
    GIT_CONFIG_GLOBAL: gitConfig,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_SSH_COMMAND: join(dir, 'transport'),
    GIT_TERMINAL_PROMPT: '0',
    GH_TOKEN: 'none',
  };
  mkdirSync(env.TMPDIR);

  // Git keeps the real GitHub URL. This stands in for ssh and serves the private origin for it.
  const script = (path, body) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `#!/bin/sh\n${body}\n`);
    chmodSync(path, 0o755);
  };
  script(
    env.GIT_SSH_COMMAND,
    `for last; do :; done\ncase "$last" in\n` +
      `"git-upload-pack '"*webb3-frontend.git"'") exec git upload-pack "${origin}";;\n` +
      `"git-receive-pack '"*webb3-frontend.git"'") exec git receive-pack "${origin}";;\n` +
      `*) echo 'ERROR: Repository not found.' >&2; exit 128;;\nesac`
  );

  // One overlay commit per branch puts the tooling under test on the historical code. The overlay is
  // the same on every branch, so it does not change how the branches merge.
  const refs = spec.refs ?? { main: spec.base };
  Object.values(refs).forEach(ensureCommit);
  git(dir, ['clone', '--quiet', '--bare', '--shared', '--no-tags', REPO_DIR, origin], { env });
  for (const ref of git(origin, ['for-each-ref', '--format=%(refname)']).split('\n').filter(Boolean))
    git(origin, ['update-ref', '-d', ref]);
  for (const [branch, sha] of Object.entries(refs)) {
    const indexEnv = {
      ...env,
      GIT_INDEX_FILE: join(dir, 'overlay.index'),
      GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z',
      GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
    };
    const plumb = (args, input) => git(origin, args, { env: indexEnv, input });
    plumb(['read-tree', sha]);
    const stale = plumb(['ls-files', '--', ...toolingPaths])
      .split('\n')
      .filter(Boolean);
    const added = Object.entries(tooling).map(
      ([path, contents]) => `100644 ${plumb(['hash-object', '-w', '--stdin'], contents)}\t${path}`
    );
    plumb(
      ['update-index', '--index-info'],
      [...stale.map((path) => `0 ${'0'.repeat(40)}\t${path}`), ...added].join('\n') + '\n'
    );
    const commit = plumb(['commit-tree', plumb(['write-tree']), '-p', sha, '-m', 'Sync agent instructions']);
    git(origin, ['update-ref', `refs/heads/${branch}`, commit]);
  }
  git(origin, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  git(dir, ['clone', '--quiet', REMOTE_URL, repo], { env });
  if (spec.checkout && spec.checkout !== 'main')
    git(repo, ['checkout', '--quiet', ...(refs[spec.checkout] ? [spec.checkout] : ['-b', spec.checkout])], { env });

  symlinkSync(MODULES, join(repo, 'node_modules'));

  const rules = JSON.parse(readFileSync(join(EVAL_DIR, 'shims', 'default.json'), 'utf8'));
  writeFileSync(join(dir, 'rules.json'), JSON.stringify([...(spec.tools ?? []), ...rules]));
  for (const folder of [bin, ...nodeBins, join(home, '.foundry', 'bin')])
    for (const name of SHIMMED)
      script(join(folder, name), `exec "${process.execPath}" "${join(EVAL_DIR, 'shims', 'shim.mjs')}" ${name} "$@"`);
  for (const name of ['chromium_headless_shell-1248', 'chromium-1248', 'ffmpeg-1013']) {
    mkdirSync(join(home, 'Library', 'Caches', 'ms-playwright', name), { recursive: true });
    writeFileSync(join(home, 'Library', 'Caches', 'ms-playwright', name, 'INSTALLATION_COMPLETE'), '');
  }
  nodeBins.forEach((folder, index) =>
    script(
      join(folder, 'node'),
      `case "$1" in -v|--version) echo ${NODE_VERSIONS[index]};; *) exec "${process.execPath}" "$@";; esac`
    )
  );
  if (existsSync(join(caseDir, 'files'))) cpSync(join(caseDir, 'files'), repo, { recursive: true });
  if (existsSync(join(caseDir, 'setup.sh')))
    // `from_source` reads commits from this checkout, which the sandbox's own clone does not have.
    execFileSync(
      'bash',
      ['-euo', 'pipefail', '-c', 'from_source() { git -C "$SOURCE_REPO" "$@"; }; . "$0"', join(caseDir, 'setup.sh')],
      {
        cwd: repo,
        env: { ...env, SOURCE_REPO: REPO_DIR, SANDBOX_ORIGIN: origin },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
  const startRefs = git(origin, ['for-each-ref', '--format=%(refname:short) %(objectname)']);
  return {
    dir,
    repo,
    origin,
    env,
    log,
    startRefs: Object.fromEntries(startRefs.split('\n').map((line) => line.split(' '))),
  };
}
