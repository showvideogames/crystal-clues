// The player's day, through the whole app (App.jsx) as a guest, against a
// stand-in for the puzzles table (fetch is stubbed; nothing leaves the test):
//   1. Today's puzzle is the one dated on the player's OWN calendar, in zones
//      either side of UTC, and an open tab moves to the next one at local
//      midnight, or when a phone brings a sleeping tab back the next day.
//   2. The guest streak and counters (Played, Win %, streaks, Lives used), as
//      a player finishes boards on consecutive local days across a
//      daylight-saving change: an extra (archive) win the same day, a loss
//      and a missed day.
//   3. The archive never opens a board before its day has come on the
//      player's calendar: the read policy lets anyone read every row
//      (supabase/migrations/0001_cluevoyance_baseline.sql, puzzles_read_all),
//      so the app's own date check is all that keeps tomorrow's answer hidden.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App.jsx";
import { progressKey } from "./dailyResults.js";

// Node applies a new TZ as soon as it is set, so one file can visit several zones.
const env = globalThis.process.env;
const ORIGINAL_TZ = env.TZ;

// A board in the shape the puzzles table serves (test words, not game content).
const board = (id, date, title, status = "published") => ({
  id, date, title, status, author: "", difficulty: "standard",
  clues: ["HEAT", "TALL", "BLUE", "WILD"],
  cards: {
    c1: { id: "c1", words: ["BLAZE", "RIVER", "CAVE", "WOLF"] },
    c2: { id: "c2", words: ["EMBER", "PEAK", "STORM", "RIVER"] },
    c3: { id: "c3", words: ["CLIFF", "TOWER", "OCEAN", "BOULDER"] },
    c4: { id: "c4", words: ["THUNDER", "BUSH", "SKY", "STORM"] },
    c5: { id: "c5", words: ["FROST", "PINE", "HAWK", "DUNE"] },
    c6: { id: "c6", words: ["GUST", "BLAZE", "TIDE", "CRAG"] },
    c7: { id: "c7", words: ["MARSH", "VALE", "CREST", "SMOKE"] },
  },
  solution: { slotCards: ["c1", "c2", "c3", "c4"], orientations: [0, 0, 0, 0], extraCards: ["c5", "c6", "c7"] },
});

