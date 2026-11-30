#!/usr/bin/env bash
# Adds a new version of the gemini-api-key secret. Usage: infra/scripts/set-gemini-key.sh <project-id>
# The key is read silently and passed to gcloud over stdin only: never as an argument, env var or file.
set -euo pipefail

PROJECT_ID="${1:?usage: set-gemini-key.sh <project-id>}"

read -rsp "Gemini API key: " GEMINI_KEY
echo

if [ -z "$GEMINI_KEY" ]; then
  echo "empty key, aborting" >&2
  exit 1
fi

printf '%s' "$GEMINI_KEY" | gcloud secrets versions add gemini-api-key --project "$PROJECT_ID" --data-file=-
unset GEMINI_KEY
echo "added a new version of gemini-api-key"
