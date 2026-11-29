// node --test tools/candidate-hint-report.test.mjs
// Fixtures are invented nonsense words (tools/fixtures/candidate-hint-report/README.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { analyse, readCandidates, parseCsv, formatReport } from "./candidate-hint-report.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, "candidate-hint-report.mjs");
const fixtures = join(here, "fixtures", "candidate-hint-report");
const fixture = (name) => join(fixtures, name);
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
const load = (name) => readCandidates(readFileSync(fixture(name), "utf8"), { csv: name.endsWith(".csv") });
const row = (a, b, hint, where = "t") => ({ a, b, hint, where });
const near = (rows) => analyse(rows).nearDuplicates;

test("exact duplicates: the same words and hint written identically are listed once with every place", () => {
  const { exactDuplicates } = analyse(load("candidates.json").rows);
  assert.deepEqual(exactDuplicates, [{ entry: "ZORBLE + QUINDAP → FLOOP", count: 2, where: ["items[0]", "items[1]"] }]);
});

test("an exact duplicate is not also reported as a near duplicate", () => {
  assert.deepEqual(near([row("ZORBLE", "QUINDAP", "FLOOP"), row("ZORBLE", "QUINDAP", "FLOOP")]), []);
});

test("near duplicates: a difference of case only", () => {
  const [g, ...rest] = near([row("MERRIVAX", "TOLLUP", "Snibbet", "x"), row("MERRIVAX", "TOLLUP", "SNIBBET", "y")]);
  assert.deepEqual(rest, []);
  assert.deepEqual(g.differs, ["case"]);
  assert.deepEqual(g.variants, [{ entry: "MERRIVAX + TOLLUP → Snibbet", where: ["x"] }, { entry: "MERRIVAX + TOLLUP → SNIBBET", where: ["y"] }]);
});

test("near duplicates: a difference of punctuation or spacing only", () => {
  for (const [one, two] of [["WUB-WUB", "WUB WUB"], ["WUBWUB", "WUB WUB"], ["WUB’S", "WUBS"], ["WUB  WUB!", "WUB WUB"]]) {
    const groups = near([row("GRENNOCK", "PLIVVER", one), row("GRENNOCK", "PLIVVER", two)]);
    assert.equal(groups.length, 1, `${one} / ${two}`);
    assert.deepEqual(groups[0].differs, ["punctuation or spacing"], `${one} / ${two}`);
  }
  assert.deepEqual(near([row("CASKET-FENN", "PLIVVER", "OOBIX"), row("CASKET FENN", "PLIVVER", "OOBIX")])[0].differs, ["punctuation or spacing"]);
});

test("near duplicates: a difference of word order only, in the answer or in the hint", () => {
  assert.deepEqual(near([row("KLAMBOR", "YESTRIL", "OOBIX"), row("YESTRIL", "KLAMBOR", "OOBIX")])[0].differs, ["answer words swapped"]);
  assert.deepEqual(near([row("HASPIRO", "VENTLOOM", "DREEL MOXA"), row("HASPIRO", "VENTLOOM", "MOXA DREEL")])[0].differs, ["hint word order"]);
});

test("near duplicates: several kinds of difference at once are all named", () => {
  const [g] = near([row("Klambor", "YESTRIL", "DREEL-MOXA"), row("YESTRIL", "KLAMBOR", "moxa dreel")]);
  assert.deepEqual(g.differs, ["case", "punctuation or spacing", "answer words swapped", "hint word order"]);
});

test("different hints or different answers are not near duplicates", () => {
  assert.deepEqual(near([row("ZORBLE", "QUINDAP", "FLOOP"), row("ZORBLE", "QUINDAP", "FLOOPS")]), []);
  assert.deepEqual(near([row("ZORBLE", "QUINDAP", "FLOOP"), row("ZORBLE", "TOLLUP", "FLOOP")]), []);
  assert.deepEqual(near([row("ZORBLE", "QUINDAP", "DREEL MOXA"), row("ZORBLE", "QUINDAP", "DREEL MOXA MOXA")]), []);
});

test("shared hints: one hint attached to more than one answer, whatever its case, punctuation or word order", () => {
  const { sharedHints } = analyse(load("candidates.json").rows);
  assert.deepEqual(sharedHints, [{
    hint: "TRAZZLE", spellings: ["TRAZZLE", "trazzle"],
    answers: [{ answer: "BRINDLOW + CASKET-FENN", where: ["items[10]"] }, { answer: "DUVORN + EPPLEKIN", where: ["items[11]"] }],
  }]);
  const loose = analyse([row("ZORBLE", "QUINDAP", "DREEL-MOXA"), row("MERRIVAX", "TOLLUP", "moxa dreel"), row("GRENNOCK", "PLIVVER", "Dreel Moxa")]).sharedHints;
  assert.equal(loose.length, 1);
  assert.equal(loose[0].answers.length, 3);
});

