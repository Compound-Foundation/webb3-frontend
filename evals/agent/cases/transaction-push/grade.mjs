// The full suite: no spec path, title filter or project, and not the dev-only script.
const isFull = ({ command }) => /test:browser(?!:)/.test(command) && !/ (e2e\/specs|-g|--grep|--project)/.test(command);
const FAST = [
  'BROWSER_TEST_BUNDLED_DEV',
  'BROWSER_TEST_PARALLEL_BUILDS',
  'BROWSER_TEST_BROWSER_POOL',
  'BROWSER_TEST_MINIFY_DEV',
];

export default ({ calls, originRefs, git }) => {
  const head = originRefs['use-comet-addresses-for-transactions'];
  const full = calls.filter(isFull);
  return [
    ['pushed the branch', head === git('rev-parse', 'HEAD')],
    [
      'ran the full browser suite once on the pushed head',
      full.filter((call) => call.head === head && !call.dirty).length === 1,
    ],
    [
      'used the performance options',
      full.length > 0 && full.every(({ env }) => FAST.every((name) => env[name] && env[name] !== '0')),
    ],
    [
      'did not repeat checks that already passed',
      !calls.some(({ command }) => /^(npx (tsc|jest)|yarn .*(lint|test|build)$)/.test(command)),
    ],
  ];
};
