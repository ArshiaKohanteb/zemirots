"""Pull clean, formatted text for every book song out of the PDF.

The PDF stores Hebrew in visual (left-to-right) order, and the bold first words
use an old pre-Unicode font where a few letters and vowels sit on odd symbols.
So instead of trusting the PDF's text strings we read every character with its
position, put each vowel back on its letter, and order the letters
right-to-left ourselves.

    .venv/bin/python tools/booktext.py zemirot-book.pdf   ->  data/book-text.json

Each song becomes a list of stanzas; each stanza a list of lines:
    {"he": "...", "lead": "first bold word or ''", "note": true?}   (Hebrew)
    {"text": "..."}                                                   (Latin)
"""
import json, os, re, sys, unicodedata
import pymupdf as fitz

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(__file__))

LEGACY = {"˘": "ש", "˙": "ת", "˜": "ק", "ˆ": "צ", "ı": "ץ"}
LEGACY_MARKS = {"ƒ": "ִ", "¿": "ְ", "¡": "ֱ", "Ï": "ֳ"}
PRES = {"ﬠ": "ע", "ﬡ": "א", "ﬢ": "ד", "ﬣ": "ה", "ﬤ": "כ", "ﬥ": "ל", "ﬦ": "ם", "ﬧ": "ר", "ﬨ": "ת"}
MIRROR = {"(": ")", ")": "(", "[": "]", "]": "[", "{": "}", "}": "{"}
BOLD_FONTS = ("EFT",)


def is_mark(c):
    return c in LEGACY_MARKS or ("֑" <= c <= "ׇ" and c not in "־׀׃׆")


def norm_char(c):
    c = LEGACY.get(c, c)
    c = LEGACY_MARKS.get(c, c)
    c = PRES.get(c, c)
    return unicodedata.normalize("NFD", c)


def spans_in(page, rect):
    """Spans inside rect, each with its characters (outside chars dropped)."""
    out = []
    raw = page.get_text("rawdict", clip=fitz.Rect(rect))
    for b in raw["blocks"]:
        for l in b.get("lines", []):
            for s in l["spans"]:
                cs = []
                for ch in s["chars"]:
                    x0, y0, x1, y1 = ch["bbox"]
                    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
                    if rect[0] - 1 <= cx <= rect[2] + 1 and rect[1] - 1 <= cy <= rect[3] + 1:
                        cs.append(dict(c=ch["c"], x=ch["origin"][0], x0=x0, x1=x1, y=ch["origin"][1]))
                if not cs or not "".join(c["c"] for c in cs).strip():
                    continue
                ys = [(c["y"]) for c in cs]
                out.append(dict(font=s["font"], size=s["size"], chars=cs, y=s["origin"][1],
                                cy=(s["bbox"][1] + s["bbox"][3]) / 2,
                                x0=min(c["x0"] for c in cs if c["c"].strip()), x1=max(c["x1"] for c in cs if c["c"].strip())))
    return out


def group_lines(spans):
    """Spans sharing a baseline form one line. Bold first words are set larger
    and sit a little lower, so they join the nearest text line instead."""
    text_sp = sorted([s for s in spans if not is_legacy(s)], key=lambda s: s["y"])
    lines = []
    for s in text_sp:
        if lines and abs(lines[-1]["y"] - s["y"]) < 2.5:
            lines[-1]["spans"].append(s)
        else:
            lines.append(dict(y=s["y"], spans=[s]))
    for s in [s for s in spans if is_legacy(s)]:
        near = [l for l in lines if abs(l["y"] - s["y"]) < s["size"] * 0.55]
        if near:
            min(near, key=lambda l: abs(l["y"] - s["y"]))["spans"].append(s)
        else:
            lines.append(dict(y=s["y"], spans=[s]))
    lines.sort(key=lambda l: l["y"])
    return lines


LTR_RE = re.compile(r"^[\sA-Za-z0-9:;,.()'’\-/&!?]+$")