// The puzzles table, answering PostgREST-style queries (eq. filters, order, limit).
let rows = [];
let requests = [];
function serve(list) {
  rows = list;
  requests = [];
  vi.stubGlobal("fetch", vi.fn(async (input) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    requests.push(decodeURIComponent(url.pathname + url.search));
    if (url.pathname !== "/rest/v1/puzzles") return new Response("not here", { status: 404 });
    let out = rows;
    for (const [k, v] of url.searchParams) if (v.startsWith("eq.")) out = out.filter((r) => String(r[k]) === v.slice(3));
    if (url.searchParams.get("order") === "date.desc") out = [...out].sort((a, b) => b.date.localeCompare(a.date));
    if (url.searchParams.get("limit")) out = out.slice(0, Number(url.searchParams.get("limit")));
    return new Response(JSON.stringify(out), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
}
const todayRequests = () => requests.map((r) => /puzzles\?date=eq\.([\d-]+)/.exec(r)?.[1]).filter(Boolean);

let root = null, host = null;
const advance = async (ms) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
async function open(path) {
  window.history.replaceState(null, "", path);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(App)));
  await advance(100);
}
async function close() {
  if (root) await act(async () => root.unmount());
  host?.remove();
  root = host = null;
}
async function click(text) {
  const button = [...host.querySelectorAll("button")].find((b) => b.textContent.trim() === text);
  expect(button, `a "${text}" button`).toBeTruthy();
  await act(async () => button.click());
}
const lobby = () => ({
  title: host.querySelector(".lobby-title")?.textContent ?? null,
  date: host.querySelector(".lobby-date")?.textContent ?? null,
});
// Local wall-clock time in the zone TZ names.
const at = (y, mo, d, h, mi = 0) => vi.setSystemTime(new Date(y, mo - 1, d, h, mi));
function inZone(tz) { env.TZ = tz; }

beforeEach(() => {
  vi.useFakeTimers();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
});
afterEach(async () => {
  await close();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (ORIGINAL_TZ === undefined) delete env.TZ;
  else env.TZ = ORIGINAL_TZ;
  window.history.replaceState(null, "", "/");
});

describe("today's puzzle follows the player's own calendar", () => {
  const days = [board(301, "2026-12-01", "Tuesday's board"), board(302, "2026-12-02", "Wednesday's board")];

  it("west of UTC: late on Tuesday evening it is still Tuesday's board, and Wednesday's opens at local midnight", async () => {
    inZone("America/Los_Angeles");
    at(2026, 12, 1, 23, 59);
    expect(new Date().toISOString()).toBe("2026-12-02T07:59:00.000Z");   // UTC is already Wednesday
    serve(days);
    await open("/today");
    expect(todayRequests()).toEqual(["2026-12-01"]);
    expect(lobby()).toEqual({ title: "Tuesday's board", date: "Tuesday, December 1" });

    await advance(60_000 + 1_500);                 // past local midnight, tab left open
    expect(todayRequests()).toEqual(["2026-12-01", "2026-12-02"]);
    expect(lobby()).toEqual({ title: "Wednesday's board", date: "Wednesday, December 2" });
  });

  it("east of UTC: just after local midnight it is already Wednesday's board", async () => {
    inZone("Pacific/Auckland");
    at(2026, 12, 2, 0, 20);
    expect(new Date().toISOString()).toBe("2026-12-01T11:20:00.000Z");   // UTC is still Tuesday
    serve(days);
    await open("/today");
    expect(todayRequests()).toEqual(["2026-12-02"]);
    expect(lobby().title).toBe("Wednesday's board");
  });

  it("a phone that slept through midnight shows the new day's board as soon as the tab is visible again", async () => {
    inZone("Europe/London");
    at(2026, 12, 1, 22, 0);
    serve(days);
    await open("/today");
    expect(lobby().title).toBe("Tuesday's board");

    // A backgrounded phone tab runs no timers; the clock simply moves on.
    at(2026, 12, 2, 7, 30);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await advance(100);
    expect(todayRequests().at(-1)).toBe("2026-12-02");
    expect(lobby().title).toBe("Wednesday's board");
  });
});

describe("guest streak and stats across real days", () => {
  // Finishes a board through the real game: a saved game in progress with
  // `livesLeft` (earlier wrong guesses already spent the rest) whose board is
  // the answer (a win) or two cards swapped (a loss on the last life), then Submit.
  async function finish(path, puzzle, { win, livesLeft = win ? 3 : 1 }) {
    const answer = puzzle.solution.slotCards.map((cardId, i) => ({ cardId, orientation: puzzle.solution.orientations[i] }));
    const miss = [["⚫", "⚫"], ["⚫", "⚫"]];
    // The save sits where the app keeps a guest's unfinished official board.
    localStorage.setItem(progressKey(puzzle.id), JSON.stringify({
      totalSlots: 4, difficulty: "easy", clues: puzzle.clues, locked: [],
      slots: win ? answer : [answer[1], answer[0], answer[2], answer[3]],
      lives: livesLeft, guessHistory: Array.from({ length: 3 - livesLeft }, () => miss),
    }));
    await open(path);
    await click("Submit");
    await advance(15_000);
    await close();
  }
  async function myStats() {
    await open("/");
    await act(async () => host.querySelector('[data-testid="stats-button"]').click());
    const figures = Object.fromEntries([...host.querySelectorAll(".rs-fig")]
      .map((f) => [f.querySelector("dt").textContent, f.querySelector("dd").textContent]));
    figures.livesUsed = [...host.querySelectorAll(".rs-row")].map((r) => r.getAttribute("aria-label"));
    await close();
    return figures;
  }

  it("restarts an active guest streak at one after a missed local day", async () => {
    inZone("America/New_York");
    const sun = board(403, "2026-11-01", "Sunday");
    const mon = board(404, "2026-11-02", "Monday");
    const tue = board(405, "2026-11-03", "Tuesday");
    const wed = board(406, "2026-11-04", "Wednesday");
    serve([sun, mon, tue, wed]);

    at(2026, 11, 1, 18);
    await finish("/today", sun, { win: true });
    at(2026, 11, 2, 18);
    await finish("/today", mon, { win: true });
    expect(await myStats()).toMatchObject({ Played: "2", "Current streak": "2", "Best streak": "2" });

    // Tuesday's board was available, but the guest returns on Wednesday.
    at(2026, 11, 4, 18);
    await finish("/today", wed, { win: true });
    expect(await myStats()).toMatchObject({ Played: "3", "Win %": "100%", "Current streak": "1", "Best streak": "2" });
  });

  it("counts days with a win on the local calendar, through the clocks going back", async () => {
    inZone("America/New_York");                   // clocks go back at 02:00 on Sunday 2026-11-01 (a 25-hour day)
    const fri = board(401, "2026-10-30", "Friday");
    const sat = board(402, "2026-10-31", "Saturday");
    const sun = board(403, "2026-11-01", "Sunday");
    const mon = board(404, "2026-11-02", "Monday");
    const wed = board(406, "2026-11-04", "Wednesday");
    serve([fri, sat, sun, mon, wed]);

    at(2026, 10, 31, 21, 0);
    await finish("/today", sat, { win: true });
    expect(await myStats()).toMatchObject({ Played: "1", "Win %": "100%", "Current streak": "1", "Best streak": "1" });

    at(2026, 11, 1, 23, 30);                       // late on the long day: 27.5 hours later
    expect(new Date().toISOString()).toBe("2026-11-02T04:30:00.000Z");
    await finish("/today", sun, { win: true });
    expect(await myStats()).toMatchObject({ Played: "2", "Current streak": "2", "Best streak": "2" });

    // A second win the same day (an archive board) is another game, not another day.
    at(2026, 11, 1, 23, 45);
    await finish(`/archive/${fri.id}`, fri, { win: true });
    expect(await myStats()).toMatchObject({ Played: "3", "Win %": "100%", "Current streak": "2", "Best streak": "2" });

    at(2026, 11, 2, 19, 0);
    await finish("/today", mon, { win: false });
    expect(await myStats()).toMatchObject({ Played: "4", "Win %": "75%", "Current streak": "0", "Best streak": "2" });

    at(2026, 11, 4, 8, 0);                         // Tuesday missed
    await finish("/today", wed, { win: true, livesLeft: 2 });   // one wrong guess first
    expect(await myStats()).toEqual({
      Played: "5", "Win %": "80%", "Current streak": "1", "Best streak": "2",
      livesUsed: ["0 lives used: 3 puzzles", "1 life used: 1 puzzle", "2 lives used: 0 puzzles", "Not solved: 1 puzzle"],
    });
  });
});

describe("the archive keeps boards hidden until their day", () => {
  // 21:00 on Tuesday in California is already 05:00 on Wednesday in UTC.
  const past = board(501, "2026-11-30", "Monday's board");
  const today = board(502, "2026-12-01", "Tuesday's board");
  const tomorrow = board(503, "2026-12-02", "Wednesday's board");
  const draft = board(504, "2026-11-27", "A draft", "draft");
  const later = board(505, "2027-01-05", "January's board");
  const dayButton = (day) => [...host.querySelectorAll(".arch-day")].find((b) => b.querySelector(".arch-day-num").textContent === String(day));

  beforeEach(() => {
    inZone("America/Los_Angeles");
    at(2026, 12, 1, 21, 0);
    expect(new Date().toISOString()).toBe("2026-12-02T05:00:00.000Z");
    serve([past, today, tomorrow, draft, later]);
  });

  it("lists only published boards dated up to today on the player's calendar", async () => {
    await open("/archive");
    expect(host.querySelector(".arch-monthtitle").textContent).toBe("December 2026");   // not January
    expect(host.querySelector(".arch-monthmeta").textContent).toBe("1 published puzzle");
    expect(dayButton(1).disabled).toBe(false);
    expect(dayButton(1).getAttribute("aria-label")).toBe("December 1, today: Tuesday's board");
    expect(dayButton(2).disabled).toBe(true);
    expect(dayButton(2).title).toBe("2026-12-02");                                          // no title, no way in
    expect(host.textContent).not.toContain("Wednesday's board");

    await click("‹");
    expect(host.querySelector(".arch-monthtitle").textContent).toBe("November 2026");
    expect(dayButton(30).disabled).toBe(false);
    expect(dayButton(27).disabled).toBe(true);                                              // a draft is not out
    expect(dayButton(28).disabled).toBe(true);                                              // a day with no board
    expect(host.textContent).not.toContain("A draft");
  });

  it("an address for tomorrow's board goes back to the archive without showing it", async () => {
    await open(`/archive/${tomorrow.id}`);
    expect(window.location.pathname).toBe("/archive");
    expect(host.textContent).not.toContain("Wednesday's board");
    expect(host.querySelector(".cslot")).toBeNull();

    await close();
    await open(`/archive/${past.id}`);                                                     // a past board still opens
    expect(window.location.pathname).toBe(`/archive/${past.id}`);
    expect(host.querySelectorAll(".cslot").length).toBeGreaterThan(0);
  });
});
