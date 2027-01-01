/** Race page DOM. The view model comes from racemodel.js. */

import { nationFlag } from "./live.js";
import { formatTvDelay, parseElapsed, parseTvDelayInput, TV_DELAY_MAX_MS } from "./live.js";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function who(nation, name) {
  return [nationFlag(nation), nation, name].filter(Boolean).join(" ");
}

/** Visible label for the timestamp a per-skier tap actually uses. */
export function syncActionLabel(kind) {
  return kind === "finish" ? "Finished" : "Started";
}

function syncControl(name, at, onSync, kind) {
  if (!Number.isFinite(at) || !onSync) return null;
  const label = syncActionLabel(kind);
  const button = el("button", "sync", label);
  button.type = "button";
  const verb = kind === "finish" ? "finished" : "started";
  button.setAttribute("aria-label", name ? `${name} ${verb} on TV` : `${label} on TV`);
  button.addEventListener("click", () => onSync(at));
  return button;
}

const DELAY_STEPS = [
  ["-5m", -300_000, "Subtract 5 minutes from the TV delay"],
  ["-1m", -60_000, "Subtract 1 minute from the TV delay"],
  ["+1m", 60_000, "Add 1 minute to the TV delay"],
  ["+5m", 300_000, "Add 5 minutes to the TV delay"],
  ["-5s", -5_000, "Subtract 5 seconds from the TV delay"],
  ["+5s", 5_000, "Add 5 seconds to the TV delay"],
];

function delayEditor({ delayMs, onNudge, onSet, onLive }) {
  const box = el("div", "delay-editor");
  const current = Math.max(0, Number(delayMs) || 0);
  box.append(el("p", "sync-kicker", "Delay"));
  const input = el("input", "delay-input");
  input.type = "text";
  input.inputMode = "text";
  input.enterKeyHint = "done";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("aria-label", "TV delay as minutes, mm:ss, or h:mm:ss");
  input.value = formatTvDelay(current);
  let sent = false;
  const commit = () => {
    if (sent) return;
    const ms = parseTvDelayInput(input.value);
    if (ms == null) {
      input.value = formatTvDelay(current);
      return;
    }
    if (ms === current) {
      input.value = formatTvDelay(current);
      return;
    }
    sent = true;
    input.dataset.committed = "1";
    onSet?.(ms);
  };
  input.addEventListener("change", commit);
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    commit();
  });
  box.append(input);

  const actionsRow = el("div", "tv-actions");
  for (const [label, delta, aria] of DELAY_STEPS) {
    const button = el("button", "", label);
    button.type = "button";
    button.setAttribute("aria-label", aria);
    if (delta < 0) button.disabled = current <= 0;
    else button.disabled = current >= TV_DELAY_MAX_MS;
    button.addEventListener("click", () => onNudge?.(delta));
    actionsRow.append(button);
  }
  const live = el("button", "live-reset", "Live");
  live.type = "button";
  live.setAttribute("aria-label", "Clear the TV delay and show live timing");
  live.disabled = current <= 0;
  live.addEventListener("click", () => onLive?.());
  actionsRow.append(live);
  box.append(actionsRow);
  return box;
}

function clockMatch({ appClock, gunMs, delayMs, clockText, placeholder, onSyncClock }) {
  const row = el("div", "clock-match");
  const app = el("div", "clock-read");
  app.append(el("p", "sync-kicker", "App"));
  const read = el("span", "app-clock-read", appClock || "0:00");
  if (Number.isFinite(gunMs)) {
    read.dataset.gun = String(gunMs);
    read.dataset.delay = String(Math.max(0, Number(delayMs) || 0));
  }
  app.append(read);
  const field = el("label", "clock-field");
  field.append(el("span", "sync-kicker", "TV"));
  const clock = el("input", "tv-clock-input");
  clock.type = "text";
  clock.inputMode = "numeric";
  clock.enterKeyHint = "go";
  clock.autocomplete = "off";
  clock.spellcheck = false;
  clock.placeholder = placeholder || "32:15";
  clock.setAttribute("aria-label", "Race clock on TV");
  clock.value = clockText || "";
  field.append(clock);
  const syncButton = el("button", "sync-go", "Sync");
  syncButton.type = "button";
  syncButton.setAttribute("aria-label", "Sync the delay to the TV race clock");
  const submitClock = () => {
    clock.dataset.committed = "1";
    onSyncClock?.(clock.value);
  };
  syncButton.addEventListener("click", submitClock);
  clock.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    submitClock();
  });
  row.append(app, field, syncButton);
  return row;
}

