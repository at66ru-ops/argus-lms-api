# АРГУС LMS — Backend API

## Быстрая установка на VPS

### 1. Подключитесь к серверу
```
ssh root@185.185.143.172
```
Пароль — тот что сохранили при создании VPS в Timeweb.

### 2. Загрузите архив на сервер
Через FileZilla или WinSCP скопируйте папку `argus-backend` в `/root/`

### 3. Запустите установку
```bash
cd /root/argus-backend
chmod +x install.sh
./install.sh
```

### 4. Проверьте работу
```bash
curl http://185.185.143.172/health
```
Должно вернуть: `{"status":"ok","service":"АРГУС LMS API"}`

---

## Переменные окружения (.env)
Файл `.env` уже заполнен вашими данными.
После запуска смените `JWT_SECRET` на случайную строку.

## Управление сервером
```bash
pm2 status          # статус
pm2 logs argus-lms  # логи
pm2 restart argus-lms  # перезапуск
```

## Обновление кода
```bash
cp новые_файлы /var/www/argus-lms/
pm2 restart argus-lms
```
