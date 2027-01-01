import { contendersByCountry } from "./contenders.js";
import { IOS_DISMISS_KEY, IOS_INSTALL_COPY, iosHintVisible, iosSafari, standaloneDisplay } from "./install.js";
import {
  applyRaceNotice,
  athleteDiff,
  cardStatus,
  countsLine,
  delayFromClock,
  delayFromTap,
  elapsedAt,
  formatElapsed,
  emptyHeatLog,
  emptyMarks,
  emptyStartLog,
  formatTvDelay,
  heatStartMs,
  holdMessage,
  observeHeatStarts,
  parseRaceClock,
  raceGun,
  syncDelayFromClock,
  syncHeatTap,
  livePayloadOk,
  noticeLabel,
  nationFlag,
  nextStarters,
  nudgeDelay,
  observeStarts,
  onCourse,
  overviewLivePayload,
  parseStartInterval,
  parseTvDelay,
  pollDelay,
  pruneSnapshots,
  pushSnapshot,
  recentStarters,
  relayUrl,
  runLabel,
  serializeTvDelay,
  observeMarks,
  skierId,
  skierTiming,
  snapshotAt,
  startFor,
  statusLabel,
  syncReady,
  timesNote,
  topResults,
  TV_DELAY_KEY,
  TV_DELAY_MAX_MS,
  updatedAgo,
} from "./live.js";
import {
  fisResultsUrl,
  formatClock,
  googleCalendarUrl,
  groupUpcoming,
  icsFilename,
  icsFor,
  isFinished,
  liveCodex,
  liveHref,
  liveTiming,
  localDate,
  matches,
  nextRace,
  pastRaces,
  phase,
  raceCalendar,
  startClocks,
  statusLine,
  upcomingRaces,
  viewerTimeZone,
  watchSegments,
  zoneHeading,
} from "./schedule.js";
import {
  displayName,
  initials,
  markText,
  photoUrl,
  ownResultRows,
  podiumFromRelay,
  podiumFromStored,
  presentPodium,
  standingsChoices,
  standingRows,
} from "./results.js";
import {
  ageLabel,
  badgeText,
  displayState,
  findRace,
  alpineLivePayload,
  ccLivePayload,
  ccTimingUrl,
  chooseCcLive,
  chooseTimingPayload,
  shownAgeAt,
  parseTimingXml,
  raceHeats,
  raceModel,
  raceSlug,
  delayedSprintView,
  qualificationFromXml,
  tvSyncKind,
  TIMING_PROXY_TIMEOUT_MS,
  timingProxyUrls,
  timingXmlUrl,
} from "./racemodel.js";
import { renderRacePage, syncActionLabel, tvDelayControls } from "./racepage.js";
import {
  openStage,
  programRaces,
  programRow,
  programState,
  renderProgramList,
  VIEW_KEY,
} from "./program.js";

const COUNTRY = {
  ALB: "Albania", AND: "Andorra", AUT: "Austria", CAN: "Canada", CHN: "China", FIN: "Finland", FRA: "France",
  GER: "Germany", ITA: "Italy", NOR: "Norway", SLO: "Slovenia", SUI: "Switzerland",
  SVK: "Slovakia", SWE: "Sweden", USA: "United States",
};
const ISO2 = {
  ALB: "AL", AND: "AD", AUT: "AT", CAN: "CA", CHN: "CN", FIN: "FI", FRA: "FR", GER: "DE", ITA: "IT",
  NOR: "NO", SLO: "SI", SUI: "CH", SVK: "SK", SWE: "SE", USA: "US",
};
const GENDER = { women: "Women", men: "Men", mixed: "Mixed" };
const SPORT = { alpine: "Alpine", xc: "Cross-country", freeski: "Freeski" };
const SHORT = {
  "Giant Slalom": "GS", Slalom: "SL", Downhill: "DH", "Super-G": "SG",
  Halfpipe: "HP", "Halfpipe Qualification": "HP Q",
  Slopestyle: "SS", "Slopestyle Qualification": "SS Q",
  "Big Air": "BA", "Big Air Qualification": "BA Q",
};

const sportBox = document.querySelector("#sport");
const genderBox = document.querySelector("#gender");
const heroEl = document.querySelector("#hero");
const liveStrip = document.querySelector("#live-strip");
const raceEl = document.querySelector("#race");
const RACE_CACHE = "ski-race-cache";
const upcomingEl = document.querySelector("#upcoming");
const pastEl = document.querySelector("#past");
const pastToggle = document.querySelector("#past-toggle");
const preview = document.querySelector("#preview");
const programEl = document.querySelector("#program");
const viewSwitch = document.querySelector("#view-switch");

let filters = loadFilters();
let viewMode = stored(VIEW_KEY, ["program", "detail"], "program");
let showPast = stored("ski-past", ["0", "1"], "0") === "1";
let races = [];
let clock = new Date();
let signature = "";

function stored(key, allowed, fallback) {
  try {
    const value = localStorage.getItem(key);
    return allowed.includes(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

function save(key, value) {
  try { localStorage.setItem(key, value); } catch { /* private mode */ }
}

function loadFilters() {
  const fallback = { alpine: true, xc: true, freeski: true, men: true, women: true };
  try {
    const raw = localStorage.getItem("ski-filters");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        return {
          alpine: parsed.alpine !== false,
          xc: parsed.xc !== false,
          freeski: parsed.freeski !== false,
          men: parsed.men !== false,
          women: parsed.women !== false,
        };
      }
    }
    const sport = localStorage.getItem("ski-sport");
    const gender = localStorage.getItem("ski-gender");
    if (sport || gender) {
      return {
        alpine: sport !== "xc",
        xc: sport !== "alpine",
        freeski: true,
        men: gender !== "women",
        women: gender !== "men",
      };
    }
  } catch {
    /* private mode or unreadable JSON */
  }
  return fallback;
}

function flag(code) {
  const iso = ISO2[code];
  if (!iso) return "";
  return [...iso].map((c) => String.fromCodePoint(127397 + c.charCodeAt(0))).join("");
}

function fisUrl(race) {
  return fisResultsUrl(race);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function sessionPayload(race) {
  const session = liveSessions.get(race?.id);
  if (!session) return null;
  const latest = session.payload || session.shown?.payload || session.view || null;
  const noticed = latest ? applyRaceNotice(latest, race) : null;
  if (noticed?.status === "canceled" || noticed?.status === "postponed") return noticed;
  if (session.holding) return null;
  const payload = session.view || session.shown?.payload || session.payload || null;
  return payload ? applyRaceNotice(payload, race) : null;
}

function timingWindow(race, now, payload = sessionPayload(race)) {
  const timing = liveTiming(race, now);
  if (timing) return timing;
  if (payload?.status === "canceled" || payload?.status === "postponed") {
    return { href: liveHref(race), pulsing: false };
  }
  return null;
}

function displayRace(race, payload = sessionPayload(race)) {
  if (payload?.status === "postponed" && payload.noticeStart) {
    return { ...race, starts: [payload.noticeStart] };
  }
  return race;
}

function headingText(race, now) {
  return cardStatus(statusLine(race, now), sessionPayload(race));
}

function paintHeading(race, now = clock) {
  if (!race) return;
  const hero = nextRace(races, now, filters);
  if (!hero || hero.id !== race.id) return;
  const node = heroEl.querySelector(".countdown");
  if (!node) return;
  const text = headingText(hero, now);
  node.textContent = text;
  node.className = text.length > 18 ? "countdown long" : "countdown";
}

function statusNode(race, now) {
  const text = headingText(race, now);
  return el("p", text.length > 18 ? "countdown long" : "countdown", text);
}

function paintChips() {
  for (const button of sportBox.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(!!filters[button.dataset.filter]));
  }
  for (const button of genderBox.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(!!filters[button.dataset.filter]));
  }
}

function zoneSpan(name) {
  const zone = el("span", "zone", name);
  zone.title = viewerTimeZone();
  return zone;
}

function timeCheckMark(race) {
  const check = race?.timeCheck;
  if (!check?.unconfirmed) return null;
  const mark = el("span", "time-unconfirmed", "⚠ time unconfirmed");
  mark.title = check.detail || "Start time unconfirmed";
  return mark;
}

function appendClocks(node, race, separator) {
  const shown = displayRace(race);
  const clocks = startClocks(shown);
  clocks.forEach((part, index) => {
    if (index) node.append(el("span", "sep", separator));
    const run = el("span", "run");
    if (!part.time) {
      run.textContent = part.label;
    } else {
      if (part.label) run.append(`${part.label} · `);
      run.append(`${part.time} `);
      run.append(zoneSpan(part.zone));
    }
    node.append(run);
  });
  const mark = timeCheckMark(race);
  if (mark) {
    node.append(el("span", "sep", separator));
    node.append(mark);
  }
  return clocks;
}

function timesNode(race, tag) {
  const node = el(tag, "times");
  const clocks = appendClocks(node, race, " · ");
  if (clocks.length > 1) node.classList.add("runs");
  return node;
}

function contenderNode(race) {
  const rows = contendersByCountry(race);
  if (!rows.length) return null;
  const wrap = el("div", "contenders");
  for (const row of rows) {
    const pair = el("span", "pair");
    const badge = el("span", `badge ${row.code.toLowerCase()}`, row.code);
    badge.title = COUNTRY[row.country] || row.code;
    pair.append(badge, el("span", "names", row.names.join(", ")));
    wrap.append(pair);
  }
  return wrap;
}

