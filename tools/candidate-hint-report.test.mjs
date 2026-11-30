// node --test tools/candidate-hint-report.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { analyse, readCandidates, parseCsv } from "./candidate-hint-report.mjs";
import { generateBoard, validateBoard } from "../src/unlimited/generate.js";

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, "candidate-hint-report.mjs");
const fixtures = join(here, "fixtures", "candidate-hint-report");
const fixture = (name) => join(fixtures, name);
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
const load = (name) => readCandidates(readFileSync(fixture(name), "utf8"), { csv: name.endsWith(".csv") });
const row = (a, b, hint, where) => ({ a, b, hint, where });

test("exact copies, swapped pairs and formatting variants form a single finding", () => {
  const rows = [
    row("Zorble", "Quindap", "Dreél’s Wub-Moxa", "one"),
    row("Zorble", "Quindap", "Dreél’s Wub-Moxa", "two"),
    row("QUINDAP", "ZORBLE", "DREE\u0301L'S   WUB MOXA", "three"),
  ];
  const shared = row("Zorble", "Merrivax", rows[0].hint, "four");
  assert.deepEqual(analyse([...rows, shared]), { candidates: 4, duplicates: [rows] });
});

test("word order, token boundaries, changed wording, accents and meaningful punctuation survive comparison", () => {
  for (const [one, two] of [
    ["MOXA DREEL", "DREEL MOXA"], ["MOXA MOXA DREEL", "MOXA DREEL"],
    ["WUBWUB", "WUB WUB"], ["WUB'S", "WUBS"], ["DREÉL", "DREEL"],
    ["WUB+MOXA", "WUB MOXA"], ["WUB?", "WUB!"], ["FLOOP", "FLOOPS"],
    ["+", "!"], ["WUB, MOXA", "WUB MOXA"],
  ]) {
    assert.deepEqual(analyse([row("Z", "Q", one), row("Q", "Z", two)]).duplicates, [], one);
  }
});

test("distinct pairs may share a hint, even with a common answer word or display delimiter", () => {
  const rows = [
    row("ZORBLE", "QUINDAP", "FLOOP"), row("ZORBLE", "TOLLUP", "FLOOP"),
    row("ZORBLE + QUINDAP", "TOLLUP", "FLOOP"), row("ZORBLE", "QUINDAP + TOLLUP", "FLOOP"),
    row("WUBWUB", "Q", "FLOOP"), row("WUB WUB", "Q", "FLOOP"),
  ];
  assert.deepEqual(analyse(rows), { candidates: 6, duplicates: [] });
});

test("JSON fixture reports the four redundant proposals with original text and positions", () => {
  const { rows, skipped } = load("candidates.json");
  const result = analyse(rows);
  assert.equal(result.candidates, 15);
  const expected = [[0, 1], [2, 3], [4, 5], [8, 9]];
  assert.deepEqual(result.duplicates, expected.map((indices) => indices.map((i) => rows[i])));
  assert.deepEqual(result.duplicates.map((g) => g.map((r) => r.where)),
    expected.map((indices) => indices.map((i) => `items[${i}]`)));
  assert.deepEqual(skipped, ["items[14]: two words but no hint"]);
});

test("lists of hints identify individual occurrences for the reviewer", () => {
  const { rows } = readCandidates('{"wordA":"Z","wordB":"Q","clue":"FOO","hints":[{"text":"Foo"},"foo"]}');
  assert.deepEqual(analyse(rows).duplicates[0].map((r) => r.where), ["$", "hints[0]", "hints[1]"]);
});

test("CSV handles BOM, numbered clues, quoted commas, line breaks and missing cells", () => {
  assert.deepEqual(parseCsv('a,b\r\n"x, ""y""","p\nq"\n\n').map((l) => l.cells), [["a", "b"], ['x, "y"', "p\nq"]]);
  const { rows, skipped } = load("candidates.csv");
  assert.deepEqual(rows.map((r) => [r.hint, r.where]), [
    ["FLOOP", "line 2, Clue 1"], ["GLIMBER", "line 2, Clue 2"],
    ["floop", "line 3, Clue 1"], ["GLIMBER", "line 4, Clue 1"],
  ]);
  assert.deepEqual(skipped, ["line 6: needs two words and a hint"]);
  assert.deepEqual(analyse(rows).duplicates, [[rows[0], rows[2]]]);
  assert.throws(() => readCandidates("word,meaning\nx,y\n", { csv: true }), /header row needs columns/);
});

test("the board generator accepts each shared-hint owner separately and excludes the collision on one board", () => {
  const words = Array.from({ length: 30 }, (_, index) => `ZORBLE${index}`);
  const pairs = ["WUB-WUB", "WUB WUB", "DREEL", "MOXA", "FLOOP"].map((text, i) => ({
    id: `pair-${i}`, a: words[2 * i], b: words[2 * i + 1], rule: "canonical", hints: [{ text }],
  }));
  const generate = (selected) => generateBoard({ words, pairs: selected }, { seed: 53 });
  assert.equal(generate(pairs.slice(0, 4)), null);
  for (const owner of pairs.slice(0, 2)) {
    const selected = [owner, ...pairs.slice(2)];
    const board = generate(selected);
    assert.ok(board);
    assert.ok(board.reveal.some((r) => r.pairId === owner.id && r.clue === owner.hints[0].text));
    assert.deepEqual(validateBoard(board, { words, pairs: selected }), []);
  }
});

test("CLI text and JSON show only redundant proposals and leave every fixture unchanged", () => {
  const snapshot = () => readdirSync(fixtures).sort().map((name) => [
    name, createHash("sha256").update(readFileSync(fixture(name))).digest("hex"), statSync(fixture(name)).mtimeMs,
  ]);
  const before = snapshot();
  for (const [name, count] of [["candidates.json", 4], ["candidates.csv", 1], ["clean.json", 0]]) {
    const output = run(fixture(name));
    assert.equal(output.status, 0, output.stderr);
    assert.ok(output.stdout.includes(`Redundant proposal groups: ${count}`));
    assert.doesNotMatch(output.stdout, /TRAZZLE|GLIMBER|HASPIRO|more than one answer|shared hints/i);
    const json = run(fixture(name), "--json");
    assert.equal(json.status, 0, json.stderr);
    const { rows, skipped } = load(name);
    assert.deepEqual(JSON.parse(json.stdout), { file: fixture(name), ...analyse(rows), skipped });
  }
  assert.deepEqual(snapshot(), before);
});

test("the report imports only read and path helpers", () => {
  const source = readFileSync(script, "utf8");
  const imports = [...source.matchAll(/^import\s+(.+?)\s+from\s+"(.+?)";$/gm)].map((m) => `${m[1]} from ${m[2]}`);
  assert.deepEqual(imports, ["{ readFileSync } from node:fs", "{ pathToFileURL } from node:url"]);
  assert.doesNotMatch(source, /\bimport\(|\brequire\(|\bfetch\(|child_process|writeFile|appendFile|\brm\(|unlink/);
});

test("a missing path or unreadable file explains itself and exits 2", () => {
  assert.equal(run().status, 2);
  const out = run(fixture("does-not-exist.json"));
  assert.equal(out.status, 2);
  assert.match(out.stderr, /Could not read/);
  assert.equal(out.stdout, "");
});
