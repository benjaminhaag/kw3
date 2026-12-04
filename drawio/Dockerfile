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

FROM nginx:1.31-alpine

COPY --from=drawio-builder \
    /src/drawio/src/main/webapp/ \
    /usr/share/nginx/html/

# Custom configuration
COPY config/ /usr/share/nginx/html/js/

# Custom plugins
COPY plugins/ /usr/share/nginx/html/plugins/

EXPOSE 80