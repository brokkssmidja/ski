/** View model for the race page. Pure functions; the page paints them. */

import { applyRaceNotice, formatDiff, noticeLabel } from "./live.js";
import { displayName } from "./results.js";
import { sharedStart } from "./schedule.js";

const SHORT = {
  Slalom: "sl",
  "Giant Slalom": "gs",
  Downhill: "dh",
  "Super-G": "sg",
  Halfpipe: "hp",
  "Halfpipe Qualification": "hp-q",
  Slopestyle: "ss",
  "Slopestyle Qualification": "ss-q",
  "Big Air": "ba",
  "Big Air Qualification": "ba-q",
};

const DONE = new Set(["finish", "dnf", "dns", "dsq", "dq", "dqf"]);

function venueSlug(venue) {
  return String(venue || "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function discSlug(discipline) {
  if (SHORT[discipline]) return SHORT[discipline];
  const text = String(discipline || "");
  if (/relay/i.test(text)) return "relay";
  const km = /^(\d+(?:\.\d+)?)\s*km/i.exec(text);
  const bits = [];
  if (km) bits.push(`${km[1].replace(".", "")}k`);
  if (/sprint/i.test(text)) bits.push("sprint");
  if (/skiathlon/i.test(text)) bits.push("skiathlon");
  if (/pursuit/i.test(text)) bits.push("pursuit");
  return bits.join("-") || "race";
}

function genderSlug(gender) {
  if (gender === "women" || gender === "men" || gender === "mixed") return gender;
  return "open";
}

/** Readable hash. A repeated venue and discipline gets the month and day. */
export function raceSlug(race, races = []) {
  const base = `${venueSlug(race.venue)}-${discSlug(race.discipline)}-${genderSlug(race.gender)}`;
  const twins = races.filter((item) => (
    venueSlug(item.venue) === venueSlug(race.venue)
    && discSlug(item.discipline) === discSlug(race.discipline)
    && genderSlug(item.gender) === genderSlug(race.gender)
  ));
  if (twins.length <= 1) return base;
  const day = String(race.date || "").slice(5).replace("-", "");
  return day ? `${base}-${day}` : `${base}-${race.id}`;
}

export function findRace(hash, races) {
  const id = String(hash || "").replace(/^#/, "").trim().toLowerCase();
  if (!id) return null;
  return races.find((race) => race.id === id || raceSlug(race, races) === id) || null;
}

export function timingXmlUrl(codex) {
  if (!/^al\d{4}$/i.test(String(codex || ""))) return "";
  return `https://live.fis-ski.com/${String(codex).toLowerCase()}/main.xml`;
}

/**
 * Cross-country livetiming. FIS publishes it at cc-NNNN/main.xml.
 * The alpine relay requests ccNNNN/main.xml, without the hyphen, and that path 404s.
 */
export function ccTimingUrl(codex) {
  const match = /^cc(\d{4})$/i.exec(String(codex || ""));
  if (!match) return "";
  return `https://live.fis-ski.com/cc-${match[1]}/main.xml`;
}

/**
 * How to read a FIS livetiming file from this page.
 * The file itself only allows https://www.fis-ski.com, and live.fis-ski.com
 * rejects Cloudflare egress, so the workers relay and cors.io both fail.
 * Try the file directly (it wins if that CORS rule ever opens), then
 * corsproxy.net, which is not on Cloudflare, then allorigins.
 * Each attempt should be given its own short timeout.
 */
export function timingProxyUrls(direct, now = Date.now()) {
  const bust = Math.floor(Number(now) / 60_000);
  const fresh = `${direct}${String(direct).includes("?") ? "&" : "?"}_=${bust}`;
  const encoded = encodeURIComponent(fresh);
  return [
    direct,
    `https://corsproxy.net/?u=${encoded}`,
    `https://api.allorigins.win/raw?url=${encoded}`,
  ];
}

export const TIMING_PROXY_TIMEOUT_MS = 6000;

export function ordinal(n) {
  const value = Math.abs(Number(n)) || 0;
  const teen = value % 100;
  if (teen >= 11 && teen <= 13) return `${value}th`;
  switch (value % 10) {
    case 1: return `${value}st`;
    case 2: return `${value}nd`;
    case 3: return `${value}rd`;
    default: return `${value}th`;
  }
}

export function formatRunTime(ms) {
  if (!Number.isFinite(ms)) return "";
  const total = Math.max(0, Math.round(ms));
  const frac = String(total % 1000).padStart(3, "0").slice(0, 2);
  const seconds = Math.floor(total / 1000);
  if (seconds >= 60) {
    const minutes = Math.floor(seconds / 60);
    return `${minutes}:${String(seconds % 60).padStart(2, "0")}.${frac}`;
  }
  return `${seconds}.${frac}`;
}

function phpParse(source, index = 0) {
  const type = source[index];
  if (type === "N") return [null, index + 2];
  if (type === "b") return [source[index + 2] === "1", index + 4];
  if (type === "i") {
    const end = source.indexOf(";", index + 2);
    return [Number(source.slice(index + 2, end)), end + 1];
  }
  if (type === "d") {
    const end = source.indexOf(";", index + 2);
    return [Number(source.slice(index + 2, end)), end + 1];
  }
  if (type === "s") {
    const colon = source.indexOf(":", index + 2);
    const length = Number(source.slice(index + 2, colon));
    const start = colon + 2;
    return [source.slice(start, start + length), start + length + 2];
  }
  if (type === "a") {
    const colon = source.indexOf(":", index + 2);
    const count = Number(source.slice(index + 2, colon));
    let cursor = colon + 2;
    const out = {};
    for (let i = 0; i < count; i += 1) {
      const [key, next] = phpParse(source, cursor);
      cursor = next;
      const [value, after] = phpParse(source, cursor);
      cursor = after;
      out[key] = value;
    }
    return [out, cursor + 1];
  }
  throw new Error(`bad timing byte ${type} at ${index}`);
}

function list(node) {
  if (!node || typeof node !== "object") return [];
  return Object.keys(node)
    .filter((key) => /^\d+$/.test(String(key)))
    .map(Number)
    .sort((a, b) => a - b)
    .map((key) => node[key]);
}

function splitsOf(node) {
  return list(node).map(Number).filter((n) => Number.isFinite(n));
}

function timingRoot(xml) {
  const text = String(xml || "");
  const start = text.indexOf("<lt>");
  const end = text.lastIndexOf("</lt>");
  if (start < 0 || end <= start) return null;
  try {
    const [root] = phpParse(text.slice(start + 4, end));
    return root && typeof root === "object" ? root : null;
  } catch {
    return null;
  }
}

/** A split cell. "12670:c" is a corrected time. Zero is not a time. */
function timingNumber(value) {
  if (value == null || value === "") return null;
  const n = parseFloat(String(value).split(":")[0]);
  return Number.isFinite(n) && n !== 0 ? n : null;
}

function runClock(info) {
  if (!info || typeof info !== "object") return "";
  const year = Number(info[2]);
  const month = Number(info[3]);
  const day = Number(info[4]);
  const hour = Number(info[5]);
  const minute = Number(info[6]);
  if (![year, month, day, hour, minute].every((n) => Number.isFinite(n)) || year < 2000) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}`;
}

/**
 * Alpine livetiming main.xml. The relay only sends who is next, not the whole start list
 * or the run 1 time. This file has both. The browser cannot read it directly.
 * Returns null when the document is not that feed.
 */
export function parseTimingXml(xml) {
  const root = timingRoot(xml);
  if (!root) return null;
  const byId = new Map();
  for (const racer of list(root?.racers)) {
    if (!racer || racer[0] == null) continue;
    byId.set(racer[0], {
      id: racer[0],
      last: racer[1] || "",
      first: racer[2] || "",
      nation: racer[3] || "",
    });
  }
  const startRuns = root?.startlist?.[0]?.[0];
  const resultRuns = root?.result?.[0];
  if (!startRuns) return null;
  const run1Times = new Map();
  const run1Rows = [];
  const runIndexes = list(startRuns).map((_, index) => index);
  const runs = runIndexes.map((runIndex) => {
    const entries = list(startRuns[runIndex]);
    const times = list(resultRuns?.[runIndex]);
    return entries.map((entry, index) => {
      const who = byId.get(entry?.[0]) || {};
      const split = splitsOf(times[index]);
      const status = String(entry?.[2] || "").toLowerCase();
      const finished = status === "finish" && split.length > 0;
      const timeMs = finished ? split[split.length - 1] : null;
      const athlete = {
        id: entry?.[0] ?? null,
        bib: entry?.[1] ?? "",
        name: displayName(`${who.last || ""} ${who.first || ""}`.trim()),
        nation: who.nation || "",
        status,
        order: index,
        timeMs,
      };
      if (runIndex === 0 && finished) run1Rows.push(athlete);
      return athlete;
    });
  });
  const best = run1Rows.reduce((min, row) => (row.timeMs < min ? row.timeMs : min), Infinity);
  run1Rows.sort((a, b) => a.timeMs - b.timeMs);
  run1Rows.forEach((row, index) => {
    run1Times.set(row.id, {
      timeMs: row.timeMs,
      time: formatRunTime(row.timeMs),
      rank: index + 1,
      diff: formatDiff(row.timeMs - best),
    });
  });
  for (const run of runs) {
    for (const athlete of run) {
      athlete.run1 = run1Times.get(athlete.id) || null;
    }
  }
  return {
    message: typeof root.message === "string" ? root.message : "",
    runStart: alpineRunStart(root),
    runs,
  };
}

function alpineRunStart(root) {
  return runClock(root?.runinfo?.[0]?.[0]);
}

const ALPINE_OUT = new Set(["dnf", "dns", "dq", "dsq"]);

function activeAlpineRun(runs) {
  let active = 0;
  runs.forEach((run, index) => {
    const states = list(run).map((entry) => String(entry?.[2] || "").toLowerCase());
    if (states.some((state) => state === "start" || state === "nextstart") || states.some(Boolean)) active = index;
    if (states.some((state) => state === "start" || state === "nextstart")) active = index;
  });
  const onCourse = runs.findIndex((run) => list(run).some((entry) => {
    const state = String(entry?.[2] || "").toLowerCase();
    return state === "start" || state === "nextstart";
  }));
  return onCourse >= 0 ? onCourse : active;
}

/**
 * Alpine standings shaped like the relay, read from alNNNN/main.xml.
 * The relay builds the same view and is unreachable from Cloudflare.
 * Run 2 and later use the finish split FIS publishes, which is the total time.
 */
export function alpineLivePayload(xml, codex) {
  const root = timingRoot(xml);
  if (!root) return null;
  const racers = {};
  for (const racer of list(root.racers)) {
    if (!racer || racer[0] == null) continue;
    racers[String(racer[0])] = {
      name: `${racer[2] || ""} ${racer[1] || ""}`.trim(),
      nation: racer[3] || "",
    };
  }
  const runsSL = list(root.startlist?.[0]?.[0]);
  if (!runsSL.length) return null;
  const runsRes = list(root.result?.[0]);
  const runsDef = list(root.racedef?.[0]);
  const active = activeAlpineRun(runsSL);
  const defs = list(runsDef[active]).map((item) => ({ type: item?.[0] }));
  const finIdx = defs.findIndex((item) => item.type === "finish");
  const startRows = list(runsSL[active]);
  if (!startRows.length) return null;
  const res = runsRes[active] || {};
  const entries = startRows.map((entry, pos) => {
    const who = racers[String(entry?.[0])] || { name: String(entry?.[0] ?? ""), nation: "" };
    const row = res[pos] || null;
    return {
      pos: pos + 1,
      bib: entry?.[1],
      status: String(entry?.[2] || "").toLowerCase(),
      name: who.name || String(entry?.[0] ?? ""),
      nation: who.nation || "",
      finishMs: row && finIdx >= 0 ? timingNumber(row[finIdx]) : null,
    };
  }).filter((entry) => entry.bib != null && entry.bib !== "");
  if (!entries.length) return null;

  const finished = entries
    .filter((entry) => entry.finishMs != null && !ALPINE_OUT.has(entry.status))
    .sort((a, b) => a.finishMs - b.finishMs || a.pos - b.pos);
  const leaderMs = finished[0]?.finishMs;
  const ranked = (entry, index) => (entry ? {
    rank: index + 1,
    bib: entry.bib,
    name: entry.name,
    nation: entry.nation,
    time: formatRunTime(entry.finishMs),
    timeMs: entry.finishMs,
    diff: leaderMs == null ? null : (index === 0 ? "0.00" : formatDiff(entry.finishMs - leaderMs)),
    status: entry.status || undefined,
  } : null);
  const on = entries.filter((entry) => entry.status === "start");
  const waiting = (rows) => rows.filter((entry) => !entry?.[2] || entry[2] === "nextstart");
  let nextRows = entries.filter((entry) => entry.status === "" || entry.status === "nextstart");
  const done = entries.filter((entry) => entry.status !== "" && entry.status !== "start" && entry.status !== "nextstart").length;
  let status = "scheduled";
  if (on.length || (done > 0 && done < entries.length)) status = "live";
  else if (done === entries.length) status = active === runsSL.length - 1 ? "finished" : "between_runs";
  else if (active > 0) status = "between_runs";
  if (status === "scheduled" && active === 0 && runsSL.length > 1 && list(runsSL[0]).some((entry) => entry?.[2])) {
    status = "between_runs";
  }
  let nextRun = null;
  if (status === "between_runs" && runsSL[active + 1]) {
    nextRun = active + 2;
    nextRows = waiting(list(runsSL[active + 1])).map((entry, index) => {
      const who = racers[String(entry?.[0])] || { name: String(entry?.[0] ?? ""), nation: "" };
      return { pos: index + 1, bib: entry?.[1], name: who.name, nation: who.nation || "", status: String(entry?.[2] || "").toLowerCase() };
    });
  }

  let lastFinisher = null;
  const point = finIdx >= 0 ? root.statuspoint?.[finIdx] : null;
  if (point && point[0] != null) {
    const who = entries.find((entry) => entry.bib === point[0]);
    const finishMs = timingNumber(point[1]);
    lastFinisher = {
      bib: point[0],
      name: who?.name ?? null,
      nation: who?.nation ?? null,
      time: finishMs == null ? null : formatRunTime(finishMs),
      diff: typeof point[2] === "number" ? `${point[2] >= 0 ? "+" : ""}${(point[2] / 1000).toFixed(2)}` : null,
      rank: point[3] === "" ? null : point[3],
    };
  } else {
    const gone = entries.filter((entry) => entry.status && entry.status !== "start" && entry.status !== "nextstart");
    const last = gone[gone.length - 1];
    if (last) {
      const place = finished.indexOf(last);
      lastFinisher = {
        bib: last.bib,
        name: last.name,
        nation: last.nation,
        time: last.finishMs == null ? null : formatRunTime(last.finishMs),
        status: last.status,
        rank: place >= 0 ? place + 1 : null,
      };
    }
  }

  return applyRaceNotice({
    source: "fis-xml",
    codex: String(codex || "").toLowerCase(),
    status,
    run: active + 1,
    runs: runsSL.length,
    runStart: runClock(root.runinfo?.[0]?.[active]) || alpineRunStart(root),
    message: typeof root.message === "string" ? root.message : "",
    currentLeader: ranked(finished[0], 0),
    lastFinisher,
    onCourse: on.map((entry) => ({ bib: entry.bib, name: entry.name, nation: entry.nation })),
    nextOnCourse: nextRows.map((entry) => ({
      pos: entry.pos,
      bib: entry.bib,
      name: entry.name,
      nation: entry.nation,
      next: entry.status === "nextstart" || undefined,
    })),
    nextRun,
    results: finished.map(ranked),
    counts: {
      starters: entries.length,
      finished: finished.length,
      dnf: entries.filter((entry) => entry.status === "dnf").length,
      remaining: entries.filter((entry) => entry.status === "" || entry.status === "nextstart").length,
    },
    timesNote: active > 0 ? "Run 2+ times are cumulative (total) times, as FIS reports them" : undefined,
  });
}

const CC_OUT = new Set(["dnf", "dns", "dsq", "dq", "dqf", "ral"]);
const CC_TIMED = new Set(["finish", "q", "nq", "lucky", "currentlucky", "ll", "ql"]);

function clockSeconds(value) {
  const match = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(String(value || ""));
  if (!match) return null;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

/** A split cell. "12670:c" is corrected. Zero is an empty cell, not a time. */
function splitCells(node) {
  return list(node).map((value) => {
    const n = parseFloat(String(value ?? "").split(":")[0]);
    return Number.isFinite(n) && n > 0 ? n : null;
  });
}

function finishPointIndex(racedef) {
  const index = list(racedef).findIndex((item) => String(item?.[0] || "") === "finish");
  return index >= 0 ? index : null;
}

/**
 * Time at the finish line.
 * When racedef has a finish point, only that cell counts. A trailing 0 is an
 * empty cell (it formats as 0.00). The racer's stored running time, field 8,
 * lags on a heat mass start: it stays on an earlier split, or on 0, after the
 * finish cell already has the result. It is the finish only when the file has
 * no finish point, as in an interval start or a sprint qualification.
 * A row that has not reached the finish point yet is not a finish.
 */
function finishLineMs(cells, finishAt, stored) {
  if (finishAt != null) {
    if (finishAt >= cells.length) return null;
    const atLine = cells[finishAt];
    return atLine != null ? atLine : null;
  }
  const last = [...cells].reverse().find((n) => n != null) ?? null;
  const cached = Number(stored);
  const running = Number.isFinite(cached) && cached > 0 ? cached : null;
  if (running != null && (last == null || running >= last)) return running;
  return last;
}

/** FIS sets this once the race is over, sometimes before every heat's status flips. */
function raceDeclaredOver(message) {
  return /race finished|official results|race completed/i.test(String(message || ""));
}

/**
 * Standings shaped like the alpine relay, read from a cross-country main.xml.
 * Start-list rows are bib, status, and the local start clock. Racers carry the name.
 * A finish time is the finish-line split, in milliseconds. Someone still marked
 * "start" is on course until that split arrives, or the file says the race is over.
 */
export function ccLivePayload(xml, codex) {
  const root = timingRoot(xml);
  if (!root) return null;
  const racers = root?.racers || {};
  const times = root?.result || {};
  const finishAt = finishPointIndex(root?.racedef);
  const declaredOver = raceDeclaredOver(root?.message);
  const athletes = list(root?.startlist).filter((entry) => entry && typeof entry === "object").map((entry) => {
    const bib = entry[0];
    if (!Number.isFinite(Number(bib))) return null;
    const who = racers[bib] || {};
    let status = String(entry[1] || who[7] || "").toLowerCase();
    const cells = splitCells(times[bib]);
    const splits = cells.filter((n) => n != null);
    const line = CC_OUT.has(status) ? null : finishLineMs(cells, finishAt, who[8]);
    let timeMs = null;
    if (line != null && CC_TIMED.has(status)) {
      timeMs = line;
    } else if (line != null && status === "start" && finishAt != null) {
      timeMs = line;
      status = "finish";
    }
    return {
      bib: Number(bib),
      name: `${who[2] || ""} ${who[3] || ""}`.trim(),
      nation: who[4] || "",
      status,
      timeMs: Number.isFinite(timeMs) ? timeMs : null,
      startSec: clockSeconds(entry[4]),
      splits,
    };
  }).filter(Boolean);
  if (!athletes.length) return null;

  const finished = athletes
    .filter((athlete) => athlete.timeMs != null && athlete.status !== "start" && !CC_OUT.has(athlete.status))
    .sort((a, b) => a.timeMs - b.timeMs || a.bib - b.bib);
  const best = finished[0]?.timeMs ?? 0;
  const ranked = finished.map((athlete, index) => ({
    ...athlete,
    rank: index + 1,
    time: formatRunTime(athlete.timeMs),
    diff: index === 0 ? "" : formatDiff(athlete.timeMs - best),
  }));
  const on = declaredOver ? [] : athletes
    .filter((athlete) => athlete.status === "start")
    .sort((a, b) => (a.startSec ?? 0) - (b.startSec ?? 0) || a.bib - b.bib);
  const out = athletes.filter((athlete) => CC_OUT.has(athlete.status));
  const waiting = athletes.filter((athlete) => athlete.status === "" || athlete.status === "nextstart");
  let status = "scheduled";
  if (declaredOver || (!on.length && !waiting.length && (ranked.length || out.length))) status = "finished";
  else if (on.length || ranked.length || out.length) status = "live";
  const counts = {
    starters: athletes.length,
    finished: ranked.length,
    dnf: out.length,
  };
  if (waiting.length && status !== "finished") counts.remaining = waiting.length;
  const clocks = {};
  for (const athlete of athletes) {
    if (athlete.startSec == null && athlete.timeMs == null) continue;
    clocks[athlete.bib] = {
      start: clockFromSec(athlete.startSec),
      timeMs: athlete.timeMs,
    };
  }
  const leader = ranked[0] || null;
  const last = ranked.reduce((pick, athlete) => {
    const stamp = (athlete.startSec ?? -1) * 1000 + athlete.timeMs;
    if (!pick || stamp >= pick.stamp) return { athlete, stamp };
    return pick;
  }, null);
  return applyRaceNotice({
    source: "fis-cc",
    codex: String(codex || "").toLowerCase(),
    status,
    counts,
    onCourse: on.map((athlete) => ({ bib: athlete.bib, name: athlete.name, nation: athlete.nation })),
    nextOnCourse: waiting.map((athlete) => ({ bib: athlete.bib, name: athlete.name, nation: athlete.nation })),
    results: [
      ...ranked.map((athlete) => ({
        rank: athlete.rank,
        bib: athlete.bib,
        name: athlete.name,
        nation: athlete.nation,
        time: athlete.time,
        diff: athlete.diff,
        status: athlete.status === "finish" ? "finish" : athlete.status,
        timeMs: athlete.timeMs,
      })),
      ...out.map((athlete) => ({
        rank: "",
        bib: athlete.bib,
        name: athlete.name,
        nation: athlete.nation,
        time: "",
        diff: "",
        status: athlete.status,
      })),
    ],
    currentLeader: leader && {
      rank: 1,
      bib: leader.bib,
      name: leader.name,
      nation: leader.nation,
      time: leader.time,
      diff: "",
    },
    lastFinisher: last && {
      rank: last.athlete.rank,
      bib: last.athlete.bib,
      name: last.athlete.name,
      nation: last.athlete.nation,
      time: last.athlete.time,
      diff: last.athlete.diff,
      status: "finish",
    },
    message: typeof root.message === "string" ? root.message : "",
    clocks,
    heats: sprintHeats(root),
    bracket: sprintBracket(root),
    qualification: qualificationBoard(root),
    points: timingPoints(root?.racedef),
    timing: athletes.map((athlete) => ({
      bib: athlete.bib,
      name: athlete.name,
      nation: athlete.nation,
      status: athlete.status,
      splits: athlete.splits,
      timeMs: athlete.timeMs,
    })),
  });
}

function timingPoints(racedef) {
  return list(racedef)
    .map((item) => ({ kind: String(item?.[0] || ""), km: Number(item?.[2]) }))
    .filter((point) => (point.kind === "inter" || point.kind === "finish") && Number.isFinite(point.km))
    .map((point) => point.km);
}

/** Most of the field shares one start clock. That is a mass start even if the title does not say so. */
export function sameGun(payload) {
  const clocks = payload?.clocks;
  if (!clocks || typeof clocks !== "object") return false;
  const starts = Object.values(clocks).map((clock) => clock?.start).filter(Boolean);
  if (starts.length < 2) return false;
  const counts = new Map();
  for (const start of starts) counts.set(start, (counts.get(start) || 0) + 1);
  const best = Math.max(...counts.values());
  return best >= starts.length - 1 && best / starts.length >= 0.8;
}

const HEAT_LIVE = new Set(["start", "nextstart"]);

function clockText(value) {
  return /^\d{1,2}:\d{2}:\d{2}$/.test(String(value || "")) ? String(value) : "";
}

function filledSlots(node) {
  if (!node || typeof node !== "object") return [];
  return Object.keys(node)
    .filter((key) => /^\d+$/.test(key) && node[key] && typeof node[key] === "object")
    .map(Number)
    .sort((a, b) => a - b);
}

/**
 * Sprint heats in a FIS livetiming file sit on a grid, six to a column.
 * Slots 10–15 are heat 1, 20–25 heat 2, and so on. Qualification and
 * interval starts are a dense list with a start clock on each row, not this grid.
 * Checked against the Davos sprint files (cc-0018, cc-0019) on 12 Dec 2026:
 * the grid is there, and the heat rows do not carry a wall-clock start.
 */
function isHeatGrid(node) {
  const slots = filledSlots(node);
  if (!slots.length) return false;
  const timed = slots.filter((slot) => clockText(node[slot]?.[4])).length;
  if (timed * 2 >= slots.length) return false;
  const blocks = new Map();
  for (const slot of slots) {
    if (slot < 10) continue;
    const block = Math.floor(slot / 10);
    blocks.set(block, (blocks.get(block) || 0) + 1);
  }
  return [...blocks.values()].some((count) => count >= 2);
}

function blocksOf(node) {
  const grouped = new Map();
  for (const slot of filledSlots(node)) {
    if (slot < 10) continue;
    const block = Math.floor(slot / 10);
    const rows = grouped.get(block) || [];
    rows.push(node[slot]);
    grouped.set(block, rows);
  }
  return [...grouped.keys()].sort((a, b) => a - b).flatMap((block) => {
    const bibs = [];
    const clocks = [];
    let live = false;
    let pending = 0;
    let settled = 0;
    for (const row of grouped.get(block)) {
      const bib = row?.[0];
      if (bib == null || bib === "") continue;
      bibs.push(bib);
      const status = String(row?.[1] || "").toLowerCase();
      const clock = clockText(row?.[4]);
      if (clock) clocks.push(clock);
      if (HEAT_LIVE.has(status)) live = true;
      else if (!status) pending += 1;
      else settled += 1;
    }
    if (bibs.length < 2) return [];
    return [{
      bibs,
      live,
      done: !live && pending === 0 && settled > 0,
      startClock: clocks[0] || "",
    }];
  });
}

function heatLabels(count, round, rounds) {
  const later = rounds.some((item) => item.round > round.round);
  const prev = [...rounds].reverse().find((item) => item.round < round.round);
  if (count >= 3) return Array.from({ length: count }, (_, index) => `QF ${index + 1}`);
  if (count === 1) return ["Final"];
  if (count === 2 && !later && prev && prev.heats.length === 2) return ["B Final", "Final"];
  if (count === 2) return ["SF 1", "SF 2"];
  return Array.from({ length: count }, (_, index) => `Heat ${index + 1}`);
}

/**
 * Heats the FIS file actually lists.
 * Past rounds are in `tabrunsprec`. The round on screen is `startlist`,
 * and `runno[0]` is that round (1 quarterfinals, 2 semifinals, 3 final).
 * A round of one is the final. Two heats are semifinals until a later round
 * exists; two heats after the semifinals are the B final and the final.
 */
export function sprintHeats(root) {
  if (!root || typeof root !== "object") return [];
  if (String(root.runinfo?.[1] || "") === "Q") return [];
  const rounds = [];
  const past = root.tabrunsprec;
  if (past && typeof past === "object") {
    for (const key of Object.keys(past).filter((item) => /^\d+$/.test(item)).sort((a, b) => Number(a) - Number(b))) {
      const heats = blocksOf(past[key]);
      if (heats.length) rounds.push({ round: Number(key) + 1, heats });
    }
  }
  if (isHeatGrid(root.startlist)) {
    const heats = blocksOf(root.startlist);
    const roundNo = Number(root.runno?.[0]);
    const round = Number.isFinite(roundNo) && roundNo > 0 ? roundNo : rounds.length + 1;
    if (heats.length) {
      const existing = rounds.find((item) => item.round === round);
      if (existing) existing.heats = heats;
      else rounds.push({ round, heats });
    }
  }
  rounds.sort((a, b) => a.round - b.round);
  const flat = [];
  for (const round of rounds) {
    const labels = heatLabels(round.heats.length, round, rounds);
    round.heats.forEach((heat, index) => {
      const label = labels[index] || `Heat ${index + 1}`;
      flat.push({
        id: `${round.round}-${label.toLowerCase().replace(/\s+/g, "-")}`,
        label,
        round: round.round,
        index: index + 1,
        bibs: heat.bibs,
        live: !!heat.live,
        done: !!heat.done,
        startClock: heat.startClock || "",
      });
    });
  }
  const current = flat.find((heat) => heat.live) || flat.find((heat) => !heat.done) || flat.at(-1);
  return flat.map((heat) => ({ ...heat, current: !!current && heat.id === current.id }));
}

const HEAT_DONE = new Set(["finish", "q", "nq", "lucky", "currentlucky", "ll", "ql", "ff", "photo", "dnf", "dns", "dsq", "dq", "dqf", "ral"]);
const HEAT_QUAL = new Set(["q", "ql"]);
const HEAT_LUCKY = new Set(["lucky", "ll"]);
const HEAT_PHOTO = new Set(["ff", "photo"]);
const HEAT_OUT = new Set(["dnf", "dns", "dsq", "dq", "dqf", "ral"]);

function racerOf(root, bib) {
  const who = root?.racers?.[bib] || root?.racers?.[String(bib)] || {};
  return who && typeof who === "object" ? who : {};
}

function yellowCard(who, row) {
  const marks = [who?.[5], who?.[6], row?.[8]].map((value) => String(value || "").toLowerCase());
  return marks.some((mark) => mark === "yellow" || mark === "yc");
}

function pastHeatRow(row) {
  return typeof row?.[3] === "string" && row[3] !== "" && Number(row?.[2]) > 1000;
}

function heatTimeMs(root, bib, row) {
  if (pastHeatRow(row) && Number(row[2]) > 0) return Number(row[2]);
  const cells = splitCells(root?.result?.[bib] || root?.result?.[String(bib)]);
  const fromResult = [...cells].reverse().find((n) => n != null);
  if (fromResult != null) return fromResult;
  const stored = Number(racerOf(root, bib)[8]);
  return Number.isFinite(stored) && stored > 0 ? stored : null;
}

function heatPerson(root, row) {
  const bib = Number(row?.[0]);
  if (!Number.isFinite(bib)) return null;
  const who = racerOf(root, bib);
  const last = pastHeatRow(row) ? row[3] : (who[2] || "");
  const first = pastHeatRow(row) ? row[4] : (who[3] || "");
  const status = String(row?.[1] || who[7] || "").toLowerCase();
  const timeMs = HEAT_OUT.has(status) ? null : heatTimeMs(root, bib, row);
  return {
    bib,
    name: displayName(`${last} ${first}`.trim()),
    nation: who[4] || "",
    status,
    timeMs: Number.isFinite(timeMs) ? timeMs : null,
    yellow: yellowCard(who, row),
    photo: HEAT_PHOTO.has(status),
    lucky: HEAT_LUCKY.has(status) || status === "currentlucky",
    qualified: HEAT_QUAL.has(status),
  };
}

function rankedHeatRows(people, { done, final }) {
  const timed = people
    .filter((row) => row.timeMs != null && !HEAT_OUT.has(row.status))
    .sort((a, b) => a.timeMs - b.timeMs || a.bib - b.bib);
  const best = timed[0]?.timeMs ?? null;
  const rankOf = new Map(timed.map((row, index) => [row.bib, index + 1]));
  const rows = people.map((row) => {
    const rank = rankOf.get(row.bib) || "";
    const place = Number(rank);
    const qualified = row.qualified || (!final && done && place > 0 && place <= 2);
    return {
      rank,
      bib: row.bib,
      name: row.name,
      nation: row.nation,
      time: row.photo ? "Photo" : (row.timeMs != null ? formatRunTime(row.timeMs) : ""),
      diff: row.timeMs != null && best != null && place !== 1 ? formatDiff(row.timeMs - best) : "",
      photo: !!row.photo,
      lucky: !!row.lucky && !qualified,
      qualified: !!qualified,
      yellow: !!row.yellow,
      podium: !!(final && done && place >= 1 && place <= 3),
      status: row.status,
      timeMs: row.timeMs,
    };
  });
  if (!done) return rows;
  return [...rows].sort((a, b) => {
    const ar = Number(a.rank) || 99;
    const br = Number(b.rank) || 99;
    return ar - br || Number(a.bib) - Number(b.bib);
  });
}

function heatState(people) {
  if (!people.length) return "pending";
  if (people.some((row) => row.status === "start" || row.status === "nextstart")) return "live";
  const settled = people.filter((row) => HEAT_DONE.has(row.status) || row.timeMs != null);
  if (settled.length === people.length) return "done";
  if (settled.length) return "live";
  return "pending";
}

function gridHeats(root, node, { past = false } = {}) {
  if (!node || typeof node !== "object") return [];
  const grouped = new Map();
  for (const slot of filledSlots(node)) {
    if (slot < 10) continue;
    const block = Math.floor(slot / 10);
    const rows = grouped.get(block) || [];
    rows.push(node[slot]);
    grouped.set(block, rows);
  }
  return [...grouped.keys()].sort((a, b) => a - b).flatMap((block) => {
    const people = grouped.get(block).map((row) => heatPerson(root, row)).filter(Boolean);
    if (people.length < 2) return [];
    const state = heatState(people);
    return [{
      index: block,
      people,
      state,
      startClock: past ? "" : (clockText(grouped.get(block)[0]?.[4]) || ""),
    }];
  });
}

function roundTitle(kind, index, count) {
  if (kind === "qf") return `Quarterfinals Heat ${index}`;
  if (kind === "sf") return count > 1 ? `Semifinals Heat ${index}` : "Semifinals";
  if (kind === "b") return "B Final";
  return "Final";
}

function roundKind(heatCount, roundNo, later) {
  if (heatCount >= 3) return "qf";
  if (heatCount === 1) return "f";
  if (heatCount === 2 && !later && roundNo >= 3) return "finals";
  if (heatCount === 2) return "sf";
  return "heat";
}

function presentHeat(heat, kind, index, count, roundDone) {
  const done = heat.state === "done";
  const final = kind === "f" || kind === "b";
  const rows = rankedHeatRows(heat.people || [], { done, final });
  if (roundDone && !final) {
    const lucky = rows.filter((row) => row.status === "currentlucky" || row.lucky);
    for (const row of lucky) {
      row.lucky = !row.qualified;
    }
  } else {
    for (const row of rows) {
      if (row.status === "currentlucky") row.lucky = false;
    }
  }
  return {
    id: `${kind}-${index}`,
    label: kind === "qf" ? `QF ${index}` : kind === "sf" ? `SF ${index}` : kind === "b" ? "B Final" : "Final",
    title: roundTitle(kind, index, count),
    state: heat.state || "pending",
    startClock: heat.startClock || "",
    rows,
  };
}

function emptyHeat(kind, index, count) {
  return presentHeat({ people: [], state: "pending", startClock: "" }, kind, index, count, false);
}

/**
 * Full sprint bracket from a FIS livetiming file.
 * Past rounds sit in tabrunsprec with times. The round on screen is startlist.
 * Qualifiers are FIS `q` or the first two finishers. Lucky losers are `lucky`.
 * `ff` is a photo finish. Yellow cards are `yc` or `yellow`.
 */
export function sprintBracket(root) {
  if (!root || typeof root !== "object") return null;
  if (String(root.runinfo?.[1] || "") === "Q") return null;
  const rounds = [];
  const past = root.tabrunsprec;
  if (past && typeof past === "object") {
    for (const key of Object.keys(past).filter((item) => /^\d+$/.test(item)).sort((a, b) => Number(a) - Number(b))) {
      const heats = gridHeats(root, past[key], { past: true });
      if (heats.length) rounds.push({ round: Number(key) + 1, heats });
    }
  }
  if (isHeatGrid(root.startlist)) {
    const heats = gridHeats(root, root.startlist);
    const roundNo = Number(root.runno?.[0]);
    const round = Number.isFinite(roundNo) && roundNo > 0 ? roundNo : rounds.length + 1;
    if (heats.length) {
      const existing = rounds.find((item) => item.round === round);
      if (existing) existing.heats = heats;
      else rounds.push({ round, heats });
    }
  }
  if (!rounds.length) return null;
  rounds.sort((a, b) => a.round - b.round);
  const columns = { qf: [], sf: [], f: [] };
  rounds.forEach((round, roundIndex) => {
    const later = rounds.slice(roundIndex + 1).some((item) => item.heats.length);
    const kind = roundKind(round.heats.length, round.round, later);
    const roundDone = round.heats.every((heat) => heat.state === "done");
    if (kind === "finals") {
      columns.f.push(presentHeat(round.heats[0], "b", 1, 2, roundDone));
      columns.f.push(presentHeat(round.heats[1], "f", 1, 1, roundDone));
      return;
    }
    const bucket = kind === "qf" ? "qf" : kind === "sf" ? "sf" : "f";
    round.heats.forEach((heat, index) => {
      columns[bucket].push(presentHeat(heat, bucket === "f" ? "f" : bucket, index + 1, round.heats.length, roundDone));
    });
  });
  if (columns.qf.length && !columns.sf.length) {
    columns.sf = [emptyHeat("sf", 1, 2), emptyHeat("sf", 2, 2)];
  }
  if ((columns.qf.length || columns.sf.length) && !columns.f.length) {
    columns.f = [emptyHeat("f", 1, 1)];
  }
  return {
    columns: [
      { id: "qf", label: "Quarterfinals", heats: columns.qf },
      { id: "sf", label: "Semifinals", heats: columns.sf },
      { id: "f", label: "Final", heats: columns.f },
    ].filter((column) => column.heats.length),
  };
}

export function sprintBracketFromXml(xml) {
  return sprintBracket(timingRoot(xml));
}

/** Qualification top 30, when this file is the sprint qualification. */
export function qualificationBoard(root) {
  if (!root || String(root.runinfo?.[1] || "") !== "Q") return [];
  const rows = [];
  for (const entry of list(root.startlist)) {
    if (!entry || entry[0] == null) continue;
    const bib = Number(entry[0]);
    const who = racerOf(root, bib);
    const status = String(entry[1] || who[7] || "").toLowerCase();
    const rank = Number(entry[2]);
    const timeMs = heatTimeMs(root, bib, entry);
    if (!Number.isFinite(rank) || rank < 1) continue;
    rows.push({
      rank,
      bib,
      name: displayName(`${who[2] || ""} ${who[3] || ""}`.trim()),
      nation: who[4] || "",
      time: timeMs != null ? formatRunTime(timeMs) : "",
      diff: "",
      status,
      qualified: status === "q" || rank <= 30,
    });
  }
  rows.sort((a, b) => a.rank - b.rank);
  const top = rows.slice(0, 30);
  const leader = rows.find((row) => row.rank === 1);
  const leaderMs = leader ? heatTimeMs(root, leader.bib, null) : null;
  return top.map((row) => {
    const timeMs = heatTimeMs(root, row.bib, null);
    return {
      ...row,
      diff: row.rank === 1 || timeMs == null || leaderMs == null ? "" : formatDiff(timeMs - leaderMs),
    };
  });
}

export function qualificationFromXml(xml) {
  return qualificationBoard(timingRoot(xml));
}

function stripHeatResults(heat) {
  return {
    ...heat,
    state: heat.state === "done" || heat.state === "live" ? "pending" : heat.state,
    rows: (heat.rows || []).map((row) => ({
      rank: "",
      bib: row.bib,
      name: row.name,
      nation: row.nation,
      time: "",
      diff: "",
      photo: false,
      lucky: false,
      qualified: false,
      yellow: false,
      podium: false,
      status: "",
    })),
  };
}

function hideBracketResults(bracket) {
  if (!bracket?.columns) return bracket;
  return {
    ...bracket,
    columns: bracket.columns.map((column) => ({
      ...column,
      heats: column.heats.map(stripHeatResults),
    })),
  };
}

function snapshotBefore(snapshots, target) {
  let chosen = null;
  for (const snap of Array.isArray(snapshots) ? snapshots : []) {
    if (snap && Number.isFinite(Number(snap.at)) && Number(snap.at) <= target) chosen = snap;
  }
  return chosen;
}

/**
 * Bracket as of the TV picture.
 * A delay uses the snapshot at or before now minus the delay, the same
 * window as the rest of the race page. If that snapshot is missing, heat
 * results stay hidden and only start lists remain.
 */
export function delayedSprintView({
  payload = null,
  snapshots = [],
  delayMs = 0,
  now = 0,
  qualification = [],
} = {}) {
  const delay = Math.max(0, Number(delayMs) || 0);
  const bracket = payload?.bracket || null;
  if (!bracket?.columns?.length) {
    return { bracket: null, qualification: delay ? [] : (qualification || payload?.qualification || []) };
  }
  if (delay <= 0) {
    return { bracket, qualification: qualification.length ? qualification : (payload?.qualification || []) };
  }
  const delayed = snapshotBefore(snapshots, now - delay);
  if (delayed?.payload?.bracket?.columns?.length) {
    return {
      bracket: delayed.payload.bracket,
      qualification: delayed.payload.qualification || [],
    };
  }
  return {
    bracket: hideBracketResults(bracket),
    qualification: [],
  };
}

/** Distinct shared start clocks. One shared gun is a mass start, not a set of heats. */
export function heatsFromClocks(payload) {
  const clocks = payload?.clocks;
  if (!clocks || typeof clocks !== "object") return [];
  const groups = new Map();
  for (const [bib, clock] of Object.entries(clocks)) {
    const start = clock?.start;
    if (!start) continue;
    const list = groups.get(start) || [];
    list.push(bib);
    groups.set(start, list);
  }
  const clusters = [...groups.entries()].filter(([, bibs]) => bibs.length >= 2);
  if (clusters.length < 2) return [];
  const total = [...groups.values()].reduce((sum, bibs) => sum + bibs.length, 0);
  const biggest = Math.max(...clusters.map(([, bibs]) => bibs.length));
  if (total > 0 && biggest >= total - 1 && biggest / total >= 0.8) return [];
  const skiing = new Set((payload?.onCourse || []).map((person) => String(person?.bib ?? person)));
  const resulted = new Set(
    (Array.isArray(payload?.results) ? payload.results : [])
      .filter((row) => row && row.bib != null && row.bib !== "")
      .map((row) => String(row.bib)),
  );
  clusters.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  const heats = clusters.map(([start, bibs], index) => ({
    id: `heat-${index + 1}`,
    label: `Heat ${index + 1}`,
    round: 1,
    index: index + 1,
    bibs,
    live: bibs.some((bib) => skiing.has(String(bib))),
    done: bibs.every((bib) => !skiing.has(String(bib)) && resulted.has(String(bib))),
    startClock: start,
  }));
  const current = heats.find((heat) => heat.live) || heats.find((heat) => !heat.done) || null;
  return heats.map((heat) => ({ ...heat, current: !!current && heat.id === current.id }));
}

/** Bracket heats from the file, otherwise groups that share a start clock. */
export function raceHeats(payload, race) {
  const bracket = Array.isArray(payload?.heats) && payload.heats.length ? payload.heats : null;
  const heats = bracket || heatsFromClocks(payload);
  if (!/heat mass start/i.test(String(race?.discipline || ""))) return heats;
  if (!heats.length || heats.every((heat) => /^Heat \d+$/.test(heat.label))) return heats;
  return heats.map((heat, index) => ({
    ...heat,
    id: `heat-${index + 1}`,
    label: `Heat ${index + 1}`,
    index: index + 1,
  }));
}

/**
 * Which sync control to put first.
 * Heats win when the feed lists more than one. A mass start, skiathlon,
 * pursuit, or relay matches one race clock. Anything else syncs per skier.
 */
export function tvSyncKind(race, payload) {
  const heats = raceHeats(payload, race);
  const name = String(race?.discipline || "");
  if (heats.length >= 2) return "heats";
  if (heats.length === 1 && /sprint|heat mass/i.test(name)) return "heats";
  if (sharedStart(race) || sameGun(payload)) return "mass";
  return "skier";
}

/**
 * Current order from the furthest intermediate that anyone on course has reached.
 * People further along rank ahead. Gap is only to the leader at that same split.
 */
export function massOrder(payload) {
  const rows = Array.isArray(payload?.timing) ? payload.timing : [];
  const points = Array.isArray(payload?.points) ? payload.points : [];
  const active = rows.filter((row) => row?.status === "start" && Array.isArray(row.splits) && row.splits.length);
  if (!active.length) return { label: "", rows: [], empty: true };
  const depth = Math.max(...active.map((row) => row.splits.length));
  const km = points[depth - 1];
  const label = Number.isFinite(km) ? `${String(km)} km` : `Split ${depth}`;
  const sorted = [...active].sort((a, b) => {
    if (a.splits.length !== b.splits.length) return b.splits.length - a.splits.length;
    return a.splits[a.splits.length - 1] - b.splits[b.splits.length - 1];
  });
  const leader = sorted[0];
  const leaderTime = leader.splits[leader.splits.length - 1];
  return {
    label,
    empty: false,
    rows: sorted.map((row, index) => {
      const timeMs = row.splits[row.splits.length - 1];
      const same = row.splits.length === leader.splits.length;
      return {
        rank: index + 1,
        bib: row.bib,
        name: displayName(row.name || ""),
        nation: row.nation || "",
        time: formatRunTime(timeMs),
        gap: index === 0 || !same ? "" : formatDiff(timeMs - leaderTime),
      };
    }),
  };
}

function clockFromSec(sec) {
  if (!Number.isFinite(sec)) return "";
  const hour = Math.floor(sec / 3600);
  const minute = Math.floor((sec % 3600) / 60);
  const second = sec % 60;
  return [hour, minute, second].map((n) => String(n).padStart(2, "0")).join(":");
}

function ccHasTiming(payload) {
  if (!payload) return false;
  return (payload.onCourse?.length || 0) > 0 || (payload.counts?.finished || 0) > 0;
}

/**
 * The relay wins when it answers, except when the timing file already says
 * the race is finished and the relay does not. The relay reads ccNNNN/main.xml
 * without the hyphen, and that path fails, so a stale relay payload must not
 * keep a finished heat on course.
 */
export function chooseTimingPayload(relayOk, relay, file) {
  const fileNotice = file?.status === "finished" || file?.status === "canceled" || file?.status === "postponed";
  const relayNotice = relay?.status === "finished" || relay?.status === "canceled" || relay?.status === "postponed";
  if (fileNotice && !relayNotice) return file || null;
  if (file?.status === "finished" && relay?.status !== "finished") return file || null;
  return relayOk ? relay : (file || null);
}

/**
 * A sprint is one race in the list, but FIS times qualification and the heats
 * on different codexes. Show the heats once anyone is on course or has a time.
 * Until then, show qualification.
 */
export function chooseCcLive(finalPayload, qualPayload) {
  if (!qualPayload) return finalPayload || null;
  if (ccHasTiming(finalPayload) || finalPayload?.status === "live") {
    return { ...finalPayload, phase: "Final" };
  }
  if (ccHasTiming(qualPayload) || qualPayload.status === "live" || qualPayload.status === "finished") {
    return { ...qualPayload, phase: "Qualification" };
  }
  return finalPayload || qualPayload;
}

export function highlightNation(nation) {
  return nation === "NOR" || nation === "SWE";
}

function athleteNote(athlete, run) {
  if (Number(run) < 2 || !athlete?.run1?.rank) return "";
  return `was ${ordinal(athlete.run1.rank)} after run 1`;
}

function comingLine(athlete, run) {
  const run1 = Number(run) >= 2 ? athlete.run1 : null;
  if (!run1) return "";
  return [run1.time, ordinal(run1.rank), run1.rank === 1 ? "" : run1.diff].filter(Boolean).join(" · ");
}

const GONE = new Set(["finish", "dnf", "dsq", "dq", "dqf", "q", "nq", "ral"]);
export const RECENT_FINISHERS = 6;

function startSortKey(person, clocks, run) {
  const pos = Number(person?.pos);
  if (Number.isFinite(pos) && pos > 0) return pos - 1;
  const clock = clocks?.[person?.bib] || clocks?.[String(person?.bib ?? "")];
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(clock?.start || ""));
  if (match) return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] || 0);
  const bib = Number(person?.bib);
  if (Number(run) === 1 && Number.isFinite(bib)) return bib - 1;
  return Number.isFinite(bib) ? bib : 0;
}

/**
 * Everyone who has left the start in this run, in start order.
 * On-course skiers are included. People still waiting are not.
 */
export function startedRows(field, payload) {
  const run = Number(payload?.run) || 1;
  const list = field?.runs?.[Math.max(0, run - 1)] || [];
  const skiing = new Set((payload?.onCourse || []).map((person) => String(person?.bib ?? "")));
  if (list.length) {
    return list.flatMap((athlete) => {
      const status = String(athlete.status || "").toLowerCase();
      const on = skiing.has(String(athlete.bib));
      if (!on && !GONE.has(status)) return [];
      if (status === "dns") return [];
      const dnf = !on && status !== "finish" && status !== "q" && status !== "nq";
      return [{
        bib: athlete.bib,
        name: displayName(athlete.name || ""),
        nation: athlete.nation || "",
        order: Number.isFinite(athlete.order) ? athlete.order : 0,
        skiing: on,
        dnf,
        timeMs: Number.isFinite(athlete.timeMs) ? athlete.timeMs : null,
        highlight: highlightNation(athlete.nation),
        kind: on || dnf ? "start" : "finish",
      }];
    });
  }
  const clocks = payload?.clocks || {};
  const byBib = new Map();
  const add = (person, on) => {
    if (!person || person.bib == null || person.bib === "") return;
    const status = String(person.status || "").toLowerCase();
    if (status === "dns") return;
    const key = String(person.bib);
    const prev = byBib.get(key);
    const skiingNow = on || !!prev?.skiing;
    const dnf = !skiingNow && !!status && status !== "finish" && status !== "q" && status !== "nq";
    byBib.set(key, {
      bib: person.bib,
      name: displayName(person.name || prev?.name || ""),
      nation: person.nation || prev?.nation || "",
      order: startSortKey(person, clocks, run),
      skiing: skiingNow,
      dnf,
      timeMs: Number.isFinite(person.timeMs) ? person.timeMs : (prev?.timeMs ?? null),
      highlight: highlightNation(person.nation || prev?.nation),
      kind: skiingNow || dnf ? "start" : "finish",
    });
  };
  for (const person of payload?.results || []) add(person, false);
  if (payload?.lastFinisher) add(payload.lastFinisher, false);
  for (const person of payload?.onCourse || []) add(person, true);
  return [...byBib.values()].sort((a, b) => a.order - b.order || Number(a.bib) - Number(b.bib));
}

export function stillToCome(field, { run = 1, onCourse = [], limit = Infinity } = {}) {
  const list = field?.runs?.[Math.max(0, Number(run) - 1)] || [];
  const skiing = new Set(onCourse.map((person) => String(person?.bib ?? person)));
  const waiting = list.filter((athlete) => !DONE.has(athlete.status) && !skiing.has(String(athlete.bib)));
  const total = waiting.length;
  return waiting.slice(0, limit).map((athlete, index) => ({
    n: index + 1,
    total,
    bib: athlete.bib,
    name: athlete.name,
    nation: athlete.nation,
    run1: comingLine(athlete, run),
    highlight: highlightNation(athlete.nation),
    label: `${index + 1} of ${total}`,
  }));
}

export function onCourseCards(payload, field) {
  const run = Number(payload?.run) || 1;
  const list = field?.runs?.[Math.max(0, run - 1)] || [];
  const byBib = new Map(list.map((athlete) => [String(athlete.bib), athlete]));
  return (Array.isArray(payload?.onCourse) ? payload.onCourse : []).filter(Boolean).map((person) => {
    const known = byBib.get(String(person.bib));
    return {
      bib: person.bib ?? "",
      name: displayName(person.name || known?.name || ""),
      nation: person.nation || known?.nation || "",
      note: athleteNote(known, run),
      person,
    };
  });
}

export function statusModel(payload, timeZone) {
  if (payload?.status === "canceled" || payload?.status === "postponed") {
    return {
      text: noticeLabel(payload, timeZone) || (payload.status === "canceled" ? "Canceled" : "Delayed"),
      progress: 0,
      dnf: "",
    };
  }
  const counts = payload?.counts || {};
  const run = Number(payload?.run) || 0;
  const runs = Number(payload?.runs) || 0;
  const finished = Number(counts.finished);
  const starters = Number(counts.starters);
  const remaining = Number(counts.remaining);
  const dnf = Number(counts.dnf) || 0;
  const parts = [];
  if (payload?.phase) parts.push(payload.phase);
  if (payload?.status === "finished") parts.push("Finished");
  else if (payload?.status === "between_runs") parts.push("Between runs");
  if (run) parts.push(runs ? `Run ${run} of ${runs}` : `Run ${run}`);
  if (Number.isFinite(finished) && Number.isFinite(starters)) parts.push(`${finished} of ${starters} down`);
  if (Number.isFinite(remaining)) parts.push(`${remaining} to go`);
  const through = Number.isFinite(starters) && starters > 0 && Number.isFinite(remaining)
    ? Math.max(0, Math.min(1, (starters - remaining) / starters))
    : (Number.isFinite(starters) && starters > 0 && Number.isFinite(finished) ? (finished + dnf) / starters : 0);
  return {
    text: parts.filter(Boolean).join(" · "),
    progress: through,
    dnf: dnf ? `${dnf} DNF` : "",
  };
}

export function leaderModel(payload) {
  const leader = payload?.currentLeader;
  if (!leader) return null;
  const on = Array.isArray(payload.onCourse) ? payload.onCourse.length : 0;
  const remaining = Number(payload.counts?.remaining);
  const toBeat = (Number.isFinite(remaining) ? remaining : 0) + on;
  let note = "leading";
  if (payload.status === "finished") note = "winner";
  else if (toBeat > 0) note = `leading · ${toBeat} ${toBeat === 1 ? "skier" : "skiers"} to beat`;
  return {
    name: displayName(leader.name || ""),
    nation: leader.nation || "",
    time: leader.time || "",
    bib: leader.bib ?? "",
    note,
  };
}

export function finisherModel(payload) {
  const last = payload?.lastFinisher;
  if (!last) return null;
  const rank = Number(last.rank);
  if (rank === 1) {
    return {
      name: displayName(last.name || ""),
      nation: last.nation || "",
      time: last.time || "",
      bib: last.bib ?? "",
      delta: "NEW LEADER",
      tone: "good",
    };
  }
  const gap = last.diff || "";
  const place = rank ? ordinal(rank) : "";
  return {
    name: displayName(last.name || ""),
    nation: last.nation || "",
    time: last.time || "",
    bib: last.bib ?? "",
    delta: [gap, place].filter(Boolean).join(" → "),
    tone: gap.startsWith("-") ? "good" : "bad",
  };
}

/** Ranked finishers for the top of a finished race page. */
export function topFinishers(payload, limit = 10) {
  const rows = Array.isArray(payload?.results) ? payload.results : [];
  return rows
    .filter((row) => row && !CC_OUT.has(String(row.status || "").toLowerCase()))
    .map((row) => ({
      rank: Number(row.rank),
      bib: row.bib ?? "",
      name: displayName(row.name || ""),
      nation: row.nation || "",
      time: row.time || "",
      gap: Number(row.rank) === 1 ? "" : (row.diff || ""),
    }))
    .filter((row) => row.rank > 0)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, limit);
}

export function resultRows(payload) {
  const rows = Array.isArray(payload?.results) ? payload.results : [];
  return rows.map((row) => {
    const time = row.time ? String(row.time) : "";
    const gap = Number(row.rank) === 1 ? "" : (row.diff ? String(row.diff) : "");
    const tag = row.status && String(row.status).toLowerCase() !== "finish"
      ? String(row.status).toUpperCase()
      : "";
    return {
      rank: row.rank ?? "",
      bib: row.bib ?? "",
      name: displayName(row.name || ""),
      nation: row.nation || "",
      time,
      gap,
      tag,
      mark: [time, gap, tag].filter(Boolean).join("  "),
      dnf: CC_OUT.has(String(row.status || "").toLowerCase()),
    };
  });
}

export function badgeText(payload, timeZone) {
  if (payload?.status === "canceled" || payload?.status === "postponed") {
    return noticeLabel(payload, timeZone) || (payload.status === "canceled" ? "Canceled" : "Delayed");
  }
  const leader = payload?.currentLeader;
  if (!leader?.name) return "Live";
  const time = leader.time ? ` ${leader.time}` : "";
  return `Live · ${displayName(leader.name)}${time}`;
}

/**
 * A saved frame can stand in for the broadcast only when it falls inside
 * this delay. An older frame is a previous visit, not the TV picture.
 */
function cacheCoversDelay(cached, target, delay) {
  if (!cached?.payload || delay <= 0) return false;
  const at = Number(cached.at);
  if (!Number.isFinite(at) || at > target) return false;
  return target - at <= delay;
}

/**
 * What to paint.
 * The snapshot at or before the broadcast moment is the delayed view.
 * A reload keeps a saved frame from inside that window, so the page is not
 * blank and does not jump ahead of the TV.
 * A finished race does not keep an older in-progress frame once that frame
 * is outside the delay. The Davos men's heat had been over for longer than
 * the 5:52 delay; a reload had no snapshot that old, and the saved heat
 * stayed under On course with a fresh "last update".
 */
export function displayState({ snapshots = [], delayMs = 0, now = 0, cached = null } = {}) {
  const delay = Math.max(0, Number(delayMs) || 0);
  const target = now - delay;
  let chosen = null;
  for (const snap of snapshots) {
    if (snap && Number.isFinite(Number(snap.at)) && Number(snap.at) <= target) chosen = snap;
  }
  if (chosen) return { ...chosen, fromCache: false };
  if (cacheCoversDelay(cached, target, delay)) return { ...cached, fromCache: true };
  const latest = [...snapshots].reverse().find((snap) => snap?.payload) || null;
  if (latest?.payload?.status === "finished") return { ...latest, fromCache: false };
  if (cached?.payload) return { ...cached, fromCache: true };
  if (snapshots.length) return { ...snapshots[0], fromCache: false };
  return null;
}

/** Age of the frame on screen. A saved frame is not as fresh as the latest poll. */
export function shownAgeAt({ shown = null, latest = null } = {}) {
  if (shown?.fromCache && Number.isFinite(Number(shown.at))) return Number(shown.at);
  if (Number.isFinite(Number(latest))) return Number(latest);
  const at = Number(shown?.at);
  return Number.isFinite(at) ? at : null;
}

export function ageLabel(at, now) {
  if (!Number.isFinite(at) || !Number.isFinite(now)) return "";
  const seconds = Math.max(0, Math.floor((now - at) / 1000));
  if (seconds < 60) return `last update ${seconds} s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `last update ${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return `last update ${hours} h ago`;
}

function relayComing(payload) {
  const list = Array.isArray(payload?.nextOnCourse) ? payload.nextOnCourse : [];
  const total = Number(payload?.counts?.remaining) || list.length;
  return list.filter(Boolean).map((person, index) => ({
    n: index + 1,
    total,
    bib: person.bib ?? "",
    name: displayName(person.name || ""),
    nation: person.nation || "",
    run1: "",
    highlight: highlightNation(person.nation),
    label: `${index + 1} of ${total}`,
  }));
}

function syncAt(timing, bib, kind) {
  const row = timing?.get?.(String(bib));
  const at = kind === "finish" ? row?.finishMs : row?.startMs;
  return Number.isFinite(at) ? at : null;
}

/** Which timestamp a row will actually sync to, after the preferred kind and its fallback. */
function pickedSync(preferred, start, finish) {
  if (preferred === "start") {
    if (start != null) return { syncAt: start, syncKind: "start" };
    if (finish != null) return { syncAt: finish, syncKind: "finish" };
  } else {
    if (finish != null) return { syncAt: finish, syncKind: "finish" };
    if (start != null) return { syncAt: start, syncKind: "start" };
  }
  return { syncAt: null, syncKind: null };
}

function withSync(row, timing, kind, sharedStartRace = false) {
  if (!row) return row;
  const finish = syncAt(timing, row.bib, "finish");
  const start = syncAt(timing, row.bib, "start");
  const finished = kind === "finish" && !row.skiing && !row.dnf;
  if (sharedStartRace && !finished) return { ...row, syncAt: null, syncKind: null };
  return { ...row, ...pickedSync(kind, start, finish) };
}

export function raceModel({
  payload = null,
  field = null,
  at = null,
  freshAt = null,
  now = Date.now(),
  judged = false,
  timing = null,
  sharedStart = false,
  mass = false,
  timeZone,
} = {}) {
  const held = payload?.status === "canceled"
    || (payload?.status === "postponed" && !(payload.onCourse?.length || payload.counts?.finished || payload.counts?.dnf));
  const run = Number(payload?.run) || 1;
  const onCourse = payload && !held ? onCourseCards(payload, field) : [];
  const coming = held
    ? []
    : field
      ? stillToCome(field, { run, onCourse: payload?.onCourse || [] })
      : relayComing(payload);
  const massRace = !!(mass || sharedStart);
  const started = payload && !held ? startedRows(field, payload) : [];
  const byFinish = (a, b) => (b.timeMs ?? -1) - (a.timeMs ?? -1);
  const finished = started.filter((row) => !row.skiing && !row.dnf);
  const orderedFinishers = massRace ? [...finished].sort(byFinish) : finished;
  const recent = (massRace ? orderedFinishers : orderedFinishers.slice(-RECENT_FINISHERS).reverse())
    .slice(0, RECENT_FINISHERS)
    .map((row) => withSync(row, timing, row.kind, massRace));
  const allStarted = (massRace
    ? [...started].sort((a, b) => (a.skiing === b.skiing ? byFinish(a, b) : (a.skiing ? 1 : -1)))
    : [...started].reverse()
  ).map((row) => withSync(row, timing, row.kind, massRace));
  return {
    status: payload ? statusModel(payload, timeZone) : { text: judged ? "Judged event" : "", progress: 0, dnf: "" },
    onCourse: onCourse.map((row) => withSync(row, timing, "start", massRace)),
    recent: held ? [] : recent,
    started: held ? [] : allStarted,
    coming: coming.map((row) => withSync(row, timing, "start", massRace)),
    leader: payload && !held ? withSync(leaderModel(payload), timing, "finish", massRace) : null,
    last: payload && !held ? withSync(finisherModel(payload), timing, "finish", massRace) : null,
    results: payload && !held ? resultRows(payload).map((row) => withSync(row, timing, row.dnf ? "start" : "finish", massRace)) : [],
    top: payload?.status === "finished" ? topFinishers(payload) : [],
    over: payload?.status === "finished",
    held,
    liveMass: massRace && payload?.status !== "finished" && !held,
    order: massRace && payload?.status !== "finished" && !held ? massOrder(payload) : null,
    age: ageLabel(Number.isFinite(freshAt) ? freshAt : at, now),
    judged,
    clear: !onCourse.length,
  };
}
