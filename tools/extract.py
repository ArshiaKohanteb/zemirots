"""Find where every song sits in the Zemirot PDF.

locate(pdf_path) returns a list of entries in book order:
  {"kind": "numbered", "num": 12, "crops": [{"page": 7, "rect": [x0, y0, x1, y1]}]}
  {"kind": "titled", "rawTitle": "...", "crops": [...]}
Rects are in PDF points (the page is 396 x 612).

Numbered songs (pages 7-12) are found by their small grey rank numbers.
Titled songs are found by their big heading fonts (Shlomo-Stam for Hebrew,
RTL-Banana for the Persian section); each heading claims the text below it
in its column, up to the next heading.
"""
import pymupdf as fitz

W = 396
LEFT, RIGHT = 20, 376
HEADER, FOOTER = 34, 586

NUMBERED_PAGES = range(7, 13)
TITLED_PAGES = list(range(13, 26)) + list(range(28, 37))


def _lines(doc, pn):
    res = []
    for b in doc[pn - 1].get_text("dict")["blocks"]:
        for l in b.get("lines", []):
            t = "".join(s["text"] for s in l["spans"]).strip()
            if not t:
                continue
            x0, y0, x1, y1 = l["bbox"]
            if y0 < HEADER or y1 > FOOTER:
                continue
            res.append(dict(x0=x0, y0=y0, x1=x1, y1=y1, t=t,
                            font=l["spans"][0]["font"], size=l["spans"][0]["size"]))
    return res


def _numbered(doc, pn):
    out = []
    L = _lines(doc, pn)
    marks = [l for l in L if l["font"].startswith("Type3") and l["t"].isdigit()]
    for side in ("R", "L"):  # right column is read first
        col = sorted([m for m in marks if (m["x0"] > W / 2) == (side == "R")], key=lambda m: m["y0"])
        cx0, cx1 = (W / 2 - 2, RIGHT - 4) if side == "R" else (LEFT + 4, W / 2 + 2)
        for i, m in enumerate(col):
            top = m["y0"] - 4
            nxt = col[i + 1]["y0"] if i + 1 < len(col) else FOOTER
            body = [l for l in L if m["y0"] - 1 < l["y0"] < nxt - 1 and cx0 <= (l["x0"] + l["x1"]) / 2 <= cx1]
            bottom = min(max([l["y1"] for l in body] + [m["y1"]]) + 5, nxt - 1)
            out.append(dict(kind="numbered", num=int(m["t"]),
                            crops=[dict(page=pn, rect=[cx0, top, cx1, bottom])]))
    return out


def _is_title(l):
    return (l["font"].startswith("Shlomo") and l["size"] > 14) or \
           (l["font"].startswith("RTL-Banana") and l["size"] > 15)


def _titled(doc, pn):
    L = _lines(doc, pn)
    T = sorted([l for l in L if _is_title(l)], key=lambda l: (l["y0"], l["x0"]))
    merged = []  # join headings that wrap onto two lines
    for t in T:
        for m in merged:
            if abs(m["x0"] - t["x0"]) < 12 and -10 < t["y0"] - m["y1"] < 8 and t["y0"] > m["y0"] + 4:
                m["t"] += " " + t["t"]; m["y1"] = t["y1"]; m["x1"] = max(m["x1"], t["x1"])
                break
        else:
            merged.append(dict(t))
    T = merged
    body = [l for l in L if not _is_title(l)]
    latin = any(t["font"].startswith("RTL-Banana") for t in T)

    for t in T:
        t["band"] = sorted([u for u in T if abs(u["y0"] - t["y0"]) < 40], key=lambda u: u["x0"])
    for t in sorted(T, key=lambda t: t["y0"]):
        band = t["band"]
        if len(band) > 1:
            i = band.index(t)
            if latin:  # left-aligned columns
                lo = LEFT if i == 0 else t["x0"] - 6
                hi = RIGHT if i == len(band) - 1 else band[i + 1]["x0"] - 6
            else:
                lo = LEFT if i == 0 else (band[i - 1]["x1"] + t["x0"]) / 2
                hi = RIGHT if i == len(band) - 1 else (t["x1"] + band[i + 1]["x0"]) / 2
            t["col"] = (lo, hi)
        else:
            below = [l for l in body if 0 < l["y0"] - t["y1"] < 70]
            if any(l["x0"] < W / 2 - 30 and l["x1"] > W / 2 + 30 for l in below):
                t["col"] = (LEFT, RIGHT)
            else:  # sits inside a column started by a heading above it
                cx = (t["x0"] + t["x1"]) / 2
                above = [u for u in T if u["y0"] < t["y0"] - 20 and "col" in u and u["col"][0] <= cx <= u["col"][1]]
                t["col"] = max(above, key=lambda u: u["y0"])["col"] if above else (LEFT, RIGHT)

    groups = {id(t): [t] for t in T}
    for l in body:
        cx = (l["x0"] + l["x1"]) / 2
        cands = [t for t in T if t["y0"] < l["y0"] + 2 and t["col"][0] <= cx <= t["col"][1]]
        if cands:
            groups[id(max(cands, key=lambda t: t["y0"]))].append(l)

    out = []
    for t in sorted(T, key=lambda t: (t["y0"], -t["x0"])):
        g = groups[id(t)]
        nxt = [u["y0"] for u in T if u["y0"] > t["y0"] + 5
               and u["col"][0] < t["col"][1] - 5 and u["col"][1] > t["col"][0] + 5]
        bottom = max(l["y1"] for l in g) + 6
        if nxt:
            bottom = min(bottom, min(nxt) - 4)
        rect = [max(24, t["col"][0]), t["y0"] - 4, min(372, t["col"][1]), min(bottom, FOOTER)]
        out.append(dict(kind="titled", rawTitle=t["t"], crops=[dict(page=pn, rect=rect)]))
    return out


def locate(pdf_path):
    doc = fitz.open(pdf_path)
    songs = []
    for pn in NUMBERED_PAGES:
        songs += _numbered(doc, pn)
    for pn in TITLED_PAGES:
        songs += _titled(doc, pn)
    for s in songs:
        for c in s["crops"]:
            c["rect"] = [round(v, 1) for v in c["rect"]]
    return songs


if __name__ == "__main__":
    import json, sys
    for s in locate(sys.argv[1]):
        print(json.dumps(s, ensure_ascii=False))
