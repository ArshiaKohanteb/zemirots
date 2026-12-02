"""Build the website's images and data from the Zemirot PDF.

    python3 -m venv .venv && .venv/bin/pip install pymupdf pillow
    .venv/bin/python tools/build.py zemirot-book.pdf

Writes:
    assets/img/pages/pNN.webp    full pages for the flipbook
    assets/img/thumbs/pNN.webp   small page thumbnails
    assets/img/songs/<id>.webp   one crisp crop per song
    assets/data.js               everything the site needs to know
"""
import json, os, re, sys, time, unicodedata
import pymupdf as fitz
from PIL import Image

sys.path.insert(0, os.path.dirname(__file__))
from extract import locate  # noqa: E402
import meta  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PDF = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "zemirot-book.pdf")
OUT_IMG = os.path.join(ROOT, "assets", "img")
FIRST_NUMBERED_PAGE = 5  # pdf page 5 is printed page 1
PAGE_LABELS = {1: "Cover", 2: "About", 3: "Contents", 4: "Contents"}


def slug(s):
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    s = re.sub(r"[^a-zA-Z0-9]+", "-", s.replace("'", "")).strip("-").lower()
    return s or "song"


def save_webp(pix, path, quality=80):
    im = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
    im.save(path, "WEBP", quality=quality, method=6)
    return im.width, im.height


def white_to_alpha(pix, path):
    """Save a clip with its white paper removed, so artwork can sit on any background."""
    import numpy as np
    a = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)[:, :, :3].astype(np.float32)
    alpha = (255 - a).max(axis=2) / 255.0
    safe = np.maximum(alpha, 1e-4)[..., None]
    rgb = 255 - (255 - a) / safe
    out = np.dstack([np.clip(rgb, 0, 255), alpha * 255]).astype(np.uint8)
    Image.fromarray(out, "RGBA").save(path, "WEBP", quality=88, method=6)


BRAND = {  # name: (pdf page, rect in points)
    "logo-script": (1, [70, 205, 306, 296]),
    "logo-full": (1, [40, 200, 356, 422]),
    "waves-top": (1, [0, 0, 396, 205]),
    "waves-bottom": (1, [0, 425, 396, 612]),
    "dedication": (2, [30, 330, 366, 492]),
}


def strip_niqqud(s):
    return re.sub("[\u0591-\u05C7]", "", unicodedata.normalize("NFD", s))


def collect(pdf):
    """Every book song in order, with its crops in PDF points."""
    found = locate(pdf)
    numbered = {s["num"]: s for s in found if s["kind"] == "numbered"}
    titled = [s for s in found if s["kind"] == "titled"]

    assert sorted(numbered) == list(range(1, 101)), f"missing numbers: {set(range(1, 101)) - set(numbered)}"
    assert len(titled) == len(meta.TITLED), f"found {len(titled)} headings, meta has {len(meta.TITLED)}"

    songs = []

    def add(section, he, tr, crops, num=None, extra=None, sid=None):
        extra = extra or {}
        songs.append(dict(id=sid or slug(tr), section=section, num=num, he=he, tr=tr,
                          en=extra.get("en", ""), fa=extra.get("fa", ""), aka=extra.get("aka", ""),
                          crops=crops))

    for h in meta.HAND:
        if h["section"] == "shabbat-table":
            add(h["section"], h["he"], h["tr"], [dict(page=p, rect=r) for p, r in h["crops"]], extra=h, sid=h["id"])
            if h.get("text_crops"):
                songs[-1]["text_crops"] = [dict(page=p, rect=r) for p, r in h["text_crops"]]
    for n in range(1, 101):
        m = meta.NUMBERED[n]
        add("fast" if n < 70 else "slow", m[0], m[1], numbered[n]["crops"], num=n,
            extra=m[2] if len(m) > 2 else None)
    for h in meta.HAND:
        if h["section"] == "brachot":
            add(h["section"], h["he"], h["tr"], [dict(page=p, rect=r) for p, r in h["crops"]], extra=h, sid=h["id"])
    persian = []
    for found_t, m in zip(titled, meta.TITLED):
        page, section, he, tr = m[:4]
        assert found_t["crops"][0]["page"] == page, f"{tr}: expected page {page}, found {found_t}"
        raw = strip_niqqud(found_t["rawTitle"]).replace("–", "-")
        if he and not any(w in raw for w in strip_niqqud(he).replace("-", " ").split() if len(w) > 2):
            print(f"  ! check title match: {tr!r} vs found heading {found_t['rawTitle']!r}")
        if section == "persian":
            persian.append((m, found_t))
            continue
        add(section, he, tr, found_t["crops"], extra=m[4] if len(m) > 4 else None)
    persian.sort(key=lambda x: meta.PERSIAN_ORDER.index(x[0][3]))
    for m, found_t in persian:
        add("persian", m[2], m[3], found_t["crops"], extra=m[4] if len(m) > 4 else None)

    seen = {}
    for s in songs:
        if s["id"] in seen:
            seen[s["id"]] += 1
            s["id"] = f"{s['id']}-{seen[s['id']]}"
        else:
            seen[s["id"]] = 1
    return songs


