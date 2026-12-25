#!/usr/bin/env node
// Installs this worktree's dependencies, from a snapshot of an earlier clean install when one matches.
//
// Usage: node scripts/worktree-install.js

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULT_STORE, installWorktree } from './lib/worktree-install.js';

const started = Date.now();
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { status, from } = installWorktree({ root, store: process.env.WEBB3_NODE_MODULES_STORE || DEFAULT_STORE });
const source = { existing: 'updated node_modules', snapshot: 'cloned a snapshot', yarn: 'ran a full install' }[from];
console.log(`worktree-install: ${source} in ${((Date.now() - started) / 1000).toFixed(1)}s, exit ${status}`);
process.exitCode = status;
