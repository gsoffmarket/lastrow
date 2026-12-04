FROM node:24-slim AS base
RUN corepack enable && mkdir /app && chown node /app
USER node
WORKDIR /app
COPY --chown=node package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY --chown=node core/package.json core/
COPY --chown=node server/package.json server/
COPY --chown=node web/package.json web/

# The API, the worker and the signer share this image. compose.yml chooses the command.
FROM base AS server
ENV NODE_ENV=production
RUN pnpm install --frozen-lockfile --prod --filter "@lastrow/server..."
COPY --chown=node core core
COPY --chown=node server server

FROM base AS web
RUN pnpm install --frozen-lockfile --filter "@lastrow/web..."
COPY --chown=node tsconfig.base.json ./
COPY --chown=node web web
# Next.js fixes the address of the upload rewrite when it builds.
ENV NODE_ENV=production API_URL=http://api:4000
RUN cd web && node_modules/.bin/next build
