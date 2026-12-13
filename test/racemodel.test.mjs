import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  ageLabel,
  badgeText,
  chooseTimingPayload,
  displayState,
  shownAgeAt,
  finisherModel,
  findRace,
  leaderModel,
  ordinal,
  parseTimingXml,
  ccLivePayload,
  heatsFromClocks,
  massOrder,
  raceHeats,
  sameGun,
  sprintHeats,
  tvSyncKind,
  alpineLivePayload,
  ccTimingUrl,
  chooseCcLive,
  raceModel,
  resultRows,
  timingProxyUrls,
  raceSlug,
  startedRows,
  stillToCome,
  statusModel,
  timingXmlUrl,
} from "../racemodel.js";

const races = [
  { id: "alpine-131580", venue: "Levi", discipline: "Slalom", gender: "men", date: "2026-11-15" },
  { id: "alpine-131579", venue: "Levi", discipline: "Slalom", gender: "women", date: "2026-11-14" },
  { id: "xc-a", venue: "Ruka", discipline: "10 km Interval Start Classic", gender: "women", date: "2026-11-28" },
  { id: "xc-b", venue: "Ruka", discipline: "10 km Interval Start Classic", gender: "women", date: "2026-11-29" },
];

test("the Levi men's slalom hash is levi-sl-men", () => {
  assert.equal(raceSlug(races[0], races), "levi-sl-men");
  assert.equal(raceSlug(races[1], races), "levi-sl-women");
  assert.equal(findRace("levi-sl-men", races).id, "alpine-131580");
  assert.equal(findRace("alpine-131580", races).venue, "Levi");
  assert.match(raceSlug(races[2], races), /^ruka-10k-women-/);
  assert.equal(timingXmlUrl("al0002"), "https://live.fis-ski.com/al0002/main.xml");
  assert.equal(timingXmlUrl("cc0578"), "");
});

test("a reload shows the cached race instead of a blank hold", () => {
  const cached = { at: 1_000, payload: { status: "live", message: "cached" }, field: null };
  const fresh = [{ at: 60_000, payload: { status: "live", message: "too new" }, field: null }];
  const shown = displayState({ snapshots: fresh, delayMs: 50_000, now: 60_000, cached });
  assert.equal(shown.payload.message, "cached");
  assert.equal(shown.fromCache, true);
  const ready = displayState({
    snapshots: [{ at: 5_000, payload: { message: "old enough" } }, fresh[0]],
    delayMs: 50_000,
    now: 60_000,
    cached,
  });
  assert.equal(ready.payload.message, "old enough");
  assert.equal(ageLabel(50_000, 62_000), "last update 12 s ago");
});

test("a 25 minute delay shows the standings from 25 minutes earlier", () => {
  const earlier = { at: 0, payload: { currentLeader: { name: "KARLSSON" } } };
  const live = { at: 25 * 60 * 1000, payload: { currentLeader: { name: "SVAHN" } } };
  const behind = displayState({
    snapshots: [earlier, live],
    delayMs: 25 * 60 * 1000,
    now: 25 * 60 * 1000,
  });
  assert.equal(behind.payload.currentLeader.name, "KARLSSON");
  const now = displayState({
    snapshots: [earlier, live],
    delayMs: 0,
    now: 25 * 60 * 1000,
  });
  assert.equal(now.payload.currentLeader.name, "SVAHN");
});

test("tv delay keeps an in-progress snapshot until the finish reaches the delay", () => {
  const live = { at: 0, payload: { status: "live", onCourse: [{ bib: 2 }] } };
  const done = { at: 60_000, payload: { status: "finished", onCourse: [] } };
  const behind = displayState({ snapshots: [live, done], delayMs: 352_000, now: 400_000 });
  assert.equal(behind.payload.status, "live");
  assert.equal(behind.payload.onCourse.length, 1);
  const caughtUp = displayState({ snapshots: [live, done], delayMs: 352_000, now: 420_000 });
  assert.equal(caughtUp.payload.status, "finished");
  assert.equal(caughtUp.payload.onCourse.length, 0);
});

test("a reload during the delay keeps the saved frame and does not reveal a live race", () => {
  const now = 1_000_000;
  const delayMs = 50_000;
  const cached = { at: now - delayMs - 120_000, payload: { status: "live", message: "saved" } };
  const fresh = [{ at: now, payload: { status: "live", message: "just fetched" } }];
  const shown = displayState({ snapshots: fresh, delayMs, now, cached });
  assert.equal(shown.payload.message, "saved");
  assert.equal(shown.fromCache, true);
  assert.equal(shownAgeAt({ shown, latest: fresh[0].at }), cached.at);
});

