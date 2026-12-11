#!/usr/bin/env bash
# Builds all static data into data-pipeline/out/data and uploads it to S3.
#   SKIP_UPLOAD=1 ./run.sh   -> build only
#   rm -rf .cache            -> force fresh downloads
set -euo pipefail
cd "$(dirname "$0")"
BUCKET="${BUCKET:-politicking-site-455993205649}"
REGION="${AWS_REGION:-us-east-1}"

[ -x node_modules/.bin/mapshaper ] || npm install --silent

echo "== members";   node build-members.mjs
echo "== votes";     node build-votes.mjs
echo "== geo";       node build-geo.mjs

echo "== output"
du -sh out/data
ls -l out/data out/data/geo

if [ "${SKIP_UPLOAD:-}" = "1" ]; then echo "SKIP_UPLOAD=1, not uploading"; exit 0; fi

if ! aws s3 ls "s3://$BUCKET" --region "$REGION" >/dev/null 2>&1; then
  echo "== bucket s3://$BUCKET not found, creating"
  aws s3 mb "s3://$BUCKET" --region "$REGION"
fi

echo "== uploading to s3://$BUCKET/data"
# Note: no --delete, so Lambda-written data/profiles/ and data/index.json are never touched.
aws s3 sync out/data "s3://$BUCKET/data" --region "$REGION" \
  --content-type application/json --cache-control "max-age=300" --only-show-errors
echo "== upload done: $(aws s3 ls "s3://$BUCKET/data/" --recursive --region "$REGION" | wc -l | tr -d ' ') objects under data/"
