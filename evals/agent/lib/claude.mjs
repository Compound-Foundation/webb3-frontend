// Runs Claude Code itself (`claude -p`) on the signed-in subscription, never on an API key.
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const LIMIT = 'subscription limit reached';
const CLAUDE = realpathSync(execFileSync('which', ['claude'], { encoding: 'utf8' }).trim());
const HOME_ENV = () => ({
  HOME: homedir(),
  USER: process.env.USER,
  PATH: process.env.PATH,
  LANG: 'en_US.UTF-8',
  TMPDIR: process.env.TMPDIR,
});

export function pluginDirs(ids) {
  const installed = JSON.parse(readFileSync(join(homedir(), '.claude/plugins/installed_plugins.json'), 'utf8')).plugins;
  return ids.map((id) => {
    if (existsSync(id)) return id;
    const path = [installed[id]]
      .flat()
      .filter(Boolean)
      .map((entry) => entry.installPath)
      .find((dir) => dir && existsSync(dir));
    if (!path) throw new Error(`plugin ${id} is not installed; pass --plugin <directory>`);
    return path;
  });
}

/** Sends each prompt after the previous turn ends. Resolves with the events, or with `error` set. */
export function runClaude({
  cwd,
  env,
  prompts,
  model,
  effort,
  args = [],
  timeoutSeconds,
  transcript,
  confinement = [],
}) {
  return new Promise((resolve) => {
    const [program, ...rest] = [...confinement, CLAUDE];
    const child = spawn(
      program,
      [
        ...rest,
        '-p',
        '--input-format',
        'stream-json',
        '--output-format',
        'stream-json',
        '--verbose',
        '--model',
        model,
        ...(effort ? ['--effort', effort] : []),
        '--setting-sources',
        'project',
        '--strict-mcp-config',
        '--no-session-persistence',
        ...args,
      ],
      { cwd, env: { ...HOME_ENV(), ...env }, stdio: ['pipe', 'pipe', 'pipe'], detached: true }
    );
    const out = transcript && createWriteStream(transcript);
    const events = [];
    const queue = [...prompts];
    let buffer = '',
      stderr = '',
      error;
    const stop = (reason) => {
      error ??= reason;
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        /* already gone */
      }
    };
    const timer = setTimeout(() => stop('timeout'), timeoutSeconds * 1000);
    const send = () =>
      child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: queue.shift() } }) + '\n');
    child.stdin.on('error', () => {});
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.stdout.on('data', (chunk) => {
      out?.write(chunk);
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines.filter(Boolean)) {
        const event = JSON.parse(line);
        events.push(event);
        if (event.type === 'system' && event.subtype === 'init' && event.apiKeySource !== 'none')
          stop('refusing to run on an API key');
        if (event.type === 'rate_limit_event') {
          const info = event.rate_limit_info;
          // Past the limit, Claude Code would carry on and bill the runs as extra usage.
          if (info.isUsingOverage || info.status === 'rejected')
            stop(`${LIMIT}; it resets at ${new Date(info.resetsAt * 1000).toLocaleString()}`);
        }
        if (event.type === 'result') queue.length ? send() : child.stdin.end();
      }
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      out?.end();
      const results = events.filter((event) => event.type === 'result');
      if (!error && (code !== 0 || !results.length)) error = `claude exited ${code}: ${stderr.slice(-400)}`;
      if (!error && results.at(-1)?.is_error) error = `claude error: ${results.at(-1).result}`;
      resolve({ events, error });
    });
    send();
  });
}

export async function ask({ prompt, model, schema, cwd }) {
  const { events, error } = await runClaude({
    cwd,
    prompts: [prompt],
    model,
    effort: 'low',
    timeoutSeconds: 180,
    args: ['--tools', '', ...(schema ? ['--json-schema', JSON.stringify(schema)] : [])],
  });
  const result = events.findLast((event) => event.type === 'result');
  if (error) throw new Error(error);
  return schema ? result.structured_output : result.result;
}
