# syntax=docker/dockerfile:1.7

ARG NODE_IMAGE=node:24-bookworm-slim
# Build mode switch:
#   source : clone & build https://github.com/deepseek-ai/deepseek-harness (default branch: master)
#   npm    : install official @deepseek-ai/dsh package from npm (fast, low-memory)
ARG BUILD_MODE=source

# ==============================================================================
# Stage 1a: Fast build from official @deepseek-ai/dsh npm package
# ==============================================================================
FROM ${NODE_IMAGE} AS dsh-npm

ARG DSH_NPM_VERSION=latest
ARG NPM_REGISTRY=

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/dsh

RUN if [ -n "${NPM_REGISTRY}" ]; then npm config set registry "${NPM_REGISTRY}"; fi \
    && npm init -y >/dev/null 2>&1 \
    && npm install --omit=dev --no-audit --no-fund "@deepseek-ai/dsh@${DSH_NPM_VERSION}" \
    && npm cache clean --force \
    && mkdir -p /opt/dsh/bin \
    && printf '#!/bin/sh\nexec /opt/dsh/node_modules/.bin/dsh "$@"\n' > /opt/dsh/bin/run-dsh.sh \
    && chmod +x /opt/dsh/bin/run-dsh.sh \
    && /opt/dsh/bin/run-dsh.sh --version

# ==============================================================================
# Stage 1b: Source build from GitHub deepseek-ai/deepseek-harness (master)
# Note: Cold TypeScript build peaks at ~8-12 GiB RAM (per upstream docs/development.md)
# ==============================================================================
FROM ${NODE_IMAGE} AS dsh-source

ARG DSH_GIT_REPO=https://github.com/deepseek-ai/deepseek-harness.git
ARG DSH_GIT_REF=master
ARG PNPM_VERSION=11.28.5
ARG NPM_REGISTRY=
ARG PNPM_INSTALL_FLAGS=--frozen-lockfile
ARG SOURCE_BUILD_MEMORY_MB=12288
ARG DSH_GATE_CONCURRENCY=1

RUN apt-get update \
    && apt-get install -y --no-install-recommends git ca-certificates python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

RUN if [ -n "${NPM_REGISTRY}" ]; then npm config set registry "${NPM_REGISTRY}"; fi \
    && npm install -g --no-audit --no-fund "pnpm@${PNPM_VERSION}" \
    && npm cache clean --force

WORKDIR /opt/dsh

RUN git init /opt/dsh \
    && git -C /opt/dsh remote add origin "${DSH_GIT_REPO}" \
    && git -C /opt/dsh fetch --depth 1 origin "${DSH_GIT_REF}" \
    && git -C /opt/dsh checkout --detach FETCH_HEAD

RUN if [ -n "${NPM_REGISTRY}" ]; then pnpm config set registry "${NPM_REGISTRY}"; fi \
    && HUSKY=0 LEFTHOOK=0 CI=true pnpm install ${PNPM_INSTALL_FLAGS} \
    && NODE_OPTIONS="--max-old-space-size=${SOURCE_BUILD_MEMORY_MB}" \
       DSH_GATE_CONCURRENCY="${DSH_GATE_CONCURRENCY}" \
       CI=true pnpm run build:artifacts \
    && pnpm store prune \
    && rm -rf /opt/dsh/.git /root/.local/share/pnpm/store /root/.cache \
    && mkdir -p /opt/dsh/bin \
    && printf '#!/bin/sh\nif [ -f /opt/dsh/apps/cli/lib/bin.js ]; then\n  exec node /opt/dsh/apps/cli/lib/bin.js "$@"\nfi\nexec node --import /opt/dsh/node_modules/tsx/dist/esm/index.mjs /opt/dsh/apps/cli/src/bin.ts "$@"\n' > /opt/dsh/bin/run-dsh.sh \
    && chmod +x /opt/dsh/bin/run-dsh.sh \
    && /opt/dsh/bin/run-dsh.sh --version

# ==============================================================================
# Stage 2: Select the active build branch (BuildKit skips the unused branch)
# ==============================================================================
FROM dsh-${BUILD_MODE} AS dsh-selected

# ==============================================================================
# Stage 3: Final runtime image (Auth Gateway + SQLite + DeepSeek Harness)
# ==============================================================================
FROM ${NODE_IMAGE} AS runtime

ARG BUILD_MODE=source
LABEL org.opencontainers.image.title="deepseek-harness-auth" \
      org.opencontainers.image.description="DeepSeek Harness Web UI protected by a mandatory login gateway with SQLite multi-user management" \
      org.opencontainers.image.source="https://github.com/deepseek-ai/deepseek-harness" \
      dsh.build_mode="${BUILD_MODE}"

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       tini \
       bash \
       git \
       curl \
       ca-certificates \
       ripgrep \
       python3 \
       procps \
    && rm -rf /var/lib/apt/lists/*

COPY --from=dsh-selected /opt/dsh /opt/dsh

WORKDIR /app/gateway
COPY gateway/package.json ./package.json
COPY gateway/src ./src

RUN mkdir -p /data/auth /data/dsh /workspace \
    && chown -R node:node /data /workspace /app/gateway

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    DSH_INTERNAL_PORT=3080 \
    DSH_BIN=/opt/dsh/bin/run-dsh.sh \
    DSH_HOME=/data/dsh \
    DSH_WORKSPACE=/workspace \
    AUTH_DB_PATH=/data/auth/users.db \
    COOKIE_SECURE=auto \
    SHOW_AUTH_BAR=true

USER node
WORKDIR /workspace

EXPOSE 8080
VOLUME ["/data/auth", "/data/dsh", "/workspace"]

HEALTHCHECK --interval=15s --timeout=5s --start-period=25s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT}/_auth/health" | grep -q '"dshReady":true' || exit 1

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "/app/gateway/src/index.js"]
