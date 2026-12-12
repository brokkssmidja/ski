import assert from "node:assert/strict";
import test from "node:test";
import {
  athleteDiff,
  countsLine,
  commonStartMs,
  delayFromClock,
  delayFromTap,
  elapsedAt,
  formatElapsed,
  parseElapsed,
  emptyMarks,
  feedInstant,
  observeMarks,
  parseStartInterval,
  skierTiming,
  venueInstant,
  emptyHeatLog,
  emptyStartLog,
  explicitStartMs,
  heatStartMs,
  observeHeatStarts,
  syncHeatTap,
  formatDiff,
  formatTvDelay,
  parseTvDelayInput,
  parseRaceClock,
  raceGun,
  syncDelayFromClock,
  holdMessage,
  livePayloadOk,
  nationFlag,
  nextStarters,
  nudgeDelay,
  observeStarts,
  onCourse,
  parseRaceTime,
  parseTvDelay,
  pollDelay,
  pushSnapshot,
  pruneSnapshots,
  recentStarters,
  cardStatus,
  relayUrl,
  runLabel,
  serializeTvDelay,
  snapshotAt,
  startFor,
  syncReady,
  timesNote,
  topResults,
  updatedAgo,
  TV_DELAY_MAX_MS,
} from "../live.js";

const leader = {
  rank: 1,
  bib: 4,
  name: "Lucas PINHEIRO BRAATHEN",
  nation: "BRA",
  time: "52.40",
  timeMs: 52400,
  diff: "0.00",
};

test("relay url asks for the live codex, a top 10, and five upcoming starters", () => {
  const url = new URL(relayUrl("al0001"));
  assert.equal(url.origin, "https://relay.olaforsstromolsson.workers.dev");
  assert.equal(url.pathname, "/fis/live");
  assert.equal(url.searchParams.get("codex"), "al0001");
  assert.equal(url.searchParams.get("top"), "10");
  assert.equal(url.searchParams.get("next"), "5");
  assert.equal(new URL(relayUrl("al5001")).searchParams.get("codex"), "al5001");
});

test("only a real race status is a panel payload", () => {
  assert.equal(livePayloadOk({ status: "between_runs", codex: "al0001" }, "al0001"), true);
  assert.equal(livePayloadOk({ status: "live", codex: "al5001" }, "al5001"), true);
  assert.equal(livePayloadOk({ status: "scheduled", codex: "AL0001" }, "al0001"), true);
  assert.equal(livePayloadOk({ status: "finished", codex: "al0001" }, "al0001"), true);
  assert.equal(livePayloadOk({ status: "upstream_error", codex: "al0001" }, "al0001"), false);
  assert.equal(livePayloadOk({ status: "not_found", codex: "cc0578" }, "cc0578"), false);
  assert.equal(livePayloadOk({ status: "live", codex: "al5001" }, "al0001"), false);
  assert.equal(livePayloadOk(null, "al0001"), false);
});

test("poll cadence follows the run, the tab, and relay errors", () => {
  assert.equal(pollDelay("live"), 5_000);
  assert.equal(pollDelay("scheduled"), 5_000);
  assert.equal(pollDelay("between_runs"), 60_000);
  assert.equal(pollDelay("finished"), null);
  assert.equal(pollDelay("live", { hidden: true }), null);
  assert.equal(pollDelay("between_runs", { hidden: true }), null);
  assert.equal(pollDelay(null, { pulsing: true }), 5_000);
  assert.equal(pollDelay(null, { pulsing: false }), 60_000);
  assert.equal(pollDelay("live", { error: "upstream_error" }), 5_000);
  assert.equal(pollDelay("between_runs", { error: "http" }), 60_000);
  assert.equal(pollDelay(null, { error: "http", pulsing: false }), 60_000);
  assert.equal(pollDelay(null, { error: "not_found", pulsing: true }), 60_000);
  assert.equal(pollDelay("finished", { error: "http" }), null);
});

