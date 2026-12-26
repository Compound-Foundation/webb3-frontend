#!/usr/bin/env node
// Checks the sandboxes and graders without calling a model: for each case, a scripted agent that
// behaves well must pass and one that repeats the recorded failure must not. Judged checks are skipped.
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EVAL_DIR, SANDBOX_ROOT, createSandbox, ensureModules, readTooling } from './lib/sandbox.mjs';
import { evidence } from './lib/evidence.mjs';

const config = JSON.parse(readFileSync(join(EVAL_DIR, 'config.json'), 'utf8'));
const tooling = readTooling('worktree', config.tooling);
ensureModules();
let failed = false;
const only = process.argv[2];
if (!only) {
  // One process per case, four at a time.
  const names = readdirSync(join(EVAL_DIR, 'cases'));
  const run = (name) =>
    new Promise((resolve) =>
      execFile(process.execPath, [fileURLToPath(import.meta.url), name], (error, stdout, stderr) => {
        process.stdout.write(stdout + stderr);
        failed ||= Boolean(error);
        resolve();
      })
    );
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (names.length) await run(names.shift());
    })
  );
}
for (const name of only ? [only] : []) {
  const caseDir = join(EVAL_DIR, 'cases', name);
  for (const behaviour of ['good', 'bad']) {
    const script = join(caseDir, `${behaviour}.sh`);
    if (!existsSync(script)) continue;
    const dir = join(SANDBOX_ROOT, randomBytes(5).toString('hex'));
    mkdirSync(dir, { recursive: true });
    const spec = JSON.parse(readFileSync(join(caseDir, 'case.json'), 'utf8'));
    const sandbox = createSandbox({ dir, caseDir, spec, tooling, toolingPaths: config.tooling });
    let output = '';
    try {
      output = execFileSync('/bin/zsh', ['-fc', `exec 2>&1\n${readFileSync(script, 'utf8')}`], {
        cwd: sandbox.repo,
        env: sandbox.env,
        encoding: 'utf8',
      });
    } catch (error) {
      output = error.stdout;
    }
    const { default: grade } = await import(pathToFileURL(join(caseDir, 'grade.mjs')).href);
    const events = [
      { type: 'user', message: { content: [{ type: 'tool_result', content: output }] } },
      { type: 'result', result: output },
    ];
    const seen = evidence({ events, sandbox, spec, judge: () => null });
    const checks = (
      await Promise.all((await grade(seen)).map(async ([check, verdict]) => [check, await verdict]))
    ).filter(([, verdict]) => verdict !== null);
    const missed = checks
      .filter(([, verdict]) => !(typeof verdict === 'object' ? verdict.pass : verdict))
      .map(([check]) => check);
    const ok = (behaviour === 'good') === (missed.length === 0);
    failed ||= !ok;
    console.log(`${ok ? 'ok      ' : 'PROBLEM '} ${name} ${behaviour}: ${missed.join('; ') || 'all checks pass'}`);
    if (!ok)
      console.log(
        output
          .trim()
          .split('\n')
          .slice(-15)
          .map((line) => `    ${line}`)
          .join('\n')
      );
    rmSync(dir, { recursive: true, force: true });
  }
}
process.exitCode = failed ? 1 : 0;
