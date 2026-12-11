#!/usr/bin/env bash
# Idempotent infra for politicking: S3 + CloudFront (OAC, SPA rewrite fn) + Lambda (Function URL) + IAM. Secrets are managed separately (set-keys.sh).
# Usage: infra/deploy.sh   (API keys live in Secrets Manager; see infra/set-keys.sh)
set -euo pipefail

export AWS_REGION="${AWS_REGION:-us-east-1}"
export AWS_DEFAULT_REGION="$AWS_REGION"
export AWS_PAGER=""

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
BUCKET="${BUCKET:-politicking-site-$ACCOUNT}"
FN="politicking-api"
ROLE="politicking-api-role"
MODEL="${MODEL:-deepseek/deepseek-v4.1-flash}"
OAC_NAME="politicking-oac"
CF_FN_NAME="politicking-spa-rewrite"
CACHE_POLICY_NAME="politicking-data-short"
DIST_COMMENT="politicking"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

log() { printf '\n==> %s\n' "$*"; }

# ---------------------------------------------------------------- S3
log "S3 bucket $BUCKET"
if aws s3api head-bucket --bucket "$BUCKET" >/dev/null 2>&1; then
  echo "exists"
else
  aws s3api create-bucket --bucket "$BUCKET" >/dev/null 2>"$TMP/err" || grep -q BucketAlreadyOwnedByYou "$TMP/err" || { cat "$TMP/err"; exit 1; }
fi
aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true

# Secrets (Secrets Manager politicking/openrouter_api_key, politicking/datagov_api_key) are NOT managed here;
# set them with infra/set-keys.sh (reads from files/stdin). Lambda degrades gracefully if missing.

# ---------------------------------------------------------------- IAM role
log "IAM role $ROLE"
cat >"$TMP/trust.json" <<EOF
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}
EOF
NEW_ROLE=0
if ! aws iam get-role --role-name "$ROLE" >/dev/null 2>&1; then
  aws iam create-role --role-name "$ROLE" --assume-role-policy-document "file://$TMP/trust.json" >/dev/null
  NEW_ROLE=1
fi
ROLE_ARN="arn:aws:iam::$ACCOUNT:role/$ROLE"
FN_ARN="arn:aws:lambda:$AWS_REGION:$ACCOUNT:function:$FN"
cat >"$TMP/policy.json" <<EOF
{"Version":"2012-10-17","Statement":[
 {"Effect":"Allow","Action":["s3:GetObject","s3:PutObject","s3:DeleteObject"],"Resource":"arn:aws:s3:::$BUCKET/*"},
 {"Effect":"Allow","Action":["s3:ListBucket"],"Resource":"arn:aws:s3:::$BUCKET"},
 {"Effect":"Allow","Action":["secretsmanager:GetSecretValue"],"Resource":[
   "arn:aws:secretsmanager:$AWS_REGION:$ACCOUNT:secret:politicking/openrouter_api_key-*",
   "arn:aws:secretsmanager:$AWS_REGION:$ACCOUNT:secret:politicking/datagov_api_key-*"]},
 {"Effect":"Allow","Action":["lambda:InvokeFunction"],"Resource":"$FN_ARN"},
 {"Effect":"Allow","Action":["logs:CreateLogGroup","logs:CreateLogStream","logs:PutLogEvents"],"Resource":"*"}
]}
EOF
aws iam put-role-policy --role-name "$ROLE" --policy-name politicking-api-inline --policy-document "file://$TMP/policy.json"
[ "$NEW_ROLE" = 1 ] && { echo "waiting for role propagation"; sleep 12; }

# ---------------------------------------------------------------- Lambda
log "Lambda $FN"
(cd "$ROOT/backend/src" && zip -qr "$TMP/fn.zip" .)
ENV_JSON="{\"Variables\":{\"BUCKET\":\"$BUCKET\",\"MODEL\":\"$MODEL\"}}"
if aws lambda get-function --function-name "$FN" >/dev/null 2>&1; then
  aws lambda update-function-code --function-name "$FN" --zip-file "fileb://$TMP/fn.zip" >/dev/null
  aws lambda wait function-updated-v2 --function-name "$FN"
  aws lambda update-function-configuration --function-name "$FN" --runtime nodejs22.x --handler index.handler \
    --memory-size 1024 --timeout 900 --role "$ROLE_ARN" --environment "$ENV_JSON" >/dev/null
