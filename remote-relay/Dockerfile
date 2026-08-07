FROM node:22-alpine

WORKDIR /app

COPY server.mjs ./

ENV NODE_ENV=production
ENV UNIONUI_RELAY_PORT=8080

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.UNIONUI_RELAY_PORT || 8080) + '/__unionui_health').then(r => { if (!r.ok) process.exit(1) }).catch(() => process.exit(1))"

ENTRYPOINT ["node", "server.mjs"]
