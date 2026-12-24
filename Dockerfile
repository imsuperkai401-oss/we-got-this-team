FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production ANIQ_DB=/data/aniq.sqlite
COPY package.json package-lock.json ./
COPY packages ./packages
COPY apps ./apps
COPY content ./content
RUN npm ci --omit=dev && mkdir /data && chown node /data
USER node
VOLUME /data
EXPOSE 8787
CMD ["node", "apps/server/src/main.ts"]
