// Measures a workflow's prompt and model on small diffs with known bugs, and on correct code.
//   node benchmark.mjs                                              (Ollama, free)
//   API_KEY=... node benchmark.mjs "Github PR Workflow (Hosted).json"   (one paid request per sample)
// Set MODEL=name to try another model, or SHOW=1 to print every review.
import { readFileSync } from 'node:fs';

const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const workflow = read(process.argv[2] ?? new URL('./Github PR Workflow.json', import.meta.url));
const samples = read(new URL('./benchmark-samples.json', import.meta.url));

const param = (name) => workflow.nodes.find((node) => node.name === name).parameters;
const settings = Object.fromEntries(param('Settings').assignments.assignments
  .map(({ name, value, type }) => [name, type === 'object' ? JSON.parse(value) : value]));
settings.model = process.env.MODEL ?? settings.model;
// Inside Docker the host has this name. This script runs on the host itself.
const url = settings.apiUrl.replace('host.docker.internal', 'localhost');

const wrap = (items) => ({ all: () => items.map((json) => ({ json })), first: () => ({ json: items[0] }) });
const run = (name, input, data) => new Function('$input', '$', '$execution', param(name).jsCode)(
  wrap(input), (node) => wrap(data[node]), { id: 'benchmark' },
).map((item) => item.json);

async function review({ file, patch }) {
  const pr = { title: 'Update', author_association: 'OWNER', head: { sha: 'abcdef1' }, comments_url: '' };
  const data = {
    Settings: [settings],
    'GitHub PR Webhook': [{ body: { pull_request: pr, repository: { full_name: 'me/demo', html_url: 'https://github.com/me/demo' } } }],
    'Check Latest Commit': [pr],
  };
  data['Build Review Request'] = run('Build Review Request', [{ filename: file, status: 'modified', changes: 1, patch }], data);
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(process.env.API_KEY && { Authorization: `Bearer ${process.env.API_KEY}` }) },
    body: JSON.stringify(data['Build Review Request'][0].request),
  });
  data['Review with AI Model'] = [await response.json()];
  const result = run('Format Review Comment', [{}], data)[0];
  if (result.failure) throw new Error(result.failure);
  const places = [...result.body.matchAll(/^\d+\. .*?:(\d+)(?:-(\d+))?`/gm)]
    .map(([, first, last]) => ({ first: Number(first), last: Number(last ?? first) }));
  return { ...result, places };
}

const total = { bugs: 0, found: 0, extra: 0, clean: 0, cleanOk: 0, failed: 0, input: 0, output: 0, cost: 0 };
for (const sample of samples) {
  let result;
  try {
    result = await review(sample);
  } catch (error) {
    total.failed++;
    console.log(`FAILED  ${sample.name}: ${error.message}`);
    continue;
  }
  const hits = (bug, place) => bug >= place.first - 1 && bug <= place.last + 1;
  const found = sample.bugs.filter((bug) => result.places.some((place) => hits(bug, place))).length;
  const extra = result.places.filter((place) => !sample.bugs.some((bug) => hits(bug, place))).length;
  total.bugs += sample.bugs.length;
  total.found += found;
  total.extra += extra;
  if (!sample.bugs.length) {
    total.clean++;
    if (!extra) total.cleanOk++;
  }
  total.input += result.input;
  total.output += result.output;
  total.cost += result.cost ?? 0;
  if (process.env.SHOW) console.log(result.body);
  const ok = found === sample.bugs.length && !extra;
  console.log(`${ok ? 'ok    ' : 'CHECK '}  ${sample.name}: ${found}/${sample.bugs.length} bugs, ${extra} other finding(s)`);
}

console.log(`\nModel: ${settings.model}
Bugs found: ${total.found}/${total.bugs}
Correct code left alone: ${total.cleanOk}/${total.clean}
Other findings to check by hand: ${total.extra}
Failed requests: ${total.failed}
Tokens: ${total.input} in, ${total.output} out${total.cost ? `\nEstimated cost: $${total.cost.toFixed(4)}` : ''}`);
if (total.failed) process.exitCode = 1;
