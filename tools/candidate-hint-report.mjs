// Read-only report on a file of candidate hint pairs, for use before a hand review.
//
//   node tools/candidate-hint-report.mjs path/to/candidates.json
//   node tools/candidate-hint-report.mjs path/to/candidates.csv [--json]
//
// A candidate is two words (the answer) and one hint. The report lists:
//   1. exact duplicates   - the same two words and hint written identically more than once;
//   2. near duplicates    - the same candidate written differently, where the only
//                           difference is case, punctuation/spacing or word order
//                           (the two answer words swapped, or the hint's words reordered);
//   3. shared hints       - one hint attached to more than one answer.
//
// It only reads the file named on the command line. It writes nothing, changes
// nothing and uses no network. It makes no judgement about which candidate is
// better: every decision stays with the reviewer.
//
// Accepted files
//   .json  any nesting; every object with two words ("a"/"b", "word_a"/"word_b",
//          "wordA"/"wordB") and a hint ("hint", "clue" or "text", or a list under
//          "hints"/"clues" of strings or of objects with one of those fields).
//   .csv   a header row with columns a, b (or "Word A", "Word B") and hint or clue
//          (or numbered columns such as "Clue 1", "Clue 2").
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const WORD_A = ["a", "word_a", "worda", "word a"];
const WORD_B = ["b", "word_b", "wordb", "word b"];
const HINT = ["hint", "clue", "text"];
const HINT_LISTS = ["hints", "clues"];
const text = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
const field = (obj, names) => {
  for (const k of Object.keys(obj)) if (names.includes(k.toLowerCase())) { const t = text(obj[k]); if (t) return t; }
  return null;
};

/** Letters and digits only, upper case: differences of case, punctuation and spacing vanish. */
export const squash = (s) => String(s ?? "").toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
/** The words of a phrase, upper case, punctuation dropped, in alphabetical order. */
export const sortedWords = (s) =>
  String(s ?? "").toUpperCase().replace(/['‘’ʼ]/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean).sort().join(" ");
/** One key for an answer whichever way round its two words are written. */
export const answerKey = (a, b) => [squash(a), squash(b)].sort().join(" + ");

function rowsFromJson(value, where, out) {
  if (Array.isArray(value)) { value.forEach((v, i) => rowsFromJson(v, `${where}[${i}]`, out)); return; }
  if (!value || typeof value !== "object") return;
  const a = field(value, WORD_A), b = field(value, WORD_B);
  if (a && b) {
    const hints = [];
    const one = field(value, HINT);
    if (one) hints.push(one);
    for (const k of Object.keys(value)) {
      if (!HINT_LISTS.includes(k.toLowerCase()) || !Array.isArray(value[k])) continue;
      for (const h of value[k]) { const t = text(h) || (h && typeof h === "object" ? field(h, HINT) : null); if (t) hints.push(t); }
    }
    if (hints.length) for (const hint of hints) out.rows.push({ a, b, hint, where });
    else out.skipped.push(`${where}: two words but no hint`);
    return;
  }
  for (const k of Object.keys(value)) rowsFromJson(value[k], where ? `${where}.${k}` : k, out);
}

/** A small CSV reader: quoted fields, doubled quotes, commas and line breaks inside quotes. */
export function parseCsv(source) {
  const lines = [];
  let row = [], cell = "", quoted = false, line = 1, start = 1;
  const src = source.replace(/^\uFEFF/, "");
  const endRow = () => { row.push(cell); if (row.some((c) => c.trim())) lines.push({ cells: row, line: start }); row = []; cell = ""; };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch === "\n") line++;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && src[i + 1] === "\n") { i++; line++; } endRow(); start = line; }
    else cell += ch;
  }
  if (cell || row.length) endRow();
  return lines;
}

function rowsFromCsv(source, out) {
  const [header, ...body] = parseCsv(source);
  if (!header) return;
  const names = header.cells.map((c) => c.trim().toLowerCase());
  const ia = names.findIndex((n) => WORD_A.includes(n)), ib = names.findIndex((n) => WORD_B.includes(n));
  const hintCols = names.map((n, i) => (/^(hint|clue)( ?\d+)?$/.test(n) ? i : -1)).filter((i) => i > -1);
  if (ia < 0 || ib < 0 || !hintCols.length) throw new Error("the header row needs columns for the two words (a, b) and a hint (hint or clue)");
  for (const { cells, line } of body) {
    const a = text(cells[ia]), b = text(cells[ib]);
    const hints = hintCols.map((i) => text(cells[i])).filter(Boolean);
    if (a && b && hints.length) for (const hint of hints) out.rows.push({ a, b, hint, where: `line ${line}` });
    else out.skipped.push(`line ${line}: needs two words and a hint`);
  }
}

/** Candidate rows { a, b, hint, where } from the text of a .json or .csv file. */
export function readCandidates(source, { csv = false } = {}) {
  const out = { rows: [], skipped: [] };
  if (csv) rowsFromCsv(source, out);
  else rowsFromJson(JSON.parse(source.replace(/^\uFEFF/, "")), "", out);
  return out;
}

