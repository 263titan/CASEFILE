FROM node:26.15.1-alpine

ENV NODE_ENV=production
WORKDIR /app

# Refresh Alpine security fixes in the base image (including BusyBox) at build time.
RUN apk upgrade --no-cache

COPY platform/auth/package.json platform/auth/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && npm cache clean --force \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

COPY platform/auth/ ./platform/auth/
COPY platform/ai-safety/ ./platform/ai-safety/
COPY platform/ai-investigator/ ./platform/ai-investigator/
COPY platform/security/ ./platform/security/
COPY platform/data/ ./platform/data/
COPY platform/intelligence/ ./platform/intelligence/
COPY workbench/ ./workbench/

ENV PORT=3000
EXPOSE 3000

USER node

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "platform/auth/server.mjs"]
