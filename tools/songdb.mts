// Build the site's song database: every book song (text from the PDF) plus the
// Zemirot Database library, with transliteration for every Hebrew line.
//
//   node --experimental-strip-types tools/songdb.mts
//
// Reads   assets/data.js, data/book-text.json, data/zemirotdb/
// Writes  assets/db/index.json        one light row per song, for lists and search
//         assets/db/songs/<id>.json   full text of one song, loaded when opened
import { readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { transliterate } from "./translit/translit.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DB = join(ROOT, "data", "zemirotdb");
const OUT = join(ROOT, "assets", "db");
const DIALECTS = ["modern", "ashkenazi", "mizrahi"] as const;

type Line = { he?: string; lead?: string; note?: boolean; text?: string; tr?: Record<string, string>; en?: string };

const readJson = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const dataJs = readFileSync(join(ROOT, "assets", "data.js"), "utf8");
const book = JSON.parse(dataJs.slice(dataJs.indexOf("{"), dataJs.lastIndexOf("}") + 1));
const bookText: Record<string, Line[][]> = readJson(join(ROOT, "data", "book-text.json"));

// ---------------------------------------------------------------- helpers
const FINALS: Record<string, string> = { "ך": "כ", "ם": "מ", "ן": "נ", "ף": "פ", "ץ": "צ" };
const bare = (s: string) =>
  (s || "").normalize("NFD").replace(/[֑-ׇ]/g, "").replace(/[ךםןףץ]/g, (c) => FINALS[c]);
const words = (s: string) =>
  bare(s).replace(/יהוה/g, "ה").split(/[^א-ת]+/).filter((w) => w.length >= 2);
const hasHebrew = (s: string) => /[א-ת]/.test(s || "");
// Notes are shown on the site without naming where they came from.
const SOURCE_RE = /zemirot\s*(database|studio)|zemirotdatabase/i;
const cleanInfo = (t: string) => (t || "").split(/\n\s*\n/).map((para) =>
  para.split(/(?<=[.!?])\s+/).filter((sent) => !SOURCE_RE.test(sent)).join(" ").trim()).filter(Boolean).join("\n\n");
const plain = (s: string) => (s || "").normalize("NFD").replace(/[֑-ׇ]/g, "").replace(/\s+/g, " ").trim();

function translitLine(he: string, lang = "he") {
  if (lang !== "he" || !hasHebrew(he)) return undefined;
  const tr: Record<string, string> = {};
  for (const d of DIALECTS) tr[d] = transliterate(he, d);
  return tr;
}

// ---------------------------------------------------------------- the library
type DbSong = Record<string, any>;
const dbSongs: DbSong[] = [];
for (const dir of [join(DB, "songs"), join(DB, "baqashot", "songs")]) {
  for (const f of readdirSync(dir)) if (f.endsWith(".json")) dbSongs.push(readJson(join(dir, f)));
}
const dbText = (d: DbSong) => (d.vocalizedHe || d.hebrew || "") as string;
const dbWords = new Map(dbSongs.map((d) => [d.id, new Set(words(dbText(d)))]));
const dbTitle = new Map(dbSongs.map((d) => [d.id, bare(d.titleHe || "").replace(/[^א-ת ]/g, "").trim()]));

// ---------------------------------------------------------------- pair book songs with the library
function bestMatch(song: any, text: Line[][]) {
  const bw = words(text.flat().map((l) => l.he || "").join(" "));
  if (bw.length < 2) return null;
  const set = new Set(bw);
  const title = bare(song.he || "").replace(/[^א-ת ]/g, "").trim();
  let best: { d: DbSong; score: number } | null = null;
  for (const d of dbSongs) {
    if (d.language !== "he") continue;
    const dw = dbWords.get(d.id)!;
    let hit = 0;
    for (const w of set) if (dw.has(w)) hit++;
    const score = hit / set.size;
    const t = dbTitle.get(d.id)!;
    const titled = !!title && !!t && (t.startsWith(title) || title.startsWith(t));
    const ok = titled ? score >= 0.45 : set.size >= 8 && score >= 0.8;
    if (ok && (!best || score + (titled ? 0.2 : 0) > best.score)) best = { d, score: score + (titled ? 0.2 : 0) };
  }
  return best?.d ?? null;
}

// ---------------------------------------------------------------- write
if (existsSync(OUT)) rmSync(OUT, { recursive: true });
mkdirSync(join(OUT, "songs"), { recursive: true });

const index: any[] = [];
const claimed = new Map<number, string>(); // db id -> book id

function recordingsOf(d: DbSong) {
  return {
    audio: (d.recordings || []).filter((r: any) => r.audioUrl).slice(0, 6)
      .map((r: any) => ({ url: r.audioUrl, label: SOURCE_RE.test(r.description || "") ? "" : r.description || "" })),
    video: (d.videos || []).filter((v: any) => v.provider === "youtube" && v.videoId).slice(0, 3)
      .map((v: any) => ({ yt: v.videoId })),
  };
}

function dbStanzas(d: DbSong) {
  const he = dbText(d).replace(/\r/g, "").split("\n");
  const en = ((d.translation || "") as string).replace(/\r/g, "").split("\n");
  const heLines = he.filter((l) => l.trim());
  const enLines = en.filter((l) => l.trim());
  const aligned = enLines.length > 0 && enLines.length === heLines.length;
  const stanzas: Line[][] = [];
  let cur: Line[] = [];
  let k = 0;
  for (const raw of he) {
    const l = raw.trim();
    if (/^https?:\/\//i.test(l)) continue;
    if (!l) { if (cur.length) stanzas.push(cur); cur = []; continue; }
    const line: Line = hasHebrew(l) ? { he: l } : { text: l };
    if (line.he) line.tr = translitLine(l, d.language);
    if (aligned) line.en = enLines[k];
    k++;
    cur.push(line);
  }
  if (cur.length) stanzas.push(cur);
  // Many entries put a blank line after every line. Then regroup into verses
  // that end where the Hebrew does (at ':' or '.').
  const singles = stanzas.filter((st) => st.length === 1).length;
  if (stanzas.length > 3 && singles / stanzas.length >= 0.7) {
    const flat = stanzas.flat();
    const regrouped: Line[][] = [];
    let buf: Line[] = [];
    for (const l of flat) {
      buf.push(l);
      if (/[:׃]\s*$/.test(l.he || l.text || "") || buf.length >= 6) { regrouped.push(buf); buf = []; }
    }
    if (buf.length) regrouped.push(buf);
    return { stanzas: regrouped, aligned };
  }
  return { stanzas, aligned };
}

const firstLine = (st: Line[][]) => {
  const l = st.flat().find((x) => (x.he || x.text) && !x.note);
  return l ? plain(l.he || l.text || "").slice(0, 90) : "";
};

// book songs
let paired = 0;
for (const s of book.songs) {
  const text = bookText[s.id] || [];
  const poetic = ["fast", "slow", "zemirot", "havdalah"].includes(s.section);
  const stanzas = text.map((st) => st.flatMap((l) => {
    // one phrase per line, like a songbook: break long verses at their commas
    if (poetic && l.he && !l.note && l.he.length > 55 && l.he.includes(", ")) {
      const parts = l.he.split(/(?<=,)\s+/);
      return parts.map((he, i) => {
        const out: Line = { he };
        if (i === 0 && l.lead && he.startsWith(l.lead)) out.lead = l.lead;
        out.tr = translitLine(he);
        return out;
      });
    }
    const out: Line = { ...l };
    if (l.he) out.tr = translitLine(l.he);
    return [out];
  }));
  const d = s.section === "persian" ? null : bestMatch(s, text);
  const extra: any = {};
  if (d) {
    paired++;
    claimed.set(d.id, s.id);
    const bookCount = words(text.flat().map((l) => l.he || "").join(" ")).length;
    const dbCount = words(dbText(d)).length;
    if (d.translation && dbCount <= bookCount * 2.2) extra.translation = cleanInfo(d.translation);
    if (cleanInfo(d.information)) extra.info = cleanInfo(d.information);
    Object.assign(extra, recordingsOf(d));
  }
  const song = {
    id: s.id, kind: "book", section: s.section, num: s.num, he: s.he, tr: s.tr, en: s.en, fa: s.fa,
    page: s.page, bookPage: s.bookPage, stanzas, ...extra,
  };
  writeFileSync(join(OUT, "songs", `${s.id}.json`), JSON.stringify(song));
  index.push({
    id: s.id, k: "book", sec: s.section, num: s.num || undefined, he: s.he || undefined, tr: s.tr,
    en: s.en || undefined, fa: s.fa || undefined, aka: s.aka || undefined, first: firstLine(stanzas),
    pg: s.bookPage, au: extra.audio?.length ? 1 : undefined, tl: extra.translation ? 1 : undefined,
    occ: d?.occasions?.length ? d.occasions : undefined,
  });
}

// library songs (skip ones that are already in the book)
const lib: any[] = [];
for (const d of dbSongs) {
  if (claimed.has(d.id)) continue;
  const { stanzas, aligned } = dbStanzas(d);
  if (!stanzas.length) continue;
  const id = `z${d.id}`;
  const tr = (d.titleTranslit?.modern || d.titleEn || "").trim();
  const song: any = {
    id, kind: "library", he: d.titleHe || "", tr, en: d.titleEn && d.titleEn !== tr ? d.titleEn : "",
    occasions: d.occasions || [], traditions: d.traditions || [], language: d.language,
    stanzas, info: cleanInfo(d.information), ...recordingsOf(d),
  };
  if (d.translation && !aligned) song.translation = cleanInfo(d.translation);
  writeFileSync(join(OUT, "songs", `${id}.json`), JSON.stringify(song));
  lib.push({
    id, k: "lib", he: d.titleHe || undefined, tr, en: song.en || undefined, first: firstLine(stanzas),
    occ: d.occasions?.length ? d.occasions : undefined, trad: d.traditions?.length ? d.traditions : undefined,
    au: song.audio.length ? 1 : undefined, tl: d.translation ? 1 : undefined,
  });
}
lib.sort((a, b) => (a.tr || "").localeCompare(b.tr || "", "en", { sensitivity: "base" }));

const redirects = Object.fromEntries([...claimed].map(([dbId, bookId]) => [`z${dbId}`, bookId]));
writeFileSync(join(OUT, "index.json"), JSON.stringify({ songs: [...index, ...lib], redirects }));
console.log(`${index.length} book songs (${paired} paired with the library), ${lib.length} more library songs`);