function externalIcon() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "ext-icon");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const arrow = document.createElementNS("http://www.w3.org/2000/svg", "path");
  arrow.setAttribute("fill", "currentColor");
  arrow.setAttribute("d", "M6.2 8.2a.75.75 0 0 0 1.1 1.1l5.2-5.2v1.7a.75.75 0 0 0 1.5 0v-3.5a.75.75 0 0 0-.75-.75h-3.5a.75.75 0 0 0 0 1.5h1.7L6.2 8.2z");
  const box = document.createElementNS("http://www.w3.org/2000/svg", "path");
  box.setAttribute("fill", "currentColor");
  box.setAttribute("d", "M3.5 6.8c0-.7.6-1.3 1.3-1.3H7a.75.75 0 0 0 0-1.5H4.8A2.75 2.75 0 0 0 2 6.8v4.5A2.75 2.75 0 0 0 4.8 14h4.5A2.75 2.75 0 0 0 12 11.3V9a.75.75 0 0 0-1.5 0v2.3c0 .7-.6 1.2-1.2 1.2H4.8c-.7 0-1.3-.5-1.3-1.2V6.8z");
  svg.append(arrow, box);
  return svg;
}

function leaveApp(anchor, ariaLabel) {
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  anchor.setAttribute("aria-label", ariaLabel);
}

function calendarActions(race) {
  const wrap = el("div", "cals");
  const google = el("a", "gcal");
  const label = el("span", "ext-label", "Add to Google Calendar");
  google.append(label, externalIcon());
  google.href = googleCalendarUrl(race);
  leaveApp(
    google,
    `Add ${race.discipline} in ${race.venue} to Google Calendar. Opens Google Calendar in a new tab.`,
  );
  const ics = el("button", "ics", "Download .ics");
  ics.type = "button";
  ics.dataset.ics = race.id;
  ics.setAttribute("aria-label", `Download an .ics file for ${race.discipline} in ${race.venue}`);
  wrap.append(google, ics);
  return wrap;
}

function podiumNode(race) {
  const rows = [...(race.results?.podium || [])].sort((a, b) => a.place - b.place);
  if (!rows.length) return null;
  const list = el("ol", "podium");
  for (const row of rows) {
    const li = el("li");
    li.append(el("b", "", String(row.place)));
    li.append(el("span", "", row.name));
    li.append(el("span", "", `${flag(row.country)} ${row.country}`));
    list.append(li);
  }
  return list;
}

function fisAction(className, href, action, ariaLabel) {
  const anchor = el("a", className);
  anchor.href = href;
  leaveApp(anchor, ariaLabel);
  const label = el("span", "ext-label");
  label.append(action);
  label.append(el("span", "ext-where", " (FIS website)"));
  anchor.append(label, externalIcon());
  return anchor;
}

function raceWhere(race) {
  return `${GENDER[race.gender]} ${race.discipline} in ${race.venue}`;
}

function resultsLink(race) {
  const href = fisUrl(race);
  if (!href) return null;
  return fisAction(
    "results-link",
    href,
    "Results",
    `Results for ${raceWhere(race)}. Opens the FIS website in a new tab.`,
  );
}

function liveLink(race, now) {
  const timing = liveTiming(race, now);
  if (!timing) return null;
  const anchor = fisAction(
    timing.pulsing ? "live-link on" : "live-link",
    timing.href,
    "Live",
    timing.pulsing
      ? `Live now, ${raceWhere(race)}. Opens the FIS website in a new tab.`
      : `Live timing for ${raceWhere(race)}. Opens the FIS website in a new tab.`,
  );
  if (timing.pulsing) {
    const dot = el("span", "dot");
    dot.setAttribute("aria-hidden", "true");
    anchor.prepend(dot);
  }
  return anchor;
}

function streamLink(part) {
  const anchor = el("a", "ext stream");
  anchor.href = part.href;
  leaveApp(anchor, `Opens ${part.site} in a new tab.`);
  anchor.append("(");
  anchor.append(el("span", "ext-name", part.label));
  anchor.append(externalIcon());
  anchor.append(")");
  return anchor;
}

function fisTextLink(href) {
  const anchor = el("a", "ext fis");
  anchor.href = href;
  leaveApp(anchor, "Opens the FIS website in a new tab.");
  const label = el("span", "ext-label");
  label.append(el("span", "ext-where", "(FIS website)"));
  anchor.append(label, externalIcon());
  return anchor;
}

function watchNode(race) {
  const watch = el("p", "watch");
  for (const part of watchSegments(race.watch)) {
    watch.append(part.type === "link" ? streamLink(part) : part.text);
  }
  const link = fisUrl(race);
  if (link) {
    if (race.watch) watch.append(" ");
    watch.append(fisTextLink(link));
  }
  return watch;
}

function nationText(person) {
  if (!person || typeof person !== "object") return typeof person === "string" ? person : "";
  const code = person.nation || person.country || "";
  return [nationFlag(code), code, person.name].filter(Boolean).join(" ");
}

function athleteLine(person, timeText, field, sync) {
  const row = el("div", "ath");
  const mark = person && typeof person === "object" && person[field] != null ? String(person[field]) : "";
  row.append(el("b", "", mark));
  row.append(el("span", "who", nationText(person) || "—"));
  if (!sync) {
    row.append(el("span", "time", timeText || ""));
    return row;
  }
  row.classList.add("has-sync");
  const side = el("span", "side");
  if (timeText) side.append(el("span", "time", timeText));
  side.append(sync);
  row.append(side);
  return row;
}

function lastStamp(person, leader) {
  const diff = athleteDiff(person, leader);
  const time = person?.time || "";
  if (time && diff && diff !== time) return `${time}  ${diff}`;
  return diff || time;
}

function liveBlock(title, body) {
  const wrap = el("div", "live-block");
  wrap.append(el("p", "role", title));
  wrap.append(body);
  return wrap;
}

// Home-panel rows (On course, Next, Started) all sync to that skier's start.
function syncButton(person, ready, partial, onSync) {
  const button = el("button", "sync", syncActionLabel("start"));
  button.type = "button";
  const who = [person?.bib, person?.name].filter((part) => part != null && part !== "").join(" ");
  button.setAttribute("aria-label", who ? `${who} started on TV` : "Started on TV");
  if (!ready) {
    button.disabled = true;
    button.title = "Waiting for this start.";
  } else if (partial) {
    button.title = "Already on course. Delay may be short.";
  } else {
    button.title = "Leaves the start on TV.";
  }
  button.addEventListener("click", () => { if (ready) onSync(person); });
  return button;
}

function tvControls(session, race, actions) {
  const sync = syncProps(race, session);
  const box = el("div", "tv");
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", "Broadcast sync");
  box.append(tvDelayControls({
    delayMs: session.delayMs,
    mode: sync.mode,
    appClock: sync.appClock,
    gunMs: sync.gunMs,
    heats: sync.heats,
    heatId: sync.heatId,
    onNudge: actions.onNudge,
    onLive: actions.onLive,
    onSet: actions.onSet,
    onSyncClock: (text) => actions.onSyncClock(sync.mode, text),
    onPickHeat: actions.onPickHeat,
    onHeatStart: actions.onHeatStart,
    onFineToggle: actions.onFineToggle,
    fineOpen: !!session.fineOpen,
    skierCue: "start",
    note: session.tvNote || "",
    noteTone: session.tvTone || "",
    clockText: session.tvClock || "",
  }));
  if (session.syncNote) box.append(el("p", "tv-note", session.syncNote));
  return box;
}

function livePanelNode(session, now, actions, raceId) {
  const race = raceFor(session, raceId);
  const latest = session.payload ? applyRaceNotice(session.payload, race) : null;
  const payload = (latest?.status === "canceled" || latest?.status === "postponed") ? latest : session.view;
  const panel = el("section", "live-panel");
  panel.setAttribute("aria-label", "Live timing");
  if (payload?.status === "live") panel.classList.add("racing");

  const noticed = payload ? applyRaceNotice(payload, race) : payload;
  if (noticed?.status === "canceled" || (noticed?.status === "postponed" && !(noticed.onCourse?.length || noticed.counts?.finished))) {
    const status = el("p", "live-status", noticeLabel(noticed));
    panel.append(status);
    return panel;
  }

  if (session.holding || !payload) {
    panel.append(tvControls(session, race, actions));
    const wait = el("p", "tv-wait", holdMessage(session.waitMs));
    if (session.holdUntil) wait.dataset.until = String(session.holdUntil);
    panel.append(wait);
    return panel;
  }

  const status = el("p", "live-status");
  if (payload.status === "live") {
    const dot = el("span", "dot");
    dot.setAttribute("aria-hidden", "true");
    status.append(dot);
  }
  const notice = noticeLabel(noticed || payload);
  status.append(notice || [statusLabel(payload.status), runLabel(payload)].filter(Boolean).join(" · "));
  panel.append(status);
  if (payload.message && !notice) panel.append(el("p", "live-message", payload.message));
  panel.append(tvControls(session, race, actions));

  const run = Number(payload.run) || 0;
  const buttonFor = (person) => {
    const starter = syncReady(session.starts, run, person, session.viewAt);
    return syncButton(person, !!starter, !!starter?.partial, actions.onSync);
  };

  const started = recentStarters(session.starts, {
    run,
    asOf: session.viewAt,
    limit: 4,
    exclude: [...onCourse(payload), ...nextStarters(payload, 3)].map(skierId),
  });
  if (started.length) {
    const startedBody = el("div", "stack");
    for (const person of started) {
      const starter = startFor(session.starts, run, person);
      startedBody.append(athleteLine(person, "", "bib", syncButton(person, true, !!starter?.partial, actions.onSync)));
    }
    panel.append(liveBlock("Started", startedBody));
  }

  const leader = payload.currentLeader;
  const leaderBody = leader
    ? athleteLine(leader, leader.time || "", "rank")
    : el("p", "quiet", "No leader yet");
  if (leader) leaderBody.classList.add("lead");
  panel.append(liveBlock("Leader", leaderBody));

  const last = payload.lastFinisher;
  panel.append(liveBlock("Last finisher", last
    ? athleteLine(last, lastStamp(last, leader), "rank")
    : el("p", "quiet", "—")));

  const course = onCourse(payload);
  const courseBody = el("div", "stack");
  if (!course.length) courseBody.append(el("p", "quiet", "Clear"));
  else {
    for (const person of course) {
      const stamp = typeof person === "object" ? (person.time || "") : "";
      courseBody.append(athleteLine(person, stamp, "bib", buttonFor(person)));
    }
  }
  panel.append(liveBlock("On course", courseBody));

  const starters = nextStarters(payload, 3);
  const nextBody = el("div", "stack");
  if (!starters.length) nextBody.append(el("p", "quiet", "—"));
  else {
    for (const person of starters) nextBody.append(athleteLine(person, "", "bib", buttonFor(person)));
  }
  panel.append(liveBlock("Next", nextBody));

  const results = topResults(payload, 10);
  if (results.length) {
    const wrap = el("div", "live-top");
    wrap.append(el("p", "role", results.length > 3 ? "Top 10" : `Top ${results.length}`));
    const list = el("div", "board");
    const shown = session.expanded ? results : results.slice(0, 3);
    for (const row of shown) {
      const diff = row.rank === 1 ? "" : athleteDiff(row, leader);
      const stamp = [row.time, diff].filter(Boolean).join("  ");
      list.append(athleteLine(row, stamp || (row.status && row.status !== "finish" ? row.status : ""), "rank"));
    }
    wrap.append(list);
    if (results.length > 3) {
      const button = el("button", "more", session.expanded ? "Show less" : `Show all ${results.length}`);
      button.type = "button";
      button.setAttribute("aria-expanded", String(!!session.expanded));
      button.addEventListener("click", actions.onToggle);
      wrap.append(button);
    }
    panel.append(wrap);
  }

  const note = timesNote(payload);
  if (note) panel.append(el("p", "live-note", note));

  const meta = el("p", "live-meta");
  const counts = countsLine(payload);
  if (counts) meta.append(counts);
  const ago = updatedAgo(payload.fetchedAt, now);
  if (ago) {
    if (counts) meta.append(el("span", "sep", " · "));
    const stamp = el("span", "ago", ago);
    if (payload.fetchedAt) stamp.dataset.fetched = payload.fetchedAt;
    meta.append(stamp);
  }
  if (meta.childNodes.length) panel.append(meta);
  return panel;
}

