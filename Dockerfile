FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

COPY server.js metrics.js index.html app.js styles.css ./

ENV PORT=8080
EXPOSE 8080

USER 1000:1000

CMD ["node", "server.js"]
