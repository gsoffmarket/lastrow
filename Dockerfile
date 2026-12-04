# One image runs the website, the API and the worker. compose.yml chooses the command.
FROM node:24-slim
RUN corepack enable && mkdir /app && chown node /app
USER node
WORKDIR /app
COPY --chown=node package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY --chown=node core/package.json core/
COPY --chown=node server/package.json server/
COPY --chown=node web/package.json web/
RUN pnpm install --frozen-lockfile
COPY --chown=node . .
# Next.js fixes the API address when it builds.
ENV API_URL=http://api:4000 NODE_ENV=production
RUN pnpm build
