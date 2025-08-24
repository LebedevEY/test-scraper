# Site Scraper

## Сборка

docker build -t site-scraper .

## Запуск

docker run -d -p 8008:8008 site-scraper

## Внутри контейнера

docker exec -it <container_id> sh

./scraper --url https://example.com --keyword PinUp

## Описание

Контейнер на базе Alpine. Внутри установлен nginx и Node.js. Скрипт на Node.js скачивает сайт с помощью wget, модифицирует HTML, добавляет keyword в title, h1 и в текстовые теги, добавляет alt. Скрипт создаёт конфиг nginx в /etc/nginx/conf.d/scraped.conf, кладёт сайт в /var/www/site и перезагружает nginx. Повторный запуск заменяет сайт.