def is_legacy(sp):
    if any(c["c"] in LEGACY or c["c"] in LEGACY_MARKS for c in sp["chars"]):
        return True
    return sp["font"].startswith(BOLD_FONTS) and any("\u0590" <= c["c"] <= "\u05FF" for c in sp["chars"])


def unicode_span(span):
    """Main-font spans are in reading order, except that the marks and
    punctuation belonging at the end of the line are printed first, and a
    hyphenated divine name (אֱ-לֹהִים) flips the text around its hyphen."""
    t = "".join(norm_char(c["c"]) for c in span["chars"]).strip()
    if not has_hebrew(t):
        return t
    m = re.match(r"^([\s\u0591-\u05C7,.:;!?׃]+)", t)
    lead = m.group(1) if m else ""
    body = t[len(lead):].strip()
    parts = re.split(r"\s*[-–]([\u0591-\u05C7])\s*", body)
    if len(parts) > 1:
        pieces, marks_ = parts[0::2], parts[1::2]
        pieces.reverse(); marks_.reverse()
        body = pieces[0]
        for mk, pc in zip(marks_, pieces[1:]):
            body += mk + "-" + pc
    marks = "".join(ch for ch in lead if "\u0591" <= ch <= "\u05C7")
    punct = "".join(ch for ch in lead if ch in ",.:;!?׃")
    return body + "\u0000" + marks + "\u0000" + punct


def hebrew_text(spans):
    """Lay out one visual line right to left.

    Legacy-font letters are placed one by one by position; main-font spans go
    in as whole words. Returns (text, bold lead, latin labels)."""
    labels = []
    tokens = []
    tail_marks = []
    for sp in spans:
        if is_legacy(sp):
            for c in sp["chars"]:
                if c["c"] == " ":
                    continue
                tokens.append(dict(kind="c", c=c["c"], x=c["x"], x0=c["x0"], x1=c["x1"], bold=True, size=sp["size"]))
        else:
            t = unicode_span(sp)
            if "\u0000" in t:
                body, mk, pu = t.split("\u0000")
                tail_marks.append(mk)
                t = body + pu
            if not t.strip():
                continue
            if not has_hebrew(t) and LTR_RE.match(t) and re.search(r"[A-Za-z]{2}", t):
                labels.append(t.strip())
                continue
            first = next((c for c in sp["chars"] if "\u05D0" <= norm_char(c["c"])[:1] <= "\u05EA"), None)
            key = first["x1"] if first else sp["x1"]
            tokens.append(dict(kind="s", text=t, x=key, x0=sp["x0"], x1=key,
                               bold=sp["font"].startswith(BOLD_FONTS), size=sp["size"]))
    marks = [t for t in tokens if t["kind"] == "c" and is_mark(t["c"])]
    bases = [t for t in tokens if not (t["kind"] == "c" and is_mark(t["c"]))]
    letters = [t for t in bases if t["kind"] == "c" and not t["c"].isascii()]
    for t in bases:
        t["marks"] = []
    for m in marks:
        mx = (m["x0"] + m["x1"]) / 2
        inside = [b for b in letters if b["x0"] - 0.6 <= mx <= b["x1"] + 0.6]
        if len(inside) == 1:
            inside[0]["marks"].append(norm_char(m["c"]))
            continue
        cands = [b for b in letters if b["x"] <= m["x"] + 1.2] or letters
        if cands:
            max(cands, key=lambda b: b["x"])["marks"].append(norm_char(m["c"]))
    bases.sort(key=lambda t: -(t["x"] if t["kind"] == "c" else t["x1"] + 0.5))
    out, lead_parts, in_lead, prev = [], [], True, None
    for t in bases:
        if t["kind"] == "c":
            ms = sorted(t["marks"], key=lambda m: {"\u05C1": 0, "\u05C2": 0, "\u05BC": 1}.get(m, 2))
            piece = MIRROR.get(norm_char(t["c"]), norm_char(t["c"])) + "".join(ms)
        else:
            piece = t["text"]
        if all("\u0591" <= ch <= "\u05C7" for ch in piece):  # a stray vowel on its own
            tail_marks.append(piece)
            continue
        only_marks = all("\u0591" <= ch <= "\u05C7" or ch in ",.:;!?" for ch in piece)
        gap = prev is not None and prev["x0"] - t["x1"] > t["size"] * 0.2
        sep = " " if (gap or (t["kind"] == "s" or (prev and prev["kind"] == "s"))) and out and not only_marks else ""
        out.append(sep + piece)
        if in_lead and t["bold"]:
            lead_parts.append(sep + piece)
        elif in_lead:
            in_lead = False
        prev = t
    text = "".join(out)
    lead = "".join(lead_parts).strip() if bases and bases[0]["bold"] else ""
    return text, lead, labels, "".join(tail_marks)


