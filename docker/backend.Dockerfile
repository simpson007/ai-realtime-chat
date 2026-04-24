FROM node:20-bookworm-slim AS deps
WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/backend/package.json apps/backend/package.json
COPY apps/frontend/package.json apps/frontend/package.json
COPY packages/shared/package.json packages/shared/package.json

RUN npm ci

FROM deps AS build
COPY apps/backend apps/backend
COPY packages/shared packages/shared
RUN npm run build --workspace=backend

FROM node:20-bookworm-slim AS runner
ENV NODE_ENV=production
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/apps/backend/package.json ./apps/backend/package.json
COPY --from=build /app/apps/backend/dist ./apps/backend/dist

RUN mkdir -p /data && chown -R node:node /app /data

USER node
WORKDIR /app/apps/backend
EXPOSE 3001

CMD ["node", "dist/server.js"]