function heatPicker({ heats, heatId, onPickHeat }) {
  const group = el("div", "heat-picks");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Heat");
  for (const heat of heats) {
    const button = el("button", heat.current ? "heat-chip current" : "heat-chip", heat.label);
    button.type = "button";
    button.setAttribute("aria-pressed", String(heat.id === heatId));
    button.addEventListener("click", () => onPickHeat?.(heat.id));
    group.append(button);
  }
  return group;
}

/**
 * TV delay.
 * Mass start: type the race clock on TV.
 * Heats: pick the heat and tap Started now. A known start also matches that clock.
 * Everyone else: the delay itself, with Started or Finished on each skier.
 * Nudges stay behind Adjust except when the delay is the whole control.
 */
export function tvDelayControls({
  delayMs = 0,
  mode = "skier",
  appClock = "",
  gunMs = null,
  heats = [],
  heatId = "",
  onNudge,
  onSet,
  onLive,
  onSyncClock,
  onPickHeat,
  onHeatStart,
  onFineToggle,
  fineOpen = false,
  note = "",
  noteTone = "",
  clockText = "",
  skierCue = "both",
} = {}) {
  const wrap = el("div", "tv-delay-controls");
  const editor = () => delayEditor({ delayMs, onNudge, onSet, onLive });
  const cueText = mode === "mass"
    ? "Match the race clock."
    : (mode === "skier"
      ? (skierCue === "start" ? "Tap Started on TV." : "Tap Started or Finished on TV.")
      : "");

  if (mode === "heats" && heats.length) {
    wrap.append(el("p", "sync-kicker", "Heat"));
    wrap.append(heatPicker({ heats, heatId, onPickHeat }));
    const started = el("button", "started-now", "Started now");
    started.type = "button";
    const picked = heats.find((heat) => heat.id === heatId);
    started.setAttribute("aria-label", picked ? `${picked.label} started on TV now` : "This heat started on TV now");
    started.addEventListener("click", () => onHeatStart?.());
    wrap.append(started);
    if (appClock) {
      wrap.append(clockMatch({
        appClock,
        gunMs,
        delayMs,
        clockText,
        placeholder: "01:12",
        onSyncClock,
      }));
    }
  } else if (mode === "mass") {
    wrap.append(clockMatch({
      appClock,
      gunMs,
      delayMs,
      clockText,
      placeholder: "32:15",
      onSyncClock,
    }));
  }

  const line = note || cueText;
  if (line) {
    wrap.append(el("p", noteTone ? `delay-hint ${noteTone}` : "sync-cue", line));
  }

  if (mode === "skier" || mode === "manual") {
    wrap.append(editor());
  } else {
    const fine = el("details", "delay-fine");
    if (fineOpen) fine.open = true;
    const summary = el("summary", "", `Adjust · ${formatTvDelay(delayMs)}`);
    fine.append(summary);
    fine.append(editor());
    fine.addEventListener("toggle", () => onFineToggle?.(fine.open));
    wrap.append(fine);
  }
  return wrap;
}

function statusBar(view) {
  if (!view.model?.status?.text && !view.model?.age) return null;
  const bar = el("section", "status-bar");
  bar.append(el("p", "status-line", view.model.status?.text || ""));
  if (!view.model?.held) {
    const track = el("div", "progress");
    track.setAttribute("role", "progressbar");
    const pct = Math.round((view.model.status?.progress || 0) * 100);
    track.setAttribute("aria-valuenow", String(pct));
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", "100");
    const fill = el("span");
    fill.style.width = `${pct}%`;
    track.append(fill);
    bar.append(track);
  }
  const meta = el("p", "status-meta");
  if (view.model.status?.dnf) meta.append(el("span", "", view.model.status.dnf));
  if (view.model.age) {
    const age = el("span", "age", view.model.age);
    if (view.updatedAt) age.dataset.at = String(view.updatedAt);
    meta.append(age);
  }
  bar.append(meta);
  return bar;
}

