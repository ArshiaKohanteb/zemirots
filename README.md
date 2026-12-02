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
2. Rebuild:

```bash
python3 -m venv .venv && .venv/bin/pip install pymupdf pillow numpy
.venv/bin/python tools/build.py zemirot-book.pdf      # page images, song crops, assets/data.js
.venv/bin/python tools/booktext.py zemirot-book.pdf   # song text -> data/book-text.json
node --experimental-strip-types tools/songdb.mts      # song database -> assets/db/
```

If you add, remove or reorder songs, update `tools/meta.py` (titles, transliterations, sections) to match.

## The song database

`assets/db/` is the site's own database: `index.json` lists every song, and `songs/<id>.json` holds one song's
Hebrew, transliteration (Modern, Ashkenazi, Sephardi), translation, recordings and notes. It is built from two sources:

- the book itself (`data/book-text.json`, pulled out of the PDF by `tools/booktext.py`)
- the Zemirot Database snapshot in `data/zemirotdb/` (refresh it by copying `public/data/` from
  github.com/Archaejon/Zemirot, then re-run `songdb.mts`)

Book songs that also appear in the database pick up its translation, recordings and background notes.
Transliteration comes from the Zemirot Studio engine in `tools/translit/` (MIT licence).

## Files

- `index.html`, `assets/style.css`, `assets/app.js`: the site
- `assets/data.js`: generated list of book songs and pages (don't edit by hand)
- `assets/db/`: generated song database (don't edit by hand)
- `assets/img/`: generated page images, song crops and cover artwork
- `tools/`: the build scripts and `meta.py`, the one file to edit for titles

The flipbook turns pages right-to-left like the printed book. To switch it, set `BOOK_RTL = false` at the top of `assets/app.js`.
