# ---
# name: browser.Dockerfile
# description: Isolated Chromium container for headless CDP (Pi) and disposable noVNC browsing.
# version: 1.23.0
# updated: 2026.12.25
# ---
FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    HOME=/tmp \
    XDG_CACHE_HOME=/tmp/.cache \
    XDG_CONFIG_HOME=/tmp/.config \
    XDG_DATA_HOME=/tmp/.local/share

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        tini ca-certificates chromium \
        tigervnc-standalone-server tigervnc-tools novnc websockify openbox \
        fonts-liberation fonts-wqy-microhei \
    && rm -rf /var/lib/apt/lists/*

# @INCLUDE_SCRIPT browser.scripts/entrypoint.sh -> /usr/local/bin/entrypoint.sh 0755

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/entrypoint.sh"]
CMD ["headless"]