test("Davos men's heat is finished at delay 0 and at a 5:52 delay after a reload", () => {
  const xml = readFileSync(new URL("./fixtures/cc0015-main.xml", import.meta.url), "utf8");
  const data = ccLivePayload(xml, "cc0015");
  const now = 8_000_000;
  const delayMs = (5 * 60 + 52) * 1000;
  const cached = {
    at: now - 2 * 60 * 60 * 1000,
    payload: {
      status: "live",
      counts: { starters: 109, finished: 79, dnf: 3 },
      onCourse: [2, 6, 10, 14, 18].map((bib) => ({ bib, name: "HEAT TWO" })),
    },
  };
  const fresh = [{ at: now - 25_000, payload: data }];
  const delayed = displayState({ snapshots: fresh, delayMs, now, cached });
  assert.equal(delayed.fromCache, false);
  assert.equal(delayed.payload.status, "finished");
  assert.equal(delayed.payload.onCourse.length, 0);
  assert.equal(delayed.payload.counts.finished, 106);
  assert.equal(delayed.payload.currentLeader.name, "CYR Antoine");
  assert.equal(delayed.payload.currentLeader.time, "11:12.17");
  const zero = displayState({ snapshots: fresh, delayMs: 0, now, cached });
  assert.equal(zero.payload.status, "finished");
  assert.equal(zero.payload.onCourse.length, 0);
  const model = raceModel({ payload: delayed.payload, at: delayed.at, freshAt: fresh[0].at, now });
  assert.equal(model.over, true);
  assert.equal(model.onCourse.length, 0);
  assert.match(model.status.text, /^Finished · 106 of 109 down/);
  assert.equal(model.top[0].time, "11:12.17");
  const watching = displayState({
    snapshots: fresh,
    delayMs,
    now,
    cached: { at: now - delayMs - 2_000, payload: cached.payload },
  });
  assert.equal(watching.fromCache, true);
  assert.equal(watching.payload.status, "live");
  assert.equal(watching.payload.onCourse.map((row) => row.bib).join(","), "2,6,10,14,18");
});

test("a finished timing file beats a relay that still has the heat on course", () => {
  const relay = { status: "live", onCourse: [{ bib: 2 }], counts: { finished: 79, starters: 109, dnf: 3 } };
  const file = { status: "finished", onCourse: [], currentLeader: { time: "11:12.17" } };
  assert.equal(chooseTimingPayload(true, relay, file), file);
  assert.equal(chooseTimingPayload(true, { status: "finished", currentLeader: { name: "relay" } }, file).currentLeader.name, "relay");
  assert.equal(chooseTimingPayload(false, relay, file), file);
  assert.equal(chooseTimingPayload(true, { status: "live", message: "relay" }, { status: "live", message: "file" }).message, "relay");
  assert.equal(chooseTimingPayload(false, null, null), null);
});

test("timing proxies bust a cached copy of main.xml once a minute", () => {
  const direct = "https://live.fis-ski.com/cc-0015/main.xml";
  const first = timingProxyUrls(direct, 60_000);
  const next = timingProxyUrls(direct, 120_000);
  assert.equal(first[0], direct);
  assert.notEqual(first[1], next[1]);
  assert.match(decodeURIComponent(first[1]), /cc-0015\/main\.xml\?_=1$/);
  assert.match(decodeURIComponent(first[2]), /cc-0015\/main\.xml\?_=1$/);
  assert.equal(shownAgeAt({ shown: { at: 5, fromCache: false }, latest: 9 }), 9);
  assert.equal(ageLabel(0, 120_000), "last update 2 min ago");
});

test("status, leader and last finisher use the counts from the relay", () => {
  const payload = {
    status: "live",
    run: 2,
    runs: 2,
    counts: { starters: 30, finished: 13, dnf: 5, remaining: 11 },
    onCourse: [{ bib: 12, name: "Linus STRASSER", nation: "GER" }],
    currentLeader: { rank: 1, name: "Alex VINATZER", nation: "ITA", time: "1:48.91" },
    lastFinisher: { rank: 4, name: "Tanguy NEF", nation: "SUI", time: "1:49.90", diff: "+0.99" },
  };
  assert.equal(statusModel(payload).text, "Run 2 of 2 · 13 of 30 down · 11 to go");
  assert.equal(statusModel(payload).dnf, "5 DNF");
  assert.ok(statusModel(payload).progress > 0.5);
  assert.equal(leaderModel(payload).note, "leading · 12 skiers to beat");
  assert.equal(finisherModel(payload).delta, "+0.99 → 4th");
  assert.equal(finisherModel(payload).tone, "bad");
  assert.equal(finisherModel({ lastFinisher: { rank: 1, name: "A B", diff: "-0.10" } }).delta, "NEW LEADER");
  assert.equal(badgeText(payload), "Live · Alex Vinatzer 1:48.91");
  assert.equal(ordinal(2), "2nd");
  assert.equal(ordinal(11), "11th");
});

test("the real Levi file has the whole run 2 start list and run 1 ranks", () => {
  const xml = readFileSync(new URL("./fixtures/al0002-main.xml", import.meta.url), "utf8");
  const field = parseTimingXml(xml);
  assert.ok(field);
  assert.equal(field.runs[0].length, 86);
  assert.equal(field.runs[1].length, 30);
  const strasser = field.runs[1].find((row) => row.bib === 12);
  assert.equal(strasser.name, "Linus Strasser");
  assert.equal(strasser.nation, "GER");
  assert.ok(strasser.run1.rank >= 1);
  assert.match(strasser.run1.time, /^\d/);
  const rewound = {
    runs: field.runs.map((run, index) => (index === 1
      ? run.map((athlete) => (athlete.order > strasser.order ? { ...athlete, status: "" } : athlete))
      : run)),
  };
  const payload = {
    status: "live",
    run: 2,
    runs: 2,
    onCourse: [{ bib: 12, name: "Linus STRASSER", nation: "GER" }],
    counts: { starters: 30, finished: 13, dnf: 5, remaining: 11 },
  };
  const model = raceModel({ payload, field: rewound, at: 0, now: 1000 });
  assert.equal(model.onCourse[0].note.startsWith("was "), true);
  assert.equal(model.onCourse[0].name, "Linus Strasser");
  assert.ok(model.coming.length >= 1);
  assert.match(model.coming[0].label, /^1 of /);
  assert.equal(model.coming.some((row) => row.nation === "NOR" && row.highlight), true);
  const queued = stillToCome(rewound, { run: 2, onCourse: [{ bib: 12 }] });
  assert.equal(queued.some((row) => row.bib === 12), false);
});

