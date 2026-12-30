# ============================================================================
# api.express-store — application image
# ============================================================================
# Multi-stage-ish, production-focused image. The app has no native
# dependencies (bcryptjs and pg are pure JavaScript), so the Alpine base is
# small and needs no build toolchain.
#
# Build:  docker build -t api-express-store .
# Run:    docker run -p 5000:5000 \
#         -e DATABASE_URL=postgres://user:pass@host:5432/db \
#         -e JWT_SECRET=... \
#         api-express-store
#
# For local development with PostgreSQL + auto-migrations, use
# docker-compose.yml instead — it ties everything together.

FROM node:20-alpine

WORKDIR /app

# Install production dependencies first for better layer caching.
# Copy only the manifests, then install, so source changes don't bust the
# dependency layer.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# Copy the application source.
COPY . .

# Run as a non-root user for a safer image.
USER node

ENV NODE_ENV=production
EXPOSE 5000

# The app binds to 0.0.0.0 and reads its configuration from environment
# variables (DATABASE_URL, JWT_SECRET, ...). Pass them at `docker run` time.
CMD ["npm", "start"]
