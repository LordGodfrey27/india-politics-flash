# Single image, two process roles (web, worker). No npm dependencies to install.
FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
RUN groupadd -r app && useradd -r -g app -d /app app && mkdir -p /data && chown app:app /data
COPY --chown=app:app package.json ./
COPY --chown=app:app config ./config
COPY --chown=app:app src ./src
COPY --chown=app:app scripts ./scripts
USER app
EXPOSE 3000
# Role is chosen by the compose service command: web | worker | migrate
CMD ["node", "--disable-warning=ExperimentalWarning", "src/web/server.js"]
