"""Translate TFT Academy's tips into plain Traditional Chinese with Claude (runs in the daily job).

- Needs ANTHROPIC_API_KEY (a GitHub secret). Without it, or if a request fails, tips stay in English.
- Translations are cached in build/tips_zh.json, keyed by the English text, so only new or
  changed tips are sent. The daily job keeps that file between runs with actions/cache; it is
  never committed (the repository is public and the tips are TFT Academy's content).
"""
import hashlib
import json
import pathlib
import os
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
CACHE = ROOT / "build" / "tips_zh.json"
MODEL = "claude-opus-5-5"
CHUNK = 25

SYSTEM = """You translate Teamfight Tactics (TFT) strategy tips from English into Traditional Chinese as written by players in Taiwan. The reader is one casual player who finds English guides hard to follow.

- Write plain, short sentences. Keep every piece of advice and every number; add nothing that is not in the tip.
- Use the glossary names exactly (champions, traits, items, augments). A name that is not in the glossary stays in English.
- Usual words: win streak 連勝; lose streak 連敗; econ / interest 存錢、利息; roll 刷新商店（D 牌）; slow roll 保持 50 金以上慢慢刷; fast 8 速 8（快速升到 8 級）; push levels 升級; 2* / 3* 二星／三星; slam 直接把裝備合出來; stabilize 穩住血量; cash out 領取獎勵; pivot 轉陣容; carousel 選秀; augment 海克斯; emblem 徽章; frontline / backline 前排／後排; bench 板凳; flex 彈性位置; tempo 節奏; Stage 2 第 2 階段.
- If a game term would still confuse a newer player, explain it briefly in parentheses the first time it appears.

Return one translation per tip, with the same id."""

SCHEMA = {
    "type": "object",
    "properties": {
        "translations": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"id": {"type": "string"}, "zh": {"type": "string"}},
                "required": ["id", "zh"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["translations"],
    "additionalProperties": False,
}


def _key(text):
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:16]


def _appears(name, text_lower):
    return re.search(rf"(?<![a-z]){re.escape(name.lower())}(?![a-z])", text_lower) is not None


def translate_all(texts, glossary, log):
    """texts: English tips. glossary: [(english name, chinese name)]. Returns {text: chinese or None}."""
    cache = {}
    if CACHE.exists():
        try:
            cache = json.loads(CACHE.read_text(encoding="utf-8"))
        except ValueError:
            cache = {}
    texts = [t for t in dict.fromkeys(texts) if t]
    todo = [t for t in texts if _key(t) not in cache]
    if todo and not os.environ.get("ANTHROPIC_API_KEY"):
        log(f"translate: {len(todo)} new tips, no ANTHROPIC_API_KEY — they stay in English")
        todo = []
    if todo:
        import anthropic  # only needed when there is something to translate

        client = anthropic.Anthropic()
        done = 0
        for start in range(0, len(todo), CHUNK):
            chunk = todo[start:start + CHUNK]
            lower = " ".join(chunk).lower()
            words = {en: zh for en, zh in glossary if en and zh and _appears(en, lower)}
            payload = {"glossary": words, "tips": [{"id": _key(t), "text": t} for t in chunk]}
            try:
                resp = client.beta.messages.create(
                    model=MODEL,
                    max_tokens=16000,
                    betas=["server-side-fallback-2026-07-01"],
                    fallbacks="default",  # if Claude declines, another model finishes the request
                    system=SYSTEM,
                    output_config={"effort": "low", "format": {"type": "json_schema", "schema": SCHEMA}},
                    messages=[{"role": "user", "content": json.dumps(payload, ensure_ascii=False)}],
                )
            except anthropic.RateLimitError as exc:
                log(f"translate: rate limited, the rest stays in English today ({exc})")
                break
            except anthropic.APIStatusError as exc:
                log(f"translate: API error {exc.status_code}: {exc.message}")
                continue
            except anthropic.APIConnectionError as exc:
                log(f"translate: connection error: {exc}")
                continue
            if resp.stop_reason != "end_turn":
                log(f"translate: stopped with {resp.stop_reason}; this chunk stays in English")
                continue
            text = next((b.text for b in resp.content if b.type == "text"), "")
            try:
                items = json.loads(text)["translations"]
            except (ValueError, KeyError) as exc:
                log(f"translate: unreadable answer ({exc})")
                continue
            ids = {_key(t) for t in chunk}
            for it in items:
                if it.get("id") in ids and it.get("zh", "").strip():
                    cache[it["id"]] = it["zh"].strip()
                    done += 1
        log(f"translate: {done} of {len(todo)} new tips translated with {MODEL}")
    # keep only what today's tips use, so the file does not grow forever
    keep = {_key(t) for t in texts}
    cache = {k: v for k, v in cache.items() if k in keep}
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    CACHE.write_text(json.dumps(cache, ensure_ascii=False, indent=0), encoding="utf-8")
    return {t: cache.get(_key(t)) for t in texts}