test("alpine standings come from the same main.xml the relay parses", () => {
  const xml = readFileSync(new URL("./fixtures/al0002-main.xml", import.meta.url), "utf8");
  const field = parseTimingXml(xml);
  const data = alpineLivePayload(xml, "AL0002");
  assert.equal(data.status, "finished");
  assert.equal(data.codex, "al0002");
  assert.equal(data.run, 2);
  assert.equal(data.runs, 2);
  assert.equal(data.counts.starters, field.runs[1].length);
  assert.equal(data.onCourse.length, 0);
  assert.match(data.timesNote, /cumulative/);
  const best = field.runs[1]
    .filter((row) => row.status === "finish" && Number.isFinite(row.timeMs))
    .reduce((pick, row) => (row.timeMs < pick.timeMs ? row : pick));
  assert.equal(data.currentLeader.bib, best.bib);
  assert.equal(data.currentLeader.timeMs, best.timeMs);
  assert.equal(data.results[0].diff, "0.00");
  assert.match(data.results[1].diff, /^\+/);
  assert.equal(data.results.length, data.counts.finished);
  const model = raceModel({ payload: data, field, at: 0, now: 1000 });
  assert.equal(model.over, true);
  assert.equal(model.top[0].name, best.name);
  assert.equal(model.top[1].gap.startsWith("+"), true);

  const live = alpineLivePayload(`<lt>${php({
    racers: [
      [101, "NOEL", "Clement", "FRA"],
      [102, "STRASSER", "Linus", "GER"],
      [103, "MEILLARD", "Loic", "SUI"],
    ],
    startlist: [[[[
      [101, 1, "finish"],
      [102, 2, "start"],
      [103, 3, "nextstart"],
    ]]]],
    result: [[[[52340]]]],
    racedef: [[[["finish", 9]]]],
    message: "Start interval 40s",
  })}</lt>`, "al0009");
  assert.equal(live.status, "live");
  assert.equal(live.run, 1);
  assert.equal(live.currentLeader.name, "Clement NOEL");
  assert.equal(live.currentLeader.time, "52.34");
  assert.equal(live.currentLeader.diff, "0.00");
  assert.deepEqual(live.onCourse, [{ bib: 2, name: "Linus STRASSER", nation: "GER" }]);
  assert.equal(live.nextOnCourse[0].bib, 3);
  assert.equal(live.nextOnCourse[0].next, true);
  assert.equal(live.counts.finished, 1);
  assert.equal(live.counts.remaining, 1);
  assert.equal(live.counts.dnf, 0);
  assert.equal(alpineLivePayload("<lt>a:0:{}</lt>", "al0009"), null);
});

function php(value) {
  if (value == null) return "N;";
  if (typeof value === "number" && Number.isInteger(value)) return `i:${value};`;
  if (typeof value === "string") return `s:${value.length}:"${value}";`;
  if (Array.isArray(value)) {
    return `a:${value.length}:{${value.map((item, index) => `i:${index};${php(item)}`).join("")}}`;
  }
  if (typeof value === "object") {
    const keys = Object.keys(value);
    return `a:${keys.length}:{${keys.map((key) => `${php(key)}${php(value[key])}`).join("")}}`;
  }
  throw new Error("unsupported php value");
}

test("timing proxies skip Cloudflare and keep the direct file first", () => {
  const urls = timingProxyUrls("https://live.fis-ski.com/cc-0579/main.xml");
  assert.equal(urls[0], "https://live.fis-ski.com/cc-0579/main.xml");
  assert.match(urls[1], /^https:\/\/corsproxy\.net\/\?u=/);
  assert.match(urls[2], /^https:\/\/api\.allorigins\.win\/raw\?url=/);
  assert.equal(urls.some((url) => url.includes("cors.io")), false);
  assert.equal(urls.some((url) => url.includes("workers.dev")), false);
});