const liveSessions = new Map();

function liveSlot(race) {
  const slot = el("div", "live-slot");
  slot.dataset.live = race.id;
  slot.hidden = true;
  return slot;
}

function captureDelayDraft(root) {
  const input = document.activeElement;
  if (!input || !root?.contains?.(input) || input.dataset.committed === "1") return null;
  const selector = input.matches?.(".tv-clock-input")
    ? ".tv-clock-input"
    : input.matches?.(".delay-input") ? ".delay-input" : "";
  if (!selector) return null;
  return { selector, value: input.value, start: input.selectionStart, end: input.selectionEnd };
}

function restoreDelayDraft(root, draft) {
  if (!draft || !root) return;
  const input = root.querySelector(draft.selector);
  if (!input) return;
  input.value = draft.value;
  input.focus();
  const start = draft.start ?? draft.value.length;
  const end = draft.end ?? start;
  try { input.setSelectionRange(start, end); } catch { /* number input */ }
}

function paintLiveSlot(slot, session) {
  if (!session?.view && !session?.holding) {
    slot.hidden = true;
    slot.replaceChildren();
    return;
  }
  const draft = captureDelayDraft(slot);
  slot.hidden = false;
  const id = slot.dataset.live;
  slot.replaceChildren(livePanelNode(session, new Date(), {
    onToggle: () => {
      session.expanded = !session.expanded;
      paintLiveSlots(id);
    },
    onNudge: (delta) => adjustDelay(id, nudgeDelay(session.delayMs, delta)),
    onLive: () => adjustDelay(id, 0),
    onSet: (ms) => adjustDelay(id, nudgeDelay(0, ms)),
    onSyncClock: (mode, text) => (mode === "heats" ? syncHeatClock(id, text) : syncRaceClock(id, text)),
    onPickHeat: (heatId) => pickHeat(id, heatId),
    onHeatStart: () => syncHeatNow(id),
    onFineToggle: (open) => { session.fineOpen = open; },
    onSync: (person) => syncSkier(id, person),
  }, id));
  restoreDelayDraft(slot, draft);
}

function paintLiveSlots(id) {
  const session = liveSessions.get(id);
  if (!session) return;
  for (const slot of document.querySelectorAll(`[data-live="${CSS.escape(id)}"]`)) {
    paintLiveSlot(slot, session);
  }
}

function delayFor(session, race) {
  const timing = timingWindow(race, clock, session?.payload ? applyRaceNotice(session.payload, race) : null);
  if (!timing) return null;
  return pollDelay(session.status, {
    hidden: document.hidden,
    pulsing: timing.pulsing,
    error: session.error,
  });
}

function stopLive(id) {
  const session = liveSessions.get(id);
  if (!session) return;
  clearTimeout(session.timer);
  session.abort?.abort();
  liveSessions.delete(id);
}

function armLive(race) {
  const session = liveSessions.get(race.id);
  if (!session) return;
  clearTimeout(session.timer);
  session.timer = null;
  const delay = delayFor(session, race);
  if (delay == null) return;
  session.timer = setTimeout(() => { void pollLive(race); }, delay);
}

async function readTimingFallback(codex, signal) {
  const alpine = timingXmlUrl(codex);
  if (alpine) {
    const xml = await fetchCcXml(alpine, signal);
    return xml ? alpineLivePayload(xml, codex) : null;
  }
  const cc = ccTimingUrl(codex);
  if (!cc) return null;
  const xml = await fetchCcXml(cc, signal);
  return xml ? ccLivePayload(xml, codex) : null;
}

async function pollLive(race) {
  const session = liveSessions.get(race.id);
  if (!session) return;
  clearTimeout(session.timer);
  session.timer = null;
  session.abort?.abort();
  const abort = new AbortController();
  session.abort = abort;
  try {
    let relay = null;
    let relayOk = false;
    let relayError = "http";
    try {
      const response = await fetch(relayUrl(session.codex), { cache: "no-store", signal: abort.signal });
      try { relay = await response.json(); } catch { relay = null; }
      relayOk = !!(response.ok && livePayloadOk(relay, session.codex));
      if (!relayOk) relayError = (relay && typeof relay.status === "string" && relay.status) || "http";
    } catch (err) {
      if (err?.name === "AbortError" || abort.signal.aborted) throw err;
      relay = null;
      relayOk = false;
    }
    if (abort.signal.aborted || liveSessions.get(race.id) !== session) return;
    const file = relayOk ? null : await readTimingFallback(session.codex, abort.signal);
    if (abort.signal.aborted || liveSessions.get(race.id) !== session) return;
    const data = overviewLivePayload(relayOk, relay, file, race);
    if (!livePayloadOk(data, session.codex)) {
      session.error = relayError;
      if (!session.buffer.length) {
        session.payload = null;
        session.view = null;
        session.holding = false;
      }
    } else {
      const at = Date.now();
      session.error = null;
      session.status = data.status;
      session.payload = data;
      session.starts = observeStarts(session.starts, data, at);
      session.buffer = pruneSnapshots(pushSnapshot(session.buffer, data, at), at);
      publishView(session, at);
    }
    paintLiveSlots(race.id);
    paintHeading(race);
    paintBadge(race);
    paintNoticeTimes(race);
    armLive(race);
  } catch (err) {
    if (err?.name === "AbortError" || abort.signal.aborted) return;
    if (liveSessions.get(race.id) !== session) return;
    session.error = "http";
    if (!session.buffer.length) {
      session.payload = null;
      session.view = null;
      session.holding = false;
    }
    paintLiveSlots(race.id);
    paintHeading(race);
    paintBadge(race);
    armLive(race);
  } finally {
    if (session.abort === abort) session.abort = null;
  }
}

function ensureLive() {
  const seen = new Set();
  for (const slot of document.querySelectorAll("[data-live]")) {
    const race = races.find((item) => item.id === slot.dataset.live);
    const codex = race && liveCodex(race);
    if (!race || !codex || !timingWindow(race, clock)) {
      slot.hidden = true;
      slot.replaceChildren();
      continue;
    }
    seen.add(race.id);
    let session = liveSessions.get(race.id);
    if (!session || session.codex !== codex) {
      if (session) stopLive(race.id);
      session = {
        codex,
        timer: null,
        abort: null,
        payload: null,
        view: null,
        viewAt: null,
        holding: false,
        waitMs: 0,
        holdUntil: null,
        status: null,
        error: null,
        expanded: false,
        delayMs: readStoredDelay(codex),
        syncNote: "",
        starts: emptyStartLog(),
        heatLog: emptyHeatLog(),
        heatId: "",
        heatPicked: false,
        heatArm: null,
        fineOpen: false,
        buffer: [],
        openedAt: Date.now(),
      };
      publishView(session, session.openedAt);
      liveSessions.set(race.id, session);
      paintLiveSlot(slot, session);
      void pollLive(race);
    } else {
      publishView(session, Date.now());
      paintLiveSlot(slot, session);
      if (!session.timer && !session.abort && session.status !== "finished") void pollLive(race);
    }
  }
  for (const id of [...liveSessions.keys()]) {
    if (seen.has(id)) continue;
    const session = liveSessions.get(id);
    const race = races.find((item) => item.id === id);
    const open = findRace(location.hash, races)?.id === id;
    const onCard = race && timingWindow(race, clock);
    if (session?.raceId && (open || onCard)) continue;
    stopLive(id);
  }
}

