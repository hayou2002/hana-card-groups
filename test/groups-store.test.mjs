import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createGroupsStore } from "../lib/groups-store.mjs";

function tempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hcg-store-"));
  return { dir, store: createGroupsStore(path.join(dir, "groups.json")) };
}

function group(id) {
  return {
    id,
    owner: "plugin",
    name: id,
    members: [
      { key: `item:plugin:${id}a` },
      { key: `item:plugin:${id}b` },
    ],
  };
}

test("write rejects a stale baseVersion with 409 and keeps the newer file", () => {
  const { dir, store } = tempStore();
  store.write([group("a")]);
  assert.equal(store.read().version, 1);
  let error = null;
  try {
    store.write([group("b")], { baseVersion: 0 });
  } catch (caught) {
    error = caught;
  }
  assert.ok(error);
  assert.equal(error.status, 409);
  assert.equal(error.current.version, 1);
  assert.deepEqual(store.read().groups.map((entry) => entry.id), ["a"]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("write accepts a matching baseVersion and bumps the version", () => {
  const { dir, store } = tempStore();
  store.write([group("a")]);
  const next = store.write([group("a"), group("b")], { baseVersion: 1 });
  assert.equal(next.version, 2);
  assert.deepEqual(store.read().groups.map((entry) => entry.id), ["a", "b"]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("write refuses to replace a non-empty file with an empty list", () => {
  const { dir, store } = tempStore();
  store.write([group("a")]);
  const result = store.write([], { baseVersion: 1 });
  assert.equal(result.skipped, true);
  assert.equal(store.read().groups.length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("write allows an explicit empty list and keeps a backup", () => {
  const { dir, store } = tempStore();
  const file = path.join(dir, "groups.json");
  store.write([group("a")]);
  const result = store.write([], { baseVersion: 1, allowEmpty: true });
  assert.equal(result.skipped, undefined);
  assert.equal(store.read().groups.length, 0);
  assert.equal(fs.existsSync(`${file}.bak`), true);
  fs.rmSync(dir, { recursive: true, force: true });
});