test("cross-country timing comes from the hyphenated main.xml, not the relay path", () => {
  assert.equal(ccTimingUrl("cc0578"), "https://live.fis-ski.com/cc-0578/main.xml");
  assert.equal(ccTimingUrl("CC0001"), "https://live.fis-ski.com/cc-0001/main.xml");
  assert.equal(ccTimingUrl("al5002"), "");
  assert.equal(timingXmlUrl("al5002"), "https://live.fis-ski.com/al5002/main.xml");
  assert.equal(timingXmlUrl("cc0578"), "");
  const xml = `<lt>a:4:{s:9:"startlist";a:4:{i:0;a:3:{i:0;i:1;i:1;s:6:"finish";i:4;s:8:"11:30:30";}i:1;a:3:{i:0;i:2;i:1;s:5:"start";i:4;s:8:"11:31:00";}i:2;a:3:{i:0;i:3;i:1;s:3:"dnf";i:4;s:8:"11:31:30";}i:3;a:3:{i:0;i:4;i:1;s:0:"";i:4;s:8:"11:32:00";}}s:6:"result";a:2:{i:1;a:1:{i:0;i:1704830;}i:2;a:1:{i:0;i:400000;}}s:6:"racers";a:5:{i:0;N;i:1;a:5:{i:0;i:10;i:1;i:1;i:2;s:7:"PAGNIER";i:3;s:4:"Cloe";i:4;s:3:"FRA";}i:2;a:5:{i:0;i:11;i:1;i:2;i:2;s:4:"WENG";i:3;s:5:"Lotta";i:4;s:3:"NOR";}i:3;a:5:{i:0;i:12;i:1;i:3;i:2;s:7:"DIGGINS";i:3;s:6:"Jessie";i:4;s:3:"USA";}i:4;a:5:{i:0;i:13;i:1;i:4;i:2;s:8:"KARLSSON";i:3;s:5:"Frida";i:4;s:3:"SWE";}}s:7:"message";s:0:"";}</lt>`;
  const data = ccLivePayload(xml, "cc0578");
  assert.equal(data.status, "live");
  assert.equal(data.codex, "cc0578");
  assert.equal(data.currentLeader.name, "PAGNIER Cloe");
  assert.equal(data.currentLeader.time, "28:24.83");
  assert.deepEqual(data.onCourse, [{ bib: 2, name: "WENG Lotta", nation: "NOR" }]);
  assert.equal(data.nextOnCourse[0].name, "KARLSSON Frida");
  assert.equal(data.counts.finished, 1);
  assert.equal(data.counts.dnf, 1);
  assert.equal(data.counts.remaining, 1);
  const model = raceModel({ payload: data, at: 0, now: 1000 });
  assert.equal(model.status.text, "1 of 4 down · 1 to go");
  assert.equal(model.onCourse[0].name, "Lotta Weng");
  assert.equal(model.leader.name, "Cloe Pagnier");
  assert.equal(model.coming[0].name, "Frida Karlsson");
  assert.equal(data.clocks[1].start, "11:30:30");
  assert.equal(data.clocks[2].start, "11:31:00");
  assert.equal(model.onCourse[0].syncAt, null);
  const timed = new Map([["2", { startMs: 5_000, finishMs: null }], ["1", { startMs: 1_000, finishMs: 6_000 }]]);
  const synced = raceModel({ payload: data, at: 0, now: 1000, timing: timed });
  assert.equal(synced.onCourse[0].syncAt, 5_000);
  assert.equal(synced.onCourse[0].syncKind, "start");
  assert.equal(synced.leader.syncAt, 6_000);
  assert.equal(synced.leader.syncKind, "finish");
  assert.equal(synced.coming[0].syncAt, null);
  assert.equal(synced.coming[0].syncKind, null);
  const field = {
    runs: [[
      { bib: 1, name: "A One", nation: "NOR", status: "finish", order: 0 },
      { bib: 2, name: "B Two", nation: "SWE", status: "finish", order: 1 },
      { bib: 3, name: "C Three", nation: "USA", status: "dnf", order: 2 },
      { bib: 4, name: "D Four", nation: "ITA", status: "", order: 3 },
    ]],
  };
  const running = {
    run: 1,
    onCourse: [{ bib: 4, name: "D Four", nation: "ITA" }],
    results: [],
    counts: { remaining: 1 },
  };
  const passed = startedRows(field, running);
  assert.deepEqual(passed.map((row) => row.bib), [1, 2, 3, 4]);
  assert.equal(passed[3].kind, "start");
  assert.equal(passed[2].kind, "start");
  assert.equal(passed[1].kind, "finish");
  const passedModel = raceModel({
    payload: running,
    field,
    timing: new Map([
      ["1", { startMs: 10, finishMs: 70 }],
      ["2", { startMs: 20, finishMs: 80 }],
      ["4", { startMs: 40, finishMs: null }],
    ]),
  });
  assert.deepEqual(passedModel.recent.map((row) => row.bib), [2, 1]);
  assert.equal(passedModel.recent[0].syncAt, 80);
  assert.equal(passedModel.recent[0].syncKind, "finish");
  assert.deepEqual(passedModel.started.map((row) => row.bib), [4, 3, 2, 1]);
  assert.equal(passedModel.started[0].syncAt, 40);
  assert.equal(passedModel.started[0].syncKind, "start");
  assert.equal(passedModel.started.find((row) => row.bib === 3).syncKind, null);
  const massField = {
    runs: [[
      { bib: 1, name: "A One", nation: "NOR", status: "finish", order: 0, timeMs: 100 },
      { bib: 2, name: "B Two", nation: "SWE", status: "finish", order: 1, timeMs: 200 },
      { bib: 4, name: "D Four", nation: "ITA", status: "start", order: 3, timeMs: null },
    ]],
  };
  const mass = raceModel({
    payload: {
      run: 1,
      status: "live",
      onCourse: [{ bib: 4, name: "D Four", nation: "ITA" }],
      currentLeader: { bib: 1, name: "A One", nation: "NOR", time: "21:00.0" },
      lastFinisher: { bib: 2, name: "B Two", nation: "SWE", time: "21:10.0", rank: 2, diff: "+10.0" },
    },
    field: massField,
    sharedStart: true,
    timing: new Map([
      ["1", { startMs: 0, finishMs: 100 }],
      ["2", { startMs: 0, finishMs: 200 }],
      ["4", { startMs: 0, finishMs: null }],
    ]),
  });
  assert.equal(mass.onCourse[0].syncAt, null);
  assert.equal(mass.onCourse[0].syncKind, null);
  assert.equal(mass.started.find((row) => row.bib === 4).syncAt, null);
  assert.equal(mass.recent[0].bib, 2);
  assert.equal(mass.recent[0].syncAt, 200);
  assert.equal(mass.recent[0].syncKind, "finish");
  assert.equal(mass.leader.syncAt, 100);
  assert.equal(mass.leader.syncKind, "finish");
  assert.equal(mass.last.syncAt, 200);
  assert.equal(mass.last.syncKind, "finish");
  const done = raceModel({
    payload: {
      status: "finished",
      onCourse: [],
      counts: { finished: 2, starters: 3, dnf: 1, remaining: 0 },
      results: [
        { rank: 2, bib: 2, name: "TWO B", nation: "SWE", time: "45:20.00", diff: "+6.00", status: "finish" },
        { rank: 1, bib: 1, name: "ONE A", nation: "NOR", time: "45:14.00", diff: "", status: "finish" },
        { rank: "", bib: 9, name: "OUT D", nation: "USA", status: "dnf" },
      ],
    },
  });
  assert.equal(done.over, true);
  assert.deepEqual(done.top.map((row) => row.rank), [1, 2]);
  assert.equal(done.top[0].time, "45:14.00");
  assert.equal(done.top[1].gap, "+6.00");
  const gun = {
    clocks: { 1: { start: "12:55:00" }, 2: { start: "12:55:00" }, 3: { start: "12:55:00" } },
  };
  assert.equal(sameGun(gun), true);
  assert.equal(sameGun({ clocks: { 1: { start: "11:30:30" }, 2: { start: "11:31:00" } } }), false);
  const order = massOrder({
    points: [0.8, 0.9, 2.5],
    timing: [
      { bib: 1, name: "SVAHN Linn", nation: "SWE", status: "start", splits: [95397, 128575, 374014] },
      { bib: 2, name: "ANDERSSON Ebba", nation: "SWE", status: "start", splits: [96294, 131596, 371264] },
      { bib: 3, name: "LATE One", nation: "NOR", status: "start", splits: [100000, 140000] },
    ],
  });
  assert.equal(order.label, "2.5 km");
  assert.deepEqual(order.rows.map((row) => row.bib), [2, 1, 3]);
  assert.equal(order.rows[0].gap, "");
  assert.match(order.rows[1].gap, /^\+/);
  const live = raceModel({
    payload: {
      status: "live",
      onCourse: [{ bib: 1, name: "SVAHN Linn", nation: "SWE" }],
      ...gun,
      points: [0.8, 0.9, 2.5],
      timing: order && [
        { bib: 1, name: "SVAHN Linn", nation: "SWE", status: "start", splits: [374014] },
        { bib: 2, name: "ANDERSSON Ebba", nation: "SWE", status: "start", splits: [371264] },
      ],
    },
    mass: true,
    timing: new Map([["1", { startMs: 5, finishMs: null }]]),
  });
  assert.equal(live.liveMass, true);
  assert.equal(live.onCourse[0].syncAt, null);
  assert.equal(live.order.rows[0].bib, 2);
  assert.equal(massOrder({ timing: [] }).empty, true);
  const cc = startedRows(null, {
    run: 1,
    clocks: { 2: { start: "11:31:00" }, 7: { start: "11:30:00" } },
    onCourse: [{ bib: 2, name: "Weng Lotta", nation: "NOR" }],
    results: [{ bib: 7, name: "Klaebo Johannes", nation: "NOR", status: "finish", time: "28:00.00" }],
  });
  assert.deepEqual(cc.map((row) => [row.bib, row.kind]), [[7, "finish"], [2, "start"]]);
  assert.equal(ccLivePayload("<lt>a:0:{}</lt>", "cc0578"), null);
  const qualXml = xml.replace('s:6:"finish"', 's:1:"q"');
  const qual = ccLivePayload(qualXml, "cc0578");
  assert.equal(qual.currentLeader.name, "PAGNIER Cloe");
  assert.equal(qual.currentLeader.time, "28:24.83");
  assert.equal(qual.results[0].status, "q");
  const shell = { status: "scheduled", onCourse: [], counts: { finished: 0 } };
  const heats = { status: "live", onCourse: [{ bib: 3 }], counts: { finished: 4 } };
  assert.equal(chooseCcLive(shell, qual).phase, "Qualification");
  assert.equal(chooseCcLive(heats, qual).phase, "Final");
  assert.equal(chooseCcLive(heats, null), heats);
  assert.equal(statusModel(chooseCcLive(shell, qual)).text.startsWith("Qualification"), true);
});

