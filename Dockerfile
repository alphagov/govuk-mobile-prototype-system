# The server, as an image to host anywhere: Node 26.15.1, with no npm package at
# runtime but the two libraries. Its store is the volume at /app/data, which
# the host keeps. The server copies the store there each night, to nightly.db,
# for the host to keep a copy of somewhere else. Only one container may ever
# have the store open.
#
# Two stages: the first builds the site, with Eleventy, which the second
# doesn't have. No package's install script runs in either.

FROM docker.io/library/node:26.15.1-alpine AS site
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --ignore-scripts
COPY site site
COPY templates templates
COPY skills skills
RUN npm run build

FROM docker.io/library/node:26.15.1-alpine
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY src src
COPY tools tools
COPY templates templates
COPY viewer viewer
COPY --from=site /app/_site _site
RUN mkdir data && chown node:node data
USER node
VOLUME /app/data

# Listening on every address, as the container's own is the only one.
ENV HOST=0.0.0.0 PORT=8002
EXPOSE 8002
HEALTHCHECK --interval=30s --timeout=5s CMD wget -q -O /dev/null http://127.0.0.1:8002/health || exit 1

# npm passes a stop signal on to the server, which stops cleanly.
CMD ["npm", "run", "serve", "--silent"]
