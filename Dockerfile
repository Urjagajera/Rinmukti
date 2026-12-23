FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates poppler-utils tesseract-ocr tesseract-ocr-eng \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/api/package.json packages/api/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/seed/package.json packages/seed/
COPY apps/dashboard/package.json apps/dashboard/
RUN npm ci --omit=dev --workspace=@rinmukti/api --include-workspace-root --no-audit --no-fund
COPY packages/api/src packages/api/src
COPY packages/db/src packages/db/src
COPY packages/core/src packages/core/src
COPY supabase/migrations supabase/migrations
ENV NODE_ENV=production PORT=8080
USER node
EXPOSE 8080
CMD ["node", "--import", "tsx", "packages/api/src/server.ts"]
