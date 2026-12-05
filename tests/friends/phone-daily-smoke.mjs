// Use the offline production build: npm run build, then npm run preview.
// Set CHROME_PATH to a local Chrome executable. Optional PHONE_SMOKE_URL must be loopback.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import puppeteer from "puppeteer-core";
import { answerWords, DOM_TO_SLOT, drag, placeDecoyOnBoard, readBoard, solve, tap } from "./board.mjs";
import { SEED } from "./daily-fixture.mjs";

const base = new URL(process.env.PHONE_SMOKE_URL || "http://127.0.0.1:4173");
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(base.hostname));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, headless: true });
try {
  const page = await browser.newPage();
  const desktop = process.argv.includes("--desktop");
  const width = desktop ? 1280 : 375;
  const height = desktop ? 800 : 667;
  await page.setViewport({ width, height, deviceScaleFactor: desktop ? 1 : 2, isMobile: !desktop, hasTouch: !desktop });
  await page.emulateTimezone("America/New_York");
  const activate = selector => desktop ? page.click(selector) : page.tap(selector);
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
    assert.deepEqual(size, [width, height, width], stage);
  };
  await page.evaluateOnNewDocument(() => localStorage.setItem("clover_tutorial_seen", "true"));
  await page.goto(base.href);
  await page.waitForSelector("[data-testid=home-daily]");
  await fits("home");
  await activate('button[aria-label="More Games"]');
  await page.waitForSelector("dialog.cv-games-dialog[open]");
  await fits("menu");
  await activate('[aria-label="Close More Games"]');
  await page.waitForSelector("dialog.cv-games-dialog[open]", { hidden: true });

  await activate("[data-testid=home-daily]");
  await page.waitForSelector(".lobby-start");
  await fits("lobby");
  // Register before Start so a short deal can't finish between Puppeteer calls.
  // The latch requires the browser to start the tile's real CSS shuffle animation.
  await page.evaluate(() => {
    window.__clueShuffleStarted = false;
    const onAnimationStart = (event) => {
      if (event.isTrusted && event.animationName === "shuffleSpin" &&
          event.target instanceof Element && event.target.matches(".csurface .ctile")) {
        window.__clueShuffleStarted = true;
        document.removeEventListener("animationstart", onAnimationStart, true);
      }
    };
    document.addEventListener("animationstart", onAnimationStart, true);
  });
  await activate(".lobby-start");
  await page.waitForFunction(() => window.__clueShuffleStarted, {timeout: 10000});
  await page.waitForSelector(".csurface .ctile.spinning", { hidden: true });
  async function submit() {
    await page.waitForSelector("button.sbtn:enabled", { visible: true });
    // On a short screen the board scrolls vertically. Swipe the gutter, then tap
    // only when the real Submit button is hit-testable within the viewport.
    const submitReachable = () => page.$eval("button.sbtn", b => {
      const r = b.getBoundingClientRect();
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b;
    });
    if (desktop) await page.$eval("button.sbtn", button => button.scrollIntoView({block: "center"}));
    for (let i = 0; !desktop && i < 3 && !(await submitReachable()); i++) {
      const finger = await page.touchscreen.touchStart(8, 580);
      for (let y = 560; y >= 280; y -= 20) await finger.move(8, y);
      await finger.end();
      await sleep(150);
    }
    assert.ok(await submitReachable(), "Submit is reachable in the viewport");
    await activate("button.sbtn:enabled");
  }
  await fits("board");
  const gestures = desktop ? { move: drag, rotate: tap } : {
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
  };
  await placeDecoyOnBoard(page, SEED, gestures.move);
  await submit();
  const twoLives = () => document.querySelectorAll(".game-lives .life:not(.lost)").length === 2;
  await page.waitForFunction(twoLives);
  const progress = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("clover_progress_")));
  assert.equal(progress.length, 1, "one in-progress guest daily");
  await page.reload({waitUntil:"networkidle0"});
  await page.waitForSelector(".game .csurface .ctile");
  await page.waitForFunction(twoLives);
  await fits("resumed board");
  await solve(page, SEED, gestures);
  const board = await readBoard(page);
  const expected = answerWords(SEED);
  assert.ok(board.board.every((tile, index) => tile.words.every((word, edge) =>
    word === expected[DOM_TO_SLOT[index]][edge])), "player input solves the offline board");
  await submit();
  await page.waitForSelector(".rs-card", { visible: true, timeout: 20000 });
  await fits("results");
  const stats = await page.evaluate(() => JSON.parse(localStorage.getItem("clover_stats")));
  assert.equal(stats.totalPlayed, 1);
  assert.equal(stats.totalWon, 1);
  const completions = await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem("clover_completions"))));
  assert.equal(completions.length, 1);
  assert.equal(completions[0].solved, true);
  await page.goto(base.href, {waitUntil: "networkidle0"});
  await page.waitForSelector("button[aria-label=Archive]");
  await activate("button[aria-label=Archive]");
  // React may reuse the alert container; loading removes its original retry button.
  const originalRetry = await page.waitForSelector(".arch-empty[role=alert] button.arch-retry", {visible: true});
  await activate("button.arch-retry");
  await page.waitForFunction(original => {
    const replacement = document.querySelector(".arch-empty[role=alert] button.arch-retry");
    return !original.isConnected && replacement !== null && replacement !== original;
  }, {timeout: 10000}, originalRetry);
  await originalRetry.dispose();
  await page.waitForSelector(".arch-empty[role=alert] button.arch-retry", {visible: true});
  await fits("archive");
  assert.equal(await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem("clover_completions")))[0].solved), true);
  assert.deepEqual(errors, []);
  console.log(width + "×" + height, desktop ? "mouse" : "touch", "guest Daily passed menu, start, lost life, reload/resume, solve, stored result, offline archive retry, real shuffle and width.");
} finally {
  await browser.close();
}
