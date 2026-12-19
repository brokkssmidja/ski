/** One-line race program: date, event, venue. */

import {
  groupUpcoming,
  isFinished,
  liveTiming,
  localDate,
  nextRace,
  phase,
  raceDay,
  upcomingRaces,
  viewerTimeZone,
} from "./schedule.js";

const GENDER = { women: "Women", men: "Men", mixed: "Mixed" };
const ALPINE = {
  "Giant Slalom": "GS",
  Slalom: "SL",
  Downhill: "DH",
  "Super-G": "SG",
};
const FREESKI = {
  Halfpipe: "HP",
  "Halfpipe Qualification": "HP Q",
  Slopestyle: "SS",
  "Slopestyle Qualification": "SS Q",
  "Big Air": "BA",
  "Big Air Qualification": "BA Q",
};
const RELAY_OPEN = new Set(["scheduled", "live", "between_runs", "canceled", "postponed"]);

export const VIEW_KEY = "ski-view";

export function normalizeView(value) {
  return value === "detail" ? "detail" : "program";
}

function km(name) {
  const match = String(name).match(/[\d.]+\s*km/i);
  return match ? match[0].replace(/\s+/g, " ") : "";
}

function xcEvent(discipline) {
  const name = String(discipline || "");
  if (/team sprint/i.test(name)) return "Team Sprint";
  if (/sprint/i.test(name)) return "Sprint";
  if (/skiathlon/i.test(name)) {
    const dist = km(name);
    return dist ? `${dist} Skiathlon` : "Skiathlon";
  }
  if (/pursuit/i.test(name)) {
    const dist = km(name);
    return dist ? `${dist} Pursuit` : "Pursuit";
  }
  if (/relay/i.test(name)) return "Relay";
  return km(name) || name;
}

/** Gender plus a short sport and event, such as "Men XC 5 km" or "Women GS". */
export function programEvent(race) {
  const gender = GENDER[race?.gender] || race?.gender || "";
  if (race?.sport === "alpine") return `${gender} ${ALPINE[race.discipline] || race.discipline}`.trim();
  if (race?.sport === "freeski") return `${gender} ${FREESKI[race.discipline] || race.discipline}`.trim();
  return `${gender} XC ${xcEvent(race?.discipline)}`.trim();
}

/** Short calendar date in the viewer's zone, such as "Dec 13". */
export function programDate(race, timeZone = viewerTimeZone()) {
  const iso = raceDay(race, timeZone);
  const [y, m, d] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d, 12))).replace(/[\u202f\u00a0]/g, " ");
}

export function programLine(race, timeZone = viewerTimeZone()) {
  return `${programDate(race, timeZone)} · ${programEvent(race)} · ${race.venue}`;
}

/**
 * Upcoming races for the program, including the hero, in the same groups as the detail list.
 * `filters` is the chip set the detail view already uses.
 */
export function programRaces(races, now, filters, timeZone = viewerTimeZone()) {
  const hero = nextRace(races, now, filters);
  const rest = upcomingRaces(races, now, filters, timeZone);
  const list = [];
  const seen = new Set();
  for (const race of [hero, ...rest]) {
    if (!race || seen.has(race.id)) continue;
    seen.add(race.id);
    list.push(race);
  }
  return groupUpcoming(list, now, timeZone);
}

/** "live" while a run is on, "today" on that calendar day before the start, otherwise "". */
export function programState(race, now, timeZone = viewerTimeZone()) {
  if (phase(race, now) === "live" || liveTiming(race, now)?.pulsing) return "live";
  if (raceDay(race, timeZone) === localDate(now, timeZone)) return "today";
  return "";
}

/**
 * What the race page should lead with.
 * A relay that still says the race is on keeps the live timing even if the clock estimate has passed.
 */
export function openStage(race, now, payload = null) {
  const relayOpen = RELAY_OPEN.has(payload?.status);
  if (isFinished(race, now) && !relayOpen) return "finished";
  if (relayOpen || phase(race, now) === "live" || liveTiming(race, now)) return "live";
  return "upcoming";
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function programRow(race, { href = `#${race.id}`, state = "", timeZone } = {}) {
  const row = el("a", state ? `program-row ${state}` : "program-row");
  const line = programLine(race, timeZone);
  row.setAttribute("href", href);
  row.setAttribute("aria-label", state === "live" ? `Live, ${line}` : line);
  row.title = line;
  const mark = el("span", "p-mark");
  mark.setAttribute("aria-hidden", "true");
  row.append(
    mark,
    el("span", "p-date", programDate(race, timeZone)),
    el("span", "p-event", programEvent(race)),
    el("span", "p-venue", race.venue),
  );
  return row;
}

export function renderProgramList(root, groups, { hrefFor, stateFor, timeZone } = {}) {
  root.replaceChildren();
  const rows = (groups || []).filter((group) => group?.races?.length);
  if (!rows.length) {
    root.append(el("p", "empty", "No upcoming races in this view."));
    return;
  }
  const board = el("div", "program");
  for (const group of rows) {
    const section = el("section", "program-group");
    section.append(el("h3", "", group.title));
    for (const race of group.races) {
      section.append(programRow(race, {
        href: hrefFor ? hrefFor(race) : `#${race.id}`,
        state: stateFor ? stateFor(race) : "",
        timeZone,
      }));
    }
    board.append(section);
  }
  root.append(board);
}