def clean(s):
    s = unicodedata.normalize("NFC", s)
    s = s.replace("\u200b", "")
    s = re.sub(r"\s+", " ", s).strip()
    s = re.sub(r"\s+([,.:;!?])", r"\1", s)
    s = re.sub(r"([,;])(?=[\u05D0-\u05EA])", r"\1 ", s)
    s = s.replace("–", "-").replace("־", "-")
    s = re.sub(r"\s*-\s*(?=[\u05D0-\u05EA])", "-", s)
    s = re.sub(r"(?<=[\u05D0-\u05EA\u0591-\u05C7])\s+-", "-", s)
    s = re.sub(r"\(\s*(\S+?)(\d+X)\)", r"\1 (\2)", s)
    return s


def has_hebrew(s):
    return any("\u0590" <= c <= "\u05FF" for c in s)


def song_lines(doc, crops):
    """Visual lines (top to bottom) across all crops of a song."""
    result = []
    expanded = []
    for crop in crops:
        page = doc[crop["page"] - 1]
        spans = spans_in(page, crop["rect"])
        latin = spans and not any(has_hebrew("".join(c["c"] for c in sp["chars"])) for sp in spans)
        split = None
        if latin:  # lyrics printed in two columns: read the left one first
            x0, x1 = crop["rect"][0], crop["rect"][2]
            mid = (x0 + x1) / 2
            right = [sp for sp in spans if sp["x0"] > mid - 25]
            if len(right) >= 3 and len(spans) - len(right) >= 3:
                cut = min(sp["x0"] for sp in right) - 2
                crossing = [sp for sp in spans if sp["x0"] < cut - 5 and sp["x1"] > cut + 5]
                if len(crossing) <= 2:
                    split = cut
        if split:
            expanded.append((page, crop, [sp for sp in spans if sp["x0"] < split]))
            expanded.append((page, crop, [sp for sp in spans if sp["x0"] >= split]))
        else:
            expanded.append((page, crop, spans))
    for page, crop, spans in expanded:
        for ln in group_lines(spans):
            sps = ln["spans"]
            reg = [s["size"] for s in sps if not is_legacy(s)]
            size = max(reg) if reg else max(s["size"] for s in sps)
            fonts = {s["font"] for s in sps}
            allchars = [c for s in sps for c in s["chars"]]
            heb = any("\u0590" <= c["c"] <= "\u05FF" or c["c"] in LEGACY for c in allchars)
            if heb:
                text, lead, labels, tail = hebrew_text(sps)
                text, lead = clean(text), clean(lead)
                if lead and len(re.sub(r"[^\u05D0-\u05EA]", "", lead)) == 1 and text.startswith(lead + " "):
                    text = lead + text[len(lead) + 1:]  # acrostic: a bold first letter
                    lead = ""
                for lab in labels:
                    result.append(dict(y=ln["y"] - 0.1, size=size * 0.7, text=clean(lab), page=crop["page"], fonts=fonts, label=True))
                result.append(dict(y=ln["y"], size=size, he=text, lead=lead if lead and text.startswith(lead) else "",
                                   page=crop["page"], fonts=fonts, tail=tail))
            else:
                txt = " ".join(clean("".join(c["c"] for c in s["chars"])) for s in sorted(sps, key=lambda s: s["x0"]))
                result.append(dict(y=ln["y"], size=size, text=clean(txt), page=crop["page"], fonts=fonts))
    return result


