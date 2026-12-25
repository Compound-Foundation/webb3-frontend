#!/usr/bin/env node
// Removes a worktree of this repository, and deletes its dependencies in the background.
//
// Usage: node scripts/worktree-remove.js [--force] <worktree path>
//
// As with `git worktree remove`, `--force` is needed when the worktree has uncommitted or untracked files,
// and it discards them.

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { removeWorktree } from './lib/worktree-remove.js';

const args = process.argv.slice(2);
const targets = args.filter((arg) => arg !== '--force');
if (targets.length !== 1 || targets[0].startsWith('-')) {
  console.error('Usage: node scripts/worktree-remove.js [--force] <worktree path>');
  process.exitCode = 2;
} else {
  const { status, message } = removeWorktree({
    repository: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
    target: targets[0],
    force: args.includes('--force'),
  });
  if (status === 0) console.log(`Removed ${targets[0]}`);
  else console.error(message.trimEnd());
  process.exitCode = status;
}
