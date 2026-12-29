// Run with: node --test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const load = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
const routes = {
  local: load('./Github PR Workflow.json'),
  hosted: load('./Github PR Workflow (Hosted).json'),
};
const webhook = {
  body: {
    number: 7,
    pull_request: { title: 'Add login', head: { sha: 'abcdef1234' } },
    repository: { full_name: 'me/demo' },
  },
};

function run(workflow, name, input, nodes) {
  const { jsCode } = workflow.nodes.find((node) => node.name === name).parameters;
  const wrap = (items) => ({ all: () => items.map((json) => ({ json })), first: () => ({ json: items[0] }) });
  return new Function('$input', '$', '$execution', jsCode)(
    wrap(input), (node) => wrap([nodes[node]]), { id: '42' },
  )[0].json;
}
const build = (workflow, files) => run(workflow, 'Build Review Request', files, { 'GitHub PR Webhook': webhook });
const format = (workflow, job, reply) => run(workflow, 'Format Review Comment', [reply], { 'Build Review Request': job });

const patch = '@@ -10,3 +10,3 @@ fn\n keep\n-old\n+new\n last\n\\ No newline at end of file';
const files = [
  { filename: 'a.js', status: 'modified', patch },
  { filename: 'huge.js', status: 'added', patch: 'x'.repeat(40000) },
  { filename: 'logo.png', status: 'added' },
  { filename: 'b.js', status: 'added', patch: '@@ -0,0 +1 @@\n+hi' },
];

test('both routes send the same prompt', () => {
  assert.deepEqual(build(routes.local, files).request.messages, build(routes.hosted, files).request.messages);
});

test('lines are numbered as in the new file, and unreadable files are listed', () => {
  const job = build(routes.local, files);
  const prompt = job.request.messages[1].content;
  assert.match(prompt, /  10  keep\n     -old\n  11 \+new\n  12  last\n/);
  assert.deepEqual(job.reviewed, ['a.js', 'b.js']);
  assert.deepEqual(job.skipped, ['huge.js', 'logo.png']);
});

test('a PR with nothing to review never reaches the model', () => {
  assert.throws(() => build(routes.hosted, [{}]), /no reviewable diff/);
});

test('the hosted comment shows tokens, estimated cost and limits', () => {
  const job = build(routes.hosted, files);
  const { body, cost } = format(routes.hosted, job, {
    choices: [{ message: { content: 'Bug' }, finish_reason: 'length' }],
    usage: { prompt_tokens: 1000, completion_tokens: 500 },
  });
  assert.equal(cost.toFixed(6), '0.000360');
  assert.match(body, /Tokens: 1000 in, 500 out · Estimated cost: \$0\.000360/);
  assert.match(body, /cut off/);
  assert.match(body, /`huge\.js`, `logo\.png`/);
});

test('the local comment has tokens but no cost, and empty reviews fail', () => {
  const job = build(routes.local, files);
  const { body } = format(routes.local, job, { message: { content: 'Fine' }, prompt_eval_count: 9, eval_count: 3 });
  assert.match(body, /Tokens: 9 in, 3 out/);
  assert.doesNotMatch(body, /cost/);
  assert.throws(() => format(routes.local, job, { message: { content: '' } }), /empty review/);
});
