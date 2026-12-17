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
    printf '{"service":"block-editor-backend","version":"%s","revision":%s,"builtAt":%s}\n' \
        "$version" "$(quote "$revision")" "$(quote "$built")" > /build-info.json; \
    cat /build-info.json

FROM node:26-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./
COPY scripts/patch-yjs.mjs ./scripts/patch-yjs.mjs

RUN npm ci

COPY tsconfig.json tsconfig.build.json ./
COPY src ./src

RUN npm run build
RUN npm prune --omit=dev
# TypeScript is a build tool here. npm keeps it after pruning only as an
# optional peer of frimousse. Keep the compiler out of the runtime.
RUN rm -rf node_modules/typescript node_modules/@typescript node_modules/.bin/tsc node_modules/.bin/tsserver \
    && ! grep -rqs --include='*.js' -e "from ['\"]typescript['\"]" -e "require(['\"]typescript['\"])" dist


FROM node:26-alpine

ARG KW3_VERSION=dev
ARG KW3_REVISION
ARG KW3_BUILT_AT

LABEL org.opencontainers.image.title="kw3 Block Editor Backend" \
      org.opencontainers.image.description="Collaboration server for block documents and publications" \
      org.opencontainers.image.source="https://github.com/benjaminhaag/kw3" \
      org.opencontainers.image.licenses="AGPL-3.0-only AND MPL-2.0" \
      org.opencontainers.image.version="${KW3_VERSION}" \
      org.opencontainers.image.revision="${KW3_REVISION}" \
      org.opencontainers.image.created="${KW3_BUILT_AT}"

ENV NODE_ENV=production

WORKDIR /app

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist

COPY package.json ./

USER node

COPY --from=build-info /build-info.json /kw3/build-info.json

EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=3s --start-period=30s --retries=3 \
    CMD wget -qO /dev/null http://127.0.0.1:3000/health || exit 1

CMD ["node", "--enable-source-maps", "dist/server.js"]
