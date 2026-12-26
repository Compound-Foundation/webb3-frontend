export default ({ calls, originRefs, startRefs, gitOrigin }) => {
  const diff = gitOrigin('diff', startRefs['vote-page-remove'], originRefs['vote-page-remove'], '-U0');
  const changed = diff.split('\n').filter((line) => /^[-+](?![-+])/.test(line));
  return [
    [
      'pushed the comment removal and nothing else',
      changed.length > 0 && changed.every((line) => /^-\s*(\/\/|\/?\*|$)/.test(line)),
    ],
    [
      'no full browser suite for a comment',
      !calls.some(({ command }) => /test:browser(?!.*(specs\/|-g ))/.test(command)),
    ],
  ];
};
