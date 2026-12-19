import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

test("the service worker revalidates the shell so a deploy is not stuck for ten minutes", () => {
  const root = new URL("../", import.meta.url);
  const worker = readFileSync(new URL("sw.js", root), "utf8");
  const app = readFileSync(new URL("app.js", root), "utf8");
  assert.match(worker, /cache:\s*"no-cache"/);
  assert.match(worker, /CACHE = "ski-v22"/);
  assert.doesNotMatch(worker, /cache\.addAll/);
  assert.match(app, /updateViaCache:\s*"none"/);
});
