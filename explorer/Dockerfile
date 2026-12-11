FROM node:26-alpine AS development

WORKDIR /app

COPY package.json package-lock.json ./

RUN npm ci

COPY . .

EXPOSE 5176

CMD ["npm", "run", "dev"]


FROM development AS build

RUN npm run build


FROM nginx:alpine AS runtime

RUN apk add --no-cache jq

COPY --from=build /app/dist /usr/share/nginx/html

COPY docker/default.conf /etc/nginx/conf.d/default.conf

COPY docker/40-runtime-config.sh /docker-entrypoint.d/40-runtime-config.sh

RUN sed -i 's/\r$//' /docker-entrypoint.d/40-runtime-config.sh \
    && chmod +x /docker-entrypoint.d/40-runtime-config.sh

EXPOSE 80

HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
    CMD wget -q --spider http://127.0.0.1/health || exit 1