const INTERVAL_KEY = "ski-start-interval";

function readStoredInterval(codex) {
  try {
    const data = JSON.parse(localStorage.getItem(INTERVAL_KEY) || "{}");
    const row = data[String(codex || "").toLowerCase()];
    const interval = Number(row?.intervalMs);
    const savedAt = Number(row?.savedAt);
    if (!Number.isFinite(interval) || interval <= 0 || !Number.isFinite(savedAt)) return null;
    if (Date.now() - savedAt > 12 * 60 * 60 * 1000) return null;
    return interval;
  } catch {
    return null;
  }
}

function writeStoredInterval(codex, intervalMs) {
  try {
    const data = JSON.parse(localStorage.getItem(INTERVAL_KEY) || "{}");
    data[String(codex || "").toLowerCase()] = { intervalMs, savedAt: Date.now() };
    localStorage.setItem(INTERVAL_KEY, JSON.stringify(data));
  } catch {
    /* private mode */
  }
}

function readStoredDelay(codex) {
  try {
    return parseTvDelay(localStorage.getItem(TV_DELAY_KEY), codex, Date.now());
  } catch {
    return 0;
  }
}

function writeStoredDelay(codex, delayMs) {
  try {
    localStorage.setItem(TV_DELAY_KEY, serializeTvDelay(codex, delayMs, Date.now()));
  } catch {
    /* private mode */
  }
}

function publishView(session, now = Date.now()) {
  const picked = snapshotAt(session.buffer, now, session.delayMs, session.openedAt || now);
  session.holding = !picked.ready;
  session.view = picked.ready ? picked.payload : null;
  session.viewAt = picked.ready ? picked.at : null;
  session.holdUntil = picked.holdUntil || null;
  session.waitMs = picked.ready ? 0 : Math.max(0, (picked.holdUntil || now) - now);
}

function adjustDelay(id, delayMs, note) {
  const session = liveSessions.get(id);
  if (!session) return;
  session.delayMs = delayMs;
  session.syncNote = "";
  if (note) {
    session.tvNote = note.text;
    session.tvTone = note.tone || "";
  } else {
    session.tvNote = "";
    session.tvTone = "";
  }
  writeStoredDelay(session.codex, delayMs);
  publishRace(session, Date.now());
  paintLiveSlots(id);
  const race = races.find((item) => item.id === id);
  if (race) {
    paintHeading(race);
    paintRace(race);
    paintBadge(race);
  }
}

function syncAt(id, eventAt) {
  const session = liveSessions.get(id);
  if (!session || !Number.isFinite(eventAt)) return;
  const delay = delayFromTap(Date.now(), eventAt);
  if (delay == null) return;
  session.delayMs = delay;
  session.syncNote = "";
  writeStoredDelay(session.codex, delay);
  publishRace(session, Date.now());
  paintLiveSlots(id);
  const race = races.find((item) => item.id === id);
  if (race) {
    paintHeading(race);
    paintRace(race);
    paintBadge(race);
  }
}

function syncSkier(id, person) {
  const session = liveSessions.get(id);
  if (!session?.view || session.viewAt == null) return;
  const run = Number(session.view.run) || 0;
  const starter = startFor(session.starts, run, person);
  if (!starter || starter.at == null || starter.at > session.viewAt) return;
  const delay = delayFromTap(Date.now(), starter.at);
  if (delay == null) return;
  session.delayMs = delay;
  session.syncNote = starter.partial
    ? "This skier was already on course when the page opened, so this delay may be short. Tap the next start to correct it."
    : "";
  writeStoredDelay(session.codex, delay);
  publishRace(session, Date.now());
  paintLiveSlots(id);
  const race = races.find((item) => item.id === id);
  if (race) {
    paintHeading(race);
    paintRace(race);
    paintBadge(race);
  }
}

function refreshLiveViews() {
  const now = Date.now();
  for (const [id, session] of liveSessions) {
    if (!session.buffer.length && !session.holding) continue;
    const prevAt = session.viewAt;
    const prevHold = session.holding;
    publishView(session, now);
    if (session.viewAt !== prevAt || session.holding !== prevHold) {
      paintLiveSlots(id);
      const race = races.find((item) => item.id === id);
      if (race) paintHeading(race);
    }
  }
}

function refreshAgo() {
  const now = new Date();
  for (const node of document.querySelectorAll(".ago[data-fetched]")) {
    const text = updatedAgo(node.dataset.fetched, now);
    if (text) node.textContent = text;
  }
  const ms = now.getTime();
  for (const node of document.querySelectorAll(".tv-wait[data-until]")) {
    const until = Number(node.dataset.until);
    if (!Number.isFinite(until)) continue;
    node.textContent = holdMessage(Math.max(0, until - ms));
  }
}

function downloadIcs(race) {
  const blob = new Blob([icsFor(race, clock)], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = icsFilename(race);
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

const PODIUM_KEY = "ski-podium";
const PODIUM_TTL_MS = 12 * 60 * 60 * 1000;
const finishViews = new Map();
const cupPick = new Map();
let cupsBook;
let cupsPromise = null;
const podiumPromises = new Map();

function readPodiumCache(codex) {
  try {
    const all = JSON.parse(localStorage.getItem(PODIUM_KEY) || "{}");
    const hit = all[codex];
    if (!hit || !Array.isArray(hit.rows)) return null;
    if (Date.now() - Number(hit.at) > PODIUM_TTL_MS) return null;
    return hit.rows;
  } catch {
    return null;
  }
}

function writePodiumCache(codex, rows) {
  try {
    const all = JSON.parse(localStorage.getItem(PODIUM_KEY) || "{}");
    all[codex] = { at: Date.now(), rows };
    localStorage.setItem(PODIUM_KEY, JSON.stringify(all));
  } catch {
    /* private mode */
  }
}

function loadCups() {
  if (cupsBook !== undefined) return Promise.resolve(cupsBook);
  if (!cupsPromise) {
    cupsPromise = fetch("./cups.json", { cache: "no-cache" })
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null)
      .then((data) => {
        cupsBook = data;
        return data;
      });
  }
  return cupsPromise;
}

function loadRelayPodium(race) {
  const codex = liveCodex(race);
  if (!codex) return Promise.resolve([]);
  if (podiumPromises.has(codex)) return podiumPromises.get(codex);
  const job = (async () => {
    const saved = readPodiumCache(codex);
    if (saved) return saved;
    try {
      const response = await fetch(relayUrl(codex), { cache: "no-store" });
      const data = await response.json();
      if (!response.ok || !livePayloadOk(data, codex)) return [];
      const rows = podiumFromRelay(data);
      if (rows.length) writePodiumCache(codex, rows);
      return rows;
    } catch {
      return [];
    }
  })();
  podiumPromises.set(codex, job);
  return job;
}

function finishSlot(race) {
  const slot = el("div", "finish");
  slot.dataset.finish = race.id;
  return slot;
}

function avatarNode(name, id) {
  const box = el("span", "avatar");
  box.setAttribute("aria-hidden", "true");
  box.append(el("span", "letters", initials(name)));
  const src = photoUrl(id);
  if (!src) return box;
  const img = document.createElement("img");
  img.alt = "";
  img.referrerPolicy = "no-referrer";
  img.src = src;
  img.addEventListener("error", () => img.remove());
  box.append(img);
  return box;
}

function resultRow(row, mark) {
  const li = el("li", Number(row.place) === 1 ? "win" : "");
  li.append(el("b", "place", String(row.place)));
  li.append(avatarNode(row.name, row.id));
  const who = el("span", "who");
  who.textContent = [nationFlag(row.country), row.country, row.name].filter(Boolean).join(" ");
  li.append(who);
  li.append(el("span", "mark", mark));
  return li;
}

function finishNode(race, view) {
  const root = el("div", "finish-body");
  if (view.podium.length) {
    root.append(el("p", "role", "Podium"));
    const list = el("ol", "board");
    for (const row of view.podium) list.append(resultRow(row, markText(row)));
    root.append(list);
  }
  if (!view.choices.length) return root.childNodes.length ? root : null;
  root.append(el("p", "role", "World Cup"));
  const picked = cupPick.get(race.id);
  const current = view.choices.find((choice) => choice.id === picked) || view.choices[0];
  if (view.choices.length > 1) {
    const group = el("div", "cup-switch");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "World Cup list");
    for (const choice of view.choices) {
      const button = el("button", "", choice.label);
      button.type = "button";
      button.setAttribute("aria-pressed", String(choice.id === current.id));
      button.addEventListener("click", () => {
        cupPick.set(race.id, choice.id);
        const slot = button.closest("[data-finish]");
        if (slot) paintFinishSlot(slot, race);
      });
      group.append(button);
    }
    root.append(group);
  }
  const list = el("ol", "board");
  for (const row of standingRows(current, view.people)) {
    list.append(resultRow(row, row.points == null ? "" : String(row.points)));
  }
  root.append(list);
  return root;
}

function paintFinishSlot(slot, race) {
  const view = finishViews.get(race.id);
  if (!slot || !view) return;
  const node = finishNode(race, view);
  slot.replaceChildren(node || "");
}