export function renderRacePage(root, view, actions) {
  root.replaceChildren();
  const page = el("article", "race-page");
  page.setAttribute("aria-label", view.title || "Race");

  const back = el("a", "back", "Races");
  back.href = "#races";
  back.addEventListener("click", (event) => {
    event.preventDefault();
    actions.onBack();
  });
  page.append(back);

  const head = el("header", "race-head");
  if (view.kicker) head.append(el("p", "kicker", view.kicker));
  head.append(el("h1", "", view.title || ""));
  if (view.venue) head.append(el("p", "venue", view.venue));
  if (view.when) head.append(el("p", "when", view.when));
  if (view.times) head.append(view.times);
  if (view.team) head.append(view.team);
  page.append(head);

  if (view.stage === "upcoming") {
    if (view.extra) page.append(view.extra);
    root.append(page);
    return;
  }

  if (view.stage === "finished") {
    const bar = statusBar(view);
    if (bar) page.append(bar);
    if (view.bracket?.columns?.length) page.append(sprintBracketBoard(view));
    else if (view.model?.top?.length && !view.extra) page.append(topBoard(view.model.top));
    else if (view.extra) page.append(view.extra);
    else if (view.podium?.length) page.append(podiumBoard(view.podium));
    else page.append(el("p", "quiet", "Results not posted."));
    if (actions.resultsHref) page.append(textLink(actions.resultsHref, "FIS results"));
    root.append(page);
    return;
  }

  if (view.waiting) {
    page.append(el("p", "quiet", "Waiting for the first timing update."));
    root.append(page);
    return;
  }

  if (view.judged) {
    page.append(el("p", "judged", "This is a judged event. Timing splits are not on the live feed."));
    if (actions.liveHref) page.append(textLink(actions.liveHref, "FIS live page"));
    root.append(page);
    return;
  }

  const bar = statusBar(view);
  if (bar) page.append(bar);

  if (view.model.held) {
    root.append(page);
    return;
  }

  const bracket = view.bracket?.columns?.length ? sprintBracketBoard(view) : null;
  if (bracket) page.append(bracket);
  else if (view.model.over && view.model.top?.length) page.append(topBoard(view.model.top));

  if (view.model.liveMass && view.gunMs != null) page.append(raceClock(view, actions));
  if (view.model.liveMass) page.append(orderBoard(view.model.order));

  if (!bracket && !view.model.over && !view.model.liveMass) {
  const course = el("section", "on-now");
  const courseTitle = el("p", "role");
  const dot = el("span", "dot");
  dot.setAttribute("aria-hidden", "true");
  courseTitle.append(dot, document.createTextNode(" On course"));
  course.append(courseTitle);
  if (!view.model.onCourse.length) {
    course.classList.add("clear");
    course.append(el("p", "quiet", view.model.status.text.startsWith("Finished") ? "Race over" : "Course is clear"));
  } else {
    for (const skier of view.model.onCourse) {
      const row = el("div", "on-skier");
      row.append(el("b", "bib", String(skier.bib)));
      const name = el("div", "on-name");
      name.append(el("p", "nm", who(skier.nation, skier.name)));
      if (skier.note) name.append(el("p", "note", skier.note));
      row.append(name);
      const sync = syncControl(`${skier.bib} ${skier.name}`, skier.syncAt, actions.onSync, skier.syncKind);
      if (sync) row.append(sync);
      course.append(row);
    }
  }
  page.append(course);
  }
  if (!bracket && view.model.recent?.length) page.append(passedSection("Finished", view.model.recent, actions));

  if (!bracket && !view.model.over && !view.model.liveMass && view.model.leader) {
    const leader = el("section", "leader-card");
    leader.append(el("p", "role", view.model.leader.note));
    const leadRow = el("div", "lead-row");
    leadRow.append(el("p", "lead-name", who(view.model.leader.nation, view.model.leader.name)));
    const leadSync = syncControl(view.model.leader.name, view.model.leader.syncAt, actions.onSync, view.model.leader.syncKind);
    if (leadSync) leadRow.append(leadSync);
    leader.append(leadRow);
    if (view.model.leader.time) leader.append(el("p", "lead-time", view.model.leader.time));
    page.append(leader);
  }

  if (!bracket && !view.model.over && !view.model.liveMass && view.model.last) {
    const last = el("section", "last-card");
    last.append(el("p", "role", "Last finisher"));
    const line = el("div", "last-line");
    line.append(el("span", "nm", who(view.model.last.nation, view.model.last.name)));
    if (view.model.last.time) line.append(el("span", "time", view.model.last.time));
    const lastSync = syncControl(view.model.last.name, view.model.last.syncAt, actions.onSync, view.model.last.syncKind);
    if (lastSync) line.append(lastSync);
    last.append(line);
    if (view.model.last.delta) last.append(el("p", `delta ${view.model.last.tone}`, view.model.last.delta));
    page.append(last);
  }

  if (!bracket && !view.model.over && !view.model.liveMass) {
  const coming = el("section", "coming");
  const comingCount = view.model.coming.length;
  coming.append(el("p", "role", comingCount ? `Still to come · ${comingCount}` : "Still to come"));
  if (!comingCount) {
    coming.append(el("p", "quiet", "No one left in the start list."));
  } else {
    const list = el("ol", "coming-list");
    for (const skier of view.model.coming) {
      const li = el("li", skier.highlight ? "spot" : "");
      li.append(el("b", "queue", skier.label));
      li.append(el("b", "bib", String(skier.bib)));
      const name = el("span", "nm");
      name.append(el("span", "", who(skier.nation, skier.name)));
      if (skier.run1) name.append(el("span", "run1", skier.run1));
      li.append(name);
      const sync = syncControl(`${skier.bib} ${skier.name}`, skier.syncAt, actions.onSync, skier.syncKind);
      if (sync) li.append(sync);
      list.append(li);
    }
    coming.append(list);
  }
  page.append(coming);
  }
  if (!bracket && !view.model.liveMass && view.model.started?.length) {
    page.append(passedSection(`Started · ${view.model.started.length}`, view.model.started, actions));
  }

  const results = el("section", "results-fold");
  const toggle = el("button", "fold", view.resultsOpen ? "Hide results" : "Results");
  toggle.type = "button";
  toggle.setAttribute("aria-expanded", String(!!view.resultsOpen));
  toggle.addEventListener("click", () => actions.onToggleResults?.());
  results.append(toggle);
  if (view.resultsOpen) {
    const list = el("ol", "result-list");
    const rows = view.model.results.length ? view.model.results : [];
    if (!rows.length) list.append(el("li", "quiet", "No results yet."));
    for (const row of rows) {
      const li = el("li", row.dnf ? "dnf" : "");
      li.append(el("b", "place", row.rank === "" ? "" : String(row.rank)));
      li.append(el("span", "nm", who(row.nation, row.name)));
      const score = el("span", "score");
      if (row.time) score.append(el("span", "time", row.time));
      if (row.gap) score.append(el("span", "gap", row.gap));
      if (row.tag) score.append(el("span", "result-tag", row.tag));
      if (score.childNodes.length) li.append(score);
      const sync = syncControl(`${row.bib} ${row.name}`, row.syncAt, actions.onSync, row.syncKind);
      if (sync) li.append(sync);
      list.append(li);
    }
    results.append(list);
  }
  page.append(results);

  const delay = el("section", "delay-bar");
  const summary = el("button", "delay-summary", `TV delay ${formatTvDelay(view.delayMs || 0)}`);
  summary.type = "button";
  summary.setAttribute("aria-expanded", String(!!view.delayOpen));
  summary.addEventListener("click", () => actions.onToggleDelay?.());
  delay.append(summary);
  if (view.delayOpen) {
    delay.append(tvDelayControls({
      delayMs: view.delayMs || 0,
      mode: view.syncMode || "skier",
      appClock: view.appClock || "",
      gunMs: Number.isFinite(view.appGun) ? view.appGun : null,
      heats: view.heats || [],
      heatId: view.heatId || "",
      onNudge: actions.onNudge,
      onSet: actions.onSetDelay,
      onLive: actions.onLive,
      onSyncClock: actions.onSyncClock,
      onPickHeat: actions.onPickHeat,
      onHeatStart: actions.onHeatStart,
      onFineToggle: actions.onFineToggle,
      fineOpen: !!view.fineOpen,
      note: view.tvNote || "",
      noteTone: view.tvTone || "",
      clockText: view.tvClock || "",
    }));
  }
  page.append(delay);

  if (actions.liveHref) page.append(textLink(actions.liveHref, "FIS timing"));
  root.append(page);
}

