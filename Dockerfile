# Stage 1: Build Admin CMS SPA (Vite + TypeScript + Tailwind v4 + PDF.js assets)
FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY index.html tsconfig*.json vite.config.ts ./
COPY public ./public
COPY src ./src
COPY supabase/functions ./supabase/functions

RUN npm run build

# Stage 2: Lightweight Nginx static server with runtime env-config.js injection
FROM nginx:1.27-alpine AS runner

COPY supabase-selfhost/admin-nginx.conf /etc/nginx/conf.d/default.conf
COPY supabase-selfhost/admin-env-entrypoint.sh /docker-entrypoint.d/40-env-config.sh
RUN chmod +x /docker-entrypoint.d/40-env-config.sh

COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/healthz || exit 1