async function ensureFinish() {
  const slots = [...document.querySelectorAll("[data-finish]")];
  await Promise.all(slots.map(async (slot) => {
    const race = races.find((item) => item.id === slot.dataset.finish);
    if (!race) return;
    const token = String((Number(slot.dataset.token) || 0) + 1);
    slot.dataset.token = token;
    const [book, relay] = await Promise.all([loadCups(), loadRelayPodium(race)]);
    if (slot.dataset.token !== token) return;
    const people = book?.people || {};
    const podium = presentPodium(relay, podiumFromStored(race), people);
    const own = ownResultRows(race);
    let choices = standingsChoices(book, race);
    if (race.sport === "xc") choices = [];
    if (own.length) choices = [{ id: "race", label: "This race", rows: own }, ...choices];
    if (!podium.length && !choices.length) {
      finishViews.delete(race.id);
      if (slot.dataset.keep === "1") return;
      slot.replaceChildren();
      return;
    }
    finishViews.set(race.id, { podium, choices, people });
    paintFinishSlot(slot, race);
  }));
}

function readRaceCache(id) {
  try {
    const all = JSON.parse(localStorage.getItem(RACE_CACHE) || "{}");
    const hit = all[id];
    if (!hit?.payload || Date.now() - Number(hit.at) > 12 * 60 * 60 * 1000) return null;
    return hit;
  } catch {
    return null;
  }
}

function writeRaceCache(id, shown) {
  if (!shown?.payload) return;
  try {
    const all = JSON.parse(localStorage.getItem(RACE_CACHE) || "{}");
    all[id] = { at: shown.at, payload: shown.payload, field: shown.field || null };
    const ids = Object.keys(all);
    while (ids.length > 3) delete all[ids.shift()];
    localStorage.setItem(RACE_CACHE, JSON.stringify(all));
  } catch {
    /* private mode */
  }
}

function publishRace(session, now = Date.now()) {
  const shown = displayState({
    snapshots: session.buffer,
    delayMs: session.delayMs,
    now,
    cached: session.cached,
  });
  session.shown = shown;
  session.view = shown?.payload || null;
  session.viewAt = shown?.at ?? null;
  if (shown?.payload) writeRaceCache(session.raceId, shown);
}

function paintBadge(race) {
  const node = document.querySelector(`[data-badge="${race.id}"]`);
  if (!node) return;
  const payload = sessionPayload(race);
  node.classList.toggle("canceled", payload?.status === "canceled");
  node.classList.toggle("postponed", payload?.status === "postponed");
  node.textContent = badgeText(payload);
}

function paintNoticeTimes(race) {
  const payload = sessionPayload(race);
  const shown = displayRace(race, payload);
  if (nextRace(races, clock, filters)?.id === race.id) {
    const times = heroEl.querySelector(".times");
    if (times) {
      times.replaceChildren();
      appendClocks(times, shown, " · ");
    }
    const hero = heroEl.querySelector(".hero");
    if (hero) {
      hero.classList.toggle("canceled", payload?.status === "canceled");
      hero.classList.toggle("postponed", payload?.status === "postponed");
      const kicker = hero.querySelector(".kicker");
      if (kicker && (payload?.status === "canceled" || payload?.status === "postponed")) {
        kicker.textContent = [payload.status === "canceled" ? "Canceled" : "Delayed", SPORT[race.sport], GENDER[race.gender]].join(" · ");
      }
    }
  }
  const clockLine = document.querySelector(`.race[data-race="${CSS.escape(race.id)}"] .clock`);
  if (clockLine) {
    clockLine.replaceChildren();
    appendClocks(clockLine, shown, " · ");
  }
}

function seededFinish(race) {
  const slot = finishSlot(race);
  slot.dataset.keep = "1";
  const rows = [...(race.results?.podium || [])].sort((a, b) => a.place - b.place);
  if (!rows.length) {
    slot.append(el("p", "quiet", "Results not posted."));
    return slot;
  }
  slot.append(el("p", "role", "Podium"));
  const list = el("ol", "podium");
  for (const row of rows) {
    const li = el("li");
    li.append(el("b", "", String(row.place)));
    li.append(el("span", "", displayName(row.name)));
    li.append(el("span", "", `${flag(row.country)} ${row.country}`));
    list.append(li);
  }
  slot.append(list);
  return slot;
}

function upcomingDetails(race) {
  const wrap = el("div", "race-upcoming");
  wrap.append(watchNode(race));
  wrap.append(calendarActions(race));
  return wrap;
}

function paintRace(race) {
  if (!raceEl || findRace(location.hash, races)?.id !== race.id) return;
  const session = liveSessions.get(race.id);
  const draft = captureDelayDraft(raceEl);
  const shown = session?.shown;
  const latest = session?.buffer?.length ? session.buffer[session.buffer.length - 1].at : null;
  const ageAt = shownAgeAt({ shown, latest });
  const timing = skierTiming({
    payload: session?.payload || shown?.payload || null,
    field: session?.field || shown?.field || null,
    race,
    marks: session?.marks,
  });
  const sync = syncProps(race, session);
  const mass = sync.mode === "mass";
  const latestNotice = session?.payload ? applyRaceNotice(session.payload, race) : null;
  const shownPayload = shown?.payload ? applyRaceNotice(shown.payload, race) : null;
  const payload = (latestNotice?.status === "canceled" || latestNotice?.status === "postponed") ? latestNotice : shownPayload;
  const model = raceModel({
    payload,
    field: shown?.field || session?.field || null,
    at: shown?.at,
    freshAt: ageAt,
    now: Date.now(),
    judged: race.sport === "freeski",
    timing,
    sharedStart: mass,
    mass,
  });
  const gun = mass ? sync.gunMs : null;
  const stage = openStage(race, clock, payload || latestNotice || shownPayload);
  const storedPodium = Array.isArray(race.results?.podium) && race.results.podium.length > 0;
  const timingTop = !!(model.over && model.top?.length);
  let extra = null;
  if (stage === "upcoming") extra = upcomingDetails(race);
  else if (stage === "finished" && (storedPodium || !timingTop)) extra = seededFinish(race);
  const sprintView = delayedSprintView({
    payload,
    snapshots: session?.buffer || [],
    delayMs: session?.delayMs || 0,
    now: Date.now(),
    qualification: payload?.qualification || [],
  });
  const showBracket = !!(sprintView.bracket?.columns?.length && race.sport === "xc" && /sprint/i.test(race.discipline || "") && !/team sprint/i.test(race.discipline || ""));
  document.body.classList.toggle("sprint-bracket", showBracket);
  renderRacePage(raceEl, {
    title: race.discipline,
    kicker: `${SPORT[race.sport]} · ${GENDER[race.gender]}`,
    venue: `${flag(race.country)} ${race.venue}`,
    when: raceCalendar(race).label,
    times: timesNode(displayRace(race, payload), "p"),
    team: stage === "finished" ? null : contenderNode(race),
    model,
    stage,
    extra,
    updatedAt: ageAt,
    delayMs: session?.delayMs || 0,
    delayOpen: !!session?.delayOpen,
    fineOpen: !!session?.fineOpen,
    syncMode: sync.mode,
    appClock: sync.appClock,
    appGun: sync.gunMs,
    heats: sync.heats,
    heatId: sync.heatId,
    tvNote: session?.tvNote || "",
    tvTone: session?.tvTone || "",
    tvClock: session?.tvClock || "",
    resultsOpen: !!session?.resultsOpen,
    waiting: stage === "live" && !payload && !shown && race.sport !== "freeski",
    gunMs: gun,
    clockSync: mass && gun != null,
    clockOpen: !!session?.clockOpen,
    clockText: sync.appClock,
    bracket: showBracket ? sprintView.bracket : null,
    qualification: showBracket ? sprintView.qualification : [],
  }, {
    onBack: () => { location.hash = ""; },
    liveHref: ccLiveHref(session?.shown?.payload?.timingCodex) || timingWindow(race, clock)?.href || liveHref(race),
    resultsHref: stage === "finished" ? (fisUrl(race) || "") : "",
    onSync: (at) => syncAt(race.id, at),
    onNudge: (delta) => adjustDelay(race.id, nudgeDelay(session?.delayMs || 0, delta)),
    onSetDelay: (ms) => adjustDelay(race.id, nudgeDelay(0, ms)),
    onLive: () => adjustDelay(race.id, 0),
    onSyncClock: (text) => (sync.mode === "heats" ? syncHeatClock(race.id, text) : syncRaceClock(race.id, text)),
    onPickHeat: (heatId) => pickHeat(race.id, heatId),
    onHeatStart: () => syncHeatNow(race.id),
    onFineToggle: (open) => { if (session) session.fineOpen = open; },
    onToggleResults: () => {
      if (!session) return;
      session.resultsOpen = !session.resultsOpen;
      paintRace(race);
    },
    onToggleDelay: () => {
      if (!session) return;
      session.delayOpen = !session.delayOpen;
      session.focusDelay = session.delayOpen;
      paintRace(race);
    },
    onToggleClock: () => {
      if (!session) return;
      session.clockOpen = !session.clockOpen;
      paintRace(race);
    },
    onClock: (elapsedMs) => syncClock(race.id, elapsedMs),
    onClockNudge: (delta) => {
      const start = massGun(session, race);
      const next = Math.max(0, elapsedAt(Date.now(), start, session?.delayMs || 0) + delta);
      syncClock(race.id, next);
    },
  });
  if (session?.focusDelay) {
    session.focusDelay = false;
    const input = raceEl.querySelector(".tv-clock-input") || raceEl.querySelector(".delay-input");
    if (input) {
      input.focus();
      input.select();
    }
  } else {
    restoreDelayDraft(raceEl, draft);
  }
  if (raceEl.querySelector("[data-finish]")) void ensureFinish();
}

const TV_CLOCK_NOTES = {
  format: "Use 32:15 or 1:02:30.",
  unknown: "Start time is unknown.",
  "not-started": "The race has not started.",
  ahead: "That clock is ahead of live.",
  waiting: "Waiting for this heat.",
  missed: "No start time for this heat.",
};

function raceFor(session, id) {
  if (id) {
    const named = races.find((item) => item.id === id);
    if (named) return named;
  }
  if (session?.raceId) return races.find((item) => item.id === session.raceId) || null;
  return races.find((item) => liveCodex(item) === session?.codex) || null;
}

