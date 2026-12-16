# Immutable kw3 build provenance (see README "Build information").
# Supplied as build arguments only; never read from the runtime environment.
FROM alpine:3.24 AS build-info
ARG KW3_VERSION=dev
ARG KW3_REVISION
ARG KW3_BUILT_AT
RUN set -eu; \
    version="${KW3_VERSION:-dev}"; revision="${KW3_REVISION:-}"; built="${KW3_BUILT_AT:-}"; \
    echo "$version" | grep -Eq '^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$' || { echo "Invalid KW3_VERSION" >&2; exit 1; }; \
    [ -z "$revision" ] || echo "$revision" | grep -Eq '^[0-9a-f]{7,40}$' || { echo "Invalid KW3_REVISION: expected a git commit hash" >&2; exit 1; }; \
    [ -z "$built" ] || echo "$built" | grep -Eq '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$' || { echo "Invalid KW3_BUILT_AT: expected UTC like 2026-12-13T12:00:00Z" >&2; exit 1; }; \
    quote() { if [ -n "$1" ]; then printf '"%s"' "$1"; else printf null; fi; }; \
    printf '{"service":"diagram-export","version":"%s","revision":%s,"builtAt":%s}\n' \
        "$version" "$(quote "$revision")" "$(quote "$built")" > /build-info.json; \
    cat /build-info.json

FROM node:26-bookworm-slim AS browser

ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

WORKDIR /app

COPY package.json package-lock.json ./

RUN npm ci --omit=dev

# Only the headless shell is used. Discard the video recorder before this layer is committed.
RUN node node_modules/playwright/cli.js install --with-deps --only-shell chromium \
    && rm -rf /var/lib/apt/lists/* /ms-playwright/ffmpeg-*


FROM browser AS development

ENV NODE_ENV=development

RUN npm ci

COPY . .

EXPOSE 3000

CMD ["npm", "run", "dev"]


FROM development AS build

RUN npm run build
RUN npm prune --omit=dev


FROM browser AS runtime

ARG KW3_VERSION=dev
ARG KW3_REVISION
ARG KW3_BUILT_AT

LABEL org.opencontainers.image.title="kw3 Diagram Export" \
      org.opencontainers.image.description="Headless export service for kw3 Diagram Editor" \
      org.opencontainers.image.source="https://github.com/benjaminhaag/kw3" \
      org.opencontainers.image.licenses="AGPL-3.0-only AND Apache-2.0" \
      org.opencontainers.image.version="${KW3_VERSION}" \
      org.opencontainers.image.revision="${KW3_REVISION}" \
      org.opencontainers.image.created="${KW3_BUILT_AT}"

ENV NODE_ENV=production

COPY --from=build /app/dist ./dist

USER node

COPY --from=build-info /build-info.json /kw3/build-info.json

EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=3s --start-period=60s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:3000/health').then(r => { if (!r.ok) process.exit(1) }).catch(() => process.exit(1))"

CMD ["node", "--enable-source-maps", "dist/index.js"]
