# ---
# name: cli.Dockerfile
# description: Minimal Node/Debian (bookworm-slim) CLI container with pi, colorful bashrc, and status tool.
# version: 2.5.0
# updated: 2026.12.28
# ---
ARG HIHI_BASE=core
FROM node:22-bookworm-slim AS core

ENV DEBIAN_FRONTEND=noninteractive \
    npm_config_cache=/tmp/.npm \
    XDG_CACHE_HOME=/tmp/.cache \
    PIP_CACHE_DIR=/tmp/.cache/pip \
    PYTHONPYCACHEPREFIX=/tmp/.cache/pycache

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        bash git ripgrep fd-find tini curl ca-certificates iproute2 netcat-openbsd python3 python3-pip \
    && rm -rf /var/lib/apt/lists/* \
    && ln -sf /usr/bin/fdfind /usr/local/bin/fd

COPY pkg.run* /tmp/
RUN if [ -s /tmp/pkg.run ]; then bash -euo pipefail /tmp/pkg.run; fi && rm -f /tmp/pkg.run

# Project builds install only additions on top of the shared CLI.
FROM ${HIHI_BASE}
COPY pkg.apt* /tmp/
RUN if [ -s /tmp/pkg.apt ]; then \
        set -f && apt-get update && apt-get install -y --no-install-recommends $(cat /tmp/pkg.apt) && rm -rf /var/lib/apt/lists/*; \
    fi && rm -f /tmp/pkg.apt

ARG PKG_BUST=0
COPY pkg.npm* /tmp/
RUN if [ -s /tmp/pkg.npm ]; then \
        set -f && npm install -g $(cat /tmp/pkg.npm) && npm cache clean --force; \
    fi && rm -f /tmp/pkg.npm

COPY pkg.pip* /tmp/
RUN if [ -s /tmp/pkg.pip ]; then \
        set -f; pkgs=$(cat /tmp/pkg.pip); \
        pip3 install --no-cache-dir --break-system-packages $pkgs || pip3 install --no-cache-dir $pkgs; \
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
