/** Live standings from the public FIS timing relay. Pure helpers; the page polls. */

import { formatClock, viewerTimeZone, zonedTimeToUtc } from "./schedule.js";

export const LIVE_RELAY = "https://relay.olaforsstromolsson.workers.dev/fis/live";

const LIVE_STATUS = new Set(["scheduled", "live", "between_runs", "finished", "canceled", "postponed"]);

const STATUS_LABEL = {
  scheduled: "Scheduled",
  live: "Live",
  between_runs: "Between runs",
  finished: "Finished",
  canceled: "Canceled",
  postponed: "Delayed",
};

/** IOC nation code to ISO 3166-1 alpha-2, for flag emoji. */
const NATION = {
  ALB: "AL", AND: "AD", ARG: "AR", ARM: "AM", AUS: "AU", AUT: "AT", BEL: "BE", BIH: "BA",
  BLR: "BY", BOL: "BO", BRA: "BR", BUL: "BG", CAN: "CA", CHI: "CL", CHN: "CN", CRO: "HR",
  CYP: "CY", CZE: "CZ", DEN: "DK", ESP: "ES", EST: "EE", FIN: "FI", FRA: "FR", GBR: "GB",
  GEO: "GE", GER: "DE", GRE: "GR", HUN: "HU", IRL: "IE", ISL: "IS", ISR: "IL", ITA: "IT",
  JPN: "JP", KAZ: "KZ", KOR: "KR", LAT: "LV", LIE: "LI", LTU: "LT", LUX: "LU", MDA: "MD",
  MEX: "MX", MKD: "MK", MNE: "ME", MON: "MC", NED: "NL", NOR: "NO", NZL: "NZ", POL: "PL",
  POR: "PT", ROU: "RO", RSA: "ZA", RUS: "RU", SLO: "SI", SRB: "RS", SUI: "CH", SVK: "SK",
  SWE: "SE", TUR: "TR", UKR: "UA", USA: "US", UZB: "UZ",
};

export function relayUrl(codex, options = {}) {
  const url = new URL(LIVE_RELAY);
  url.searchParams.set("codex", codex);
  url.searchParams.set("top", String(options.top ?? 10));
  url.searchParams.set("next", String(options.next ?? 5));
  return url.toString();
}

export function statusLabel(status) {
  return STATUS_LABEL[status] || "";
}

/**
 * Status line on the race card.
 * A relay payload replaces the clock. Finished, including official results, is "Finished",
 * so the card does not keep saying Underway after the race is over.
 * Scheduled keeps a start countdown, which the relay status does not carry.
 * Anything else with no payload is left to the caller.
 */
export function cardStatus(timeStatus, payload, timeZone) {
  const clock = timeStatus || "";
  if (!payload || !LIVE_STATUS.has(payload.status)) return clock;
  if (payload.status === "finished") return "Finished";
  if (payload.status === "canceled" || payload.status === "postponed") {
    return noticeLabel(payload, timeZone) || statusLabel(payload.status);
  }
  if (payload.status === "live") return "Underway";
  if (payload.status === "between_runs") {
    if (clock.startsWith("Run 1 done")) return clock;
    return "Between runs";
  }
  if (payload.status === "scheduled" && (clock.startsWith("Starts in") || clock === "Time TBA")) {
    return clock;
  }
  if (payload.status === "scheduled") return "Scheduled";
  return clock;
}

/** A standings payload the panel can render. Error objects from the relay are not. */
export function livePayloadOk(data, codex) {
  if (!data || typeof data !== "object") return false;
  if (!LIVE_STATUS.has(data.status)) return false;
  if (codex && data.codex && String(data.codex).toLowerCase() !== String(codex).toLowerCase()) {
    return false;
  }
  return true;
}

/**
 * Milliseconds until the next poll, or null to stop.
 * 5s while a run is live or scheduled and the tab is visible.
 * 60s between runs. Stop when the relay says finished, or the tab is hidden.
 * An error hides the panel; retry soon during a run, and slowly otherwise.
 * `not_found` always waits 60s so an unmapped codex is not polled every 5s.
 */
export function pollDelay(status, { hidden = false, pulsing = false, error = null } = {}) {
  if (hidden || status === "finished") return null;
  if (error === "not_found") return 60_000;
  if (status === "between_runs" || status === "canceled" || status === "postponed") return 60_000;
  if (status === "live" || status === "scheduled") return 5_000;
  if (error) return pulsing ? 5_000 : 60_000;
  return pulsing ? 5_000 : 60_000;
}

/** "updated 12 s ago", from the relay's fetchedAt. */
export function updatedAgo(fetchedAt, now) {
  const then = Date.parse(fetchedAt);
  if (!Number.isFinite(then)) return "";
  const seconds = Math.max(0, Math.floor((now.getTime() - then) / 1000));
  return `updated ${seconds} s ago`;
}

