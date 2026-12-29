FROM node:24.24.0-bookworm@sha256:94e2ee3f505eff24c7ce2b866a6df9285f9652c42c9beefd1070ec3effc13e1f AS compiler
WORKDIR /src
COPY scripts/bazel/install.sh /tmp/install.sh
RUN bash /tmp/install.sh /usr/local/bin
# The two isolated builds on a fresh runner share only the versioned launcher layer
# and downloaded repositories. Never mount the output tree or the action cache.
COPY .bazelversion ./
RUN bazelisk --version
COPY . .
ARG PORTAL=web
RUN --mount=type=cache,id=careflow-bazel-downloads-v1,target=/downloads,sharing=locked \
    bazelisk --batch build --config=ci --repository_cache=/downloads "//:${PORTAL}_layer" && cp ".bazel/bin/${PORTAL}.tar" /layer.tar

# Plain Docker and kind build the same target. bazel run supplies this stage directly.
FROM scratch AS artifacts
COPY --from=compiler /layer.tar /layer.tar

FROM nginx:stable-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce
# Remove when the pinned Nginx base includes the BusyBox fixes.
RUN if apk info -e 'busybox<1.37.0-r35'; then apk add --no-cache 'busybox=1.37.0-r35'; fi
RUN --mount=from=artifacts,source=/,target=/bundle mkdir /site && tar -xf /bundle/layer.tar -C /site
COPY apps/web/nginx.conf apps/web/start.sh /etc/web/
ARG PORTAL=web
ENV CAREFLOW_PORTAL=$PORTAL
USER 101:101
EXPOSE 8080
ENTRYPOINT ["/bin/sh", "/etc/web/start.sh"]
