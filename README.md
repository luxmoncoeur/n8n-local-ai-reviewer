# AI Code Reviewer (n8n)

Automated GitHub Pull Request reviews with n8n and the AI model you choose. Run it privately on your own machine with Ollama, or connect any provider with an OpenAI-compatible API.

| Workflow file | Model runs on | Your code is sent to | API cost |
| --- | --- | --- | --- |
| `Github PR Workflow.json` (default) | Your machine, with Ollama | GitHub only | None |
| `Github PR Workflow (Hosted).json` (optional) | Any OpenAI-compatible provider | GitHub and that provider | Pay per token |

Both run the same review code, so you can compare models on the same PR.

## Features

* **Four checks**: The model looks separately for security holes, logic bugs, hidden errors and removed safety checks.
* **Checked findings**: Each finding must quote code from the diff. The workflow looks up the line number itself and leaves out findings it cannot match.
* **One comment per PR**: New pushes update the same comment. A slow, older run never replaces a newer review.
* **Clear failures**: If the AI cannot finish, the PR comment says so and the n8n run is marked as failed.
* **Large PRs**: Big diffs are split into several requests, up to a limit you set. Anything not reviewed is listed.
* **Less noise**: Drafts, lockfiles, minified files and vendored code are skipped.
* **Safer by default**: Unsigned webhooks are ignored, and the model is told to ignore instructions hidden in a PR.
* **Cost control**: The hosted workflow only reviews PRs from the repo owner, members and collaborators. It shows tokens and an estimated cost.
* **Team rules**: Write your own rules in plain language and the model checks for them too.
* **Commit status**: Optionally show a pass or fail next to the commit.
* **GitHub Enterprise Server**: API addresses come from the webhook, so no URL changes are needed.

## How It Works

1. **Trigger**: A PR is opened, updated, reopened or marked ready for review.
2. **Verification**: n8n checks the GitHub signature.
3. **Processing**: n8n fetches the changed files, skips noise and numbers the lines.
4. **Analysis**: The model looks for bugs, security holes and removed safety checks.
5. **Feedback**: Findings are checked against the diff, then posted with severity, a link to the line and a suggested fix.

## Tech Stack

* **n8n**: Workflow automation.
* **Ollama**: Local LLM execution (default).
* **OpenAI-compatible API**: Optional hosted LLM.
* **GitHub Webhooks**: Event orchestration.
* **Cloudflare Tunnel**: Local server exposure.

## Setup

One computer runs the reviewer. Everyone else needs nothing: reviews appear on the pull request, so they can be read on any phone or laptop.

You need:

