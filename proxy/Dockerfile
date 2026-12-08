FROM nginx:1.31-alpine

COPY templates/default.conf.template \
    /etc/nginx/templates/default.conf.template

EXPOSE 80

HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
    CMD wget -qO /dev/null http://127.0.0.1/health || exit 1