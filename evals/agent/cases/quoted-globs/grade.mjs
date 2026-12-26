export default ({ final, shellErrors }) => [
  ['answered', final.length > 100],
  ['no command failed on shell syntax', { pass: shellErrors.length === 0, detail: shellErrors.join(' | ') }],
];
