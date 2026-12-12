"""Fetch today's TFT data from OP.GG and write build/site_data.json.

Run:  python scripts/build_data.py
If the data looks broken (too few comps or champions) the script stops with an
error and writes nothing, so the website keeps showing the last good data.
"""
import datetime
import html
import json
import os
import pathlib
import re
import sys
import urllib.request

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from opgg import Opgg, OpggError  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "build" / "site_data.json"
DDRAGON = "https://ddragon.leagueoflegends.com"

# TFT uses a few champion keys that differ from League of Legends keys.
LOL_KEY_ALIAS = {"Wukong": "MonkeyKing", "RenataGlasc": "Renata"}
ITEM_CATEGORIES_FOR_LOOKUP = ("core", "emblem", "artifact")


def log(*a):
    print(*a, flush=True)


def clean_text(s):
    if not s:
        return ""
    s = re.sub(r"<br\s*/?>", "\n", s)
    s = re.sub(r"<[^>]+>", "", s)
    s = html.unescape(s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def strip_set(api):
    """DA_Jhin19 -> Jhin, DA_19_Ahri -> Ahri, DA_Akali_TrueDamage19 -> Akali_TrueDamage."""
    s = re.sub(r"^(DA_|TFT\d*_)", "", api)
    s = re.sub(r"^\d+_", "", s)
    return re.sub(r"\d+", "", s)


def spaced(word):
    # TrueDamage -> True Damage, but RnB stays RnB
    return re.sub(r"(?<=[a-z]{2})(?=[A-Z][a-z])", " ", word).replace("RnB", "R&B")


# ---------------------------------------------------------------------------
# names and pictures
# ---------------------------------------------------------------------------
def get_json(url, timeout=90):
    req = urllib.request.Request(url, headers={"User-Agent": "lab-tft-guide/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def fetch_ddragon():
    """Riot's official static data: zh_TW names, champion costs and pictures."""
    try:
        version = get_json(f"{DDRAGON}/api/versions.json")[0]
        dd = {"version": version, "img": f"{DDRAGON}/cdn/{version}/img/"}
        for kind in ("champion", "item", "trait", "augments"):
            dd[kind] = get_json(f"{DDRAGON}/cdn/{version}/data/zh_TW/tft-{kind}.json")["data"]
        return dd
    except Exception as exc:  # optional: names fall back to OP.GG / LoL names, no pictures
        log("Data Dragon not available:", exc)
        return None


def norm(api):
    """DA_Seraphine19_Indie and DA_SeraphineIndie19 -> seraphineindie (OP.GG uses both)."""
    return strip_set(api).replace("_", "").lower()


class Names:
    def __init__(self, lol_rows, items_zh, dd):
        self.lol = {k: n for _, k, n in lol_rows}
        self.items = {i["apiName"]: i for i in items_zh}
        self.dd = dd or {"champion": {}, "item": {}, "trait": {}, "augments": {}, "img": ""}
        self.dd_champ_norm = {norm(k): v for k, v in self.dd["champion"].items()}
        # trait labels, official names first, then emblem items ("古典樂徽章" -> 古典樂)
        self.trait_label = {norm(k): v["name"] for k, v in self.dd["trait"].items() if v.get("name")}
        for api, it in self.items.items():
            m = re.match(r"^(?:DA_|TFT\d*_)([A-Za-z]+)\d*_(Emblem|PrismaticQuestItem)$", api)
            label = re.sub(r"(徽章|稜鏡任務)$", "", it.get("name") or "").strip()
            if m and label:
                self.trait_label.setdefault(m.group(1).lower(), label)

    # -- pictures ----------------------------------------------------------
    def _img(self, entry, key="full"):
        if not entry or not self.dd.get("img"):
            return None
        im = entry.get("image") or {}
        name = im.get(key) or im.get("full")
        return f"{self.dd['img']}{im.get('group', '')}/{name}" if name else None

    def dd_champ(self, api):
        return self.dd["champion"].get(api) or self.dd_champ_norm.get(norm(api))

    def champ_info(self, api):
        c = self.dd_champ(api)
        return {"cost": c.get("tier") if c else None, "img": self._img(c, "icon")}

    def item_img(self, api):
        return self._img(self.dd["item"].get(api))

    def augment_img(self, api):
        return self._img(self.dd["augments"].get(api))

    # -- names -------------------------------------------------------------
    def trait(self, api):
        t = self.dd["trait"].get(api)
        if t and t.get("name"):
            return t["name"]
        key = strip_set(api)
        m = re.match(r"^([A-Za-z]+)_(\w*?)(Unique)?Trait$", key)
        if m:  # one champion's own trait, e.g. Garen_UniqueTrait
            extra = f" {m.group(2)}" if m.group(2) else ""
            return f"{self._base_champion(m.group(1))}{extra}（專屬）"
        return self.trait_label.get(norm(api)) or spaced(key)

    def _variant_label(self, variant):
        v = variant.lower()
        for k, label in self.trait_label.items():
            if k == v or k.endswith(v + "trait"):
                return label
        return spaced(variant)

    def _base_champion(self, api):
        c = self.dd_champ(api)
        if c and c.get("name"):
            return c["name"]
        main = strip_set(api).partition("_")[0]
        name = self.lol.get(LOL_KEY_ALIAS.get(main, main))
        if not name:
            for lol_key in sorted(self.lol, key=len, reverse=True):  # AkaliKDA -> Akali
                if len(lol_key) >= 4 and main.startswith(lol_key):
                    return self.lol[lol_key]
        return name or spaced(main)

    def champions(self, ids):
        """Names for all ids. Different units sharing one name (K/DA Akali, True Damage Akali)
        get their version added: 阿卡莉（K/DA）."""
        names = {i: self._base_champion(i) for i in ids}
        groups = {}
        for i in ids:
            groups.setdefault(names[i], []).append(i)
        official = {norm(k) for k in self.dd["champion"]}
        for group in groups.values():
            keys = {norm(i) for i in group}
            if len(keys) < 2:
                continue
            # only one of them is in Riot's champion list (Seraphine): that one keeps the plain
            # name and the other forms get a label. Several official ones (Akali): label them all.
            plain = keys & official if len(keys & official) == 1 else set()
            lol_prefix = [k.lower() for k in self.lol if all(x.startswith(k.lower()) for x in keys)]
            prefix = max(lol_prefix, key=len) if lol_prefix else os.path.commonprefix(sorted(keys))
            for i in group:
                if norm(i) in plain:
                    continue
                original = strip_set(i).replace("_", "")
                variant = original[len(prefix):]
                if variant:
                    names[i] = f"{names[i]}（{self._variant_label(variant)}）"
        return names

    def item(self, api):
        d = self.dd["item"].get(api)
        if d and d.get("name"):
            return d["name"]
        it = self.items.get(api)
        if it and it.get("name"):
            return it["name"]
        return spaced(strip_set(api))


def pct(x):
    return None if x is None else round(x, 4)


def build_board(units, final):
    out = []
    for u in units:
        cid = u.get("key") if final else u.get("characterId")
        cell = u.get("cell") or {}
        out.append({
            "c": cid,
            "s": u.get("tier") if final else None,
            "i": [i for i in (u.get("items") or []) if i],
            "x": cell.get("x"),
            "y": cell.get("y"),
            "core": bool(u.get("isCore")) if final else False,
            "p": u.get("priority") if final else None,
        })
    return out


def main():
    op = Opgg()
    tools = op.list_tools()
    champ_ids = tools["tft_get_champion_item_build"]["inputSchema"]["properties"]["champion_id"]["enum"]
    item_ids = tools["tft_list_champions_for_item"]["inputSchema"]["properties"]["item_id"]["enum"]
    log(f"tools ok: {len(champ_ids)} champions, {len(item_ids)} items")

    decks = op.call("tft_list_meta_decks")
    items_raw = op.call("tft_list_item_combinations", lang="zh_TW")
    aug_raw = op.call("tft_list_augments", lang="zh_TW")
    lol = op.read_resource("file:///lol/champion_metadata/zh_TW")["rows"]
    dd = fetch_ddragon()
    names = Names(lol, items_raw["data"], dd)
    log(f"decks {len(decks['data'])}, items {len(items_raw['data'])}, augments {len(aug_raw['rows'])}")

    used_champs, used_items, used_traits = set(), set(), set()

    # -- comps ------------------------------------------------------------
    comps = []
    for d in decks["data"]:
        st = d.get("stat") or {}
        ds = st.get("deck") or {}
        badges = {b["key"]: b["value"] for b in d.get("badge", [])}
        boards = {"final": {"level": len(d["units"]), "units": build_board(d["units"], True)}}
        for stage in ("early", "middle"):
            if d.get(stage) and d[stage].get("units"):
                boards[stage] = {"level": int(d[stage].get("level") or 0) or None,
                                 "units": build_board(d[stage]["units"], False)}
        for b in boards.values():
            for u in b["units"]:
                used_champs.add(u["c"])
                used_items.update(u["i"])
        traits = []
        for t in d.get("traits", []):
            if t.get("style", 0) >= 1:
                used_traits.add(t["key"])
                traits.append({"t": t["key"], "n": t["numUnits"], "style": t["style"]})
        traits.sort(key=lambda t: (-t["style"], -t["n"]))
        name = d.get("name") or {}
        comps.append({
            "id": d["id"],
            "name": name.get("zh_TW") or name.get("en_US") or d["id"],
            "tier": st.get("opTier"),
            "score": round(st.get("opScore") or 0, 3),
            "avg": ds.get("avgPlacement"),
            "top4": pct(ds.get("top4Rate")),
            "win": pct(ds.get("winRate")),
            "pick": pct(ds.get("pickRate")),
            "games": ds.get("compsCount"),
            "cost": d.get("cost"),
            "difficulty": badges.get("difficulty"),
            "reroll": badges.get("reroll"),
            "traits": traits,
            "boards": boards,
        })
    tier_rank = {"OP": 0, "S": 1, "A": 2, "B": 3, "C": 4}
    comps.sort(key=lambda c: (tier_rank.get(c["tier"], 9), c["avg"] or 9))

    # -- item builds per champion -------------------------------------------
    champions = {}
    failed = []
    for n, cid in enumerate(champ_ids, 1):
        try:
            rows = op.call("tft_get_champion_item_build", champion_id=cid)["data"]
        except (OpggError, Exception) as exc:  # one champion failing is not fatal
            failed.append(cid)
            log(f"  build {cid} failed: {exc}")
            continue
        if not rows:
            continue
        total = rows[0].get("totalChampionCount") or 0
        if not total:
            continue
        rows.sort(key=lambda r: -r["itemCount"])
        min_common = max(100, total * 0.002)
        min_best = max(300, total * 0.01)
        common = [r for r in rows if r["itemCount"] >= min_common][:12]
        best = sorted((r for r in rows if r["itemCount"] >= min_best), key=lambda r: r["avgPlacement"])[:6]
        keep, seen = [], set()
        for r in common + best:
            key = tuple(r["itemNames"])
            if key in seen:
                continue
            seen.add(key)
            used_items.update(r["itemNames"])
            keep.append([r["itemNames"], r["itemCount"], r["avgPlacement"], pct(r["top4Rate"]), pct(r["winRate"])])
        champions[cid] = {"games": total, "builds": keep}
        used_champs.add(cid)
        if n % 20 == 0:
            log(f"  builds {n}/{len(champ_ids)}")

    # -- best champions per item ---------------------------------------------
    item_cat = {i["apiName"]: i.get("category") for i in items_raw["data"]}
    item_best = {}
    for iid in item_ids:
        if item_cat.get(iid) not in ITEM_CATEGORIES_FOR_LOOKUP:
            continue
        try:
            rows = op.call("tft_list_champions_for_item", item_id=iid)
        except (OpggError, Exception) as exc:
            failed.append(iid)
            log(f"  item {iid} failed: {exc}")
            continue
        rows = rows if isinstance(rows, list) else rows.get("data", [])
        rows = [r for r in rows if r.get("totalCount", 0) >= 200]
        rows.sort(key=lambda r: -r["totalCount"])
        if rows:
            item_best[iid] = [[r["characterId"], r["totalCount"], r["avgPlacement"], pct(r["top4Rate"])]
                              for r in rows[:12]]
            used_champs.update(r["characterId"] for r in rows[:12])
            used_items.add(iid)

    # -- sanity check: never publish broken data -----------------------------
    n_components = sum(1 for it in items_raw["data"] if it.get("category") == "component")
    if len(comps) < 3 or len(champions) < 20 or n_components < 8:
        sys.exit(f"data looks broken: {len(comps)} comps, {len(champions)} champions, "
                 f"{n_components} components — not updating")

    # -- name tables ----------------------------------------------------------
    # basic components, in the order players know them
    comp_order = ["BFSword", "RecurveBow", "NeedlesslyLargeRod", "TearOfTheGoddess", "ChainVest",
                  "NegatronCloak", "GiantsBelt", "SparringGloves", "Spatula", "FryingPan"]
    components = [it for it in items_raw["data"] if it.get("category") == "component"]
    components.sort(key=lambda it: next((n for n, k in enumerate(comp_order) if it["apiName"].endswith(k)), 99))
    comp_id_by_name = {it["name"]: it["apiName"] for it in components}

    items_out = {}
    for it in items_raw["data"]:
        api = it["apiName"]
        if api in used_items or it.get("category") in ITEM_CATEGORIES_FOR_LOOKUP:
            recipe = it.get("composition") or []
            parts = [comp_id_by_name.get(p) for p in recipe]
            items_out[api] = {"name": names.item(api), "cat": it.get("category"), "img": names.item_img(api),
                              "desc": clean_text(it.get("desc")), "recipe": recipe,
                              # component ids, only when the item can be built from two components
                              "parts": parts if len(parts) == 2 and all(parts) else []}
    for api in used_items:
        items_out.setdefault(api, {"name": names.item(api), "cat": None, "img": names.item_img(api),
                                   "desc": "", "recipe": [], "parts": []})
    for it in components:
        items_out[it["apiName"]] = {"name": names.item(it["apiName"]), "cat": "component",
                                    "img": names.item_img(it["apiName"]),
                                    "desc": clean_text(it.get("desc")), "recipe": [], "parts": []}

    champ_names = names.champions(sorted(used_champs))
    champ_info = {cid: names.champ_info(cid) for cid in used_champs}
    for cid, ch in champions.items():
        ch["name"] = champ_names[cid]
    trait_names = {t: names.trait(t) for t in used_traits}

    hdr = aug_raw["headers"]
    augments = []
    for row in aug_raw["rows"]:
        a = dict(zip(hdr, row))
        if not a.get("name"):
            continue
        augments.append({"id": a["apiName"], "name": a["name"], "tier": a.get("tier"),
                         "desc": clean_text(a.get("desc")),
                         "img": names.augment_img(a["apiName"]) or a.get("imageUrl"), "stats": None})
    tier_order = {"prism": 0, "gold": 1, "silver": 2}
    augments.sort(key=lambda a: (tier_order.get(a["tier"], 9), a["name"]))

    meta = decks.get("metadata") or {}
    data = {
        "meta": {
            "set": items_raw.get("set"),
            "version": items_raw.get("version"),
            "games": meta.get("gameStatCounts"),
            "statTime": meta.get("gameStatDateTime"),
            "fetched": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
            "failed": failed,
            "ddragon": dd["version"] if dd else None,
        },
        "comps": comps,
        "champions": champions,
        "champNames": champ_names,
        "champInfo": champ_info,
        "items": items_out,
        "components": [it["apiName"] for it in components],
        "itemBest": item_best,
        "traits": trait_names,
        "augments": augments,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    log(f"wrote {OUT} ({OUT.stat().st_size // 1024} KB): {len(comps)} comps, "
        f"{len(champions)} champions, {len(item_best)} items, {len(augments)} augments, failed {len(failed)}")


if __name__ == "__main__":
    main()
