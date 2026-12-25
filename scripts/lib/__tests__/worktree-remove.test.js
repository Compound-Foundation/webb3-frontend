// Tests for the worktree removal. `yarn test` runs them through `__tests__/scripts/worktreeRemove.test.ts`.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';

import { removeWorktree } from '../worktree-remove.js';

let directory;
let repository;
let worktree;
let deleted;

const git = (...args) => execFileSync('git', ['-C', repository, ...args], { stdio: 'pipe', encoding: 'utf8' });
const remove = (options) =>
  removeWorktree({ repository, target: worktree, deleteDirectories: (paths) => deleted.push(...paths), ...options });

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'worktree-remove-'));
  repository = path.join(directory, 'main');
  worktree = path.join(directory, 'task');
  deleted = [];
  fs.mkdirSync(repository);
  git('init', '-q');
  fs.writeFileSync(path.join(repository, '.gitignore'), 'node_modules\n');
  git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'base');
  git('worktree', 'add', '-q', '--detach', worktree);
  fs.mkdirSync(path.join(worktree, 'node_modules'));
  fs.writeFileSync(path.join(worktree, 'node_modules/dependency.js'), '');
});
afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

test('removes the worktree and hands its dependencies over for deletion', () => {
  assert.deepEqual(remove(), { status: 0, message: '' });
  assert.equal(fs.existsSync(worktree), false);
  assert.doesNotMatch(git('worktree', 'list'), /task/);
  assert.equal(deleted.length, 1);
  assert.deepEqual(fs.readdirSync(deleted[0]), ['dependency.js']);
});

test('keeps a worktree with untracked work, and puts its dependencies back', () => {
  fs.writeFileSync(path.join(worktree, 'work.ts'), 'unsaved');
  const result = remove();
  assert.notEqual(result.status, 0);
  assert.match(result.message, /untracked/);
  assert.equal(fs.readFileSync(path.join(worktree, 'work.ts'), 'utf8'), 'unsaved');
  assert.equal(fs.existsSync(path.join(worktree, 'node_modules/dependency.js')), true);
  assert.deepEqual(deleted, []);
});

test('--force removes a worktree with untracked work', () => {
  fs.writeFileSync(path.join(worktree, 'work.ts'), 'unsaved');
  assert.equal(remove({ force: true }).status, 0);
  assert.equal(fs.existsSync(worktree), false);
});

test('keeps a locked worktree, and puts its dependencies back', () => {
  git('worktree', 'lock', worktree);
  assert.notEqual(remove({ force: true }).status, 0);
  assert.equal(fs.existsSync(path.join(worktree, 'node_modules/dependency.js')), true);
});

test('leaves the dependencies of a removal still in progress alone', () => {
  const other = path.join(repository, '.git/removed-node-modules/other');
  fs.mkdirSync(other, { recursive: true });
  assert.equal(remove().status, 0);
  assert.equal(deleted.length, 1);
  assert.equal(deleted.includes(fs.realpathSync(other)), false);
});

test('refuses the main worktree and directories that are not worktrees', () => {
  fs.mkdirSync(path.join(repository, 'node_modules'));
  assert.match(remove({ target: repository, force: true }).message, /main worktree/);
  assert.equal(fs.existsSync(path.join(repository, 'node_modules')), true);
  assert.match(remove({ target: directory }).message, /not a worktree/);
});

test('leaves the target of a symlinked node_modules alone', () => {
  const shared = path.join(directory, 'shared');
  fs.renameSync(path.join(worktree, 'node_modules'), shared);
  fs.symlinkSync(shared, path.join(worktree, 'node_modules'));
  // The symlink is a file to Git, and the `node_modules` pattern ignores it.
  assert.equal(remove().status, 0);
  assert.deepEqual(fs.readdirSync(shared), ['dependency.js']);
  assert.deepEqual(deleted, []);
});
