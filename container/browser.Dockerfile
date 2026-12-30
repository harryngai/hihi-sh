# ---
# name: browser.Dockerfile
# description: Isolated Chromium container for headless CDP (Pi) and disposable noVNC browsing.
# version: 1.24.0
# updated: 2026.12.30
# ---
FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    HOME=/tmp \
    XDG_CACHE_HOME=/tmp/.cache \
    XDG_CONFIG_HOME=/tmp/.config \
    XDG_DATA_HOME=/tmp/.local/share

ARG TARGETARCH
RUN --mount=type=cache,id=hihi-browser-${TARGETARCH}-deb,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,id=hihi-browser-${TARGETARCH}-lists,target=/var/lib/apt/lists,sharing=locked \
    rm -f /etc/apt/apt.conf.d/docker-clean \
    && apt-get update \
    && apt-get install -y --no-install-recommends \
        tini ca-certificates chromium \
        tigervnc-standalone-server tigervnc-tools novnc websockify openbox \
        fonts-liberation fonts-wqy-microhei

# @INCLUDE_SCRIPT browser.scripts/entrypoint.sh -> /usr/local/bin/entrypoint.sh 0755

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/entrypoint.sh"]
CMD ["headless"]
