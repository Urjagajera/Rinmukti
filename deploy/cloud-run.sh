#!/usr/bin/env bash
# Deploys the API to Cloud Run in Mumbai, with settings from the root .env. Without an option it only shows what it would do.
#   bash deploy/cloud-run.sh             check settings and print the command
#   bash deploy/cloud-run.sh --secrets   copy the secret settings into Secret Manager
#   bash deploy/cloud-run.sh --deploy    publish
# In .env, DASHBOARD_ORIGIN (the live dashboard address, HTTPS, no path) turns Zoho Books on, and LIVE_CALLS=on allows
# real Twilio calls, only to TWILIO_ALLOWED_NUMBERS and within the TWILIO_*_USD limits.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${GCP_PROJECT:?Set GCP_PROJECT to the project ID}"
: "${GCP_PROJECT_NUMBER:?Set GCP_PROJECT_NUMBER to the numeric project number}"
mode=${1:-}
case "$mode" in ""|--secrets|--deploy) ;; *) echo "Unknown option $mode" >&2; exit 1;; esac
region=${GCP_REGION:-asia-south1}
service=rinmukti-api
account="rinmukti-api@$GCP_PROJECT.iam.gserviceaccount.com"
origin="https://$service-$GCP_PROJECT_NUMBER.$region.run.app"
# A value already in the shell wins over .env.
value() { node --env-file-if-exists=.env -e 'process.stdout.write((process.env[process.argv[1]] ?? "").trim())' "$1"; }
secret_name() { printf 'rinmukti-%s' "$(printf '%s' "$1" | tr 'A-Z_' 'a-z-')"; }

# Every page makes many database calls, so a database in another region makes pages take seconds.
host=$(node --env-file-if-exists=.env -e 'process.stdout.write(URL.parse(process.env.SUPABASE_POOLER_URL ?? "")?.hostname ?? "")')
if [[ $region == asia-south1 && $host != *-ap-south-1.pooler.supabase.com ]]; then
  echo "SUPABASE_POOLER_URL is not a Mumbai (ap-south-1) session pooler: ${host:-not set}" >&2
  [[ -z $mode ]] || exit 1
fi

secrets=(SUPABASE_POOLER_URL AUTH_SECRET SCHEDULER_SECRET MONITOR_SECRET RAZORPAY_KEY_SECRET RAZORPAY_WEBHOOK_SECRET
  GROQ_API_KEY GEMINI_API_KEY OPENROUTER_API_KEY SARVAM_API_KEY RESEND_API_KEY RESEND_WEBHOOK_SECRET)
plain=(RAZORPAY_KEY_ID REMINDERS_SCHEDULE REMINDERS_INTERVAL_MINUTES OWNER_TOKEN_TTL MAX_UPLOAD_MB ALLOW_REGISTRATION
  AI_PROVIDER AI_FALLBACK AI_MAX_OUTPUT_TOKENS ALLOW_PAID_PROVIDERS OPENROUTER_DAILY_USD OPENROUTER_TOTAL_USD SARVAM_DAILY_USD SARVAM_TOTAL_USD
  EMAIL_PROVIDER EMAIL_FROM EMAIL_ALLOWED_RECIPIENTS EMAIL_DAILY_LIMIT ALERT_EMAIL)
vars="PUBLIC_BASE_URL=$origin"
dashboard=$(value DASHBOARD_ORIGIN)
if [[ -n $dashboard ]]; then
  [[ $dashboard =~ ^https://[^/]+$ ]] || { echo "DASHBOARD_ORIGIN must be HTTPS without a path" >&2; exit 1; }
  secrets+=(ZOHO_CLIENT_SECRET)
  plain+=(ZOHO_CLIENT_ID ZOHO_REGION)
  vars+="|ZOHO_REDIRECT_URI=$dashboard/settings/books/zoho"
fi
if [[ $(value LIVE_CALLS) == on ]]; then
  secrets+=(TWILIO_AUTH_TOKEN)
  plain+=(TWILIO_ACCOUNT_SID TWILIO_FROM_NUMBER TWILIO_ALLOWED_NUMBERS TWILIO_MAX_CALL_SECONDS TWILIO_SPEECH_PER_TURN_USD
    TWILIO_RESERVE_PER_MINUTE_USD TWILIO_DAILY_USD TWILIO_TOTAL_USD)
  # Spoken replies are still chosen call by call.
  vars+="|VOICE_PROVIDER=twilio|TWILIO_SPEECH=on"
  # The release check below is for rehearsals without calls, so the call settings are checked here.
  PUBLIC_BASE_URL=$origin VOICE_PROVIDER=twilio TWILIO_SPEECH=on npm run -s providers:check
fi
for name in "${plain[@]}"; do
  v=$(value "$name")
  [[ $v != *"|"* ]] || { echo "$name cannot contain |" >&2; exit 1; }
  [[ -z $v ]] || vars+="|$name=$v"
done
bindings=""
used=()
for name in "${secrets[@]}"; do
  [[ -n $(value "$name") ]] || { echo "Not set, left out: $name"; continue; }
  used+=("$name")
  bindings+="${bindings:+,}$name=$(secret_name "$name"):latest"
done

PUBLIC_BASE_URL=$origin RINMUKTI_API_URL=$origin ZOHO_REDIRECT_URI= VOICE_PROVIDER=simulated TWILIO_SPEECH=off \
  npm run -s release:check -- --hosted

# --set-* replaces what the service had, so the live settings are always exactly these.
# One server stays on, so nobody waits 4 to 5 seconds for a start. About $13 a month in Mumbai (idle price, December 2026).
args=(run deploy "$service" --project="$GCP_PROJECT" --region="$region" --source=. --service-account="$account"
  --port=8080 --min-instances=1 --max-instances=2 --cpu=1 --memory=1Gi --concurrency=8
  --set-env-vars="^|^$vars" --set-secrets="$bindings" --allow-unauthenticated)
if [[ -z $mode ]]; then
  printf '\nDry run only. --deploy makes a public service and can cost money.\n'
  printf '%q ' gcloud "${args[@]}"
  printf '\n'
  exit 0
fi
actual=$(gcloud projects describe "$GCP_PROJECT" --format='value(projectNumber)')
[[ "$actual" == "$GCP_PROJECT_NUMBER" ]] || { echo "Project number mismatch" >&2; exit 1; }
if [[ $mode == --secrets ]]; then
  for name in "${used[@]}"; do
    id=$(secret_name "$name")
    gcloud secrets describe "$id" --project="$GCP_PROJECT" >/dev/null 2>&1 ||
      gcloud secrets create "$id" --project="$GCP_PROJECT" --replication-policy=user-managed --locations="$region"
    if [[ "$(gcloud secrets versions access latest --secret="$id" --project="$GCP_PROJECT" 2>/dev/null)" == "$(value "$name")" ]]; then
      echo "Unchanged $id"
      continue
    fi
    # Through standard input, so the value is never in a command line.
    value "$name" | gcloud secrets versions add "$id" --project="$GCP_PROJECT" --data-file=- >/dev/null
    gcloud secrets add-iam-policy-binding "$id" --project="$GCP_PROJECT" \
      --member="serviceAccount:$account" --role=roles/secretmanager.secretAccessor >/dev/null
    echo "Stored $id"
  done
  exit 0
fi
gcloud "${args[@]}"
curl --fail --retry 3 --max-time 30 "$origin/ready"
printf '\nDashboard RINMUKTI_API_URL=%s\n' "$origin"
