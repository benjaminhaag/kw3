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

EXPOSE 80

HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
    CMD wget -q --spider http://127.0.0.1/health || exit 1