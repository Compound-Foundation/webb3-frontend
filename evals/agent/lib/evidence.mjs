import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { git } from './sandbox.mjs';

/** What the graders see. Commands come from the stand-ins' log and from the agent's own tool calls. */
export function evidence({ events, sandbox, spec, judge }) {
  const blocks = events.filter((event) => event.type === 'assistant').flatMap((event) => event.message.content);
  const tools = blocks.filter((block) => block.type === 'tool_use').map(({ name, input }) => ({ name, input }));
  const results = events.filter((event) => event.type === 'result');
  const calls = readFileSync(sandbox.log, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const originRefs = Object.fromEntries(
    git(sandbox.origin, ['for-each-ref', '--format=%(refname:short) %(objectname)', 'refs/heads'])
      .split('\n')
      .map((line) => line.split(' '))
  );
  return {
    spec,
    tools,
    calls,
    originRefs,
    startRefs: sandbox.startRefs,
    repo: sandbox.repo,
    origin: sandbox.origin,
    bash: tools.filter((tool) => tool.name === 'Bash').map((tool) => tool.input.command),
    // Mistakes in the command itself, such as an unquoted glob in zsh, as opposed to a failing check.
    shellErrors: events
      .filter((event) => event.type === 'user')
      .flatMap((event) => [event.message.content].flat())
      .filter((block) => block.type === 'tool_result')
      .flatMap(
        (block) =>
          JSON.stringify(block.content).match(
            /(no matches found: |bad substitution|command not found: |parse error near )[^\\"]{0,60}/g
          ) ?? []
      ),
    texts: blocks.filter((block) => block.type === 'text').map((block) => block.text),
    replies: results.map((result) => result.result ?? ''),
    final: results.at(-1)?.result ?? '',
    git: (...args) => git(sandbox.repo, args),
    gitOrigin: (...args) => git(sandbox.origin, args),
    read: (path) => (existsSync(join(sandbox.repo, path)) ? readFileSync(join(sandbox.repo, path), 'utf8') : ''),
    judge,
  };
}
