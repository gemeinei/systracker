FROM node:24-alpine

WORKDIR /app

COPY package.json server.js ./
COPY public/ ./public/

RUN mkdir -p /data && chown -R node:node /data /app

ENV NODE_ENV=production
ENV PORT=8080
ENV DB_PATH=/data/systracker.db

USER node

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1

CMD ["node", "server.js"]
