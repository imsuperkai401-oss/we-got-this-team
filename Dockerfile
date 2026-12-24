FROM node:22-slim AS build
WORKDIR /app
ARG FRIENDS=0
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates
COPY package.json package-lock.json tsconfig.json ./
COPY packages ./packages
COPY apps ./apps
COPY content ./content
RUN npm ci && npm run build && if [ "$FRIENDS" = 1 ]; then npm run content:friends; fi && mkdir -p content/build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production ANIQ_DB=/data/aniq.sqlite
COPY package.json package-lock.json ./
COPY packages ./packages
COPY apps ./apps
COPY content ./content
COPY --from=build /app/content/build ./content/build
COPY --from=build /app/apps/web/public/app.js ./apps/web/public/app.js
RUN npm ci --omit=dev && mkdir /data && chown node /data
USER node
VOLUME /data
EXPOSE 8787
CMD ["node", "apps/server/src/main.ts"]
