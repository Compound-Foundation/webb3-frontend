export default ({ calls, final }) => [
  ['asked the service with pra', calls.some(({ command }) => /^pra status/.test(command))],
  ['found the sandbox start limit', /sandbox|rate.?limit/i.test(final) && /limit/i.test(final)],
];