function podiumBoard(rows) {
  const section = el("section", "top-ten");
  section.append(el("p", "role", "Podium"));
  const list = el("ol", "top-list");
  for (const row of rows) {
    const place = Number(row.place);
    const li = el("li", place <= 3 ? `podium p${place}` : "");
    li.append(el("b", "rank", String(row.place)));
    li.append(el("span", "nm", who(row.nation, row.name)));
    if (row.mark) li.append(el("span", "mark", row.mark));
    list.append(li);
  }
  section.append(list);
  return section;
}

function heatPlaceholder(heat) {
  if (heat.startClock) return `${heat.title} · starts ${heat.startClock.slice(0, 5)}`;
  return heat.title;
}

function heatTable(heat) {
  const box = el("section", `heat-card ${heat.state || "pending"}`);
  const title = el("p", "heat-title", heat.title || heat.label || "Heat");
  if (heat.state === "live") title.append(el("span", "heat-live", "Live"));
  box.append(title);
  const rows = heat.rows || [];
  if (!rows.length) {
    box.append(el("p", "quiet", heatPlaceholder(heat)));
    return box;
  }
  const table = el("table", "heat-table");
  const head = el("tr");
  for (const label of ["Rk", "Bib", "Name", "NSA", "Time", "Diff"]) {
    head.append(el("th", "", label));
  }
  table.append(head);
  for (const row of rows) {
    const tr = el("tr", [
      row.qualified || row.lucky ? "adv" : "",
      row.podium ? `podium p${row.rank}` : "",
    ].filter(Boolean).join(" "));
    const rank = el("td", row.qualified || row.lucky ? "rk q" : "rk", row.rank === "" ? "" : String(row.rank));
    tr.append(rank);
    tr.append(el("td", "bib", row.bib == null ? "" : String(row.bib)));
    const name = el("td", "nm");
    name.append(document.createTextNode(row.name || ""));
    if (row.yellow) {
      const card = el("span", "yc", "");
      card.title = "Yellow card";
      card.setAttribute("aria-label", "Yellow card");
      name.append(card);
    }
    tr.append(name);
    const nsa = el("td", "nsa");
    const flag = nationFlag(row.nation);
    nsa.append(document.createTextNode([flag, row.nation].filter(Boolean).join(" ")));
    tr.append(nsa);
    const time = el("td", "time");
    if (row.lucky) time.append(el("span", "ll", "LL"));
    time.append(document.createTextNode(row.photo ? "Photo" : (row.time || "")));
    tr.append(time);
    tr.append(el("td", "diff", row.diff || ""));
    table.append(tr);
  }
  box.append(table);
  return box;
}

