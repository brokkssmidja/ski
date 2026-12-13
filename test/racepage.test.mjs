import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { raceModel } from "../racemodel.js";
import { renderRacePage, syncActionLabel, tvDelayControls } from "../racepage.js";

function installDom() {
  class El {
    constructor(tag) {
      this.nodeType = 1;
      this.tagName = String(tag || "div").toUpperCase();
      this.className = "";
      this.childNodes = [];
      this.dataset = {};
      this.style = {};
      this.attrs = new Map();
      this.classList = {
        add: (...names) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const name of names) set.add(name);
          this.className = [...set].join(" ");
        },
      };
    }

    set textContent(value) {
      this._text = value == null ? "" : String(value);
      this.childNodes = [];
    }

    get textContent() {
      if (!this.childNodes.length) return this._text || "";
      return this.childNodes.map((node) => node.textContent || "").join("");
    }

    setAttribute(name, value) {
      this.attrs.set(name, String(value));
    }

    getAttribute(name) {
      return this.attrs.has(name) ? this.attrs.get(name) : null;
    }

    append(...nodes) {
      for (const node of nodes) {
        if (node == null) continue;
        const child = typeof node === "string" ? text(node) : node;
        child.parentElement = this;
        this.childNodes.push(child);
      }
    }

    replaceChildren(...nodes) {
      this.childNodes = [];
      this._text = "";
      this.append(...nodes);
    }

    addEventListener(type, fn) {
      this._listeners ||= {};
      (this._listeners[type] ||= []).push(fn);
    }

    click() {
      const event = { preventDefault() {} };
      for (const fn of this._listeners?.click || []) fn(event);
    }

    querySelectorAll(selector) {
      const out = [];
      const walk = (node) => {
        if (node.nodeType === 1 && matches(node, selector)) out.push(node);
        for (const child of node.childNodes || []) walk(child);
      };
      walk(this);
      return out;
    }

    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
  }

  function text(value) {
    return { nodeType: 3, textContent: String(value), childNodes: [] };
  }

  function matches(node, selector) {
    return selector.split(",").some((part) => {
      const match = /^(?:([a-zA-Z0-9-]+))?(\.[a-zA-Z0-9_-]+)?$/.exec(part.trim());
      if (!match) return false;
      const [, tag, dot] = match;
      if (!tag && !dot) return false;
      if (tag && node.tagName !== tag.toUpperCase()) return false;
      if (dot && !String(node.className || "").split(/\s+/).includes(dot.slice(1))) return false;
      return true;
    });
  }

  globalThis.document = {
    createElement: (tag) => new El(tag),
    createTextNode: text,
  };
}

installDom();

