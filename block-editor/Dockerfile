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
    printf '{"service":"block-editor","version":"%s","revision":%s,"builtAt":%s}\n' \
        "$version" "$(quote "$revision")" "$(quote "$built")" > /build-info.json; \
    cat /build-info.json

FROM node:26-alpine AS development

WORKDIR /app

COPY package.json package-lock.json ./
COPY scripts/patch-yjs.mjs ./scripts/patch-yjs.mjs

RUN npm ci

COPY . .

EXPOSE 5173

CMD ["npm", "run", "dev"]


FROM development AS build

RUN npm run build
RUN cp node_modules/@fontsource-variable/geist/LICENSE dist/GEIST-LICENSE.txt \
    && cp node_modules/katex/LICENSE dist/KATEX-LICENSE.txt


FROM nginx:alpine AS runtime

ARG KW3_VERSION=dev
ARG KW3_REVISION
ARG KW3_BUILT_AT

LABEL org.opencontainers.image.title="kw3 Block Editor" \
      org.opencontainers.image.description="Editor for collaborative block documents and publications" \
      org.opencontainers.image.source="https://github.com/benjaminhaag/kw3" \
      org.opencontainers.image.licenses="AGPL-3.0-only AND MPL-2.0 AND OFL-1.1" \
      org.opencontainers.image.version="${KW3_VERSION}" \
      org.opencontainers.image.revision="${KW3_REVISION}" \
      org.opencontainers.image.created="${KW3_BUILT_AT}"

RUN apk add --no-cache jq

COPY --from=build /app/dist /usr/share/nginx/html

COPY docker/default.conf /etc/nginx/conf.d/default.conf

COPY docker/40-runtime-config.sh /docker-entrypoint.d/40-runtime-config.sh

RUN sed -i 's/\r$//' /docker-entrypoint.d/40-runtime-config.sh \
    && chmod +x /docker-entrypoint.d/40-runtime-config.sh

COPY docker/45-health-details.sh /docker-entrypoint.d/45-health-details.sh

RUN sed -i 's/\r$//' /docker-entrypoint.d/45-health-details.sh \
    && chmod +x /docker-entrypoint.d/45-health-details.sh

COPY --from=build-info /build-info.json /kw3/build-info.json

EXPOSE 80

HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
    CMD wget -q --spider http://127.0.0.1/health || exit 1