def layout_for_text(pdf):
    return {s["id"]: s.get("text_crops") or s["crops"] for s in collect(pdf)}


def main():
    doc = fitz.open(PDF)
    songs = collect(PDF)

    # ---- render ----
    for sub in ("pages", "thumbs", "songs"):
        os.makedirs(os.path.join(OUT_IMG, sub), exist_ok=True)

    for name, (pn, rect) in BRAND.items():
        white_to_alpha(doc[pn - 1].get_pixmap(matrix=fitz.Matrix(4, 4), clip=fitz.Rect(rect)),
                       os.path.join(OUT_IMG, f"{name}.webp"))

    pages = []
    for i, page in enumerate(doc, start=1):
        name = f"p{i:02d}.webp"
        w, h = save_webp(page.get_pixmap(matrix=fitz.Matrix(2.8, 2.8)), os.path.join(OUT_IMG, "pages", name), 80)
        save_webp(page.get_pixmap(matrix=fitz.Matrix(0.62, 0.62)), os.path.join(OUT_IMG, "thumbs", name), 70)
        pages.append(dict(n=i, label=PAGE_LABELS.get(i, str(i - FIRST_NUMBERED_PAGE + 1)),
                          img=f"assets/img/pages/{name}", thumb=f"assets/img/thumbs/{name}", w=w, h=h, songs=[]))

    for s in songs:
        out = []
        for k, c in enumerate(s["crops"]):
            rect = fitz.Rect(c["rect"])
            zoom = max(3.0, min(6.0, 1100 / rect.width))
            name = f"{s['id']}{'' if k == 0 else '-' + str(k + 1)}.webp"
            pix = doc[c["page"] - 1].get_pixmap(matrix=fitz.Matrix(zoom, zoom), clip=rect)
            w, h = save_webp(pix, os.path.join(OUT_IMG, "songs", name), 82)
            out.append(dict(src=f"assets/img/songs/{name}", w=w, h=h, pw=round(rect.width), page=c["page"]))
            if s["id"] not in pages[c["page"] - 1]["songs"]:
                pages[c["page"] - 1]["songs"].append(s["id"])
        s["crops"] = out
        s["page"] = out[0]["page"]
        s["bookPage"] = pages[s["page"] - 1]["label"]

    data = dict(
        title="Zemirots",
        pdf="zemirot-book.pdf",
        version="Version 5.0 · February 2026",
        dbVersion=time.strftime("%Y%m%d%H%M"),
        links=dict(spotify="https://open.spotify.com/user/3124vvevbsp7wmiq2wzzg3bmehve"),
        sections=meta.SECTIONS,
        pages=pages,
        songs=songs,
    )
    with open(os.path.join(ROOT, "assets", "data.js"), "w") as f:
        f.write("// Generated by tools/build.py. Edit tools/meta.py instead.\n")
        f.write("window.ZEMIROT = ")
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\n")
    print(f"{len(songs)} songs, {len(pages)} pages written")


if __name__ == "__main__":
    main()
