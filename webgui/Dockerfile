# syntax=docker/dockerfile:1
ARG GO_VERSION=1.27.4
FROM golang:${GO_VERSION}-bookworm AS golang

FROM node:22-bookworm-slim AS build
ARG GUI_REVISION=dev
ENV PATH="/usr/local/go/bin:${PATH}"
COPY --from=golang /usr/local/go /usr/local/go
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY webgui/ ./webgui/
RUN bash webgui/build.sh /out \
    && mv "/out/linux-$(go env GOHOSTARCH)" /out/package

FROM debian:bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 picoclaw \
    && useradd --uid 10001 --gid 10001 --home-dir /var/lib/picoclaw --no-create-home \
        --shell /usr/sbin/nologin picoclaw \
    && install -d -m 0700 -o 10001 -g 10001 /var/lib/picoclaw

COPY --from=build /out/package/bin/ /opt/picoclaw/bin/
COPY --from=build /out/package/share/licenses/ /usr/share/licenses/

ENV PICOCLAW_HOME=/var/lib/picoclaw \
    PICOCLAW_BINARY=/opt/picoclaw/bin/picoclaw \
    HOME=/var/lib/picoclaw
WORKDIR /var/lib/picoclaw
VOLUME ["/var/lib/picoclaw"]
USER 10001:10001
EXPOSE 18800/tcp
ENTRYPOINT ["/opt/picoclaw/bin/picoclaw-web"]
CMD ["-host", "0.0.0.0", "-port", "18800", "-password-file", "/run/secrets/picoclaw-dashboard-password"]
