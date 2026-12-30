FROM node:22-bookworm-slim
WORKDIR /opt/album
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY lib ./lib
COPY worker ./worker
COPY tsconfig.json ./
USER node
CMD ["npm", "run", "video:worker"]
