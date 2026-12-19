FROM node:24-alpine

WORKDIR /app

# Install dependencies first for layer caching
COPY package.json package-lock.json ./
RUN npm ci

# Copy application source (sensitive/local data excluded via .dockerignore)
COPY vite.config.js ./
COPY server ./server
COPY web ./web
COPY scripts ./scripts
COPY drive-kit/starter ./drive-kit/starter

# Build React + Vite production bundle into /app/dist
RUN npm run build

# Ensure persistent runtime directories exist
RUN mkdir -p /app/data /app/uploads

ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV DB_PATH=/app/data/app.db
ENV UPLOAD_DIR=/app/uploads

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/index.js", "--prod"]
