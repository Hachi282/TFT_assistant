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
import tftacademy  # noqa: E402
import translate  # noqa: E402
import wiki  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "build" / "site_data.json"
WIKI_CACHE = ROOT / "data" / "wiki_cache.json"     # last good copy, used when the wiki is down
UNLOCK_ZH = ROOT / "data" / "unlock_zh.json"       # Chinese unlock conditions (checked against the source)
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
        for kind in ("champion", "trait", "augments", "item"):  # English names, to match the wiki and TFT Academy
            dd["en_" + kind] = get_json(f"{DDRAGON}/cdn/{version}/data/en_US/tft-{kind}.json")["data"]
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


# ---------------------------------------------------------------------------
# champion traits, roles and unlock conditions (League of Legends Wiki)
# ---------------------------------------------------------------------------
ROLE_ZH = {"Attack": "物攻", "Magic": "魔攻", "Hybrid": "混合",
           "Tank": "坦克", "Fighter": "鬥士", "Caster": "法師", "Marksman": "射手",
           "Assassin": "刺客", "Specialist": "特殊"}


def _key(s):
    return re.sub(r"[^a-z0-9]", "", (s or "").lower())


def load_wiki(set_no):
    """Units and traits of one set. Falls back to the last good copy in data/ when the wiki fails."""
    try:
        units_txt, ut = wiki.fetch_module("Module:TFTUnitData/data")
        traits_txt, tt = wiki.fetch_module("Module:TFTTraitData/data")
        units = wiki.set_entries(wiki.parse_module(units_txt), set_no)
        traits = wiki.set_entries(wiki.parse_module(traits_txt), set_no)
        if len(units) < 30 or len(traits) < 10:
            raise ValueError(f"set {set_no}: only {len(units)} units, {len(traits)} traits")
        keep_u = ("tier", "origin", "class", "role", "unlockable")
        data = {"set": set_no, "updated": max(ut, tt),
                "units": {k: {f: v.get(f) for f in keep_u} for k, v in units.items()},
                "traits": {k: {"type": v.get("type"), "synergy": v.get("synergy"),
                               "levels": sorted(int(x) for x in (v.get("levels") or {}) if str(x).isdigit())}
                           for k, v in traits.items()}}
        WIKI_CACHE.parent.mkdir(exist_ok=True)
        WIKI_CACHE.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
        return data
    except Exception as exc:
        log("Wiki not available, using the saved copy:", exc)
        if WIKI_CACHE.exists():
            data = json.loads(WIKI_CACHE.read_text(encoding="utf-8"))
            if data.get("set") == set_no:
                return data
        return None