test("a finished relay replaces Underway on the race card", () => {
  const official = { status: "finished", message: "Race completed - Official results" };
  assert.equal(cardStatus("Underway", official), "Finished");
  assert.equal(cardStatus("Underway", { status: "finished" }), "Finished");
  assert.equal(cardStatus("Starts in 3m 00s", official), "Finished");
  assert.equal(cardStatus("Run 1 done · Run 2 at 1:30 PM CET", official), "Finished");
  assert.equal(cardStatus("Underway", { status: "live" }), "Underway");
  assert.equal(cardStatus("Starts in 3m 00s", { status: "live" }), "Underway");
  assert.equal(cardStatus("Run 1 done · Run 2 at 1:30 PM CET", { status: "between_runs" }), "Run 1 done · Run 2 at 1:30 PM CET");
  assert.equal(cardStatus("Underway", { status: "between_runs" }), "Between runs");
  assert.equal(cardStatus("Starts in 10m 00s", { status: "scheduled" }), "Starts in 10m 00s");
  assert.equal(cardStatus("Underway", { status: "scheduled" }), "Scheduled");
  assert.equal(cardStatus("Underway", null), "Underway");
  assert.equal(cardStatus("Underway", { status: "not_found" }), "Underway");
});

test("updated stamp counts seconds from fetchedAt", () => {
  const now = new Date("2026-10-25T11:33:20.000Z");
  assert.equal(updatedAgo("2026-10-25T11:33:12.611Z", now), "updated 7 s ago");
  assert.equal(updatedAgo("2026-10-25T11:33:20.000Z", now), "updated 0 s ago");
  assert.equal(updatedAgo("2026-10-25T11:34:00.000Z", now), "updated 0 s ago");
  assert.equal(updatedAgo("nope", now), "");
});

test("gaps use the relay diff, otherwise the clock", () => {
  assert.equal(parseRaceTime("52.40"), 52400);
  assert.equal(parseRaceTime("2:14.82"), 134820);
  assert.equal(parseRaceTime("1:02.03"), 62030);
  assert.equal(parseRaceTime(""), null);
  assert.equal(formatDiff(0), "0.00");
  assert.equal(formatDiff(830), "+0.83");
  assert.equal(formatDiff(2990), "+2.99");
  assert.equal(formatDiff(62100), "+1:02.10");
  assert.equal(athleteDiff({ diff: "+0.83", time: "2:15.65" }, { time: "2:14.82" }), "+0.83");
  assert.equal(
    athleteDiff({ time: "55.39", rank: 59, nation: "AUT" }, leader),
    "+2.99",
  );
  assert.equal(athleteDiff({ status: "dnf" }, leader), "");
});

test("panel slices on-course, the next three, and the top 10", () => {
  const payload = {
    run: 1,
    runs: 2,
    onCourse: [],
    nextOnCourse: [
      { pos: 1, bib: 18, name: "Anton GRAMMEL", nation: "GER" },
      { pos: 2, bib: 49, name: "Rasmus BAKKEVIG", nation: "NOR" },
      { pos: 3, bib: 20, name: "Alban ELEZI CANNAFERINA", nation: "FRA" },
      { pos: 4, bib: 43, name: "Lenz HAECHLER", nation: "SUI" },
      { pos: 5, bib: 55, name: "Eduard HALLBERG", nation: "FIN" },
    ],
    results: Array.from({ length: 12 }, (_, i) => ({ rank: i + 1, name: `R${i + 1}` })),
    counts: { starters: 69, finished: 65, dnf: 4, remaining: 0 },
  };
  assert.deepEqual(onCourse(payload), []);
  assert.deepEqual(nextStarters(payload).map((row) => row.bib), [18, 49, 20]);
  assert.equal(topResults(payload).length, 10);
  assert.equal(topResults(payload)[0].rank, 1);
  assert.equal(runLabel(payload), "Run 1 of 2");
  assert.equal(timesNote(payload), "");
  assert.equal(timesNote({ run: 2, runs: 2 }), "Run 2 times are combined totals.");
  assert.equal(
    timesNote({ run: 2, timesNote: "Run 2+ times are cumulative (total) times, as FIS reports them" }),
    "Run 2+ times are cumulative (total) times, as FIS reports them",
  );
  assert.equal(countsLine(payload), "65 of 69 finished · 4 DNF");
  assert.equal(nationFlag("BRA"), "🇧🇷");
  assert.equal(nationFlag("SUI"), "🇨🇭");
  assert.equal(nationFlag("USA"), "🇺🇸");
  assert.equal(nationFlag("ZZZ"), "");
});

