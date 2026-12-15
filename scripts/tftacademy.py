"""Comps and augment tiers from TFT Academy (tftacademy.com), made by TFT players Frodan and Dishsoap.

Their pages load this data from their own site (/api/tierlist/...). It is expert opinion, not
win rates. Their terms of use do not forbid reading it; this site is private (password,
single user) and links every comp back to its TFT Academy page. Nothing from TFT Academy is
stored in the public repository: it only goes into the encrypted site data.
"""
import json
import re
import time
import urllib.request

BASE = "https://tftacademy.com"
UA = "lab-tft-guide/1.0 (private, single user)"
STYLE_ZH = {"Fast 8": "速 8", "Fast 9": "速 9"}
DIFFICULTY_ZH = {"EASY": "簡單", "MEDIUM": "中等", "HARD": "困難"}


def _get(path, tries=3):
    for n in range(tries):
        try:
            req = urllib.request.Request(BASE + path, headers={"User-Agent": UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception:
            if n == tries - 1:
                raise
            time.sleep(5 * (n + 1))


def fetch(set_no):
    comps = _get(f"/api/tierlist/comps?set={set_no}")["guides"]
    augs = _get(f"/api/tierlist/augments?set={set_no}")["augments_tierlists"]
    return comps, augs


def style_zh(style):
    if not style:
        return None
    m = re.match(r"(\d)-Cost Reroll", style)
    if m:
        return f"{m.group(1)} 費 Reroll"
    for en, zh in STYLE_ZH.items():
        if en in style:
            return zh
    return style


def _unit(u, final):
    idx = u.get("boardIndex")
    x = y = None
    if final and isinstance(idx, int) and 0 <= idx < 28:
        row, col = divmod(idx, 7)      # row 0 is the front row
        x, y = col + 1, 4 - row       # same coordinates as the OP.GG boards (y = 4 is the front)
    return {"c": u.get("apiName"), "s": u.get("stars"), "i": [i for i in (u.get("items") or []) if i],
            "x": x, "y": y, "core": False, "p": None}


def normalize(guides, is_champion, translate_title, trait_counts):
    """TFT Academy guides -> comps in the same shape as the OP.GG comps (plus a few extra fields)."""
    out = []
    for g in guides:
        if not g.get("isPublic", True):
            continue
        main = (g.get("mainChampion") or {}).get("apiName")
        final = [_unit(u, True) for u in g.get("finalComp") or [] if is_champion(u.get("apiName"))]
        early = [_unit(u, False) for u in g.get("earlyComp") or [] if is_champion(u.get("apiName"))]
        for u in final:
            if u["c"] == main:
                u["core"], u["p"] = True, 1
            elif len(u["i"]) >= 2:
                u["core"], u["p"] = True, 2
        if not final:
            continue
        boards = {"final": {"level": len(final), "units": final}}
        if early:
            boards["early"] = {"level": None, "units": early}
        slug = g.get("compSlug") or g.get("id")
        title = g.get("metaTitle") or g.get("title") or slug
        style = g.get("style") or ""
        out.append({
            "id": "tfta-" + str(g.get("id") or slug),
            "src": "tfta",
            "name": translate_title(title),
            "nameEn": title,
            "tier": g.get("tier") or "",
            "style": style_zh(style),
            "reroll": "Reroll" in style,
            "difficulty": DIFFICULTY_ZH.get(g.get("difficulty"), g.get("difficulty")),
            "main": main,
            "url": f"{BASE}/tierlist/comps/{slug}",
            "carousel": [c.get("apiName") for c in g.get("carousel") or [] if c.get("apiName")],
            "augments": [a.get("apiName") for a in g.get("augments") or [] if a.get("apiName") and not a.get("disabled")],
            "tips": [{"stage": t.get("stage"), "tip": t.get("tip")} for t in g.get("tips") or [] if t.get("tip")],
            "augmentsTip": g.get("augmentsTip") or None,
            "levelUp": [u.get("apiName") for u in g.get("levelUpUnits") or [] if is_champion(u.get("apiName"))],
            "updated": g.get("updated"),
            "traits": trait_counts([(u["c"], u["s"]) for u in final]),
            "boards": boards,
        })
    order = {"S": 0, "A": 1, "B": 2, "C": 3, "X": 4}
    out.sort(key=lambda c: (order.get(c["tier"], 9), not c["reroll"]))
    return out


def augment_tiers(lists):
    """{augment id: {"2-1": "S", "3-2": "A", "4-2": "B", "All": "A"}}"""
    tiers = {}
    for lst in lists:
        stage = lst.get("stage")
        for tier, ids in (lst.get("tier") or {}).items():
            for aid in ids or []:
                tiers.setdefault(aid, {})[stage] = tier
    return tiers
