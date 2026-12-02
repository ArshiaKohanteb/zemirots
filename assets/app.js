/* Zemirots: song finder, song pages and flipbook. No dependencies. */
(() => {
  "use strict";

  const D = window.ZEMIROT;
  const N = D.pages.length;
  const BOOK_RTL = true; // the printed book opens right-to-left, like a siddur
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const sections = new Map(D.sections.map((s) => [s.id, s]));
  const songs = D.songs;
  const byId = new Map(songs.map((s, i) => ((s.index = i), [s.id, s])));
  for (const sec of D.sections) sec.count = songs.filter((s) => s.section === sec.id).length;

  /* ------------------------------------------------------------------ search */
  const normHe = (s) => (s || "").normalize("NFD").replace(/[֑-ׇ]/g, "").replace(/[׳״'"\-–־]/g, "").replace(/\s+/g, " ").trim();
  const normLat = (s) => (s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/['’`·.,!?()]/g, "").replace(/[-–]/g, " ").replace(/\s+/g, " ").trim();
  const skeleton = (s) => normLat(s).replace(/kh|ch/g, "h").replace(/tz|ts/g, "z").replace(/ph/g, "f").replace(/w/g, "v").replace(/q/g, "k").replace(/ /g, "").replace(/(.)\1+/g, "$1").replace(/[aeiouy]/g, "");

  for (const s of songs) {
    s._tr = normLat([s.tr, s.en, s.aka].join(" "));
    s._he = normHe(s.he);
    s._sk = skeleton([s.tr, s.aka].join(" "));
    s._sec = normLat(sections.get(s.section).en);
  }

  function search(q) {
    q = (q || "").trim();
    if (!q) return [];
    const out = [];
    const num = /^#?\s*(\d{1,3})$/.exec(q);
    const heb = /[֐-׿]/.test(q);
    const fa = /[؀-ۿ]/.test(q);
    const qh = normHe(q), ql = normLat(q), qs = skeleton(q);
    const words = ql.split(" ").filter(Boolean);
    for (const s of songs) {
      let sc = 0;
      if (num) {
        const n = +num[1];
        if (s.num === n) sc = 100;
        else if (s.bookPage === String(n)) sc = 30;
      } else if (heb) {
        const i = s._he.indexOf(qh);
        if (i === 0) sc = 90; else if (i > 0) sc = s._he.includes(" " + qh) ? 75 : 60;
      } else if (fa) {
        if (s.fa && s.fa.includes(q.trim())) sc = 80;
      } else {
        const t = s._tr, i = t.indexOf(ql);
        if (i === 0) sc = 90;
        else if (i > 0 && t[i - 1] === " ") sc = 75;
        else if (i > 0) sc = 55;
        else if (words.length > 1 && words.every((w) => t.includes(w))) sc = 50;
        else if (qs.length >= 3 && s._sk.includes(qs)) sc = 40;
        else if (ql.length >= 4 && s._sec.includes(ql)) sc = 20;
      }
      if (sc) out.push([sc - s.index / 1000, s]);
    }
    return out.sort((a, b) => b[0] - a[0]).map((r) => r[1]);
  }

  function mark(text, q) {
    const t = esc(text);
    q = (q || "").trim();
    if (!q || /[֐-ۿ]/.test(q) || /^#?\d+$/.test(q)) return t;
    const i = text.toLowerCase().indexOf(q.toLowerCase());
    if (i < 0) return t;
    return esc(text.slice(0, i)) + "<mark>" + esc(text.slice(i, i + q.length)) + "</mark>" + esc(text.slice(i + q.length));
  }

  const badge = (s) =>
    s.num ? `<span class="num${s.num <= 10 ? " top" : ""}" title="Number ${s.num} in the book">${s.num}</span>`
          : `<span class="num pg" title="Book page ${esc(s.bookPage)}">p.${esc(s.bookPage)}</span>`;
  const heOrFa = (s, cls) =>
    s.he ? `<span class="${cls}-he" dir="rtl" lang="he">${esc(s.he)}</span>`
         : s.fa ? `<span class="${cls}-fa" dir="rtl" lang="fa">${esc(s.fa)}</span>` : "<span></span>";

  /* ------------------------------------------------------------------ home */
  function setupHome() {
    $$("[data-count]").forEach((el) => (el.textContent = songs.length));
    $$("[data-spotify]").forEach((el) => (el.href = D.links.spotify));
    $$("[data-version]").forEach((el) => (el.textContent = D.version));

    $("#section-grid").innerHTML = D.sections.map((sec) => {
      const sample = songs.filter((s) => s.section === sec.id).slice(0, 3).map((s) => s.tr).join(" · ");
      return `<a class="section-card" href="#/songs?s=${sec.id}">
        <span class="sc-he" lang="he">${esc(sec.he)}</span>
        <span class="sc-en">${esc(sec.en)}</span>
        <p class="sc-blurb">${esc(sec.blurb)}</p>
        <span class="sc-foot"><span>${sec.count} ${sec.count === 1 ? "song" : "songs"} · ${esc(sample)}</span>
        <svg viewBox="0 0 24 24"><path d="M5 12h14m-5-5 5 5-5 5"/></svg></span></a>`;
    }).join("");

    $("#ranked").innerHTML = songs.filter((s) => s.num && s.num <= 12).sort((a, b) => a.num - b.num).map((s) =>
      `<li><a href="#/song/${s.id}"><span class="rank-badge">${s.num}</span>
       <span><span class="r-tr">${esc(s.tr)}</span><br><span class="r-he" lang="he">${esc(s.he)}</span></span></a></li>`).join("");

    // hero search with suggestions
    const input = $("#hero-search"), list = $("#hero-results");
    let sel = -1, results = [];
    const close = () => { list.hidden = true; input.setAttribute("aria-expanded", "false"); sel = -1; };
    const paint = () => {
      $$("a", list).forEach((a, i) => a.setAttribute("aria-selected", i === sel ? "true" : "false"));
    };
    input.addEventListener("input", () => {
      const q = input.value;
      results = search(q).slice(0, 6);
      if (!q.trim()) return close();
      list.innerHTML = results.map((s) =>
        `<li role="option"><a href="#/song/${s.id}">${badge(s)}<span>${mark(s.tr, q)}</span>${heOrFa(s, "row")}</a></li>`).join("") +
        `<li class="more"><a href="#/songs?q=${encodeURIComponent(q)}">${results.length ? "See all results" : "No match yet. Search the full list"} →</a></li>`;
      list.hidden = false; input.setAttribute("aria-expanded", "true"); sel = -1;
    });
    input.addEventListener("keydown", (e) => {
      const items = $$("a", list);
      if (e.key === "ArrowDown") { e.preventDefault(); sel = Math.min(sel + 1, items.length - 1); paint(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); sel = Math.max(sel - 1, -1); paint(); }
      else if (e.key === "Enter") {
        e.preventDefault();
        const target = items[sel >= 0 ? sel : 0];
        if (target && results.length) location.hash = target.getAttribute("href");
        else location.hash = `#/songs?q=${encodeURIComponent(input.value)}`;
        close();
      } else if (e.key === "Escape") close();
    });
    input.addEventListener("blur", () => setTimeout(close, 150));
    list.addEventListener("click", close);
  }

  /* ------------------------------------------------------------------ song list */
  const listState = { q: "", s: "all" };

  function setupList() {
    const chips = [{ id: "all", en: "All", count: songs.length }, ...D.sections];
    $("#chips").innerHTML = chips.map((c) =>
      `<button class="chip" role="tab" data-s="${c.id}" aria-selected="false">${esc(c.en)}<span class="n">${c.count}</span></button>`).join("");
    $("#chips").addEventListener("click", (e) => {
      const b = e.target.closest(".chip");
      if (!b) return;
      listState.s = b.dataset.s;
      renderList(true);
    });
    const input = $("#list-search");
    input.addEventListener("input", () => { listState.q = input.value; renderList(true); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { const first = $("#song-list a"); if (first) location.hash = first.getAttribute("href"); }
      if (e.key === "Escape") { input.value = ""; listState.q = ""; renderList(true); }
    });
  }

  function row(s, q) {
    const sub = [s.en, q && sections.get(s.section).en].filter(Boolean).join(" · ");
    return `<li class="row"><a href="#/song/${s.id}">${badge(s)}
      <span class="row-main"><span class="row-tr">${mark(s.tr, q)}</span>${sub ? `<span class="row-en">${esc(sub)}</span>` : ""}</span>
      ${heOrFa(s, "row")}</a></li>`;
  }

  function renderList(updateUrl) {
    const { q, s } = listState;
    $$(".chip").forEach((c) => c.setAttribute("aria-selected", String(c.dataset.s === s)));
    const sel = $(`.chip[data-s="${s}"]`);
    if (sel && updateUrl) sel.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    let html = "", count = 0;
    if (q.trim()) {
      const res = search(q).filter((x) => s === "all" || x.section === s);
      count = res.length;
      html = `<ul class="rows">${res.map((x) => row(x, q)).join("")}</ul>`;
      $("#result-count").textContent = `${count} ${count === 1 ? "result" : "results"} for “${q.trim()}”`;
    } else {
      for (const sec of D.sections) {
        if (s !== "all" && sec.id !== s) continue;
        const items = songs.filter((x) => x.section === sec.id);
        count += items.length;
        html += `<section class="group" id="g-${sec.id}"><div class="group-head"><h2>${esc(sec.en)}</h2>
          <span class="g-he" lang="he">${esc(sec.he)}</span></div><ul class="rows">${items.map((x) => row(x, "")).join("")}</ul></section>`;
      }
      $("#result-count").textContent = s === "all" ? `${count} songs and prayers, in book order` : sections.get(s).blurb;
    }
    $("#song-list").innerHTML = html;
    $("#no-results").hidden = count > 0;
    if (updateUrl) {
      const p = new URLSearchParams();
      if (q.trim()) p.set("q", q.trim());
      if (s !== "all") p.set("s", s);
      const h = "#/songs" + (p.toString() ? "?" + p : "");
      if (location.hash !== h) history.replaceState(null, "", h);
    }
  }

  /* ------------------------------------------------------------------ one song */
  const ZOOMS = [1, 1.25, 1.5, 1.8, 2.2];
  let zoomIdx = Math.max(0, ZOOMS.indexOf(+localStorage.getItem("zemirot-zoom") || 1));
  let currentSong = null;

  function applyZoom() {
    const sheet = $("#sheet");
    sheet.style.setProperty("--zoom", ZOOMS[zoomIdx]);
    sheet.classList.toggle("zoomed", zoomIdx > 0);
    $("#zoom-out").disabled = zoomIdx === 0;
    $("#zoom-in").disabled = zoomIdx === ZOOMS.length - 1;
    localStorage.setItem("zemirot-zoom", ZOOMS[zoomIdx]);
  }

  function pagerHTML(s, label) {
    if (!s) return "";
    return `<small>${label}</small><span class="p-tr">${esc(s.tr)}</span>${s.he ? `<span class="p-he" dir="rtl" lang="he">${esc(s.he)}</span>` : ""}`;
  }

  function showSong(id, dir) {
    const s = byId.get(id);
    if (!s) { location.replace("#/songs"); return; }
    const sec = sections.get(s.section);
    const prev = songs[s.index - 1], next = songs[s.index + 1];
    currentSong = s;

    $("#song-crumb span").textContent = sec.en;
    $("#song-crumb").href = `#/songs?s=${sec.id}`;
    $("#song-kicker").textContent = [sec.en, s.num ? `No. ${s.num}` : "", /^\d+$/.test(s.bookPage) ? `Page ${s.bookPage}` : ""].filter(Boolean).join("  ·  ");
    $("#song-he").textContent = s.he || s.fa || "";
    $("#song-he").lang = s.he ? "he" : "fa";
    $("#song-tr").textContent = s.tr;
    $("#song-en").textContent = s.en || "";
    $("#sheet").innerHTML = s.crops.map((c, i) =>
      `<img src="${c.src}" width="${c.w}" height="${c.h}" style="--pw:${c.pw}" alt="${i === 0 ? esc(`${s.tr} as printed in the book`) : ""}" ${i ? 'loading="lazy"' : ""} decoding="async">`).join("");
    $("#song-inbook").href = `#/book/${s.page}`;
    const pv = $("#song-prev"), nx = $("#song-next");
    pv.innerHTML = pagerHTML(prev, "Previous"); pv.href = prev ? `#/song/${prev.id}` : "#/songs";
    nx.innerHTML = pagerHTML(next, "Next"); nx.href = next ? `#/song/${next.id}` : "#/songs";
    applyZoom();
    document.title = `${s.tr}${s.he ? " · " + s.he : ""} · Zemirots`;

    const art = $("#song");
    art.classList.remove("enter-next", "enter-prev");
    if (dir) { void art.offsetWidth; art.classList.add(dir > 0 ? "enter-next" : "enter-prev"); }

    // warm the neighbours so swiping feels instant
    [prev, next].forEach((n) => n && n.crops.forEach((c) => { const im = new Image(); im.src = c.src; }));
  }

  function setupSong() {
    $("#zoom-in").addEventListener("click", () => { zoomIdx = Math.min(zoomIdx + 1, ZOOMS.length - 1); applyZoom(); });
    $("#zoom-out").addEventListener("click", () => { zoomIdx = Math.max(zoomIdx - 1, 0); applyZoom(); });
    $("#share").addEventListener("click", async () => {
      const url = location.href;
      const title = currentSong ? `${currentSong.tr} · Zemirots` : "Zemirots";
      try {
        if (navigator.share) await navigator.share({ title, url });
        else { await navigator.clipboard.writeText(url); toast("Link copied"); }
      } catch { /* user closed the share sheet */ }
    });
    // swipe between songs
    let sx = 0, sy = 0, st = 0;
    const area = $("#view-song");
    area.addEventListener("touchstart", (e) => {
      if (e.touches.length !== 1) { st = 0; return; }
      sx = e.touches[0].clientX; sy = e.touches[0].clientY; st = Date.now();
    }, { passive: true });
    area.addEventListener("touchend", (e) => {
      if (!st || zoomIdx > 0 || (window.visualViewport && visualViewport.scale > 1.05)) return;
      const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
      if (Date.now() - st < 600 && Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 2) stepSong(dx < 0 ? 1 : -1);
      st = 0;
    }, { passive: true });
  }

  function stepSong(d) {
    if (!currentSong) return;
    const t = songs[currentSong.index + d];
    if (t) go(`#/song/${t.id}`, d);
  }

  /* ------------------------------------------------------------------ flipbook */
  const book = {
    page: +sessionStorage.getItem("zemirot-page") || 1,
    mode: null,
    busy: false,
    built: false,
  };
  const pageImg = (n) => (n >= 1 && n <= N ? D.pages[n - 1].img : null);
  const spreadOf = (p) => (p <= 1 ? 0 : Math.floor(p / 2));
  const spreadPages = (s) => (s === 0 ? [null, 1] : [2 * s, 2 * s + 1 <= N ? 2 * s + 1 : null]);
  const lastSpread = spreadOf(N);

  function buildBook() {
    if (book.built) return;
    book.built = true;
    const strip = $("#strip");
    strip.dir = BOOK_RTL ? "rtl" : "ltr";
    strip.innerHTML = D.pages.map((p) =>
      `<div class="strip-page" data-n="${p.n}"><img src="${p.img}" alt="Page ${esc(p.label)}" loading="lazy" decoding="async" width="${p.w}" height="${p.h}"></div>`).join("");
    $("#book").classList.toggle("rtl", BOOK_RTL);
    const scrub = $("#scrub");
    scrub.max = N;
    scrub.dir = BOOK_RTL ? "rtl" : "ltr";

    // buttons: in a right-to-left book the left arrow moves forward
    const fwdBtn = BOOK_RTL ? $("#flip-prev") : $("#flip-next");
    const backBtn = BOOK_RTL ? $("#flip-next") : $("#flip-prev");
    fwdBtn.setAttribute("aria-label", "Next page");
    backBtn.setAttribute("aria-label", "Previous page");
    fwdBtn.addEventListener("click", () => turn(1));
    backBtn.addEventListener("click", () => turn(-1));
    book.fwdBtn = fwdBtn; book.backBtn = backBtn;

    $(".slot-r").addEventListener("click", () => turn(1));
    $(".slot-l").addEventListener("click", () => turn(-1));
    $("#book").addEventListener("dblclick", openZoom);

    // swipe on the spread view too (tablets in landscape)
    let sx = 0, st = 0;
    $("#book-wrap").addEventListener("touchstart", (e) => { sx = e.touches[0].clientX; st = Date.now(); }, { passive: true });
    $("#book-wrap").addEventListener("touchend", (e) => {
      const dx = e.changedTouches[0].clientX - sx;
      if (Date.now() - st < 600 && Math.abs(dx) > 50) turn((dx > 0) === BOOK_RTL ? 1 : -1);
    }, { passive: true });

    let raf = 0;
    strip.addEventListener("scroll", () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (!strip.clientWidth || book.ignoreScroll || book.mode !== "single") return;
        const i = Math.round(Math.abs(strip.scrollLeft) / strip.clientWidth);
        const n = Math.min(N, Math.max(1, i + 1));
        if (n !== book.page) { book.page = n; afterMove(); }
      });
    }, { passive: true });

    scrub.addEventListener("input", () => { $("#page-label").textContent = labelFor(+scrub.value); });
    scrub.addEventListener("change", () => jump(+scrub.value));

    $("#open-contents").addEventListener("click", openContents);
    $("#open-grid").addEventListener("click", openGrid);
    $("#open-zoom").addEventListener("click", openZoom);

    window.addEventListener("resize", () => { if (current.view === "book") layoutBook(); });
  }

  function chooseMode() {
    const w = innerWidth, h = innerHeight;
    return w >= 860 && w / h >= 1.05 ? "spread" : "single";
  }

  function layoutBook() {
    const mode = chooseMode();
    const reader = $(".reader");
    reader.classList.toggle("single", mode === "single");
    if (mode === "spread") {
      const stage = $("#stage");
      const cs = getComputedStyle(stage);
      const availW = stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const availH = stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      const pw = Math.floor(Math.min(availW / 2, availH * 396 / 612));
      $("#book").style.setProperty("--pw", pw + "px");
    }
    if (mode !== book.mode) {
      book.mode = mode;
      if (mode === "spread") setSpread(spreadOf(book.page));
      else scrollStripTo(book.page, false);
    }
    afterMove();
  }

  function setSlot(slot, n) {
    const img = $("img", slot);
    slot.classList.toggle("empty", !n);
    if (n) { img.src = pageImg(n); img.alt = `Page ${D.pages[n - 1].label}`; }
    else { img.removeAttribute("src"); img.alt = ""; }
  }

  function setSpread(s) {
    const [l, r] = spreadPages(s);
    setSlot($(".slot-l"), l);
    setSlot($(".slot-r"), r);
    const b = $("#book");
    b.classList.toggle("only-r", !l);
    b.classList.toggle("only-l", !r);
    book.page = l || r;
    preload(s);
  }

  function preload(s) {
    for (const t of [s - 1, s + 1, s + 2]) {
      if (t < 0 || t > lastSpread) continue;
      spreadPages(t).forEach((n) => { if (n) { const im = new Image(); im.src = pageImg(n); } });
    }
  }

  function turn(d) {
    if (book.mode === "single") { scrollStripTo(book.page + d, true); return; }
    const s = spreadOf(book.page), t = s + d;
    if (t < 0 || t > lastSpread) return;
    if (book.busy) { book.finish && book.finish(); }
    const bookEl = $("#book");
    const [l, r] = spreadPages(s), [l2, r2] = spreadPages(t);
    const leaf = document.createElement("div");
    leaf.className = "leaf " + (d > 0 ? "fwd" : "back");
    const front = d > 0 ? r : l, back = d > 0 ? l2 : r2;
    leaf.innerHTML = `<div class="face face-front">${front ? `<img src="${pageImg(front)}" alt="">` : ""}</div>
                      <div class="face face-back">${back ? `<img src="${pageImg(back)}" alt="">` : ""}</div>`;
    bookEl.appendChild(leaf);
    // reveal what is underneath the turning leaf right away
    if (d > 0) setSlot($(".slot-r"), r2); else setSlot($(".slot-l"), l2);
    bookEl.classList.toggle("only-r", !l2);
    bookEl.classList.toggle("only-l", !r2);
    book.busy = true;
    book.page = l2 || r2;
    afterMove();

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      const slot = d > 0 ? $(".slot-l") : $(".slot-r"), n = d > 0 ? l2 : r2;
      setSlot(slot, n);
      book.busy = false; book.finish = null;
      // keep the leaf in place until the page under it has painted
      const img = $("img", slot);
      const drop = () => leaf.remove();
      if (n && img.decode) img.decode().then(drop, drop); else drop();
      preload(t);
    };
    book.finish = finish;
    leaf.addEventListener("transitionend", (e) => { if (e.target === leaf) finish(); });
    setTimeout(finish, 1100);
    requestAnimationFrame(() => requestAnimationFrame(() => leaf.classList.add("turning")));
  }

  function scrollStripTo(n, smooth) {
    n = Math.min(N, Math.max(1, n));
    const el = $(`.strip-page[data-n="${n}"]`);
    if (!el) return;
    const strip = $("#strip");
    const left = (n - 1) * strip.clientWidth; // every page is exactly one strip wide
    book.ignoreScroll = !smooth;
    strip.scrollTo({ left: BOOK_RTL ? -left : left, behavior: smooth ? "smooth" : "auto" });
    if (!smooth) { book.page = n; afterMove(); requestAnimationFrame(() => (book.ignoreScroll = false)); }
  }

  function jump(n) {
    n = Math.min(N, Math.max(1, n));
    if (book.mode === "spread") { if (book.busy && book.finish) book.finish(); setSpread(spreadOf(n)); afterMove(); }
    else scrollStripTo(n, false);
  }

  function visiblePages() {
    if (book.mode === "spread") return spreadPages(spreadOf(book.page)).filter(Boolean);
    return [book.page];
  }

  function labelFor(n) {
    if (book.mode === "spread") {
      const ps = spreadPages(spreadOf(n)).filter(Boolean).map((p) => D.pages[p - 1].label);
      const uniq = [...new Set(ps)];
      if (uniq.length === 2 && uniq.every((x) => /^\d+$/.test(x))) return `Pages ${uniq[0]}–${uniq[1]}`;
      return uniq.map((x) => (/^\d+$/.test(x) ? `Page ${x}` : x)).join(" · ");
    }
    const lb = D.pages[n - 1].label;
    return /^\d+$/.test(lb) ? `Page ${lb}` : lb;
  }

  function afterMove() {
    sessionStorage.setItem("zemirot-page", book.page);
    const scrub = $("#scrub");
    scrub.value = book.page;
    $("#page-label").textContent = labelFor(book.page);
    const s = spreadOf(book.page);
    if (book.fwdBtn) {
      book.fwdBtn.disabled = book.mode === "spread" ? s >= lastSpread : book.page >= N;
      book.backBtn.disabled = book.mode === "spread" ? s <= 0 : book.page <= 1;
    }
    const ids = [];
    visiblePages().forEach((p) => D.pages[p - 1].songs.forEach((id) => ids.includes(id) || ids.push(id)));
    const max = book.mode === "single" ? 3 : 7;
    $("#on-page").innerHTML = ids.length
      ? `<span class="lbl">On ${visiblePages().length > 1 ? "these pages" : "this page"}</span>` +
        ids.slice(0, max).map((id) => { const x = byId.get(id); return `<a href="#/song/${x.id}">${x.num ? x.num + ". " : ""}${esc(x.tr)}</a>`; }).join("") +
        (ids.length > max ? `<a href="#" data-more>+${ids.length - max} more</a>` : "")
      : "";
    const more = $("[data-more]", $("#on-page"));
    if (more) more.addEventListener("click", (e) => { e.preventDefault(); openContents(); });
    const h = `#/book/${book.page}`;
    if (current.view === "book" && location.hash !== h) history.replaceState(null, "", h);
  }

  /* overlays */
  let lastFocus = null;
  function openLayer(el) {
    lastFocus = document.activeElement;
    el.hidden = false;
    document.documentElement.style.overflow = "hidden";
    const f = $("input, button", el);
    f && f.focus({ preventScroll: true });
  }
  function closeLayers() {
    $$(".drawer, .overlay").forEach((el) => (el.hidden = true));
    document.documentElement.style.overflow = "";
    lastFocus && lastFocus.focus && lastFocus.focus({ preventScroll: true });
  }
  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]") || e.target.classList.contains("drawer")) closeLayers();
  });

  function openContents() {
    const body = $("#contents-body"), input = $("#contents-search");
    const paint = () => {
      const q = input.value.trim();
      const pick = q ? new Set(search(q).map((s) => s.id)) : null;
      body.innerHTML = D.sections.map((sec) => {
        const items = songs.filter((s) => s.section === sec.id && (!pick || pick.has(s.id)));
        if (!items.length) return "";
        return `<h3>${esc(sec.en)}</h3>` + items.map((s) =>
          `<a href="#/book/${s.page}" data-page="${s.page}"><span class="d-tr">${s.num ? s.num + ". " : ""}${mark(s.tr, q)}</span>
           <span class="d-he" lang="he">${esc(s.he || s.fa)}</span><span class="d-pg">${esc(s.bookPage)}</span></a>`).join("");
      }).join("") || `<p class="empty">Nothing found.</p>`;
    };
    input.value = "";
    input.oninput = paint;
    body.onclick = (e) => {
      const a = e.target.closest("a[data-page]");
      if (!a) return;
      e.preventDefault();
      closeLayers();
      jump(+a.dataset.page);
    };
    paint();
    openLayer($("#contents"));
  }

  function openGrid() {
    const vis = visiblePages();
    $("#grid-body").innerHTML = D.pages.map((p) =>
      `<a href="#/book/${p.n}" data-page="${p.n}" class="${vis.includes(p.n) ? "current" : ""}"><img src="${p.thumb}" alt="" loading="lazy">${esc(p.label)}</a>`).join("");
    $("#grid-body").onclick = (e) => {
      const a = e.target.closest("a[data-page]");
      if (!a) return;
      e.preventDefault();
      closeLayers();
      jump(+a.dataset.page);
    };
    openLayer($("#grid"));
    const cur = $(".grid a.current");
    cur && cur.scrollIntoView({ block: "center" });
  }

  function openZoom() {
    const vis = visiblePages();
    const ordered = BOOK_RTL ? [...vis].reverse() : vis;
    const body = $("#zoom-body");
    body.className = "zoom-body" + (ordered.length > 1 ? " pair" : "");
    body.innerHTML = ordered.map((n) => `<img src="${pageImg(n)}" alt="Page ${esc(D.pages[n - 1].label)}">`).join("");
    body.onclick = (e) => { if (e.target.tagName === "IMG") body.classList.toggle("big"); };
    $("#zoom-title").textContent = labelFor(book.page);
    openLayer($("#zoom"));
  }

  /* ------------------------------------------------------------------ router */
  const current = { view: null, key: null };
  const scrollMemory = {};
  let pendingDir = 0;

  function go(hash, dir = 0) { pendingDir = dir; location.hash = hash; }

  function route() {
    const raw = location.hash.replace(/^#/, "") || "/";
    const [path, qs] = raw.split("?");
    const parts = path.split("/").filter(Boolean);
    const params = new URLSearchParams(qs || "");
    let view = "home", arg = null;
    if (parts[0] === "songs") view = "songs";
    else if (parts[0] === "song" && parts[1]) { view = "song"; arg = decodeURIComponent(parts[1]); }
    else if (parts[0] === "book") { view = "book"; arg = parts[1] ? +parts[1] : null; }

    if (current.key) scrollMemory[current.key] = scrollY;
    const changedView = view !== current.view;
    closeLayers();

    $$(".view").forEach((v) => (v.hidden = v.dataset.view !== view));
    $$("[data-nav]").forEach((a) => a.classList.toggle("active", a.dataset.nav === view || (view === "song" && a.dataset.nav === "songs")));
    document.body.classList.toggle("reading", view === "book");
    document.querySelector('meta[name="theme-color"]').content = view === "book" ? "#17130e" : "#fbf7ee";

    if (view === "home") {
      document.title = "Zemirots · The Ultimate Zemirot Book";
    } else if (view === "songs") {
      listState.q = params.get("q") || "";
      listState.s = sections.has(params.get("s")) ? params.get("s") : "all";
      $("#list-search").value = listState.q;
      renderList(false);
      document.title = "All songs · Zemirots";
    } else if (view === "song") {
      showSong(arg, pendingDir);
    } else if (view === "book") {
      buildBook();
      if (arg) book.page = Math.min(N, Math.max(1, arg));
      book.mode = null; // force a fresh layout
      document.title = "The Book · Zemirots";
      requestAnimationFrame(layoutBook);
    }

    current.view = view;
    current.key = view === "songs" ? "songs:" + (params.toString()) : view === "home" ? "home" : null;
    const saved = current.key && scrollMemory[current.key];
    if (view === "song") scrollTo({ top: 0, behavior: pendingDir && !changedView ? "auto" : "auto" });
    else if (saved != null) requestAnimationFrame(() => scrollTo(0, saved));
    else if (changedView) scrollTo(0, 0);
    pendingDir = 0;
  }

  /* ------------------------------------------------------------------ misc */
  let toastTimer = 0;
  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 2000);
  }

  document.addEventListener("keydown", (e) => {
    const typing = /input|textarea|select/i.test(document.activeElement.tagName);
    if (e.key === "Escape") { closeLayers(); return; }
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "/") {
      const input = current.view === "songs" ? $("#list-search") : current.view === "home" ? $("#hero-search") : null;
      if (input) { e.preventDefault(); input.focus(); input.select(); }
      else if (current.view !== "book") { e.preventDefault(); go("#/songs"); requestAnimationFrame(() => $("#list-search").focus()); }
    }
    if (!$$(".drawer, .overlay").every((el) => el.hidden)) return;
    if (current.view === "book" && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      turn((e.key === "ArrowLeft") === BOOK_RTL ? 1 : -1);
    } else if (current.view === "song" && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      stepSong(e.key === "ArrowRight" ? 1 : -1);
    }
  });

  addEventListener("scroll", () => document.body.classList.toggle("scrolled", scrollY > 4), { passive: true });
  $("#song-prev").addEventListener("click", (e) => { if (currentSong && songs[currentSong.index - 1]) { e.preventDefault(); stepSong(-1); } });
  $("#song-next").addEventListener("click", (e) => { if (currentSong && songs[currentSong.index + 1]) { e.preventDefault(); stepSong(1); } });

  setupHome();
  setupList();
  setupSong();
  addEventListener("hashchange", route);
  route();
})();