const lamure = { bib: 23, name: "Marie LAMURE", nation: "FRA" };
const holdener = { bib: 7, name: "Wendy HOLDENER", nation: "SUI" };

test("the relay shape has no start clock, so the first on-course sighting is the start", () => {
  assert.equal(explicitStartMs(lamure), null);
  assert.equal(explicitStartMs({ ...lamure, time: "54.20", timeMs: 54200 }), null);
  assert.equal(explicitStartMs({ ...lamure, startTime: "2026-11-14T12:36:02.000Z" }), Date.parse("2026-11-14T12:36:02.000Z"));
  assert.equal(explicitStartMs({ ...lamure, startMs: 1_700_000_000_000 }), 1_700_000_000_000);

  const first = {
    run: 2,
    onCourse: [lamure],
    nextOnCourse: [{ ...holdener, pos: 22, next: true }],
  };
  const joined = observeStarts(emptyStartLog(), first, 1_000);
  assert.equal(startFor(joined, 2, lamure).at, 1_000);
  assert.equal(startFor(joined, 2, lamure).partial, true);
  assert.equal(startFor(joined, 2, lamure).source, "onCourse");
  assert.equal(startFor(joined, 2, holdener), null);

  const second = observeStarts(joined, {
    run: 2,
    onCourse: [holdener],
    nextOnCourse: [],
  }, 5_000);
  assert.equal(startFor(second, 2, lamure).at, 1_000);
  assert.equal(startFor(second, 2, holdener).at, 5_000);
  assert.equal(startFor(second, 2, holdener).partial, false);

  const clocked = observeStarts(second, {
    run: 2,
    onCourse: [{ ...holdener, startTime: "2026-11-14T12:36:10.000Z" }],
  }, 9_000);
  assert.equal(startFor(clocked, 2, holdener).source, "start");
  assert.equal(startFor(clocked, 2, holdener).partial, false);
  assert.equal(startFor(clocked, 2, holdener).at, Date.parse("2026-11-14T12:36:10.000Z"));
  assert.equal(startFor(clocked, 1, holdener), null);
});

