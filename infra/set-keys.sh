#!/usr/bin/env bash
# Store API keys in AWS Secrets Manager. Values are read from FILES or STDIN, never CLI args.
#
#   infra/set-keys.sh openrouter path/to/openrouter.key
#   infra/set-keys.sh datagov    path/to/datagov.key
#   pbpaste | infra/set-keys.sh openrouter -          # '-' = stdin
#
# Creates the secret if missing, otherwise put-secret-value. Then forces a Lambda cold start so the
# new value is picked up (the function caches secrets in memory).
set -euo pipefail
export AWS_REGION="${AWS_REGION:-us-east-1}" AWS_DEFAULT_REGION="${AWS_REGION:-us-east-1}" AWS_PAGER=""

usage() { sed -n '2,8p' "$0"; exit 1; }
[ $# -eq 2 ] || usage
case "$1" in
  openrouter) NAME="politicking/openrouter_api_key" ;;
  datagov)    NAME="politicking/datagov_api_key" ;;
  *) usage ;;
esac

umask 077
TMP="$(mktemp)"; trap 'rm -f "$TMP"' EXIT
if [ "$2" = "-" ]; then cat >"$TMP"; else cat -- "$2" >"$TMP"; fi
# strip trailing whitespace/newlines
printf '%s' "$(tr -d '\r' <"$TMP" | sed -e 's/[[:space:]]*$//')" >"$TMP"
[ -s "$TMP" ] || { echo "empty secret value" >&2; exit 1; }

if aws secretsmanager describe-secret --secret-id "$NAME" >/dev/null 2>&1; then
  aws secretsmanager put-secret-value --secret-id "$NAME" --secret-string "file://$TMP" >/dev/null
  echo "updated $NAME"
else
  aws secretsmanager create-secret --name "$NAME" --secret-string "file://$TMP" >/dev/null
  echo "created $NAME"
fi

# Force new execution environments (cached secrets) by touching configuration.
FN="politicking-api"
if aws lambda get-function --function-name "$FN" >/dev/null 2>&1; then
  aws lambda update-function-configuration --function-name "$FN" --description "keys updated $(date -u +%FT%TZ)" >/dev/null
  aws lambda wait function-updated-v2 --function-name "$FN"
  echo "lambda $FN refreshed"
fi
