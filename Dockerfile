# Flare CRM production image: one Node process serves the API (/api) and the built React app (/admin).
#
# The base image is pinned by digest so every build starts from the same bytes. To update it:
#   docker buildx imagetools inspect node:24-slim      (copy the top-level "Digest:")
# then replace the sha256 below in BOTH FROM lines, build, and open a pull request.

# ---- Stage 1: build the frontend ----
FROM node:24-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54 AS frontend-build
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# ---- Stage 2: backend runtime ----
FROM node:24-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54
ENV NODE_ENV=production
# server.js serves ../frontend/build, so backend/ and frontend/build must stay siblings.
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY backend/ ./
COPY --from=frontend-build /app/frontend/build /app/frontend/build
# The deploy files travel inside the image so the server never needs hand-edited config (see deploy/README.md).
COPY deploy/ /app/deploy/

USER node
EXPOSE 5002
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||5002)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "server.js"]
