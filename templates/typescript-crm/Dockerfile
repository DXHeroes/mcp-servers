FROM oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 AS bun
FROM node:22-alpine@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32 AS build
WORKDIR /source
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
COPY package.json bun.lock bunfig.toml tsconfig.json ./
RUN bun install --frozen-lockfile --ignore-scripts
COPY src ./src
RUN bun run build && rm -rf node_modules \
 && bun install --frozen-lockfile --ignore-scripts --production
WORKDIR /app
COPY LICENSE ./LICENSE
RUN cp -R /source/dist /source/node_modules /source/package.json . \
 && chmod -R a+rX,go-w /app

FROM node:22-alpine@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32
RUN apk add --no-cache --upgrade busybox=1.37.0-r35 busybox-binsh=1.37.0-r35 ssl_client=1.37.0-r35 libcrypto3=3.5.10-r0 libssl3=3.5.10-r0 musl=1.2.6-r3 musl-utils=1.2.6-r3 zlib=1.4-r0 \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
 && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
WORKDIR /app
COPY --from=build /app /app
USER 65532:65532
ENV NODE_ENV=production MCP_PORT=8080
EXPOSE 8080
ENTRYPOINT ["node", "dist/server.js"]
