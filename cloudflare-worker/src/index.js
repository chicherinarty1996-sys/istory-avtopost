const MAX_TEXT = 3800;

function esc(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function rich(value) {
  return esc(value).replace(/\*\*(.+?)\*\*/gs, "<b>$1</b>");
}

function telegramUrl(env, method) {
  return `https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`;
}

async function tg(env, method, payload) {
  const response = await fetch(telegramUrl(env, method), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return response.json();
}

function raw(env, path) {
  if (path.startsWith("http://") || path.startsWith("https://")) return path;
  const clean = path.replace(/\\/g, "/").replace(/^\//, "");
  return `${env.REPO_RAW_BASE.replace(/\/$/, "")}/${clean}?t=${Date.now()}`;
}

async function loadData(env) {
  const [queueResponse, stateResponse] = await Promise.all([
    fetch(raw(env, "config/post_queue.json")),
    fetch(raw(env, "config/poster_state.json")),
  ]);
  if (!queueResponse.ok || !stateResponse.ok) {
    throw new Error(`raw fetch failed: ${queueResponse.status}/${stateResponse.status}`);
  }
  const queue = await queueResponse.json();
  const state = await stateResponse.json();
  return { queue, sent: new Set(state.sent || []) };
}

function fmtTime(value) {
  const d = new Date(value);
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

function tabRow(active) {
  const tab = (name, text, data) => ({ text: active === name ? `• ${text}` : text, callback_data: data });
  return [
    tab("schedule", "📅 Расписание", "tab:schedule"),
    tab("queue", "📝 Очередь", "tab:queue"),
    tab("sent", "✅ Опубликовано", "tab:sent"),
    tab("help", "ℹ️ Помощь", "tab:help"),
  ];
}

function listText(posts, sent, heading) {
  if (!posts.length) return `<b>${esc(heading)}</b>\n\nПусто.`;
  const lines = [`<b>${esc(heading)}</b>`, ""];
  for (const post of [...posts].sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at))) {
    const status = sent.has(post.id) ? "✅ опубликовано" : "⏳ в очереди";
    lines.push(`${fmtTime(post.scheduled_at)} · ${status}`);
    lines.push(`<b>${esc(post.title || post.id)}</b>`);
    lines.push(`<code>${esc(post.id)}</code>`);
    lines.push("");
  }
  return lines.join("\n");
}

function postButtons(posts) {
  const rows = [];
  const visible = posts.slice(0, 10);
  for (let i = 0; i < visible.length; i += 2) {
    const row = visible.slice(i, i + 2).map((p) => ({
      text: `${sentIcon(p)} ${(p.title || p.id).slice(0, 22)}`,
      callback_data: `post:${p.id}`,
    }));
    rows.push(row);
  }
  return rows;
}

function sentIcon() {
  return "📄";
}

function detailText(post, sent) {
  const status = sent.has(post.id) ? "✅ опубликовано" : "⏳ в очереди";
  const text = (post.text_parts || []).join("\n\n");
  const short = text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) + "\n\n… (обрезано, нажми «Весь текст»)" : text;
  return [
    `<b>${esc(post.title || post.id)}</b>`,
    `${fmtTime(post.scheduled_at)} · ${status}`,
    `<code>${esc(post.id)}</code>`,
    "",
    rich(short),
  ].join("\n");
}

async function showTab(env, callback, tab) {
  const { queue, sent } = await loadData(env);
  const all = queue;
  const pending = all.filter((p) => !sent.has(p.id));
  const done = all.filter((p) => sent.has(p.id));
  let text, posts;
  if (tab === "queue") {
    text = listText(pending, sent, "Очередь публикаций");
    posts = pending;
  } else if (tab === "sent") {
    text = listText(done, sent, "Опубликованные посты");
    posts = done;
  } else if (tab === "help") {
    text = "<b>Управление ботом</b>\n\n📅 Расписание — все посты и время\n📝 Очередь — ещё не опубликованные\n✅ Опубликовано — что уже вышло\n\nНажми на пост, чтобы увидеть текст и фото.\nПубликацией управляет GitHub Actions раз в 5 минут.";
    posts = [];
  } else {
    text = listText(all, sent, "Расписание публикаций");
    posts = all;
  }
  const keyboard = [...postButtons(posts), tabRow(tab)];
  await tg(env, "editMessageText", {
    chat_id: callback.message.chat.id,
    message_id: callback.message.message_id,
    text,
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: keyboard },
  });
}

async function showPost(env, callback, id) {
  const { queue, sent } = await loadData(env);
  const post = queue.find((p) => p.id === id);
  if (!post) return;
  await tg(env, "editMessageText", {
    chat_id: callback.message.chat.id,
    message_id: callback.message.message_id,
    text: detailText(post, sent),
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [
        [{ text: "🖼 Фото", callback_data: `photo:${id}:0` }, { text: "📄 Весь текст", callback_data: `full:${id}` }],
        [{ text: "◀ К расписанию", callback_data: "tab:schedule" }],
      ],
    },
  });
}

async function sendFullText(env, chatId, id) {
  const { queue } = await loadData(env);
  const post = queue.find((p) => p.id === id);
  if (!post) return;
  const text = (post.text_parts || []).join("\n\n");
  for (let i = 0; i < text.length; i += MAX_TEXT) {
    await tg(env, "sendMessage", {
      chat_id: chatId,
      text: rich(text.slice(i, i + MAX_TEXT)),
      parse_mode: "HTML",
    });
  }
}

async function sendPhoto(env, chatId, id, index) {
  const { queue } = await loadData(env);
  const post = queue.find((p) => p.id === id);
  if (!post || !post.photos || !post.photos[index]) return;
  const url = raw(env, post.photos[index]);
  const caption = `Фото ${index + 1} из ${post.photos.length} · ${post.title || post.id}`;
  const result = await tg(env, "sendPhoto", { chat_id: chatId, photo: url, caption });
  if (!result.ok) {
    await tg(env, "sendMessage", {
      chat_id: chatId,
      text: "Не удалось загрузить фото по ссылке. Проверь REPO_RAW_BASE и публичность репозитория.",
    });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/webhook" || request.method !== "POST") {
      return new Response("Not found", { status: 404 });
    }
    let update;
    try {
      update = await request.json();
    } catch {
      return new Response("Bad request", { status: 400 });
    }

    if (update.message) {
      const chatId = update.message.chat.id;
      const text = (update.message.text || "").trim().split(" ")[0].toLowerCase();
      if (["/start", "/schedule", "/queue", "/расписание"].includes(text)) {
        const { queue, sent } = await loadData(env);
        await tg(env, "sendMessage", {
          chat_id: chatId,
          text: listText(queue, sent, "Расписание публикаций"),
          parse_mode: "HTML",
          reply_markup: { inline_keyboard: [tabRow("schedule")] },
        });
      }
    }

    if (update.callback_query) {
      const callback = update.callback_query;
      await tg(env, "answerCallbackQuery", { callback_query_id: callback.id });
      const data = callback.data || "";
      const chatId = callback.message.chat.id;
      if (data.startsWith("tab:")) {
        await showTab(env, callback, data.slice(4));
      } else if (data.startsWith("post:")) {
        await showPost(env, callback, data.slice(5));
      } else if (data.startsWith("full:")) {
        await sendFullText(env, chatId, data.slice(5));
      } else if (data.startsWith("photo:")) {
        const [, id, index] = data.split(":");
        await sendPhoto(env, chatId, id, Number(index) || 0);
      }
    }

    return new Response("ok", { status: 200 });
  },
};
