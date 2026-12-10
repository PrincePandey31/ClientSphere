FROM nginxinc/nginx-unprivileged:stable-alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY docs/api/openapi.json /usr/share/nginx/html/api-docs/openapi.json
COPY docs/api/index.html /usr/share/nginx/html/api-docs/index.html
