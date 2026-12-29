import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { test } from 'node:test';
import { gate, importFiles, syncWebhook, waitForGitHub } from './keeper.mjs';

const listen = async (t, server) => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
};
const readBody = async (request) => Buffer.concat(await Array.fromAsync(request)).toString();

test('only the review webhook passes the gate, unchanged', async (t) => {
  const seen = [];
  const n8n = await listen(t, http.createServer(async (request, response) => {
    seen.push([request.url, request.headers['x-hub-signature-256'], await readBody(request)]);
    response.end('ok');
  }));
  const url = await listen(t, gate(n8n));
  const send = (path, method = 'POST') => fetch(url + path, {
    method, headers: { 'x-hub-signature-256': 'sha256=abc' }, body: method === 'POST' ? '{"a":"é"}' : undefined,
  }).then((response) => response.status);

  assert.equal(await send('/webhook/github-pr-review'), 200);
  for (const path of ['/', '/signin', '/rest/login', '/webhook/other', '/webhook/github-pr-review/../../rest/login', '/webhook-test/github-pr-review']) {
    assert.equal(await send(path), 404, path);
  }
  assert.equal(await send('/webhook/github-pr-review', 'GET'), 404);
  assert.deepEqual(seen, [['/webhook/github-pr-review', 'sha256=abc', '{"a":"é"}']]);
});

test('the webhook is created once, then updated, and other webhooks are left alone', async (t) => {
  const hooks = [{ id: 1, config: { url: 'https://ci.example.com/hook' } }];
  const calls = [];
  let status = 200;
  const apiUrl = await listen(t, http.createServer(async (request, response) => {
    const body = await readBody(request);
    calls.push(`${request.method} ${request.url}`);
    response.writeHead(status);
    if (request.method === 'GET') return response.end(JSON.stringify(hooks));
    const hook = JSON.parse(body);
    if (request.method === 'POST') hooks.push({ id: 2, ...hook });
    else Object.assign(hooks[1], hook);
    response.end(JSON.stringify(hooks[1]));
  }));
  const options = { apiUrl, token: 't', secret: 's' };

  assert.equal(await syncWebhook('me/demo', 'https://one.example.com', options), 2);
  assert.equal(await syncWebhook('me/demo', 'https://two.example.com', options), 2);
  assert.deepEqual(calls.filter((call) => !call.startsWith('GET')), ['POST /repos/me/demo/hooks', 'PATCH /repos/me/demo/hooks/2']);
  assert.equal(hooks[0].config.url, 'https://ci.example.com/hook');
  assert.deepEqual(hooks[1].config, { url: 'https://two.example.com/webhook/github-pr-review', content_type: 'json', insecure_ssl: '0', secret: 's' });
  status = 403;
  await assert.rejects(syncWebhook('me/demo', 'https://x.example.com', options), /403 for me\/demo.*Webhooks: Read and write/);
});

test('setup is ready only after a new ping reaches this computer', async (t) => {
  const deliveries = [{ guid: 'old', status_code: 200 }];
  let pings = 0;
  let worksFrom = 3;
  const apiUrl = await listen(t, http.createServer((request, response) => {
    if (request.method === 'GET') return response.end(JSON.stringify(deliveries));
    pings++;
    deliveries.unshift({ guid: `ping${pings}`, status_code: pings >= worksFrom ? 200 : 502 });
    response.writeHead(204).end();
  }));
  const options = { apiUrl, token: 't', pause: 1, tries: 4 };
  await waitForGitHub('me/demo', 2, options);
  assert.equal(pings, 3);
  worksFrom = Infinity;
  await assert.rejects(waitForGitHub('me/demo', 2, options), /cannot reach this computer/);
});

test('the imported workflow gets its credentials, model and Ollama address', () => {
  const file = JSON.parse(readFileSync(new URL('./Github PR Workflow.json', import.meta.url), 'utf8'));
  const { workflow, credentials } = importFiles({ model: 'm', ollamaUrl: 'http://o', token: 't', secret: 's', apiUrl: 'https://api.github.com' }, file);
  const ids = credentials.map(({ id }) => id);
  const used = workflow.nodes.filter((node) => node.credentials).map((node) => Object.values(node.credentials)[0].id);
  assert.deepEqual(used.sort(), [ids[1], ...Array(5).fill(ids[0])].sort());
  const settings = Object.fromEntries(workflow.nodes.find((node) => node.name === 'Settings').parameters.assignments.assignments.map((item) => [item.name, item.value]));
  assert.deepEqual([settings.model, settings.apiUrl], ['m', 'http://o/api/chat']);
});
