// Read-only report on a file of candidate hint pairs, for use before a hand review.
//
//   node tools/candidate-hint-report.mjs path/to/candidates.json
//   node tools/candidate-hint-report.mjs path/to/candidates.csv [--json]
//
// A finding groups all occurrences of the same unordered answer pair and hint.
// Hint word order and meaningful punctuation are preserved. Run this privately:
// the report prints the original candidate text and its location in the file.
// The tool only reads the named file and leaves all decisions to the reviewer.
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

// Keep token boundaries, accents and symbols. A hyphen joining two words and
// a space can be formatting variants; dropping the boundary can change the hint.
function formattingKey(value) {
  return value.normalize("NFC").toLowerCase()
    .replace(/[‘’]/gu, "'")
    .replace(/(?<=\p{L})[-‐‑](?=\p{L})/gu, " ")
    .trim().replace(/\s+/gu, " ");
}

function rowsFromJson(value, where, out) {
  if (Array.isArray(value)) { value.forEach((v, i) => rowsFromJson(v, `${where}[${i}]`, out)); return; }
  if (!value || typeof value !== "object") return;
  const a = field(value, WORD_A), b = field(value, WORD_B);
  if (a && b) {
    const start = out.rows.length;
    const one = field(value, HINT);
    if (one) out.rows.push({ a, b, hint: one, where: where || "$" });
    for (const k of Object.keys(value)) {
      if (!HINT_LISTS.includes(k.toLowerCase()) || !Array.isArray(value[k])) continue;
      value[k].forEach((h, index) => {
        const hint = text(h) || (h && typeof h === "object" ? field(h, HINT) : null);
        if (hint) out.rows.push({ a, b, hint, where: `${where ? where + "." : ""}${k}[${index}]` });
      });
    }
    if (out.rows.length === start) out.skipped.push(`${where}: two words but no hint`);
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
    const filled = hintCols.filter((i) => text(cells[i]));
    if (a && b && filled.length) {
      for (const i of filled) {
        const where = `line ${line}, ${header.cells[i].trim()}`;
        out.rows.push({ a, b, hint: text(cells[i]), where });
      }
    } else out.skipped.push(`line ${line}: needs two words and a hint`);
  }
}

/** Candidate rows { a, b, hint, where } from the text of a .json or .csv file. */
export function readCandidates(source, { csv = false } = {}) {
  const out = { rows: [], skipped: [] };
  if (csv) rowsFromCsv(source, out);
  else rowsFromJson(JSON.parse(source.replace(/^\uFEFF/, "")), "", out);
  return out;
}

/** Report each redundant proposal once, with all original occurrences in input order. */
export function analyse(rows) {
  const groups = new Map();
  for (const row of rows) {
    const pair = [formattingKey(row.a), formattingKey(row.b)].sort();
    const key = JSON.stringify([...pair, formattingKey(row.hint)]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return { candidates: rows.length, duplicates: [...groups.values()].filter((group) => group.length > 1) };
}

export function formatReport(file, { candidates, duplicates }, skipped = []) {
  const lines = [
    `Candidate hint report: ${file}`,
    `Candidates read: ${candidates}`,
    `Redundant proposal groups: ${duplicates.length}`,
  ];
  for (const group of duplicates) {
    lines.push("", `${group.length} occurrences:`);
    for (const { a, b, hint, where } of group) {
      lines.push(`  ${where}: ${a} + ${b} → ${hint}`);
    }
  }
  if (skipped.length) lines.push("", `Incomplete entries skipped: ${skipped.length}`);
  return lines.join("\n");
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
