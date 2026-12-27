# The dashboard for Cloud Run. Built by deploy/dashboard.sh, which sends only committed files.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/api/package.json packages/api/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/seed/package.json packages/seed/
COPY apps/dashboard/package.json apps/dashboard/
RUN npm ci --include=dev --no-audit --no-fund
# The pages share code with core and types with every package. Only the finished pages reach the image below.
COPY packages packages
COPY apps/dashboard apps/dashboard
ENV RINMUKTI_STANDALONE=1 NEXT_TELEMETRY_DISABLED=1
RUN npm run build -w @rinmukti/dashboard

FROM node:22-bookworm-slim
WORKDIR /app
COPY --from=build /app/apps/dashboard/.next/standalone ./
COPY --from=build /app/apps/dashboard/.next/static apps/dashboard/.next/static
COPY --from=build /app/apps/dashboard/public apps/dashboard/public
ENV NODE_ENV=production PORT=8080 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
USER node
EXPOSE 8080
CMD ["node", "apps/dashboard/server.js"]
