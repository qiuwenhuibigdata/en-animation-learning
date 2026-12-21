FROM node:24-bookworm-slim AS builder
WORKDIR /app

COPY package.json package-lock.json* ./
ENV FFMPEG_BINARIES_URL=https://registry.npmmirror.com/-/binary/ffmpeg-static
ENV FFPROBE_BINARIES_URL=https://registry.npmmirror.com/-/binary/ffprobe-static
RUN npm install

COPY . .
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV PORT=3210
ENV FFMPEG_PATH=/usr/bin/ffmpeg
ENV FFPROBE_PATH=/usr/bin/ffprobe

COPY package.json package-lock.json* ./
RUN npm install --omit=dev --ignore-scripts
COPY --from=builder /app/dist ./dist

VOLUME ["/app/data"]
EXPOSE 3210

CMD ["node", "dist/server/prod.js"]
