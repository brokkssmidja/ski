import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  ccLivePayload,
  delayedSprintView,
  qualificationFromXml,
  sprintBracketFromXml,
} from "../racemodel.js";
import { renderRacePage } from "../racepage.js";

const heatsXml = readFileSync(new URL("./fixtures/cc0019-main.xml", import.meta.url), "utf8");
const qualXml = readFileSync(new URL("./fixtures/cc0017-main.xml", import.meta.url), "utf8");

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
    }
    set textContent(value) {
      this._text = value == null ? "" : String(value);
      this.childNodes = [];
    }
    get textContent() {
      if (!this.childNodes.length) return this._text || "";
      return this.childNodes.map((node) => node.textContent || "").join("");
    }
    setAttribute(name, value) { this.attrs.set(name, String(value)); }
    getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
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
    addEventListener() {}
    querySelectorAll(selector) {
      const out = [];
      const walk = (node) => {
        if (node.nodeType === 1 && matches(node, selector)) out.push(node);
        for (const child of node.childNodes || []) walk(child);
      };
      walk(this);
      return out;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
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
    createTextNode: (value) => ({ nodeType: 3, textContent: String(value), childNodes: [] }),
  };
}

test("a finished sprint file parses quarterfinals, semifinals, and the final", () => {
  const payload = ccLivePayload(heatsXml, "cc0019");
  const bracket = payload.bracket;
  assert.ok(bracket);
  assert.deepEqual(bracket.columns.map((column) => column.id), ["qf", "sf", "f"]);
  assert.equal(bracket.columns[0].heats.length, 5);
  assert.equal(bracket.columns[1].heats.length, 2);
  assert.equal(bracket.columns[2].heats.length, 1);
  assert.equal(bracket.columns[0].heats.every((heat) => heat.rows.length === 6), true);
  assert.equal(bracket.columns[1].heats.every((heat) => heat.rows.length === 6), true);
  assert.equal(bracket.columns[2].heats[0].rows.length, 6);
  assert.equal(bracket.columns[0].heats.every((heat) => heat.state === "done"), true);
  assert.equal(sprintBracketFromXml(qualXml), null);
});

test("heat rows mark place qualifiers and lucky losers", () => {
  const bracket = sprintBracketFromXml(heatsXml);
  const quarters = bracket.columns[0].heats;
  for (const heat of quarters) {
    const qualified = heat.rows.filter((row) => row.qualified);
    assert.equal(qualified.length, 2);
    assert.deepEqual(qualified.map((row) => row.rank), [1, 2]);
  }
  const lucky = bracket.columns.flatMap((column) => column.heats.flatMap((heat) => heat.rows.filter((row) => row.lucky)));
  assert.equal(lucky.length >= 2, true);
  assert.equal(lucky.every((row) => row.qualified === false), true);
  const final = bracket.columns[2].heats[0];
  assert.equal(final.rows[0].rank, 1);
  assert.equal(final.rows.filter((row) => row.podium).length, 3);
  assert.equal(final.rows.some((row) => row.qualified), false);
});

test("qualification board keeps the top 30", () => {
  const rows = qualificationFromXml(qualXml);
  assert.equal(rows.length, 30);
  assert.equal(rows[0].rank, 1);
  assert.equal(rows[29].rank, 30);
  assert.equal(rows.every((row) => row.bib && row.name), true);
});

test("TV delay hides heat results that are not yet on the delayed snapshot", () => {
  const live = ccLivePayload(heatsXml, "cc0019");
  const earlier = {
    ...live,
    bracket: {
      columns: live.bracket.columns.map((column) => ({
        ...column,
        heats: column.heats.map((heat) => ({
          ...heat,
          state: column.id === "qf" && heat.label === "QF 1" ? "done" : "pending",
          rows: heat.rows.map((row) => (
            column.id === "qf" && heat.label === "QF 1"
              ? row
              : { ...row, rank: "", time: "", diff: "", qualified: false, lucky: false, photo: false, podium: false }
          )),
        })),
      })),
    },
  };
  const now = 1_000_000;
  const delayMs = 120_000;
  const hidden = delayedSprintView({
    payload: live,
    snapshots: [{ at: now, payload: live }],
    delayMs,
    now,
  });
  assert.equal(hidden.bracket.columns[2].heats[0].rows.every((row) => !row.time && !row.rank), true);
  assert.equal(hidden.qualification.length, 0);

  const gated = delayedSprintView({
    payload: live,
    snapshots: [
      { at: now - delayMs, payload: earlier },
      { at: now, payload: live },
    ],
    delayMs,
    now,
    qualification: qualificationFromXml(qualXml),
  });
  assert.equal(gated.bracket.columns[0].heats[0].rows.some((row) => row.time), true);
  assert.equal(gated.bracket.columns[2].heats[0].rows.every((row) => !row.time), true);
  assert.equal(gated.bracket.columns[0].heats[0].rows.some((row) => row.qualified), true);

  const open = delayedSprintView({ payload: live, snapshots: [{ at: now, payload: live }], delayMs: 0, now });
  assert.equal(open.bracket.columns[2].heats[0].rows[0].rank, 1);
});

test("the race page draws the sprint bracket and keeps Top 10 as the fallback", () => {
  installDom();
  const payload = ccLivePayload(heatsXml, "cc0019");
  const root = document.createElement("div");
  renderRacePage(root, {
    title: "Sprint",
    stage: "live",
    model: {
      status: { text: "Final · Finished · 6 of 6 down", progress: 1 },
      over: true,
      top: [{ rank: 1, nation: "NOR", name: "A One", time: "3:00.00", gap: "" }],
      onCourse: [],
      coming: [],
      results: [],
    },
    bracket: payload.bracket,
    qualification: qualificationFromXml(qualXml),
    delayMs: 0,
  }, { onBack() {} });
  assert.equal(root.querySelectorAll(".bracket-col").length, 3);
  assert.equal(root.querySelectorAll(".heat-card").length, 8);
  assert.match(root.textContent, /Quarterfinals Heat 1/);
  assert.match(root.textContent, /Semifinals Heat 1/);
  assert.match(root.textContent, /Final/);
  assert.match(root.textContent, /Qualification/);
  assert.doesNotMatch(root.textContent, /Top 10/);

  const fallback = document.createElement("div");
  renderRacePage(fallback, {
    title: "Sprint",
    stage: "live",
    model: {
      status: { text: "Finished", progress: 1 },
      over: true,
      top: [{ rank: 1, nation: "NOR", name: "A One", time: "3:00.00", gap: "" }],
      onCourse: [],
      coming: [],
      results: [],
    },
    delayMs: 0,
  }, { onBack() {} });
  assert.match(fallback.textContent, /Top 10/);
  assert.equal(fallback.querySelector(".sprint-bracket"), null);
});
