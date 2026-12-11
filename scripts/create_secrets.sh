#!/usr/bin/env bash
# Create the two Secrets that are never stored in Git. Existing ones are kept.
# Usage: scripts/create_secrets.sh [kubectl-context]
set -euo pipefail

kube=(kubectl)
if [[ -n "${1:-}" ]]; then kube+=(--context "$1"); fi

if ! "${kube[@]}" get secret app-secret >/dev/null 2>&1; then
  "${kube[@]}" create secret generic app-secret --from-literal=API_KEY="$(openssl rand -hex 16)"
fi

if ! "${kube[@]}" get secret rythm-db >/dev/null 2>&1; then
  db_pw="$(openssl rand -hex 16)"
  "${kube[@]}" create secret generic rythm-db \
    --from-literal=POSTGRES_PASSWORD="$db_pw" \
    --from-literal=DATABASE_URL="postgres://rythm:${db_pw}@rythm-db:5432/rythm"
fi