test("a sync tap is the skier's start or finish, not when the page first noticed them", () => {
  assert.equal(parseStartInterval("Start interval 1min30s"), 90_000);
  assert.equal(parseStartInterval("Start interval 40s"), 40_000);
  assert.equal(parseStartInterval("Run 2 starts at 12:30 (LOC)"), null);
  const race = { date: "2026-11-28", tz: "America/New_York" };
  const field = {
    message: "Start interval 1min30s",
    runStart: "2026-11-28T09:30",
    runs: [[
      { bib: 19, order: 18, timeMs: 64_420, status: "finish" },
      { bib: 24, order: 23, timeMs: null, status: "" },
    ]],
  };
  const payload = { run: 1, message: field.message, runStart: field.runStart, status: "live" };
  const gun = venueInstant(field.runStart, race.tz);
  assert.equal(gun, Date.parse("2026-11-28T14:30:00.000Z"));
  const scheduled = skierTiming({ payload, field, race, marks: emptyMarks() });
  const start19 = gun + 18 * 90_000;
  assert.equal(scheduled.get("19").startMs, null);
  assert.equal(scheduled.get("19").finishMs, null);

  const openedAt = Date.parse("2026-11-28T15:04:00.000Z");
  const opened = observeMarks(emptyMarks(), {
    run: 1,
    onCourse: [{ bib: 19 }],
    results: [],
    updatedAt: "2026-11-28T15:04:00.000Z",
  }, openedAt);
  const untouched = skierTiming({ payload, field, race, marks: opened });
  assert.equal(untouched.get("19").startMs, null);
  assert.equal(feedInstant({ updatedAt: "2026-11-28T15:02:00.000Z" }, openedAt), Date.parse("2026-11-28T15:02:00.000Z"));

  const slip = 5.5 * 60 * 1000;
  const start24 = gun + 23 * 90_000 + slip;
  const caught = observeMarks(opened, {
    run: 1,
    onCourse: [{ bib: 24 }],
    results: [{ bib: 19, time: "1:04.42", status: "finish" }],
    lastFinisher: { bib: 19, time: "1:04.42" },
    message: field.message,
    updatedAt: new Date(start24).toISOString(),
  }, start24 + 1000);
  const timed = skierTiming({ payload, field, race, marks: caught });
  assert.equal(timed.get("24").startMs, start24);
  assert.equal(timed.get("19").startMs, start19 + slip);
  assert.equal(timed.get("19").finishMs, start19 + slip + 64_420);
  const tap = timed.get("19").finishMs + 120_000;
  assert.equal(delayFromTap(tap, timed.get("19").finishMs), 120_000);
  assert.equal(delayFromTap(start24 + 90_000, timed.get("24").startMs), 90_000);

  const placed = {
    run: 1,
    message: "Start interval 1min30s",
    runStart: "2026-11-28T09:30 (local venue time)",
    onCourse: [{ bib: 29, name: "Marta BASSINO" }],
    nextOnCourse: [{ pos: 30, bib: 30, name: "Lisa NYBERG" }],
    currentLeader: { bib: 5, time: "1:01.23", timeMs: 61_230 },
    lastFinisher: { bib: 29, time: "1:03.84" },
  };
  const relayOnly = skierTiming({
    payload: placed,
    race,
    marks: { ...emptyMarks(), anchor: { bib: "30", kind: "start", at: gun + 29 * 90_000 } },
  });
  assert.equal(relayOnly.get("5").startMs, gun + 4 * 90_000);
  assert.equal(relayOnly.get("5").finishMs, gun + 4 * 90_000 + 61_230);
  assert.equal(relayOnly.get("30").startMs, gun + 29 * 90_000);
  assert.equal(relayOnly.get("29").finishMs, gun + 28 * 90_000 + 63_840);
  const duringBreak = skierTiming({
    payload: {
      run: 1,
      message: "TV break after bib 30 NYBERG Lisa (SWE)",
      runStart: "2026-11-28T09:30 (local venue time)",
      onCourse: [{ bib: 30 }],
      currentLeader: { bib: 5, timeMs: 61_230, time: "1:01.23" },
    },
    race,
    marks: { ...emptyMarks(), intervalMs: 90_000, anchor: { bib: "30", kind: "start", at: gun + 29 * 90_000 } },
  });
  assert.equal(duringBreak.get("30").startMs, gun + 29 * 90_000);
  assert.equal(duringBreak.get("5").finishMs, gun + 4 * 90_000 + 61_230);

  const closedAt = gun + 55 * 90_000 + 65_000;
  const closed = skierTiming({
    payload: {
      run: 1,
      status: "between_runs",
      message: "Start interval 1min30s",
      runStart: field.runStart,
      onCourse: [],
      counts: { remaining: 0 },
      lastFinisher: { bib: 56, time: "1:05.00", timeMs: 65_000 },
      updatedAt: new Date(closedAt).toISOString(),
    },
    field: {
      message: field.message,
      runStart: field.runStart,
      runs: [[
        { bib: 54, order: 53, timeMs: 64_000, status: "finish" },
        { bib: 56, order: 55, timeMs: 65_000, status: "finish" },
      ]],
    },
    race,
    marks: emptyMarks(),
  });
  assert.equal(closed.get("56").finishMs, closedAt);
  assert.equal(closed.get("54").finishMs, closedAt - 2 * 90_000 - 1_000);
});

test("a cross-country start clock is the sync time, and a finish is that clock plus the race time", () => {
  const race = { date: "2026-11-27", tz: "Europe/Helsinki" };
  const start = venueInstant("11:30:30", race.tz, race.date);
  assert.equal(start, Date.parse("2026-11-27T09:30:30.000Z"));
  const payload = {
    run: 1,
    clocks: { 1: { start: "11:30:30", timeMs: 1_704_830 }, 2: { start: "11:31:00", timeMs: null } },
  };
  const timed = skierTiming({ payload, race, marks: emptyMarks() });
  assert.equal(timed.get("1").startMs, start);
  assert.equal(timed.get("1").finishMs, start + 1_704_830);
  assert.equal(timed.get("2").startMs, start + 30_000);
  assert.equal(timed.get("2").finishMs, null);
  const slipped = observeMarks(observeMarks(emptyMarks(), {
    run: 1, onCourse: [], results: [], message: "",
  }, start), {
    run: 1,
    onCourse: [{ bib: 2 }],
    results: [],
    message: "",
    updatedAt: new Date(start + 90_000).toISOString(),
  }, start + 91_000);
  const still = skierTiming({ payload, race, marks: slipped });
  assert.equal(still.get("1").startMs, start);
  assert.equal(still.get("2").startMs, start + 30_000);
});

