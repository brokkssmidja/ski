import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  applyRaceNotice,
  cardStatus,
  livePayloadOk,
  noticeLabel,
  overviewLivePayload,
  parseRaceNotice,
  pollDelay,
  shiftedStartMs,
} from "../live.js";
import {
  alpineLivePayload,
  badgeText,
  chooseTimingPayload,
  raceModel,
  statusModel,
} from "../racemodel.js";
import { openStage } from "../program.js";

const stmoritz = {
  id: "alpine-131605",
  sport: "alpine",
  gender: "women",
  discipline: "Super-G",
  venue: "St. Moritz",
  date: "2026-12-19",
  tz: "Europe/Zurich",
  starts: ["2026-12-19T09:30:00Z"],
};

const valgardena = {
  id: "alpine-131712",
  sport: "alpine",
  gender: "men",
  discipline: "Downhill",
  venue: "Val Gardena",
  date: "2026-12-19",
  tz: "Europe/Rome",
  starts: ["2026-12-19T11:00:00Z"],
};

const ZONE = "America/New_York";

function xml(name) {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
}

test("FIS cancel and delay messages become canceled or postponed", () => {
  assert.equal(parseRaceNotice("Race cancelled"), "canceled");
  assert.equal(parseRaceNotice("Race canceled"), "canceled");
  assert.equal(parseRaceNotice("CANCELLED"), "canceled");
  assert.equal(parseRaceNotice("New start time at 13:00 due to the ongoing work on the slope. Next jury decision at 12:00."), "postponed");
  assert.equal(parseRaceNotice("Race postponed"), "postponed");
  assert.equal(parseRaceNotice("Start delayed"), "postponed");
  assert.equal(parseRaceNotice("Race rescheduled"), "postponed");
  assert.equal(parseRaceNotice("Race interrupted"), "postponed");
  assert.equal(parseRaceNotice("Start interval 1min30s"), null);
  assert.equal(parseRaceNotice("Race completed - Official results"), null);
  assert.equal(parseRaceNotice(""), null);
});

test("al5014 Race cancelled is a canceled payload, not scheduled", () => {
  const data = applyRaceNotice(alpineLivePayload(xml("al5014-main.xml"), "al5014"), stmoritz, ZONE);
  assert.equal(data.status, "canceled");
  assert.equal(data.message, "Race cancelled");
  assert.equal(data.counts.finished, 0);
  assert.equal(livePayloadOk(data, "al5014"), true);
  assert.equal(cardStatus("Underway", data, ZONE), "Canceled");
  assert.equal(badgeText(data, ZONE), "Canceled");
  assert.equal(statusModel(data, ZONE).text, "Canceled");
  assert.equal(raceModel({ payload: data, timeZone: ZONE }).held, true);
  assert.equal(raceModel({ payload: data, timeZone: ZONE }).coming.length, 0);
  assert.equal(raceModel({ payload: data, timeZone: ZONE }).leader, null);
});

test("al0018 new start time is postponed and shows 7:00 AM EST", () => {
  const raw = alpineLivePayload(xml("al0018-main.xml"), "al0018");
  assert.equal(raw.runStart, "2026-12-19T13:00");
  const data = applyRaceNotice(raw, valgardena, ZONE);
  assert.equal(data.status, "postponed");
  assert.equal(shiftedStartMs(data, valgardena), Date.parse("2026-12-19T12:00:00Z"));
  assert.equal(noticeLabel(data, ZONE), "Delayed · 7:00 AM EST");
  assert.equal(cardStatus("Starts in 4m 00s", data, ZONE), "Delayed · 7:00 AM EST");
  assert.equal(badgeText(data, ZONE), "Delayed · 7:00 AM EST");
  assert.equal(statusModel(data, ZONE).text, "Delayed · 7:00 AM EST");
  assert.equal(raceModel({ payload: data, timeZone: ZONE }).held, true);
});