/** Race time to milliseconds. Accepts "52.40", "2:14.82", and "1:02:03.10". */
export function parseRaceTime(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const parts = value.trim().split(":");
  if (parts.length > 3 || parts.some((part) => !/^\d+(?:\.\d+)?$/.test(part))) return null;
  const nums = parts.map(Number);
  let seconds = nums[nums.length - 1];
  if (nums.length >= 2) seconds += nums[nums.length - 2] * 60;
  if (nums.length === 3) seconds += nums[0] * 3600;
  const ms = Math.round(seconds * 1000);
  return Number.isFinite(ms) ? ms : null;
}

/** Signed gap such as "+0.83" or "+1:02.10". */
export function formatDiff(ms) {
  if (!Number.isFinite(ms)) return "";
  const sign = ms > 0 ? "+" : ms < 0 ? "-" : "";
  const abs = Math.abs(Math.round(ms));
  const frac = String(abs % 1000).padStart(3, "0").slice(0, 2);
  const totalSeconds = Math.floor(abs / 1000);
  const secs = totalSeconds % 60;
  const mins = Math.floor(totalSeconds / 60);
  const body = mins > 0 ? `${mins}:${String(secs).padStart(2, "0")}.${frac}` : `${secs}.${frac}`;
  return `${sign}${body}`;
}

/** Prefer the relay diff. Otherwise the gap to the leader, from timeMs or the clock. */
export function athleteDiff(athlete, leader) {
  if (athlete && typeof athlete.diff === "string" && athlete.diff) return athlete.diff;
  const mine = Number.isFinite(athlete?.timeMs) ? athlete.timeMs : parseRaceTime(athlete?.time);
  const theirs = Number.isFinite(leader?.timeMs) ? leader.timeMs : parseRaceTime(leader?.time);
  if (mine == null || theirs == null) return "";
  return formatDiff(mine - theirs);
}

export function nationFlag(code) {
  const iso = NATION[code];
  if (!iso) return "";
  return [...iso].map((c) => String.fromCodePoint(127397 + c.charCodeAt(0))).join("");
}

export function onCourse(payload) {
  return Array.isArray(payload?.onCourse) ? payload.onCourse.filter(Boolean) : [];
}

/** The relay is asked for five; the panel shows the next three starters. */
export function nextStarters(payload, limit = 3) {
  const list = Array.isArray(payload?.nextOnCourse) ? payload.nextOnCourse.filter(Boolean) : [];
  return list.slice(0, limit);
}

export function topResults(payload, limit = 10) {
  const list = Array.isArray(payload?.results) ? payload.results.filter(Boolean) : [];
  return list.slice(0, limit);
}

export function runLabel(payload) {
  if (!payload?.run) return "";
  if (payload.runs) return `Run ${payload.run} of ${payload.runs}`;
  return `Run ${payload.run}`;
}

/** Run 2 and later are combined totals. Prefer the relay note when it sends one. */
export function timesNote(payload) {
  if (typeof payload?.timesNote === "string" && payload.timesNote.trim()) return payload.timesNote.trim();
  if (Number(payload?.run) >= 2) return "Run 2 times are combined totals.";
  return "";
}

export function countsLine(payload) {
  const counts = payload?.counts;
  if (!counts || typeof counts !== "object") return "";
  const parts = [];
  if (counts.starters != null && counts.finished != null) {
    parts.push(`${counts.finished} of ${counts.starters} finished`);
  } else if (counts.finished != null) {
    parts.push(`${counts.finished} finished`);
  }
  if (counts.dnf) parts.push(`${counts.dnf} DNF`);
  if (counts.remaining) parts.push(`${counts.remaining} remaining`);
  return parts.join(" · ");
}

/** Remembered TV delay. Per race codex, dropped after 12 hours. Capped at 2 hours. */
export const TV_DELAY_KEY = "ski-tv-delay";
export const TV_DELAY_MAX_MS = 2 * 60 * 60 * 1000;
export const TV_DELAY_TTL_MS = 12 * 60 * 60 * 1000;
export const TV_NUDGE_MS = 5_000;

/**
 * Wall-clock start, when the payload actually carries one.
 * Checked against the live relay during the Levi women's slalom (14 Nov 2026, codex al5002):
 * onCourse is only bib, name, and nation; nextOnCourse adds pos and next; results add the
 * running time. There is no start clock. The FIS livetiming file behind the relay is the same:
 * splits are running time from each skier's own start, and the only clock is the run start.
 * Callers fall back to the first moment this page sees the skier in onCourse.
 */
const START_AT_KEYS = ["startTime", "startedAt", "startAt", "gateTime"];
const START_MS_KEYS = ["startMs", "startedAtMs", "gateMs"];

export function skierId(person) {
  if (!person || typeof person !== "object") return "";
  if (person.bib != null && String(person.bib) !== "") return `bib:${person.bib}`;
  if (person.name) return `name:${String(person.name)}`;
  return "";
}