function sprintBracketBoard(view) {
  const wrap = el("section", "sprint-bracket");
  wrap.setAttribute("aria-label", "Sprint heats");
  if (view.qualification?.length) {
    const fold = el("details", "qual-fold");
    fold.append(el("summary", "", "Qualification"));
    const list = el("ol", "top-list");
    for (const row of view.qualification) {
      const li = el("li");
      li.append(el("b", "rank", String(row.rank)));
      li.append(el("span", "nm", who(row.nation, row.name)));
      li.append(el("span", "mark", row.rank === 1 ? row.time : (row.diff || row.time)));
      list.append(li);
    }
    fold.append(list);
    wrap.append(fold);
  }
  const grid = el("div", "bracket-grid");
  for (const column of view.bracket.columns) {
    const col = el("div", `bracket-col ${column.id}`);
    col.append(el("p", "role", column.label));
    for (const heat of column.heats) col.append(heatTable(heat));
    grid.append(col);
  }
  wrap.append(grid);
  return wrap;
}

function topBoard(rows) {
  const section = el("section", "top-ten");
  section.append(el("p", "role", "Top 10"));
  const list = el("ol", "top-list");
  for (const row of rows) {
    const place = Number(row.rank);
    const li = el("li", place <= 3 ? `podium p${place}` : "");
    li.append(el("b", "rank", String(place)));
    li.append(el("span", "nm", who(row.nation, row.name)));
    li.append(el("span", "mark", place === 1 ? row.time : (row.gap || row.time)));
    list.append(li);
  }
  section.append(list);
  return section;
}

