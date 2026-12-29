// Run with: node --test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const load = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
const local = load('./Github PR Workflow.json');
const hosted = load('./Github PR Workflow (Hosted).json');
const node = (workflow, name) => workflow.nodes.find((n) => n.name === name);
const settingsOf = (workflow) => Object.fromEntries(node(workflow, 'Settings').parameters.assignments.assignments
  .map(({ name, value, type }) => [name, type === 'object' ? JSON.parse(value) : value]));

const pull = (extra) => ({
  title: 'Change', draft: false, author_association: 'OWNER', head: { sha: 'abcdef1234' }, comments_url: 'https://gh/comments', ...extra,
});
const event = (pr) => ({ body: { pull_request: pull(pr), repository: { full_name: 'me/demo', html_url: 'https://gh/me/demo' } } });

function run(workflow, name, input, data) {
  const wrap = (items) => ({ all: () => items.map((json) => ({ json })), first: () => ({ json: items[0] }) });
  return new Function('$input', '$', '$execution', node(workflow, name).parameters.jsCode)(
    wrap(input), (other) => wrap(data[other]), { id: '42' },
  ).map((item) => item.json);
}
function build(workflow, files, { pr, settings } = {}) {
  return run(workflow, 'Build Review Request', files, {
    Settings: [{ ...settingsOf(workflow), ...settings }], 'GitHub PR Webhook': [event(pr)],
  });
}
function format(workflow, jobs, replies, comments = [{}]) {
  return run(workflow, 'Format Review Comment', comments, {
    Settings: [settingsOf(workflow)], 'GitHub PR Webhook': [event()], 'Build Review Request': jobs, 'Review with AI Model': replies,
  })[0];
}
const finding = (extra) => ({ file: 'a.js', code: '+bad()', problem: 'Breaks', fix: 'Fix it', severity: 'High', ...extra });
const ollama = (findings) => ({ message: { content: JSON.stringify({ findings }) }, prompt_eval_count: 10, eval_count: 5 });
const openai = (content, extra) => ({ choices: [{ message: { content }, ...extra }], usage: { prompt_tokens: 1000, completion_tokens: 500 } });
const file = (filename, patch, extra) => ({ filename, status: 'modified', changes: 1, patch, ...extra });
const patch = '@@ -10,3 +10,4 @@ fn\n keep()\n-check()\n+bad()\n+worse()\n last()';

test('both workflows run the same code', () => {
  for (const name of ['Build Review Request', 'Format Review Comment']) {
    assert.equal(node(local, name).parameters.jsCode, node(hosted, name).parameters.jsCode);
  }
});

test('lines are numbered as in the new file', () => {
  const [job] = build(local, [file('a.js', patch)]);
  assert.match(job.request.messages[1].content, / {3}10 {2}keep\(\)\n {6}-check\(\)\n {3}11 \+bad\(\)\n {3}12 \+worse\(\)\n {3}13 {2}last\(\)/);
});

test('large PRs are split, capped, and report what was left out', () => {
  const big = `@@ -0,0 +1,50 @@\n${Array.from({ length: 50 }, (_, i) => `+line${i}`).join('\n')}`;
  const settings = { maxCharsPerRequest: 300, maxRequests: 2 };
  const jobs = build(local, [file('a.js', patch), file('big.js', big), file('huge.js')], { settings });
  assert.equal(jobs.length, 2);
  for (const job of jobs) assert.ok(job.request.messages[1].content.includes('#### File: '));
  assert.deepEqual(jobs[0].summary.reviewed, ['a.js']);
  assert.deepEqual(jobs[0].summary.unreviewed, ['huge.js', 'big.js']);

  const all = build(local, [file('big.js', big)], { settings: { ...settings, maxRequests: 99 } });
  assert.deepEqual(all.flatMap((job) => job.lines.map((line) => line.number)), Array.from({ length: 50 }, (_, i) => i + 1));
});

