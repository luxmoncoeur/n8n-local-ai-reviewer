# AI Code Reviewer (n8n)

Automated GitHub Pull Request reviews with n8n and the AI model you choose. Run it privately on your own machine with Ollama, or connect any provider with an OpenAI-compatible API.

| Workflow file | Model runs on | Your code is sent to | API cost |
| --- | --- | --- | --- |
| `Github PR Workflow.json` (default) | Your machine, with Ollama | GitHub only | None |
| `Github PR Workflow (Hosted).json` (optional) | Any OpenAI-compatible provider | GitHub and that provider | Pay per token |

Both run the same review code, so you can compare models on the same PR.

## Features

* **Checked findings**: Each finding must quote real code from the diff. The workflow looks up the line number itself and leaves out findings it cannot match.
* **One comment per PR**: New pushes update the same comment.
* **Large PRs**: Big diffs are split into several requests, up to a limit you set. Anything not reviewed is listed.
* **Less noise**: Drafts, lockfiles, minified files and vendored code are skipped.
* **Safer by default**: Unsigned webhooks are ignored, and the model is told to ignore instructions hidden in a PR.
* **Cost control**: The hosted workflow only reviews PRs from the repo owner, members and collaborators. It shows tokens and an estimated cost.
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

## Setup Guide

### 1. Requirements

* Install [Docker Desktop](https://www.docker.com/products/docker-desktop/).
* Install [Ollama](https://ollama.com/), then run `ollama pull qwen2.5:7b`.
* Install [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-apps/install-and-setup/).

### 2. Installation (Docker)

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

Already running n8n? Keep your current container and data, and go to step 3.

### 3. n8n Workflow Configuration

1. Open n8n (`http://localhost:5678`).
2. **Import Workflow**: Click on the workflow menu and select "Import from File". Choose `Github PR Workflow.json`.
3. **GitHub API credential** (*Fetch PR Files from GitHub*, *Find Previous Review* and *Post Review Comment on PR*):
   * Create a fine-grained GitHub token for the repo with **Pull requests: Read and write**.
   * Add it in n8n as a GitHub API credential and select it in all three nodes.
4. **Crypto credential** (*Compute Signature*):
   * Generate a secret with `openssl rand -hex 32` and save it as the **Hmac Secret**. Never leave it empty.
5. **Ollama**: The workflow calls `http://host.docker.internal:11434`. If yours is different, change `apiUrl` in the *Settings* node.
6. **Activate**: Publish the workflow (called "Active" in older n8n versions).

### 4. Running the Tunnel

Execute the following in your terminal to expose the local instance:
`npx cloudflared tunnel --url http://localhost:5678`

### 5. GitHub Webhook

In your repo, go to **Settings → Webhooks → Add webhook**:

* **Payload URL**: your tunnel URL followed by `/webhook/github-pr-review`
* **Content type**: `application/json`
* **Secret**: the same secret as the Crypto credential
* **Events**: only **Pull requests**

*Note: Update the Payload URL in GitHub Webhook settings if the tunnel URL changes.*

## Usage

1. Push code changes to a new branch and open a Pull Request.
2. The AI reviewer will automatically analyze the diff and post a comment on the PR.
3. When you push again, the comment is updated.

If no review appears, open the run in n8n under **Executions**. A run that ends at *Event Ignored* usually means the secrets do not match or the PR is a draft. A run that ends at *Build Review Request* had nothing to review, or the author is not trusted (see `reviewAuthors`).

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

## Tests

`node --test` checks the diff, verification, cost and comment logic in both workflow files. It needs Node.js but no packages, keys or network.

## Limitations

* **AI Accuracy**: Reviews can miss problems or report false ones. They do not replace a human review.
* **Diff Only**: The model does not see the rest of the repository.
* **Request Limit**: Files past `maxRequests` are listed but not reviewed.
* **GitHub Only**: GitLab and Bitbucket are not supported.
* **Host Dependency**: n8n, and Ollama for local reviews, must be running.
* **Dynamic URLs**: Free Cloudflare tunnels require manual GitHub webhook updates upon restart.
* **Hardware Load**: Local LLM processing is resource-intensive.

## Improvement Areas

* **Permanent Infrastructure**: Migrate to a VPS for 24/7 uptime and a static URL.
* **Context Awareness**: Expand analysis beyond diffs to include full repository context.
* **Alerts**: Implement error handling notifications for failed workflow executions.

## Sample Execution

This screenshot is from an earlier version of the workflow.

<img width="436" height="621" alt="image" src="https://github.com/user-attachments/assets/0ec17744-5db4-45bc-a564-920a8a104dd9" />