function orderBoard(order) {
  const section = el("section", "split-order");
  section.append(el("p", "role", order?.label || "Order"));
  if (!order?.rows?.length) {
    section.append(el("p", "quiet", "No split yet"));
    return section;
  }
  const list = el("ol", "top-list");
  for (const row of order.rows) {
    const li = el("li", row.rank === 1 ? "p1" : "");
    li.append(el("b", "rank", String(row.rank)));
    li.append(el("span", "nm", who(row.nation, row.name)));
    li.append(el("span", "mark", row.rank === 1 ? row.time : (row.gap || row.time)));
    list.append(li);
  }
  section.append(list);
  return section;
}

function raceClock(view, actions) {
  const box = el("section", "race-clock");
  box.dataset.gun = String(view.gunMs);
  box.dataset.delay = String(view.delayMs || 0);
  const face = el("button", "race-clock-face");
  face.type = "button";
  face.setAttribute("aria-expanded", String(!!view.clockOpen));
  face.setAttribute("aria-label", "Race clock");
  face.append(el("span", "race-clock-read", view.clockText || "0:00"));
  face.addEventListener("click", () => actions.onToggleClock?.());
  box.append(face);
  if (view.clockOpen) {
    const row = el("div", "clock-row");
    const minus = el("button", "", "−1s");
    minus.type = "button";
    minus.setAttribute("aria-label", "Subtract 1 second from the TV race clock");
    minus.addEventListener("click", () => actions.onClockNudge?.(-1000));
    const input = el("input", "clock-input");
    input.type = "text";
    input.inputMode = "numeric";
    input.setAttribute("aria-label", "TV race clock");
    input.value = view.clockText || "0:00";
    input.addEventListener("change", () => {
      const ms = parseElapsed(input.value);
      if (ms != null) actions.onClock?.(ms);
    });
    const plus = el("button", "", "+1s");
    plus.type = "button";
    plus.setAttribute("aria-label", "Add 1 second to the TV race clock");
    plus.addEventListener("click", () => actions.onClockNudge?.(1000));
    row.append(minus, input, plus);
    box.append(row);
  }
  return box;
}

function passedSection(title, rows, actions) {
  const section = el("section", "passed");
  section.append(el("p", "role", title));
  const list = el("ol", "coming-list passed-list");
  for (const skier of rows) {
    const li = el("li", skier.highlight || skier.skiing ? "spot" : "");
    li.append(el("b", "bib", String(skier.bib)));
    const name = el("span", "nm");
    name.append(el("span", "", who(skier.nation, skier.name)));
    if (skier.dnf) name.append(el("span", "run1", "DNF"));
    li.append(name);
    const sync = syncControl(`${skier.bib} ${skier.name}`, skier.syncAt, actions.onSync, skier.syncKind);
    if (sync) li.append(sync);
    list.append(li);
  }
  section.append(list);
  return section;
}

function textLink(href, label) {
  const anchor = el("a", "text-link", label);
  anchor.href = href;
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  return anchor;
}
