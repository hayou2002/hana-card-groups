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

function item(key, title = key) {
  return { kind: "item", key, title, count: 1 };
}

function stack(key, title, count) {
  return { kind: "stack", key, title, count, appId: key };
}

function groupInfo(state, id) {
  const group = model.groupById(state, id);
  return {
    kind: "group",
    key: `group:${id}`,
    groupId: id,
    group: group,
    title: group.name,
    owner: group.owner,
    count: group.members.reduce((sum, member) => sum + member.count, 0),
  };
}

test("merge two ungrouped cards creates a named group in target-first order", () => {
  const state = model.emptyState();
  const first = stack("stack:plugin:builtin", "内置", 4);
  const second = item("item:plugin:plan", "任务计划");
  const result = model.mergeSources(state, "plugin", first, second, "内置");
  assert.equal(result.changed, true);
  assert.equal(result.created, true);
  assert.equal(state.groups.length, 1);
  assert.equal(state.groups[0].cover.mode, "latest");
  assert.equal(state.groups[0].icon.mode, "default");
  assert.deepEqual(
    Array.from(state.groups[0].members, (member) => member.key),
    ["stack:plugin:builtin", "item:plugin:plan"],
  );
});

test("merging a card into an existing group appends it without duplicating keys", () => {
  const state = model.emptyState();
  const first = stack("stack:plugin:builtin", "内置", 4);
  const second = item("item:plugin:plan", "任务计划");
  const third = item("item:plugin:voice", "语音输入");
  const created = model.mergeSources(state, "plugin", first, second, "内置");
  const result = model.mergeSources(state, "plugin", groupInfo(state, created.groupId), third, "内置");
  assert.equal(result.changed, true);
  assert.equal(result.created, false);
  assert.deepEqual(
    Array.from(state.groups[0].members, (member) => member.key),
    ["stack:plugin:builtin", "item:plugin:plan", "item:plugin:voice"],
  );
  const repeated = model.mergeSources(state, "plugin", groupInfo(state, created.groupId), third, "内置");
  assert.equal(repeated.changed, false);
  assert.equal(state.groups[0].members.length, 3);
});

test("merging two groups keeps the target group name and absorbs source members", () => {
  const state = model.emptyState();
  const a = model.mergeSources(state, "plugin", item("item:plugin:a"), item("item:plugin:b"), "A组");
  const b = model.mergeSources(state, "plugin", item("item:plugin:c"), item("item:plugin:d"), "B组");
  model.renameGroup(state, a.groupId, "工作");
  model.renameGroup(state, b.groupId, "生活");
  const result = model.mergeSources(
    state,
    "plugin",
    groupInfo(state, a.groupId),
    groupInfo(state, b.groupId),
    "工作",
  );
  assert.equal(result.changed, true);
  assert.equal(state.groups.length, 1);
  assert.equal(state.groups[0].id, a.groupId);
  assert.equal(state.groups[0].name, "工作");
  assert.deepEqual(
    Array.from(state.groups[0].members, (member) => member.key),
    ["item:plugin:a", "item:plugin:b", "item:plugin:c", "item:plugin:d"],
  );
});

test("merging source group into an ungrouped card preserves the existing group name", () => {
  const state = model.emptyState();
  const created = model.mergeSources(state, "plugin", item("item:plugin:a"), item("item:plugin:b"), "收件箱");
  model.renameGroup(state, created.groupId, "常用");
  const result = model.mergeSources(
    state,
    "plugin",
    item("item:plugin:c", "新卡"),
    groupInfo(state, created.groupId),
    "新卡",
  );
  assert.equal(result.changed, true);
  assert.equal(state.groups.length, 1);
  assert.equal(state.groups[0].name, "常用");
  assert.deepEqual(
    Array.from(state.groups[0].members, (member) => member.key),
    ["item:plugin:c", "item:plugin:a", "item:plugin:b"],
  );
});

test("mergeAll combines multiple selected cards into one group", () => {
  const state = model.emptyState();
  const result = model.mergeAll(state, "plugin", [
    item("item:plugin:a", "A"),
    item("item:plugin:b", "B"),
    item("item:plugin:c", "C"),
  ], "A");
  assert.equal(result.changed, true);
  assert.equal(result.created, true);
  assert.equal(state.groups.length, 1);
  assert.equal(state.groups[0].name, "A");
  assert.deepEqual(
    Array.from(state.groups[0].members, (member) => member.key),
    ["item:plugin:a", "item:plugin:b", "item:plugin:c"],
  );
});

