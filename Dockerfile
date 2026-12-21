FROM node:24-bookworm-slim
WORKDIR /app
RUN mkdir -p /app/data && chown node:node /app/data
COPY --chown=node:node . .
USER node
ENV PORT=38128
EXPOSE 38128
CMD ["node","server.js"]