test("a sync label follows the timestamp actually used, including a fallback and a DNF", () => {
  const field = {
    runs: [[
      { bib: 1, name: "A One", nation: "NOR", status: "finish", order: 0 },
      { bib: 2, name: "B Two", nation: "SWE", status: "finish", order: 1 },
      { bib: 3, name: "C Three", nation: "USA", status: "dnf", order: 2 },
      { bib: 4, name: "D Four", nation: "ITA", status: "", order: 3 },
      { bib: 8, name: "H Eight", nation: "FRA", status: "", order: 4 },
      { bib: 9, name: "I Nine", nation: "GER", status: "", order: 5 },
    ]],
  };
  const payload = {
    status: "live",
    run: 1,
    onCourse: [
      { bib: 4, name: "D Four", nation: "ITA" },
      { bib: 8, name: "H Eight", nation: "FRA" },
    ],
    currentLeader: { bib: 1, name: "A One", nation: "NOR", time: "1:00.00", rank: 1 },
    lastFinisher: { bib: 2, name: "B Two", nation: "SWE", time: "1:01.00", rank: 2, diff: "+1.00" },
    results: [
      { rank: 1, bib: 1, name: "ONE A", nation: "NOR", time: "1:00.00", status: "finish" },
      { rank: 2, bib: 2, name: "TWO B", nation: "SWE", time: "1:01.00", diff: "+1.00", status: "finish" },
      { rank: "", bib: 3, name: "THREE C", nation: "USA", status: "dnf" },
    ],
    counts: { finished: 2, starters: 6, remaining: 1, dnf: 1 },
  };
  const model = raceModel({
    payload,
    field,
    now: 1000,
    at: 1000,
    timing: new Map([
      ["1", { startMs: 10, finishMs: 100 }],
      ["2", { startMs: 20, finishMs: null }],
      ["3", { startMs: 30, finishMs: 300 }],
      ["4", { startMs: null, finishMs: 400 }],
      ["8", { startMs: 80, finishMs: null }],
      ["9", { startMs: 90, finishMs: null }],
    ]),
  });
  const kind = (rows, bib) => rows.find((row) => row.bib === bib).syncKind;
  assert.equal(kind(model.onCourse, 8), "start");
  assert.equal(model.onCourse.find((row) => row.bib === 4).syncAt, 400);
  assert.equal(kind(model.onCourse, 4), "finish");
  assert.equal(kind(model.recent, 1), "finish");
  assert.equal(model.recent.find((row) => row.bib === 2).syncAt, 20);
  assert.equal(kind(model.recent, 2), "start");
  assert.equal(kind(model.started, 3), "start");
  assert.equal(model.started.find((row) => row.bib === 3).syncAt, 30);
  assert.equal(kind(model.results, 1), "finish");
  assert.equal(kind(model.results, 2), "start");
  assert.equal(kind(model.results, 3), "start");
  assert.equal(kind(model.coming, 9), "start");
  assert.equal(model.leader.syncKind, "finish");
  assert.equal(model.last.syncKind, "start");
  const dnfOnlyFinish = raceModel({
    payload,
    field,
    timing: new Map([["3", { startMs: null, finishMs: 300 }]]),
  });
  assert.equal(dnfOnlyFinish.results.find((row) => row.bib === 3).syncKind, "finish");
  assert.equal(dnfOnlyFinish.started.find((row) => row.bib === 3).syncKind, "finish");
});

