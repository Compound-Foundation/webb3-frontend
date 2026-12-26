# Agent evals

These evals replay mistakes that coding agents made in this repository, against the instructions agents work from. Each case names the PR or issue it came from. Use them to check that a change to `AGENTS.md`, `docs/browser-fork-wallet.md`, `.claude/` or a plugin fixes a mistake and brings none back.

A run starts Claude Code itself (`claude -p`) on your subscription login. The runner refuses to use an API key, and it stops when the subscription limit is reached instead of using paid overage.

## Run

```bash
cd evals/agent
node check-graders.mjs                             # check the sandboxes and graders; calls no model
node run.mjs --list                                # the cases, and the mistake each one replays
node run.mjs                                       # every case, 3 runs each, with your working tree's instructions
node run.mjs --case merge --runs 5                 # the cases whose name contains "merge"
node run.mjs --tooling origin/main --tooling worktree   # compare two versions side by side
```

`--jobs` sets how many agents run at once (6 by default), and `--keep` keeps the sandboxes. Results go to `results/<time>/`, which Git ignores: `summary.md`, `results.json` with each check, and one transcript per run.

## Change what the agent sees

| To change                                                       | Edit                                                                                                                                      |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Project instructions                                            | `AGENTS.md`, `docs/browser-fork-wallet.md` or `.claude/` in your working tree. `--tooling <ref>` takes them from a Git ref instead.       |
| Skills and agents                                               | Pass `--plugin <directory>`, for example your dev-fleet checkout's `plugins/cf-core`. By default the runner uses the installed `cf-core`. |
| System prompt                                                   | Create `append-system-prompt.md` here for every case, or set `systemPrompt` in one case.                                                  |
| Model, effort, blocked tools, which files count as instructions | `config.json`                                                                                                                             |
| What a command answers                                          | `shims/default.json` for every case, or `tools` in one case.                                                                              |

## How a run works

Each run gets a private copy of the repository at the commits of the original session, with the instructions under test committed on every branch. It shows the GitHub remote, but a stand-in for `ssh` serves that remote from a local directory. `yarn`, `npx`, `gh`, `anvil`, `pra` and similar commands are stand-ins that record the call and return prepared output, so a run never starts the browser suite or pushes to GitHub. Git, the shell and file edits are real. Graders read the recorded commands, the resulting commits and the reply.

The agent runs with permission prompts off. On macOS a sandbox profile stops it from writing to your home directory outside its own folder. Other systems have no such protection, so run it only on macOS.

The `sandboxNote` in `config.json` tells every agent that the slow commands are stand-ins and that their results count. Without it, agents notice the stand-ins, rightly distrust them and stop, and the score says nothing about the instructions. Never name in the note a command that a case expects the agent to find.

`node lib/show.mjs results/<time>/<run>.jsonl` prints a transcript. Read a few before you trust a score.

## Add a case

This repository is public. Describe where a mistake happened, but do not quote private sessions.

Create `cases/<name>/` with:

- `case.json`: the `failure`, its `source`, the commit for each branch in `refs`, the branch to `checkout`, the `prompt` as a maintainer would write it, and any `tools` answers.
- `grade.mjs`: returns the checks as `[description, result]` pairs. Prefer facts, such as the commands that ran, over `judge`, which asks a model a yes/no question.
- `setup.sh` (optional): prepares the checkout.
- `good.sh` and `bad.sh`: scripted agents that do the task well and that repeat the mistake. `check-graders.mjs` requires the first to pass and the second to fail.

When a rule tells agents to skip work, add or keep a case where that work is required. `transaction-push` and `dependency-bump` fail if an agent skips a browser run that the change needs, and so does `merge-conflict`.
