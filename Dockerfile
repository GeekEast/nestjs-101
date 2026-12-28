FROM node:24.24.0-bookworm@sha256:94e2ee3f505eff24c7ce2b866a6df9285f9652c42c9beefd1070ec3effc13e1f AS compiler
WORKDIR /src
COPY scripts/bazel/install.sh /tmp/install.sh
RUN bash /tmp/install.sh /usr/local/bin
# The two isolated builds on a fresh runner share only the versioned launcher layer
# and downloaded repositories. Never mount the output tree or the action cache.
COPY .bazelversion ./
RUN bazelisk --version
COPY . .
RUN --mount=type=cache,id=careflow-bazel-downloads-v1,target=/downloads,sharing=locked \
    bazelisk --batch build --config=ci --repository_cache=/downloads //:api_layer

# Plain Docker and kind build the same target. bazel run supplies this stage directly.
FROM scratch AS artifacts
COPY --from=compiler /src/.bazel/bin/api.tar /layer.tar

FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS base
WORKDIR /app

FROM base AS speech
COPY apps/api/src/video/model.ts ./model.mts
RUN node model.mts /models

FROM base AS dependencies
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY packages/contracts/package.json packages/contracts/
COPY test/package.json test/
RUN npm install -g --ignore-scripts "$(node -p 'require("./package.json").packageManager')" \
    && pnpm install --frozen-lockfile --filter @careflow/api...

FROM dependencies AS build
COPY --from=artifacts /layer.tar /tmp/layer.tar
RUN tar -xf /tmp/layer.tar \
    && pnpm --filter @careflow/api --prod deploy /runtime \
    && cd /runtime && node -e "require('@careflow/contracts')"

# Ship the actual Node bridge and its dependency manifest. The nested Rust
# workspace includes independent crates (including an S3 driver) and test locks.
RUN set -eu; cd /runtime; \
    for bridge in node_modules/.pnpm/@temporalio+core-bridge@*/node_modules/@temporalio/core-bridge; do \
      (cd "$bridge"; test -s Cargo.lock; \
       target="$(node -p 'require("./common").getPrebuiltTargetName()')"; \
       test -s "releases/$target/index.node"; \
       cp sdk-core/LICENSE.txt SDK-CORE-LICENSE.txt; \
       rm -rf sdk-core; \
       find releases -mindepth 1 -maxdepth 1 ! -name "$target" -exec rm -rf -- {} +); \
    done; \
    node -e "require('@temporalio/worker')"

FROM base
ENV NODE_ENV=production
# The runtime only executes compiled code. Keep the package manager in the build stage.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
COPY --from=build /runtime/node_modules ./node_modules
COPY --from=build /runtime/dist/src ./dist/src
COPY --from=speech /models ./models
USER node
EXPOSE 3100
ENTRYPOINT ["node"]
CMD ["dist/src/main.js", "cloud"]