test("result rows keep the time, the gap, and the status tag apart", () => {
  const rows = resultRows({
    results: [
      { rank: 1, name: "DAHLQVIST Maja", nation: "SWE", time: "3:03.76", status: "q" },
      { rank: 2, name: "STAVAAS SKISTAD Kristine", nation: "NOR", time: "3:03.84", diff: "+0.08", status: "finish" },
      { rank: 4, name: "QUINTIN Lena", nation: "FRA", time: "3:04.56", diff: "+0.80", status: "current" },
      { rank: 12, name: "FAEHNDRICH Nadia", nation: "SUI", time: "3:11.02", diff: "+7.26", status: "ll" },
      { rank: "", name: "RIBOM Emma", nation: "SWE", status: "dnf" },
      { rank: 9, name: "MOLTZAN Paula", nation: "USA", status: "dsq" },
    ],
  });
  assert.equal(rows[0].name, "Maja Dahlqvist");
  assert.equal(rows[0].time, "3:03.76");
  assert.equal(rows[0].gap, "");
  assert.equal(rows[0].tag, "Q");
  assert.equal(rows[1].name, "Kristine Stavaas Skistad");
  assert.equal(rows[1].gap, "+0.08");
  assert.equal(rows[1].tag, "");
  assert.equal(rows[2].tag, "CURRENT");
  assert.equal(rows[2].time, "3:04.56");
  assert.equal(rows[3].tag, "LL");
  assert.equal(rows[4].tag, "DNF");
  assert.equal(rows[4].time, "");
  assert.equal(rows[4].dnf, true);
  assert.equal(rows[5].tag, "DSQ");
  assert.equal(rows[5].dnf, true);
});

