"""Find an independent, licensed source for every song's words.

For each song we search Sefaria (sefaria.org) for its lines, fetch the
best-matching sections in every Hebrew edition the search returns, and measure
how much of the song's wording appears there. Each Sefaria edition reports
its own license, which we record alongside the match. We also look for an
English translation of the matched verses under a license that allows
republishing.

    python3 tools/rights/verify_sources.py           -> data/rights/matches.json

Network results are cached in .cache/sefaria/ so re-runs are fast.
Inputs (read only, never published): data/book-text.json and the local
reference snapshot in vendor-local/zemirotdb/ (or data/zemirotdb/ before the move).
"""
import concurrent.futures as cf
import glob
import hashlib
import json
import os
import re
import sys
import time
import unicodedata
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CACHE = os.path.join(ROOT, ".cache", "sefaria")
OUT = os.path.join(ROOT, "data", "rights", "matches.json")
API = "https://www.sefaria.org"
# Licenses that allow republishing on a public website (with attribution where required).
ALLOWED = {"Public Domain": 0, "CC0": 1, "CC-BY": 2, "CC-BY-SA": 3}
UA = "zemirots-rights-check/1.0"
# Sefaria top-level categories whose texts are traditional (ancient to early-modern) sources
TRADITIONAL = {"Tanakh", "Liturgy", "Talmud", "Mishnah", "Midrash", "Tosefta", "Kabbalah", "Halakhah",
               "Chasidut", "Musar", "Jewish Thought", "Commentary"}

os.makedirs(CACHE, exist_ok=True)