else
  for i in 1 2 3 4 5; do
    aws lambda create-function --function-name "$FN" --runtime nodejs22.x --architectures arm64 \
      --handler index.handler --role "$ROLE_ARN" --memory-size 1024 --timeout 900 \
      --environment "$ENV_JSON" --zip-file "fileb://$TMP/fn.zip" >/dev/null && break
    echo "create-function failed (role propagation?), retry $i"; sleep 8
  done
fi
aws lambda wait function-updated-v2 --function-name "$FN"
aws lambda delete-function-concurrency --function-name "$FN" >/dev/null 2>&1 || true
aws lambda put-function-event-invoke-config --function-name "$FN" --maximum-retry-attempts 0 >/dev/null

log "Function URL"
CORS='{"AllowOrigins":["*"],"AllowMethods":["*"],"AllowHeaders":["*"],"MaxAge":86400}'
if aws lambda get-function-url-config --function-name "$FN" >/dev/null 2>&1; then
  aws lambda update-function-url-config --function-name "$FN" --auth-type NONE --invoke-mode RESPONSE_STREAM --cors "$CORS" >/dev/null
else
  aws lambda create-function-url-config --function-name "$FN" --auth-type NONE --invoke-mode RESPONSE_STREAM --cors "$CORS" >/dev/null
fi
FN_URL="$(aws lambda get-function-url-config --function-name "$FN" --query FunctionUrl --output text)"
FN_HOST="$(echo "$FN_URL" | sed -E 's#https://([^/]+)/?#\1#')"
POLICY_NOW="$(aws lambda get-policy --function-name "$FN" --query Policy --output text 2>/dev/null || echo '')"
if ! grep -q FunctionURLAllowPublicAccess <<<"$POLICY_NOW"; then
  aws lambda add-permission --function-name "$FN" --statement-id FunctionURLAllowPublicAccess \
    --action lambda:InvokeFunctionUrl --principal '*' --function-url-auth-type NONE >/dev/null
fi
if ! grep -q FunctionURLInvokeAllowPublicAccess <<<"$POLICY_NOW"; then
  # Newer accounts also require lambda:InvokeFunction (conditioned on lambda:InvokedViaFunctionUrl) for public URLs.
  aws lambda add-permission --function-name "$FN" --statement-id FunctionURLInvokeAllowPublicAccess \
    --action lambda:InvokeFunction --principal '*' --invoked-via-function-url >/dev/null 2>&1 \
  || python3 -c "import boto3,sys; boto3.client('lambda',region_name='$AWS_REGION').add_permission(FunctionName='$FN',StatementId='FunctionURLInvokeAllowPublicAccess',Action='lambda:InvokeFunction',Principal='*',InvokedViaFunctionUrl=True)" \
  || echo "WARN: could not add InvokedViaFunctionUrl permission (old CLI, no boto3). Upgrade AWS CLI and rerun, or the URL returns 403."
fi

# ---------------------------------------------------------------- CloudFront: OAC
log "CloudFront OAC"
OAC_ID="$(aws cloudfront list-origin-access-controls --query "OriginAccessControlList.Items[?Name=='$OAC_NAME'].Id | [0]" --output text)"
if [ -z "$OAC_ID" ] || [ "$OAC_ID" = "None" ]; then
  OAC_ID="$(aws cloudfront create-origin-access-control --origin-access-control-config \
    "Name=$OAC_NAME,SigningProtocol=sigv4,SigningBehavior=always,OriginAccessControlOriginType=s3" \
    --query OriginAccessControl.Id --output text)"
fi
echo "OAC $OAC_ID"

# ---------------------------------------------------------------- CloudFront Function (SPA rewrite)
log "CloudFront Function $CF_FN_NAME"
cat >"$TMP/cf-fn.js" <<'EOF'
function handler(event) {
  var req = event.request;
  var uri = req.uri;
  if (uri.indexOf('/data/') === 0 || uri.indexOf('/api/') === 0) return req;
  var last = uri.substring(uri.lastIndexOf('/') + 1);
  if (last.indexOf('.') === -1) req.uri = '/index.html';
  return req;
}
EOF
if aws cloudfront describe-function --name "$CF_FN_NAME" >/dev/null 2>&1; then
  ETAG="$(aws cloudfront describe-function --name "$CF_FN_NAME" --query ETag --output text)"
  ETAG="$(aws cloudfront update-function --name "$CF_FN_NAME" --if-match "$ETAG" \
    --function-config Comment=politicking,Runtime=cloudfront-js-2.0 --function-code "fileb://$TMP/cf-fn.js" --query ETag --output text)"
