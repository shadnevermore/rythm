# The dependencies are pure JavaScript: install them once, natively, for every platform.
FROM --platform=$BUILDPLATFORM node:22-alpine AS dependencies

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

FROM node:22-alpine AS runtime

WORKDIR /app

# npm is a build tool; the runtime starts node directly and does not need it.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json package-lock.json ./
COPY server.js store.js metrics.js index.html app.js styles.css ./

ENV PORT=8080
EXPOSE 8080

USER 1000:1000

CMD ["node", "server.js"]
