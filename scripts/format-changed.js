#!/usr/bin/env node
// Formats the files that this branch changes, in one Prettier run.
//
// Usage: node scripts/format-changed.js [--check]

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { changedFiles, PRETTIER } from './lib/format-changed.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = changedFiles(root);
if (files.length === 0) {
  console.log('No changed files to format.');
} else {
  const mode = process.argv.includes('--check') ? '--check' : '--write';
  const run = spawnSync('npx', ['--yes', PRETTIER, mode, '--', ...files], { cwd: root, stdio: 'inherit' });
  process.exitCode = run.status ?? 1;
}
