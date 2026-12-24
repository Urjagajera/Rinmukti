#!/usr/bin/env bash
# Disposable local deployment. Never load the workstation .env or expose a host port.
set -euo pipefail
cd "$(dirname "$0")/.."
image=rinmukti-m32:local
docker build -t "$image" .
name="rmk-smoke-$(openssl rand -hex 6)"
docker network create --internal "$name" >/dev/null
cleanup() {
  docker rm -fv "$name-api" "$name-db" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null
}
trap cleanup EXIT
password=$(openssl rand -hex 20)
docker run -d --name "$name-db" --network "$name" -e POSTGRES_PASSWORD="$password" postgres:17-bookworm >/dev/null
for i in {1..40}; do
  if docker exec "$name-db" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep 1
done
db=(-e "DATABASE_URL=postgresql://postgres:$password@$name-db:5432/postgres")
run() { docker run --rm --network "$name" "${db[@]}" "$image" "$@"; }
run npm run db:migrate
run npm run db:migrate
run npm run db:check
docker run -d --name "$name-api" --network "$name" "${db[@]}" -e K_SERVICE=local \
  -e SCHEDULER_SECRET="$(openssl rand -hex 32)" -e PORT=8090 -e AUTH_SECRET="$(openssl rand -hex 32)" -e PUBLIC_BASE_URL=https://api.example.invalid "$image" >/dev/null
docker exec "$name-api" sh -ec 'test ! -e /app/.env && tesseract --list-langs | grep -x eng && pdfinfo -v && pdftoppm -v'
docker exec "$name-api" node --input-type=module -e '
  for (let i = 0; i < 40; i++) {
    const res = await fetch("http://127.0.0.1:8090/ready").catch(() => null);
    if (res?.ok && (await res.json()).ok) break;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  for (const [path, code] of [["/health",200], ["/ready",200], ["/health/scheduler",503], ["/api/owner/overview",401]]) {
    const res = await fetch("http://127.0.0.1:8090" + path);
    console.log(path, res.status);
    if (res.status !== code) process.exit(1);
  }
  const tick = (token) => fetch("http://127.0.0.1:8090/internal/scheduler/tick", {
    method: "POST", headers: { Authorization: "Bearer " + token },
  });
  if ((await tick("invalid")).status !== 401) process.exit(1);
  const results = await Promise.all(Array.from({ length: 4 }, async () =>
    (await tick(process.env.SCHEDULER_SECRET)).json()));
  if (!results.every(r => r.ok) || results.filter(r => r.reminders === "ok").length !== 1) process.exit(1);
  const health = await fetch("http://127.0.0.1:8090/health/scheduler");
  if (health.status !== 200 || (await health.json()).ok !== true) process.exit(1);
  console.log("Concurrent scheduler requests and read-only health check passed");
  ' || { docker logs "$name-api"; exit 1; }
docker exec "$name-db" psql -U postgres -v ON_ERROR_STOP=1 -c \
  "create role smoke_reader; grant usage on schema public to smoke_reader;
   grant select on all tables in schema public to smoke_reader;
   set role smoke_reader; select 1 / (count(*) = 0)::integer from schema_migrations;"
echo "Local deployment passed"
