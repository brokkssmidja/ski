import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  normalizeView,
  openStage,
  programDate,
  programEvent,
  programLine,
  programRaces,
  programState,
  renderProgramList,
  VIEW_KEY,
} from "../program.js";

const ALL = { alpine: true, xc: true, freeski: true, men: true, women: true };
const ZONE = "UTC";

function race(overrides) {
  return {
    id: "xc-52101",
    sport: "xc",
    gender: "men",
    discipline: "5 km Heat Mass Start Free",
    venue: "Davos",
    country: "SUI",
    date: "2026-12-13",
    tz: "Europe/Zurich",
    starts: ["2026-12-13T10:00:00Z"],
    results: { podium: [] },
    ...overrides,
  };
}

const men = race({});
const women = race({
  id: "xc-52100",
  gender: "women",
  starts: ["2026-12-13T13:00:00Z"],
});
const slalom = race({
  id: "alpine-131707",
  sport: "alpine",
  discipline: "Slalom",
  venue: "Val d'Isère",
  country: "FRA",
  tz: "Europe/Paris",
  starts: ["2026-12-13T09:00:00Z", "2026-12-13T12:00:00Z"],
});

function installDom() {
  class El {
    constructor(tag) {
      this.nodeType = 1;
      this.tagName = String(tag || "div").toUpperCase();
      this.className = "";
      this.childNodes = [];
      this.attrs = new Map();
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
        const child = typeof node === "string" ? { nodeType: 3, textContent: String(node), childNodes: [] } : node;
        this.childNodes.push(child);
      }
    }

    replaceChildren(...nodes) {
      this.childNodes = [];
      this._text = "";
      this.append(...nodes);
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

  globalThis.document = { createElement: (tag) => new El(tag) };
}

installDom();

test("the program line is date, event, and venue on one line", () => {
  assert.equal(programEvent(men), "Men XC 5 km");
  assert.equal(programDate(men, ZONE), "Dec 13");
  assert.equal(programLine(men, ZONE), "Dec 13 · Men XC 5 km · Davos");
  assert.equal(programLine(men, ZONE).includes("\n"), false);
  assert.equal(programEvent(slalom), "Men SL");
  assert.equal(programEvent(race({
    sport: "freeski",
    gender: "women",
    discipline: "Halfpipe Qualification",
  })), "Women HP Q");
  assert.equal(programEvent(race({ discipline: "1.4 km Team Sprint Free" })), "Men XC Team Sprint");
  assert.equal(programEvent(race({ discipline: "20 km Skiathlon Classic/Free" })), "Men XC 20 km Skiathlon");
  assert.equal(programEvent(race({
    sport: "xc",
    gender: "mixed",
    discipline: "4×5 km Mixed Relay",
  })), "Mixed XC Relay");
});

test("the real Davos men's 5 km is one program line", () => {
  const data = JSON.parse(readFileSync(new URL("../races.json", import.meta.url), "utf8"));
  const found = data.races.find((item) => item.id === "xc-52101");
  assert.equal(programLine(found, ZONE), "Dec 13 · Men XC 5 km · Davos");
  for (const item of data.races) {
    const line = programLine(item, ZONE);
    assert.equal(line.includes("\n"), false, item.id);
    assert.match(line, / · .+ · /);
  }
});

test("sport and gender filters narrow the program the same way as the detail list", () => {
  const now = new Date("2026-12-13T08:00:00Z");
  const list = [men, women, slalom];
  const all = programRaces(list, now, ALL, ZONE).flatMap((group) => group.races);
  assert.deepEqual(all.map((item) => item.id), [slalom.id, men.id, women.id]);

  const menOnly = programRaces(list, now, { ...ALL, women: false }, ZONE)
    .flatMap((group) => group.races);
  assert.deepEqual(menOnly.map((item) => item.id), [slalom.id, men.id]);

  const xcOnly = programRaces(list, now, { ...ALL, alpine: false, freeski: false }, ZONE)
    .flatMap((group) => group.races);
  assert.deepEqual(xcOnly.map((item) => item.id), [men.id, women.id]);
});

test("each program row is a single link with no contenders or calendar actions", () => {
  const now = new Date("2026-12-13T10:30:00Z");
  assert.equal(programState(men, now, ZONE), "live");
  assert.equal(programState(women, now, ZONE), "today");
  const root = document.createElement("div");
  renderProgramList(root, programRaces([men, women], now, ALL, ZONE), {
    timeZone: ZONE,
    hrefFor: (item) => `#${item.id}`,
    stateFor: (item) => programState(item, now, ZONE),
  });
  const rows = root.querySelectorAll(".program-row");
  assert.equal(rows.length, 2);
  assert.equal(root.querySelector(".contenders"), null);
  assert.equal(root.querySelector(".cals"), null);
  assert.equal(root.querySelectorAll("button").length, 0);
  const live = rows.find((row) => row.className.includes("live"));
  assert.ok(live);
  assert.equal(live.getAttribute("href"), "#xc-52101");
  assert.equal(live.getAttribute("aria-label"), "Live, Dec 13 · Men XC 5 km · Davos");
  assert.equal(live.querySelectorAll("span").length, 4);
  assert.equal(live.querySelector(".p-event").textContent, "Men XC 5 km");
  assert.equal(live.querySelector(".p-venue").textContent, "Davos");
  assert.equal(live.textContent.includes("\n"), false);
  const today = rows.find((row) => row.className.includes("today"));
  assert.equal(today.querySelector(".p-event").textContent, "Women XC 5 km");
});

test("opening a race follows the clock: upcoming, live, then finished", () => {
  assert.equal(openStage(men, new Date("2026-12-13T08:00:00Z")), "upcoming");
  assert.equal(openStage(men, new Date("2026-12-13T10:30:00Z")), "live");
  assert.equal(openStage(men, new Date("2026-12-13T12:30:00Z")), "finished");
  assert.equal(openStage(men, new Date("2026-12-13T12:30:00Z"), { status: "live" }), "live");
  assert.equal(openStage(women, new Date("2026-12-13T11:20:00Z")), "upcoming");
});

test("the layout choice is program unless the saved value is detail", () => {
  assert.equal(VIEW_KEY, "ski-view");
  assert.equal(normalizeView(null), "program");
  assert.equal(normalizeView("detail"), "detail");
  assert.equal(normalizeView("program"), "program");
  assert.equal(normalizeView("cards"), "program");
});

test("the switcher sits outside the filter bar and the program row cannot wrap", () => {
  const root = new URL("../", import.meta.url);
  const html = readFileSync(new URL("index.html", root), "utf8");
  const css = readFileSync(new URL("styles.css", root), "utf8");
  const app = readFileSync(new URL("app.js", root), "utf8");
  assert.match(html, /id="view-switch"/);
  assert.match(html, /id="program"/);
  assert.match(html, /data-view="program"/);
  assert.match(html, /data-view="detail"/);
  const filtersAt = html.indexOf('class="filters');
  const programAt = html.indexOf('id="program"');
  const switchAt = html.indexOf('id="view-switch"');
  assert.ok(switchAt > 0 && switchAt < filtersAt);
  assert.ok(programAt > filtersAt);
  assert.doesNotMatch(html.slice(filtersAt, programAt), /data-view|view-switch/);
  assert.match(css, /\.program-row\s*\{[^}]*white-space:\s*nowrap[^}]*overflow:\s*hidden/);
  assert.match(app, /openStage\(/);
  assert.match(app, /save\(VIEW_KEY, viewMode\)/);
  assert.match(app, /upcomingDetails\(/);
  assert.match(app, /seededFinish\(/);
});
