"""Helper: build a draft cities list from Wikipedia's "List of metro systems".

Fetches the article wikitext, parses the main table (handling rowspans),
deduplicates by city, and looks up each city article's coordinates via the
Wikipedia API. Writes cities.draft.json; cities.json is the curated copy that
build.py reads (names, ids, continents and any nudged centres are edited there).

Usage: python fetch_cities.py
"""
import json, os, re, sys, time
import requests

UA = {"User-Agent": "game-night-citymaps/1.0 (self-hosted hobby game)"}
HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, ".cache")
API = "https://en.wikipedia.org/w/api.php"


def cached_get(name, params):
    path = os.path.join(CACHE, name)
    if os.path.exists(path):
        return json.load(open(path))
    for attempt in range(6):
        r = requests.get(API, params=params, headers=UA, timeout=60)
        if r.status_code in (429, 503, 504):
            time.sleep(5 * 2 ** attempt)
            continue
        r.raise_for_status()
        break
    data = r.json()
    os.makedirs(CACHE, exist_ok=True)
    json.dump(data, open(path, "w"))
    time.sleep(1)
    return data


def strip_refs(s):
    s = re.sub(r"<ref[^>/]*/>", "", s)
    s = re.sub(r"<ref[^>]*>.*?</ref>", "", s, flags=re.S)
    return s


def link_target(cell):
    m = re.search(r"\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]", cell)
    if not m:
        return None, cell.strip()
    return m.group(1).strip(), (m.group(2) or m.group(1)).strip()


def country_of(cell):
    m = re.search(r"\{\{flag\|([^}|]+)", cell, flags=re.I)
    return m.group(1).strip() if m else cell.strip()


def parse_table(wikitext):
    start = wikitext.index('{| class="wikitable')
    end = wikitext.index("\n|}", start)
    body = wikitext[start:end]
    rows = re.split(r"\n\|-[^\n]*", body)[1:]
    pending = {}  # col -> [remaining, text]
    out = []
    for row in rows:
        cells = []
        for line in row.split("\n"):
            if line.startswith("|") and not line.startswith("|}"):
                cells.append(line[1:])
            elif cells:
                cells[-1] += "\n" + line
        if not cells:
            continue
        full, ci = [], 0
        col = 0
        while col < 3:
            if col in pending and pending[col][0] > 0:
                full.append(pending[col][1])
                pending[col][0] -= 1
            else:
                if ci >= len(cells):
                    break
                c = cells[ci]; ci += 1
                m = re.match(r'\s*rowspan\s*=\s*"?(\d+)"?\s*\|(.*)', c, flags=re.S)
                if m:
                    pending[col] = [int(m.group(1)) - 1, m.group(2)]
                    c = m.group(2)
                else:
                    m2 = re.match(r'\s*style="[^"]*"\s*\|(.*)', c, flags=re.S)
                    if m2:
                        c = m2.group(1)
                full.append(c)
            col += 1
        if len(full) < 3:
            continue
        sysname = link_target(strip_refs(full[0]))[1]
        city_title, city_text = link_target(strip_refs(full[1]))
        out.append({"system": sysname, "city_title": city_title, "city_text": city_text,
                    "country": country_of(strip_refs(full[2]))})
    return out


def main():
    d = cached_get("wiki-list-of-metro-systems.json",
                   {"action": "parse", "page": "List of metro systems", "prop": "wikitext",
                    "format": "json", "formatversion": "2"})
    rows = parse_table(d["parse"]["wikitext"])
    seen, cities = set(), []
    for r in rows:
        key = r["city_title"] or r["city_text"]
        if key in seen:
            for c in cities:
                if c["wiki"] == key:
                    c["systems"].append(r["system"])
            continue
        seen.add(key)
        cities.append({"wiki": key, "name": r["city_text"], "country": r["country"],
                       "systems": [r["system"]]})
    titles = [c["wiki"] for c in cities]
    coords = {}
    for i in range(0, len(titles), 50):
        batch = titles[i:i + 50]
        q = cached_get(f"wiki-coords-{i:03d}.json",
                       {"action": "query", "titles": "|".join(batch), "prop": "coordinates", "colimit": "max", "coprimary": "primary",
                        "redirects": "1", "format": "json", "formatversion": "2"})
        alias = {}
        for n in q["query"].get("normalized", []) + q["query"].get("redirects", []):
            alias[n["to"]] = alias.get(n["from"], n["from"])
        for p in q["query"]["pages"]:
            t = p["title"]; src = t
            while src in alias:
                src = alias[src]
            if "coordinates" in p:
                coords[src] = coords[t] = (p["coordinates"][0]["lat"], p["coordinates"][0]["lon"])
    for c in cities:
        ll = coords.get(c["wiki"])
        c["lat"], c["lon"] = (round(ll[0], 4), round(ll[1], 4)) if ll else (None, None)
    json.dump(cities, open(os.path.join(HERE, "cities.draft.json"), "w"), indent=1, ensure_ascii=False)
    print(len(rows), "systems,", len(cities), "cities,", sum(1 for c in cities if c["lat"] is None), "without coords")


if __name__ == "__main__":
    main()
