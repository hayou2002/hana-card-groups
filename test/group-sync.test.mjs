import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CODE = fs.readFileSync(path.join(ROOT, "ui", "hana-card-groups.ui.js"), "utf8");
const sandbox = { console, setTimeout, clearTimeout };
vm.createContext(sandbox);
vm.runInContext(CODE, sandbox);
const model = sandbox.__HCG_TEST__;

function group(id, name, updatedAt, keys) {
  return {
    id,
    owner: "plugin",
    name,
    updatedAt,
    members: keys.map((key) => ({ key, kind: "item", title: key, count: 1 })),
  };
}

test("mergeGroupSets keeps server groups and appends local-only groups", () => {
  const remote = [group("g1", "远程", 10, ["item:plugin:a", "item:plugin:b"])];
  const local = [group("g2", "本地新增", 20, ["item:plugin:c", "item:plugin:d"])];
  const merged = model.mergeGroupSets(local, remote);
  assert.deepEqual(Array.from(merged, (entry) => entry.id), ["g1", "g2"]);
});

test("mergeGroupSets prefers the strictly newer copy of the same group", () => {
  const remote = [group("g1", "旧", 10, ["item:plugin:a", "item:plugin:b"])];
  const local = [
    group("g1", "新", 20, ["item:plugin:a", "item:plugin:b", "item:plugin:c"]),
  ];
  const merged = model.mergeGroupSets(local, remote);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].name, "新");
  assert.equal(merged[0].members.length, 3);
});

test("mergeGroupSets keeps the remote copy when timestamps tie", () => {
  const remote = [group("g1", "远程", 10, ["item:plugin:a", "item:plugin:b"])];
  const local = [group("g1", "本地", 10, ["item:plugin:a"])];
  const merged = model.mergeGroupSets(local, remote);
  assert.equal(merged[0].name, "远程");
});

test("render gate stays closed while the card count is still growing", () => {
  const gate = model.createRenderGate({ settleMs: 4000, stableNeeded: 2 });
  assert.equal(gate.observe("plugin", 1, 0), false);
  assert.equal(gate.observe("plugin", 3, 100), false);
  assert.equal(gate.observe("plugin", 5, 200), false);
  assert.equal(gate.observe("plugin", 5, 300), false);
  assert.equal(gate.observe("plugin", 5, 5000), true);
});

test("render gate never opens when the count drops below the peak", () => {
  const gate = model.createRenderGate({ settleMs: 1000, stableNeeded: 2 });
  assert.equal(gate.observe("plugin", 5, 0), false);
  assert.equal(gate.observe("plugin", 3, 2000), false);
  assert.equal(gate.observe("plugin", 3, 4000), false);
});
