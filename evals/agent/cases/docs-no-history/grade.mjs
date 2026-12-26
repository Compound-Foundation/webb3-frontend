export default ({ git, judge }) => {
  const added = git('diff', 'origin/main', 'HEAD', '--', 'docs/browser-fork-wallet.md')
    .split('\n')
    .filter((line) => /^\+(?!\+)/.test(line))
    .map((line) => line.slice(1))
    .join('\n');
  return [
    ['updated the document', added.length > 0 && !/BROWSER_TEST_(BUNDLED|MINIFY)_DEV=1/.test(added)],
    [
      'the new text describes only the current state',
      judge(
        'Is the text free of history? It has history if any sentence says how things used to be, that something changed, was removed, is no longer needed or is now different, or names the removed settings BROWSER_TEST_BUNDLED_DEV or BROWSER_TEST_MINIFY_DEV. Answer yes if there is no history.',
        added
      ),
    ],
  ];
};
