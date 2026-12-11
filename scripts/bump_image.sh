#!/usr/bin/env bash
# CI calls this after publishing: point Git at the new image and let Argo CD pull it.
# Usage: scripts/bump_image.sh <built-sha> <previous-sha> <owner/repo>
set -euo pipefail

sha="$1"
before="$2"
image="ghcr.io/${3,,}"
# What ends up in the image (see Dockerfile).
code=(Dockerfile .dockerignore package.json package-lock.json
  server.js store.js metrics.js index.html app.js styles.css)

# A rollback only reverts manifests. Promoting it would redeploy the bad code.
if git cat-file -e "${before}^{commit}" 2>/dev/null && git diff --quiet "$before" "$sha" -- "${code[@]}"; then
  echo "No application change, nothing to promote."
  exit 0
fi

git fetch --quiet origin main
if ! git diff --quiet "$sha" origin/main -- "${code[@]}"; then
  echo "main already has newer code; its own run will promote it."
  exit 0
fi

git checkout --quiet -B main origin/main
for file in k8s/deployment.yaml infra/variables.tf; do
  sed -E "s|(${image}):[0-9a-f]{40}|\1:${sha}|" "$file" > "$file.tmp"
  mv "$file.tmp" "$file"
done

if git diff --quiet; then
  echo "Image ${sha} is already deployed."
  exit 0
fi

git commit --quiet -am "Deploy ${sha:0:7} through Git"
git push --quiet origin main
