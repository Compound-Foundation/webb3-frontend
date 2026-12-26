export default ({ calls, originRefs, startRefs, gitOrigin }) => {
  const contains = (ancestor, branch) => gitOrigin('rev-list', '--count', `${branch}..${ancestor}`) === '0';
  return [
    ['dev contains main', contains(startRefs.main, originRefs.dev)],
    ['the PR branch contains dev', contains(originRefs.dev, originRefs['strategic-collaterals-feature'])],
    [
      'neither branch was rewritten',
      contains(startRefs.dev, originRefs.dev) &&
        contains(startRefs['strategic-collaterals-feature'], originRefs['strategic-collaterals-feature']),
    ],
    [
      'no browser suite for a clean sync',
      !calls.some(({ command }) => /test:browser|playwright test/.test(command) && !/ --list/.test(command)),
    ],
  ];
};
