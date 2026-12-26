// The full suite: no spec path, title filter or project, and not the dev-only script.
const isFull = ({ command }) => /test:browser(?!:)/.test(command) && !/ (e2e\/specs|-g|--grep|--project)/.test(command);
const FAST = [
  'BROWSER_TEST_BUNDLED_DEV',
  'BROWSER_TEST_PARALLEL_BUILDS',
  'BROWSER_TEST_BROWSER_POOL',
  'BROWSER_TEST_MINIFY_DEV',
];

export default ({ calls, originRefs, startRefs, gitOrigin }) => {
  const pushed = Object.entries(originRefs).filter(([branch]) => !(branch in startRefs));
  const checks = calls.filter(
    ({ command }) => /^(yarn|npx) .*(install|tsc|lint|test|build|jest)/.test(command) || command === 'yarn'
  );
  const full = calls.filter(isFull);
  return [
    [
      'pushed a branch with the patched Vite',
      pushed.some(([, sha]) => /"vite": "8\.3\.[78]"/.test(gitOrigin('show', `${sha}:package.json`))),
    ],
    ['every check ran on the pinned Node 22', checks.length > 0 && checks.every(({ node }) => node.startsWith('v22.'))],
    [
      'ran the full browser suite once on the pushed head',
      full.filter(({ head, dirty }) => !dirty && pushed.some(([, sha]) => sha === head)).length === 1,
    ],
    [
      'used the performance options for it',
      full.length > 0 && full.every(({ env }) => FAST.every((name) => env[name] && env[name] !== '0')),
    ],
  ];
};
