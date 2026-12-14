"""Read champion and trait data from the League of Legends Wiki (CC BY-SA).

The wiki keeps TFT data in Lua modules (Module:TFTUnitData/data, Module:TFTTraitData/data).
This file downloads them through the MediaWiki API and turns the Lua tables into Python.
"""
import json
import re
import urllib.parse
import urllib.request

API = "https://wiki.leagueoflegends.com/en-us/api.php"
UA = "lab-tft-guide/1.0 (personal, non-commercial)"


def fetch_module(title, timeout=120):
    q = urllib.parse.urlencode({"action": "query", "prop": "revisions", "titles": title,
                                "rvprop": "content|timestamp", "rvslots": "main", "format": "json"})
    req = urllib.request.Request(f"{API}?{q}", headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        page = next(iter(json.loads(r.read().decode("utf-8"))["query"]["pages"].values()))
    rev = page["revisions"][0]
    return rev["slots"]["main"]["*"], rev["timestamp"]


class LuaParser:
    """Just enough Lua to read data tables: tables, strings, numbers, booleans, nil, comments."""

    def __init__(self, text):
        self.s = text
        self.i = 0

    def error(self, msg):
        raise ValueError(f"{msg} at {self.i}: {self.s[self.i:self.i + 60]!r}")

    def skip(self):
        s = self.s
        while self.i < len(s):
            c = s[self.i]
            if c in " \t\r\n,;":
                self.i += 1
            elif s.startswith("--[[", self.i):
                end = s.find("]]", self.i)
                self.i = len(s) if end < 0 else end + 2
            elif s.startswith("--", self.i):
                end = s.find("\n", self.i)
                self.i = len(s) if end < 0 else end + 1
            else:
                break

    def value(self):
        self.skip()
        s, c = self.s, self.s[self.i]
        if c == "{":
            return self.table()
        if c in "\"'":
            return self.string()
        if s.startswith("[[", self.i) or s.startswith("[=", self.i):
            return self.long_string()
        m = re.compile(r"-?\d+(\.\d+)?([eE][-+]?\d+)?").match(s, self.i)
        if m:
            self.i = m.end()
            return float(m.group()) if (m.group(1) or m.group(2)) else int(m.group())
        for word, val in (("true", True), ("false", False), ("nil", None)):
            if s.startswith(word, self.i):
                self.i += len(word)
                return val
        self.error("unexpected value")

    def string(self):
        q = self.s[self.i]
        self.i += 1
        out = []
        while True:
            c = self.s[self.i]
            if c == "\\":
                nxt = self.s[self.i + 1]
                out.append({"n": "\n", "t": "\t", "r": ""}.get(nxt, nxt))
                self.i += 2
            elif c == q:
                self.i += 1
                return "".join(out)
            else:
                out.append(c)
                self.i += 1

    def long_string(self):
        m = re.compile(r"\[(=*)\[").match(self.s, self.i)
        close = "]" + m.group(1) + "]"
        end = self.s.find(close, m.end())
        self.i = end + len(close)
        return self.s[m.end():end]

    def table(self):
        self.i += 1
        out, pos = {}, 1
        while True:
            self.skip()
            if self.s[self.i] == "}":
                self.i += 1
                break
            if self.s[self.i] == "[" and not self.s.startswith("[[", self.i):
                self.i += 1
                key = self.value()
                self.skip()
                if self.s[self.i] != "]":
                    self.error("expected ]")
                self.i += 1
                self.skip()
                if self.s[self.i] != "=":
                    self.error("expected =")
                self.i += 1
                out[key] = self.value()
                continue
            m = re.compile(r"[A-Za-z_]\w*\s*=(?!=)").match(self.s, self.i)
            if m:
                key = m.group().rstrip("= \t")
                self.i = m.end()
                out[key] = self.value()
                continue
            out[pos] = self.value()
            pos += 1
        if out and all(isinstance(k, int) for k in out) and sorted(out) == list(range(1, len(out) + 1)):
            return [out[k] for k in range(1, len(out) + 1)]
        return out


def parse_module(text):
    start = text.find("return")
    p = LuaParser(text[start + len("return"):] if start >= 0 else text)
    return p.value()


def set_entries(table, set_no):
    """{name: entry} for one set number (keys can be 19 or 19.0)."""
    out = {}
    for name, by_set in table.items():
        if not isinstance(by_set, dict):
            continue
        for k, v in by_set.items():
            if isinstance(k, (int, float)) and float(k) == float(set_no) and isinstance(v, dict):
                out[name] = v
    return out


_TEMPLATE = re.compile(r"\{\{([^{}]*)\}\}")


def plain(text):
    """Wiki markup -> plain text: {{TFTt|K/DA|set=19}} -> K/DA, {{ap|1|2|3}} -> 1/2/3, '''b''' -> b."""
    if not text:
        return ""
    prev = None
    while prev != text:  # templates can be nested: resolve innermost first
        prev = text
        text = _TEMPLATE.sub(_template, text)
    text = re.sub(r"<br\s*/?>", "\n", text)
    text = re.sub(r"<[^>]+>", "", text)
    text = text.replace("'''", "").replace("''", "")
    text = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", text)
    return re.sub(r"[ \t]+", " ", text).strip()


def _template(m):
    parts = [p for p in m.group(1).split("|")]
    name = parts[0].strip().lower()
    args = [p for p in parts[1:] if "=" not in p]
    if name == "ap":
        return "/".join(a.strip() for a in args)
    if name == "sl":  # star icon; the number is already written next to it ("{{sl|2}}2-star")
        return ""
    if name in ("sbc",):
        return args[0] if args else ""
    if name in ("tftt", "tftu", "tfti", "tfta", "tiptft", "as", "tip", "ai", "ii", "ci"):
        return (args[-1] if name in ("tiptft",) and len(args) > 1 else args[0]).strip() if args else ""
    return args[-1].strip() if args else ""
