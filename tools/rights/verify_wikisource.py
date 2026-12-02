"""Second source check: Hebrew Wikisource (he.wikisource.org).

Wikisource only hosts texts that are in the public domain or freely licensed;
its transcriptions are shared under CC BY-SA. For each song that Sefaria could
not place, search Wikisource for its lines, fetch the best pages and measure
word coverage. Matched lines are kept with the page link and its categories
(which usually name the poet and the genre) as evidence.

    python3 tools/rights/verify_wikisource.py   -> data/rights/wikisource.json
"""
import concurrent.futures as cf
import json
import os
import re
import sys
import urllib.parse

sys.path.insert(0, os.path.dirname(__file__))
import time
import urllib.request
import hashlib
from verify_sources import words, query_words, song_texts, ROOT, CACHE  # noqa: E402

_last = [0.0]


def _get(url):
    key = hashlib.sha1(url.encode()).hexdigest()
    path = os.path.join(CACHE, "ws-" + key + ".json")
    if os.path.exists(path):
        return json.load(open(path))
    for attempt in range(5):
        wait = 1.2 - (time.time() - _last[0])
        if wait > 0:
            time.sleep(wait)
        _last[0] = time.time()
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "song-rights-check/1.0 (research script)"})
            with urllib.request.urlopen(req, timeout=30) as r:
                out = json.loads(r.read().decode())
            json.dump(out, open(path, "w"))
            return out
        except urllib.error.HTTPError as e:
            if e.code == 429:
                time.sleep(20 * (attempt + 1))
                continue
            return {}
        except Exception:
            time.sleep(5)
    return {}

API = "https://he.wikisource.org/w/api.php"
OUT = os.path.join(ROOT, "data", "rights", "wikisource.json")


def ws_search(q):
    url = API + "?" + urllib.parse.urlencode(dict(action="query", list="search", srsearch=q, format="json", srlimit=5, srnamespace=0))
    d = _get(url)
    return [r["title"] for r in (d.get("query") or {}).get("search", [])]


def ws_page(title):
    url = API + "?" + urllib.parse.urlencode(dict(action="parse", page=title, prop="wikitext|categories", format="json", redirects=1))
    d = _get(url)
    p = d.get("parse")
    if not p:
        return None
    text = p["wikitext"]["*"]
    cats = [c["*"].replace("_", " ") for c in p.get("categories", [])]
    return dict(title=p["title"], text=text, categories=cats)


def clean_lines(wikitext):
    t = re.sub(r"<ref[^>]*>.*?</ref>", "", wikitext, flags=re.S)
    t = re.sub(r"\{\{[^{}]*\}\}", "", t)
    t = re.sub(r"\{\{[^{}]*\}\}", "", t)
    t = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", t)
    t = re.sub(r"<[^>]+>", " ", t)
    t = re.sub(r"'''|''|^[=:*#;]+|[=]+$", "", t, flags=re.M)
    return [re.sub(r"\s+", " ", l).strip() for l in t.split("\n") if re.search(r"[א-ת]", l)]


def check(sid, song):
    lines = song["lines"]
    sset = set(words(" ".join(lines)))
    if len(sset) < 5:
        return sid, None
    titles = []
    for i in (0, len(lines) // 2):
        if i < len(lines) and len(titles) < 3:
            q = " ".join(query_words(lines[i])[:6])
            if len(q.split()) >= 3:
                for t in ws_search(q):
                    if t not in titles:
                        titles.append(t)
    best = None
    for t in titles[:3]:
        page = ws_page(t)
        if not page:
            continue
        pl = clean_lines(page["text"])
        pw = set(words(" ".join(pl)))
        cov = len(sset & pw) / len(sset)
        if not best or cov > best["coverage"]:
            keep = [l for l in pl if (lambda w: w and len(w & sset) / len(w) >= 0.6)(set(words(l)))]
            best = dict(title=page["title"], url="https://he.wikisource.org/wiki/" + urllib.parse.quote(page["title"].replace(" ", "_")),
                        coverage=round(cov, 3), categories=page["categories"][:12], lines=keep,
                        license="CC BY-SA 4.0 (Wikisource transcription)")
    return sid, best


def main():
    matches = json.load(open(os.path.join(ROOT, "data", "rights", "matches.json"), encoding="utf-8"))
    songs = song_texts()
    todo = [(k, v) for k, v in songs.items()
            if (matches.get(k, {}).get("best") or {}).get("coverage", 0) < 0.85 and v["lines"]]
    print("checking", len(todo), flush=True)
    # book songs first, then the longest library songs
    todo.sort(key=lambda kv: (kv[1]["kind"] != "book", -len(" ".join(kv[1]["lines"]))))
    out = json.load(open(OUT, encoding="utf-8")) if os.path.exists(OUT) else {}
    for n, (sid, song) in enumerate(todo, 1):
        if sid in out:
            continue
        _, res = check(sid, song)
        out[sid] = res or {"coverage": 0}
        if n % 10 == 0:
            json.dump(out, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
            print(f"  {n}/{len(todo)}", flush=True)
    json.dump(out, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("found", sum(1 for r in out.values() if r.get("coverage", 0) >= 0.85), "strong matches of", len(todo))


if __name__ == "__main__":
    main()