function selectedHeat(heats, session) {
  if (!heats.length) return null;
  if (session?.heatPicked && heats.some((heat) => heat.id === session.heatId)) {
    return heats.find((heat) => heat.id === session.heatId) || null;
  }
  return heats.find((heat) => heat.current) || heats[0];
}

function syncProps(race, session) {
  const payload = session?.payload || session?.shown?.payload || null;
  let mode = tvSyncKind(race, payload);
  const heats = mode === "heats" ? raceHeats(payload, race) : [];
  const heat = mode === "heats" ? selectedHeat(heats, session) : null;
  let gunMs = null;
  if (mode === "mass") {
    gunMs = raceGun(payload, race, { mass: true })?.at ?? null;
    if (gunMs == null) mode = "skier";
  } else if (heat) {
    gunMs = heatStartMs(heat, race, session?.heatLog)?.at ?? null;
  }
  const delayMs = session?.delayMs || 0;
  return {
    mode,
    heats,
    heatId: heat?.id || "",
    gunMs: Number.isFinite(gunMs) ? gunMs : null,
    appClock: Number.isFinite(gunMs) ? formatElapsed(elapsedAt(Date.now(), gunMs, delayMs)) : "",
    delayMs,
  };
}

function massGun(session, race) {
  return raceGun(session?.payload || session?.shown?.payload, race, { mass: true })?.at ?? null;
}

function currentHeat(id) {
  const session = liveSessions.get(id);
  const race = races.find((item) => item.id === id);
  if (!session || !race) return null;
  const payload = session.payload || session.shown?.payload || null;
  const heats = raceHeats(payload, race);
  const heat = selectedHeat(heats, session);
  return heat ? { session, race, heat, heats } : null;
}

function showTvNote(id, text, tone, clockText) {
  const session = liveSessions.get(id);
  if (!session) return;
  session.tvNote = text;
  session.tvTone = tone || "";
  if (clockText != null) session.tvClock = clockText;
  const race = races.find((item) => item.id === id);
  if (race) paintRace(race);
  paintLiveSlots(id);
}

function syncRaceClock(id, text) {
  const session = liveSessions.get(id);
  const race = races.find((item) => item.id === id);
  if (!session || !race) return;
  const typed = String(text ?? "");
  session.tvClock = typed;
  const tvMs = parseRaceClock(typed);
  if (tvMs == null) {
    showTvNote(id, TV_CLOCK_NOTES.format, "bad", typed);
    return;
  }
  const gunAt = massGun(session, race);
  if (gunAt == null) {
    showTvNote(id, TV_CLOCK_NOTES.unknown, "bad", typed);
    return;
  }
  const synced = syncDelayFromClock(Date.now(), gunAt, tvMs);
  if (!synced.ok) {
    showTvNote(id, TV_CLOCK_NOTES[synced.reason] || TV_CLOCK_NOTES.unknown, "bad", typed);
    return;
  }
  adjustDelay(id, synced.delayMs, { text: `Delay ${formatTvDelay(synced.delayMs)}`, tone: "ok" });
}

function syncClock(id, elapsedMs) {
  const session = liveSessions.get(id);
  const race = races.find((item) => item.id === id);
  if (!session || !race) return;
  const delay = delayFromClock(Date.now(), massGun(session, race), elapsedMs);
  if (delay == null) return;
  adjustDelay(id, delay);
}

function pickHeat(id, heatId) {
  const session = liveSessions.get(id);
  const race = races.find((item) => item.id === id);
  if (!session || !race) return;
  session.heatPicked = true;
  session.heatId = heatId;
  if (session.heatArm && session.heatArm.id !== heatId) session.heatArm = null;
  session.tvClock = "";
  session.tvNote = "";
  session.tvTone = "";
  paintLiveSlots(id);
  paintRace(race);
}

function applyHeatResult(id, result, clockText) {
  if (!result?.ok) {
    showTvNote(id, TV_CLOCK_NOTES[result?.reason] || TV_CLOCK_NOTES.unknown, "bad", clockText);
    return;
  }
  const session = liveSessions.get(id);
  if (session) session.heatArm = null;
  adjustDelay(id, result.delayMs, {
    text: result.partial ? "Delay may be short." : `Delay ${formatTvDelay(result.delayMs)}`,
    tone: "ok",
  });
}

function syncHeatNow(id) {
  const found = currentHeat(id);
  if (!found) return;
  const { session, race, heat } = found;
  const start = heatStartMs(heat, race, session.heatLog);
  const now = Date.now();
  const result = syncHeatTap({ now, start, done: heat.done });
  if (result.reason === "waiting") {
    session.heatArm = { id: heat.id, tapAt: now };
    showTvNote(id, TV_CLOCK_NOTES.waiting, "", session.tvClock || "");
    return;
  }
  applyHeatResult(id, result);
}

function syncHeatClock(id, text) {
  const found = currentHeat(id);
  if (!found) return;
  const { session, race, heat } = found;
  const typed = String(text ?? "");
  session.tvClock = typed;
  const tvMs = parseRaceClock(typed);
  if (tvMs == null) {
    showTvNote(id, TV_CLOCK_NOTES.format, "bad", typed);
    return;
  }
  const start = heatStartMs(heat, race, session.heatLog);
  if (!start) {
    showTvNote(id, heat.done ? TV_CLOCK_NOTES.missed : TV_CLOCK_NOTES.waiting, "bad", typed);
    return;
  }
  applyHeatResult(id, syncDelayFromClock(Date.now(), start.at, tvMs), typed);
}

function settleHeatArm(id) {
  const session = liveSessions.get(id);
  const arm = session?.heatArm;
  if (!arm) return;
  const found = currentHeat(id);
  const heat = found?.heats.find((item) => item.id === arm.id);
  if (!found || !heat) return;
  const start = heatStartMs(heat, found.race, session.heatLog);
  const result = syncHeatTap({ now: arm.tapAt, start, done: heat.done });
  if (result.reason === "waiting") return;
  applyHeatResult(id, result);
}

function armRace(race) {
  const session = liveSessions.get(race.id);
  if (!session) return;
  clearTimeout(session.timer);
  session.timer = null;
  const timing = timingWindow(race, clock);
  const delay = pollDelay(session.status, {
    hidden: document.hidden,
    pulsing: timing?.pulsing,
    error: session.error,
  });
  if (delay == null) return;
  session.timer = setTimeout(() => { void pollRace(race); }, delay);
}

function ccLiveHref(codex) {
  const match = /^cc(\d{4})$/i.exec(String(codex || ""));
  if (!match) return "";
  return `https://live.fis-ski.com/cc-${match[1]}/results-pda.htm`;
}

function ccXmlFromText(text) {
  const trimmed = String(text || "").trim();
  if (trimmed.startsWith("{")) {
    try {
      const json = JSON.parse(trimmed);
      const body = typeof json.contents === "string" ? json.contents : json.body;
      if (typeof body === "string" && body.includes("<lt>") && body.includes("</lt>")) return body;
    } catch {
      /* not a proxy envelope */
    }
  }
  if (trimmed.includes("<lt>") && trimmed.includes("</lt>")) return trimmed;
  return "";
}

/** Stop one attempt without cancelling the poll, unless the page already aborted it. */
async function fetchTextLimited(url, signal, ms) {
  const attempt = new AbortController();
  const timer = setTimeout(() => attempt.abort(), ms);
  const stop = () => attempt.abort();
  signal?.addEventListener("abort", stop);
  try {
    const response = await fetch(url, { cache: "no-store", signal: attempt.signal });
    if (!response.ok) return "";
    return await response.text();
  } catch (err) {
    if (signal?.aborted) throw err;
    return "";
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}

async function fetchCcXml(direct, signal) {
  for (const url of timingProxyUrls(direct)) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const xml = ccXmlFromText(await fetchTextLimited(url, signal, TIMING_PROXY_TIMEOUT_MS));
    if (xml) return xml;
  }
  return "";
}

