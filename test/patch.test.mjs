import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  MARKER,
  SCRIPT_NAME,
  applySmartInjection,
  readPatchStatus,
  restoreSmartInjection,
} from "../patch/smart.mjs";

function htmlWithBody(extra = "") {
  return `<!doctype html><html><body><div id="app"></div>${extra}<script type="module" src="./assets/main-test.js"></script></body></html>`;
}

function makeHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "hana-card-groups-"));
  const renderer = path.join(home, "artifacts", "renderer", "v1");
  fs.mkdirSync(path.join(renderer, "assets"), { recursive: true });
  fs.writeFileSync(path.join(renderer, "index.html"), htmlWithBody(), "utf8");
  fs.writeFileSync(path.join(renderer, "assets", "main-test.js"), "export {};\n", "utf8");
  fs.writeFileSync(
    path.join(home, "artifacts", "desktop-target.json"),
    JSON.stringify({ current: { renderer: { versionDir: renderer } } }),
    "utf8",
  );
  return { home, renderer };
}

test("smart patch writes the active renderer and restores it", () => {
  const { home, renderer } = makeHome();
  const source = path.join(home, "source.js");
  fs.writeFileSync(source, '"use strict";\n', "utf8");
  const applied = applySmartInjection({
    hanaHome: home,
    appDir: path.dirname(source),
    sourceFile: source,
    version: "0.1.0",
  });
  assert.equal(applied.ok, true);
  assert.equal(applied.changed > 0, true);
  assert.equal(readPatchStatus(home).installed, true);
  assert.equal(fs.existsSync(path.join(renderer, SCRIPT_NAME)), true);
  assert.match(fs.readFileSync(path.join(renderer, "index.html"), "utf8"), /hana-card-groups-ui\.js/);
  assert.match(fs.readFileSync(path.join(renderer, "index.html"), "utf8"), new RegExp(MARKER));

  const repeated = applySmartInjection({
    hanaHome: home,
    appDir: path.dirname(source),
    sourceFile: source,
    version: "0.1.0",
  });
  assert.equal(repeated.changed, 0);

  const restored = restoreSmartInjection({ hanaHome: home });
  assert.equal(restored.ok, true);
  assert.equal(readPatchStatus(home).installed, false);
  assert.equal(fs.existsSync(path.join(renderer, SCRIPT_NAME)), false);
  fs.rmSync(home, { recursive: true, force: true });
});
