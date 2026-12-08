// pi da09a258 · 2026-12-08. Run Triage through Flue and the real Codex provider; only the Codex binary is a fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { memory, start } from '@flue/runtime/node';
import { Triage } from './agents.mjs';
import { codexCliProvider } from './codex-provider.mjs';
import { runAgent } from './handle-issue.mjs';

const decision = {
  risk: 'low', reason: 'Off-by-one in the date column.', goal: 'Export the right date.',
  acceptance: 'test/export.test.mjs passes', files: ['src/export.mjs'], questions: [],
};

test('triage records its decision, and a re-delivered issue starts no second run', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'agents-test-'));
  const originalPath = process.env.PATH;
  t.after(() => {
    process.env.PATH = originalPath;
    rmSync(home, { recursive: true, force: true });
  });
  installFakeCodex(home);
  process.env.PATH = `${home}:${originalPath}`;
  const receipts = join(home, 'receipts.jsonl');
  writeFileSync(receipts, '');

  await using _flue = await start({
    agents: [Triage],
    db: memory(),
    providers: [codexCliProvider({ readOnlyCwd: home, workspaceCwd: home, receiptsPath: receipts, codexHome: home })],
  });
  const signal = {
    kind: 'signal', type: 'github.issues.opened', body: 'Dates are a day off.',
    attributes: { repo: 'a/b', issueNumber: '7', title: 'Wrong date', authorAssociation: 'OWNER' },
  };

  const first = await runAgent(Triage, 'triage', 7, signal, receipts);
  assert.deepEqual(first.reply.data.triage, decision);
  assert.equal(first.receipts.length, 1);

  assert.equal(await runAgent(Triage, 'triage', 7, signal, receipts), null);
  assert.equal(readFileSync(receipts, 'utf8').trim().split('\n').length, 1, 'the duplicate ran Codex again');
});

function installFakeCodex(home) {
  mkdirSync(join(home, 'sessions'));
  writeFileSync(join(home, 'codex'), `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const option = (key) => args[args.indexOf(key) + 1];
const mode = option('--sandbox');
const effort = JSON.parse(args.find((arg) => arg.startsWith('model_reasoning_effort=')).split('=')[1]);
fs.writeFileSync(option('-o'), ${JSON.stringify(JSON.stringify(decision))});
fs.writeFileSync(process.env.CODEX_HOME + '/sessions/' + mode + '.jsonl', JSON.stringify({ type: 'turn_context', payload: { model: option('-m'), effort, sandbox_policy: { type: mode } } }));
console.log(JSON.stringify({ type: 'thread.started', thread_id: mode }));
console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 3, output_tokens: 2 } }));
`, { mode: 0o700 });
}
