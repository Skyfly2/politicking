#!/usr/bin/env bash
# Fast code-only Lambda update: zip backend/src and update-function-code.
set -euo pipefail
export AWS_REGION="${AWS_REGION:-us-east-1}" AWS_DEFAULT_REGION="${AWS_REGION:-us-east-1}" AWS_PAGER=""
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FN="${FN:-politicking-api}"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
(cd "$ROOT/backend/src" && zip -qr "$TMP/fn.zip" .)
aws lambda update-function-code --function-name "$FN" --zip-file "fileb://$TMP/fn.zip" --query 'LastModified' --output text
aws lambda wait function-updated-v2 --function-name "$FN"
echo "deployed $FN"
