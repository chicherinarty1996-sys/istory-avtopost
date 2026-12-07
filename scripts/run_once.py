# -*- coding: utf-8 -*-
"""Одноразовая отправка просроченных постов. Для GitHub Actions."""
import html
import json
import os
import re
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
TOKEN = os.environ["BOT_TOKEN"]
CHAT_ID = int(os.environ["CHAT_ID"])
TZ = ZoneInfo("Europe/Moscow")
BASE = "https://api.telegram.org/bot" + TOKEN + "/"
MAX_TEXT = 4000


def api_call(method, params=None, files=None):
    params = dict(params or {})
    params.setdefault("chat_id", CHAT_ID)
    if files:
        boundary = "----opencode" + str(int(datetime.now().timestamp()))
        body = b""
        for key, value in params.items():
            body += f"--{boundary}\r\nContent-Disposition: form-data; name=\"{key}\"\r\n\r\n{value}\r\n".encode()
        for field, (filename, data) in files.items():
            body += f"--{boundary}\r\nContent-Disposition: form-data; name=\"{field}\"; filename=\"{filename}\"\r\nContent-Type: image/jpeg\r\n\r\n".encode() + data + b"\r\n"
        body += f"--{boundary}--\r\n".encode()
        req = urllib.request.Request(BASE + method, data=body, headers={"Content-Type": f"multipart/form-data; boundary={boundary}"})
    else:
        req = urllib.request.Request(BASE + method + "?" + urllib.parse.urlencode(params))
    with urllib.request.urlopen(req, timeout=60) as response:
        return json.load(response)


def to_html(text):
    safe = html.escape(text, quote=False)
    safe = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", safe, flags=re.S)
    return safe


def split_text(text, limit=MAX_TEXT):
    chunks, current = [], ""

    def add(part):
        nonlocal current
        if not part:
            return
        if len(current) + len(part) + (1 if current else 0) > limit:
            chunks.append(current)
            current = part
        else:
            current = current + "\n" + part if current else part

    for paragraph in text.split("\n\n"):
        for line in paragraph.split("\n"):
            if len(line) <= limit:
                add(line)
                continue
            buf = ""
            for word in line.split():
                if len(buf) + len(word) + 1 > limit:
                    if buf:
                        add(buf)
                        buf = ""
                    if len(word) > limit:
                        for i in range(0, len(word), limit):
                            add(word[i:i + limit])
                    else:
                        buf = word
                else:
                    buf = buf + " " + word if buf else word
            if buf:
                add(buf)
    if current:
        chunks.append(current)
    return chunks


def send_post(post):
    photos = post.get("photos", [])
    caption = post.get("caption", "")
    if photos:
        files, media = {}, []
        for i, photo in enumerate(photos):
            if photo.startswith("http://") or photo.startswith("https://"):
                item = {"type": "photo", "media": photo}
            else:
                path = Path(photo.replace("\\", "/"))
                if not path.is_absolute():
                    path = ROOT / path
                if not path.is_file():
                    raise FileNotFoundError(f"photo not found: {path}")
                field = f"file{i}"
                files[field] = (path.name, path.read_bytes())
                item = {"type": "photo", "media": f"attach://{field}"}
            if i == 0 and caption:
                item["caption"] = to_html(caption)
                item["parse_mode"] = "HTML"
            media.append(item)
        api_call("sendMediaGroup", {"media": json.dumps(media, ensure_ascii=False)}, files=files or None)
    for part in post.get("text_parts", []):
        for chunk in split_text(part):
            api_call("sendMessage", {"text": to_html(chunk), "parse_mode": "HTML"})


def main():
    queue = json.loads((ROOT / "config" / "post_queue.json").read_text(encoding="utf-8"))
    state_path = ROOT / "config" / "poster_state.json"
    state = json.loads(state_path.read_text(encoding="utf-8"))
    sent = set(state.get("sent", []))
    now = datetime.now(TZ)
    changed = False
    for post in queue:
        if post["id"] in sent:
            continue
        when = datetime.fromisoformat(post["scheduled_at"])
        if when.tzinfo is None:
            when = when.replace(tzinfo=TZ)
        if when <= now:
            send_post(post)
            sent.add(post["id"])
            changed = True
            print(f"published: {post['id']}")
    if changed:
        state["sent"] = sorted(sent)
        state_path.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