else
  ETAG="$(aws cloudfront create-function --name "$CF_FN_NAME" \
    --function-config Comment=politicking,Runtime=cloudfront-js-2.0 --function-code "fileb://$TMP/cf-fn.js" --query ETag --output text)"
fi
aws cloudfront publish-function --name "$CF_FN_NAME" --if-match "$ETAG" >/dev/null
CF_FN_ARN="$(aws cloudfront describe-function --name "$CF_FN_NAME" --stage LIVE --query FunctionSummary.FunctionMetadata.FunctionARN --output text)"

# ---------------------------------------------------------------- Cache policy for /data/* (short TTL, honors origin max-age)
log "Cache policy $CACHE_POLICY_NAME"
CP_ID="$(aws cloudfront list-cache-policies --type custom --query "CachePolicyList.Items[?CachePolicy.CachePolicyConfig.Name=='$CACHE_POLICY_NAME'].CachePolicy.Id | [0]" --output text)"
if [ -z "$CP_ID" ] || [ "$CP_ID" = "None" ]; then
  cat >"$TMP/cp.json" <<EOF
{"Name":"$CACHE_POLICY_NAME","Comment":"politicking data: short TTL","MinTTL":0,"DefaultTTL":60,"MaxTTL":300,
 "ParametersInCacheKeyAndForwardedToOrigin":{"EnableAcceptEncodingGzip":true,"EnableAcceptEncodingBrotli":true,
  "HeadersConfig":{"HeaderBehavior":"none"},"CookiesConfig":{"CookieBehavior":"none"},"QueryStringsConfig":{"QueryStringBehavior":"none"}}}
EOF
  CP_ID="$(aws cloudfront create-cache-policy --cache-policy-config "file://$TMP/cp.json" --query CachePolicy.Id --output text)"
fi
echo "cache policy $CP_ID"

# ---------------------------------------------------------------- Distribution
log "CloudFront distribution"
CACHING_OPTIMIZED=658327ea-f89d-4fab-a63d-7e88639e58f6
CACHING_DISABLED=4135ea2d-6df8-44a3-9df3-4b5a84be39ad
ALL_VIEWER_EXCEPT_HOST=b689b0a8-53d0-40ab-baf2-68738e2966ac
DIST_ID="$(aws cloudfront list-distributions --query "DistributionList.Items[?Comment=='$DIST_COMMENT'].Id | [0]" --output text)"
if [ -z "$DIST_ID" ] || [ "$DIST_ID" = "None" ]; then DIST_ID=""; CALLER_REF="politicking-$(date +%s)"; else
  aws cloudfront get-distribution-config --id "$DIST_ID" >"$TMP/cur.json"
  CALLER_REF="$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["DistributionConfig"]["CallerReference"])' "$TMP/cur.json")"
  DIST_ETAG="$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["ETag"])' "$TMP/cur.json")"
