FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS base
WORKDIR /app

FROM base AS speech
COPY apps/api/src/video/model.ts ./model.mts
RUN node model.mts /models

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY packages/contracts/package.json packages/contracts/
COPY test/package.json test/
RUN npm install -g --ignore-scripts "$(node -p 'require("./package.json").packageManager')" \
    && pnpm install --frozen-lockfile --filter @careflow/api...
COPY . .
RUN pnpm --filter @careflow/api build \
    && pnpm --filter @careflow/api --prod deploy /runtime \
    && cd /runtime && node -e "require('@careflow/contracts')"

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