def _get(url, body=None):
    key = hashlib.sha1((url + json.dumps(body or {}, sort_keys=True)).encode()).hexdigest()
    path = os.path.join(CACHE, key + ".json")
    if os.path.exists(path):
        return json.load(open(path))
    for attempt in range(4):
        try:
            data = json.dumps(body).encode() if body is not None else None
            req = urllib.request.Request(url, data=data, headers={"User-Agent": UA, "Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=40) as r:
                out = json.loads(r.read().decode())
            json.dump(out, open(path, "w"))
            return out
        except urllib.error.HTTPError as e:
            if e.code == 429:
                time.sleep(10 + attempt * 10)
                continue
            if e.code in (400, 404):
                json.dump({"_error": e.code}, open(path, "w"))
                return {"_error": e.code}
            time.sleep(2 + attempt * 3)
        except Exception:
            time.sleep(2 + attempt * 3)
    return {"_error": "network"}


FINALS = str.maketrans("ךםןףץ", "כמנפצ")


def _names(s):
    """Spell the divine names the same way everywhere (input has no vowels)."""
    s = re.sub(r"א\s*[-–־]\s*ל", "אל", s)                    # אֱ-לֹהִים written with a hyphen
    s = re.sub(r"אלק(?=ים|ינו|יך|יכם|יהם|י\b)", "אלה", s)    # אלקים spelled with ק
    return s


def bare(s):
    s = unicodedata.normalize("NFD", s or "")
    s = re.sub(r"[֑-ׇ]", "", s)
    s = _names(s)
    s = re.sub(r"<[^>]+>", " ", s)
    s = s.translate(FINALS)
    s = re.sub(r"יהוה|ה'|ה׳|השם|יי", " יהוה ", s)
    return s


def words(s):
    return [w for w in re.split(r"[^א-ת]+", bare(s)) if len(w) >= 2]


def query_words(s):
    """Words as written (finals kept), for search queries."""
    s = unicodedata.normalize("NFD", s or "")
    s = re.sub(r"[\u0591-\u05C7]", "", s)
    s = _names(s)
    s = re.sub(r"(?<![\u05D0-\u05EA])(ה'|ה׳|יי)(?![\u05D0-\u05EA])", "יהוה", s)
    return [w for w in re.split(r"[^\u05D0-\u05EA]+", s) if len(w) >= 2]


def flat(x):
    if isinstance(x, list):
        out = []
        for i in x:
            out += flat(i)
        return out
    return [x] if isinstance(x, str) else []


def section_of(ref):
    if re.search(r":\d+[ab]?(-\d+)?$", ref):
        return re.sub(r":\d+[ab]?(-\d+)?$", "", ref)
    return re.sub(r" \d+[ab]?(-\d+)?$", "", ref)


def search(q, size=10):
    body = {"query": q, "type": "text", "field": "naive_lemmatizer", "size": size, "slop": 10, "source_proj": True}
    d = _get(API + "/api/search-wrapper", body)
    return [h.get("_source", {}) for h in (d.get("hits", {}) or {}).get("hits", [])]


def fetch_section(ref, version_title, lang="hebrew"):
    v = urllib.parse.quote(f"{lang}|{version_title}", safe="")
    url = f"{API}/api/v3/texts/{urllib.parse.quote(ref)}?version={v}&return_format=text_only"
    d = _get(url)
    if d.get("_error") or not d.get("versions"):
        return None
    ver = d["versions"][0]
    segs = ver.get("text")
    segs = [s if isinstance(s, str) else " ".join(flat(s)) for s in (segs if isinstance(segs, list) else [segs])]
    return dict(ref=d.get("ref", ref), indexTitle=d.get("indexTitle"), categories=d.get("categories"),
                versionTitle=ver.get("versionTitle"), license=ver.get("license") or "unknown",
                versionSource=ver.get("versionSource") or "", segments=segs)


def index_versions(index_title):
    d = _get(f"{API}/api/texts/versions/{urllib.parse.quote(index_title)}")
    return d if isinstance(d, list) else []


def song_texts():
    """id -> list of Hebrew lines (internal use only, for searching)."""
    out = {}
    book = json.load(open(os.path.join(ROOT, "local", "book-text.json"), encoding="utf-8"))
    for sid, stanzas in book.items():
        out[sid] = dict(kind="book", lines=[l["he"] for st in stanzas for l in st if l.get("he") and not l.get("note")],
                        latin=[l["text"] for st in stanzas for l in st if l.get("text")])
    base = None
    for cand in ("vendor-local/zemirotdb", "data/zemirotdb"):
        if os.path.isdir(os.path.join(ROOT, cand)):
            base = os.path.join(ROOT, cand)
            break
    index = json.load(open(os.path.join(ROOT, "assets", "db", "index.json"), encoding="utf-8"))
    lib_ids = {s["id"] for s in index["songs"] if s["k"] == "lib"}
    for f in glob.glob(os.path.join(base, "songs", "*.json")) + glob.glob(os.path.join(base, "baqashot", "songs", "*.json")):
        d = json.load(open(f, encoding="utf-8"))
        sid = f"z{d['id']}"
        if sid not in lib_ids:
            continue
        text = d.get("vocalizedHe") or d.get("hebrew") or ""
        out[sid] = dict(kind="lib", lines=[l.strip() for l in text.split("\n") if l.strip() and re.search(r"[א-ת]", l)],
                        latin=[], language=d.get("language"))
    return out


def best_match(sid, song):
    lines = song["lines"]
    sw = words(" ".join(lines))
    sset = set(sw)
    if not sset:
        return dict(id=sid, songWords=0)
    queries = []
    picks = sorted(set([0, len(lines) // 4, len(lines) // 2, (3 * len(lines)) // 4, len(lines) - 1]))
    for i in picks:
        if 0 <= i < len(lines):
            q = " ".join(query_words(lines[i])[:9])
            if len(q.split()) >= 3 and q not in queries:
                queries.append(q)
    hits = []
    for q in queries[:5]:
        hits += [h for h in search(q) if h.get("lang") == "he"]
    seen, cands = set(), []
    for h in hits:
        sec = section_of(h.get("ref", ""))
        key = (sec, h.get("version"))
        if not sec or key in seen:
            continue
        seen.add(key)
        cands.append(key)
    results, union_words = [], []
    for sec, vt in cands[:12]:
        doc = fetch_section(sec, vt)
        if not doc:
            continue
        seg_words = [set(words(s)) for s in doc["segments"]]
        allw = set().union(*seg_words) if seg_words else set()
        cov = len(sset & allw) / len(sset)
        covered = [i for i, w in enumerate(seg_words) if w and len(w & sset) / len(w) >= 0.5]
        union_words.append((doc["categories"] or [""])[0] in TRADITIONAL and cov >= 0.15 and (sset & allw))
        results.append(dict(ref=doc["ref"], indexTitle=doc["indexTitle"], categories=doc["categories"],
                            versionTitle=doc["versionTitle"], license=doc["license"], versionSource=doc["versionSource"],
                            coverage=round(cov, 3), segments=covered, nsegs=len(doc["segments"])))
    results_unsorted = list(results)
    results.sort(key=lambda r: (-r["coverage"], ALLOWED.get(r["license"], 9)))
    best = results[0] if results else None
    allowed = [r for r in results if r["license"] in ALLOWED and r["coverage"] >= 0.85]
    allowed.sort(key=lambda r: (-r["coverage"], ALLOWED[r["license"]]))
    union = set().union(*[w for w in union_words if w]) if any(union_words) else set()
    rec = dict(id=sid, songWords=len(sset), best=best, bestAllowed=allowed[0] if allowed else None,
               candidates=results[:6], unionCoverage=round(len(union) / len(sset), 3),
               unionRefs=[r["ref"] for r, w in zip(results_unsorted, union_words) if w])
    # English translation of exactly the matched verses, under an allowed license
    strong = ([rec["bestAllowed"]] if rec["bestAllowed"] else []) + [r for r in results if r["coverage"] >= 0.85]
    tried = set()
    for ref_for_en in strong:
        if rec.get("translation") or not ref_for_en["segments"] or ref_for_en["indexTitle"] in tried:
            continue
        tried.add(ref_for_en["indexTitle"])
        vers = [v for v in index_versions(ref_for_en["indexTitle"]) if v.get("language") == "en"
                and v.get("license") in ALLOWED and "[" not in v.get("versionTitle", "")]
        vers.sort(key=lambda v: (0 if "JPS 1917" in v["versionTitle"] else 1, ALLOWED[v["license"]]))
        for v in vers[:4]:
            doc = fetch_section(ref_for_en["ref"], v["versionTitle"], "english")
            if not doc:
                continue
            segs = [re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", doc["segments"][i])).strip()
                    for i in ref_for_en["segments"] if i < len(doc["segments"])]
            segs = [s for s in segs if s]
            if segs and sum(len(s) for s in segs) > 10:
                rec["translation"] = dict(ref=doc["ref"], versionTitle=doc["versionTitle"], license=doc["license"],
                                          versionSource=doc["versionSource"], segments=ref_for_en["segments"], text=segs)
                break
    return rec


def main():
    songs = song_texts()
    only = set(sys.argv[1:])
    todo = [(k, v) for k, v in songs.items() if not only or k in only]
    out = json.load(open(OUT, encoding="utf-8")) if os.path.exists(OUT) else {}
    todo = [(k, v) for k, v in todo if k not in out or only]
    print(f"checking {len(todo)} songs", flush=True)
    done = 0
    with cf.ThreadPoolExecutor(max_workers=int(os.environ.get("WORKERS", "6"))) as ex:
        futs = {ex.submit(best_match, k, v): k for k, v in todo}
        for f in cf.as_completed(futs):
            k = futs[f]
            try:
                out[k] = f.result()
            except Exception as e:  # keep going; record the failure
                out[k] = dict(id=k, error=str(e))
            done += 1
            if done % 25 == 0:
                print(f"  {done}/{len(todo)}", flush=True)
                os.makedirs(os.path.dirname(OUT), exist_ok=True)
                json.dump(out, open(OUT, "w", encoding="utf-8"), ensure_ascii=False)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    json.dump(out, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=0)
    print("done", len(out))


if __name__ == "__main__":
    main()


PRIMARY = {"Tanakh", "Mishnah", "Talmud", "Tosefta"}


def index_meta(index_title):
    d = _get(f"{API}/api/v2/raw/index/{urllib.parse.quote(index_title or '')}")
    return d if isinstance(d, dict) and not d.get("_error") else {}


def is_traditional(index_title):
    """True when a Sefaria work is a classical primary text, a liturgical
    collection, or was composed before 1925 (per Sefaria's own dates).
    Modern commentaries that merely quote a song do not count."""
    meta = index_meta(index_title)
    cats = meta.get("categories") or []
    if not cats:
        return False
    modern = any("Modern" in c or "Contemporary" in c for c in cats)
    dates = [d for d in (meta.get("compDate") or []) if isinstance(d, (int, float))]
    if dates and max(dates) <= 1925:
        return True
    if modern:
        return False
    if cats[0] in PRIMARY and len(cats) <= 2 and "Commentary" not in " ".join(cats):
        return True
    if cats[0] == "Liturgy":
        return True
    return False
