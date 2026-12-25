// Installs dependencies in a new worktree from a snapshot of an earlier clean install.
//
// On APFS one `clonefile` call copies a whole directory tree and shares its data until a file changes, so it
// takes about a second where `yarn install` writes the same files one by one.
//
// A snapshot is taken only straight after this script ran `yarn install` into a checkout with no
// `node_modules`. It is never taken from a worktree in use, whose dependencies someone may have edited.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SNAPSHOTS_TO_KEEP = 3;

export const DEFAULT_STORE = path.join(os.homedir(), '.cache/webb3-frontend/node-modules');

/** Names the install that a checkout's manifests, Node ABI and platform produce. */
export function snapshotKey(root) {
  const hash = crypto.createHash('sha256');
  for (const file of ['package.json', 'yarn.lock', '.yarnrc', '.npmrc']) {
    const filePath = path.join(root, file);
    const contents = fs.existsSync(filePath) ? fs.readFileSync(filePath) : '';
    hash.update(`${file}:${contents.length}:`).update(contents);
  }
  hash.update([process.platform, process.arch, process.versions.modules].join(':'));
  return hash.digest('hex').slice(0, 32);
}

/** Clones a directory with one system call. Returns false where that is not possible. */
export function cloneDirectory(source, destination) {
  if (process.platform !== 'darwin') return false;
  // Node has no binding for a directory clone: `fs.cp` and `cp -c` clone file by file, which is slow.
  const program =
    'import ctypes, os, sys\n' +
    'libc = ctypes.CDLL(None, use_errno=True)\n' +
    'sys.exit(1 if libc.clonefile(os.fsencode(sys.argv[1]), os.fsencode(sys.argv[2]), 0) else 0)\n';
  return spawnSync('python3', ['-I', '-c', program, source, destination], { stdio: 'ignore' }).status === 0;
}

/** Runs `yarn install --frozen-lockfile`, which also checks an existing `node_modules`. Returns its status. */
export function yarnInstall(root) {
  const run = spawnSync('yarn', ['install', '--frozen-lockfile'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: '0' },
  });
  return run.status ?? 1;
}

function deleteInBackground(directory) {
  spawn('rm', ['-rf', directory], { detached: true, stdio: 'ignore' }).unref();
}

// Renames a directory out of the way first, so no other run can clone it half deleted.
function discard(directory) {
  const discarded = path.join(path.dirname(directory), `.discarded-${crypto.randomUUID()}`);
  try {
    fs.renameSync(directory, discarded);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  deleteInBackground(discarded);
}

function saveSnapshot(root, store, key, clone) {
  fs.mkdirSync(store, { recursive: true, mode: 0o700 });
  const pending = path.join(store, `.pending-${crypto.randomUUID()}`);
  if (!clone(path.join(root, 'node_modules'), pending)) {
    if (fs.existsSync(pending)) discard(pending);
    return false;
  }
  // The clone keeps the source's times. Snapshots are pruned by last use.
  const now = new Date();
  fs.utimesSync(pending, now, now);
  try {
    fs.renameSync(pending, path.join(store, key));
  } catch {
    // Another worktree saved the same snapshot first.
    discard(pending);
  }

  const snapshots = fs
    .readdirSync(store)
    .filter((name) => /^[0-9a-f]{32}$/.test(name))
    .map((name) => ({ directory: path.join(store, name), usedAt: fs.statSync(path.join(store, name)).mtimeMs }))
    .sort((a, b) => b.usedAt - a.usedAt);
  snapshots.slice(SNAPSHOTS_TO_KEEP).forEach(({ directory }) => discard(directory));
  return true;
}

/** Installs `root`'s dependencies. Returns the exit status and where they came from. */
export function installWorktree({ root, store = DEFAULT_STORE, clone = cloneDirectory, install = yarnInstall }) {
  const nodeModules = path.join(root, 'node_modules');
  // An existing install may hold local edits, so it is updated in place and never saved.
  if (fs.lstatSync(nodeModules, { throwIfNoEntry: false })) {
    return { status: install(root), from: 'existing' };
  }

  const key = snapshotKey(root);
  const snapshot = path.join(store, key);
  if (fs.existsSync(snapshot)) {
    if (clone(snapshot, nodeModules)) {
      const now = new Date();
      fs.utimesSync(snapshot, now, now);
      // Yarn compares the clone's integrity file with the manifests, and installs anything that differs.
      return { status: install(root), from: 'snapshot' };
    }
    fs.rmSync(nodeModules, { recursive: true, force: true });
  }

  const status = install(root);
  const saved = status === 0 && snapshotKey(root) === key && saveSnapshot(root, store, key, clone);
  return { status, from: 'yarn', saved };
}
