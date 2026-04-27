#!/bin/bash
# ╔══════════════════════════════════════════════════════╗
# ║     АРГУС LMS — Установка на VPS (Ubuntu 22.04)     ║
# ╚══════════════════════════════════════════════════════╝
set -e

echo "🚀 Начинаем установку АРГУС LMS Backend..."

# 1. Обновление системы
echo "📦 Обновление пакетов..."
apt-get update -qq && apt-get upgrade -y -qq

# 2. Node.js 20
echo "📦 Установка Node.js 20..."
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt-get install -y nodejs -qq

# 3. PM2 — менеджер процессов
echo "📦 Установка PM2..."
npm install -g pm2 --quiet

# 4. Nginx
echo "📦 Установка Nginx..."
apt-get install -y nginx -qq

# 5. Копируем файлы
echo "📁 Копирование файлов приложения..."
mkdir -p /var/www/argus-lms
cp -r /root/argus-backend/* /var/www/argus-lms/
cd /var/www/argus-lms

# 6. Устанавливаем зависимости
echo "📦 Установка зависимостей Node.js..."
npm install --production --quiet

# 7. Миграция БД
echo "🗄 Создание таблиц и начальных данных..."
node migrate.js

# 8. Запуск через PM2
echo "▶️  Запуск приложения..."
pm2 start server.js --name argus-lms
pm2 save
pm2 startup | tail -1 | bash

# 9. Настройка Nginx
echo "🌐 Настройка Nginx..."
cat > /etc/nginx/sites-available/argus-lms << 'NGINX'
server {
    listen 80;
    server_name _;

    location /api {
        proxy_pass http://localhost:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_cache_bypass $http_upgrade;
    }

    location /health {
        proxy_pass http://localhost:3001;
    }
}
NGINX

ln -sf /etc/nginx/sites-available/argus-lms /etc/nginx/sites-enabled/
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx

# 10. Firewall
echo "🔒 Настройка файрвола..."
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

echo ""
echo "✅ Установка завершена!"
echo ""
echo "📋 Проверьте работу:"
echo "   curl http://$(curl -s ifconfig.me)/health"
echo ""
echo "🔑 Данные для входа:"
echo "   Админ:     admin@argusrus.ru / admin123"
echo "   Сотрудник: maria@argusrus.ru / pass123"
echo "   Дилер:     ural@dealer.ru / pass123"
