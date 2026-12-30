FROM node:22-alpine AS base

WORKDIR /app
COPY package.json package-lock.json ./

EXPOSE 3001
CMD ["node", "src/server.js"]

FROM base AS development
RUN npm ci --include=dev --no-audit --no-fund
COPY src ./src
COPY migrations ./migrations
COPY scripts ./scripts
COPY data/products.json ./data/products.json
COPY public ./public
COPY tests ./tests
RUN npm run build:css
USER node

FROM base AS production
ENV NODE_ENV=production
RUN npm ci --omit=dev --no-audit --no-fund
COPY src ./src
COPY migrations ./migrations
COPY scripts ./scripts
COPY data/products.json ./data/products.json
COPY public ./public
COPY --from=development /app/public/css/styles.css ./public/css/styles.css
USER node
