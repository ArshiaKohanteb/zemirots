# Zemirots website

A static site for the Zemirot book: a flipbook of the whole book, a page for every song (169 of them), search in Hebrew, English or by number, and the PDF download.

No build step is needed to host it. Upload this folder as-is to any static host (Netlify drop, Vercel, GitHub Pages, Cloudflare Pages) and point zemirots.com at it.

## Preview locally

```bash
python3 -m http.server 8765
```

Then open http://localhost:8765.

## When the book changes

1. Replace `zemirot-book.pdf` with the new export from Canva.
2. Rebuild (needs Python 3 with `pymupdf pillow numpy`, and Node 22):

```bash
.venv/bin/python tools/build.py zemirot-book.pdf          # page images, song crops, assets/data.js
.venv/bin/python tools/booktext.py zemirot-book.pdf       # book text -> local/book-text.json (local only)
python3 tools/rights/verify_sources.py                   # check words against Sefaria (cached)
python3 tools/rights/verify_wikisource.py                # second check: Hebrew Wikisource
python3 tools/rights/check_videos.py                     # YouTube embeds still allowed?
python3 tools/rights/build_rights.py                     # decide every field -> data/rights/manifest.json
python3 tools/rights/fetch_texts.py                      # save cleared texts and translations
node --experimental-strip-types tools/songdb.mts         # build assets/db from our own data
node --experimental-strip-types tools/rights/validate.mts  # must pass before deploying
python3 tools/rights/report.py                           # COPYRIGHT-AUDIT.md
```

If you add, remove or reorder songs, update `tools/meta.py` to match.

## Content rights

Every song has a record in `data/rights/manifest.json` saying, field by field (words, transliteration, translation,
notes, printed page, videos), whether it may be shown, why, and from which source and license. The rules live in
`data/rights/policy.json`. To record a researched decision for one song, add it to `data/rights/overrides.json`
with a citation. Nothing reaches the site unless its field is cleared, and `validate.mts` blocks deployment otherwise.

Words are shown when they verify against a traditional source (Sefaria editions or Hebrew Wikisource) or are a short
phrase. Library songs take their text from an openly licensed or public-domain edition, credited on the song page.
Translations are licensed translations of exactly the matched verses. No audio is hosted or linked.

Never deploy `local/`, `vendor-local/` or `.cache/`; they hold raw or uncleared material for building only.

## Files

- `index.html`, `assets/style.css`, `assets/app.js`: the site
- `assets/data.js`: generated list of book songs and pages (don't edit by hand)
- `assets/db/`: generated song database (don't edit by hand)
- `data/canon/`: our canonical song data; `data/rights/`: the rights manifest and evidence
- `copyright.html`: the public copyright and content policy
- `assets/img/`: generated page images, song crops and cover artwork
- `tools/`: the build scripts and `meta.py`, the one file to edit for titles

The flipbook turns pages right-to-left like the printed book. To switch it, set `BOOK_RTL = false` at the top of `assets/app.js`.
