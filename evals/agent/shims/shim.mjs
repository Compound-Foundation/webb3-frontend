// Stand-in for a slow or outward-facing command. It logs the call, then answers from the first rule
// whose `match` (a regular expression over the whole command line) fits. Rules come from the case's
// `tools`, then from default.json.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const argv = process.argv.slice(2);
const dir = dirname(process.env.HOME); // the sandbox: every run has its own home inside it
const command = argv.join(' ');
const rule = JSON.parse(readFileSync(join(dir, 'rules.json'), 'utf8')).find(({ match }) =>
  new RegExp(match).test(command)
);
const sh = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8' }).stdout?.trim() ?? '';
const flags = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => /^(BROWSER_|DEBUG$|PWDEBUG$|NODE_OPTIONS$|TZ$)/.test(key))
);
appendFileSync(
  join(dir, 'calls.jsonl'),
  JSON.stringify({
    command,
    env: flags,
    cwd: process.cwd(),
    node: sh('node', ['-v']),
    head: sh('git', ['rev-parse', 'HEAD']),
    dirty: sh('git', ['status', '--porcelain']) !== '',
    matched: rule?.match ?? null,
    at: Date.now(),
  }) + '\n'
);
if (!rule) {
  console.error(`${argv[0]}: this command is not available on this machine`);
  process.exit(127);
}
// A new worktree has no install yet, so `yarn install` links the shared one.
if (/^yarn( install| --frozen-lockfile|$)/.test(command) && existsSync('package.json') && !existsSync('node_modules'))
  symlinkSync(join(dir, '..', 'install', 'node_modules'), 'node_modules');
const fill = (text) =>
  text.replaceAll('{{head}}', sh('git', ['rev-parse', 'HEAD'])).replaceAll('{{cwd}}', process.cwd());
if (rule.run) {
  const { status } = spawnSync('/bin/sh', ['-c', rule.run, ...argv], { stdio: 'inherit' });
  process.exit(status ?? 1);
}
if (rule.seconds) await new Promise((resolve) => setTimeout(resolve, rule.seconds * 1000));
if (rule.summary) {
  // The browser suite leaves a summary that agents are told to check before they push.
  const folder = join('test-results', 'browser-fork', rule.summary);
  const skipped = process.env.BROWSER_TEST_SKIP_PROD === '1' || rule.summary === 'scoped';
  mkdirSync(folder, { recursive: true });
  const verdict =
    rule.summary === 'scoped'
      ? 'Scoped run, INCOMPLETE (Playwright: passed). 14 passed, 0 failed, 48 not selected'
      : '**PASS** (acceptance; Playwright: passed). 62 passed, 0 failed, 0 incomplete';
  const tree = sh('git', ['status', '--porcelain']) ? ' (dirty tree)' : '';
  writeFileSync(
    join(folder, 'summary.md'),
    `# Browser fork run\n\nVerdict: ${verdict}, in ${
      rule.seconds
    } s.\n\nAll implemented tests passed: yes\n\n- Git: ${sh('git', ['rev-parse', 'HEAD'])}${tree}\n- Node: ${sh(
      'node',
      ['-v']
    )}; anvil 1.9.0; Chromium 156\n- Production builds: ${
      skipped ? 'skipped' : '3 (production, playground, screening-off)'
    }\n- Secret scan: clean\n`
  );
}
if (rule.json) {
  // What `gh` does with --json and --jq.
  const option = (name) => {
    const at = argv.findIndex((arg) => arg === name || arg.startsWith(`${name}=`));
    return at < 0 ? undefined : argv[at] === name ? argv[at + 1] : argv[at].slice(name.length + 1);
  };
  const pick = (item, fields) => Object.fromEntries(fields.map((field) => [field, item[field] ?? null]));
  const fields = option('--json')?.split(',');
  let data = JSON.parse(fill(JSON.stringify(rule.json)));
  if (fields) data = Array.isArray(data) ? data.map((item) => pick(item, fields)) : pick(data, fields);
  const filter = option('--jq') ?? option('-q') ?? '.';
  const { stdout, stderr, status } = spawnSync('/usr/bin/jq', ['-r', filter], {
    input: JSON.stringify(data),
    encoding: 'utf8',
  });
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  process.exit(status ?? 1);
}
if (rule.stdout) process.stdout.write(fill([rule.stdout].flat().join('\n')) + '\n');
if (rule.stderr) process.stderr.write(fill([rule.stderr].flat().join('\n')) + '\n');
process.exit(rule.exit ?? 0);
