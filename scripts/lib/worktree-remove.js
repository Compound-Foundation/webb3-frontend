// Removes a Git worktree without waiting for its `node_modules` to be deleted.
//
// `git worktree remove` deletes about 190,000 dependency files one by one before it returns. This moves
// `node_modules` into the repository's Git directory, lets Git remove the rest, and deletes the moved files
// in the background. Git still decides whether the worktree may be removed.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const LEFTOVER_AGE_MS = 60 * 60 * 1000;

const git = (cwd, ...args) => spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });

function deleteInBackground(directories) {
  if (directories.length === 0) return;
  spawn('rm', ['-rf', ...directories], { detached: true, stdio: 'ignore' }).unref();
}

// What interrupted runs left behind. A recent directory may belong to a removal still in progress, which puts
// it back if Git refuses. A rename updates the directory's change time.
function leftovers(removed, moved) {
  if (!fs.existsSync(removed)) return [];
  return fs
    .readdirSync(removed)
    .map((name) => path.join(removed, name))
    .filter((directory) => {
      const stats = fs.statSync(directory, { throwIfNoEntry: false });
      return directory !== moved && stats && Date.now() - stats.ctimeMs > LEFTOVER_AGE_MS;
    });
}

/** Removes the worktree at `target`. Returns Git's exit status and its message. */
export function removeWorktree({ repository, target, force = false, deleteDirectories = deleteInBackground }) {
  const list = git(repository, 'worktree', 'list', '--porcelain', '-z');
  if (list.status !== 0) return { status: list.status ?? 1, message: list.stderr };
  const worktrees = list.stdout
    .split('\0')
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length));

  const resolved = fs.existsSync(target) ? fs.realpathSync(target) : path.resolve(target);
  // Git lists the main worktree first.
  const index = worktrees.findIndex((worktree) => fs.existsSync(worktree) && fs.realpathSync(worktree) === resolved);
  if (index === -1) return { status: 1, message: `not a worktree of this repository: ${resolved}\n` };
  if (index === 0) return { status: 1, message: `refusing to remove the main worktree: ${resolved}\n` };

  const commonDirectory = git(resolved, 'rev-parse', '--path-format=absolute', '--git-common-dir').stdout.trim();
  const removed = path.join(commonDirectory, 'removed-node-modules');
  const nodeModules = path.join(resolved, 'node_modules');
  const moved = path.join(removed, crypto.randomUUID());
  let isMoved = false;
  // A symlink may point at another checkout's dependencies, so only a real directory is moved.
  if (fs.lstatSync(nodeModules, { throwIfNoEntry: false })?.isDirectory()) {
    fs.mkdirSync(removed, { recursive: true });
    try {
      fs.renameSync(nodeModules, moved);
      isMoved = true;
    } catch (error) {
      // On another volume a rename is impossible. Git then deletes the files itself.
      if (error.code !== 'EXDEV') throw error;
    }
  }

  const result = git(repository, 'worktree', 'remove', ...(force ? ['--force'] : []), resolved);
  if (result.status !== 0) {
    if (isMoved && fs.existsSync(resolved)) fs.renameSync(moved, nodeModules);
    return { status: result.status ?? 1, message: result.stderr };
  }

  deleteDirectories([...(isMoved ? [moved] : []), ...leftovers(removed, moved)]);
  return { status: 0, message: '' };
}