test("a mass-start TV clock is the gap from the official gun", () => {
  const gun = Date.parse("2026-11-29T09:00:00.000Z");
  const now = gun + 25 * 60 * 1000;
  assert.equal(parseElapsed("22:30"), 22 * 60 * 1000 + 30 * 1000);
  assert.equal(parseElapsed("1:02:03"), (3600 + 120 + 3) * 1000);
  assert.equal(parseElapsed("nope"), null);
  assert.equal(formatElapsed(22 * 60 * 1000 + 30 * 1000), "22:30");
  assert.equal(formatElapsed(3600 * 1000 + 2000), "1:00:02");
  assert.equal(delayFromClock(now, gun, 22 * 60 * 1000 + 30 * 1000), 2 * 60 * 1000 + 30 * 1000);
  assert.equal(elapsedAt(now, gun, 150_000), 25 * 60 * 1000 - 150_000);
  const race = { date: "2026-11-29", tz: "Europe/Helsinki", starts: ["2026-11-29T09:00:00Z"] };
  assert.equal(commonStartMs({ clocks: { 1: { start: "11:00:00" }, 2: { start: "11:00:00" } } }, race), gun);
  assert.equal(commonStartMs({ clocks: {} }, race), gun);
});

test("a sync tap is the gap from the start, and nudges stay in range", () => {
  assert.equal(delayFromTap(42_000, 0), 42_000);
  assert.equal(delayFromTap(1_000, 1_000), 0);
  assert.equal(delayFromTap(500, 1_000), 0);
  assert.equal(delayFromTap(TV_DELAY_MAX_MS + 5_000, 0), TV_DELAY_MAX_MS);
  assert.equal(delayFromTap(Number.NaN, 0), null);
  assert.equal(nudgeDelay(40_000, 5_000), 45_000);
  assert.equal(nudgeDelay(3_000, -5_000), 0);
  assert.equal(nudgeDelay(TV_DELAY_MAX_MS, 5_000), TV_DELAY_MAX_MS);
  assert.equal(formatTvDelay(42_000), "0:42");
  assert.equal(formatTvDelay(65_000), "1:05");
  assert.equal(formatTvDelay(0), "0:00");
  assert.equal(formatTvDelay(25 * 60 * 1000), "25:00");
  assert.equal(formatTvDelay(65 * 60 * 1000), "1:05:00");
  assert.equal(holdMessage(28_000), "Holding results for 0:28 so a reload stays behind the TV.");
});

test("a typed delay jumps to minutes, mm:ss, or h:mm:ss and stays at 0 or above", () => {
  assert.equal(parseTvDelayInput("25"), 25 * 60 * 1000);
  assert.equal(parseTvDelayInput("  25  "), 25 * 60 * 1000);
  assert.equal(parseTvDelayInput("25:00"), 25 * 60 * 1000);
  assert.equal(parseTvDelayInput("1:05:00"), 65 * 60 * 1000);
  assert.equal(parseTvDelayInput("0"), 0);
  assert.equal(parseTvDelayInput("0:00"), 0);
  assert.equal(parseTvDelayInput(""), null);
  assert.equal(parseTvDelayInput("nope"), null);
  assert.equal(parseTvDelayInput("-5"), null);
  assert.equal(parseTvDelayInput("9999"), TV_DELAY_MAX_MS);
  assert.equal(nudgeDelay(20 * 60 * 1000, 5 * 60 * 1000), 25 * 60 * 1000);
  assert.equal(nudgeDelay(3_000, -5 * 60 * 1000), 0);
  assert.equal(nudgeDelay(TV_DELAY_MAX_MS, 5 * 60 * 1000), TV_DELAY_MAX_MS);
});