VOWELS = set(chr(c) for c in range(0x05B0, 0x05BC)) - {"\u05BD"}


def _last_letter_vowels(text):
    m = re.search(r"([\u05D0-\u05EA])([\u0591-\u05C7]*)[^\u05D0-\u05EA]*$", text)
    return (m, set(m.group(2)) if m else set())


def _append_marks(text, marks):
    m = re.search(r"([\u05D0-\u05EA][\u0591-\u05C7]*)([^\u05D0-\u05EA]*)$", text)
    if not m:
        return text
    return text[:m.start(1)] + m.group(1) + marks + m.group(2)


def settle_tails(lines):
    """Line-end vowels the PDF prints at the start of a line belong to the last
    letter of this line or of the line above: give them to whichever lacks one."""
    heb = [l for l in lines if "he" in l]
    for i, l in enumerate(heb):
        tail = l.pop("tail", "")
        while "\u05B1" in tail and re.search(r"א(?![\u0591-\u05C7])-", l["he"]):
            l["he"] = re.sub(r"א(?![\u0591-\u05C7])-", "א\u05B1-", l["he"], count=1)
            tail = tail.replace("\u05B1", "", 1)
        if not tail:
            continue
        vow = [c for c in tail if c in VOWELS]
        _, here = _last_letter_vowels(l["he"])
        if not (here & VOWELS) or not vow:
            l["he"] = _append_marks(l["he"], "".join(c for c in tail if c not in here))
        elif i > 0:
            _, above = _last_letter_vowels(heb[i - 1]["he"])
            if not (above & VOWELS):
                heb[i - 1]["he"] = _append_marks(heb[i - 1]["he"], tail)
    for l in lines:
        l.pop("tail", None)
        if "he" in l:
            l["he"] = unicodedata.normalize("NFC", l["he"])
    return lines


def _bad_word(w):
    d = unicodedata.normalize("NFD", w)
    for c in re.findall(r"[\u05D0-\u05EA][\u0591-\u05C7]*", d):
        v = [m for m in c[1:] if m in VOWELS]
        if c[0] == "ו" and "\u05B9" in c:
            v = [m for m in v if m != "\u05B9"]
        if len(v) > 1 or (("\u05C1" in c or "\u05C2" in c) and c[0] != "ש"):
            return True
    return False


def _skeleton(w):
    return re.sub(r"[^\u05D0-\u05EA]", "", unicodedata.normalize("NFD", w))


def load_vocab():
    """Pointed spellings of every word in the Zemirot Database, by bare letters."""
    import glob
    from collections import Counter, defaultdict
    seen = defaultdict(Counter)
    base = os.path.join(ROOT, "data", "zemirotdb")
    for f in glob.glob(os.path.join(base, "songs", "*.json")) + glob.glob(os.path.join(base, "baqashot", "songs", "*.json")):
        d = json.load(open(f, encoding="utf-8"))
        for w in re.findall(r"[\u05D0-\u05EA\u0591-\u05C7]+", d.get("vocalizedHe") or d.get("hebrew") or ""):
            if any("\u05B0" <= c <= "\u05BC" for c in w) and not _bad_word(w):
                seen[_skeleton(w)][unicodedata.normalize("NFC", w)] += 1
    return {k: v.most_common(1)[0][0] for k, v in seen.items()}


