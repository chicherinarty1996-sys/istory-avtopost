# Развёртывание автопостера

Архитектура:
- **GitHub Actions** — постинг по расписанию (раз в 5 минут проверяет очередь).
- **Cloudflare Worker** — интерактивное управление ботом: кнопки, вкладки, предпросмотр текста и фото.

Токен ни в одном файле не хранится — только в GitHub Secrets и Cloudflare Secrets.

## 1. GitHub-репозиторий

1. Создай **публичный** репозиторий на GitHub (публичный нужен, чтобы Worker мог читать JSON по raw-ссылке; карта не требуется).
2. Скопируй в корень репозитория:
   - `.github/` из `deploy/.github/`
   - `scripts/run_once.py` из `deploy/scripts/`
   - `config/post_queue.json` и `config/poster_state.json` из `deploy/config/`
   - папку `assets/images/` целиком (фото для постов).
3. В репозитории: **Settings → Secrets and variables → Actions** добавь:
   - `TELEGRAM_BOT_TOKEN` — токен бота
   - `TELEGRAM_CHAT_ID` — числовой ID канала `-1005883260504`
4. Включи Actions, если они выключены. Workflow `Telegram autopost` начнёт проверять очередь каждые 5 минут по МСК.
5. После первого успешного запуска **останови локальный процесс-постер** на компьютере, иначе посты уйдут дважды.

## 2. Cloudflare Worker (кнопки и предпросмотр)

1. Зарегистрируйся в Cloudflare (бесплатный план, карта не нужна).
2. Установи Wrangler: `npm install -g wrangler`, затем `wrangler login`.
3. Зайди в `deploy/cloudflare-worker/`, отредактируй `wrangler.toml`: замени `USERNAME/REPOSITORY` на свой репозиторий.
4. Выполни:
   - `wrangler secret put BOT_TOKEN` — вставь токен бота
   - `wrangler secret put CHAT_ID` — вставь ID канала
   - `wrangler deploy`
5. После деплоя Worker даст URL вида `https://istory-bot-manager.<account>.workers.dev`.
6. Установи вебхук Telegram (замени `<TOKEN>` и `<WORKER_URL>` вручную):
   `https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://<WORKER_URL>/webhook`

## 3. Команды и вкладки в боте

- `/start`, `/schedule`, `/queue`, `/расписание` — открыть панель.
- Вкладки: **📅 Расписание**, **📝 Очередь**, **✅ Опубликовано**, **ℹ️ Помощь**.
- Нажатие на пост показывает детали с кнопками:
  - **🖼 Фото** — прислать изображение из репозитория;
  - **📄 Весь текст** — полный текст поста;
  - **◀ К расписанию** — назад.

## Важно

- Если репозиторий приватный, raw-ссылки перестанут работать — либо сделай его публичным, либо добавь в Worker токен GitHub и читай через API.
- GitHub Actions иногда задерживает срабатывание scheduled workflow — публикация может уйти на несколько минут позже. Worker показывает статус «в очереди», пока Actions не отметит пост опубликованным.
- Файл `config/poster_state.json` коммитится workflow'ем — это счётчик опубликованных постов и защита от дублей.
