// Use the offline production build: npm run build, then npm run preview.
// Set CHROME_PATH to a local Chrome executable. Optional PHONE_SMOKE_URL must be loopback.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import puppeteer from "puppeteer-core";
import { answerWords, DOM_TO_SLOT, readBoard, solve } from "./board.mjs";
import { SEED } from "./daily-fixture.mjs";

const base = new URL(process.env.PHONE_SMOKE_URL || "http://127.0.0.1:4173");
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(base.hostname));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, headless: true });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 375, height: 667, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.setRequestInterception(true);
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.origin === base.origin || url.protocol === "data:" || url.protocol === "blob:") return request.continue();
    return request.abort();
  });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const fits = async stage => {
    const size = await page.evaluate(() => [innerWidth, innerHeight, document.documentElement.scrollWidth]);
    assert.deepEqual(size, [375, 667, 375], stage);
  };
  await page.evaluateOnNewDocument(() => localStorage.setItem("clover_tutorial_seen", "true"));
  await page.goto(base.href);
  await page.waitForSelector("[data-testid=home-daily]");
  await fits("home");
  await page.tap('button[aria-label="More Games"]');
  await page.waitForSelector("dialog.cv-games-dialog[open]");
  await fits("menu");
  await page.tap('[aria-label="Close More Games"]');
  await page.waitForSelector("dialog.cv-games-dialog[open]", { hidden: true });

  await page.tap("[data-testid=home-daily]");
  await page.waitForSelector(".lobby-start");
  await fits("lobby");
  await page.tap(".lobby-start");
  // A fresh game deals the cards with an introductory shuffle.
  await page.waitForSelector(".csurface .ctile.spinning");
  await page.waitForSelector(".csurface .ctile.spinning", { hidden: true });
  await fits("board");
  await solve(page, SEED, {
    async move(_page, from, to) {
      const touch = await from.touchStart();
      await to.touchMove(touch);
      await touch.end();
      await sleep(350);
    },
    async rotate(_page, tile) {
      await tile.tap();
      await sleep(450);
    },
  });
  const board = await readBoard(page);
  const expected = answerWords(SEED);
  assert.ok(board.board.every((tile, index) => tile.words.every((word, edge) =>
    word === expected[DOM_TO_SLOT[index]][edge])), "touch gestures solve the offline board");
  await page.waitForSelector("button.sbtn:enabled", { visible: true });
  // On a short screen the board scrolls vertically. Swipe the gutter, then tap
  // only when the real Submit button is hit-testable within the viewport.
  const submitReachable = () => page.$eval("button.sbtn", b => {
    const r = b.getBoundingClientRect();
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b;
  });
  for (let i = 0; i < 3 && !(await submitReachable()); i++) {
    const finger = await page.touchscreen.touchStart(8, 580);
    for (let y = 560; y >= 280; y -= 20) await finger.move(8, y);
    await finger.end();
    await sleep(150);
  }
  assert.ok(await submitReachable(), "Submit is reachable by a vertical swipe");
  await page.tap("button.sbtn:enabled");
  await page.waitForSelector(".rs-card", { visible: true, timeout: 20000 });
  await fits("results");
  const stats = await page.evaluate(() => JSON.parse(localStorage.getItem("clover_stats")));
  assert.equal(stats.totalPlayed, 1);
  assert.equal(stats.totalWon, 1);
  assert.deepEqual(errors, []);
  console.log("375×667 touch guest Daily: home, menu, lobby, board and winning results passed.");
} finally {
  await browser.close();
}
