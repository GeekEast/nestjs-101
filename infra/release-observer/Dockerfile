FROM node:24.24.0-bookworm@sha256:94e2ee3f505eff24c7ce2b866a6df9285f9652c42c9beefd1070ec3effc13e1f AS build
WORKDIR /app
COPY infra/release-observer/package.json infra/release-observer/pnpm-lock.yaml ./
RUN npm install -g --ignore-scripts "$(node -p 'require("./package.json").packageManager')" \
    && pnpm install --prod --ignore-scripts --frozen-lockfile

FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY scripts/ scripts/
USER node
CMD ["node", "scripts/platform/release-observer.mjs"]