test("a TV race clock sets the delay from the official gun", () => {
  assert.equal(parseRaceClock("32:15"), (32 * 60 + 15) * 1000);
  assert.equal(parseRaceClock("5:03"), (5 * 60 + 3) * 1000);
  assert.equal(parseRaceClock("1:02:30"), (3600 + 2 * 60 + 30) * 1000);
  assert.equal(parseRaceClock("25"), null);
  assert.equal(parseRaceClock("nope"), null);
  const skiathlon = {
    date: "2026-12-06",
    tz: "Europe/Oslo",
    sport: "xc",
    discipline: "20 km Skiathlon Classic/Free",
    starts: ["2026-12-06T11:30:00Z"],
  };
  const gunMs = Date.parse("2026-12-06T11:30:00Z");
  const feed = {
    clocks: { 1: { start: "12:30:00" }, 4: { start: "12:30:00" }, 9: { start: "12:30:05" } },
  };
  const gun = raceGun(feed, skiathlon, { mass: true });
  assert.equal(gun.kind, "gun");
  assert.equal(gun.precision, "second");
  assert.equal(gun.clock, "12:30:00");
  assert.equal(gun.at, gunMs);
  const interval = {
    date: "2026-11-28",
    tz: "Europe/Helsinki",
    sport: "xc",
    discipline: "10 km Interval Start Classic",
    starts: ["2026-11-28T09:00:00Z"],
  };
  const first = raceGun({
    clocks: { 2: { start: "10:00:30" }, 1: { start: "10:00:00" }, 3: { start: "10:01:00" } },
  }, interval, { mass: false });
  assert.equal(first.kind, "first");
  assert.equal(first.clock, "10:00:00");
  assert.equal(first.at, Date.parse("2026-11-28T08:00:00Z"));
  assert.equal(raceGun({ clocks: {} }, skiathlon, { mass: true }).kind, "scheduled");
  assert.equal(raceGun({}, { starts: [] }, { mass: false }), null);
  const now = gunMs + (57 * 60 + 27) * 1000;
  const synced = syncDelayFromClock(now, gun.at, parseRaceClock("32:15"));
  assert.equal(synced.ok, true);
  assert.equal(synced.delayMs, (25 * 60 + 12) * 1000);
  assert.equal(formatTvDelay(synced.delayMs), "25:12");
  assert.deepEqual(syncDelayFromClock(now, gun.at, parseRaceClock("1:02:30")), { ok: false, reason: "ahead" });
  assert.deepEqual(syncDelayFromClock(gunMs - 1000, gun.at, parseRaceClock("0:10")), { ok: false, reason: "not-started" });
  assert.deepEqual(syncDelayFromClock(now, Number.NaN, parseRaceClock("1:00")), { ok: false, reason: "unknown" });
});

test("sync stays disabled until the snapshot on screen reaches that start", () => {
  const log = observeStarts(observeStarts(emptyStartLog(), { run: 2, onCourse: [] }, 0), {
    run: 2,
    onCourse: [lamure],
  }, 10_000);
  assert.equal(syncReady(log, 2, lamure, 9_000), null);
  assert.equal(syncReady(log, 2, lamure, 10_000).at, 10_000);
  assert.deepEqual(
    recentStarters(log, { run: 2, asOf: 10_000, exclude: ["bib:23"] }).map((row) => row.bib),
    [],
  );
  const later = observeStarts(log, { run: 2, onCourse: [holdener] }, 20_000);
  assert.deepEqual(
    recentStarters(later, { run: 2, asOf: 20_000, exclude: ["bib:7"] }).map((row) => row.bib),
    [23],
  );
  assert.deepEqual(
    recentStarters(later, { run: 2, asOf: 15_000, exclude: [] }).map((row) => row.bib),
    [23],
  );
});

