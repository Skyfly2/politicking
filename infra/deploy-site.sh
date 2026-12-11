#!/usr/bin/env bash
# Build frontend and sync to S3 root (data/ untouched), then invalidate CloudFront.
set -euo pipefail
export AWS_REGION="${AWS_REGION:-us-east-1}" AWS_DEFAULT_REGION="${AWS_REGION:-us-east-1}" AWS_PAGER=""
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
OUT="$HERE/outputs.json"
[ -f "$OUT" ] || { echo "run infra/deploy.sh first (missing $OUT)"; exit 1; }
BUCKET="$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["bucket"])' "$OUT")"
DIST_ID="$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["distributionId"])' "$OUT")"
cd "$ROOT/frontend"
npm ci
npm run build
# hashed assets: long cache; everything else (index.html etc): short
aws s3 sync dist "s3://$BUCKET/" --delete --exclude 'data/*' --exclude 'assets/*' --cache-control 'max-age=60'
aws s3 sync dist/assets "s3://$BUCKET/assets/" --delete --cache-control 'public,max-age=31536000,immutable'
aws cloudfront create-invalidation --distribution-id "$DIST_ID" --paths '/*' --query 'Invalidation.Id' --output text
echo "site deployed: https://$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["cloudfrontDomain"])' "$OUT")"
