# Immutable kw3 build provenance (see README "Build information").
# Supplied as build arguments only; never read from the runtime environment.
FROM alpine:3.24 AS build-info
ARG KW3_VERSION=dev
ARG KW3_REVISION
ARG KW3_BUILT_AT
ARG DRAWIO_VERSION
RUN set -eu; \
    version="${KW3_VERSION:-dev}"; revision="${KW3_REVISION:-}"; built="${KW3_BUILT_AT:-}"; \
    echo "$version" | grep -Eq '^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$' || { echo "Invalid KW3_VERSION" >&2; exit 1; }; \
    [ -z "$revision" ] || echo "$revision" | grep -Eq '^[0-9a-f]{7,40}$' || { echo "Invalid KW3_REVISION: expected a git commit hash" >&2; exit 1; }; \
    [ -z "$built" ] || echo "$built" | grep -Eq '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$' || { echo "Invalid KW3_BUILT_AT: expected UTC like 2026-12-13T12:00:00Z" >&2; exit 1; }; \
    echo "${DRAWIO_VERSION}" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$' || { echo "Invalid DRAWIO_VERSION" >&2; exit 1; }; \
    quote() { if [ -n "$1" ]; then printf '"%s"' "$1"; else printf null; fi; }; \
    printf '{"service":"drawio","version":"%s","revision":%s,"builtAt":%s,"upstream":{"drawio":"%s"}}\n' \
        "$version" "$(quote "$revision")" "$(quote "$built")" "${DRAWIO_VERSION}" > /build-info.json; \
    cat /build-info.json

FROM alpine:3.24 AS drawio-builder

ARG DRAWIO_VERSION

RUN apk add --no-cache \
    git \
    openjdk21 \
    apache-ant

RUN git clone \
    --depth 1 \
    --branch "${DRAWIO_VERSION}" \
    https://github.com/jgraph/drawio.git \
    /src/drawio

# Patch the drawio source code
COPY patches/ /tmp/patches/

RUN git -C /src/drawio apply --check /tmp/patches/*.patch
RUN git -C /src/drawio apply /tmp/patches/*.patch

# Build drawio JavaScript bundles
WORKDIR /src/drawio/etc/build

RUN ant -f build.xml app

# Verify that the compiled bundle contains our patch
RUN grep -q RT_CURSOR_SEND_INTERVAL \
    /src/drawio/src/main/webapp/js/app.min.js

# Remove Java web application metadata
RUN rm -rf /src/drawio/src/main/webapp/WEB-INF \
    /src/drawio/src/main/webapp/META-INF


FROM nginx:1.31-alpine AS runtime

RUN apk add --no-cache jq

COPY --from=drawio-builder \
    /src/drawio/src/main/webapp/ \
    /usr/share/nginx/html/

# Runtime configuration template
COPY config/PreConfig.js /opt/kw3/config/PreConfig.js

# Custom post configuration
COPY config/PostConfig.js /usr/share/nginx/html/js/PostConfig.js

# Custom plugins
COPY plugins/ /usr/share/nginx/html/plugins/

# NGINX configuration
COPY docker/default.conf /etc/nginx/conf.d/default.conf

# Runtime configuration generator
COPY docker/40-runtime-config.sh \
    /docker-entrypoint.d/40-runtime-config.sh

RUN sed -i 's/\r$//' /docker-entrypoint.d/40-runtime-config.sh \
    && chmod +x /docker-entrypoint.d/40-runtime-config.sh

COPY docker/45-health-details.sh /docker-entrypoint.d/45-health-details.sh

RUN sed -i 's/\r$//' /docker-entrypoint.d/45-health-details.sh \
    && chmod +x /docker-entrypoint.d/45-health-details.sh

COPY --from=build-info /build-info.json /kw3/build-info.json

EXPOSE 80

HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
    CMD wget -q --spider http://127.0.0.1/health || exit 1