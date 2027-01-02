#!/bin/bash
set -euo pipefail

if [ -z "${VERCEL_BASE_URL:-}" ]; then
  echo "VERCEL_BASE_URL is required"
  exit 1
fi

if [ -z "${VERCEL_AUTOMATION_BYPASS_SECRET:-}" ]; then
  echo "VERCEL_AUTOMATION_BYPASS_SECRET is required"
  exit 1
fi

options=(--fail --silent --show-error)
if [[ "${PR_PREVIEW:-}" == true ]]; then
  # A successful deployment may briefly return a transient HTTP error.
  options+=(--retry 3 --retry-delay 2 --retry-connrefused --max-time 10 --retry-max-time 25)
fi

status=$(curl "${options[@]}" \
  --header "x-vercel-protection-bypass: ${VERCEL_AUTOMATION_BYPASS_SECRET}" \
  --output /dev/null --write-out '%{http_code}' "$VERCEL_BASE_URL")
printf 'URL: %s\nHTTP status code: %s\n' "$VERCEL_BASE_URL" "$status"
if [[ "${PR_PREVIEW:-}" == true && "$status" != 2?? ]]; then
  echo "Expected a successful preview response without redirects"
  exit 1
fi