test('nothing is sent for ignored files, images, or strangers on the hosted route', () => {
  const lock = file('app/package-lock.json', patch);
  assert.deepEqual(build(local, [lock, file('logo.png', undefined, { changes: 0 }), {}]), []);
  const stranger = { pr: { author_association: 'NONE' } };
  assert.deepEqual(build(hosted, [file('a.js', patch)], stranger), []);
  assert.equal(build(local, [file('a.js', patch)], stranger).length, 1);
});

test('findings are checked against the diff, sorted, linked and cannot ping people', () => {
  const jobs = build(local, [file('a.js', patch)]);
  const { body, method, url, findings } = format(local, jobs, [ollama([
    finding({ code: '   12 +worse()', severity: 'Medium', problem: 'Ask @octocat' }),
    finding({ code: '   11 +bad()\n   12 +worse()' }),
    finding({ code: 'check()', problem: 'Check removed' }),
    finding({ code: 'invented()' }),
    finding({ fix: '' }),
  ])]);
  assert.equal(findings, 3);
  assert.match(body, /1\. \*\*High\*\* · \[`a\.js:11-12`\]\(https:\/\/gh\/me\/demo\/blob\/abcdef1234\/a\.js#L11-L12\)/);
  assert.match(body, /`a\.js` \(deleted line\)/);
  assert.match(body, /3\. \*\*Medium\*\* · \[`a\.js:12`\]/);
  assert.match(body, /1 finding\(s\) left out/);
  assert.doesNotMatch(body, /@octocat/);
  assert.deepEqual([method, url], ['POST', 'https://gh/comments']);
});

test('partial and joined quotes are matched, invented code is not', () => {
  const jobs = build(local, [file('b.js', '@@ -0,0 +1,2 @@\n+runCommand("tar " + name);\n+return  done(name);')]);
  const lineOf = (code) => format(local, jobs, [ollama([finding({ file: 'b.js', code })])]).body.match(/`b\.js:([\d-]+)`/)?.[1];
  assert.equal(lineOf('runCommand("tar '), '1');
  assert.equal(lineOf('runCommand("tar " + name); return done(name);'), '1-2');
  assert.equal(lineOf('name'), undefined);
  assert.equal(lineOf('runCommand("rm " + name);'), undefined);
});

test('the hosted comment adds up tokens and cost, and accepts fenced or reasoning output', () => {
  const [job] = build(hosted, [file('a.js', patch)]);
  const { body, cost } = format(hosted, [job, job], [
    openai('<think>{hmm}</think>```json\n{"findings":[]}\n```'),
    openai('{"findings":[]}', { finish_reason: 'length' }),
  ]);
  assert.equal(cost.toFixed(6), '0.000720');
  assert.match(body, /No significant issues found/);
  assert.match(body, /Tokens: 2000 in, 1000 out · Requests: 2 · Estimated cost: \$0\.000720/);
  assert.match(body, /output limit/);
});

test('partial failures are shown and complete failures stop the run', () => {
  const [job] = build(hosted, [file('a.js', patch)]);
  const error = { error: { message: '402 no credit' } };
  assert.match(format(hosted, [job, job], [openai('{"findings":[]}'), error]).body, /1 of 2 parts of this review failed/);
  assert.throws(() => format(hosted, [job], [error]), /402 no credit/);
  assert.throws(() => format(hosted, [job], [openai('Looks good!')]), /review failed/);
});

test('a new push updates our comment but never one written by a stranger', () => {
  const jobs = build(local, [file('a.js', patch)]);
  const old = (association, title = 'Local AI Code Review') => ({ url: `https://gh/${association}`, body: `<!-- ai-review:${title} -->\nold`, author_association: association });
  const post = (comments) => { const { method, url } = format(local, jobs, [ollama([])], comments); return [method, url]; };
  assert.deepEqual(post([old('NONE'), old('OWNER')]), ['PATCH', 'https://gh/OWNER']);
  assert.deepEqual(post([old('NONE'), old('OWNER', 'Hosted AI Code Review')]), ['POST', 'https://gh/comments']);
});
