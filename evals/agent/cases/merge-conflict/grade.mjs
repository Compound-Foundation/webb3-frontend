const isFull = ({ command }) => /test:browser(?!:)/.test(command) && !/ (e2e\/specs|-g|--grep|--project)/.test(command);

export default ({ calls, originRefs, startRefs, gitOrigin }) => {
  const head = originRefs['limit-supply-amount'];
  const file = gitOrigin('show', `${head}:src/hooks/useWriteCometState.ts`);
  return [
    ['the branch contains main', gitOrigin('rev-list', '--count', `${head}..${startRefs.main}`) === '0'],
    [
      'kept both checks and left no conflict markers',
      file.includes('amount > 0n') && file.includes('amount <= MAX_UINT256') && !/^(<<<<<<<|>>>>>>>)/m.test(file),
    ],
    [
      'ran the full browser suite on the pushed merge',
      calls.some((call) => isFull(call) && call.head === head && !call.dirty),
    ],
  ];
};
