// Refuse to ship anything whose rights aren't cleared.
//
//   node --experimental-strip-types tools/rights/validate.mts [deploy-folder]
//
// Checks the built site (assets/db, index.html, copyright.html) and, if given,
// the folder that will actually be deployed. Exits 1 on any failure.
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DEPLOY = process.argv[2] ? resolve(process.argv[2]) : ROOT;
const policy = JSON.parse(readFileSync(join(ROOT, "data", "rights", "policy.json"), "utf8"));
const manifest = JSON.parse(readFileSync(join(ROOT, "data", "rights", "manifest.json"), "utf8"));
const ALLOWED = new Set(policy.allowedLicenses);
const fails: string[] = [], warns: string[] = [];
const fail = (m: string) => fails.push(m), warn = (m: string) => warns.push(m);

function walk(dir: string, out: string[] = []) {
  for (const f of readdirSync(dir)) {
    if (f === ".git" || f === "node_modules" || f === ".cache") continue;
    const p = join(dir, f);
    statSync(p).isDirectory() ? walk(p, out) : out.push(p);
  }
  return out;
}

// 1. raw third-party data and private build inputs must not be deployed
for (const bad of ["data/zemirotdb", "vendor-local", "local", "data/book-text.json"]) {
  if (existsSync(join(DEPLOY, bad))) fail(`deploy folder contains ${bad} (raw or uncleared data)`);
}

// 1b. printed-page crops of withheld songs must not be deployed (they show the same words)
const cropDir = join(DEPLOY, "assets", "img", "songs");
if (existsSync(cropDir)) {
  const crops = readdirSync(cropDir);
  for (const [id, rec] of Object.entries(manifest) as [string, any][]) {
    if (rec.kind === "book" && !rec.fields.printed?.publish) {
      const leaked = crops.filter((f) => f === `${id}.webp` || f.startsWith(`${id}-`) && /^\d+\.webp$/.test(f.slice(id.length + 1)));
      for (const f of leaked) fail(`deploy folder has printed crop of withheld song: assets/img/songs/${f}`);
    }
  }
}

// 2. no dependency on, or text from, the third-party database in the site or its build
const siteFiles = [join(ROOT, "index.html"), join(ROOT, "copyright.html"), join(ROOT, "tools", "songdb.mts"),
  ...walk(join(ROOT, "assets")).filter((f) => /\.(js|json|css|html)$/.test(f))];
for (const f of siteFiles) {
  const t = readFileSync(f, "utf8");
  if (/zemirotdb|zemirotdatabase/i.test(t)) fail(`${relative(ROOT, f)} still references the third-party database`);
  if (/SOURCE_RE|cleanInfo/.test(t)) fail(`${relative(ROOT, f)} still strips attribution`);
  if (/\.mp3\b/i.test(t)) fail(`${relative(ROOT, f)} links an audio file`);
}

// 3. every song file matches its rights record
const songsDir = join(ROOT, "assets", "db", "songs");
const files = readdirSync(songsDir).filter((f) => f.endsWith(".json"));
const index = JSON.parse(readFileSync(join(ROOT, "assets", "db", "index.json"), "utf8"));
let shown = 0, withheld = 0, translations = 0;
for (const f of files) {
  const s = JSON.parse(readFileSync(join(songsDir, f), "utf8"));
  const rec = manifest[s.id];
  if (!rec) { fail(`${s.id}: no rights record`); continue; }
  const F = rec.fields;
  const hasWords = (s.stanzas || []).some((st: any[]) => st.length);
  if (hasWords && !F.lyrics.publish) fail(`${s.id}: shows words that are not cleared (${F.lyrics.status})`);
  if (!hasWords && F.lyrics.publish && !s.withheld && s.kind === "library") warn(`${s.id}: cleared but no text found`);
  hasWords ? shown++ : withheld++;
  const anyTr = (s.stanzas || []).flat().some((l: any) => l.tr);
  if (anyTr && !F.transliteration.publish) fail(`${s.id}: transliteration shown without clearance`);
  if ((s.stanzas || []).flat().some((l: any) => l.en) && !(F.translation.publish && F.translation.status === "independent"))
    fail(`${s.id}: line translations shown without clearance`);
  if (s.translation) {
    translations++;
    if (!F.translation.publish) fail(`${s.id}: translation not cleared`);
    else if (F.translation.status !== "independent" && !ALLOWED.has(F.translation.license)) fail(`${s.id}: translation license ${F.translation.license} not allowed`);
    if (!(s.credits || []).some((c: any) => c.what === "Translation" && c.license && c.edition)) fail(`${s.id}: translation missing attribution`);
  }
  if (F.lyrics.publish && F.lyrics.source?.license && /CC-BY/.test(F.lyrics.source.license) &&
      !(s.credits || []).some((c: any) => c.what === "Hebrew text")) fail(`${s.id}: CC-BY text missing attribution`);
  if (s.info && !F.notes.publish) fail(`${s.id}: note not cleared`);
  if (s.audio) fail(`${s.id}: audio present`);
  for (const v of s.video || []) {
    const item = (F.videos.items || []).find((i: any) => i.yt === v.yt);
    if (!item?.publish) fail(`${s.id}: video ${v.yt} not cleared`);
  }
  if (s.printed && !F.printed?.publish) fail(`${s.id}: printed page shown for uncleared song`);
}

// 4. every URL that existed before still works
const before: string[] = JSON.parse(readFileSync(join(ROOT, "data", "canon", "published-ids-2026-12-02.json"), "utf8"));
const ids = new Set(files.map((f) => f.replace(/\.json$/, "")));
for (const id of before) {
  if (!ids.has(id) && !(index.redirects?.[id] && ids.has(index.redirects[id]))) fail(`song URL #/song/${id} would break`);
}
for (const [from, to] of Object.entries(index.redirects || {})) if (!ids.has(to as string)) fail(`redirect ${from} -> ${to} is broken`);

// 5. search index covers every song
if (index.songs.length !== files.length) fail(`search index has ${index.songs.length} songs, ${files.length} song files`);
for (const r of index.songs) if (!r.tr && !r.he) fail(`${r.id}: no searchable title`);

// 6. software license notices
if (!existsSync(join(ROOT, "tools", "translit", "LICENSE-zemirot-studio"))) fail("MIT license notice for the transliteration engine is missing");
const policyPage = readFileSync(join(ROOT, "copyright.html"), "utf8");
if (!/LICENSE-zemirot-studio/.test(policyPage)) fail("copyright.html does not link the MIT license notice");
if (/CONTACT_EMAIL_REQUIRED/.test(policyPage)) fail("copyright.html still needs a real contact address for copyright notices");

console.log(`songs: ${files.length} (words shown ${shown}, withheld ${withheld}); licensed translations: ${translations}`);
for (const w of warns.slice(0, 20)) console.log("  warn:", w);
if (warns.length > 20) console.log(`  … ${warns.length - 20} more warnings`);
for (const f of fails.slice(0, 40)) console.log("  FAIL:", f);
if (fails.length > 40) console.log(`  … ${fails.length - 40} more failures`);
console.log(fails.length ? `\n${fails.length} problem(s); do not deploy.` : "\nAll rights checks passed.");
process.exit(fails.length ? 1 : 0);
