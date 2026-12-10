FROM node:22-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/backend/package.json apps/backend/package.json
COPY apps/frontend/package.json apps/frontend/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm ci
COPY apps apps
COPY packages packages
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS api-build
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build npm run db:generate -w @clientsphere/backend && npm run build -w @clientsphere/backend

FROM api-build AS api-runtime
ENV NODE_ENV=production
RUN npm prune --omit=dev --ignore-scripts && chown -R node:node /app
USER node
WORKDIR /app/apps/backend
EXPOSE 5010
CMD ["node","dist/server.js"]

FROM api-build AS migration
RUN chown -R node:node /app
USER node
CMD ["npm","run","db:deploy","-w","@clientsphere/backend"]

FROM base AS web-build
ENV NEXT_PUBLIC_API_URL=""
RUN npm run build -w @clientsphere/frontend

FROM web-build AS web-runtime
ENV NODE_ENV=production
RUN npm prune --omit=dev --ignore-scripts && chown -R node:node /app
USER node
WORKDIR /app/apps/frontend
EXPOSE 3010
CMD ["npm","run","start","--","-H","0.0.0.0"]
