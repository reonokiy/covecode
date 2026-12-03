FROM nginxinc/nginx-unprivileged:stable-alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY 40-cove-runtime-config.sh /docker-entrypoint.d/40-cove-runtime-config.sh
ADD cove-web-*.tar.gz /srv/cove-web/
