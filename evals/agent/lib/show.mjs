#!/usr/bin/env node
// Prints a transcript as readable lines: node lib/show.mjs results/<time>/<run>.jsonl
import { readFileSync } from 'node:fs';

const clip = (value, length) => String(value).replace(/\s+/g, ' ').slice(0, length);
for (const line of readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean)) {
  const event = JSON.parse(line);
  for (const block of [event.message?.content ?? []].flat()) {
    if (block.type === 'text') console.log(`${event.type === 'user' ? 'USER ' : 'AGENT'} ${clip(block.text, 700)}`);
    if (block.type === 'tool_use')
      console.log(`TOOL  ${block.name} ${clip(block.input.command ?? JSON.stringify(block.input), 400)}`);
    if (block.type === 'tool_result')
      console.log(
        `  ->  ${clip(typeof block.content === 'string' ? block.content : JSON.stringify(block.content), 260)}`
      );
  }
}
