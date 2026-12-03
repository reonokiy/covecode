FROM nginxinc/nginx-unprivileged:stable-alpine

ENV COVECODE_RELAY_URL=""
ENV NGINX_ENVSUBST_FILTER="^COVECODE_RELAY_URL$"

COPY nginx.conf.template /etc/nginx/templates/default.conf.template
ADD cove-web-*.tar.gz /srv/cove-web/
