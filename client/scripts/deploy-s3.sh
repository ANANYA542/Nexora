#!/usr/bin/env bash
# Build the UI and upload it to S3, then invalidate CloudFront.
# Usage: S3_BUCKET=my-bucket CF_DISTRIBUTION_ID=E123ABC ./scripts/deploy-s3.sh
set -euo pipefail

: "${S3_BUCKET:?Set S3_BUCKET}"
: "${CF_DISTRIBUTION_ID:?Set CF_DISTRIBUTION_ID}"

cd "$(dirname "$0")/.."

npm ci
npm run build

# Hashed assets: cache for a year
aws s3 sync dist/ "s3://$S3_BUCKET/" --delete \
  --exclude "index.html" \
  --cache-control "public,max-age=31536000,immutable"

# index.html: always revalidate so new deploys show up immediately
aws s3 cp dist/index.html "s3://$S3_BUCKET/index.html" \
  --cache-control "no-cache,no-store,must-revalidate" \
  --content-type "text/html"

aws cloudfront create-invalidation \
  --distribution-id "$CF_DISTRIBUTION_ID" \
  --paths "/index.html" "/"

echo "Deployed to s3://$S3_BUCKET"
