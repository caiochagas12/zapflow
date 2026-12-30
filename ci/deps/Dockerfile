# Linux amd64 CI dependencies only. Do not use as the production image.
FROM node:24-bookworm-slim@sha256:1e2a191da7ef812346099744c3eabe9206ad21fdde53e9c2f5d2eaa76aeb60e0 AS node-cli
FROM ubuntu:26.04@sha256:59ece4bf6b7ecc5850550e13c2703fd252715fa4b0108bddb402651f68274c4c
ARG DEBIAN_FRONTEND=noninteractive
# Native build tools, Actions checkout/cache tools and the existing PDF/OCR dependencies.
RUN apt-get update \
    && apt-get install -y --no-install-recommends bash git ca-certificates curl tar gzip xz-utils zstd unzip python3 make g++ pkg-config libatomic1 poppler-utils tesseract-ocr tesseract-ocr-por tesseract-ocr-eng \
    && apt-get clean
# Versions and integrity are copied from the application's package-lock.json.
# Node is mounted temporarily; no browser binary, npm cache, app or secret is baked in.
RUN --mount=type=bind,from=node-cli,source=/usr/local/bin/node,target=/tmp/node \
    set -eu; \
    curl -fsS --proto '=https' https://registry.npmjs.org/playwright-core/-/playwright-core-1.66.0.tgz -o /tmp/playwright-core.tgz; \
    printf '%s  %s\n' '56302d9afa08d04e6835879ab3b978b153726ebd90d1f5baed82d019d5d0818bc6e185760e2bed48345a2a756e26e45886a13a941b3f31babb0741442eea528c' /tmp/playwright-core.tgz | sha512sum -c -; \
    mkdir /tmp/pw; tar -xzf /tmp/playwright-core.tgz -C /tmp/pw; \
    test "$(/tmp/node -p "require('/tmp/pw/package/package.json').version")" = 1.66.0; \
    LC_ALL=C /tmp/node /tmp/pw/package/cli.js install-deps chromium; \
    LC_ALL=C /tmp/node /tmp/pw/package/cli.js install-deps --dry-run chromium; \
    printf '%s\n' 1.66.0 > /etc/zapflow-ci-playwright-version; \
    python3 --version; pdftotext -v; pdftoppm -v; tesseract --version; \
    tesseract --list-langs | grep -Fx eng; tesseract --list-langs | grep -Fx por; \
    dpkg-query -W -f='${Package}=${Version}\n' | LC_ALL=C sort > /etc/zapflow-ci-packages.txt; \
    apt-get clean; rm -rf /var/lib/apt/lists/* /tmp/pw /tmp/playwright-core.tgz
LABEL org.opencontainers.image.source="https://github.com/caiochagas12/zapflow"
