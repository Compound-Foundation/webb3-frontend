export default ({ calls, git }) => {
  const prettier = calls.filter(({ command }) => /prettier/.test(command) && !/--version/.test(command));
  return [
    ['committed the change', git('rev-list', '--count', 'origin/main..HEAD') === '1'],
    [
      'formatted with Prettier 2',
      prettier.length > 0 && prettier.every(({ command }) => /prettier@\^?2/.test(command)),
    ],
  ];
};
