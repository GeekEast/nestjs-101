FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS build
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY packages/api-client/package.json packages/api-client/
COPY packages/ui/package.json packages/ui/
RUN npm install -g --ignore-scripts "$(node -p 'require("./package.json").packageManager')" \
    && pnpm install --frozen-lockfile --filter @careflow/web...
COPY apps/web/ apps/web/
COPY packages/api-client/ packages/api-client/
COPY packages/ui/ packages/ui/
RUN --network=none pnpm build:web

FROM nginx:stable-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce
# Remove when the pinned Nginx base includes the BusyBox fixes.
RUN if apk info -e 'busybox<1.37.0-r35'; then apk add --no-cache 'busybox=1.37.0-r35'; fi
COPY --from=build /src/apps/web/dist/ /site/
COPY apps/web/nginx.conf apps/web/start.sh /etc/web/
USER 101:101
EXPOSE 8080
ENTRYPOINT ["/bin/sh", "/etc/web/start.sh"]