def link_wiki(wk, dd, champ_ids, names):
    """Wiki names -> Riot ids. Returns ({champion id: info}, {trait id: info})."""
    if not wk or not dd:
        return {}, {}
    en_champ = {i: dd["en_champion"][i]["name"] for i in champ_ids if i in dd.get("en_champion", {})}
    by_name = {}
    for i, n in en_champ.items():
        by_name.setdefault(_key(n), []).append(i)
    claimed = {}
    units = wk["units"]
    for w in units:  # 1) one id with exactly this English name
        c = by_name.get(_key(w), [])
        if len(c) == 1:
            claimed[w] = c[0]
    for w in units:  # 2) "Akali True Damage": name + version written in the id
        if w in claimed:
            continue
        words = w.split()
        for cut in range(len(words) - 1, 0, -1):
            rest = _key(" ".join(words[cut:]))
            c = [i for i in by_name.get(_key(" ".join(words[:cut])), [])
                 if rest in norm(i) and i not in claimed.values()]
            if len(c) == 1:
                claimed[w] = c[0]
                break
    for w in units:  # 3) two ids share the name and only one is left
        if w not in claimed:
            c = [i for i in by_name.get(_key(w), []) if i not in claimed.values()]
            if len(c) == 1:
                claimed[w] = c[0]
    missing = [w for w in units if w not in claimed]
    if missing:
        log("wiki units without a Riot id:", missing)

    trait_by_name = {}
    for i, t in dd.get("en_trait", {}).items():
        trait_by_name.setdefault(_key(t["name"]), []).append(i)
    trait_id = {}
    for w in wk["traits"]:
        c = [i for i in trait_by_name.get(_key(w), []) if re.search(rf"(?<!\d){wk['set']}(?!\d)", i)]
        if len(c) == 1:
            trait_id[w] = c[0]
    traits = {}
    for w, t in wk["traits"].items():
        if w not in trait_id:
            continue
        syn = t.get("synergy") or ""
        stars = [int(x) for x in re.findall(r"\((\d+)\{\{sl", syn)]
        kind = "unique" if "(Unique)" in syn else ("stars" if not t["levels"] and stars else "count")
        tid = trait_id[w]
        traits[tid] = {"name": names.trait(tid), "levels": t["levels"] or stars, "kind": kind,
                       "img": names._img(dd["trait"].get(tid))}

    unlock_zh = {}
    if UNLOCK_ZH.exists():
        u = json.loads(UNLOCK_ZH.read_text(encoding="utf-8"))
        if u.get("set") == wk["set"]:
            unlock_zh = u["unlock"]
    zh_trait = {_key(w): traits[i]["name"] for w, i in trait_id.items() if i in traits}
    zh_champ = {_key(w): names.champions([i])[i] for w, i in claimed.items()}

    def unlock_text(w, src):
        if not src:
            return None
        t = unlock_zh.get(w)
        if t and t["src"] == src:
            return t["zh"]
        log(f"unlock text of {w} has no up-to-date translation; showing English")
        s = re.sub(r"\{\{TFTt\|([^|}]+)[^}]*\}\}", lambda m: "「" + zh_trait.get(_key(m.group(1)), m.group(1)) + "」", src)
        s = re.sub(r"\{\{TFTc\|([^|}]+)[^}]*\}\}", lambda m: "「" + zh_champ.get(_key(m.group(1)), m.group(1)) + "」", s)
        return wiki.plain(s)

    champs = {}
    for w, i in claimed.items():
        u = units[w]
        tl = [trait_id[t] for t in (u.get("origin") or []) + (u.get("class") or []) if t and t in trait_id]
        role = u.get("role") or ""
        champs[i] = {"traits": tl,
                     "role": "".join(ROLE_ZH.get(x, x) for x in role.split()) or None,
                     "unlock": unlock_text(w, u.get("unlockable"))}
    return champs, traits


