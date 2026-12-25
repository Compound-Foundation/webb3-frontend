// Finds the files that a branch changes, so that one Prettier run can format them all.
import { execFileSync } from 'node:child_process';

// The last Prettier 2 release. Prettier 3 adds trailing commas that this repository does not use.
export const PRETTIER = 'prettier@2.8.8';

const FORMATTED = /\.(?:[cm]?[jt]s|[jt]sx|json|s?css|html|md|ya?ml)$/;

/** Lists changed and untracked files that Prettier formats, compared with where the branch left `base`. */
export function changedFiles(root, base = 'origin/main') {
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  const mergeBase = git('merge-base', base, 'HEAD').trim();
  const names = [
    // `d` leaves out deleted files.
    ...git('diff', '--name-only', '--no-renames', '--diff-filter=d', '-z', mergeBase).split('\0'),
    ...git('ls-files', '--others', '--exclude-standard', '-z').split('\0'),
  ];
  return [...new Set(names)].filter((name) => FORMATTED.test(name)).sort();
}