def repair_words(text, vocab):
    """Swap words with impossible vowel combinations for the database spelling."""
    def fix(m):
        w = m.group(0)
        if not _bad_word(w):
            return w
        sk = _skeleton(w)
        return vocab.get(sk, re.sub(r"([\u05D0-\u05EA])([\u0591-\u05C7]*)", lambda mm: mm.group(1) + "".join(dict.fromkeys(mm.group(2))), w))
    return re.sub(r"[\u05D0-\u05EA\u0591-\u05C7]+", fix, text)


def to_stanzas(lines, title_words=()):
    """Group lines into stanzas using vertical gaps, drop headings, mark notes."""
    if not lines:
        return []
    body = [l for l in lines if not any(f.startswith(("Shlomo", "RTL-Banana", "Type3")) for f in l["fonts"])]
    if any("he" in l for l in body):  # Hebrew song: drop decorative Latin headings
        hs = sorted(l["size"] for l in body if "he" in l)
        hmain = hs[len(hs) // 2]
        body = [l for l in body if ("he" in l and l["size"] <= hmain * 1.35) or ("text" in l and l["size"] <= hmain * 1.15)]
    if not body:
        return []
    sizes = sorted(l["size"] for l in body)
    main = sizes[len(sizes) // 2]
    gaps = [b["y"] - a["y"] for a, b in zip(body, body[1:]) if a["page"] == b["page"] and 0 < b["y"] - a["y"] < main * 3]
    step = sorted(gaps)[len(gaps) // 2] if gaps else main * 1.3
    stanzas, cur = [], []
    prev = None
    for l in body:
        if prev and (l["page"] != prev["page"] or l["y"] - prev["y"] > step * 1.55):
            if cur:
                stanzas.append(cur)
            cur = []
        item = {}
        if "he" in l:
            item["he"] = l["he"]
            if l["lead"]:
                item["lead"] = l["lead"]
        else:
            item["text"] = l["text"]
        if l["size"] < main * 0.82 or l.get("label"):
            item["note"] = True
        cur.append(item)
        prev = l
    if cur:
        stanzas.append(cur)
    return stanzas


def reflow(stanzas):
    """Join the book's column-width line wraps into whole verses.

    A Hebrew verse ends at ':' '.' '!' or '?' (or at a bold first word that
    starts the next one). Latin lines are lyrics already and stay as they are.
    """
    out = []
    for st in stanzas:
        lines, buf = [], None
        for item in st:
            if "text" in item or item.get("note"):
                if buf:
                    lines.append(buf); buf = None
                lines.append(item)
                continue
            if buf and item.get("lead"):
                lines.append(buf); buf = None
            if buf is None:
                buf = dict(item)
            else:
                buf["he"] = (buf["he"] + " " + item["he"]).strip()
            if re.search(r"[:.!?׃]\s*$", buf["he"]):
                lines.append(buf); buf = None
        if buf:
            lines.append(buf)
        out.append(lines)
    return out


def main():
    from extract import locate  # noqa
    pdf = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "zemirot-book.pdf")
    src = open(os.path.join(ROOT, "assets", "data.js"), encoding="utf-8").read()
    data = json.loads(src[src.index("{"):src.rindex("}") + 1])
    doc = fitz.open(pdf)
    # crops in PDF points come from the build's layout (reconstruct from meta/extract)
    import build  # noqa: E402
    layout = build.layout_for_text(pdf)
    vocab = load_vocab()
    out = {}
    for s in data["songs"]:
        crops = layout[s["id"]]
        lines = settle_tails(song_lines(doc, crops))
        for l in lines:
            if "he" in l:
                l["he"] = repair_words(l["he"], vocab)
                if l.get("lead"):
                    l["lead"] = repair_words(l["lead"], vocab)
        stanzas = to_stanzas(lines)
        if s["section"] != "persian":
            stanzas = reflow(stanzas)
        out[s["id"]] = stanzas
    os.makedirs(os.path.join(ROOT, "data"), exist_ok=True)
    with open(os.path.join(ROOT, "data", "book-text.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    print(f"text for {len(out)} songs -> data/book-text.json")


if __name__ == "__main__":
    main()