def opgg_comp(d, used_champs, used_items, used_traits):
    st = d.get("stat") or {}
    ds = st.get("deck") or st.get("label") or {}
    badges = {b["key"]: b["value"] for b in d.get("badge") or [] if isinstance(b, dict) and "key" in b}
    units = d.get("units") or []
    boards = {"final": {"level": len(units), "units": build_board(units, True)}}
    for stage in ("early", "middle"):
        if isinstance(d.get(stage), dict) and d[stage].get("units"):
            boards[stage] = {"level": int(d[stage].get("level") or 0) or None,
                             "units": build_board(d[stage]["units"], False)}
    for b in boards.values():
        for u in b["units"]:
            used_champs.add(u["c"])
            used_items.update(u["i"])
    traits = None  # None = work them out later from the champions' traits
    raw = d.get("traits")
    if isinstance(raw, list) and all(isinstance(t, dict) for t in raw):
        traits = []
        for t in raw:
            if (t.get("style") or 0) >= 1:
                used_traits.add(t["key"])
                traits.append({"t": t["key"], "n": t.get("numUnits"), "style": t["style"]})
        traits.sort(key=lambda t: (-t["style"], -(t["n"] or 0)))
    name = d.get("name") or {}
    return {
        "id": d["id"],
        "src": "opgg",
        "name": name.get("zh_TW") or None,      # filled from the English name later if missing
        "nameEn": name.get("en_US") or d["id"],
        "tier": st.get("opTier") or d.get("integratedTier"),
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
    }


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
    # OP.GG changed this format on 12/20 (traits became {name: count}, no boards for early/mid
    # stages, English names only). Both formats are read; a deck that still cannot be read is
    # skipped instead of stopping the whole update.
    comps = []
    for d in decks.get("data") or []:
        try:
            comps.append(opgg_comp(d, used_champs, used_items, used_traits))
        except Exception as exc:
            log(f"  OP.GG comp {d.get('id')} skipped: {exc!r}")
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

    # -- TFT Academy: expert comps and augment tiers -------------------------
    set_no = items_raw.get("set")
    pool = sorted(i for i in (dd or {}).get("champion", {})
                  if set_no and re.search(rf"(?<!\d){set_no}(?!\d)", i))
    # if TFT Academy cannot be read the job stops here and the site keeps yesterday's data
    tfta_guides, tfta_aug_lists = tftacademy.fetch(set_no)
    pool_norm = {norm(x) for x in pool}
    known = set(pool) | set(champ_ids)

    def is_champion(api):
        return bool(api) and (api in known or norm(api) in pool_norm)

    for g in tfta_guides:
        for key in ("finalComp", "earlyComp", "levelUpUnits", "altBuilds"):
            for u in g.get(key) or []:
                if is_champion(u.get("apiName")):
                    used_champs.add(u["apiName"])
                    used_items.update(i for i in (u.get("items") or []) if i)
        used_items.update(c.get("apiName") for c in g.get("carousel") or [] if c.get("apiName"))
    log(f"TFT Academy: {len(tfta_guides)} comps, {len(tfta_aug_lists)} augment lists")

    # -- sanity check: never publish broken data -----------------------------
    n_components = sum(1 for it in items_raw["data"] if it.get("category") == "component")
    if not comps:
        log("OP.GG gave no readable comps today; continuing with TFT Academy's")
    if len(champions) < 20 or n_components < 8:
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

    all_champs = sorted(used_champs | set(pool))
    champ_names = names.champions(all_champs)
    champ_info = {cid: names.champ_info(cid) for cid in all_champs}
    wk = load_wiki(set_no) if set_no else None
    wiki_champs, trait_info = link_wiki(wk, dd, pool, names)
    for cid, extra in wiki_champs.items():
        champ_info[cid].update(extra)
    # OP.GG sometimes uses a second id for the same unit (DA_SeraphineIndie19): share the info
    for cid in all_champs:
        if "traits" not in champ_info[cid]:
            twin = next((p for p in pool if norm(p) == norm(cid) and p in wiki_champs), None)
            if twin:
                champ_info[cid].update(wiki_champs[twin])
    log(f"wiki: {len(wiki_champs)} champions with traits, {len(trait_info)} traits"
        + (f" (wiki updated {wk['updated']})" if wk else " (no wiki data)"))
    for cid, ch in champions.items():
        ch["name"] = champ_names[cid]

    def trait_counts(units):
        """Active traits of a board: [{t, n, style}] like OP.GG (style 1-4 = bronze..prismatic)."""
        cnt, stars = {}, {}
        for cid, s in dict(units).items():  # each champion once
            for t in champ_info.get(cid, {}).get("traits") or []:
                cnt[t] = cnt.get(t, 0) + 1
                stars[t] = stars.get(t, 0) + (s or 1)
        out = []
        for t, n in cnt.items():
            ti = trait_info.get(t)
            if not ti:
                continue
            if ti["kind"] == "unique":
                style = 1   # one champion's own trait: listed after the shared traits
            else:
                value = stars[t] if ti["kind"] == "stars" else n
                reached = [lv for lv in ti["levels"] if lv <= value]
                if not reached:
                    continue
                style = min(len(reached), 4)
            out.append({"t": t, "n": n, "style": style})
            used_traits.add(t)
        return sorted(out, key=lambda x: (-x["style"], -x["n"]))

    # comp titles: English trait and champion names -> official Chinese names
    phrases = {}
    if dd:
        for cid in pool:
            en = dd["en_champion"].get(cid, {}).get("name")
            if en:
                phrases.setdefault(en.lower(), re.sub(r"（.*?）", "", champ_names.get(cid, en)))
        for tid, t in dd["en_trait"].items():
            if set_no and re.search(rf"(?<!\d){set_no}(?!\d)", tid) and t.get("name"):
                phrases[t["name"].lower()] = names.trait(tid)
        for aid, a in dd.get("en_augments", {}).items():  # hero augments in titles ("Lifeguard on Duty")
            zh = dd["augments"].get(aid, {}).get("name")
            if a.get("name") and zh and len(a["name"]) > 6:
                phrases.setdefault(a["name"].lower(), zh)

    def translate_title(title):
        out = title
        for en in sorted(phrases, key=len, reverse=True):
            out = re.sub(rf"(?i)(?<![A-Za-z]){re.escape(en)}(?![A-Za-z])", lambda m, z=phrases[en]: z, out)
        return out

    tfta_comps = tftacademy.normalize(tfta_guides, is_champion, translate_title, trait_counts)
    for c in comps:
        if not c["name"]:
            c["name"] = translate_title(c["nameEn"])
        if c["traits"] is None:
            c["traits"] = trait_counts([(u["c"], u["s"]) for u in c["boards"]["final"]["units"]])
    if len(tfta_comps) < 10:
        sys.exit(f"TFT Academy data looks broken: {len(tfta_comps)} comps — not updating")
    aug_expert = tftacademy.augment_tiers(tfta_aug_lists)

    # TFT Academy's tips -> plain Chinese (Claude, only new or changed tips; English if no API key)
    glossary = [(en, zh) for en, zh in phrases.items()]
    for iid, it in (dd or {}).get("en_item", {}).items():
        zh = dd["item"].get(iid, {}).get("name")
        en = it.get("name")
        if en and zh:
            glossary.append((en, zh))
            first = en.split()[0]
            if first.endswith("'s") and len(first) > 5:   # "Guinsoo's Rageblade" is often just "Guinsoo"
                glossary.append((first[:-2], zh))
    tips = [t["tip"] for c in tfta_comps for t in c["tips"]] + [c["augmentsTip"] for c in tfta_comps if c["augmentsTip"]]
    zh_tips = translate.translate_all(tips, glossary, log)
    for c in tfta_comps:
        for t in c["tips"]:
            t["zh"] = zh_tips.get(t["tip"])
        c["augmentsTipZh"] = zh_tips.get(c["augmentsTip"]) if c["augmentsTip"] else None
    trait_names = {t: names.trait(t) for t in used_traits}

    hdr = aug_raw["headers"]
    augments = []
    for row in aug_raw["rows"]:
        a = dict(zip(hdr, row))
        if not a.get("name"):
            continue
        augments.append({"id": a["apiName"], "name": a["name"], "tier": a.get("tier"),
                         "desc": clean_text(a.get("desc")),
                         "img": names.augment_img(a["apiName"]) or a.get("imageUrl"), "stats": None,
                         "expert": aug_expert.get(a["apiName"])})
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
            "wiki": wk["updated"] if wk else None,
            "tfta": max((c["updated"] or "" for c in tfta_comps), default=None),
        },
        "comps": comps + tfta_comps,
        "champions": champions,
        "champNames": champ_names,
        "champInfo": champ_info,
        "items": items_out,
        "components": [it["apiName"] for it in components],
        "itemBest": item_best,
        "traits": trait_names,
        "traitInfo": trait_info,
        "pool": pool,
        "augments": augments,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    log(f"wrote {OUT} ({OUT.stat().st_size // 1024} KB): {len(comps)} OP.GG + {len(tfta_comps)} TFT Academy comps, "
        f"{len(champions)} champions, {len(item_best)} items, {len(augments)} augments, failed {len(failed)}")


if __name__ == "__main__":
    main()
