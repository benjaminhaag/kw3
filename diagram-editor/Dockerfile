# Immutable kw3 build provenance (see README "Build information").
# Supplied as build arguments only; never read from the runtime environment.
FROM alpine:3.24 AS build-info
ARG KW3_VERSION=dev
ARG KW3_REVISION
ARG KW3_BUILT_AT
ARG UPSTREAM_DRAWIO_VERSION
RUN set -eu; \
    version="${KW3_VERSION:-dev}"; revision="${KW3_REVISION:-}"; built="${KW3_BUILT_AT:-}"; \
    echo "$version" | grep -Eq '^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$' || { echo "Invalid KW3_VERSION" >&2; exit 1; }; \
    [ -z "$revision" ] || echo "$revision" | grep -Eq '^[0-9a-f]{7,40}$' || { echo "Invalid KW3_REVISION: expected a git commit hash" >&2; exit 1; }; \
    [ -z "$built" ] || echo "$built" | grep -Eq '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$' || { echo "Invalid KW3_BUILT_AT: expected UTC like 2026-12-13T12:00:00Z" >&2; exit 1; }; \
    echo "${UPSTREAM_DRAWIO_VERSION}" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$' || { echo "Invalid UPSTREAM_DRAWIO_VERSION" >&2; exit 1; }; \
    quote() { if [ -n "$1" ]; then printf '"%s"' "$1"; else printf null; fi; }; \
    printf '{"service":"diagram-editor","version":"%s","revision":%s,"builtAt":%s,"upstream":{"drawio":"%s"}}\n' \
        "$version" "$(quote "$revision")" "$(quote "$built")" "${UPSTREAM_DRAWIO_VERSION}" > /build-info.json; \
    cat /build-info.json

FROM alpine:3.24 AS drawio-builder

ARG UPSTREAM_DRAWIO_VERSION
ARG UPSTREAM_DRAWIO_REVISION

RUN apk add --no-cache \
    git \
    openjdk21 \
    apache-ant \
    python3

RUN git clone \
    --depth 1 \
    --branch "${UPSTREAM_DRAWIO_VERSION}" \
    https://github.com/jgraph/drawio.git \
    /src/drawio

RUN test -z "$UPSTREAM_DRAWIO_REVISION" || test "$(git -C /src/drawio rev-parse HEAD)" = "$UPSTREAM_DRAWIO_REVISION"
RUN test "$(git -C /src/drawio rev-parse HEAD)" = f411a11f4f6b8994d869bdbc45f4d4d9e2284f34 \
    || { echo "Review the upstream distribution and refresh the kw3 branding patch for this draw.io revision." >&2; exit 1; }

# Licensing gate: the pristine checkout must match the reviewed inventory.
COPY licensing/ /opt/kw3-licensing/
RUN python3 /opt/kw3-licensing/assets.py verify-upstream /src/drawio \
    --require-final-dispositions \
    --report /kw3/licensing/verify-upstream

# Patch the drawio source code
COPY patches/ /tmp/patches/

# Apply in order: later patches build on earlier ones (git apply checks a
# multi-patch invocation against the original tree).
RUN for patch in /tmp/patches/*.patch; do \
        git -C /src/drawio apply --check "$patch" && git -C /src/drawio apply "$patch" || exit 1; \
    done

# Remove excluded assets before anything is compiled or copied.
RUN python3 /opt/kw3-licensing/assets.py filter /src/drawio \
    --record /kw3/licensing/filter.json

# Both the app and the standalone bundles need the supplied fallback mark.
COPY --from=kw3-branding /kw3-diagram-editor-light.svg /tmp/kw3-diagram-editor.svg
RUN logo="$(base64 -w 0 /tmp/kw3-diagram-editor.svg)" && \
    sed -i "s|@KW3_DIAGRAM_LOGO@|data:image/svg+xml;base64,${logo}|" \
        /src/drawio/src/main/webapp/js/diagramly/Editor.js

# Rebuild the app, viewer and standalone integration bundles from the patch.
WORKDIR /src/drawio/etc/build

RUN ant -f build.xml integrate \
    && rm /src/drawio/src/main/webapp/js/atlas.min.js /src/drawio/src/main/webapp/js/atlas-viewer.min.js

# Verify that the compiled bundle contains our patch
RUN grep -q RT_CURSOR_SEND_INTERVAL \
    /src/drawio/src/main/webapp/js/app.min.js
RUN grep -q 'kw3 Diagram Editor' /src/drawio/src/main/webapp/js/app.min.js
RUN grep -q 'kw3 Diagram Editor' /src/drawio/src/main/webapp/js/integrate.min.js
RUN grep -q 'kw3-github-link' /src/drawio/src/main/webapp/js/app.min.js

# Assemble the complete web root, then verify exactly what the image receives.
WORKDIR /src/drawio/src/main/webapp
COPY NOTICE upstream-notices/kw3-NOTICE
RUN cp /src/drawio/LICENSE /src/drawio/README.md upstream-notices/ \
    && mkdir -p licenses/third-party \
    && cp /opt/kw3-licensing/THIRD-PARTY-NOTICES.md licenses/ \
    && cp /opt/kw3-licensing/evidence/third-party/AGPL-3.0.txt licenses/ \
    && cp /opt/kw3-licensing/evidence/third-party/*.txt licenses/third-party/ \
    && rm licenses/third-party/AGPL-3.0.txt
COPY --from=kw3-branding /kw3-diagram-editor* branding/
COPY config/branding.js branding/identity.js
COPY config/PostConfig.js js/PostConfig.js
COPY plugins/ plugins/
RUN python3 /opt/kw3-licensing/assets.py verify-dist /src/drawio/src/main/webapp \
    --report /kw3/licensing/verify-dist


FROM nginx:1.31-alpine AS runtime

ARG KW3_VERSION=dev
ARG KW3_REVISION
ARG KW3_BUILT_AT

LABEL org.opencontainers.image.title="kw3 Diagram Editor" \
      org.opencontainers.image.description="Diagram editor for Knowledge Workspace 3, based on the draw.io source" \
      org.opencontainers.image.source="https://github.com/benjaminhaag/kw3" \
      org.opencontainers.image.licenses="AGPL-3.0-only AND Apache-2.0 AND CC-BY-4.0" \
      org.opencontainers.image.version="${KW3_VERSION}" \
      org.opencontainers.image.revision="${KW3_REVISION}" \
      org.opencontainers.image.created="${KW3_BUILT_AT}"

RUN apk add --no-cache jq

# The verified web root, including notices, branding and plugins, in one layer.
COPY --from=drawio-builder \
    /src/drawio/src/main/webapp/ \
    /usr/share/nginx/html/
COPY --from=drawio-builder /kw3/licensing/ /kw3/licensing/

# Runtime configuration template
COPY config/PreConfig.js /opt/kw3/config/PreConfig.js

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
