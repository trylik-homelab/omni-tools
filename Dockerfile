# The Node major must match .nvmrc (src/node-version.test.ts checks it).
FROM node:26.13.1 AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
# Per-commit value: keep it right above the one RUN that uses it.
ARG COMMIT_SHA
RUN COMMIT_SHA="$COMMIT_SHA" npm run build

FROM nginx:alpine

RUN sed -i 's/application\/javascript.*js;/application\/javascript                js mjs;/' /etc/nginx/mime.types \
  && sed -i 's|index  index.html index.htm;|index  index.html index.htm;\n        try_files $uri $uri/ /index.html;|' /etc/nginx/conf.d/default.conf \
  # Run without root: the "user" directive only applies to a root master, and the pid and cache need a writable home.
  && sed -i -e '/^user /d' -e 's|^pid .*|pid /tmp/nginx.pid;|' /etc/nginx/nginx.conf \
  && chown -R nginx:nginx /var/cache/nginx

COPY --from=build /app/dist /usr/share/nginx/html

# Port 80 still works without root: Docker lets unprivileged users bind low ports inside a container.
USER nginx

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s CMD wget -q -O /dev/null http://127.0.0.1/version.json || exit 1

CMD ["nginx", "-g", "daemon off;"]
