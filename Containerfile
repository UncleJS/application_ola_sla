# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS

FROM registry.access.redhat.com/ubi10/ubi-minimal:10.3

# Labels come first so every layer carries them; uninstall.sh finds images by this label.
LABEL io.application-ola-sla.project="application-ola-sla" \
      org.opencontainers.image.title="application-ola-sla-dev" \
      org.opencontainers.image.licenses="AGPL-3.0-or-later" \
      org.opencontainers.image.authors="UncleJS"

ARG BUN_VERSION=1.3.14

# Pinned Bun release (no curl | bash).
RUN microdnf install -y bash curl tar gzip unzip git shadow-utils findutils && \
    curl -fsSL -o /tmp/bun.zip \
      "https://github.com/oven-sh/bun/releases/download/bun-v${BUN_VERSION}/bun-linux-x64.zip" && \
    unzip -q /tmp/bun.zip -d /tmp && \
    install -m 0755 /tmp/bun-linux-x64/bun /usr/local/bin/bun && \
    rm -rf /tmp/bun.zip /tmp/bun-linux-x64 && \
    bun --version && \
    useradd --uid 1000 --create-home --shell /bin/bash app && \
    mkdir -p /workspace /opt/bootstrap/workspace /data/attachments && \
    chown app:app /workspace /opt/bootstrap/workspace /data/attachments && \
    chmod 0750 /data/attachments && \
    microdnf clean all

COPY --chown=app:app . /opt/bootstrap/workspace

# Non-root from here on. /workspace and /data/attachments are owned by "app" in the
# image, so a fresh named volume mounted there inherits that ownership (Podman copies
# it up on first use).
USER app
ENV HOME=/home/app
WORKDIR /workspace
RUN cd /opt/bootstrap/workspace && bun install

CMD ["sleep", "infinity"]
