#!/usr/bin/env bash
# Dry run by default. Use a dedicated demo service and synthetic data.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${GCP_PROJECT:?Set GCP_PROJECT to the project ID}"
: "${GCP_PROJECT_NUMBER:?Set GCP_PROJECT_NUMBER to the numeric project number}"
region=${GCP_REGION:-asia-south1}
service=rinmukti-api
origin="https://$service-$GCP_PROJECT_NUMBER.$region.run.app"
secrets="SUPABASE_POOLER_URL=rinmukti-pooler:latest,AUTH_SECRET=rinmukti-auth:latest"
if [[ ${ENABLE_SCHEDULER:-off} == on ]]; then
  secrets+=",SCHEDULER_SECRET=rinmukti-scheduler:latest"
fi
args=(run deploy "$service" --project="$GCP_PROJECT" --region="$region" --source=.
  --service-account="rinmukti-api@$GCP_PROJECT.iam.gserviceaccount.com"
  --port=8080 --min-instances=0 --max-instances=2 --cpu=1 --memory=1Gi --concurrency=8
  --update-env-vars="PUBLIC_BASE_URL=$origin,BACKGROUND_TIMERS=off"
  --update-secrets="$secrets"
  --allow-unauthenticated)
if [[ ${1:-} != --deploy ]]; then
  printf 'Dry run only. Public demo service, billable cloud resources.\n'
  printf '%q ' gcloud "${args[@]}"
  printf '\n'
  exit 0
fi
actual=$(gcloud projects describe "$GCP_PROJECT" --format='value(projectNumber)')
[[ "$actual" == "$GCP_PROJECT_NUMBER" ]] || { echo "Project number mismatch" >&2; exit 1; }
gcloud "${args[@]}"
curl --fail --retry 3 --max-time 30 "$origin/ready"
printf '\nDashboard RINMUKTI_API_URL=%s\n' "$origin"