export function explicitStartMs(person) {
  if (!person || typeof person !== "object") return null;
  for (const key of START_MS_KEYS) {
    const n = Number(person[key]);
    if (Number.isFinite(n) && n > 1e11) return Math.round(n);
  }
  for (const key of START_AT_KEYS) {
    const raw = person[key];
    if (typeof raw === "number" && raw > 1e11) return Math.round(raw);
    if (typeof raw === "string" && raw.trim()) {
      const parsed = Date.parse(raw);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

export function emptyStartLog() {
  return { primed: false, seen: {}, starters: {} };
}

function startStamp(person, run, at, source, partial) {
  return {
    at,
    source,
    partial: !!partial,
    run,
    bib: person.bib,
    name: person.name || "",
    nation: person.nation || person.country || "",
  };
}

/**
 * Remember when each skier leaves the start.
 * The first payload only marks who is already on course (partial: the gate was missed).
 * A later poll that newly lists them records that arrival. An explicit start clock replaces either.
 */
export function observeStarts(log, payload, observedAt) {
  const prev = log && typeof log === "object" ? log : emptyStartLog();
  const run = Number(payload?.run) || 0;
  const seen = { ...prev.seen };
  const starters = { ...prev.starters };
  for (const person of onCourse(payload)) {
    const id = skierId(person);
    if (!id) continue;
    const key = `${run}:${id}`;
    const exact = explicitStartMs(person);
    if (exact != null) {
      starters[key] = startStamp(person, run, exact, "start", false);
      seen[key] = true;
      continue;
    }
    if (!seen[key]) {
      starters[key] = startStamp(person, run, observedAt, "onCourse", !prev.primed);
      seen[key] = true;
    }
  }
  return { primed: true, seen, starters };
}

export function startFor(log, run, person) {
  const id = skierId(person);
  if (!id || !log?.starters) return null;
  return log.starters[`${Number(run) || 0}:${id}`] || null;
}

/**
 * FIS puts cancellation and delay notices in main.xml `message`.
 * Start-list statuses stay empty, so the message is the only signal.
 */
export function parseRaceNotice(message) {
  const text = String(message || "");
  if (!text.trim()) return null;
  if (/\bcancel+e?d\b|\bcancelled\b|\bcanceled\b|\bcancel\b/i.test(text)) return "canceled";
  if (/\b(postponed|delayed|rescheduled|interrupted)\b/i.test(text) || /new start time/i.test(text)) {
    return "postponed";
  }
  return null;
}

function raceHasStarted(payload) {
  if (!payload) return false;
  if (payload.status === "live" || payload.status === "between_runs" || payload.status === "finished") return true;
  if (Array.isArray(payload.onCourse) && payload.onCourse.length) return true;
  if (Number(payload.counts?.finished) > 0 || Number(payload.counts?.dnf) > 0) return true;
  return false;
}

/** Updated FIS run start, when it differs from the stored schedule by a minute or more. */
export function shiftedStartMs(payload, race) {
  if (!payload?.runStart || !race?.tz) return null;
  const at = venueInstant(payload.runStart, race.tz, race.date || "");
  if (at == null) return null;
  const scheduled = Date.parse((race.starts || []).find(Boolean) || "");
  if (Number.isFinite(scheduled) && Math.abs(at - scheduled) < 60_000) return null;
  return at;
}

export function noticeLabel(payload, timeZone = viewerTimeZone()) {
  if (!payload) return "";
  if (payload.status === "canceled") return "Canceled";
  if (payload.status !== "postponed") return "";
  const interrupted = /\binterrupted\b/i.test(String(payload.message || ""));
  const start = payload.noticeStart ? Date.parse(payload.noticeStart) : NaN;
  const clock = Number.isFinite(start) ? formatClock(new Date(start), timeZone) : "";
  if (interrupted) return clock ? `Interrupted · ${clock}` : "Interrupted";
  return clock ? `Delayed · ${clock}` : "Delayed";
}

/**
 * Override scheduled/live from a FIS notice.
 * Finished stays finished. A delay only replaces scheduled, unless the race
 * is explicitly interrupted. A shifted runStart also marks a race postponed
 * when nobody has started.
 */
export function applyRaceNotice(payload, race = null, timeZone = viewerTimeZone()) {
  if (!payload || typeof payload !== "object") return payload;
  if (payload.status === "finished") return payload;
  const notice = parseRaceNotice(payload.message);
  const interrupted = /\binterrupted\b/i.test(String(payload.message || ""));
  const started = raceHasStarted(payload);
  const shifted = shiftedStartMs(payload, race);
  let status = payload.status;
  if (notice === "canceled") status = "canceled";
  else if (notice === "postponed" && (interrupted || !started)) status = "postponed";
  else if (!started && shifted != null && status === "scheduled") status = "postponed";
  const next = { ...payload, status };
  if (shifted != null) next.noticeStart = new Date(shifted).toISOString();
  else if (status !== "postponed") delete next.noticeStart;
  const label = noticeLabel(next, timeZone);
  if (label) next.noticeLabel = label;
  else delete next.noticeLabel;
  return next;
}

/** Relay first; the timing file fills in when the relay is down or silent. */
export function overviewLivePayload(relayOk, relay, file, race = null, timeZone = viewerTimeZone()) {
  const chosen = relayOk && relay ? relay : (file || null);
  if (!chosen) return null;
  return applyRaceNotice(chosen, race, timeZone);
}

/** "Start interval 1min30s" or "40s" from the FIS timing message. */
export function parseStartInterval(message) {
  const text = String(message || "");
  const both = /(\d+)\s*min\s*(\d+)\s*s/i.exec(text);
  if (both) return (Number(both[1]) * 60 + Number(both[2])) * 1000;
  const mins = /(\d+)\s*min\b/i.exec(text);
  if (mins) return Number(mins[1]) * 60 * 1000;
  const secs = /(\d+)\s*s\b/i.exec(text);
  if (secs) return Number(secs[1]) * 1000;
  return null;
}

/**
 * A venue-local clock as UTC milliseconds.
 * `value` is "HH:MM", "HH:MM:SS", or "YYYY-MM-DDTHH:MM[:SS]".
 */
export function venueInstant(value, timeZone, dateFallback = "") {
  const text = String(value || "").trim();
  let date = dateFallback || "";
  let clock = text;
  const full = /^(\d{4}-\d{2}-\d{2})[T ](\d{1,2}:\d{2}(?::\d{2})?)/.exec(text);
  if (full) {
    date = full[1];
    clock = full[2];
  }
  const hm = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(clock);
  if (!hm || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !timeZone) return null;
  const base = zonedTimeToUtc(date, `${hm[1].padStart(2, "0")}:${hm[2]}`, timeZone);
  return base.getTime() + Number(hm[3] || 0) * 1000;
}

/**
 * When the feed says this update happened.
 * The poll can land after the file, so a nearby updatedAt beats the fetch time.
 * A delayed snapshot's age is not a feed time.
 */
export function feedInstant(payload, observedAt) {
  const updated = Date.parse(payload?.updatedAt || "");
  if (
    Number.isFinite(updated)
    && Number.isFinite(observedAt)
    && observedAt - updated <= 2 * 60 * 1000
    && updated - observedAt < 30 * 1000
  ) {
    return updated;
  }
  return Number.isFinite(observedAt) ? observedAt : null;
}

export function emptyMarks() {
  return { primed: false, run: 0, on: [], done: [], anchor: null, seen: {} };
}

function markedBibs(list) {
  const bibs = (Array.isArray(list) ? list : [])
    .map((person) => (person?.bib == null ? "" : String(person.bib)))
    .filter(Boolean);
  return [...new Set(bibs)];
}

/**
 * Remember start and finish instants the live feed actually shows.
 * The first payload only records who is already out, so a late open cannot
 * pretend that moment was the start. A later poll that adds one skier stamps
 * that start, and one new finisher stamps that finish.
 */
export function observeMarks(prev, payload, observedAt) {
  const run = Number(payload?.run) || 0;
  const same = prev && prev.run === run ? prev : emptyMarks();
  const at = feedInstant(payload, observedAt);
  const on = markedBibs(payload?.onCourse);
  const done = markedBibs([
    ...(Array.isArray(payload?.results) ? payload.results.filter((row) => row?.time || row?.status === "finish") : []),
    payload?.lastFinisher?.time ? payload.lastFinisher : null,
  ]);
  const seen = { ...same.seen };
  let anchor = same.anchor || null;
  if (same.primed && at != null) {
    const wasOn = new Set(same.on);
    const wasDone = new Set(same.done);
    const newOn = on.filter((bib) => !wasOn.has(bib) && !wasDone.has(bib) && !seen[bib]?.startAt);
    const newDone = done.filter((bib) => !wasDone.has(bib) && !seen[bib]?.finishAt);
    const interval = parseStartInterval(payload?.message);
    if (newOn.length === 1) {
      const bib = newOn[0];
      seen[bib] = { ...(seen[bib] || {}), startAt: at };
      anchor = { bib, at, kind: "start" };
    } else if (!interval && newOn.length > 1 && newOn.length <= 8) {
      for (const bib of newOn) seen[bib] = { ...(seen[bib] || {}), startAt: at };
    }
    if (newDone.length === 1 && newOn.length === 0) {
      const bib = newDone[0];
      seen[bib] = { ...(seen[bib] || {}), finishAt: at };
      anchor = { bib, at, kind: "finish" };
    }
  }
  return { primed: true, run, on, done, anchor, seen };
}

function relayAthletes(payload) {
  const run = Number(payload?.run) || 1;
  const people = [
    ...(Array.isArray(payload?.onCourse) ? payload.onCourse : []),
    ...(Array.isArray(payload?.nextOnCourse) ? payload.nextOnCourse : []),
    ...(Array.isArray(payload?.results) ? payload.results : []),
    payload?.lastFinisher,
    payload?.currentLeader,
  ];
  const out = [];
  const seen = new Set();
  for (const person of people) {
    if (!person || person.bib == null || person.bib === "") continue;
    const key = String(person.bib);
    const pos = Number(person.pos);
    let order = Number.isFinite(pos) && pos > 0 ? pos - 1 : null;
    const bib = Number(person.bib);
    if (order == null && run === 1 && Number.isFinite(bib) && bib > 0) order = bib - 1;
    const timeMs = Number.isFinite(person.timeMs) ? person.timeMs : parseRaceTime(person.time);
    if (seen.has(key)) {
      const prev = out.find((athlete) => String(athlete.bib) === key);
      if (prev && !Number.isFinite(prev.timeMs) && Number.isFinite(timeMs)) prev.timeMs = timeMs;
      if (prev && prev.order == null && order != null) prev.order = order;
      continue;
    }
    seen.add(key);
    out.push({ bib: person.bib, order, timeMs });
  }
  return out;
}

function runAthletes(field, run) {
  const list = field?.runs?.[Math.max(0, Number(run) - 1)];
  return Array.isArray(list) ? list : [];
}

/** When the run is over, the feed's last update is the last finisher's finish. */
function completeRunAnchor(payload) {
  const finisher = payload?.lastFinisher;
  if (finisher?.bib == null || finisher.bib === "" || !(finisher.time || Number.isFinite(finisher.timeMs))) return null;
  const on = Array.isArray(payload?.onCourse) ? payload.onCourse.length : 0;
  if (on > 0) return null;
  const remaining = Number(payload?.counts?.remaining);
  const closed = payload?.status === "between_runs"
    || payload?.status === "finished"
    || remaining === 0;
  if (!closed) return null;
  const at = Date.parse(payload?.updatedAt || "");
  if (!Number.isFinite(at)) return null;
  return { bib: String(finisher.bib), at, kind: "finish" };
}

function athleteDuration(athlete, run) {
  const total = Number(athlete?.timeMs);
  if (!Number.isFinite(total)) return null;
  if (Number(run) >= 2 && Number.isFinite(athlete?.run1?.timeMs)) {
    const leg = total - athlete.run1.timeMs;
    return leg > 0 ? leg : null;
  }
  return total;
}

/**
 * Absolute start and finish for every skier we can place.
 * A start clock on the row wins. Otherwise the run start plus the start
 * interval, shifted when a later poll catches a real start or finish.
 * Per-skier clocks are not shifted.
 */
export function skierTiming({ payload = null, field = null, race = null, marks = null } = {}) {
  const run = Number(payload?.run) || 1;
  const zone = race?.tz || "";
  const rows = new Map();
  for (const athlete of runAthletes(field, run)) {
    if (athlete?.bib == null) continue;
    rows.set(String(athlete.bib), { ...athlete, clocked: false });
  }
  for (const athlete of relayAthletes(payload)) {
    const key = String(athlete.bib);
    const prev = rows.get(key);
    if (prev) {
      if (!Number.isFinite(prev.timeMs) && Number.isFinite(athlete.timeMs)) prev.timeMs = athlete.timeMs;
      if (prev.order == null && athlete.order != null) prev.order = athlete.order;
      continue;
    }
    rows.set(key, { ...athlete, clocked: false });
  }
  const clocks = payload?.clocks && typeof payload.clocks === "object" ? payload.clocks : {};
  for (const [bib, clock] of Object.entries(clocks)) {
    if (!clock || typeof clock !== "object") continue;
    const prev = rows.get(String(bib)) || { bib };
    rows.set(String(bib), {
      ...prev,
      start: clock.start || prev.start || "",
      timeMs: Number.isFinite(clock.timeMs) ? clock.timeMs : prev.timeMs,
      clocked: !!clock.start,
    });
  }
  const resultTime = new Map();
  for (const row of Array.isArray(payload?.results) ? payload.results : []) {
    if (row?.bib == null) continue;
    const ms = Number.isFinite(row.timeMs) ? row.timeMs : parseRaceTime(row.time);
    if (ms != null) resultTime.set(String(row.bib), ms);
  }
  const runStart = payload?.runStart || field?.runStart || "";
  const interval = parseStartInterval(payload?.message || field?.message)
    || (Number.isFinite(marks?.intervalMs) ? marks.intervalMs : null);
  const gun = venueInstant(runStart, zone, race?.date || "");
  const base = new Map();
  for (const [bib, athlete] of rows) {
    let startMs = null;
    if (athlete.start) startMs = venueInstant(athlete.start, zone, race?.date || "");
    else if (!athlete.clocked && gun != null && interval != null && athlete.order != null) {
      startMs = gun + athlete.order * interval;
    }
    const dur = athleteDuration(
      { ...athlete, timeMs: Number.isFinite(athlete.timeMs) ? athlete.timeMs : resultTime.get(bib) },
      run,
    );
    base.set(bib, {
      startMs,
      finishMs: startMs != null && dur != null ? startMs + dur : null,
      clocked: !!athlete.clocked,
    });
  }
  let slip = null;
  const anchor = (marks?.anchor && Number.isFinite(marks.anchor.at))
    ? marks.anchor
    : completeRunAnchor(payload);
  if (anchor && Number.isFinite(anchor.at)) {
    const row = base.get(String(anchor.bib));
    if (row && !row.clocked && row.startMs != null) {
      if (anchor.kind === "start") slip = anchor.at - row.startMs;
      else if (anchor.kind === "finish" && row.finishMs != null && row.finishMs > row.startMs) {
        slip = anchor.at - (row.finishMs - row.startMs) - row.startMs;
      }
    }
  }
  if (slip != null) {
    for (const row of base.values()) {
      if (row.clocked) continue;
      if (row.startMs != null) row.startMs += slip;
      if (row.finishMs != null) row.finishMs += slip;
    }
  } else {
    // The published run start slips when a race is held. Until a live start or
    // finish places the grid, those times are not safe to sync from.
    for (const row of base.values()) {
      if (row.clocked) continue;
      row.startMs = null;
      row.finishMs = null;
    }
  }
  const seen = marks?.seen && typeof marks.seen === "object" ? marks.seen : {};
  for (const [bib, stamp] of Object.entries(seen)) {
    const row = base.get(bib) || { startMs: null, finishMs: null, clocked: false };
    if (row.clocked) continue;
    if (Number.isFinite(stamp?.startAt)) row.startMs = stamp.startAt;
    if (Number.isFinite(stamp?.finishAt)) row.finishMs = stamp.finishAt;
    base.set(bib, row);
  }
  return base;
}

/** "22:30", "1:02:03". */
export function parseElapsed(text) {
  const parts = String(text || "").trim().split(":");
  if (parts.length < 2 || parts.length > 3) return null;
  if (parts.some((part) => !/^\d+$/.test(part))) return null;
  const nums = parts.map(Number);
  let seconds = nums.pop();
  seconds += nums.pop() * 60;
  if (nums.length) seconds += nums[0] * 3600;
  if (!Number.isFinite(seconds)) return null;
  return seconds * 1000;
}

/** Elapsed race time. Hours appear only past 59:59. */
export function formatElapsed(ms) {
  const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  const seconds = total % 60;
  const minutes = Math.floor(total / 60) % 60;
  const hours = Math.floor(total / 3600);
  const clock = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  return hours > 0 ? `${hours}:${clock}` : clock;
}

/** What the TV race clock should read, given the gun and the current delay. */
export function elapsedAt(now, gunMs, delayMs) {
  if (!Number.isFinite(now) || !Number.isFinite(gunMs)) return 0;
  return Math.max(0, now - (Number(delayMs) || 0) - gunMs);
}

/**
 * TV delay so the screen matches a race clock reading.
 * The clock shows the time since the official start, so the broadcast instant is gun + elapsed.
 */
export function delayFromClock(now, gunMs, elapsedMs) {
  if (!Number.isFinite(now) || !Number.isFinite(gunMs) || !Number.isFinite(elapsedMs)) return null;
  return delayFromTap(now, gunMs + Math.max(0, elapsedMs));
}

/**
 * When the race clock started.
 * A mass start uses the start clock most of the field shares: the official gun.
 * An interval start has a different clock per skier, so the race clock is time
 * since the first starter, the earliest of those clocks.
 * Feed clocks are venue-local HH:MM:SS, so that instant is to the second.
 * With no feed clock, the scheduled start is used, and that is stored to the minute.
 */
export function raceGun(payload, race, { mass = false } = {}) {
  const zone = race?.tz || "";
  const date = race?.date || "";
  const clocks = payload?.clocks && typeof payload.clocks === "object" ? payload.clocks : {};
  const stamped = [];
  for (const clock of Object.values(clocks)) {
    const start = clock?.start;
    if (!start || !zone) continue;
    const at = venueInstant(start, zone, date);
    if (at != null) stamped.push({ at, start });
  }
  if (stamped.length) {
    if (mass) {
      const counts = new Map();
      for (const row of stamped) counts.set(row.start, (counts.get(row.start) || 0) + 1);
      const best = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
      const chosen = stamped.find((row) => row.start === best[0]);
      return { at: chosen.at, kind: "gun", precision: "second", clock: chosen.start };
    }
    const first = stamped.reduce((min, row) => (row.at < min.at ? row : min));
    return { at: first.at, kind: "first", precision: "second", clock: first.start };
  }
  const runStart = payload?.runStart;
  if (runStart && zone) {
    const at = venueInstant(runStart, zone, date);
    if (at != null) {
      return {
        at,
        kind: "run",
        precision: /:\d{2}:\d{2}$/.test(String(runStart)) ? "second" : "minute",
        clock: String(runStart),
      };
    }
  }
  const scheduled = (race?.starts || []).find(Boolean);
  const parsed = scheduled ? Date.parse(scheduled) : NaN;
  if (Number.isFinite(parsed)) return { at: parsed, kind: "scheduled", precision: "minute", clock: scheduled };
  return null;
}

/** "32:15", "5:03", or "1:02:30". A bare number is not a race clock. */
export function parseRaceClock(text) {
  const raw = String(text ?? "").trim();
  if (!raw.includes(":")) return null;
  return parseElapsed(raw);
}

/**
 * Delay that makes the live race clock match the time on TV.
 * Live elapsed is now minus the gun. A clock ahead of that, or a race
 * that has not started, does not change the delay.
 */
export function syncDelayFromClock(now, gunAt, tvMs) {
  if (!Number.isFinite(gunAt)) return { ok: false, reason: "unknown" };
  if (!Number.isFinite(tvMs) || tvMs < 0) return { ok: false, reason: "format" };
  if (!Number.isFinite(now)) return { ok: false, reason: "unknown" };
  const live = now - gunAt;
  if (live < 0) return { ok: false, reason: "not-started" };
  if (tvMs > live) return { ok: false, reason: "ahead" };
  const delayMs = delayFromClock(now, gunAt, tvMs);
  if (delayMs == null) return { ok: false, reason: "unknown" };
  return { ok: true, delayMs };
}

export function emptyHeatLog() {
  return { primed: false, starts: {} };
}

/**
 * Remember when each heat left the start.
 * The FIS heat grid has no wall-clock start, so this is the poll that first
 * shows someone in that heat on course. The first payload can only mark a
 * heat that is already going (partial: the start itself was missed).
 */
export function observeHeatStarts(log, heats, observedAt) {
  const prev = log && typeof log === "object" ? log : emptyHeatLog();
  const starts = { ...(prev.starts || {}) };
  const at = Number(observedAt);
  for (const heat of Array.isArray(heats) ? heats : []) {
    if (!heat?.id || !heat.live || starts[heat.id] || !Number.isFinite(at)) continue;
    starts[heat.id] = { at, partial: !prev.primed };
  }
  return { primed: true, starts };
}

/** A start clock on the heat wins. Otherwise the moment this page saw it go. */
export function heatStartMs(heat, race, log) {
  const clock = String(heat?.startClock || "");
  if (clock && race?.tz) {
    const at = venueInstant(clock, race.tz, race?.date || "");
    if (at != null) return { at, partial: false, source: "clock" };
  }
  const mark = log?.starts?.[heat?.id];
  if (mark && Number.isFinite(mark.at)) return { at: mark.at, partial: !!mark.partial, source: "seen" };
  return null;
}

/**
 * "Started now": the TV is showing this heat's start at `now`.
 * With no start yet, the caller waits and applies the tap once the feed shows it.
 * A finished heat we never saw start cannot be placed.
 */
export function syncHeatTap({ now, start, done = false } = {}) {
  if (start && Number.isFinite(start.at)) {
    const delayMs = delayFromTap(now, start.at);
    if (delayMs == null) return { ok: false, reason: "unknown" };
    return { ok: true, delayMs, partial: !!start.partial };
  }
  if (done) return { ok: false, reason: "missed" };
  return { ok: false, reason: "waiting" };
}

/** The start almost every mass-start row shares, else the scheduled gun. */
export function commonStartMs(payload, race) {
  const clocks = payload?.clocks && typeof payload.clocks === "object" ? payload.clocks : {};
  const counts = new Map();
  for (const clock of Object.values(clocks)) {
    const start = clock?.start;
    if (!start) continue;
    counts.set(start, (counts.get(start) || 0) + 1);
  }
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  if (best && race?.tz) {
    const ms = venueInstant(best[0], race.tz, race.date || "");
    if (ms != null) return ms;
  }
  const scheduled = (race?.starts || []).find(Boolean);
  const parsed = scheduled ? Date.parse(scheduled) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

/** Tap time minus the skier's start. Early taps stay at 0. Capped at 2 hours. */
export function delayFromTap(tapAt, startAt) {
  if (!Number.isFinite(tapAt) || !Number.isFinite(startAt)) return null;
  const delay = Math.round(tapAt - startAt);
  if (delay <= 0) return 0;
  return Math.min(TV_DELAY_MAX_MS, delay);
}

export function nudgeDelay(delayMs, deltaMs) {
  const base = Number.isFinite(delayMs) ? delayMs : 0;
  const next = base + (Number(deltaMs) || 0);
  if (next <= 0) return 0;
  return Math.min(TV_DELAY_MAX_MS, Math.round(next));
}

/** "0:42", "25:00", or "1:05:00". Hours appear only past 59:59. */
export function formatTvDelay(ms) {
  const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  const seconds = total % 60;
  const minutesTotal = Math.floor(total / 60);
  if (minutesTotal >= 60) {
    const hours = Math.floor(minutesTotal / 60);
    const minutes = minutesTotal % 60;
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutesTotal}:${String(seconds).padStart(2, "0")}`;
}

/**
 * A typed TV delay. A bare number is minutes ("25").
 * "25:00" is mm:ss. "1:05:00" is h:mm:ss. Empty or junk is null.
 * Never below 0, never above the cap.
 */
export function parseTvDelayInput(text) {
  const raw = String(text ?? "").trim();
  if (!raw) return null;
  const ms = /^\d+$/.test(raw) ? Number(raw) * 60_000 : parseElapsed(raw);
  if (ms == null || !Number.isFinite(ms)) return null;
  if (ms <= 0) return 0;
  return Math.min(TV_DELAY_MAX_MS, Math.round(ms));
}

export function holdMessage(waitMs) {
  return `Holding results for ${formatTvDelay(waitMs)} so a reload stays behind the TV.`;
}

/**
 * Skiers who have already left the start in the snapshot on screen.
 * Excludes anyone still listed on course or in the next starters, who have their own Started button.
 */
export function recentStarters(log, { run, asOf, limit = 4, exclude = [] } = {}) {
  const skip = new Set(exclude.filter(Boolean));
  const starters = log?.starters ? Object.values(log.starters) : [];
  return starters
    .filter((starter) => (
      starter
      && starter.at != null
      && (run == null || starter.run === run)
      && starter.at <= asOf
      && !skip.has(skierId(starter))
    ))
    .sort((a, b) => b.at - a.at || String(a.bib).localeCompare(String(b.bib)))
    .slice(0, limit);
}

/** A Started tap is safe once the snapshot on screen has reached that start. */
export function syncReady(log, run, person, viewAt) {
  const starter = startFor(log, run, person);
  if (!starter || starter.at == null || !Number.isFinite(viewAt) || starter.at > viewAt) return null;
  return starter;
}

export function pushSnapshot(buffer, payload, at) {
  const list = Array.isArray(buffer) ? buffer : [];
  const next = list.length && list[list.length - 1].at === at ? list.slice(0, -1) : list.slice();
  next.push({ at, payload });
  return next;
}

/** Keep enough history to replay the maximum TV delay, including one frame at the edge. */
export function pruneSnapshots(buffer, now, keepMs = TV_DELAY_MAX_MS) {
  const list = Array.isArray(buffer) ? buffer : [];
  const cutoff = now - keepMs;
  let index = 0;
  while (index < list.length - 1 && list[index + 1].at <= cutoff) index += 1;
  return index ? list.slice(index) : list.slice();
}

/**
 * The payload to draw at broadcast time.
 * Not ready until the page has been collecting snapshots for the whole delay,
 * so a reload cannot flash the live result.
 */
export function snapshotAt(buffer, now, delayMs, openedAt = now) {
  const list = Array.isArray(buffer) ? buffer : [];
  const delay = Math.max(0, Number(delayMs) || 0);
  if (!list.length) {
    if (delay === 0) return { payload: null, at: null, ready: true, holdUntil: null };
    const holdUntil = openedAt + delay;
    if (now >= holdUntil) return { payload: null, at: null, ready: true, holdUntil: null };
    return { payload: null, at: null, ready: false, holdUntil, waitMs: holdUntil - now };
  }
  if (delay === 0) {
    const last = list[list.length - 1];
    return { payload: last.payload, at: last.at, ready: true, holdUntil: null };
  }
  const target = now - delay;
  if (list[0].at > target) {
    const holdUntil = list[0].at + delay;
    return { payload: null, at: null, ready: false, holdUntil, waitMs: Math.max(0, holdUntil - now) };
  }
  let chosen = list[0];
  for (const snap of list) {
    if (snap.at <= target) chosen = snap;
    else break;
  }
  return { payload: chosen.payload, at: chosen.at, ready: true, holdUntil: null };
}

export function parseTvDelay(raw, codex, now) {
  if (!raw || !codex || !Number.isFinite(now)) return 0;
  let data;
  try { data = JSON.parse(raw); } catch { return 0; }
  if (!data || typeof data !== "object") return 0;
  if (String(data.codex).toLowerCase() !== String(codex).toLowerCase()) return 0;
  const savedAt = Number(data.savedAt);
  const delayMs = Number(data.delayMs);
  if (!Number.isFinite(savedAt) || !Number.isFinite(delayMs)) return 0;
  if (now - savedAt > TV_DELAY_TTL_MS || savedAt - now > 60_000) return 0;
  if (delayMs <= 0) return 0;
  return Math.min(TV_DELAY_MAX_MS, Math.round(delayMs));
}

export function serializeTvDelay(codex, delayMs, now) {
  return JSON.stringify({
    codex,
    delayMs: Math.min(TV_DELAY_MAX_MS, Math.max(0, Math.round(Number(delayMs) || 0))),
    savedAt: now,
  });
}
