# ---
# name: cli.Dockerfile
# description: Minimal Node/Debian (bookworm-slim) CLI container with pi, colorful bashrc, and status tool.
# version: 2.6.1
# updated: 2026.12.30
# ---
ARG HIHI_BASE=core
FROM node:22-bookworm-slim AS core

ENV DEBIAN_FRONTEND=noninteractive \
    npm_config_cache=/tmp/.npm \
    XDG_CACHE_HOME=/tmp/.cache \
    PIP_CACHE_DIR=/tmp/.cache/pip \
    PYTHONPYCACHEPREFIX=/tmp/.cache/pycache

ARG TARGETARCH
# Debian's docker-clean hook would empty the mounted archive cache after each install.
RUN --mount=type=cache,id=hihi-shared-${TARGETARCH}-deb,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,id=hihi-shared-${TARGETARCH}-lists,target=/var/lib/apt/lists,sharing=locked \
    rm -f /etc/apt/apt.conf.d/docker-clean \
    && apt-get update \
    && apt-get install -y --no-install-recommends \
        bash git ripgrep fd-find tini curl ca-certificates iproute2 netcat-openbsd python3 python3-pip \
    && ln -sf /usr/bin/fdfind /usr/local/bin/fd

COPY pkg.run* /tmp/
RUN --mount=type=cache,id=hihi-gitleaks-${TARGETARCH},target=/var/cache/hihi-gitleaks,sharing=locked \
    if [ -s /tmp/pkg.run ]; then bash -euo pipefail /tmp/pkg.run; fi && rm -f /tmp/pkg.run

# Project builds install only additions on top of the shared CLI.
FROM ${HIHI_BASE}
ARG TARGETARCH
ARG CACHE_SCOPE=shared
COPY pkg.apt* /tmp/
RUN --mount=type=cache,id=hihi-${CACHE_SCOPE}-${TARGETARCH}-deb,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,id=hihi-${CACHE_SCOPE}-${TARGETARCH}-lists,target=/var/lib/apt/lists,sharing=locked \
    if [ -s /tmp/pkg.apt ]; then \
        set -f && apt-get update && apt-get install -y --no-install-recommends $(cat /tmp/pkg.apt); \
    fi && rm -f /tmp/pkg.apt

# A new generation refreshes metadata once, then normal builds reuse the same layer key.
ARG PKG_BUST=0
COPY pkg.npm* /tmp/
RUN --mount=type=cache,id=hihi-${CACHE_SCOPE}-${TARGETARCH}-npm,target=/tmp/.npm,sharing=locked \
    if [ -s /tmp/pkg.npm ]; then \
        set -f; policy=--prefer-offline; marker=/tmp/.npm/.hihi-generation; \
        if [ "$PKG_BUST" != 0 ] && ! grep -Fqx "$PKG_BUST" "$marker" 2>/dev/null; then policy=--prefer-online; fi; \
        npm install -g "$policy" --no-audit --no-fund $(cat /tmp/pkg.npm) && printf '%s\n' "$PKG_BUST" > "$marker"; \
    fi && rm -f /tmp/pkg.npm

COPY pkg.pip* /tmp/
RUN --mount=type=cache,id=hihi-${CACHE_SCOPE}-${TARGETARCH}-pip,target=/tmp/.cache/pip \
    if [ -s /tmp/pkg.pip ]; then \
        set -f; pkgs=$(cat /tmp/pkg.pip); \
        pip3 install --break-system-packages $pkgs || pip3 install $pkgs; \
    fi && rm -f /tmp/pkg.pip

# @INCLUDE_SCRIPT cli.scripts/hihi.bashrc -> /etc/hihi.bashrc 0644
# @INCLUDE_SCRIPT cli.scripts/hihi -> /usr/local/bin/hihi 0755
RUN mkdir -p /opt/hihi/bin && chmod 0755 /opt/hihi /opt/hihi/bin
# @INCLUDE_SCRIPT cli.scripts/hihi-cdp -> /opt/hihi/bin/hihi-cdp 0755
# @INCLUDE_SCRIPT cli.scripts/hihi-schedule -> /opt/hihi/bin/hihi-schedule 0755

# COPY can apply the file mode to newly created directories as well.
COPY --chmod=0444 sandbox.mjs app.mjs app-cli.mjs /opt/hihi/app/
RUN chmod 0755 /opt/hihi /opt/hihi/app /opt/hihi/bin

# Fail the build if an unprivileged workspace cannot load the installed container commands.
USER 65534:65534
RUN HIHI_CONTAINER=build /usr/local/bin/hihi api help >/dev/null \
    && /usr/local/bin/hihi cdp --help >/dev/null \
    && /usr/local/bin/hihi schedule --help >/dev/null
USER root

WORKDIR /home/hihi

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["/bin/bash", "--rcfile", "/etc/hihi.bashrc"]