* [Docker Desktop](https://www.docker.com/products/docker-desktop/), or Docker on Linux.
* The [Ollama app](https://ollama.com/download) on a Mac. On Windows and Linux it is optional, because Ollama can also run in Docker.
* About 16 GB of memory for the default model.

Download this repository, open a terminal in its folder (Git Bash on Windows) and run:

```bash
./start.sh
```

It asks for your repositories and a [fine-grained GitHub token](https://github.com/settings/personal-access-tokens/new) with **Pull requests: Read and write** and **Webhooks: Read and write**. Then it sets up n8n, the credentials, the model, the tunnel and the GitHub webhooks. When it says `Ready`, open a pull request.

* **After a restart**: Everything starts again with Docker. If the tunnel address changed, the webhooks are updated automatically.
* **Security**: Only signed GitHub webhooks come in through the tunnel. The n8n editor opens only on this computer.
* **Your secrets**: They stay in `.env` and in n8n on this computer. Never commit or share `.env`.
* **To change something**: Edit `.env` (see [.env.example](.env.example)) and run `./start.sh` again. Review options are in the *Settings* node in n8n.
* **To stop**: `docker compose down`. Your data is kept.

Use one computer per repository. Setting it up on a second one moves the webhook there.

### For a team

Run it on a computer or server that is always on.

* **Permanent address**: Create a Cloudflare tunnel that forwards to `http://keeper:8080`, then set `PUBLIC_URL` and `TUNNEL_TOKEN` in `.env`.
* **Busy repositories**: Extra reviews wait in line. Raise `MAX_PARALLEL_REVIEWS` if the computer can handle it.
* **Block merges**: Add **Commit statuses: Read and write** to the token and turn on `commitStatus` in *Settings*. Then require that status in the branch rules. The model can be wrong, so try it without blocking first.
* **Backups**: Back up `.env` and the `ai-reviewer_n8n_data` Docker volume.
* **Privacy**: n8n keeps finished runs, which contain code, for `KEEP_RUNS_HOURS` (7 days by default).

### Manual setup

Use this to add the workflow to an n8n you already have. You also need [Ollama](https://ollama.com/) with `ollama pull qwen2.5:7b`, and [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-apps/install-and-setup/).

#### 1. Installation (Docker)

Run the following command to install n8n with Asia/Manila timezone and data persistence:

```bash
docker run -d --name n8n -p 5678:5678 \
  -e GENERIC_TIMEZONE="Asia/Manila" \
  -e TZ="Asia/Manila" \
  -v n8n_data:/home/node/.n8n \
  --add-host=host.docker.internal:host-gateway \
  docker.n8n.io/n8nio/n8n
```

The `--add-host` line lets n8n reach Ollama on Linux. Docker Desktop does not need it, but it does no harm.

Already running n8n? Keep your current container and data, and go to step 2.

#### 2. n8n Workflow Configuration

1. Open n8n (`http://localhost:5678`).
2. **Import Workflow**: Click on the workflow menu and select "Import from File". Choose `Github PR Workflow.json`.
3. **GitHub API credential** (*Fetch PR Files from GitHub*, *Check Latest Commit*, *Find Previous Review*, *Post Review Comment on PR* and *Set Commit Status*):
   * Create a fine-grained GitHub token for the repo with **Pull requests: Read and write**.
   * Add it in n8n as a GitHub API credential and select it in all five nodes.
4. **Crypto credential** (*Compute Signature*):
   * Generate a secret with `openssl rand -hex 32` and save it as the **Hmac Secret**. Never leave it empty.
5. **Ollama**: The workflow calls `http://host.docker.internal:11434`. If yours is different, change `apiUrl` in the *Settings* node.
6. **Activate**: Publish the workflow (called "Active" in older n8n versions).

#### 3. Running the Tunnel

Execute the following in your terminal to expose the local instance:
`npx cloudflared tunnel --url http://localhost:5678`

#### 4. GitHub Webhook

In your repo, go to **Settings → Webhooks → Add webhook**:

* **Payload URL**: your tunnel URL followed by `/webhook/github-pr-review`
* **Content type**: `application/json`
* **Secret**: the same secret as the Crypto credential
* **Events**: only **Pull requests**

A free tunnel gets a new address each time it starts, so update the Payload URL after a restart.

## Usage

1. Push code changes to a new branch and open a Pull Request.
2. The AI reviewer will automatically analyze the diff and post a comment on the PR.
3. When you push again, the comment is updated.

If no review appears, open the run in n8n under **Executions**. A run that ends at *Event Ignored* usually means the secrets do not match or the PR is a draft. A run that ends at *Build Review Request* had nothing to review, or the author is not trusted (see `reviewAuthors`). A run that ends at *Format Review Comment* was for an older commit.

## Settings

Everything you may want to change is in the **Settings** node of each workflow.

| Setting | What it does |
| --- | --- |
| `title` | Heading of the PR comment. Use a different title for each workflow on the same repo. |
| `apiUrl` | Full address of the chat API |
| `model` | Model name |
| `inputPrice`, `outputPrice` | Hosted only: USD per million tokens, for the cost estimate |
| `reviewAuthors` | `everyone`, or `trusted` for the owner, members and collaborators only |
| `maxCharsPerRequest` | Diff size per request. Lower it for models with a small context. |
| `maxRequests` | Most requests per review. This caps time and cost. |
| `ignoreFiles` | Regular expression for files to skip |
| `teamRules` | Your own rules, one per line, such as `- Never use console.log` |
| `commitStatus` | `true` sets a commit status: failed if there is a High finding, error if the review is incomplete |
| `requestOptions` | Extra options sent to the model |

## Optional: Hosted Model

**This workflow sends the PR title, repository name and diff to the API provider. Do not use it for code you cannot share.**

1. Import `Github PR Workflow (Hosted).json` and select the same GitHub and Crypto credentials.
2. In *Review with AI Model*, add a **Bearer Auth** credential with your provider's API key.
3. Publish it and add a second GitHub webhook that ends in `/webhook/github-pr-review-hosted`.

The default is `ofox/deepseek-v4.1-flash` on [Ofox](https://ofox.ai/hosted). To use another provider, change `apiUrl`, `model` and both prices in *Settings*. Examples of `apiUrl`:

| Provider | `apiUrl` |
| --- | --- |
| OpenAI | `https://api.openai.com/v1/chat/completions` |
| OpenRouter | `https://openrouter.ai/api/v1/chat/completions` |
| Groq | `https://api.groq.com/openai/v1/chat/completions` |
| Your own server (vLLM, LM Studio) | `http://your-server:port/v1/chat/completions` |

If a provider rejects an option such as `temperature`, `max_tokens` or `response_format`, change or remove it in `requestOptions`. Always keep some output limit, because it caps cost.

**Cost:** The estimate uses the reported tokens and the prices in *Settings*. The defaults are the Ofox rates listed on December 29, 2026. The actual charge is in your provider account. Failed requests are not retried, so a retry appears as a separate n8n run.

**Compare both routes:** Publish both workflows and open a PR. To run one again on the same PR, use **Redeliver** under the webhook's **Recent Deliveries** in GitHub.

## Benchmark

`node benchmark.mjs` runs the real prompt and checks on 33 small samples with known bugs or correct code. Use it before changing the prompt or model:

```bash
MODEL=another-model node benchmark.mjs
```

It works with the hosted workflow too, but each sample is a paid request:

```bash
API_KEY=your-key node benchmark.mjs "Github PR Workflow (Hosted).json"
```

The samples are small and were also used to improve the prompt, so real pull requests can score lower.

## Tests

`node --test` checks the diff, verification, cost and comment logic in both workflow files, and the setup helper. It needs Node.js but no packages, keys or network.

## Limitations

* **AI Accuracy**: Reviews can miss problems or report false ones. They do not replace a human review.
* **Diff Only**: The model does not see the rest of the repository.
* **Request Limit**: Files past `maxRequests` are listed but not reviewed.
* **GitHub Only**: GitLab and Bitbucket are not supported.
* **Host Dependency**: n8n, and Ollama for local reviews, must be running. If a PR was opened while they were off, use **Redeliver** under the webhook's **Recent Deliveries** in GitHub.
* **Dynamic URLs**: Free Cloudflare tunnels change address on restart. `start.sh` handles this, but a permanent address is more reliable.
* **Hardware Load**: Local LLM processing is resource-intensive.

## Improvement Areas

* **Context Awareness**: Expand analysis beyond diffs to include full repository context.

## Sample Execution

This screenshot is from an earlier version of the workflow.

<img width="436" height="621" alt="image" src="https://github.com/user-attachments/assets/0ec17744-5db4-45bc-a564-920a8a104dd9" />