test("a delay replays an older snapshot and hides anything newer", () => {
  const early = { status: "live", run: 2, onCourse: [lamure], currentLeader: { bib: 1, time: "1:54.00" } };
  const finish = { status: "live", run: 2, onCourse: [], lastFinisher: { bib: 23, time: "1:55.10" } };
  let buffer = pushSnapshot([], early, 60_000);
  buffer = pushSnapshot(buffer, finish, 100_000);
  const behind = snapshotAt(buffer, 100_000, 40_000, 0);
  assert.equal(behind.ready, true);
  assert.equal(behind.payload.onCourse[0].bib, 23);
  assert.equal(behind.payload.lastFinisher, undefined);
  const held = snapshotAt(buffer, 70_000, 40_000, 0);
  assert.equal(held.ready, false);
  assert.equal(held.payload, null);
  assert.equal(held.holdUntil, 100_000);
  assert.equal(snapshotAt(buffer, 100_000, 0, 0).payload, finish);
  assert.equal(snapshotAt([], 50_000, 40_000, 20_000).ready, false);
  assert.equal(snapshotAt([], 70_000, 40_000, 20_000).ready, true);
  const pruned = pruneSnapshots(buffer, 100_000 + TV_DELAY_MAX_MS + 1_000);
  assert.equal(pruned.length, 1);
  assert.equal(pruned[0].at, 100_000);
});

test("a heat start is the tap, or the shared clock, and a missed heat stays put", () => {
  const seen = observeHeatStarts(observeHeatStarts(emptyHeatLog(), [
    { id: "1-qf-1", live: true },
  ], 10_000), [
    { id: "1-qf-1", live: true },
    { id: "1-qf-2", live: true },
  ], 80_000);
  assert.equal(seen.starts["1-qf-1"].at, 10_000);
  assert.equal(seen.starts["1-qf-1"].partial, true);
  assert.equal(seen.starts["1-qf-2"].at, 80_000);
  assert.equal(seen.starts["1-qf-2"].partial, false);
  const fresh = observeHeatStarts(emptyHeatLog(), [{ id: "2-sf-1", live: false }], 5_000);
  assert.equal(fresh.starts["2-sf-1"], undefined);
  assert.equal(fresh.primed, true);

  const race = { date: "2026-12-12", tz: "Europe/Zurich" };
  const clocked = { id: "heat-2", startClock: "16:40:00" };
  const start = heatStartMs(clocked, race, seen);
  assert.equal(start.at, Date.parse("2026-12-12T15:40:00Z"));
  assert.equal(start.partial, false);
  assert.equal(start.source, "clock");
  const seenStart = heatStartMs({ id: "1-qf-2" }, race, seen);
  assert.equal(seenStart.at, 80_000);
  assert.equal(seenStart.source, "seen");
  assert.equal(heatStartMs({ id: "1-qf-5" }, race, seen), null);

  const now = start.at + 65_000;
  const matched = syncDelayFromClock(now, start.at, parseRaceClock("1:05"));
  assert.equal(matched.ok, true);
  assert.equal(matched.delayMs, 0);
  const behind = syncDelayFromClock(start.at + 90_000, start.at, parseRaceClock("0:50"));
  assert.equal(behind.delayMs, 40_000);

  const tap = syncHeatTap({ now: 80_000 + 40_000, start: seenStart, done: false });
  assert.equal(tap.ok, true);
  assert.equal(tap.delayMs, 40_000);
  assert.equal(tap.partial, false);
  assert.deepEqual(syncHeatTap({ now: 90_000, start: null, done: false }), { ok: false, reason: "waiting" });
  assert.deepEqual(syncHeatTap({ now: 90_000, start: null, done: true }), { ok: false, reason: "missed" });
  assert.equal(syncHeatTap({ now: 5_000, start: { at: 10_000, partial: true }, done: false }).delayMs, 0);
});

test("the TV delay is kept per race and expires", () => {
  const now = Date.parse("2026-11-15T13:00:00.000Z");
  const raw = serializeTvDelay("al0002", 42_000, now - 60_000);
  assert.equal(parseTvDelay(raw, "al0002", now), 42_000);
  assert.equal(parseTvDelay(raw, "AL0002", now), 42_000);
  assert.equal(parseTvDelay(raw, "al5002", now), 0);
  assert.equal(parseTvDelay(raw, "al0002", now + 13 * 60 * 60 * 1000), 0);
  assert.equal(parseTvDelay(serializeTvDelay("al0002", 0, now), "al0002", now), 0);
  assert.equal(parseTvDelay("nope", "al0002", now), 0);
  assert.equal(parseTvDelay(serializeTvDelay("al0002", TV_DELAY_MAX_MS + 50_000, now), "al0002", now), TV_DELAY_MAX_MS);
});