// Group rows that share any of the keys keysOf(row) returns (union-find).
function groupBy(rows, keysOf) {
  const parent = rows.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const seen = new Map();
  rows.forEach((r, i) => {
    for (const k of keysOf(r)) { if (seen.has(k)) parent[find(i)] = find(seen.get(k)); else seen.set(k, i); }
  });
  const groups = new Map();
  rows.forEach((r, i) => { const g = find(i); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(r); });
  return [...groups.values()];
}

const written = (r) => `${r.a} + ${r.b} → ${r.hint}`;
const hintKeys = (r) => [`s:${squash(r.hint)}`, `w:${sortedWords(r.hint)}`];

// Which kinds of difference separate the written forms in one group of near duplicates.
function differences(rows) {
  const count = (f) => new Set(rows.map(f)).size;
  const tokens = (s) => s.replace(/['‘’ʼ]/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const byUpper = (x, y) => (x.toUpperCase() < y.toUpperCase() ? -1 : x.toUpperCase() > y.toUpperCase() ? 1 : 0);
  // Letters as written, with punctuation, spacing and every kind of word order taken out.
  const letters = (r) => [[r.a, r.b].map((w) => tokens(w).join("")).sort(byUpper).join("|"), tokens(r.hint).sort(byUpper).join("")].join("|");
  // Punctuation and spacing as written, with the letters taken out.
  const marks = (s) => s.replace(/[\p{L}\p{N}]/gu, "").replace(/\s+/g, " ");
  const punctuation = (r) => [[r.a, r.b].sort((x, y) => byUpper(squash(x), squash(y))).map(marks).join("|"), marks(r.hint)].join("|");
  const kinds = [];
  if (count(letters) > count((r) => letters(r).toUpperCase())) kinds.push("case");
  if (count(punctuation) > 1) kinds.push("punctuation or spacing");
  if (count((r) => `${squash(r.a)}|${squash(r.b)}`) > 1) kinds.push("answer words swapped");
  if (count((r) => squash(r.hint)) > 1) kinds.push("hint word order");
  return kinds;
}

/** The three lists of the report, computed from candidate rows. Pure: no file access. */
export function analyse(rows) {
  const tally = (list) => { const m = new Map(); for (const r of list) { const k = written(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r.where); } return m; };

  const exactDuplicates = [...tally(rows)].filter(([, where]) => where.length > 1).map(([entry, where]) => ({ entry, count: where.length, where }));

  const nearDuplicates = groupBy(rows, (r) => hintKeys(r).map((k) => `${answerKey(r.a, r.b)}|${k}`))
    .map((g) => ({ g, forms: tally(g) }))
    .filter(({ forms }) => forms.size > 1)
    .map(({ g, forms }) => ({ differs: differences(g), variants: [...forms].map(([entry, where]) => ({ entry, where })) }));

  const sharedHints = groupBy(rows, hintKeys)
    .map((g) => {
      const answers = new Map();
      for (const r of g) { const k = answerKey(r.a, r.b); if (!answers.has(k)) answers.set(k, { answer: `${r.a} + ${r.b}`, where: [] }); answers.get(k).where.push(r.where); }
      return { hint: g[0].hint, spellings: [...new Set(g.map((r) => r.hint))], answers: [...answers.values()] };
    })
    .filter((x) => x.answers.length > 1);

  return { candidates: rows.length, exactDuplicates, nearDuplicates, sharedHints };
}

export function formatReport(file, { candidates, exactDuplicates, nearDuplicates, sharedHints }, skipped = []) {
  const L = [`Candidate hint report: ${file}`, `Read ${candidates} candidate${candidates === 1 ? "" : "s"}. Nothing was changed.`, ""];
  const at = (where) => where.join(", ");
  L.push(`1. Exact duplicates: ${exactDuplicates.length}`);
  for (const d of exactDuplicates) L.push(`   ${d.entry}   (${d.count} times: ${at(d.where)})`);
  L.push("", `2. Same candidate written differently (case, punctuation or word order): ${nearDuplicates.length}`);
  for (const n of nearDuplicates) {
    L.push(`   differs by: ${n.differs.join(", ")}`);
    for (const v of n.variants) L.push(`     ${v.entry}   (${at(v.where)})`);
  }
  L.push("", `3. Hints attached to more than one answer: ${sharedHints.length}`);
  for (const s of sharedHints) {
    L.push(`   ${s.spellings.join(" / ")} → ${s.answers.length} answers`);
    for (const a of s.answers) L.push(`     ${a.answer}   (${at(a.where)})`);
  }
  if (skipped.length) { L.push("", `Not checked (${skipped.length} incomplete entr${skipped.length === 1 ? "y" : "ies"}):`); for (const s of skipped) L.push(`   ${s}`); }
  return L.join("\n");
}

function main(argv) {
  const file = argv.find((x) => !x.startsWith("--"));
  if (!file) { console.error("usage: node tools/candidate-hint-report.mjs <candidates.json|candidates.csv> [--json]"); return 2; }
  let found;
  try { found = readCandidates(readFileSync(file, "utf8"), { csv: /\.csv$/i.test(file) }); }
  catch (e) { console.error(`Could not read ${file}: ${e.message}`); return 2; }
  const result = analyse(found.rows);
  console.log(argv.includes("--json") ? JSON.stringify({ file, ...result, skipped: found.skipped }, null, 2) : formatReport(file, result, found.skipped));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
