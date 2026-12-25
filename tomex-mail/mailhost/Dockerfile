# The always-on half of Tomex Mail: incoming SMTP, delivery, virus checks and clean-up. Build from the tomex-mail folder:
#   docker build -f mailhost/Dockerfile -t tomex-mailhost .
FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server/src server/src
RUN mkdir /spool && chown node:node /spool
ENV NODE_ENV=production PROCESSES=worker
USER node
CMD ["node", "server/src/main.ts"]