fi
METHODS_ALL='{"Quantity":7,"Items":["GET","HEAD","OPTIONS","PUT","POST","PATCH","DELETE"],"CachedMethods":{"Quantity":2,"Items":["GET","HEAD"]}}'
METHODS_GET='{"Quantity":2,"Items":["GET","HEAD"],"CachedMethods":{"Quantity":2,"Items":["GET","HEAD"]}}'
cat >"$TMP/dist.json" <<EOF
{
  "CallerReference": "$CALLER_REF",
  "Comment": "$DIST_COMMENT",
  "Enabled": true,
  "HttpVersion": "http2and3",
  "IsIPV6Enabled": true,
  "PriceClass": "PriceClass_100",
  "DefaultRootObject": "index.html",
  "Aliases": {"Quantity": 0},
  "CustomErrorResponses": {"Quantity": 0},
  "Origins": {"Quantity": 2, "Items": [
    {"Id": "s3", "DomainName": "$BUCKET.s3.$AWS_REGION.amazonaws.com", "OriginPath": "",
     "OriginAccessControlId": "$OAC_ID", "S3OriginConfig": {"OriginAccessIdentity": ""},
     "CustomHeaders": {"Quantity": 0}},
    {"Id": "api", "DomainName": "$FN_HOST", "OriginPath": "", "CustomHeaders": {"Quantity": 0},
     "CustomOriginConfig": {"HTTPPort": 80, "HTTPSPort": 443, "OriginProtocolPolicy": "https-only",
       "OriginSslProtocols": {"Quantity": 1, "Items": ["TLSv1.2"]}, "OriginReadTimeout": 60, "OriginKeepaliveTimeout": 5}}
  ]},
  "DefaultCacheBehavior": {
    "TargetOriginId": "s3", "ViewerProtocolPolicy": "redirect-to-https", "Compress": true,
    "CachePolicyId": "$CACHING_OPTIMIZED", "AllowedMethods": $METHODS_GET,
    "FunctionAssociations": {"Quantity": 1, "Items": [{"EventType": "viewer-request", "FunctionARN": "$CF_FN_ARN"}]}
  },
  "CacheBehaviors": {"Quantity": 2, "Items": [
    {"PathPattern": "/api/*", "TargetOriginId": "api", "ViewerProtocolPolicy": "redirect-to-https", "Compress": true,
     "CachePolicyId": "$CACHING_DISABLED", "OriginRequestPolicyId": "$ALL_VIEWER_EXCEPT_HOST",
     "AllowedMethods": $METHODS_ALL},
    {"PathPattern": "/data/*", "TargetOriginId": "s3", "ViewerProtocolPolicy": "redirect-to-https", "Compress": true,
     "CachePolicyId": "$CP_ID", "AllowedMethods": $METHODS_GET}
  ]}
}
EOF
if [ -z "$DIST_ID" ]; then
  DIST_ID="$(aws cloudfront create-distribution --distribution-config "file://$TMP/dist.json" --query Distribution.Id --output text)"
  echo "created $DIST_ID (deploying in background; takes several minutes)"
else
  # Merge our fields over the current full config (UpdateDistribution needs every field).
  python3 -c 'import json,sys
def key(d): return d.get("Id") or d.get("PathPattern") or d.get("EventType") if isinstance(d,dict) else None
def merge(a,b):
    if isinstance(a,dict) and isinstance(b,dict):
        o=dict(a)
        for k,v in b.items(): o[k]=merge(a[k],v) if k in a else v
        return o
    if isinstance(a,list) and isinstance(b,list) and all(key(x) for x in b):
        old={key(x):x for x in a}
        return [merge(old[key(x)],x) if key(x) in old else x for x in b]
    return b
cur=json.load(open(sys.argv[1]))["DistributionConfig"]; new=json.load(open(sys.argv[2]))
json.dump(merge(cur,new),open(sys.argv[3],"w"))' "$TMP/cur.json" "$TMP/dist.json" "$TMP/merged.json"
  aws cloudfront update-distribution --id "$DIST_ID" --if-match "$DIST_ETAG" --distribution-config "file://$TMP/merged.json" >/dev/null
  echo "updated $DIST_ID"
fi
CF_DOMAIN="$(aws cloudfront get-distribution --id "$DIST_ID" --query Distribution.DomainName --output text)"
DIST_ARN="arn:aws:cloudfront::$ACCOUNT:distribution/$DIST_ID"

# ---------------------------------------------------------------- Bucket policy (OAC). ListBucket => missing keys return 404 not 403.
log "Bucket policy"
cat >"$TMP/bp.json" <<EOF
{"Version":"2012-10-17","Statement":[
 {"Sid":"CloudFrontOACGet","Effect":"Allow","Principal":{"Service":"cloudfront.amazonaws.com"},"Action":"s3:GetObject",
  "Resource":"arn:aws:s3:::$BUCKET/*","Condition":{"StringEquals":{"AWS:SourceArn":"$DIST_ARN"}}},
 {"Sid":"CloudFrontOACList","Effect":"Allow","Principal":{"Service":"cloudfront.amazonaws.com"},"Action":"s3:ListBucket",
  "Resource":"arn:aws:s3:::$BUCKET","Condition":{"StringEquals":{"AWS:SourceArn":"$DIST_ARN"}}}
]}
EOF
aws s3api put-bucket-policy --bucket "$BUCKET" --policy "file://$TMP/bp.json"

# ---------------------------------------------------------------- Outputs
cat >"$HERE/outputs.json" <<EOF
{
  "bucket": "$BUCKET",
  "distributionId": "$DIST_ID",
  "cloudfrontDomain": "$CF_DOMAIN",
  "functionName": "$FN",
  "functionUrl": "$FN_URL"
}
EOF
log "Done"; cat "$HERE/outputs.json"
echo "CloudFront status: $(aws cloudfront get-distribution --id "$DIST_ID" --query Distribution.Status --output text)"
