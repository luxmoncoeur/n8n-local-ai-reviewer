#!/bin/sh
# Sets up and starts the local AI reviewer. Run it again after changing .env.
# The first time, it asks for the repositories (or use ./start.sh owner/repo) and a GitHub token.
# Needs Docker. On Windows, run it in Git Bash.
set -eu
cd "$(dirname "$0")"

fail() { echo "$1" >&2; exit 1; }
answers() { curl -fsS -m 5 "$1" >/dev/null 2>&1; }
random() { od -An -N32 -tx1 /dev/urandom | tr -d ' \n'; }

docker compose version >/dev/null 2>&1 || fail "Install Docker Desktop first: https://www.docker.com/products/docker-desktop/"
docker info >/dev/null 2>&1 || fail "Open Docker Desktop, wait until it is running, then try again."

if [ ! -f .env ]; then
  extra=
  if [ "$(uname)" != Linux ] && answers http://localhost:11434/api/version; then
    echo "Using the Ollama app on this computer."
  elif [ "$(uname)" = Darwin ]; then
    fail "Install and open Ollama first (Docker cannot use a Mac's GPU): https://ollama.com/download"
  else
    echo "Ollama will run in Docker."
    extra='COMPOSE_PROFILES=ollama
OLLAMA_URL=http://ollama:11434'
  fi
  if answers http://localhost:5678/healthz; then
    echo "Another n8n already uses port 5678, so this one will use 5679."
    extra="$extra
N8N_PORT=5679"
  fi

  repos=$*
  while [ -z "$repos" ]; do
    printf 'Repositories to review (owner/repo, separate with spaces): '
    read -r repos || fail "No repository entered."
  done
  echo "Create a fine-grained token for them: https://github.com/settings/personal-access-tokens/new"
  echo "Permissions: Pull requests (Read and write) and Webhooks (Read and write)."
  stty -echo 2>/dev/null || true
  trap 'stty echo 2>/dev/null || true' EXIT
  token=
  while [ -z "$token" ]; do
    printf 'Paste the token (it stays hidden, and only in .env on this computer): '
    read -r token || fail "No token entered."
    echo
  done
  stty echo 2>/dev/null || true

  (umask 077; cat > .env) <<END
REPOS="$repos"
GITHUB_TOKEN=$token
WEBHOOK_SECRET=$(random)
N8N_ENCRYPTION_KEY=$(random)
$extra
END
fi

docker compose up -d
# A new container starts with an empty log, so an old "Ready" is never shown.
docker compose up -d --force-recreate --no-deps keeper

next=1
while :; do
  log=$(docker compose logs --no-log-prefix keeper)
  if [ -n "$log" ]; then
    printf '%s\n' "$log" | tail -n "+$next"
    next=$(($(printf '%s\n' "$log" | wc -l) + 1))
  fi
  case $log in
    *Ready.*) break ;;
    *Problem:*) fail "Fix this (settings are in .env), then run ./start.sh again." ;;
  esac
  sleep 2
done
echo "n8n editor: http://$(docker compose port n8n 5678)"
echo "It keeps running in the background and starts again with Docker. To stop it: docker compose down"
