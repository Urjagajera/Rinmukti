#!/usr/bin/env bash
# Deploys the dashboard to Vercel, running in Mumbai next to the API. It holds no keys: it only knows the API's address.
#   RINMUKTI_API_URL=https://<API address> bash deploy/vercel.sh            list what would be sent
#   RINMUKTI_API_URL=https://<API address> bash deploy/vercel.sh --deploy   publish
# Sign in first with: vercel login
set -euo pipefail
cd "$(dirname "$0")/.."
: "${RINMUKTI_API_URL:?Set RINMUKTI_API_URL to the live API address}"
[[ $RINMUKTI_API_URL =~ ^https://[^/]+$ ]] || { echo "RINMUKTI_API_URL must be HTTPS without a path" >&2; exit 1; }
mode=${1:-}
case "$mode" in ""|--deploy) ;; *) echo "Unknown option $mode" >&2; exit 1;; esac
project=${VERCEL_PROJECT:-rinmukti}
source=$(mktemp -d)
trap 'rm -rf "$source"' EXIT
# Only committed files, so no settings file or local data can be sent.
git archive HEAD package.json package-lock.json packages apps/dashboard | tar -x -C "$source"
if [[ -z $mode ]]; then
  (cd "$source" && find . -type f | sed 's#^\./##' | sort)
  echo "Dry run only. --deploy publishes the site as $project."
  exit 0
fi
vercel project inspect "$project" >/dev/null 2>&1 || vercel project create "$project"
# The app sits in a folder of this repository. Vercel builds that folder with the shared code around it.
vercel api "/v9/projects/$project" -X PATCH -F rootDirectory=apps/dashboard -F framework=nextjs >/dev/null
vercel deploy --cwd "$source" --project "$project" --prod --yes \
  --env "RINMUKTI_API_URL=$RINMUKTI_API_URL" --build-env "RINMUKTI_API_URL=$RINMUKTI_API_URL"