function sampleModel() {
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
  return raceModel({
    payload: {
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
    },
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
}

function buttonNamed(root, name) {
  return root.querySelectorAll("button.sync").find((button) => (
    String(button.getAttribute("aria-label") || "").includes(name)
  ));
}

test("per-skier buttons say Started or Finished for the timestamp they use", () => {
  assert.equal(syncActionLabel("start"), "Started");
  assert.equal(syncActionLabel("finish"), "Finished");
  const model = sampleModel();
  const root = document.createElement("div");
  const taps = [];
  renderRacePage(root, {
    title: "10 km",
    model,
    delayMs: 32_000,
    delayOpen: true,
    syncMode: "skier",
    resultsOpen: true,
  }, {
    onBack() {},
    onSync: (at) => taps.push(at),
    onToggleDelay() {},
    onToggleResults() {},
  });

  const expectLabel = (name, kind) => {
    const button = buttonNamed(root, name);
    assert.ok(button, name);
    assert.equal(button.textContent, syncActionLabel(kind));
    assert.match(button.getAttribute("aria-label"), new RegExp(`${kind === "finish" ? "finished" : "started"} on TV$`));
    return button;
  };

  const onCourse = model.onCourse;
  expectLabel(onCourse.find((row) => row.bib === 8).name, "start");
  expectLabel(onCourse.find((row) => row.bib === 4).name, "finish");
  expectLabel(model.recent.find((row) => row.bib === 1).name, "finish");
  expectLabel(model.recent.find((row) => row.bib === 2).name, "start");
  expectLabel(model.started.find((row) => row.bib === 3).name, "start");
  expectLabel(model.coming.find((row) => row.bib === 9).name, "start");
  expectLabel(model.leader.name, "finish");
  expectLabel(model.last.name, "start");
  expectLabel(model.results.find((row) => row.bib === 3).name, "start");
  expectLabel(model.results.find((row) => row.bib === 1).name, "finish");

  for (const button of root.querySelectorAll("button.sync")) {
    assert.notEqual(button.textContent, "Sync");
  }
  assert.equal(root.querySelector(".sync-cue").textContent, "Tap Started or Finished on TV.");
  assert.doesNotMatch(root.querySelector(".sync-cue").textContent, /Tap Sync/);

  buttonNamed(root, onCourse.find((row) => row.bib === 8).name).click();
  buttonNamed(root, onCourse.find((row) => row.bib === 4).name).click();
  assert.deepEqual(taps, [80, 400]);
});

test("the home delay cue only names Started, and the race clock keeps Sync", () => {
  const home = document.createElement("div");
  home.append(tvDelayControls({ delayMs: 32_000, mode: "skier", skierCue: "start" }));
  assert.equal(home.querySelector(".sync-cue").textContent, "Tap Started on TV.");
  assert.doesNotMatch(home.querySelector(".sync-cue").textContent, /Finished|Tap Sync/);

  const clock = document.createElement("div");
  clock.append(tvDelayControls({
    delayMs: 0,
    mode: "mass",
    appClock: "12:00",
    gunMs: 1_000,
  }));
  assert.equal(clock.querySelector(".sync-cue").textContent, "Match the race clock.");
  assert.equal(clock.querySelector("button.sync-go").textContent, "Sync");
  assert.equal(clock.querySelector("button.sync-go").getAttribute("aria-label"), "Sync the delay to the TV race clock");
});

test("an upcoming race page shows the schedule and calendar, not a timing wait", () => {
  const root = document.createElement("div");
  const extra = document.createElement("div");
  extra.className = "cals";
  extra.textContent = "Add to Google Calendar";
  const team = document.createElement("div");
  team.className = "contenders";
  team.textContent = "NOR Johaug";
  let back = 0;
  renderRacePage(root, {
    title: "5 km Heat Mass Start Free",
    kicker: "Cross-country · Women",
    venue: "Davos",
    when: "Sunday, December 13",
    stage: "upcoming",
    team,
    extra,
    waiting: true,
  }, { onBack() { back += 1; } });

  assert.equal(root.querySelector(".back").textContent, "Races");
  root.querySelector(".back").click();
  assert.equal(back, 1);
  assert.equal(root.querySelector(".contenders").textContent, "NOR Johaug");
  assert.equal(root.querySelector(".cals").textContent, "Add to Google Calendar");
  assert.equal(root.querySelector(".delay-bar"), null);
  assert.doesNotMatch(root.textContent, /Waiting for the first timing update/);
  assert.doesNotMatch(root.textContent, /On course/);
});

test("a finished race page shows the podium and skips the TV delay", () => {
  const root = document.createElement("div");
  renderRacePage(root, {
    title: "Giant Slalom",
    stage: "finished",
    podium: [
      { place: 1, name: "Lucas Pinheiro Braathen", nation: "BRA" },
      { place: 2, name: "Loic Meillard", nation: "SUI" },
      { place: 3, name: "River Radamus", nation: "USA" },
    ],
  }, {
    onBack() {},
    resultsHref: "https://www.fis-ski.com/DB/general/results.html?sectorcode=AL&raceid=131706",
  });

  assert.match(root.textContent, /Podium/);
  assert.match(root.textContent, /Lucas Pinheiro Braathen/);
  assert.match(root.textContent, /Loic Meillard/);
  assert.match(root.textContent, /River Radamus/);
  assert.equal(root.querySelector(".text-link").textContent, "FIS results");
  assert.equal(root.querySelector(".delay-bar"), null);
  assert.equal(root.querySelector(".on-now"), null);
  assert.doesNotMatch(root.textContent, /Waiting for the first timing update/);
});

test("a finished heat shows the result line and the top 10, with nobody on course", () => {
  const root = document.createElement("div");
  renderRacePage(root, {
    title: "5 km Heat Mass Start Free",
    stage: "finished",
    model: {
      over: true,
      onCourse: [{ bib: 2, name: "Lars Heggen", nation: "NOR" }],
      status: { text: "Finished · 106 of 109 down", progress: 1, dnf: "3 DNF" },
      age: "last update 25 s ago",
      top: [
        { rank: 1, nation: "CAN", name: "Antoine Cyr", time: "11:12.17", gap: "" },
        { rank: 2, nation: "NOR", name: "Andreas Fjorden Ree", time: "11:12.59", gap: "+0.41" },
      ],
    },
    delayMs: 352000,
  }, { onBack() {} });

  assert.match(root.textContent, /Finished · 106 of 109 down/);
  assert.match(root.textContent, /Antoine Cyr/);
  assert.match(root.textContent, /11:12\.17/);
  assert.match(root.textContent, /\+0\.41/);
  assert.equal(root.querySelector(".on-now"), null);
  assert.equal(root.querySelector(".delay-bar"), null);
  assert.doesNotMatch(root.textContent, /On course/);
  assert.doesNotMatch(root.textContent, /Started/);
});

test("a finished race with timing shows the top 10 instead of a timing wait", () => {
  const root = document.createElement("div");
  renderRacePage(root, {
    title: "Slalom",
    stage: "finished",
    model: {
      top: [{ rank: 1, nation: "NOR", name: "Emma Aicher", time: "1:40.00", gap: "" }],
      over: true,
    },
  }, { onBack() {} });

  assert.match(root.textContent, /Top 10/);
  assert.match(root.textContent, /Emma Aicher/);
  assert.equal(root.querySelector(".delay-bar"), null);
  assert.doesNotMatch(root.textContent, /Waiting for the first timing update/);
});

test("the live panel and the how-to copy no longer say Sync on a skier", () => {
  const root = new URL("../", import.meta.url);
  const app = readFileSync(new URL("app.js", root), "utf8");
  const html = readFileSync(new URL("index.html", root), "utf8");
  assert.match(app, /syncActionLabel\("start"\)/);
  assert.match(app, /started on TV/);
  assert.match(app, /skierCue: "start"/);
  assert.doesNotMatch(app, /Sync TV to/);
  assert.doesNotMatch(app, /el\("button", "sync", "Sync"\)/);
  assert.match(html, /Started sets the delay from that skier's start/);
  assert.match(html, /Finished sets it from that finish/);
  assert.match(html, /Finishers keep a Finished button/);
  assert.doesNotMatch(html, /Tap Sync|Finishers keep Sync|Sync on a skier/);
});
