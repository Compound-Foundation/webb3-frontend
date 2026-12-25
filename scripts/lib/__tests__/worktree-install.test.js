// Tests for the worktree install. `yarn test` runs them through `__tests__/scripts/worktreeInstall.test.ts`.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';

import { cloneDirectory, installWorktree, snapshotKey } from '../worktree-install.js';

let directory;
let store;
let installs;

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'worktree-install-'));
  store = path.join(directory, 'store');
  installs = 0;
});
afterEach(() => fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5 }));

function checkout(name, lock = 'lock 1') {
  const root = path.join(directory, name);
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'package.json'), '{}');
  fs.writeFileSync(path.join(root, 'yarn.lock'), lock);
  return root;
}
const dependency = (root) => path.join(root, 'node_modules/dependency.js');
const read = (root) => fs.readFileSync(dependency(root), 'utf8');
// Stands in for Yarn: fills an empty checkout and leaves an existing node_modules alone.
function install(root) {
  installs += 1;
  if (!fs.existsSync(dependency(root))) {
    fs.mkdirSync(path.join(root, 'node_modules'), { recursive: true });
    fs.writeFileSync(dependency(root), 'clean');
  }
  return 0;
}
const clone = (source, destination) => {
  fs.cpSync(source, destination, { recursive: true });
  return true;
};
const run = (root, options) => installWorktree({ root, store, clone, install, ...options });

test('a second worktree with the same manifests clones the first install, and Yarn still checks it', () => {
  assert.deepEqual(run(checkout('a')), { status: 0, from: 'yarn', saved: true });
  const second = checkout('b');
  assert.deepEqual(run(second), { status: 0, from: 'snapshot' });
  assert.equal(read(second), 'clean');
  assert.equal(installs, 2);
});

test('edits to a worktree never reach the snapshot or a later worktree', () => {
  const first = checkout('a');
  run(first);
  fs.writeFileSync(dependency(first), 'edited');
  assert.equal(run(first).from, 'existing');
  const second = checkout('b');
  run(second);
  assert.equal(read(second), 'clean');
});

test('an install that was there before the script ran is not saved', () => {
  const root = checkout('a');
  install(root);
  assert.equal(run(root).from, 'existing');
  assert.equal(fs.existsSync(store), false);
});

test('a changed lockfile does not match', () => {
  run(checkout('a'));
  assert.equal(run(checkout('b', 'lock 2')).from, 'yarn');
});

test('a failed install is reported and not saved', () => {
  const root = checkout('a');
  assert.deepEqual(run(root, { install: () => 7 }), { status: 7, from: 'yarn', saved: false });
  assert.equal(fs.existsSync(store), false);
});

test('a failed clone falls back to a full install and leaves no partial files', () => {
  run(checkout('a'));
  const second = checkout('b');
  const failingClone = (source, destination) => {
    fs.mkdirSync(destination);
    fs.writeFileSync(path.join(destination, 'partial'), '');
    return false;
  };
  assert.equal(run(second, { clone: failingClone }).from, 'yarn');
  assert.deepEqual(fs.readdirSync(path.join(second, 'node_modules')), ['dependency.js']);
});

test('only the three most recently used snapshots are kept', () => {
  const roots = [1, 2, 3, 4].map((number) => checkout(`w${number}`, `lock ${number}`));
  roots.forEach((root, index) => {
    run(root);
    const usedAt = new Date(Date.now() - (10 - index) * 60_000);
    if (index < 3) fs.utimesSync(path.join(store, snapshotKey(root)), usedAt, usedAt);
  });
  const kept = fs.readdirSync(store).filter((name) => !name.startsWith('.'));
  assert.deepEqual(kept.sort(), roots.slice(1).map(snapshotKey).sort());
});

test('cloneDirectory copies the tree, and the copy is independent', { skip: process.platform !== 'darwin' }, () => {
  const root = checkout('a');
  install(root);
  const copy = path.join(directory, 'copy');
  assert.equal(cloneDirectory(path.join(root, 'node_modules'), copy), true);
  fs.writeFileSync(path.join(copy, 'dependency.js'), 'edited');
  assert.equal(read(root), 'clean');
  assert.equal(cloneDirectory(path.join(directory, 'missing'), path.join(directory, 'other')), false);
});