test("shared hints: the same answer written both ways round is one answer, not two", () => {
  assert.deepEqual(analyse([row("KLAMBOR", "YESTRIL", "OOBIX"), row("yestril", "klambor", "OOBIX")]).sharedHints, []);
});

test("the whole JSON fixture: each kind of finding appears once and incomplete entries are named", () => {
  const { rows, skipped } = load("candidates.json");
  const r = analyse(rows);
  assert.equal(r.candidates, 15, "13 single hints plus one entry carrying two");
  assert.deepEqual(r.nearDuplicates.map((n) => n.differs), [["case"], ["punctuation or spacing"], ["hint word order"], ["answer words swapped"]]);
  assert.equal(r.exactDuplicates.length, 1);
  assert.equal(r.sharedHints.length, 1);
  assert.deepEqual(skipped, ["items[14]: two words but no hint"]);
});

test("CSV: review-sheet headers, numbered clue columns, quoted commas and line breaks, BOM", () => {
  assert.deepEqual(parseCsv('a,b\r\n"x, ""y""","p\nq"\n\n').map((l) => l.cells), [["a", "b"], ['x, "y"', "p\nq"]]);
  const { rows, skipped } = load("candidates.csv");
  assert.deepEqual(rows.map((r) => [r.a, r.b, r.hint, r.where]), [
    ["ZORBLE", "QUINDAP", "FLOOP", "line 2"], ["ZORBLE", "QUINDAP", "GLIMBER", "line 2"],
    ["QUINDAP", "ZORBLE", "floop", "line 3"], ["MERRIVAX", "TOLLUP", "GLIMBER", "line 4"],
  ]);
  assert.deepEqual(skipped, ["line 6: needs two words and a hint"]);
  const r = analyse(rows);
  assert.deepEqual(r.nearDuplicates.map((n) => n.differs), [["case", "answer words swapped"]]);
  assert.deepEqual(r.sharedHints.map((s) => s.answers.map((a) => a.answer)), [["ZORBLE + QUINDAP", "MERRIVAX + TOLLUP"]]);
  assert.throws(() => readCandidates("word,meaning\nx,y\n", { csv: true }), /header row needs columns/);
});

test("a clean file reports nothing in all three lists", () => {
  const r = analyse(load("clean.json").rows);
  assert.deepEqual([r.exactDuplicates, r.nearDuplicates, r.sharedHints], [[], [], []]);
  assert.match(formatReport("clean.json", r), /1\. Exact duplicates: 0[\s\S]*: 0[\s\S]*more than one answer: 0/);
});

test("command line: prints the three lists, exits 0, and leaves every fixture byte-for-byte unchanged", () => {
  const snapshot = () => readdirSync(fixtures).sort().map((n) => {
    const f = fixture(n);
    return [n, createHash("sha256").update(readFileSync(f)).digest("hex"), statSync(f).mtimeMs];
  });
  const before = snapshot();
  for (const name of ["candidates.json", "candidates.csv"]) {
    const out = run(fixture(name));
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stdout, /Nothing was changed\./);
    assert.match(out.stdout, /1\. Exact duplicates: \d+/);
    assert.match(out.stdout, /2\. Same candidate written differently \(case, punctuation or word order\): (1|4)\n/);
    assert.match(out.stdout, /3\. Hints attached to more than one answer: 1/);
  }
  const json = JSON.parse(run(fixture("candidates.json"), "--json").stdout);
  assert.equal(json.exactDuplicates.length, 1);
  assert.equal(json.nearDuplicates.length, 4);
  assert.equal(json.sharedHints.length, 1);
  assert.deepEqual(snapshot(), before, "files and folder listing are unchanged");
});

test("the script has no way to write: it imports only read and path helpers", () => {
  const source = readFileSync(script, "utf8");
  const imports = [...source.matchAll(/^import\s+(.+?)\s+from\s+"(.+?)";$/gm)].map((m) => `${m[1]} from ${m[2]}`);
  assert.deepEqual(imports, ["{ readFileSync } from node:fs", "{ pathToFileURL } from node:url"]);
  assert.doesNotMatch(source, /\bimport\(|\brequire\(|\bfetch\(|child_process|writeFile|appendFile|\brm\(|unlink/);
});

test("command line: a missing path or unreadable file explains itself and exits 2", () => {
  assert.equal(run().status, 2);
  const out = run(fixture("does-not-exist.json"));
  assert.equal(out.status, 2);
  assert.match(out.stderr, /Could not read/);
  assert.equal(out.stdout, "");
});