async function pollRace(race) {
  const session = liveSessions.get(race.id);
  if (!session?.codex) return;
  clearTimeout(session.timer);
  session.timer = null;
  session.abort?.abort();
  const abort = new AbortController();
  session.abort = abort;
  try {
    const xmlUrl = timingXmlUrl(session.codex);
    const ccUrl = ccTimingUrl(session.codex);
    const qualCode = Number.isInteger(race.qualCodex)
      ? `cc${String(race.qualCodex).padStart(4, "0")}`
      : "";
    const qualUrl = qualCode ? ccTimingUrl(qualCode) : "";
    const [relay, xmlText, ccXml, qualXml] = await Promise.all([
      fetchTextLimited(relayUrl(session.codex, { top: 40, next: 40 }), abort.signal, TIMING_PROXY_TIMEOUT_MS)
        .then((text) => {
          let data = null;
          try { data = JSON.parse(text); } catch { data = null; }
          return { response: data ? { ok: livePayloadOk(data, session.codex) } : null, data };
        })
        .catch((err) => {
          if (err?.name === "AbortError" || abort.signal.aborted) throw err;
          return { response: null, data: null };
        }),
      xmlUrl ? fetchCcXml(xmlUrl, abort.signal) : Promise.resolve(""),
      ccUrl ? fetchCcXml(ccUrl, abort.signal) : Promise.resolve(""),
      qualUrl ? fetchCcXml(qualUrl, abort.signal) : Promise.resolve(""),
    ]);
    if (abort.signal.aborted || liveSessions.get(race.id) !== session) return;
    const at = Date.now();
    const relayOk = !!(relay.response?.ok && livePayloadOk(relay.data, session.codex));
    const qualPayload = qualXml ? ccLivePayload(qualXml, session.codex) : null;
    if (qualPayload) qualPayload.timingCodex = qualCode;
    const ccParsed = ccXml ? ccLivePayload(ccXml, session.codex) : null;
    const ccFile = (ccUrl || qualUrl) ? chooseCcLive(ccParsed, qualPayload) : null;
    const alpineFile = !ccFile && xmlText ? alpineLivePayload(xmlText, session.codex) : null;
    const chosen = chooseTimingPayload(relayOk, relay.data, ccFile || alpineFile);
    const data = chosen ? applyRaceNotice(chosen, race) : null;
    const heatRows = ccParsed?.heats?.length ? ccParsed.heats : (data?.heats || []);
    if (data && ccParsed?.heats?.length && data.phase !== "Qualification") data.heats = ccParsed.heats;
    if (data && ccParsed?.bracket && data.phase !== "Qualification") data.bracket = ccParsed.bracket;
    const qualBoard = qualXml ? qualificationFromXml(qualXml) : [];
    if (data && qualBoard.length) data.qualification = qualBoard;
    if (qualPayload && qualBoard.length) qualPayload.qualification = qualBoard;
    session.heatLog = observeHeatStarts(session.heatLog || emptyHeatLog(), heatRows, at);
    if (livePayloadOk(data, session.codex)) {
      session.error = null;
      session.status = data.status;
      session.payload = data;
      session.starts = observeStarts(session.starts, data, at);
      session.marks = observeMarks(session.marks, data, at);
      const field = xmlText ? parseTimingXml(xmlText) : null;
      if (field) session.field = field;
      const interval = parseStartInterval(data.message) || parseStartInterval(field?.message);
      if (interval) {
        session.marks = { ...session.marks, intervalMs: interval };
        writeStoredInterval(session.codex, interval);
      } else if (!session.marks?.intervalMs) {
        const saved = readStoredInterval(session.codex);
        if (saved) session.marks = { ...session.marks, intervalMs: saved };
      }
      const cutoff = at - TV_DELAY_MAX_MS;
      session.buffer = session.buffer.filter((snap) => snap.at >= cutoff);
      session.buffer.push({ at, payload: data, field: field || session.field || null });
    } else {
      session.error = "http";
    }
    publishRace(session, at);
    settleHeatArm(race.id);
    paintRace(race);
    paintBadge(race);
    paintNoticeTimes(race);
    armRace(race);
  } catch (err) {
    if (err?.name === "AbortError" || abort.signal.aborted) return;
    if (liveSessions.get(race.id) !== session) return;
    session.error = "http";
    paintRace(race);
    armRace(race);
  } finally {
    if (session.abort === abort) session.abort = null;
  }
}

function openFeed(race) {
  if (!race) return null;
  let session = liveSessions.get(race.id);
  if (!session) {
    const codex = liveCodex(race);
    const cached = readRaceCache(race.id);
    session = {
      raceId: race.id,
      codex,
      timer: null,
      abort: null,
      payload: cached?.payload || null,
      field: cached?.field || null,
      buffer: [],
      cached,
      shown: cached ? { ...cached, fromCache: true } : null,
      view: cached?.payload || null,
      viewAt: cached?.at ?? null,
      delayMs: codex ? readStoredDelay(codex) : 0,
      starts: emptyStartLog(),
      marks: emptyMarks(),
      heatLog: emptyHeatLog(),
      heatId: "",
      heatPicked: false,
      heatArm: null,
      fineOpen: false,
      status: cached?.payload?.status || null,
      error: null,
      expanded: false,
      delayOpen: false,
      resultsOpen: false,
      syncNote: "",
      openedAt: Date.now(),
    };
    liveSessions.set(race.id, session);
    if (codex) void pollRace(race);
  } else if (session.codex && !session.timer && !session.abort && session.status !== "finished") {
    void pollRace(race);
  }
  return session;
}

function refreshOpenRace() {
  const race = findRace(location.hash, races);
  if (!race) return;
  const session = liveSessions.get(race.id);
  if (!session) return;
  const before = session.shown?.at;
  const beforeCache = session.shown?.fromCache;
  publishRace(session, Date.now());
  if (session.shown?.at !== before || session.shown?.fromCache !== beforeCache) paintRace(race);
  else {
    const age = raceEl?.querySelector(".age[data-at]");
    if (age) age.textContent = ageLabel(Number(age.dataset.at), Date.now());
    paintRunningClocks();
  }
}

function paintRunningClocks() {
  const now = Date.now();
  for (const node of document.querySelectorAll(".race-clock[data-gun], .app-clock-read[data-gun]")) {
    const read = node.classList.contains("app-clock-read") ? node : node.querySelector(".race-clock-read");
    if (!read) continue;
    if (!node.classList.contains("app-clock-read") && node.querySelector(".clock-input:focus")) continue;
    const gunMs = Number(node.dataset.gun);
    const delay = Number(node.dataset.delay) || 0;
    if (!Number.isFinite(gunMs)) continue;
    read.textContent = formatElapsed(elapsedAt(now, gunMs, delay));
  }
}

let routedId = "";

function applyRoute() {
  const race = findRace(location.hash, races);
  document.body.classList.toggle("on-race", !!race);
  if (!race) document.body.classList.remove("sprint-bracket");
  if (!race || !raceEl) {
    if (raceEl) {
      raceEl.hidden = true;
      raceEl.replaceChildren();
    }
    routedId = "";
    void ensureFinish();
    return;
  }
  raceEl.hidden = false;
  openFeed(race);
  paintRace(race);
  void ensureFinish();
  if (routedId !== race.id) window.scrollTo(0, 0);
  routedId = race.id;
}

function renderHero(race, now) {
  heroEl.replaceChildren();
  if (!race) {
    heroEl.append(el("p", "empty", "No upcoming races in this view."));
    return;
  }
  const status = phase(race, now);
  const payload = sessionPayload(race);
  const finished = isFinished(race, now) && payload?.status !== "canceled" && payload?.status !== "postponed";
  const classes = ["hero"];
  if (payload?.status === "canceled") classes.push("canceled");
  else if (payload?.status === "postponed") classes.push("postponed");
  else if (status === "live") classes.push("live");
  if (contendersByCountry(race).length) classes.push("featured");
  const timing = !finished && timingWindow(race, now, payload);
  if (timing) {
    const card = el("a", `${classes.join(" ")} race-open`);
    card.href = `#${raceSlug(race, races)}`;
    const lead = payload?.status === "canceled" ? "Canceled" : payload?.status === "postponed" ? "Delayed" : "Live";
    const bits = [lead, SPORT[race.sport], GENDER[race.gender]];
    card.append(el("p", "kicker", bits.join(" · ")));
    card.append(el("h2", "", race.discipline));
    card.append(el("p", "venue", `${flag(race.country)} ${race.venue}, ${COUNTRY[race.country] || race.country}`));
    card.append(el("p", "when", raceCalendar(race).label));
    card.append(timesNode(displayRace(race, payload), "p"));
    const watching = contenderNode(race);
    if (watching) card.append(watching);
    openFeed(race);
    const badge = el("p", `live-badge${payload?.status === "canceled" ? " canceled" : payload?.status === "postponed" ? " postponed" : ""}`);
    badge.dataset.badge = race.id;
    const dot = el("span", "dot");
    dot.setAttribute("aria-hidden", "true");
    badge.append(dot, document.createTextNode(` ${badgeText(payload)}`));
    card.append(badge);
    heroEl.append(card);
    return;
  }
  const card = el("article", classes.join(" "));
  const bits = [SPORT[race.sport], GENDER[race.gender]];
  if (status === "live") bits.unshift("Live");
  card.append(el("p", "kicker", bits.join(" · ")));
  card.append(el("h2", "", race.discipline));
  card.append(el("p", "venue", `${flag(race.country)} ${race.venue}, ${COUNTRY[race.country] || race.country}`));
  card.append(el("p", "when", raceCalendar(race).label));
  card.append(timesNode(race, "p"));
  const watching = contenderNode(race);
  if (watching) card.append(watching);
  card.append(statusNode(race, now));
  if (finished) card.append(finishSlot(race));
  if (!finished && liveCodex(race) && liveTiming(race, now)) card.append(liveSlot(race));
  const action = finished ? resultsLink(race) : liveLink(race, now);
  if (action) card.append(action);
  if (race.note) {
    const tags = el("div", "tags");
    for (const note of race.note.split(" · ")) tags.append(el("span", "tag", note));
    card.append(tags);
  }
  card.append(watchNode(race));
  card.append(calendarActions(race));
  heroEl.append(card);
}

function raceRow(race, now) {
  const featured = contendersByCountry(race).length ? " featured" : "";
  const row = el("article", `race${featured}`);
  row.dataset.race = race.id;
  const day = el("div");
  const calendar = raceCalendar(race);
  day.append(el("div", "day", calendar.day));
  day.append(el("div", "dow", calendar.dow));
  const body = el("div");
  const what = SHORT[race.discipline] || race.discipline;
  body.append(el("div", "what", `${what} · ${GENDER[race.gender]}`));
  body.append(el("div", "meta", `${flag(race.country)} ${race.venue}${race.note ? " · " + race.note : ""}`));
  const clockLine = el("div", "clock");
  appendClocks(clockLine, race, " · ");
  body.append(clockLine);
  const watching = contenderNode(race);
  if (watching) body.append(watching);
  if (isFinished(race, now)) {
    body.append(el("div", "finished", "Finished"));
    const podium = podiumNode(race);
    if (podium) body.append(podium);
    const results = resultsLink(race);
    if (results) body.append(results);
  } else if (liveCodex(race) && timingWindow(race, now)) {
    openFeed(race);
    const payload = sessionPayload(race);
    const link = el("a", `live-badge small${payload?.status === "canceled" ? " canceled" : payload?.status === "postponed" ? " postponed" : ""}`);
    link.href = `#${raceSlug(race, races)}`;
    link.dataset.badge = race.id;
    const dot = el("span", "dot");
    dot.setAttribute("aria-hidden", "true");
    link.append(dot, document.createTextNode(` ${badgeText(payload)}`));
    body.append(link);
  } else {
    const live = liveLink(race, now);
    if (live) body.append(live);
  }
  body.append(calendarActions(race));
  row.append(day, body);
  return row;
}

