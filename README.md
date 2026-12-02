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
2. Rebuild the images and data:

```bash
python3 -m venv .venv && .venv/bin/pip install pymupdf pillow numpy
.venv/bin/python tools/build.py zemirot-book.pdf
```

The build finds each numbered song by its rank number and each named song by its big heading, then cuts a crisp image of it. If you add, remove or reorder songs, update `tools/meta.py` (titles, transliterations, sections) to match. The build stops with a clear message if the count of songs it finds doesn't match.

## Files

- `index.html`, `assets/style.css`, `assets/app.js`: the site
- `assets/data.js`: generated list of songs and pages (don't edit by hand)
- `assets/img/`: generated page images, song crops and cover artwork
- `tools/`: the build scripts and `meta.py`, the one file to edit for titles

The flipbook turns pages right-to-left like the printed book. To switch it, set `BOOK_RTL = false` at the top of `assets/app.js`.
