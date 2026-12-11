FROM node:26-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./

RUN npm ci

COPY tsconfig.json tsconfig.build.json ./
COPY src ./src

RUN npm run build
RUN npm prune --omit=dev


FROM node:26-alpine

ENV NODE_ENV=production

WORKDIR /app

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist

COPY package.json ./
COPY templates ./templates
COPY drizzle ./drizzle
COPY drizzle.config.ts ./

RUN mkdir -p /storage && chown node:node /storage

USER node

EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=3s --start-period=30s --retries=3 \
    CMD wget -qO /dev/null http://127.0.0.1:3000/health || exit 1

CMD ["sh", "-c", "node node_modules/drizzle-kit/bin.cjs migrate && exec node --enable-source-maps dist/server.js"]