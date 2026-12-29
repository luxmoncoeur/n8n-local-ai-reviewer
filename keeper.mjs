// Runs inside the containers started by docker-compose.yml, so nobody has to do these steps by hand:
//   node keeper.mjs import   puts the workflow and its credentials into n8n
//   node keeper.mjs          downloads the model, lets only GitHub webhooks in,
//                            and updates the webhooks whenever the tunnel address changes
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { pathToFileURL } from 'node:url';

const HOOK_PATH = '/webhook/github-pr-review';
const env = process.env;

export function importFiles({ model, ollamaUrl, token, secret, apiUrl }, workflow) {
  const credentials = [
    { id: 'reviewergithub01', name: 'GitHub (AI reviewer)', type: 'githubApi', data: { server: apiUrl, user: '', accessToken: token } },
    { id: 'reviewercrypto01', name: 'Webhook secret (AI reviewer)', type: 'crypto', data: { hmacSecret: secret } },
  ];
  const [github, crypto] = credentials.map(({ id, name }) => ({ id, name }));
  for (const node of workflow.nodes) {
    if (node.parameters.nodeCredentialType === 'githubApi') node.credentials = { githubApi: github };
    if (node.type === 'n8n-nodes-base.crypto') node.credentials = { crypto };
    if (node.name !== 'Settings') continue;
    for (const setting of node.parameters.assignments.assignments) {
      if (setting.name === 'model') setting.value = model;
      if (setting.name === 'apiUrl') setting.value = `${ollamaUrl}/api/chat`;
    }
  }
  return { credentials, workflow: { ...workflow, id: 'reviewerlocal001' } };
}

function importIntoN8n() {
  const done = '/home/node/.n8n/.reviewer-imported';
  const { credentials, workflow } = importFiles({
    model: env.MODEL, ollamaUrl: env.OLLAMA_URL, token: env.GITHUB_TOKEN, secret: env.WEBHOOK_SECRET, apiUrl: env.GITHUB_API_URL,
  }, JSON.parse(readFileSync('/app/workflow.json', 'utf8')));
  const n8n = (...args) => execFileSync('n8n', args, { stdio: 'inherit' });
  const load = (type, items) => {
    const path = `/tmp/${type}.json`;
    writeFileSync(path, JSON.stringify(items), { mode: 0o600 });
    try { n8n(`import:${type}`, `--input=${path}`); } finally { rmSync(path); }
  };
  // Credentials are loaded every time, so a new token in .env is used after a restart.
  load('credentials', credentials);
  // The workflow is loaded once, so changes made in the editor are kept.
  if (existsSync(done)) return;
  load('workflow', [workflow]);
  n8n('publish:workflow', `--id=${workflow.id}`);
  writeFileSync(done, '');
}

// The tunnel reaches only this server, so the n8n editor is never on the internet.
export function gate(target) {
  return http.createServer((request, response) => {
    if (request.method !== 'POST' || request.url !== HOOK_PATH) {
      response.writeHead(404).end();
      return;
    }
    const forward = http.request(target + HOOK_PATH, { method: 'POST', headers: request.headers }, (reply) => {
      response.writeHead(reply.statusCode, reply.headers);
      reply.pipe(response);
    });
    forward.on('error', () => (response.headersSent ? response.destroy() : response.writeHead(502).end()));
    request.on('error', () => forward.destroy());
    request.pipe(forward);
  });
}

const hooksApi = (repo, { token, apiUrl }) => async (method, path, body) => {
  const response = await fetch(`${apiUrl}/repos/${repo}/hooks${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'n8n-ai-reviewer' },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (response.ok) return response.status === 204 ? null : response.json();
  const hint = [401, 403, 404].includes(response.status)
    ? ' Check that GITHUB_TOKEN in .env can access this repository and has "Webhooks: Read and write".' : '';
  throw new Error(`GitHub answered ${response.status} for ${repo}.${hint}`);
};

export async function syncWebhook(repo, publicUrl, { secret, ...options }) {
  const github = hooksApi(repo, options);
  const hooks = await github('GET', '?per_page=100');
  const mine = hooks.find((hook) => hook.config.url?.endsWith(HOOK_PATH));
  const settings = {
    active: true,
    events: ['pull_request'],
    config: { url: publicUrl + HOOK_PATH, content_type: 'json', insecure_ssl: '0', secret },
  };
  const { id } = await (mine ? github('PATCH', `/${mine.id}`, settings) : github('POST', '', { name: 'web', ...settings }));
  return id;
}

// GitHub needs a moment to find a new address. Until a ping arrives, pull request events would be lost.
export async function waitForGitHub(repo, id, { tries = 24, pause = 5_000, ...options }) {
  const github = hooksApi(repo, options);
  const deliveries = () => github('GET', `/${id}/deliveries?per_page=30`);
  const old = new Set((await deliveries()).map(({ guid }) => guid));
  for (let i = 0; i < tries; i++) {
    await github('POST', `/${id}/pings`);
    await new Promise((resolve) => setTimeout(resolve, pause));
    if ((await deliveries()).some((delivery) => !old.has(delivery.guid) && delivery.status_code === 200)) return;
  }
  throw new Error(`GitHub cannot reach this computer yet for ${repo}. Trying again.`);
}

async function getModel() {
  const response = await fetch(`${env.OLLAMA_URL}/api/tags`).catch(() => null);
  if (!response?.ok) throw new Error('Ollama does not answer. Open the Ollama app.');
  const { models } = await response.json();
  if (models.some(({ name }) => name === env.MODEL || name === `${env.MODEL}:latest`)) return;
  console.log(`Downloading ${env.MODEL}. This happens once and can take a while...`);
  const pull = await fetch(`${env.OLLAMA_URL}/api/pull`, { method: 'POST', body: JSON.stringify({ model: env.MODEL }) });
  let last = '';
  // Progress arrives as one JSON object per line. Reading it also keeps the connection open.
  let rest = '';
  for await (const chunk of pull.body.pipeThrough(new TextDecoderStream())) {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    last = lines.findLast(Boolean) ?? last;
  }
  const result = JSON.parse(rest || last || '{}');
  if (result.status !== 'success') throw new Error(`Could not download ${env.MODEL}: ${result.error ?? 'stopped early'}`);
}

async function publicUrl() {
  if (env.PUBLIC_URL) return env.PUBLIC_URL.replace(/\/+$/, '');
  const { hostname } = await fetch('http://tunnel:2000/quicktunnel').then((response) => response.json()).catch(() => ({}));
  return hostname ? `https://${hostname}` : null;
}

async function keep() {
  gate('http://n8n:5678').listen(8080);
  const repos = env.REPOS.split(/[\s,]+/).filter(Boolean);
  let current;
  let problem;
  for (;;) {
    try {
      const url = await publicUrl();
      if (url && url !== current) {
        await getModel();
        const options = { token: env.GITHUB_TOKEN, secret: env.WEBHOOK_SECRET, apiUrl: env.GITHUB_API_URL };
        const ids = [];
        for (const repo of repos) ids.push(await syncWebhook(repo, url, options));
        console.log('Checking that GitHub can reach this computer. This can take a minute or two...');
        for (const [i, repo] of repos.entries()) await waitForGitHub(repo, ids[i], options);
        current = url;
        problem = undefined;
        console.log(`Ready. Open a pull request in: ${repos.join(', ')}`);
      }
    } catch (error) {
      if (error.message !== problem) console.log(`Problem: ${error.message}`);
      problem = error.message;
    }
    await new Promise((resolve) => setTimeout(resolve, current ? 30_000 : 3_000));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.argv[2] === 'import') importIntoN8n();
  else await keep();
}
