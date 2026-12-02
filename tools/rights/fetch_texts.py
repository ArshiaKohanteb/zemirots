"""Store our own copy of every cleared text and translation.

For each song whose lyrics or translation the manifest clears from a Sefaria
edition, save exactly the matched verses with their edition, license and link:

    data/canon/texts/<id>.json  {"he": {...}, "en": {...}}

The site build reads only these files (never the third-party snapshot).
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(__file__))
from verify_sources import fetch_section, ROOT, song_texts, words  # noqa: E402


def select(segments, sset, clean):
    """Keep exactly the parts of the edition that are the song: whole verses
    that match, or, inside a long passage, the clauses that match."""
    out = []
    for seg in segments:
        w = set(words(seg))
        if w and len(w & sset) / len(w) >= 0.6:
            out.append(clean(seg))
            continue
        for cl in re.split(r"(?<=[:׃.,;])\s+", seg):
            cw = set(words(cl))
            if len(cw) >= 2 and len(cw & sset) / len(cw) >= 0.7:
                out.append(clean(cl))
    return [s for s in out if s]

OUT = os.path.join(ROOT, "data", "canon", "texts")


def clean_he(s):
    s = re.sub(r"<[^>]+>", " ", s)
    s = re.sub(r"[֑-ֽ֯׀׃׆]", "", s)  # cantillation, meteg, paseq, sof pasuq marks
    s = re.sub(r"\{[פס]\}", "", s)
    s = s.replace("&nbsp;", " ")
    return re.sub(r"\s+", " ", s).strip()


def clean_en(s):
    s = re.sub(r"<[^>]+>", " ", s).replace("&nbsp;", " ")
    return re.sub(r"\s+", " ", s).strip()


def main():
    manifest = json.load(open(os.path.join(ROOT, "data", "rights", "manifest.json"), encoding="utf-8"))
    os.makedirs(OUT, exist_ok=True)
    for f in os.listdir(OUT):
        os.remove(os.path.join(OUT, f))
    matches = json.load(open(os.path.join(ROOT, "data", "rights", "matches.json"), encoding="utf-8"))
    wpath = os.path.join(ROOT, "data", "rights", "wikisource.json")
    wiki = json.load(open(wpath, encoding="utf-8")) if os.path.exists(wpath) else {}
    songs = song_texts()
    demoted = []
    n_he = n_en = 0
    for sid, rec in manifest.items():
        out = {}
        lyr = rec["fields"]["lyrics"]
        src = lyr.get("source") or {}
        if lyr["publish"] and rec["kind"] == "library" and src.get("wikisource"):
            lines = (wiki.get(sid) or {}).get("lines") or []
            if lines:
                out["he"] = dict(ref=src["ref"], edition="Hebrew Wikisource", license="CC-BY-SA", url=src["url"], segments=lines)
                n_he += 1
        elif lyr["publish"] and rec["kind"] == "library" and src.get("segments") is not None:
            doc = fetch_section(src["ref"], src["edition"])
            if doc:
                sset = set(words(" ".join(songs.get(sid, {}).get("lines", []))))
                segs = select(doc["segments"], sset, clean_he)
                if segs:
                    out["he"] = dict(ref=src["ref"], edition=src["edition"], license=src["license"], url=src["url"],
                                     editionSource=src.get("editionSource"), segments=segs)
                    n_he += 1
        tr = rec["fields"]["translation"]
        if tr["publish"]:
            m = matches.get(sid, {})
            t = m.get("translation") or {}
            if t.get("text"):
                out["en"] = dict(ref=tr["ref"], edition=tr["origin"], license=tr["license"], url=tr["url"],
                                 editionSource=tr.get("editionSource"), segments=[clean_en(x) for x in t["text"]])
                n_en += 1
        if lyr["publish"] and rec["kind"] == "library" and lyr.get("source") and "he" not in out:
            # cleared in principle, but the matching passage couldn't be isolated: withhold rather than guess
            demoted.append(sid)
            rec["fields"]["lyrics"] = dict(publish=False, category=5, status="uncertain",
                                           basis="A traditional source matches, but the song's exact passage could not be "
                                                 "isolated automatically. Withheld until checked by hand.")
            for f in ("transliteration", "translation"):
                rec["fields"][f]["publish"] = False
            out.pop("en", None)
        if out:
            json.dump(out, open(os.path.join(OUT, f"{sid}.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    if demoted:
        json.dump(manifest, open(os.path.join(ROOT, "data", "rights", "manifest.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"saved {n_he} cleared Hebrew texts and {n_en} licensed translations; withheld {len(demoted)} unisolated passages")


if __name__ == "__main__":
    main()
