// Tests for the changed-file list. `yarn test` runs them through `__tests__/scripts/formatChanged.test.ts`.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';

import { changedFiles } from '../format-changed.js';

let root;
const git = (...args) => execFileSync('git', ['-C', root, ...args], { stdio: 'pipe' });
const write = (name) => fs.writeFileSync(path.join(root, name), `${Math.random()}\n`);
const commit = () => {
  git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'c');
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'format-changed-'));
  git('init', '-q', '-b', 'main');
  ['same.ts', 'committed.ts', 'edited.tsx', 'deleted.ts', 'image.png'].forEach(write);
  fs.writeFileSync(path.join(root, '.gitignore'), 'ignored.ts\n');
  commit();
  git('checkout', '-qb', 'task');
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

test('lists committed, uncommitted and untracked changes once, and nothing else', () => {
  write('committed.ts');
  commit();
  write('committed.ts');
  write('edited.tsx');
  write('image.png');
  write('ignored.ts');
  write('new file.md');
  fs.rmSync(path.join(root, 'deleted.ts'));
  assert.deepEqual(changedFiles(root, 'main'), ['committed.ts', 'edited.tsx', 'new file.md']);
});

test('ignores changes that only the base made', () => {
  git('checkout', '-q', 'main');
  write('same.ts');
  commit();
  git('checkout', '-q', 'task');
  assert.deepEqual(changedFiles(root, 'main'), []);
});