function renderLiveStrip(hero, now) {
  liveStrip.replaceChildren();
  for (const race of races) {
    if (!matches(race, filters) || race === hero) continue;
    if (phase(race, now) !== "past" || !timingWindow(race, now)) continue;
    const card = el("article", "live-card");
    const who = `${GENDER[race.gender]} ${race.discipline}`;
    const link = el("a", "race-open", `${who} · ${race.venue}`);
    link.href = `#${raceSlug(race, races)}`;
    card.append(link);
    if (liveCodex(race)) {
      openFeed(race);
      const badge = el("a", "live-badge small");
      badge.href = link.href;
      badge.dataset.badge = race.id;
      badge.textContent = badgeText(sessionPayload(race));
      card.append(badge);
    } else {
      card.append(liveLink(race, now));
    }
    liveStrip.append(card);
  }
}

function renderUpcoming(list) {
  upcomingEl.replaceChildren();
  for (const group of groupUpcoming(list, clock)) {
    const box = el("section", "group");
    box.append(el("h3", "", group.title));
    for (const race of group.races) box.append(raceRow(race, clock));
    upcomingEl.append(box);
  }
}

function renderPast(list) {
  pastEl.replaceChildren();
  pastToggle.textContent = showPast ? "Hide past results" : `Past results${list.length ? ` (${list.length})` : ""}`;
  pastToggle.setAttribute("aria-expanded", String(showPast));
  pastEl.hidden = !showPast;
  if (!showPast) return;
  if (!list.length) {
    pastEl.append(el("p", "empty", "Nothing has been run in this view yet."));
    return;
  }
  if (viewMode === "program") {
    const board = el("div", "program");
    for (const race of list) {
      board.append(programRow(race, {
        href: `#${raceSlug(race, races)}`,
        timeZone: viewerTimeZone(),
      }));
    }
    pastEl.append(board);
    return;
  }
  for (const race of list) {
    const featured = contendersByCountry(race).length ? " featured" : "";
    const card = el("article", `past-card${featured}`);
    card.append(el("h3", "", `${race.discipline} · ${GENDER[race.gender]}`));
    card.append(el("p", "", `${flag(race.country)} ${race.venue} · ${raceCalendar(race).label}`));
    const watching = contenderNode(race);
    if (watching) card.append(watching);
    const podium = race.results?.podium || [];
    if (!podium.length) {
      card.append(el("p", "", "Podium not posted yet"));
    } else {
      const ol = el("ol", "podium");
      for (const row of podium) {
        const li = el("li");
        li.append(el("b", "", String(row.place)));
        li.append(el("span", "", row.name));
        li.append(el("span", "", `${flag(row.country)} ${row.country}`));
        ol.append(li);
      }
      card.append(ol);
    }
    const results = resultsLink(race);
    if (results) card.append(results);
    card.append(calendarActions(race));
    pastEl.append(card);
  }
}

function viewSignature() {
  const hero = nextRace(races, clock, filters);
  return [
    JSON.stringify(filters),
    showPast,
    hero?.id || "",
    hero ? phase(hero, clock) : "none",
    pastRaces(races, clock, filters).length,
    zoneHeading(clock),
    localDate(clock),
    races.map((race) => {
      const timing = timingWindow(race, clock);
      const mark = isFinished(race, clock) ? "f" : "";
      if (!timing) return mark && `${race.id}${mark}`;
      return `${race.id}${mark}${timing.pulsing ? "*" : ""}`;
    }).filter(Boolean).join(","),
  ].join("|");
}

function paintZone() {
  const label = zoneHeading(clock);
  for (const node of document.querySelectorAll(".tz-name")) node.textContent = label;
}

function paintViewSwitch() {
  if (!viewSwitch) return;
  for (const button of viewSwitch.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.view === viewMode));
  }
}

function renderProgram() {
  renderProgramList(programEl, programRaces(races, clock, filters), {
    timeZone: viewerTimeZone(),
    hrefFor: (race) => `#${raceSlug(race, races)}`,
    stateFor: (race) => programState(race, clock),
  });
}

function render() {
  paintZone();
  paintChips();
  paintViewSwitch();
  const detail = viewMode === "detail";
  programEl.hidden = detail;
  heroEl.hidden = !detail;
  liveStrip.hidden = !detail;
  upcomingEl.hidden = !detail;
  if (detail) {
    programEl.replaceChildren();
    const hero = nextRace(races, clock, filters);
    renderHero(hero, clock);
    renderLiveStrip(hero, clock);
    renderUpcoming(upcomingRaces(races, clock, filters));
  } else {
    heroEl.replaceChildren();
    liveStrip.replaceChildren();
    upcomingEl.replaceChildren();
    renderProgram();
  }
  renderPast(pastRaces(races, clock, filters));
  signature = viewSignature();
  ensureLive();
  applyRoute();
}

function tick() {
  const hero = nextRace(races, clock, filters);
  refreshOpenRace();
  paintRunningClocks();
  refreshLiveViews();
  if (viewSignature() !== signature) {
    render();
    refreshAgo();
    return;
  }
  const node = heroEl.querySelector(".countdown");
  if (node && hero) {
    const text = headingText(hero, clock);
    node.textContent = text;
    node.className = text.length > 18 ? "countdown long" : "countdown";
  }
  refreshAgo();
}

function toggleFilter(key) {
  if (!Object.hasOwn(filters, key)) return;
  filters = { ...filters, [key]: !filters[key] };
  save("ski-filters", JSON.stringify(filters));
  render();
}

function currentTime() {
  const raw = new URLSearchParams(location.search).get("asof");
  if (!raw) return new Date();
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return new Date();
  preview.hidden = false;
  const stamp = parsed.toISOString().replace(".000", "");
  preview.textContent = `Previewing the schedule as of ${stamp} (${formatClock(parsed)}).`;
  return parsed;
}

document.querySelector("main").addEventListener("click", (event) => {
  const filter = event.target.closest?.("[data-filter]");
  if (filter && (sportBox.contains(filter) || genderBox.contains(filter))) {
    toggleFilter(filter.dataset.filter);
    return;
  }
  const button = event.target.closest?.("[data-ics]");
  if (!button) return;
  const race = races.find((item) => item.id === button.dataset.ics);
  if (race) downloadIcs(race);
});

viewSwitch?.addEventListener("click", (event) => {
  const button = event.target.closest?.("[data-view]");
  if (!button || !viewSwitch.contains(button)) return;
  const next = button.dataset.view === "detail" ? "detail" : "program";
  if (next === viewMode) return;
  viewMode = next;
  save(VIEW_KEY, viewMode);
  render();
});

pastToggle.addEventListener("click", () => {
  showPast = !showPast;
  save("ski-past", showPast ? "1" : "0");
  render();
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    for (const session of liveSessions.values()) {
      clearTimeout(session.timer);
      session.timer = null;
      session.abort?.abort();
      session.abort = null;
    }
    return;
  }
  if (!new URLSearchParams(location.search).get("asof")) clock = new Date();
  render();
});

function setupInstall() {
  const hint = document.querySelector("#install-hint");
  const copy = document.querySelector("#install-copy");
  const go = document.querySelector("#install-go");
  const dismiss = document.querySelector("#install-dismiss");
  if (!hint || !copy || !go || !dismiss) return;

  const standalone = standaloneDisplay({
    navigatorStandalone: navigator.standalone === true,
    displayMode: window.matchMedia?.("(display-mode: standalone)")?.matches ? "standalone" : "",
  });
  if (standalone) return;

  const apple = iosSafari(navigator.userAgent, {
    platform: navigator.platform,
    maxTouchPoints: navigator.maxTouchPoints || 0,
  });
  const ios = iosHintVisible({
    ua: navigator.userAgent,
    platform: navigator.platform,
    maxTouchPoints: navigator.maxTouchPoints || 0,
    standalone: false,
    dismissed: stored(IOS_DISMISS_KEY, ["0", "1"], "0") === "1",
  });
  if (ios) {
    copy.textContent = IOS_INSTALL_COPY;
    go.hidden = true;
    hint.hidden = false;
  }

  let deferred = null;
  window.addEventListener("beforeinstallprompt", (event) => {
    if (apple) return;
    event.preventDefault();
    deferred = event;
    copy.textContent = "Install the app on this device.";
    go.hidden = false;
    hint.hidden = false;
  });
  go.addEventListener("click", async () => {
    if (!deferred) return;
    deferred.prompt();
    try {
      await deferred.userChoice;
    } catch {
      /* the browser closed the prompt */
    }
    deferred = null;
    hint.hidden = true;
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    hint.hidden = true;
  });
  dismiss.addEventListener("click", () => {
    if (ios) save(IOS_DISMISS_KEY, "1");
    hint.hidden = true;
  });
}

window.addEventListener("hashchange", () => applyRoute());

setupInstall();

const response = await fetch("./races.json", { cache: "no-cache" });
const payload = await response.json();
races = payload.races;
clock = currentTime();
render();
setInterval(() => {
  if (!new URLSearchParams(location.search).get("asof")) clock = new Date();
  tick();
}, 1000);

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js", { scope: "./", updateViaCache: "none" }).catch(() => {});
}