test("an interrupted live race is postponed without wiping a finished race", () => {
  const live = applyRaceNotice({
    status: "live",
    message: "Race interrupted",
    onCourse: [{ bib: 4 }],
    counts: { finished: 3, dnf: 0 },
  });
  assert.equal(live.status, "postponed");
  assert.equal(noticeLabel(live, ZONE), "Interrupted");
  const done = applyRaceNotice({
    status: "finished",
    message: "Race cancelled",
    counts: { finished: 30 },
  });
  assert.equal(done.status, "finished");
  const stillLive = applyRaceNotice({
    status: "live",
    message: "New start time at 13:00",
    onCourse: [{ bib: 1 }],
    counts: { finished: 2 },
  });
  assert.equal(stillLive.status, "live");
});

test("scheduled, live, and finished payloads stay on their clock labels", () => {
  assert.equal(cardStatus("Starts in 10m 00s", { status: "scheduled" }), "Starts in 10m 00s");
  assert.equal(cardStatus("Underway", { status: "live" }), "Underway");
  assert.equal(cardStatus("Underway", { status: "finished" }), "Finished");
  assert.equal(statusModel({
    status: "live",
    run: 1,
    runs: 1,
    counts: { starters: 61, finished: 0, remaining: 61 },
  }).text, "Run 1 of 1 · 0 of 61 down · 61 to go");
  assert.equal(livePayloadOk({ status: "canceled", codex: "al5014" }, "al5014"), true);
  assert.equal(livePayloadOk({ status: "postponed", codex: "al0018" }, "al0018"), true);
  assert.equal(pollDelay("canceled"), 60_000);
  assert.equal(pollDelay("postponed"), 60_000);
  assert.equal(pollDelay("finished"), null);
});

test("overview falls back to the timing file when the relay returns 502", () => {
  const file = alpineLivePayload(xml("al5014-main.xml"), "al5014");
  const relay = { status: "upstream_error", codex: "al5014" };
  const data = overviewLivePayload(false, relay, file, stmoritz, ZONE);
  assert.equal(data.status, "canceled");
  const delayed = overviewLivePayload(
    false,
    { status: "upstream_error", codex: "al0018" },
    alpineLivePayload(xml("al0018-main.xml"), "al0018"),
    valgardena,
    ZONE,
  );
  assert.equal(delayed.status, "postponed");
  assert.equal(noticeLabel(delayed, ZONE), "Delayed · 7:00 AM EST");
  const kept = overviewLivePayload(true, { status: "live", codex: "al0001", message: "" }, file, stmoritz, ZONE);
  assert.equal(kept.status, "live");
});

test("a canceled or delayed timing file beats a relay that still says scheduled", () => {
  const file = applyRaceNotice(alpineLivePayload(xml("al5014-main.xml"), "al5014"), stmoritz, ZONE);
  const relay = { status: "scheduled", codex: "al5014", message: "" };
  assert.equal(chooseTimingPayload(true, relay, file).status, "canceled");
  const delayed = applyRaceNotice(alpineLivePayload(xml("al0018-main.xml"), "al0018"), valgardena, ZONE);
  assert.equal(chooseTimingPayload(true, { status: "scheduled", message: "" }, delayed).status, "postponed");
});

test("a canceled payload keeps the race page open after the clock estimate", () => {
  const race = { ...stmoritz, results: { podium: [] } };
  assert.equal(openStage(race, new Date("2026-12-19T12:00:00Z")), "finished");
  assert.equal(openStage(race, new Date("2026-12-19T12:00:00Z"), { status: "canceled" }), "live");
  assert.equal(openStage(race, new Date("2026-12-19T12:00:00Z"), { status: "postponed" }), "live");
});

test("pollLive reads main.xml through the timing proxies when the relay fails", () => {
  const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
  assert.match(app, /async function pollLive/);
  assert.match(app, /readTimingFallback/);
  assert.match(app, /overviewLivePayload/);
  assert.match(app, /timingXmlUrl/);
  assert.match(app, /alpineLivePayload/);
  assert.match(app, /fetchCcXml/);
  const live = app.slice(app.indexOf("async function pollLive"), app.indexOf("function ensureLive"));
  assert.match(live, /relayOk \? null : await readTimingFallback/);
});
