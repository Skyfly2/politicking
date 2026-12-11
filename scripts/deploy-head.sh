#!/usr/bin/env bash
# Build the frontend from the committed HEAD (ignoring uncommitted work-in-progress
# from parallel agents) and publish it to S3 + CloudFront. Never touches /data.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BUCKET="s3://politicking-site-455993205649"
DIST_ID="E2TW3VG18MTMOP"
WT="$(mktemp -d)/wt"

git -C "$ROOT" worktree add -q --detach "$WT" HEAD
trap 'git -C "$ROOT" worktree remove --force "$WT" >/dev/null 2>&1 || true' EXIT
ln -s "$ROOT/frontend/node_modules" "$WT/frontend/node_modules"

cd "$WT/frontend"
npx vite build --emptyOutDir --logLevel warn
aws s3 sync dist "$BUCKET/" --exclude 'data/*' --exclude index.html \
  --cache-control 'public,max-age=31536000,immutable' --only-show-errors
aws s3 cp dist/index.html "$BUCKET/index.html" --cache-control no-cache --content-type text/html --only-show-errors
aws cloudfront create-invalidation --distribution-id "$DIST_ID" --paths '/index.html' '/' --query Invalidation.Status --output text >/dev/null
echo "deployed $(git rev-parse --short HEAD) → https://d2q701zenwu6tn.cloudfront.net"