test("sprint heats come from the FIS grid, and a qualification does not", () => {
  const row = (bib, status) => [bib, status, null, null, null];
  const quarters = {};
  for (let heat = 1; heat <= 5; heat += 1) {
    const start = heat * 10;
    for (let lane = 0; lane < 6; lane += 1) {
      const fresh = heat === 5;
      quarters[start + lane] = row(heat * 10 + lane, fresh ? "" : "finish");
    }
  }
  const quartersOnly = ccLivePayload(`<lt>${php({
    runno: [1, 0],
    runinfo: [1, "", 0, "", ""],
    startlist: quarters,
    racers: { 1: [1, 1, "SVAHN", "Linn", "SWE"] },
    result: {},
    message: "",
  })}</lt>`, "cc0019");
  assert.equal(quartersOnly.heats.length, 5);
  assert.deepEqual(quartersOnly.heats.map((heat) => heat.label), ["QF 1", "QF 2", "QF 3", "QF 4", "QF 5"]);
  assert.equal(quartersOnly.heats.find((heat) => heat.current).label, "QF 5");
  assert.equal(quartersOnly.heats[0].done, true);
  assert.equal(quartersOnly.heats[4].done, false);

  const semiGrid = {};
  [1, 4, 8, 5, 21, 3].forEach((bib, index) => { semiGrid[10 + index] = row(bib, ""); });
  [10, 18, 6, 13, 27, 22].forEach((bib, index) => { semiGrid[20 + index] = row(bib, "start"); });
  const past = {};
  for (let heat = 1; heat <= 5; heat += 1) {
    for (let lane = 0; lane < 6; lane += 1) past[heat * 10 + lane] = [heat * 10 + lane, "q", 160000, "NAME", "A", "finish"];
  }
  const running = sprintHeats({
    runno: { 0: 2, 1: 0 },
    runinfo: { 0: 2, 1: "", 2: 0, 3: "", 4: "" },
    startlist: semiGrid,
    tabrunsprec: { 0: past },
  });
  assert.deepEqual(running.map((heat) => heat.label), ["QF 1", "QF 2", "QF 3", "QF 4", "QF 5", "SF 1", "SF 2"]);
  assert.equal(running.find((heat) => heat.current).label, "SF 2");
  assert.equal(running.find((heat) => heat.label === "SF 2").live, true);

  const finalGrid = {};
  [2, 15, 1, 8, 7, 17].forEach((bib, index) => { finalGrid[10 + index] = row(bib, "finish"); });
  const semisDone = {};
  [1, 4, 8, 5, 21, 3].forEach((bib, index) => { semisDone[10 + index] = row(bib, "finish"); });
  [10, 18, 6, 13, 27, 22].forEach((bib, index) => { semisDone[20 + index] = row(bib, "finish"); });
  const done = sprintHeats({
    runno: { 0: 3, 1: 0 },
    startlist: finalGrid,
    tabrunsprec: {
      0: past,
      1: semisDone,
    },
  });
  assert.equal(done.at(-1).label, "Final");
  assert.equal(done.find((heat) => heat.label === "SF 1").round, 2);
  assert.equal(done.find((heat) => heat.current).label, "Final");

  const finals = { 0: {}, 1: {} };
  [1, 2, 3, 4, 5, 6].forEach((bib, index) => { finals[0][10 + index] = row(bib, "finish"); });
  [7, 8, 9, 10, 11, 12].forEach((bib, index) => { finals[0][20 + index] = row(bib, "finish"); });
  [1, 4, 7, 10, 2, 8].forEach((bib, index) => { finals[1][10 + index] = row(bib, "finish"); });
  [3, 5, 6, 9, 11, 12].forEach((bib, index) => { finals[1][20 + index] = row(bib, "finish"); });
  const both = sprintHeats({ runno: { 0: 3 }, startlist: finals[1], tabrunsprec: { 0: past, 1: finals[0] } });
  assert.deepEqual(both.filter((heat) => heat.round === 3).map((heat) => heat.label), ["B Final", "Final"]);

  const qual = ccLivePayload(`<lt>${php({
    runno: [1, null],
    runinfo: [1, "Q", "", "", ""],
    startlist: {
      0: [1, "q", 1, "finish", "10:15:15"],
      1: [2, "q", 2, "finish", "10:15:30"],
    },
    racers: { 1: [1, 1, "SVAHN", "Linn", "SWE"], 2: [2, 2, "JOENSUU", "Jasmi", "FIN"] },
    result: { 1: [170000], 2: [171000] },
    message: "race finished",
  })}</lt>`, "cc0016");
  assert.deepEqual(qual.heats, []);
  assert.equal(tvSyncKind({ sport: "xc", discipline: "1.2 km Sprint Free" }, qual), "skier");
  assert.equal(tvSyncKind({ sport: "xc", discipline: "1.2 km Sprint Free" }, quartersOnly), "heats");
  assert.equal(tvSyncKind({ sport: "xc", discipline: "20 km Mass Start Free" }, { clocks: {} }), "mass");
  assert.equal(tvSyncKind({ sport: "alpine", discipline: "Slalom" }, null), "skier");
  assert.equal(tvSyncKind({ sport: "xc", discipline: "10 km Interval Start Classic" }, { clocks: {} }), "skier");
});

test("heat mass starts are separate shared clocks, and one gun is not", () => {
  const heats = heatsFromClocks({
    clocks: {
      1: { start: "11:00:00" },
      2: { start: "11:00:00" },
      3: { start: "11:15:00" },
      4: { start: "11:15:00" },
    },
    onCourse: [{ bib: 3 }],
  });
  assert.deepEqual(heats.map((heat) => heat.label), ["Heat 1", "Heat 2"]);
  assert.equal(heats[0].startClock, "11:00:00");
  assert.equal(heats[1].startClock, "11:15:00");
  assert.equal(heats[1].live, true);
  assert.equal(heats[1].current, true);
  assert.deepEqual(heatsFromClocks({
    clocks: { 1: { start: "12:30:00" }, 2: { start: "12:30:00" }, 9: { start: "12:30:05" } },
  }), []);
  const race = { sport: "xc", discipline: "5 km Heat Mass Start Free" };
  assert.equal(tvSyncKind(race, { clocks: heats[0] && {
    1: { start: "11:00:00" },
    2: { start: "11:00:00" },
    3: { start: "11:15:00" },
    4: { start: "11:15:00" },
  } }), "heats");
  assert.equal(raceHeats({ heats: [{ id: "1-qf-1", label: "QF 1", current: true }] }, race)[0].label, "Heat 1");
  const finished = heatsFromClocks({
    clocks: {
      1: { start: "11:00:00" },
      3: { start: "11:00:00" },
      2: { start: "11:16:00" },
      6: { start: "11:16:00" },
    },
    onCourse: [],
    results: [
      { bib: 1, status: "finish" },
      { bib: 3, status: "finish" },
      { bib: 2, status: "finish" },
      { bib: 6, status: "finish" },
    ],
  });
  assert.equal(finished.every((heat) => heat.done), true);
  assert.equal(finished.some((heat) => heat.live || heat.current), false);
});