test("mergeAll keeps a selected group and absorbs other groups and cards", () => {
  const state = model.emptyState();
  const first = model.mergeSources(state, "plugin", item("item:plugin:a"), item("item:plugin:b"), "工作");
  const second = model.mergeSources(state, "plugin", item("item:plugin:c"), item("item:plugin:d"), "生活");
  model.renameGroup(state, first.groupId, "工作");
  model.renameGroup(state, second.groupId, "生活");
  const result = model.mergeAll(state, "plugin", [
    groupInfo(state, second.groupId),
    groupInfo(state, first.groupId),
    item("item:plugin:e", "E"),
  ], "生活");
  assert.equal(result.changed, true);
  assert.equal(result.created, false);
  assert.equal(state.groups.length, 1);
  assert.equal(state.groups[0].name, "生活");
  assert.deepEqual(
    Array.from(state.groups[0].members, (member) => member.key),
    ["item:plugin:c", "item:plugin:d", "item:plugin:a", "item:plugin:b", "item:plugin:e"],
  );
});

test("moveSourcesToGroup appends cards into a chosen group", () => {
  const state = model.emptyState();
  const target = model.mergeSources(state, "plugin", item("item:plugin:a"), item("item:plugin:b"), "收件箱");
  const result = model.moveSourcesToGroup(state, "plugin", target.groupId, [
    item("item:plugin:c", "C"),
    item("item:plugin:d", "D"),
  ]);
  assert.equal(result.changed, true);
  assert.equal(result.moved, 2);
  assert.equal(state.groups.length, 1);
  assert.deepEqual(
    Array.from(state.groups[0].members, (member) => member.key),
    ["item:plugin:a", "item:plugin:b", "item:plugin:c", "item:plugin:d"],
  );
});

test("moveSourcesToGroup refuses a target owned by another card center", () => {
  const state = model.emptyState();
  const target = model.mergeSources(state, "plugin", item("item:plugin:a"), item("item:plugin:b"), "A");
  const result = model.moveSourcesToGroup(state, "mcp", target.groupId, [
    item("item:mcp:c", "C"),
  ]);
  assert.equal(result.changed, false);
  assert.equal(state.groups[0].members.length, 2);
});

test("rename and dissolve change only group presentation state", () => {
  const state = model.emptyState();
  const created = model.mergeSources(state, "plugin", item("item:plugin:a"), item("item:plugin:b"), "旧名");
  assert.equal(model.renameGroup(state, created.groupId, "  新 名字  "), true);
  assert.equal(state.groups[0].name, "新 名字");
  assert.equal(model.dissolveGroup(state, created.groupId), true);
  assert.equal(state.groups.length, 0);
});

test("group cover and icon can be replaced and reset", () => {
  const state = model.emptyState();
  const created = model.mergeSources(state, "plugin", item("item:plugin:a"), item("item:plugin:b"), "A");
  const cover = "data:image/webp;base64,AAAA";
  const icon = "data:image/png;base64,BBBB";
  assert.equal(model.setGroupCover(state, created.groupId, "custom", cover), true);
  assert.equal(model.setGroupIcon(state, created.groupId, "custom", icon), true);
  assert.equal(state.groups[0].cover.mode, "custom");
  assert.equal(state.groups[0].cover.data, cover);
  assert.equal(state.groups[0].icon.mode, "custom");
  assert.equal(state.groups[0].icon.data, icon);
  assert.equal(model.setGroupCover(state, created.groupId, "latest"), true);
  assert.equal(model.setGroupIcon(state, created.groupId, "default"), true);
  assert.equal(state.groups[0].cover.mode, "latest");
  assert.equal(state.groups[0].icon.mode, "default");
  const normalized = model.normalizeState(JSON.parse(JSON.stringify(state)));
  assert.equal(normalized.groups[0].cover.mode, "latest");
  assert.equal(normalized.groups[0].icon.mode, "default");
});

test("prune removes missing members and dissolves groups with fewer than two cards", () => {
  const state = model.emptyState();
  model.mergeSources(state, "plugin", item("item:plugin:a"), item("item:plugin:b"), "A");
  model.mergeSources(state, "plugin", item("item:plugin:c"), item("item:plugin:d"), "B");
  const valid = { "item:plugin:a": true, "item:plugin:c": true, "item:plugin:d": true };
  assert.equal(model.pruneOwnerGroups(state, "plugin", valid), true);
  assert.equal(state.groups.length, 1);
  assert.deepEqual(Array.from(state.groups[0].members, (member) => member.key), ["item:plugin:c", "item:plugin:d"]);
});

test("normalizeState drops duplicate membership and keeps collapsed owner flags", () => {
  const state = model.normalizeState({
    groups: [
      {
        id: "g1",
        owner: "plugin",
        name: "组",
        members: [
          { key: "a", kind: "item", title: "A" },
          { key: "b", kind: "item", title: "B" },
          { key: "a", kind: "item", title: "A" },
        ],
      },
      {
        id: "g2",
        owner: "plugin",
        name: "组2",
        members: [
          { key: "b", kind: "item", title: "B" },
          { key: "c", kind: "item", title: "C" },
        ],
      },
    ],
    collapsedOwners: { plugin: true },
  });
  assert.equal(state.groups.length, 1);
  assert.deepEqual(Array.from(state.groups[0].members, (member) => member.key), ["a", "b"]);
  assert.equal(state.collapsedOwners.plugin, true);
});
