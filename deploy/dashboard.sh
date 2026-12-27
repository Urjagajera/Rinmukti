#!/usr/bin/env bash
# Deploys the dashboard to Cloud Run in Mumbai, next to the API. It holds no keys: it only knows the API's address.
#   bash deploy/dashboard.sh            print the command
#   bash deploy/dashboard.sh --build    build the image on this computer (rinmukti-dashboard:local)
#   bash deploy/dashboard.sh --deploy   publish
set -euo pipefail
cd "$(dirname "$0")/.."
mode=${1:-}
case "$mode" in ""|--build|--deploy) ;; *) echo "Unknown option $mode" >&2; exit 1;; esac
source=$(mktemp -d)
trap 'rm -rf "$source"' EXIT
# Only committed files, so no settings file or local data can be sent.
git archive HEAD package.json package-lock.json packages apps/dashboard deploy/dashboard.Dockerfile | tar -x -C "$source"
mv "$source/deploy/dashboard.Dockerfile" "$source/Dockerfile"
if [[ $mode == --build ]]; then docker build -t rinmukti-dashboard:local "$source"; exit; fi
: "${GCP_PROJECT:?Set GCP_PROJECT to the project ID}"
: "${GCP_PROJECT_NUMBER:?Set GCP_PROJECT_NUMBER to the numeric project number}"
region=${GCP_REGION:-asia-south1}
service=rinmukti
account="rinmukti-dashboard@$GCP_PROJECT.iam.gserviceaccount.com"
address() { echo "https://$1-$GCP_PROJECT_NUMBER.$region.run.app"; }
args=(run deploy "$service" --project="$GCP_PROJECT" --region="$region" --source="$source" --service-account="$account"
  --port=8080 --min-instances=0 --max-instances=2 --cpu=1 --memory=512Mi --cpu-boost
  --set-env-vars="RINMUKTI_API_URL=$(address rinmukti-api)" --allow-unauthenticated)
if [[ -z $mode ]]; then
  printf 'Dry run only. --deploy makes a public site and can cost money.\n'
  printf '%q ' gcloud "${args[@]}"
  printf '\n'
  exit 0
fi
actual=$(gcloud projects describe "$GCP_PROJECT" --format='value(projectNumber)')
[[ "$actual" == "$GCP_PROJECT_NUMBER" ]] || { echo "Project number mismatch" >&2; exit 1; }
# Its own account without any role, so the public site can never read the API's keys.
gcloud iam service-accounts describe "$account" --project="$GCP_PROJECT" >/dev/null 2>&1 ||
  gcloud iam service-accounts create rinmukti-dashboard --display-name="Rinmukti dashboard" --project="$GCP_PROJECT"
gcloud "${args[@]}"
curl --fail --silent --output /dev/null --retry 3 --max-time 30 "$(address "$service")/login"
printf '\nDashboard: %s\n' "$(address "$service")"