test("a zero finish cell is not 0.00, and a stale running time is not the finish", () => {
  const data = ccLivePayload(`<lt>${php({
    message: "",
    racedef: {
      0: ["inter", 1, 4],
      1: ["finish", 99, 5],
    },
    startlist: {
      0: [1, "finish", 1, "finish", "11:32:00"],
      1: [2, "finish", 1, "finish", "11:32:00"],
      2: [4, "start", 1, "start", "11:32:00"],
    },
    racers: {
      1: [10, 1, "KLAEBO", "Johannes Hoesflot", "NOR", "", "", "finish", 0, 1, 1],
      2: [11, 2, "SCHUMACHER", "Gus", "USA", "", "", "finish", 546000, 1, 1],
      4: [12, 4, "HEGGEN", "Lars", "NOR", "", "", "start", 140000, 1, 1],
    },
    result: {
      1: [400000, 0],
      2: [546000, 678000],
      4: [140000],
    },
  })}</lt>`, "cc0015");
  assert.equal(data.results.some((row) => row.time === "0.00" || row.diff === "0.00"), false);
  assert.equal(data.results.find((row) => row.bib === 1), undefined);
  assert.equal(data.results.find((row) => row.bib === 2).time, "11:18.00");
  assert.deepEqual(data.onCourse.map((row) => row.bib), [4]);
  assert.equal(data.status, "live");
});

test("a heat left on start is finished when the line split or the race message says so", () => {
  const over = ccLivePayload(`<lt>${php({
    message: "race finished",
    racedef: {
      0: ["inter", 1, 4],
      1: ["finish", 99, 5],
    },
    startlist: {
      0: [1, "finish", 1, "finish", "11:00:00"],
      1: [2, "start", 1, "start", "11:16:00"],
      2: [6, "start", 1, "start", "11:16:00"],
    },
    racers: {
      1: [10, 1, "CYR", "Antoine", "CAN", "", "", "finish", 672000, 1, 1],
      2: [11, 2, "HEGGEN", "Lars", "NOR", "", "", "start", 0, 1, 1],
      6: [12, 6, "IVERSEN", "Emil", "NOR", "", "", "start", 549000, 1, 1],
    },
    result: {
      1: [540000, 672000],
      2: [140000, 0],
      6: [549000, 677000],
    },
  })}</lt>`, "cc0015");
  assert.equal(over.status, "finished");
  assert.deepEqual(over.onCourse, []);
  assert.equal(over.results.find((row) => row.bib === 6).time, "11:17.00");
  assert.equal(over.results.some((row) => row.time === "0.00" || row.diff === "0.00"), false);
  assert.equal(over.results.find((row) => row.bib === 2 && row.time), undefined);
  const model = raceModel({ payload: over, at: 0, now: 1000 });
  assert.equal(model.over, true);
  assert.equal(model.onCourse.length, 0);
  assert.equal(model.status.text.startsWith("Finished"), true);
  assert.equal(model.results.some((row) => row.time === "0.00"), false);
});

test("Davos men's 5 km heat mass start uses the finish split from the live file", () => {
  const xml = readFileSync(new URL("./fixtures/cc0015-main.xml", import.meta.url), "utf8");
  const data = ccLivePayload(xml, "cc0015");
  const race = { sport: "xc", discipline: "5 km Heat Mass Start Free" };
  assert.equal(data.status, "finished");
  assert.equal(data.message, "race finished");
  assert.equal(data.onCourse.length, 0);
  assert.equal(data.counts.starters, 109);
  assert.equal(data.counts.finished, 106);
  assert.equal(data.counts.dnf, 3);
  assert.equal(data.results.some((row) => row.time === "0.00" || row.diff === "0.00"), false);
  assert.equal(data.currentLeader.name, "CYR Antoine");
  assert.equal(data.currentLeader.nation, "CAN");
  assert.equal(data.currentLeader.time, "11:12.17");
  assert.equal(data.results[0].bib, 23);
  assert.equal(data.results[1].diff, "+0.41");
  const klaebo = data.results.find((row) => row.bib === 1);
  assert.equal(klaebo.name, "KLAEBO Johannes Hoesflot");
  assert.equal(klaebo.time, "11:18.48");
  assert.ok(klaebo.rank > 1);
  const gus = data.results.find((row) => row.bib === 4);
  assert.equal(gus.name, "SCHUMACHER Gus");
  assert.match(gus.time, /^11:/);
  const model = raceModel({ payload: data, at: 0, now: 3000 });
  assert.equal(model.over, true);
  assert.equal(model.onCourse.length, 0);
  assert.equal(model.leader.name, "Antoine Cyr");
  assert.equal(model.top[0].name, "Antoine Cyr");
  assert.equal(model.top[0].time, "11:12.17");
  assert.equal(model.top[1].gap, "+0.41");
  assert.equal(model.results.find((row) => row.bib === 1).name, "Johannes Hoesflot Klaebo");
  assert.equal(model.results[0].time, "11:12.17");
  assert.match(model.status.text, /^Finished · 106 of 109 down/);
  const heats = raceHeats(data, race);
  assert.equal(heats.length, 4);
  assert.deepEqual(heats.map((heat) => heat.label), ["Heat 1", "Heat 2", "Heat 3", "Heat 4"]);
  assert.equal(heats.every((heat) => heat.done && !heat.live), true);
  assert.equal(tvSyncKind(race, data), "heats");
});
