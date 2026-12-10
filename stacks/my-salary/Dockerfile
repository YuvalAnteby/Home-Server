FROM node:22-alpine
WORKDIR /app
COPY package.json server.js ./
COPY public ./public
RUN mkdir /data && chown node:node /data
ENV NODE_ENV=production PORT=3500 DB_PATH=/data/app.db
VOLUME /data
EXPOSE 3500
USER node
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
