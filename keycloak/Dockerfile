FROM quay.io/keycloak/keycloak:26.8.2 AS build

ENV KC_DB=postgres
ENV KC_HEALTH_ENABLED=true

RUN /opt/keycloak/bin/kc.sh build

FROM quay.io/keycloak/keycloak:26.8.2

COPY --from=build /opt/keycloak/ /opt/keycloak/

COPY --chown=1000:0 import/prod/kw3-realm.json \
    /opt/keycloak/data/import/kw3-realm.json

EXPOSE 8080

HEALTHCHECK --interval=10s --timeout=5s --start-period=120s --retries=10 \
    CMD bash -c "exec 3<>/dev/tcp/127.0.0.1/9000; printf 'GET /health/ready HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n' >&3; grep -q 'HTTP/1.1 200' <&3"

CMD ["start", "--optimized", "--import-realm"]