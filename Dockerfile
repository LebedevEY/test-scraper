FROM alpine:3.20

RUN apk add --no-cache nginx nodejs-current yarn wget ca-certificates bash

RUN mkdir -p /etc/nginx/conf.d /run/nginx /var/www/site /scrapper

COPY nginx/nginx.conf /etc/nginx/nginx.conf

WORKDIR /scrapper
COPY scrapper/package.json /scrapper/package.json
RUN yarn install --frozen-lockfile || yarn install
COPY scrapper/ /scrapper/

RUN chmod +x /scrapper/scraper

EXPOSE 8008

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:8008/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
