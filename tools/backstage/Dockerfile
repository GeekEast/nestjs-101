# syntax=docker/dockerfile:1
FROM node:24.24.0-bookworm@sha256:94e2ee3f505eff24c7ce2b866a6df9285f9652c42c9beefd1070ec3effc13e1f AS base
WORKDIR /portal
RUN npm install -g --force --ignore-scripts @yarnpkg/cli-dist@4.13.0
COPY package.json yarn.lock .yarnrc.yml backstage.json ./
COPY packages/app/package.json packages/app/
COPY packages/backend/package.json packages/backend/
ENV NODE_OPTIONS=--max-old-space-size=8192

FROM base AS resolve
RUN --mount=type=cache,target=/root/.yarn/berry/cache yarn install --no-immutable --mode=update-lockfile
FROM scratch AS lock
COPY --from=resolve /portal/yarn.lock /

FROM base AS deps
RUN --mount=type=cache,target=/root/.yarn/berry/cache yarn install --immutable

FROM deps AS portal
ENV CI=true
COPY tsconfig.json app-config.yaml ./
COPY packages/app/ packages/app/
RUN --network=none yarn workspace app build
COPY packages/backend/ packages/backend/
RUN --network=none yarn typecheck && yarn workspace backend build --config ../../app-config.yaml
RUN tar xzf packages/backend/dist/bundle.tar.gz packages/backend/dist
ENV NODE_ENV=development
USER node
CMD ["node","packages/backend","--config","app-config.yaml"]
