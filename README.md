# AI Code Reviewer (n8n + Ollama)

An automated code review system utilizing n8n and Ollama to analyze GitHub Pull Requests. It runs on your own machine by default. A separate, optional workflow uses a hosted model instead.

| Workflow file | Model runs on | Your code is sent to | Cost per review |
| --- | --- | --- | --- |
| `Github PR Workflow.json` (default) | Your machine, with Ollama | GitHub only | No API fee |
| `Github PR Workflow (Hosted).json` (optional) | A hosted API | GitHub and the API provider | Pay per token |

Both use the same instructions, diff and limits, so you can compare their results on the same PR.

## How It Works

1. **Trigger**: Opening or updating a Pull Request sends a signed webhook event.
2. **Verification**: n8n checks the GitHub signature and ignores anything unsigned.
3. **Processing**: n8n fetches the changed files and adds line numbers to the diff.
4. **Analysis**: The model looks for bugs, security holes and other real problems.
5. **Feedback**: The review is posted on the PR with severity, `file:line` references, token usage and any files that were not reviewed.

## Tech Stack

* **n8n**: Workflow automation.
* **Ollama**: Local LLM execution (default).
* **Hosted API**: Optional hosted LLM.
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
  -v ~/.n8n:/home/node/.n8n \
  docker.n8n.io/n8nio/n8n

```

### 3. n8n Workflow Configuration

1. Open n8n (`http://localhost:5678`).
2. **Import Workflow**: Click on the workflow menu and select "Import from File". Choose `Github PR Workflow.json`.
3. **GitHub API credential** (*Fetch PR Files from GitHub* and *Post Review Comment on PR*):
   * Create a fine-grained GitHub token for the repo with **Pull requests: Read and write**.
   * Add it in n8n as a GitHub API credential and select it in both nodes.
4. **Crypto credential** (*Compute Signature*):
   * Generate a secret with `openssl rand -hex 32` and save it as the **Hmac Secret**. Never leave it empty.
5. **Ollama**: The workflow calls `http://host.docker.internal:11434`. Change the URL in *Review with Ollama* if yours is different.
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

If no review appears, open the run in n8n under **Executions**. A run that ends at *Event Ignored* usually means the secrets do not match.

## Optional: Hosted Model

**This workflow sends the PR title, repository name and diff to the API provider. Do not use it for code you cannot share.**

1. Import `Github PR Workflow (Hosted).json` and select the same GitHub and Crypto credentials.
2. In *Review with Hosted Model*, add a **Bearer Auth** credential with your provider's API key.
3. Publish it and add a second GitHub webhook that ends in `/webhook/github-pr-review-hosted`.

The default is `ofox/deepseek-v4.1-flash` on [Ofox](https://ofox.ai/hosted). To use another model, edit `MODEL` in *Build Review Request* and `RATES` in *Format Review Comment*. To use another provider with an OpenAI-compatible chat completions API, also change the URL in *Review with Hosted Model*.

**Cost:** Each comment shows an estimate based on the reported tokens and the Ofox rates listed on December 29, 2026 ($0.12 input and $0.48 output per million tokens). The actual charge is in your provider account. Each run makes one model request with no automatic retries, so a retry appears as a separate n8n run.

**Compare both routes:** Publish both workflows and open a PR. To run one again on the same PR, use **Redeliver** under the webhook's **Recent Deliveries** in GitHub.

## Tests

`node --test` checks the diff, cost and comment logic in both workflow files. It needs Node.js but no packages, keys or network.

## Limitations

* **AI Accuracy**: Reviews can miss problems or report false ones. They do not replace a human review.
* **Large PRs**: Up to about 36,000 characters of diff are reviewed. Files that do not fit are listed in the comment.

* **Host Dependency**: Requires the host machine and Docker container to be running.
* **Dynamic URLs**: Free Cloudflare tunnels require manual GitHub webhook updates upon restart.
* **Hardware Load**: Local LLM processing is resource-intensive.

## Improvement Areas

* **Permanent Infrastructure**: Migrate to a VPS for 24/7 uptime and a static URL.
* **Context Awareness**: Expand analysis beyond diffs to include full repository context.
* **Alerts**: Implement error handling notifications for failed workflow executions.

## Sample Execution

This screenshot is from an earlier version of the workflow.

<img width="436" height="621" alt="image" src="https://github.com/user-attachments/assets/0ec17744-5db4-45bc-a564-920a8a104dd9" />
