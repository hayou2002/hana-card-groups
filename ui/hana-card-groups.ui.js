(function () {
  "use strict";

  var VERSION = "0.0.4";
  var STORAGE_KEY = "hana-card-groups:v1";
  var GROUPS_ENDPOINT = "/api/apps/hana-card-groups/routes/groups";
  var UI_KEY = "__HANA_CARD_GROUPS_UI__";
  var MAX_GROUP_MEMBERS = 50;
  var GROUP_NAME_LIMIT = 40;

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function newId() {
    return (
      "g_" +
      Date.now().toString(36) +
      "_" +
      Math.random().toString(36).slice(2, 8)
    );
  }

  function cleanText(value, fallback, limit) {
    var text = String(value == null ? "" : value)
      .replace(/\s+/g, " ")
      .trim();
    if (!text) text = String(fallback == null ? "" : fallback).trim();
    return text.slice(0, limit || GROUP_NAME_LIMIT);
  }

  function emptyState() {
    return { version: 1, groups: [], collapsedOwners: {} };
  }

  function memberFromInfo(info) {
    return {
      key: String(info && info.key ? info.key : ""),
      kind: info && info.kind === "stack" ? "stack" : "item",
      appId: info && info.appId ? String(info.appId) : null,
      definitionId: info && info.definitionId ? String(info.definitionId) : null,
      entityId: info && info.entityId ? String(info.entityId) : null,
      surface: info && info.surface ? String(info.surface) : "card",
      title: cleanText(info && info.title, "未命名卡片", 80),
      count: Math.max(1, Number(info && info.count) || 1),
    };
  }

  function normalizeMember(raw) {
    if (!raw || typeof raw !== "object") return null;
    var member = memberFromInfo(raw);
    return member.key ? member : null;
  }

  function normalizeGroup(raw) {
    if (!raw || typeof raw !== "object") return null;
    var owner = String(raw.owner || "").trim();
    if (!owner) return null;
    var members = [];
    var used = Object.create(null);
    var list = Array.isArray(raw.members) ? raw.members : [];
    for (var index = 0; index < list.length && members.length < MAX_GROUP_MEMBERS; index += 1) {
      var member = normalizeMember(list[index]);
      if (!member || used[member.key]) continue;
      used[member.key] = true;
      members.push(member);
    }
    if (members.length < 2) return null;
    var cover = raw.cover && typeof raw.cover === "object" ? raw.cover : null;
    var customCover =
      cover &&
      cover.mode === "custom" &&
      typeof cover.data === "string" &&
      /^data:image\//i.test(cover.data)
        ? cover.data
        : "";
    var icon = raw.icon && typeof raw.icon === "object" ? raw.icon : null;
    var customIcon =
      icon &&
      icon.mode === "custom" &&
      typeof icon.data === "string" &&
      /^data:image\//i.test(icon.data)
        ? icon.data
        : "";
    return {
      id: String(raw.id || newId()),
      owner: owner,
      name: cleanText(raw.name, members[0].title || "卡片组", GROUP_NAME_LIMIT),
      members: members,
      cover: customCover
        ? { mode: "custom", data: customCover }
        : { mode: "latest" },
      icon: customIcon
        ? { mode: "custom", data: customIcon }
        : { mode: "default" },
      createdAt: Number(raw.createdAt) || Date.now(),
      updatedAt: Number(raw.updatedAt) || Date.now(),
    };
  }

  function normalizeState(raw) {
    var state = emptyState();
    if (!raw || typeof raw !== "object") return state;
    var seenMembers = Object.create(null);
    var groups = Array.isArray(raw.groups) ? raw.groups : [];
    for (var index = 0; index < groups.length; index += 1) {
      var group = normalizeGroup(groups[index]);
      if (!group) continue;
      group.members = group.members.filter(function (member) {
        var scopeKey = group.owner + "|" + member.key;
        if (seenMembers[scopeKey]) return false;
        seenMembers[scopeKey] = true;
        return true;
      });
      if (group.members.length >= 2) state.groups.push(group);
    }
    var collapsed = raw.collapsedOwners;
    if (collapsed && typeof collapsed === "object" && !Array.isArray(collapsed)) {
      Object.keys(collapsed).forEach(function (owner) {
        if (collapsed[owner] === true) state.collapsedOwners[owner] = true;
      });
    }
    return state;
  }

  function groupForMember(state, owner, key) {
    for (var index = 0; index < state.groups.length; index += 1) {
      var group = state.groups[index];
      if (group.owner !== owner) continue;
      for (var memberIndex = 0; memberIndex < group.members.length; memberIndex += 1) {
        if (group.members[memberIndex].key === key) return group;
      }
    }
    return null;
  }

  function groupById(state, groupId) {
    for (var index = 0; index < state.groups.length; index += 1) {
      if (state.groups[index].id === groupId) return state.groups[index];
    }
    return null;
  }

  function removeGroupMember(state, group, key) {
    if (!group) return false;
    var next = (group.members || []).filter(function (member) {
      return member.key !== key;
    });
    if (next.length === group.members.length) return false;
    group.members = next;
    group.updatedAt = Date.now();
    if (group.members.length < 2) {
      state.groups = state.groups.filter(function (item) {
        return item.id !== group.id;
      });
    }
    return true;
  }

  function mergeSources(state, owner, targetInfo, sourceInfo, defaultName) {
    var result = {
      changed: false,
      created: false,
      joinedExisting: false,
      groupId: null,
      group: null,
    };
    if (!state || !owner || !targetInfo || !sourceInfo) return result;
    if (targetInfo.owner && targetInfo.owner !== owner) return result;
    if (sourceInfo.owner && sourceInfo.owner !== owner) return result;
    if (targetInfo.kind === "group" && sourceInfo.kind === "group") {
      if (targetInfo.groupId === sourceInfo.groupId) return result;
    } else if (targetInfo.key && targetInfo.key === sourceInfo.key) {
      return result;
    }

    var targetGroup =
      targetInfo.kind === "group"
        ? groupById(state, targetInfo.groupId)
        : groupForMember(state, owner, targetInfo.key);
    var sourceGroup =
      sourceInfo.kind === "group"
        ? groupById(state, sourceInfo.groupId)
        : groupForMember(state, owner, sourceInfo.key);

    if (targetGroup && sourceGroup && targetGroup.id === sourceGroup.id) return result;
    if (targetInfo.kind === "group" && !targetGroup) return result;
    if (sourceInfo.kind === "group" && !sourceGroup) return result;

    var targetMember = targetInfo.kind === "group" ? null : memberFromInfo(targetInfo);
    var sourceMembers =
      sourceInfo.kind === "group" ? sourceGroup.members.slice() : [memberFromInfo(sourceInfo)];
    if (!targetMember && !targetGroup) return result;
    if (!sourceMembers.length || !sourceMembers[0].key) return result;

    var group = null;
    var previousMembers = null;
    if (targetGroup) {
      group = targetGroup;
      previousMembers = group.members.slice();
    } else if (sourceInfo.kind === "group" && sourceGroup) {
      group = sourceGroup;
      previousMembers = group.members.slice();
    } else {
      group = {
        id: newId(),
        owner: owner,
        name: cleanText(defaultName, targetMember && targetMember.title, GROUP_NAME_LIMIT),
        members: [],
        cover: { mode: "latest" },
        icon: { mode: "default" },
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      previousMembers = [];
      state.groups.push(group);
      result.created = true;
    }

    if (
      sourceInfo.kind !== "group" &&
      sourceGroup &&
      sourceGroup.id !== group.id
    ) {
      if (removeGroupMember(state, sourceGroup, sourceInfo.key)) {
        sourceMembers = sourceMembers.filter(function (member) {
          return member.key !== sourceInfo.key;
        });
      }
    }

    var nextMembers;
    if (targetGroup) {
      nextMembers = group.members.slice().concat(sourceMembers);
    } else if (sourceInfo.kind === "group" && sourceGroup) {
      nextMembers = (targetMember ? [targetMember] : []).concat(sourceGroup.members);
    } else {
      nextMembers = (targetMember ? [targetMember] : []).concat(sourceMembers);
    }

    var used = Object.create(null);
    group.members = nextMembers
      .filter(function (member) {
        return member && member.key && !used[member.key];
      })
      .map(function (member) {
        used[member.key] = true;
        return member;
      })
      .slice(0, MAX_GROUP_MEMBERS);

    if (group.members.length < 2) {
      state.groups = state.groups.filter(function (item) {
        return item.id !== group.id;
      });
      result.groupId = null;
      result.group = null;
      result.changed = previousMembers.length > 0 || result.created;
      result.created = false;
      return result;
    }

    if (
      sourceInfo.kind === "group" &&
      sourceGroup &&
      sourceGroup.id !== group.id
    ) {
      state.groups = state.groups.filter(function (item) {
        return item.id !== sourceGroup.id;
      });
    }

    group.updatedAt = Date.now();
    result.changed = true;
    result.joinedExisting = !!targetGroup || !!sourceGroup;
    result.groupId = group.id;
    result.group = group;
    return result;
  }

  function pruneOwnerGroups(state, owner, validKeys) {
    var changed = false;
    var kept = [];
    for (var index = 0; index < state.groups.length; index += 1) {
      var group = state.groups[index];
      if (group.owner !== owner) {
        kept.push(group);
        continue;
      }
      var members = group.members.filter(function (member) {
        return validKeys[member.key] === true;
      });
      if (members.length !== group.members.length) {
        changed = true;
        group.members = members;
        group.updatedAt = Date.now();
      }
      if (group.members.length >= 2) kept.push(group);
      else changed = true;
    }
    if (changed) state.groups = kept;
    return changed;
  }

  function mergeAll(state, owner, sources, defaultName) {
    var result = {
      changed: false,
      created: false,
      groupId: null,
      group: null,
      merged: 0,
    };
    if (!state || !owner || !Array.isArray(sources)) return result;
    var infos = sources.filter(function (source) {
      return source && source.kind;
    });
    if (infos.length < 2) return result;

    var targetGroup = null;
    for (var index = 0; index < infos.length; index += 1) {
      if (infos[index].kind !== "group") continue;
      targetGroup = groupById(state, infos[index].groupId);
      if (targetGroup) break;
    }

    var targetInfo = null;
    if (targetGroup) {
      targetInfo = {
        kind: "group",
        owner: owner,
        groupId: targetGroup.id,
        title: targetGroup.name,
      };
      for (var targetIndex = 0; targetIndex < infos.length; targetIndex += 1) {
        var targetSource = infos[targetIndex];
        if (targetSource.kind === "group" && targetSource.groupId === targetGroup.id) {
          continue;
        }
        var targetOutcome = mergeSources(
          state,
          owner,
          targetInfo,
          targetSource,
          targetGroup.name,
        );
        if (!targetOutcome.changed) continue;
        result.changed = true;
        result.merged += 1;
        if (targetOutcome.group) targetGroup = targetOutcome.group;
      }
    } else {
      var firstOutcome = mergeSources(
        state,
        owner,
        infos[0],
        infos[1],
        defaultName || infos[0].title || "卡片组",
      );
      if (!firstOutcome.changed) return result;
      result.changed = true;
      result.created = !!firstOutcome.created;
      result.merged = 2;
      targetGroup = firstOutcome.group;
      if (targetGroup) {
        targetInfo = {
          kind: "group",
          owner: owner,
          groupId: targetGroup.id,
          title: targetGroup.name,
        };
        for (var restIndex = 2; restIndex < infos.length; restIndex += 1) {
          var restOutcome = mergeSources(
            state,
            owner,
            targetInfo,
            infos[restIndex],
            targetGroup.name,
          );
          if (!restOutcome.changed) continue;
          result.changed = true;
          result.merged += 1;
          if (restOutcome.group) targetGroup = restOutcome.group;
        }
      }
    }

    if (targetGroup) {
      result.groupId = targetGroup.id;
      result.group = targetGroup;
    }
    return result;
  }

  function moveSourcesToGroup(state, owner, targetGroupId, sources) {
    var result = {
      changed: false,
      groupId: null,
      group: null,
      moved: 0,
    };
    var targetGroup = state && groupById(state, targetGroupId);
    if (!targetGroup || targetGroup.owner !== owner || !Array.isArray(sources)) return result;
    var targetInfo = {
      kind: "group",
      owner: owner,
      groupId: targetGroup.id,
      title: targetGroup.name,
    };
    for (var index = 0; index < sources.length; index += 1) {
      var source = sources[index];
      if (!source || !source.kind) continue;
      if (source.kind === "group" && source.groupId === targetGroup.id) continue;
      var outcome = mergeSources(state, owner, targetInfo, source, targetGroup.name);
      if (!outcome.changed) continue;
      result.changed = true;
      result.moved += 1;
      if (outcome.group) targetGroup = outcome.group;
    }
    if (result.changed) {
      targetGroup = groupById(state, targetGroup.id) || targetGroup;
      result.groupId = targetGroup.id;
      result.group = targetGroup;
    }
    return result;
  }

  function renameGroup(state, groupId, name) {
    var group = groupById(state, groupId);
    if (!group) return false;
    var nextName = cleanText(name, group.name, GROUP_NAME_LIMIT);
    if (nextName === group.name) return false;
    group.name = nextName;
    group.updatedAt = Date.now();
    return true;
  }

  function dissolveGroup(state, groupId) {
    var before = state.groups.length;
    state.groups = state.groups.filter(function (group) {
      return group.id !== groupId;
    });
    return state.groups.length !== before;
  }

  function setGroupCover(state, groupId, mode, data) {
    var group = groupById(state, groupId);
    if (!group) return false;
    if (mode === "custom" && typeof data === "string" && /^data:image\//i.test(data)) {
      group.cover = { mode: "custom", data: data };
      group.updatedAt = Date.now();
      return true;
    }
    if (mode === "latest") {
      if (group.cover && group.cover.mode === "latest") return false;
      group.cover = { mode: "latest" };
      group.updatedAt = Date.now();
      return true;
    }
    return false;
  }

  function setGroupIcon(state, groupId, mode, data) {
    var group = groupById(state, groupId);
    if (!group) return false;
    if (mode === "custom" && typeof data === "string" && /^data:image\//i.test(data)) {
      group.icon = { mode: "custom", data: data };
      group.updatedAt = Date.now();
      return true;
    }
    if (mode === "default") {
      if (group.icon && group.icon.mode === "default") return false;
      group.icon = { mode: "default" };
      group.updatedAt = Date.now();
      return true;
    }
    return false;
  }

  function mergeGroupSets(localGroups, remoteGroups) {
    var byId = Object.create(null);
    var order = [];
    function put(group) {
      if (!group || typeof group !== "object" || !group.id) return;
      var key = String(group.id);
      var existing = byId[key];
      if (!existing) {
        byId[key] = group;
        order.push(key);
        return;
      }
      if ((Number(group.updatedAt) || 0) > (Number(existing.updatedAt) || 0)) {
        byId[key] = group;
      }
    }
    (Array.isArray(remoteGroups) ? remoteGroups : []).forEach(put);
    (Array.isArray(localGroups) ? localGroups : []).forEach(put);
    return order.map(function (key) {
      return byId[key];
    });
  }

  function createRenderGate(options) {
    var settleMs = Math.max(0, Number(options && options.settleMs) || 4000);
    var stableNeeded = Math.max(1, Number(options && options.stableNeeded) || 2);
    var owners = Object.create(null);
    return {
      observe: function (owner, count, now) {
        var at = Number.isFinite(now) ? now : Date.now();
        var size = Math.max(0, Number(count) || 0);
        var gate = owners[owner];
        if (!gate) {
          gate = owners[owner] = { max: size, stable: 0, since: at, settled: false };
        }
        if (size > gate.max) {
          gate.max = size;
          gate.stable = 0;
          return false;
        }
        if (size < gate.max) {
          gate.stable = 0;
          return false;
        }
        gate.stable += 1;
        if (!gate.settled && gate.stable >= stableNeeded && at - gate.since >= settleMs) {
          gate.settled = true;
        }
        return gate.settled;
      },
      reset: function (owner) {
        if (owner == null) owners = Object.create(null);
        else delete owners[owner];
      },
      state: function (owner) {
        return owners[owner] || null;
      },
    };
  }

  var MODEL = {
    VERSION: VERSION,
    STORAGE_KEY: STORAGE_KEY,
    emptyState: emptyState,
    normalizeState: normalizeState,
    memberFromInfo: memberFromInfo,
    groupById: groupById,
    groupForMember: groupForMember,
    mergeSources: mergeSources,
    mergeAll: mergeAll,
    moveSourcesToGroup: moveSourcesToGroup,
    pruneOwnerGroups: pruneOwnerGroups,
    renameGroup: renameGroup,
    dissolveGroup: dissolveGroup,
    setGroupCover: setGroupCover,
    setGroupIcon: setGroupIcon,
    mergeGroupSets: mergeGroupSets,
    createRenderGate: createRenderGate,
    copy: clone,
  };

  if (typeof globalThis !== "undefined") globalThis.__HCG_TEST__ = MODEL;
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (window[UI_KEY]) return;
  window[UI_KEY] = { version: VERSION };

  var state = loadState();
  var activeGroupId = null;
  var scheduled = false;
  var observer = null;
  var dialog = null;
  var menu = null;
  var menuSource = null;
  var nativeMenuSource = null;
  var nativeMenuSourceKey = null;
  var nativeMenuAttachedKey = null;
  var nativeMenuFallbackTimer = null;
  var navIconState = new WeakMap();
  var remoteGroupsVersion = null;
  var groupsPushTimer = null;
  var groupsPullBusy = false;
  var pendingInitialGroupsPush = false;
  var toastTimer = null;
  var nativeAppHeaderCache = null;
  var nativeAppHeaderClasses = "";
  var nativeTitleClass = "";
  var nativeCountClass = "";
  var selectionMode = false;
  var selectedOwner = null;
  var selectedKeys = Object.create(null);
  var renderGate = MODEL.createRenderGate({ settleMs: 4000, stableNeeded: 2 });

  function readRawState() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function loadState() {
    return MODEL.normalizeState(readRawState());
  }

  function persistState(syncGroups) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      if (syncGroups !== false) scheduleGroupsPush();
      return true;
    } catch {
      showToast("分组暂时无法保存");
      return false;
    }
  }

  function scheduleGroupsPush() {
    if (groupsPushTimer != null) clearTimeout(groupsPushTimer);
    groupsPushTimer = setTimeout(function () {
      groupsPushTimer = null;
      pushGroupsToHost();
    }, 150);
  }

  async function groupsHeaders(extra) {
    var headers = Object.assign({}, extra || {});
    try {
      var token = await window.platform?.getServerToken?.();
      if (token) headers.Authorization = "Bearer " + token;
    } catch {
      // The host route is optional; localStorage remains the fallback.
    }
    return headers;
  }

  async function groupsEndpoint() {
    try {
      var port = await window.platform?.getServerPort?.();
      if (Number.isFinite(Number(port)) && Number(port) > 0) {
        return "http://127.0.0.1:" + Number(port) + GROUPS_ENDPOINT;
      }
    } catch {
      // Fall back to the page's own origin.
    }
    return GROUPS_ENDPOINT;
  }

  async function pushGroupsToHost() {
    try {
      var response = await fetch(await groupsEndpoint(), {
        method: "PUT",
        credentials: "same-origin",
        headers: await groupsHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          groups: state.groups,
          baseVersion: Number.isFinite(remoteGroupsVersion) ? remoteGroupsVersion : null,
        }),
      });
      if (response.status === 409) {
        var conflict = await response.json().catch(function () {
          return null;
        });
        if (conflict && Number.isFinite(conflict.version)) {
          remoteGroupsVersion = conflict.version;
          if (Array.isArray(conflict.groups)) {
            var merged = MODEL.mergeGroupSets(state.groups, conflict.groups);
            state = MODEL.normalizeState({
              version: 1,
              groups: merged,
              collapsedOwners: state.collapsedOwners,
            });
            if (activeGroupId && !MODEL.groupById(state, activeGroupId)) activeGroupId = null;
            persistState(false);
            scheduleSync();
            scheduleGroupsPush();
          }
        }
        return false;
      }
      if (!response.ok) return false;
      var data = await response.json();
      if (Number.isFinite(data?.version)) remoteGroupsVersion = data.version;
      pendingInitialGroupsPush = false;
      return true;
    } catch {
      return false;
    }
  }

  function adoptRemoteGroups(groups) {
    state = MODEL.normalizeState({
      version: 1,
      groups: Array.isArray(groups) ? groups : [],
      collapsedOwners: state.collapsedOwners,
    });
    if (activeGroupId && !MODEL.groupById(state, activeGroupId)) activeGroupId = null;
    persistState(false);
    scheduleSync();
  }

  async function pullGroupsFromHost(initial) {
    if (groupsPullBusy) return;
    groupsPullBusy = true;
    try {
      if (pendingInitialGroupsPush) {
        var pushed = await pushGroupsToHost();
        if (!pushed && initial) return;
        if (!pushed) return;
      }
      var response = await fetch(await groupsEndpoint(), {
        method: "GET",
        credentials: "same-origin",
        headers: await groupsHeaders({ Accept: "application/json" }),
      });
      if (!response.ok) return;
      var data = await response.json();
      if (!Number.isFinite(data?.version)) return;
      var remoteGroups = Array.isArray(data.groups) ? data.groups : [];
      if (initial) {
        remoteGroupsVersion = data.version;
        if (remoteGroups.length > 0) {
          var mergedInitial = MODEL.mergeGroupSets(state.groups, remoteGroups);
          var remoteState = MODEL.normalizeState({ version: 1, groups: remoteGroups });
          var nextState = MODEL.normalizeState({
            version: 1,
            groups: mergedInitial,
            collapsedOwners: state.collapsedOwners,
          });
          var localAhead =
            JSON.stringify(nextState.groups) !== JSON.stringify(remoteState.groups);
          state = nextState;
          if (activeGroupId && !MODEL.groupById(state, activeGroupId)) activeGroupId = null;
          persistState(false);
          scheduleSync();
          if (localAhead) {
            pendingInitialGroupsPush = true;
            await pushGroupsToHost();
          }
          return;
        }
        if (state.groups.length > 0) {
          pendingInitialGroupsPush = true;
          await pushGroupsToHost();
        }
        return;
      }
      if (data.version === remoteGroupsVersion) return;
      if (selectionMode || dialog) return;
      remoteGroupsVersion = data.version;
      adoptRemoteGroups(remoteGroups);
    } catch {
      // The renderer still works from localStorage when the host route is unavailable.
    } finally {
      groupsPullBusy = false;
    }
  }

  function startGroupsSync() {
    pullGroupsFromHost(true);
    window.setInterval(function () {
      if (document.visibilityState === "hidden") return;
      pullGroupsFromHost(false);
    }, 2000);
    window.addEventListener("focus", function () {
      pullGroupsFromHost(false);
    });
  }

  function setHidden(element, hidden) {
    if (!element) return;
    element.classList.toggle("hcg-hidden", !!hidden);
  }

  function closestGrid(node) {
    return node && node.closest ? node.closest("[data-card-center-grid]") : null;
  }

  function isOverview(grid) {
    if (!grid || !grid.hasAttribute("data-card-center-owner")) return false;
    if (grid.hasAttribute("data-card-center-open-app")) return false;
    return !grid.hasAttribute("data-card-center-trash-grid");
  }

  function directGridChild(node, grid) {
    var current = node;
    while (current && current.parentElement && current.parentElement !== grid) {
      current = current.parentElement;
    }
    return current && current.parentElement === grid ? current : null;
  }

  function readStackInfo(root, owner) {
    var appId = root.getAttribute("data-card-center-app-stack") || "";
    if (!appId) return null;
    var nameNode = root.querySelector('[class*="cardCenterStackName"]');
    var countNode = root.querySelector('[class*="cardCenterStackCount"]');
    var title = cleanText(
      nameNode && nameNode.textContent,
      appId,
      80,
    );
    var count = Math.max(1, Number.parseInt(countNode && countNode.textContent, 10) || 1);
    return {
      kind: "stack",
      el: root,
      owner: owner,
      key: "stack:" + owner + ":" + appId,
      appId: appId,
      title: title,
      count: count,
    };
  }

  function readItemInfo(root, owner) {
    var tile =
      root.matches && root.matches("[data-card-center-definition-id]")
        ? root
        : root.querySelector("[data-card-center-definition-id]");
    if (!tile) return null;
    var definitionId = tile.getAttribute("data-card-center-definition-id") || "";
    var entityId = tile.getAttribute("data-card-center-entity-id") || "";
    var pluginId = (tile.getAttribute("data-card-center-plugin-id") || "").trim();
    var pluginCardId = (tile.getAttribute("data-card-center-plugin-card-id") || "").trim();
    var seedId = entityId || definitionId;
    var pluginSurface = (tile.getAttribute("data-card-center-plugin-surface") || "").trim();
    var surface =
      (tile.getAttribute("data-card-center-surface") || "card").trim() || "card";
    if (pluginId && pluginCardId) {
      seedId = "plugin:" + pluginId + ":card:" + pluginCardId;
    } else if (pluginId) {
      seedId =
        "plugin:" +
        pluginId +
        ":" +
        (pluginSurface || (surface === "page" ? "page" : "widget"));
    } else if (definitionId.indexOf("builtin:") === 0) {
      seedId = definitionId.slice("builtin:".length);
    }
    var titleNode = root.querySelector("[data-card-center-title]");
    var title = cleanText(
      (titleNode && titleNode.textContent) || tile.getAttribute("aria-label"),
      definitionId || "未命名卡片",
      80,
    );
    return {
      kind: "item",
      el: root,
      owner: owner,
      key: "item:" + owner + ":" + (entityId || definitionId),
      appId: tile.getAttribute("data-card-center-plugin-id") || null,
      seedId: seedId,
      definitionId: definitionId,
      entityId: entityId,
      surface: surface,
      title: title,
      count: 1,
    };
  }

  function readGroupInfo(group, root, owner) {
    if (!group) return null;
    return {
      kind: "group",
      el: root,
      owner: owner,
      key: "group:" + group.id,
      groupId: group.id,
      title: group.name,
      count: group.members.reduce(function (sum, member) {
        return sum + (Number(member.count) || 1);
      }, 0),
    };
  }

  function sourceAt(node, grid) {
    if (!node || !grid) return null;
    var owner = grid.getAttribute("data-card-center-owner");
    var groupTile = node.closest ? node.closest("[data-hcg-group-tile]") : null;
    if (groupTile && grid.contains(groupTile)) {
      var groupId = groupTile.getAttribute("data-hcg-group-id");
      return readGroupInfo(MODEL.groupById(state, groupId), groupTile, owner);
    }
    var root = directGridChild(node, grid);
    if (!root || !grid.contains(root) || root.hasAttribute("data-hcg-group-tile")) {
      return null;
    }
    if (root.hasAttribute("data-card-center-app-stack")) {
      return readStackInfo(root, owner);
    }
    return readItemInfo(root, owner);
  }

  function collectSources(grid) {
    var owner = grid.getAttribute("data-card-center-owner");
    var sources = [];
    Array.prototype.forEach.call(grid.children, function (child) {
      if (
        child.hasAttribute("data-card-center-overview-header") ||
        child.hasAttribute("data-hcg-group-view-header") ||
        child.hasAttribute("data-hcg-hint") ||
        child.hasAttribute("data-hcg-selection-bar") ||
        child.hasAttribute("data-hcg-group-tile")
      ) {
        return;
      }
      if (child.hasAttribute("data-card-center-app-stack")) {
        var stack = readStackInfo(child, owner);
        if (stack) sources.push(stack);
        return;
      }
      var info = readItemInfo(child, owner);
      if (info) sources.push(info);
    });
    return sources;
  }

  function ensureStyle() {
    if (document.getElementById("hana-card-groups-style")) return;
    var style = document.createElement("style");
    style.id = "hana-card-groups-style";
    style.textContent = `
.hcg-hidden{display:none!important}
.hcg-nav-hidden{display:none!important}
[data-card-center-manager-nav] button[aria-pressed="true"] > span:first-child,
[data-card-center-manager-nav] button[data-hcg-nav-active="true"] > span:first-child{background:var(--accent)!important;opacity:1!important;box-shadow:0 0 0 3px var(--accent-light,rgba(83,125,150,.14))!important}
[data-hcg-nav-icon="group"] svg{display:block;width:16px!important;height:16px!important}
[data-hcg-nav-icon="group"] img{display:block;width:16px!important;height:16px!important;object-fit:cover;border-radius:4px}
[data-hcg-nav-icon="group"] img{display:block;width:16px;height:16px;object-fit:cover;border-radius:4px}
  .hcg-group-cell{position:relative;display:flex;flex-direction:column;min-width:0}
.hcg-stack{position:relative;width:var(--card-center-app-tile-width,100%);margin-inline:auto;aspect-ratio:2/3}
.hcg-stack[data-stack-hovered] .hcg-group-icon{translate:-50% calc(30% + 3px);scale:1.05}
.hcg-layer{position:absolute;inset:0;transform-origin:center;transition:translate var(--duration-stack-spring,.56s) var(--ease-stack-spring,ease-out) calc(var(--duration-stack-stagger,35ms) * var(--stack-slot,0)),rotate var(--duration-stack-spring,.56s) var(--ease-stack-spring,ease-out) calc(var(--duration-stack-stagger,35ms) * var(--stack-slot,0))}
.hcg-face{position:relative;display:block;width:100%;height:100%;overflow:hidden;pointer-events:none}
.hcg-custom-face{background-color:var(--bg-layer-2,#f4efe6);background-position:center;background-repeat:no-repeat;background-size:cover}
.hcg-face *{pointer-events:none!important;user-select:none!important}
.hcg-face input,.hcg-face textarea,.hcg-face select,.hcg-face button{tab-size:4}
.hcg-group-icon{position:absolute;left:50%;bottom:0;z-index:10;display:inline-flex;padding:var(--space-2,2px);border-radius:calc(var(--radius-lg,12px) * var(--corner-radius-scale,1));corner-shape:squircle;background:var(--bg-card,#fff);box-shadow:var(--shadow-stack-front,0 4px 12px rgba(0,0,0,.12));translate:-50% 30%;transition:translate var(--duration-stack-spring,.56s) var(--ease-stack-spring,ease-out),scale var(--duration-stack-spring,.56s) var(--ease-stack-spring,ease-out);pointer-events:none}
.hcg-group-icon img{display:block;width:28px;height:28px;object-fit:cover;border-radius:calc(var(--radius-card,10px) * var(--corner-radius-scale,1))}
.hcg-group-icon svg{display:block;width:16px;height:16px}
.hcg-group-icon.hcg-default-icon{background:var(--bg-card,#fff);color:var(--text);border:0;box-shadow:var(--shadow-stack-front,0 4px 12px rgba(0,0,0,.12))}
  .hcg-grid-icon{display:block;flex:none;width:16px!important;height:16px!important;stroke:currentColor;fill:none;stroke-linejoin:round;stroke-linecap:round}
.hcg-builtin-icon{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;box-sizing:border-box;border:1px solid var(--border-muted,var(--border));border-radius:calc(var(--radius-card,10px) * var(--corner-radius-scale,1));corner-shape:squircle;background:var(--bg-card,#fff);color:var(--text)}
.hcg-builtin-icon .hcg-grid-icon{width:16px!important;height:16px!important}
.hcg-label{display:flex;justify-content:center;align-items:baseline;gap:var(--space-4,4px);min-width:0;margin-top:var(--space-12,12px);font-size:var(--fs-caption,12px);color:var(--text-muted)}
.hcg-name{overflow:hidden;color:var(--text);font-family:var(--font-ui);font-weight:500;text-overflow:ellipsis;white-space:nowrap}
.hcg-count{flex-shrink:0}
.hcg-group-hit{position:absolute;inset:-6px;z-index:20;padding:0;border:0;border-radius:calc(var(--radius-lg,10px) * var(--corner-radius-scale,1));corner-shape:squircle;background:transparent;cursor:default}
.hcg-group-hit:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.hcg-selection-bar{grid-column:1/-1;display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;padding:6px 7px;border:1px solid var(--border-l2,var(--border));border-radius:10px;background:var(--bg-card,#fff);box-shadow:var(--shadow-sm,0 3px 12px rgba(0,0,0,.06));font-family:var(--font-ui);font-size:12px}
.hcg-selection-count{flex:0 0 auto;padding:0 4px;color:var(--text);font-weight:500;white-space:nowrap}
.hcg-selection-hint{min-width:0;flex:1 1 120px;overflow:hidden;color:var(--text-muted);font-size:11px;text-overflow:ellipsis;white-space:nowrap}
.hcg-selection-actions{display:inline-flex;align-items:center;gap:4px;flex:0 0 auto}
.hcg-selection-button{height:27px;padding:0 9px;border:1px solid var(--border-l2,var(--border));border-radius:7px;corner-shape:squircle;background:transparent;color:var(--text);font:inherit;font-size:11.5px;cursor:default}
.hcg-selection-button:hover:not(:disabled){background:var(--overlay-subtle,rgba(0,0,0,.045))}
.hcg-selection-button.primary{border-color:transparent;background:var(--accent);color:#fff}
.hcg-selection-button.primary:hover:not(:disabled){background:var(--accent-hover,var(--accent));filter:brightness(1.04)}
.hcg-selection-button.ghost{border-color:transparent;color:var(--text-muted)}
.hcg-selection-button.danger{color:var(--danger)}
.hcg-selection-button:disabled{opacity:.35;cursor:default}
.hcg-select-host{position:relative}
[data-hcg-selected="true"]{outline:2px solid var(--accent);outline-offset:4px}
.hcg-select-check{position:absolute;top:6px;right:6px;z-index:60;display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border:2px solid var(--bg-card,#fff);border-radius:50%;background:var(--accent);color:#fff;box-shadow:0 2px 8px rgba(0,0,0,.2);pointer-events:none}
.hcg-select-check svg{display:block;width:13px;height:13px;stroke:currentColor;stroke-width:2.4;fill:none;stroke-linecap:round;stroke-linejoin:round}
.hcg-group-view-header{grid-column:1/-1;display:flex;align-items:center;gap:var(--space-8,8px);min-width:0}
.hcg-back{display:inline-flex;align-items:center;justify-content:center;gap:var(--space-4,4px);min-height:28px;padding:0 var(--space-8,8px);border:0;border-radius:calc(var(--radius-input,10px) * var(--corner-radius-scale,1));corner-shape:squircle;background:transparent;color:var(--text);font-family:var(--font-ui);font-size:var(--fs-ui,13px);font-weight:400;line-height:1.4;cursor:default;transition:background var(--duration-fast,.16s) var(--ease-out,ease),color var(--duration-fast,.16s) var(--ease-out,ease)}
.hcg-back:hover{background:var(--overlay-subtle,rgba(0,0,0,.045));color:var(--text)}
.hcg-back:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.hcg-back svg{display:block;width:16px;height:16px;flex-shrink:0}
.hcg-group-header-icon{flex:0 0 auto}
.hcg-group-header-icon img{display:block;width:100%;height:100%;object-fit:cover;border-radius:inherit}
.hcg-group-view-name{overflow:hidden;color:var(--text);font-family:var(--font-ui);font-size:var(--fs-body,14px);font-weight:500;text-overflow:ellipsis;white-space:nowrap}
.hcg-group-view-count{flex-shrink:0;color:var(--text-muted);font-size:var(--fs-hint,11px)}
.hcg-header-hint{flex:0 0 auto;margin-inline-start:auto;color:var(--text-muted);font-size:var(--fs-hint,11px);white-space:nowrap;opacity:.8}
.hcg-dialog-mask{position:fixed;inset:0;z-index:100000;display:grid;place-items:center;padding:24px;background:rgba(26,22,18,.2);backdrop-filter:blur(3px)}
.hcg-dialog{width:min(340px,calc(100vw - 32px));box-sizing:border-box;padding:18px;border:1px solid var(--border-l2,var(--border));border-radius:16px;corner-shape:squircle;background:var(--bg-card,#fff);color:var(--text);box-shadow:var(--shadow-lg,0 18px 60px rgba(0,0,0,.2));font-family:var(--font-ui);font-size:13px}
.hcg-dialog-title{font-size:15px;font-weight:600;margin:0 0 10px}
.hcg-dialog-input{width:100%;box-sizing:border-box;height:36px;padding:0 10px;border:1px solid var(--border-l2,var(--border));border-radius:9px;background:var(--bg-layer-1,var(--bg-card));color:var(--text);font:inherit;outline:none}
.hcg-dialog-input:focus{border-color:var(--accent);box-shadow:0 0 0 2px var(--accent-light,rgba(83,125,150,.12))}
.hcg-dialog-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:14px}
.hcg-button{height:30px;padding:0 12px;border:1px solid transparent;border-radius:8px;corner-shape:squircle;font:inherit;font-size:12px;cursor:default}
.hcg-button.primary{background:var(--accent);color:#fff}
.hcg-button.primary:hover{background:var(--accent-hover,var(--accent))}
.hcg-button.secondary{border-color:var(--border-l2,var(--border));background:transparent;color:var(--text)}
.hcg-button.secondary:hover{background:var(--overlay-subtle,rgba(0,0,0,.04))}
.hcg-menu{position:fixed;z-index:100001;min-width:132px;padding:5px;border:1px solid var(--border-l2,var(--border));border-radius:10px;background:var(--bg-card,#fff);box-shadow:var(--shadow-lg,0 12px 36px rgba(0,0,0,.18));font-family:var(--font-ui);font-size:12px}
.hcg-menu button{display:block;width:100%;padding:7px 9px;border:0;border-radius:7px;background:transparent;color:var(--text);font:inherit;text-align:left;cursor:default}
.hcg-menu button:hover{background:var(--overlay-subtle,rgba(0,0,0,.05))}
.hcg-menu button.danger{color:var(--danger)}
.hcg-menu button.accent{color:var(--accent);font-weight:550}
.hcg-menu-separator{height:1px;margin:4px 2px;background:var(--border-l1,var(--border));opacity:.72}
.hcg-native-menu-item{display:flex;align-items:center;width:100%;min-height:32px;padding:6px 8px;border:0;border-radius:var(--radius-sm,8px);background:transparent;color:var(--text);font:inherit;font-size:var(--fs-ui,13px);text-align:left;cursor:default}
.hcg-native-menu-item:hover{background:var(--overlay-subtle,rgba(0,0,0,.045))}
.hcg-dialog-note{margin:-2px 0 10px;color:var(--text-muted);font-size:11.5px;line-height:1.5}
.hcg-move-list{display:flex;max-height:280px;flex-direction:column;gap:5px;overflow:auto;margin-top:8px;padding-right:2px}
.hcg-move-option{display:flex;align-items:center;gap:9px;width:100%;padding:8px 9px;border:1px solid var(--border-l1,var(--border));border-radius:9px;background:transparent;color:var(--text);font:inherit;text-align:left;cursor:default}
.hcg-move-option:hover{background:var(--overlay-subtle,rgba(0,0,0,.045))}
.hcg-move-option:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
.hcg-move-icon{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;flex:0 0 28px;border:1px solid var(--border-muted,var(--border));border-radius:8px;background:var(--bg-card,#fff);color:var(--text)}
.hcg-move-icon img{width:20px;height:20px;object-fit:cover;border-radius:5px}
  .hcg-move-icon svg{width:16px;height:16px;stroke:currentColor;stroke-width:1.8;fill:none;stroke-linejoin:round;stroke-linecap:round}
.hcg-move-copy{display:flex;min-width:0;flex:1 1 auto;flex-direction:column;gap:1px}
.hcg-move-name{overflow:hidden;font-size:12.5px;font-weight:500;text-overflow:ellipsis;white-space:nowrap}
.hcg-move-meta{color:var(--text-muted);font-size:10.5px}
.hcg-toast{position:fixed;left:50%;bottom:30px;z-index:100002;max-width:min(420px,calc(100vw - 40px));padding:8px 14px;border:1px solid var(--border-l2,var(--border));border-radius:999px;background:var(--bg-card,#fff);color:var(--text);box-shadow:var(--shadow-lg,0 10px 30px rgba(0,0,0,.16));font-family:var(--font-ui);font-size:12px;line-height:1.4;translate:-50% 12px;opacity:0;transition:opacity .16s ease,translate .16s ease;pointer-events:none}
.hcg-toast.visible{translate:-50% 0;opacity:1}
@media (max-width: 720px){.hcg-header-hint{display:none}.hcg-dialog{padding:16px}}
@media (prefers-reduced-motion: reduce){.hcg-layer,.hcg-group-icon,.hcg-toast{transition:none}}
`;
    document.head.appendChild(style);
  }

  function showToast(message) {
    var node = document.querySelector(".hcg-toast");
    if (!node) {
      node = document.createElement("div");
      node.className = "hcg-toast";
      document.body.appendChild(node);
    }
    node.textContent = message;
    node.classList.add("visible");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      node.classList.remove("visible");
    }, 1800);
  }

  function closeDialog() {
    if (!dialog) return;
    if (dialog.mask && dialog.mask.parentNode) dialog.mask.parentNode.removeChild(dialog.mask);
    dialog = null;
  }

  function openNameDialog(title, initialValue, onSave, onCancel) {
    closeDialog();
    closeMenu();
    var mask = document.createElement("div");
    mask.className = "hcg-dialog-mask";
    var panel = document.createElement("div");
    panel.className = "hcg-dialog";
    var heading = document.createElement("h3");
    heading.className = "hcg-dialog-title";
    heading.textContent = title;
    var input = document.createElement("input");
    input.className = "hcg-dialog-input";
    input.value = initialValue || "";
    input.maxLength = GROUP_NAME_LIMIT;
    input.placeholder = "给卡片组起个名字";
    var actions = document.createElement("div");
    actions.className = "hcg-dialog-actions";
    var cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "hcg-button secondary";
    cancel.textContent = "取消";
    var save = document.createElement("button");
    save.type = "button";
    save.className = "hcg-button primary";
    save.textContent = "保存";
    actions.appendChild(cancel);
    actions.appendChild(save);
    panel.appendChild(heading);
    panel.appendChild(input);
    panel.appendChild(actions);
    mask.appendChild(panel);
    document.body.appendChild(mask);
    dialog = { mask: mask, input: input };

    function done(value) {
      closeDialog();
      if (value === null) {
        if (onCancel) onCancel();
      } else if (onSave) {
        onSave(value);
      }
    }

    save.addEventListener("click", function () {
      done(input.value);
    });
    cancel.addEventListener("click", function () {
      done(null);
    });
    mask.addEventListener("pointerdown", function (event) {
      if (event.target === mask) done(null);
    });
    input.addEventListener("keydown", function (event) {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        done(input.value);
      } else if (event.key === "Escape") {
        event.stopPropagation();
        done(null);
      }
    });
    setTimeout(function () {
      input.focus();
      input.select();
    }, 0);
  }

  function openMoveDialog(sources, groups, onPick) {
    closeDialog();
    closeMenu();
    var mask = document.createElement("div");
    mask.className = "hcg-dialog-mask";
    var panel = document.createElement("div");
    panel.className = "hcg-dialog";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    var heading = document.createElement("h3");
    heading.className = "hcg-dialog-title";
    heading.textContent = "移动到卡片组";
    var note = document.createElement("p");
    note.className = "hcg-dialog-note";
    note.textContent = "把所选的 " + sources.length + " 项并入一个已有卡片组。";
    panel.appendChild(heading);
    panel.appendChild(note);

    if (!groups.length) {
      var empty = document.createElement("p");
      empty.className = "hcg-dialog-note";
      empty.textContent = "当前分类还没有其他卡片组。先多选两张卡，点「合并」创建一个。";
      panel.appendChild(empty);
    } else {
      var list = document.createElement("div");
      list.className = "hcg-move-list";
      groups
        .slice()
        .sort(function (left, right) {
          return String(left.name || "").localeCompare(
            String(right.name || ""),
            "zh-CN",
          );
        })
        .forEach(function (group) {
          var option = document.createElement("button");
          option.type = "button";
          option.className = "hcg-move-option";
          option.setAttribute("data-hcg-move-group", group.id);
          var icon = document.createElement("span");
          icon.className = "hcg-move-icon";
          icon.innerHTML = groupGlyphHtml(group, GRID_SVG);
          var copy = document.createElement("span");
          copy.className = "hcg-move-copy";
          var name = document.createElement("span");
          name.className = "hcg-move-name";
          name.textContent = group.name;
          var meta = document.createElement("span");
          meta.className = "hcg-move-meta";
          meta.textContent =
            group.members.reduce(function (sum, member) {
              return sum + (Number(member.count) || 1);
            }, 0) + " 张卡";
          copy.appendChild(name);
          copy.appendChild(meta);
          option.appendChild(icon);
          option.appendChild(copy);
          option.addEventListener("click", function () {
            closeDialog();
            onPick(group);
          });
          list.appendChild(option);
        });
      panel.appendChild(list);
    }

    var actions = document.createElement("div");
    actions.className = "hcg-dialog-actions";
    var cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "hcg-button secondary";
    cancel.textContent = "取消";
    cancel.addEventListener("click", closeDialog);
    actions.appendChild(cancel);
    panel.appendChild(actions);
    mask.appendChild(panel);
    mask.addEventListener("pointerdown", function (event) {
      if (event.target === mask) closeDialog();
    });
    document.body.appendChild(mask);
    dialog = { mask: mask, input: null };
  }

  function closeMenu() {
    if (!menu || !menu.parentNode) {
      menu = null;
      menuSource = null;
      return;
    }
    menu.parentNode.removeChild(menu);
    menu = null;
    menuSource = null;
  }

  function clearNativeMenuFallback() {
    if (nativeMenuFallbackTimer == null) return;
    clearTimeout(nativeMenuFallbackTimer);
    nativeMenuFallbackTimer = null;
  }

  function nativeMenuItemSample(root) {
    if (!root) return null;
    var items = root.querySelectorAll(".context-menu-item");
    for (var index = items.length - 1; index >= 0; index -= 1) {
      var item = items[index];
      if (!item.closest(".context-menu-submenu") && !item.hasAttribute("disabled")) {
        return item;
      }
    }
    return null;
  }

  function appendNativeMultiSelect() {
    var root = document.querySelector(".context-menu");
    if (!root) {
      if (nativeMenuAttachedKey) {
        nativeMenuSource = null;
        nativeMenuSourceKey = null;
        nativeMenuAttachedKey = null;
      }
      return false;
    }
    var source = nativeMenuSource;
    if (!source) return true;
    if (!source.el || !source.el.isConnected) {
      nativeMenuSource = null;
      nativeMenuSourceKey = null;
      nativeMenuAttachedKey = null;
      return true;
    }
    clearNativeMenuFallback();
    var existing = root.querySelector("[data-hcg-native-multi]");
    var currentKey = nativeMenuSourceKey || source.key || "";
    if (existing && nativeMenuAttachedKey === currentKey) {
      var currentLabel = existing.querySelector(".context-menu-label");
      var nextLabel = selectionMode ? "取消多选" : "多选";
      if (currentLabel && currentLabel.textContent !== nextLabel) {
        currentLabel.textContent = nextLabel;
      }
      return true;
    }
    Array.prototype.forEach.call(
      root.querySelectorAll("[data-hcg-native-multi], [data-hcg-native-divider]"),
      function (node) {
        node.remove();
      },
    );
    nativeMenuAttachedKey = currentKey;
    var sample = nativeMenuItemSample(root);
    var item;
    if (sample) {
      item = sample.cloneNode(true);
      while (item.firstChild) item.removeChild(item.firstChild);
      item.removeAttribute("data-testid");
      item.removeAttribute("data-highlighted");
      item.removeAttribute("data-selected");
      item.removeAttribute("data-disabled");
      item.removeAttribute("aria-checked");
      item.removeAttribute("aria-haspopup");
      item.removeAttribute("aria-expanded");
      item.removeAttribute("disabled");
      item.classList.remove("danger");
      item.classList.remove("has-submenu");
      item.setAttribute("type", "button");
      item.setAttribute("role", "menuitem");
      item.setAttribute("tabindex", "-1");
    } else {
      item = document.createElement("button");
      item.type = "button";
      item.className = "context-menu-item hcg-native-menu-item";
      item.setAttribute("role", "menuitem");
    }
    var label = document.createElement("span");
    label.className = "context-menu-label";
    label.textContent = selectionMode ? "取消多选" : "多选";
    item.appendChild(label);
    item.setAttribute("data-hcg-native-multi", "");
    item.setAttribute("aria-label", selectionMode ? "取消多选" : "多选");
    item.title = selectionMode ? "取消多选" : "多选";
    item.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      var rootNode = item.closest(".context-menu");
      if (rootNode) rootNode.remove();
      nativeMenuSource = null;
      nativeMenuSourceKey = null;
      nativeMenuAttachedKey = null;
      var grid = closestGrid(source.el);
      if (selectionMode) {
        clearSelection();
      } else if (grid && isOverview(grid)) {
        startSelection(source, grid);
      }
    });
    var divider = root.querySelector(".context-menu-divider");
    if (divider) {
      var dividerClone = divider.cloneNode(false);
      dividerClone.setAttribute("data-hcg-native-divider", "");
      root.appendChild(dividerClone);
    }
    root.appendChild(item);
    return true;
  }

  function scheduleNativeMenuFallback(source, x, y) {
    clearNativeMenuFallback();
    nativeMenuSource = source;
    nativeMenuSourceKey = source.key || "";
    nativeMenuAttachedKey = null;
    nativeMenuFallbackTimer = setTimeout(function () {
      nativeMenuFallbackTimer = null;
      if (appendNativeMultiSelect()) return;
      var pending = nativeMenuSource;
      nativeMenuSource = null;
      nativeMenuSourceKey = null;
      nativeMenuAttachedKey = null;
      if (pending) openSourceMenu(pending, x, y);
    }, 160);
  }

  function openSourceMenu(source, x, y) {
    closeMenu();
    if (!source) return;
    menuSource = source;
    var group =
      source.kind === "group" ? MODEL.groupById(state, source.groupId) : null;
    var node = document.createElement("div");
    node.className = "hcg-menu";
    node.setAttribute("data-hcg-menu", source.kind);

    function addAction(label, action, className, attributes) {
      var button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.setAttribute("data-hcg-menu-action", action);
      if (className) button.className = className;
      Object.keys(attributes || {}).forEach(function (key) {
        button.setAttribute(key, attributes[key]);
      });
      node.appendChild(button);
      return button;
    }

    function addSeparator() {
      var separator = document.createElement("div");
      separator.className = "hcg-menu-separator";
      node.appendChild(separator);
    }

    if (selectionMode) addAction("取消多选", "cancel-selection", "accent");
    else addAction("多选", "multi", "accent");

    if (group) {
      addSeparator();
      addAction("打开卡片组", "open-group");
      addAction("重命名", "rename");
      addAction("更换图标", "icon");
      if (group.icon && group.icon.mode === "custom") addAction("使用默认图标", "icon-default");
      addSeparator();
      addAction("更换封面", "cover");
      if (group.cover && group.cover.mode === "custom") addAction("使用最新卡封面", "cover-latest");
      addAction("解散分组", "dissolve", "danger");
    }

    document.body.appendChild(node);
    var rect = node.getBoundingClientRect();
    var left = Math.min(x, window.innerWidth - rect.width - 10);
    var top = Math.min(y, window.innerHeight - rect.height - 10);
    node.style.left = Math.max(10, left) + "px";
    node.style.top = Math.max(10, top) + "px";
    menu = node;
  }

  function buildFace(source) {
    var tile =
      source.kind === "stack"
        ? source.el.querySelector('[data-stack-slot="0"] [data-card-center-definition-id]') ||
          source.el.querySelector("[data-card-center-definition-id]")
        : source.el.querySelector("[data-card-center-definition-id]");
    if (!tile) return null;
    var face = document.createElement("div");
    face.className = tile.className + " hcg-face";
    face.setAttribute("style", tile.getAttribute("style") || "");
    face.innerHTML = tile.innerHTML;
    Array.prototype.forEach.call(
      face.querySelectorAll(
        "[data-card-center-title],[data-card-center-rename-input],[data-card-center-artifact-delete],[data-card-center-web-card-delete],[data-card-center-plugin-stream-card-delete],[class*='tileCornerDelete']",
      ),
      function (node) {
        node.remove();
      },
    );
    Array.prototype.forEach.call(face.querySelectorAll("*"), function (node) {
      node.removeAttribute("data-card-center-definition-id");
      node.removeAttribute("data-card-center-entity-id");
      node.removeAttribute("data-card-center-surface");
      node.removeAttribute("data-card-center-drag-definition-id");
      node.removeAttribute("data-card-center-plugin-id");
      if ("tabIndex" in node) node.tabIndex = -1;
      if ("disabled" in node) node.disabled = true;
    });
    face.setAttribute("aria-hidden", "true");
    return face;
  }

  function buildCustomCover(group) {
    var shell = document.createElement("div");
    shell.className = "cardCenterTile hcg-face hcg-custom-face";
    shell.style.backgroundImage = 'url("' + String(group.cover.data).replace(/"/g, "%22") + '")';
    shell.setAttribute("aria-hidden", "true");
    return shell;
  }

  var GRID_SVG =
    '<svg class="hcg-grid-icon" viewBox="0 0 24 24" aria-hidden="true" stroke-width="1.8">' +
    '<rect x="3" y="3" width="7" height="7" rx="1"/>' +
    '<rect x="14" y="3" width="7" height="7" rx="1"/>' +
    '<rect x="14" y="14" width="7" height="7" rx="1"/>' +
    '<rect x="3" y="14" width="7" height="7" rx="1"/>' +
    "</svg>";
  function iconMarkupFromNode(node) {
    if (!node) return "";
    var svg = node.querySelector("svg");
    if (svg) return svg.outerHTML;
    var image = node.querySelector("img");
    if (image) {
      var src = image.getAttribute("src") || "";
      if (!src) return "";
      return '<img src="' + escapeHtml(src) + '" alt="">';
    }
    return "";
  }

  function ownerIconHtml(owner) {
    if (!owner) return "";
    var nav = document.querySelector("[data-card-center-manager-nav]");
    if (!nav) return "";
    var groupNode = Array.prototype.find.call(
      nav.querySelectorAll("[data-card-center-owner-group]"),
      function (node) {
        return node.getAttribute("data-card-center-owner-group") === owner;
      },
    );
    var row = groupNode && groupNode.querySelector(":scope > button");
    return iconMarkupFromNode(navLeadingNode(row));
  }

  function groupGlyphHtml(group, fallback) {
    if (group.icon && group.icon.mode === "custom" && group.icon.data) {
      return '<img src="' + escapeHtml(group.icon.data) + '" alt="">';
    }
    return fallback || GRID_SVG;
  }

  function groupTileIconHtml(group) {
    if (group.icon && group.icon.mode === "custom" && group.icon.data) {
      return '<img src="' + escapeHtml(group.icon.data) + '" alt="">';
    }
    return '<span class="hcg-builtin-icon">' + GRID_SVG + "</span>";
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function hashNumber(value) {
    var hash = 2166136261;
    var text = String(value || "");
    for (var index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  function hashText(value) {
    return hashNumber(value).toString(36);
  }

  var STACK_LAYER_LIMIT = 3;

  function stackSeed(key, salt) {
    return (hashNumber(String(key || "") + "#" + salt) % 10000) / 10000 * 2 - 1;
  }

  function stackOffset(key, slot, total, hovered) {
    if (total <= 1) return { rotate: 0, x: 0, y: hovered ? -3 : 0 };
    var mess = 1;
    var spread = 0.3;
    var randomRotate = stackSeed(key, "r");
    var randomX = stackSeed(key, "x");
    var randomY = stackSeed(key, "y");
    var top = slot === 0;
    var progress = slot / Math.max(total - 1, 1);
    var rotate = hovered ? randomRotate * (1.5 + 7 * mess) * (top ? 0.45 : 1) : 0;
    var x = randomX * (2 + 9 * mess) * (top ? 0.3 : 1);
    var y = -slot * 3 + randomY * (1 + 4 * mess);
    if (hovered) {
      rotate += (slot - (total - 1) / 2) * (4 + 10 * spread);
      x += top ? 0 : Math.sign(randomX || 1) * (6 + 22 * spread) * progress;
      y -= 4 + 6 * spread * progress;
    } else {
      x = Math.round(x);
      y = Math.round(y);
    }
    return { rotate: rotate, x: x, y: y };
  }

  function positionStackLayers(entries, hovered) {
    var total = entries.length;
    entries.forEach(function (entry, index) {
      var offset = stackOffset(entry.key, index, total, hovered);
      entry.el.style.translate = offset.x + "px " + offset.y + "px";
      entry.el.style.rotate = offset.rotate + "deg";
      entry.el.style.zIndex = String(total - index);
      entry.el.style.setProperty("--stack-slot", String(index));
    });
  }

  function findStackProto(grid) {
    var stack = grid.querySelector("[data-card-center-app-stack] > div");
    if (!stack) return null;
    return {
      cell: stack.parentElement,
      stack: stack,
      layer: stack.querySelector("[data-stack-slot]"),
      icon: stack.querySelector('[class*="cardCenterStackIcon"]'),
      label: stack.parentElement.querySelector('[class*="cardCenterStackLabel"]'),
      name: stack.parentElement.querySelector('[class*="cardCenterStackName"]'),
      count: stack.parentElement.querySelector('[class*="cardCenterStackCount"]'),
    };
  }

  function buildGroupTile(group, memberSources, grid) {
    var proto = findStackProto(grid);
    var cell = document.createElement("div");
    cell.className = "hcg-group-cell";
    if (proto && proto.cell) cell.className += " " + proto.cell.className;
    cell.setAttribute("data-hcg-group-tile", group.id);
    cell.setAttribute("data-hcg-group-id", group.id);
    cell.setAttribute("data-hcg-group-open", group.id);
    cell.setAttribute("data-hcg-owner", group.owner);
    var stack = document.createElement("div");
    stack.className = "hcg-stack";
    if (proto && proto.stack) {
      stack.className += " " + proto.stack.className;
    }
    var customCover = group.cover && group.cover.mode === "custom" && group.cover.data;
    var layerSources = memberSources.slice(
      0,
      customCover ? STACK_LAYER_LIMIT - 1 : STACK_LAYER_LIMIT,
    );
    var layerEntries = [];
    if (customCover) {
      var customLayer = document.createElement("div");
      customLayer.className = "hcg-layer";
      if (proto && proto.layer) customLayer.className += " " + proto.layer.className;
      customLayer.setAttribute("data-stack-slot", "0");
      customLayer.setAttribute("aria-hidden", "true");
      customLayer.setAttribute("inert", "");
      customLayer.appendChild(buildCustomCover(group));
      stack.appendChild(customLayer);
      layerEntries.push({
        el: customLayer,
        key: "cover:" + group.id,
      });
    }
    layerSources.forEach(function (source, sourceIndex) {
      var index = customCover ? sourceIndex + 1 : sourceIndex;
      var layer = document.createElement("div");
      layer.className = "hcg-layer";
      if (proto && proto.layer) layer.className += " " + proto.layer.className;
      layer.setAttribute("data-stack-slot", String(Math.min(index, 2)));
      layer.setAttribute("aria-hidden", "true");
      layer.setAttribute("inert", "");
      var face = buildFace(source);
      if (face) layer.appendChild(face);
      stack.appendChild(layer);
      layerEntries.push({
        el: layer,
        key:
          source.kind === "item"
            ? source.seedId || source.entityId || source.key || String(index)
            : source.kind === "stack"
              ? source.appId || source.key || String(index)
              : source.key || String(index),
      });
    });
    function updateStack(hovered) {
      positionStackLayers(layerEntries, hovered);
    }
    updateStack(false);
    var icon = document.createElement("span");
    icon.className = "hcg-group-icon";
    if (proto && proto.icon) icon.className += " " + proto.icon.className;
    if (!group.icon || group.icon.mode !== "custom") icon.classList.add("hcg-default-icon");
    icon.setAttribute("aria-hidden", "true");
    icon.innerHTML = groupTileIconHtml(group);
    stack.appendChild(icon);
    var hit = document.createElement("button");
    hit.type = "button";
    hit.className = "hcg-group-hit";
    hit.setAttribute("data-hcg-group-open", group.id);
    hit.setAttribute("aria-label", group.name + "，点击查看分组");
    function setStackHovered(hovered) {
      if (hovered) stack.setAttribute("data-stack-hovered", "");
      else stack.removeAttribute("data-stack-hovered");
      updateStack(hovered);
    }
    hit.addEventListener("pointerenter", function (event) {
      if (event.pointerType === "touch") return;
      setStackHovered(true);
    });
    hit.addEventListener("pointerleave", function () {
      setStackHovered(false);
    });
    hit.addEventListener("focus", function () {
      setStackHovered(true);
    });
    hit.addEventListener("blur", function () {
      setStackHovered(false);
    });
    stack.appendChild(hit);
    cell.appendChild(stack);

    var label = document.createElement("span");
    label.className = "hcg-label";
    if (proto && proto.label) label.className += " " + proto.label.className;
    var name = document.createElement("span");
    name.className = "hcg-name";
    if (proto && proto.name) name.className += " " + proto.name.className;
    name.textContent = group.name;
    var count = document.createElement("span");
    count.className = "hcg-count";
    if (proto && proto.count) count.className += " " + proto.count.className;
    count.textContent = String(
      memberSources.reduce(function (sum, source) {
        return sum + (Number(source.count) || 1);
      }, 0),
    );
    label.appendChild(name);
    label.appendChild(count);
    cell.appendChild(label);
    cell.setAttribute(
      "data-hcg-signature",
      VERSION +
        "\u0000" +
        group.name +
        "\u0000" +
        (group.cover ? group.cover.mode : "latest") +
        "\u0000" +
        (customCover ? hashText(group.cover.data) + ":" + String(group.cover.data).length : "") +
        "\u0000" +
        (group.icon ? group.icon.mode : "default") +
        "\u0000" +
        (group.icon && group.icon.data ? hashText(group.icon.data) + ":" + String(group.icon.data).length : "") +
        "\u0000" +
        memberSources.map(function (source) {
        return source.key + ":" + source.title;
        }).join("\u0000"),
    );
    return cell;
  }

  function ensureGroupTile(group, memberSources, grid, existing) {
    var tile = existing.get(group.id) || null;
    var signature =
      VERSION +
      "\u0000" +
      group.name +
      "\u0000" +
      (group.cover ? group.cover.mode : "latest") +
      "\u0000" +
      (group.cover && group.cover.data ? hashText(group.cover.data) + ":" + String(group.cover.data).length : "") +
      "\u0000" +
      (group.icon ? group.icon.mode : "default") +
      "\u0000" +
      (group.icon && group.icon.data ? hashText(group.icon.data) + ":" + String(group.icon.data).length : "") +
      "\u0000" +
      memberSources.map(function (source) {
        return source.key + ":" + source.title;
      }).join("\u0000");
    if (!tile || tile.getAttribute("data-hcg-signature") !== signature) {
      var next = buildGroupTile(group, memberSources, grid);
      if (tile && tile.parentNode) tile.parentNode.replaceChild(next, tile);
      tile = next;
    }
    var anchor = memberSources[0].el;
    if (anchor && anchor.parentNode === grid && tile.parentNode !== grid) {
      grid.insertBefore(tile, anchor);
    } else if (anchor && anchor.parentNode === grid && tile.parentNode === grid) {
      if (tile.nextElementSibling !== anchor && tile !== anchor) {
        grid.insertBefore(tile, anchor);
      }
    }
    return tile;
  }

  function ensureHeaderHint(header) {
    if (!header || !header.hasAttribute("data-card-center-overview-header")) return;
    var hint = header.querySelector(".hcg-header-hint");
    if (!hint) {
      hint = document.createElement("span");
      hint.className = "hcg-header-hint";
      hint.textContent = "右键卡片可多选";
      hint.title = "右键任意卡片开始多选，再点上方「合并」「移动」或「解散」";
      header.appendChild(hint);
    }
    hint.classList.remove("hcg-hidden");
    if (hint !== header.lastElementChild) header.appendChild(hint);
  }

  function updateHeaderCount(header, sourceCount, groups) {
    if (!header) return;
    var countNode =
      header.querySelector('[class*="cardCenterAppCount"]') ||
      Array.prototype.find.call(header.querySelectorAll("span"), function (node) {
        return /\d/.test(node.textContent || "") && !node.classList.contains("hcg-header-hint");
      });
    if (!countNode) return;
    var grouped = groups.reduce(function (sum, group) {
      return sum + group.members.length;
    }, 0);
    var effective = Math.max(0, sourceCount - grouped + groups.length);
    var text = countNode.textContent || "";
    if (/\d+/.test(text)) countNode.textContent = text.replace(/\d+/, String(effective));
    else countNode.textContent = effective + " 个分组";
  }

  function cacheNativeAppHeader(grid) {
    if (!grid) return;
    var appHeader = grid.querySelector("[data-card-center-app-header]");
    var overviewHeader = grid.querySelector("[data-card-center-overview-header]");
    var header = appHeader || overviewHeader;
    if (!header) return;
    var classSource = appHeader ? String(appHeader.className || "") : String(header.className || "");
    classSource = classSource
      .split(/\s+/)
      .filter(function (name) {
        return name && name.indexOf("hcg-") !== 0;
      })
      .join(" ");
    if (appHeader) {
      nativeAppHeaderCache = appHeader.cloneNode(true);
      nativeAppHeaderClasses = classSource;
    } else if (!nativeAppHeaderClasses) {
      nativeAppHeaderClasses = classSource;
    }
    var title = header.querySelector('[class*="cardCenterAppTitle"]');
    var count = header.querySelector('[class*="cardCenterAppCount"]');
    if (title) nativeTitleClass = title.className || "";
    if (count) nativeCountClass = count.className || "";
  }

  function copyNativeClass(node, baseClass, nativeClass) {
    node.className = baseClass;
    if (nativeClass) node.className += " " + nativeClass;
  }

  function groupHeaderClassName() {
    return (nativeAppHeaderClasses ? nativeAppHeaderClasses + " " : "") + "hcg-group-view-header";
  }

  function ensureGroupViewHeader(grid, group, memberSources) {
    var header = grid.querySelector("[data-hcg-group-view-header]");
    if (!header) {
      header = document.createElement("div");
      header.className = groupHeaderClassName();
      header.setAttribute("data-hcg-group-view-header", group.id);
      grid.insertBefore(header, grid.firstChild);
    } else if (
      nativeAppHeaderClasses &&
      !header.classList.contains(nativeAppHeaderClasses.split(" ")[0])
    ) {
      header.className = groupHeaderClassName();
    }
    header.setAttribute("data-hcg-group-view-header", group.id);

    var back = header.querySelector("[data-hcg-back]");
    if (!back) {
      var protoBack =
        nativeAppHeaderCache &&
        nativeAppHeaderCache.querySelector("[data-card-center-app-back]");
      if (protoBack) {
        back = protoBack.cloneNode(true);
        back.removeAttribute("data-card-center-app-back");
        back.setAttribute("data-hcg-back", "1");
      } else {
        back = document.createElement("button");
        back.type = "button";
        back.className = "hcg-back";
        back.setAttribute("data-hcg-back", "1");
        back.innerHTML =
          '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
          '<path d="M10.5 3.5 6 8l4.5 4.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>' +
          "</svg><span>返回</span>";
      }
      header.appendChild(back);
    }
    var backLabel = back.querySelector(".hcg-back-label");
    if (!backLabel) {
      Array.prototype.forEach.call(back.querySelectorAll("span"), function (span) {
        if (!backLabel && !span.querySelector("svg")) backLabel = span;
      });
    }
    if (!backLabel) {
      Array.prototype.forEach.call(Array.prototype.slice.call(back.childNodes), function (node) {
        if (node.nodeType === 3) back.removeChild(node);
      });
      backLabel = document.createElement("span");
      back.appendChild(backLabel);
    }
    backLabel.classList.add("hcg-back-label");
    if (backLabel.textContent !== "返回") backLabel.textContent = "返回";

    var icon = header.querySelector("[data-hcg-group-header-icon]");
    if (!icon) {
      icon = document.createElement("span");
      icon.className = "hcg-builtin-icon hcg-group-header-icon";
      icon.setAttribute("data-hcg-group-header-icon", "1");
      icon.setAttribute("aria-hidden", "true");
      header.appendChild(icon);
    }
    icon.innerHTML = groupGlyphHtml(group, GRID_SVG);

    var name = header.querySelector(".hcg-group-view-name");
    if (!name) {
      name = document.createElement("span");
      copyNativeClass(name, "hcg-group-view-name", nativeTitleClass);
      header.appendChild(name);
    } else if (nativeTitleClass && !name.classList.contains(nativeTitleClass.split(" ")[0])) {
      copyNativeClass(name, "hcg-group-view-name", nativeTitleClass);
    }
    name.textContent = group.name;

    var count = header.querySelector(".hcg-group-view-count");
    if (!count) {
      count = document.createElement("span");
      copyNativeClass(count, "hcg-group-view-count", nativeCountClass);
      header.appendChild(count);
    } else if (nativeCountClass && !count.classList.contains(nativeCountClass.split(" ")[0])) {
      copyNativeClass(count, "hcg-group-view-count", nativeCountClass);
    }
    count.textContent =
      memberSources.reduce(function (sum, source) {
        return sum + (Number(source.count) || 1);
      }, 0) + " 张卡";

    [back, icon, name, count].forEach(function (child, index) {
      if (header.children[index] !== child) {
        header.insertBefore(child, header.children[index] || null);
      }
    });
    return header;
  }

  function removeGroupViewHeader(grid) {
    var header = grid && grid.querySelector("[data-hcg-group-view-header]");
    if (header) header.remove();
  }

  function clearHeaderHints(grid) {
    if (!grid) return;
    Array.prototype.forEach.call(grid.querySelectorAll(".hcg-header-hint"), function (hint) {
      hint.remove();
    });
  }

  function clearOverviewArtifacts(grid) {
    if (!grid) return;
    Array.prototype.forEach.call(grid.querySelectorAll("[data-hcg-group-tile]"), function (tile) {
      tile.remove();
    });
    Array.prototype.forEach.call(grid.querySelectorAll(".hcg-hidden"), function (element) {
      element.classList.remove("hcg-hidden");
    });
    clearHeaderHints(grid);
    removeGroupViewHeader(grid);
    removeSelectionBar(grid);
    clearSelectionMarks(grid);
    resetSelectionState();
  }

  function resetSelectionState() {
    selectionMode = false;
    selectedOwner = null;
    selectedKeys = Object.create(null);
  }

  function selectedSources(grid) {
    if (!grid) return [];
    var owner = grid.getAttribute("data-card-center-owner");
    var sources = collectSources(grid).slice();
    Array.prototype.forEach.call(
      grid.querySelectorAll("[data-hcg-group-tile]"),
      function (tile) {
        var groupId = tile.getAttribute("data-hcg-group-id");
        var info = readGroupInfo(MODEL.groupById(state, groupId), tile, owner);
        if (info) sources.push(info);
      },
    );
    return sources.filter(function (source) {
      return selectedKeys[source.key] === true;
    });
  }

  function setSourceSelected(element, selected) {
    if (!element) return;
    element.classList.toggle("hcg-select-host", !!selected);
    if (selected) element.setAttribute("data-hcg-selected", "true");
    else element.removeAttribute("data-hcg-selected");
    var badge = null;
    Array.prototype.forEach.call(element.children || [], function (child) {
      if (child.classList && child.classList.contains("hcg-select-check")) badge = child;
    });
    if (selected && !badge) {
      badge = document.createElement("span");
      badge.className = "hcg-select-check";
      badge.setAttribute("aria-hidden", "true");
      badge.innerHTML =
        '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3.2 8.5 3 3 6.6-7"/></svg>';
      element.appendChild(badge);
    } else if (!selected && badge && badge.parentNode) {
      badge.parentNode.removeChild(badge);
    }
  }

  function clearSelectionMarks(grid) {
    if (!grid) return;
    Array.prototype.forEach.call(
      grid.querySelectorAll('[data-hcg-selected="true"], .hcg-select-check'),
      function (element) {
        if (element.classList && element.classList.contains("hcg-select-check")) {
          if (element.parentNode) element.parentNode.removeChild(element);
          return;
        }
        setSourceSelected(element, false);
      },
    );
  }

  function removeSelectionBar(grid) {
    var bar = grid && grid.querySelector("[data-hcg-selection-bar]");
    if (bar) bar.remove();
  }

  function ensureSelectionBar(grid) {
    var bar = grid.querySelector("[data-hcg-selection-bar]");
    if (!bar) {
      bar = document.createElement("div");
      bar.className = "hcg-selection-bar";
      bar.setAttribute("data-hcg-selection-bar", "1");
      bar.setAttribute("role", "toolbar");
      bar.setAttribute("aria-label", "多选操作");

      var count = document.createElement("span");
      count.className = "hcg-selection-count";
      var hint = document.createElement("span");
      hint.className = "hcg-selection-hint";
      var actions = document.createElement("span");
      actions.className = "hcg-selection-actions";
      [
        ["merge", "合并", "primary"],
        ["move", "移动", ""],
        ["dissolve", "解散", "danger"],
        ["cancel", "取消", "ghost"],
      ].forEach(function (item) {
        var button = document.createElement("button");
        button.type = "button";
        button.className = "hcg-selection-button";
        if (item[2]) button.classList.add(item[2]);
        button.setAttribute("data-hcg-selection-action", item[0]);
        button.textContent = item[1];
        actions.appendChild(button);
      });
      bar.appendChild(count);
      bar.appendChild(hint);
      bar.appendChild(actions);
    }
    if (grid.firstElementChild !== bar) grid.insertBefore(bar, grid.firstElementChild);

    var picked = selectedSources(grid);
    var pickedGroups = picked.filter(function (source) {
      return source.kind === "group";
    });
    var owner = grid.getAttribute("data-card-center-owner");
    var targetGroups = state.groups.filter(function (group) {
      if (group.owner !== owner) return false;
      return !pickedGroups.some(function (source) {
        return source.groupId === group.id;
      });
    });
    bar.querySelector(".hcg-selection-count").textContent =
      "已选 " + picked.length + " 项";
    var hint = bar.querySelector(".hcg-selection-hint");
    hint.textContent =
      picked.length > 0
        ? "单击继续选择，Esc 退出"
        : "右键卡片开始多选";
    var merge = bar.querySelector('[data-hcg-selection-action="merge"]');
    var move = bar.querySelector('[data-hcg-selection-action="move"]');
    var dissolve = bar.querySelector('[data-hcg-selection-action="dissolve"]');
    merge.disabled = picked.length < 2;
    move.disabled = picked.length < 1 || targetGroups.length < 1;
    move.title = targetGroups.length
      ? "把所选内容移动到已有卡片组"
      : "还没有其他卡片组可移动";
    dissolve.disabled = pickedGroups.length < 1;
    return bar;
  }

  function syncSelection(grid, sources) {
    if (!grid) return;
    if (!selectionMode) {
      removeSelectionBar(grid);
      clearSelectionMarks(grid);
      return;
    }
    var owner = grid.getAttribute("data-card-center-owner");
    if (selectedOwner && selectedOwner !== owner) resetSelectionState();
    if (!selectionMode) {
      removeSelectionBar(grid);
      clearSelectionMarks(grid);
      return;
    }

    var validKeys = Object.create(null);
    (sources || []).forEach(function (source) {
      validKeys[source.key] = true;
    });
    Array.prototype.forEach.call(
      grid.querySelectorAll("[data-hcg-group-tile]"),
      function (tile) {
        validKeys["group:" + tile.getAttribute("data-hcg-group-id")] = true;
      },
    );
    Object.keys(selectedKeys).forEach(function (key) {
      if (!validKeys[key]) delete selectedKeys[key];
    });
    if (!Object.keys(selectedKeys).length) {
      resetSelectionState();
      removeSelectionBar(grid);
      clearSelectionMarks(grid);
      return;
    }

    (sources || []).forEach(function (source) {
      setSourceSelected(source.el, selectedKeys[source.key] === true);
    });
    Array.prototype.forEach.call(
      grid.querySelectorAll("[data-hcg-group-tile]"),
      function (tile) {
        var groupId = tile.getAttribute("data-hcg-group-id");
        setSourceSelected(tile, selectedKeys["group:" + groupId] === true);
      },
    );
    ensureSelectionBar(grid);
  }

  function startSelection(source, grid) {
    if (!source || !grid) return;
    var owner = grid.getAttribute("data-card-center-owner");
    resetSelectionState();
    selectionMode = true;
    selectedOwner = owner;
    selectedKeys[source.key] = true;
    closeMenu();
    scheduleSync();
  }

  function toggleSelection(source, grid) {
    if (!source || !grid) return;
    var owner = grid.getAttribute("data-card-center-owner");
    if (!selectionMode || selectedOwner !== owner) {
      startSelection(source, grid);
      return;
    }
    if (selectedKeys[source.key] === true) delete selectedKeys[source.key];
    else selectedKeys[source.key] = true;
    if (!Object.keys(selectedKeys).length) resetSelectionState();
    scheduleSync();
  }

  function clearSelection() {
    resetSelectionState();
    scheduleSync();
  }

  function syncOverview(grid) {
    cacheNativeAppHeader(grid);
    if (!isOverview(grid)) {
      activeGroupId = null;
      clearOverviewArtifacts(grid);
      return;
    }
    var owner = grid.getAttribute("data-card-center-owner");
    var sources = collectSources(grid);
    if (!sources.length) {
      Array.prototype.forEach.call(
        grid.querySelectorAll("[data-hcg-group-tile]"),
        function (tile) {
          tile.remove();
        },
      );
      removeGroupViewHeader(grid);
      return;
    }
    var validKeys = Object.create(null);
    sources.forEach(function (source) {
      validKeys[source.key] = true;
    });
    if (renderGate.observe(owner, sources.length)) {
      if (MODEL.pruneOwnerGroups(state, owner, validKeys)) persistState();
    }

    var groups = state.groups.filter(function (group) {
      return group.owner === owner && group.members.length >= 2;
    });
    var active = activeGroupId ? MODEL.groupById(state, activeGroupId) : null;
    if (active && active.owner !== owner) active = null;
    if (!active) activeGroupId = null;

    var sourceByKey = Object.create(null);
    var sourceOrder = Object.create(null);
    sources.forEach(function (source, sourceIndex) {
      sourceByKey[source.key] = source;
      sourceOrder[source.key] = sourceIndex;
    });

    var groupedKeys = Object.create(null);
    groups.forEach(function (group) {
      group.members.forEach(function (member) {
        groupedKeys[member.key] = true;
      });
    });

    var existing = new Map();
    Array.prototype.forEach.call(grid.querySelectorAll("[data-hcg-group-tile]"), function (tile) {
      existing.set(tile.getAttribute("data-hcg-group-id"), tile);
    });
    groups.forEach(function (group) {
      var memberSources = group.members
        .map(function (member) {
          return sourceByKey[member.key];
        })
        .filter(Boolean);
      memberSources.sort(function (left, right) {
        return sourceOrder[left.key] - sourceOrder[right.key];
      });
      if (memberSources.length < 2) return;
      var tile = ensureGroupTile(group, memberSources, grid, existing);
      existing.delete(group.id);
      tile.classList.remove("hcg-hidden");
    });
    existing.forEach(function (tile) {
      tile.remove();
    });

    var activeKeys = Object.create(null);
    var activeSources = [];
    if (active) {
      active.members.forEach(function (member) {
        activeKeys[member.key] = true;
        if (sourceByKey[member.key]) activeSources.push(sourceByKey[member.key]);
      });
    }

    sources.forEach(function (source) {
      var hidden = active ? !activeKeys[source.key] : groupedKeys[source.key] === true;
      setHidden(source.el, hidden);
    });
    Array.prototype.forEach.call(grid.querySelectorAll("[data-hcg-group-tile]"), function (tile) {
      setHidden(tile, !!active);
    });

    var nativeHeader = grid.querySelector("[data-card-center-overview-header]");
    setHidden(nativeHeader, !!active);
    if (active) {
      resetSelectionState();
      ensureGroupViewHeader(grid, active, activeSources);
    } else {
      removeGroupViewHeader(grid);
      ensureHeaderHint(nativeHeader);
      updateHeaderCount(nativeHeader, sources.length, groups);
    }
    syncSelection(grid, sources);
  }

  function navTextNode(row, numeric) {
    if (!row) return null;
    var nodes = row.querySelectorAll(":scope > span");
    for (var index = nodes.length - 1; index >= 0; index -= 1) {
      var text = String(nodes[index].textContent || "").replace(/\s+/g, " ").trim();
      if (!text) continue;
      if (numeric ? /^\d+$/.test(text) : !/^\d+$/.test(text)) return nodes[index];
    }
    return null;
  }

  function navRowLabel(row) {
    var node = navTextNode(row, false);
    return node
      ? String(node.textContent || "").replace(/\s+/g, " ").trim()
      : "";
  }

  function navLeadingNode(row) {
    if (!row) return null;
    var nameNode = navTextNode(row, false);
    var nodes = row.querySelectorAll(":scope > span");
    for (var index = 0; index < nodes.length; index += 1) {
      if (nodes[index] === nameNode) continue;
      if (nodes[index].querySelector("svg, img")) return nodes[index];
    }
    var previous = nameNode && nameNode.previousElementSibling;
    if (
      previous &&
      previous.tagName === "SPAN" &&
      previous !== row.firstElementChild &&
      String(previous.textContent || "").trim()
    ) {
      return previous;
    }
    return null;
  }

  function applyNavGroupIcon(row, group) {
    var leading = navLeadingNode(row);
    if (!leading) return;
    var stored = navIconState.get(row);
    if (!stored || stored.node !== leading) {
      navIconState.set(row, {
        node: leading,
        html: leading.innerHTML,
      });
    }
    leading.innerHTML = groupGlyphHtml(group, GRID_SVG);
    leading.setAttribute("data-hcg-nav-icon", "group");
  }

  function restoreNavIcon(row) {
    var stored = navIconState.get(row);
    var leading = navLeadingNode(row);
    if (stored && stored.node && stored.node.isConnected) {
      stored.node.innerHTML = stored.html;
      stored.node.removeAttribute("data-hcg-nav-icon");
      navIconState.delete(row);
      return;
    }
    if (leading && leading.hasAttribute("data-hcg-nav-icon")) {
      leading.removeAttribute("data-hcg-nav-icon");
    }
    navIconState.delete(row);
  }

  function navSourceRows(groupNode, grid) {
    var map = new Map();
    if (!groupNode || !grid) return map;
    var rows = Array.prototype.slice.call(
      groupNode.querySelectorAll("[data-card-center-owner-subrows] > button"),
    );
    var sources = collectSources(grid);
    if (!rows.length || !sources.length) return map;
    if (rows.length === sources.length) {
      sources.forEach(function (source, index) {
        map.set(source.key, rows[index]);
      });
      return map;
    }
    var used = Object.create(null);
    sources.forEach(function (source) {
      for (var index = 0; index < rows.length; index += 1) {
        if (used[index] || navRowLabel(rows[index]) !== source.title) continue;
        used[index] = true;
        map.set(source.key, rows[index]);
        return;
      }
    });
    var remaining = rows.filter(function (row, index) {
      return !used[index];
    });
    var remainingIndex = 0;
    sources.forEach(function (source) {
      if (map.has(source.key) || remainingIndex >= remaining.length) return;
      map.set(source.key, remaining[remainingIndex]);
      remainingIndex += 1;
    });
    return map;
  }

  function rememberNavRow(row) {
    if (!row) return;
    var labelNode = navTextNode(row, false);
    var countNode = navTextNode(row, true);
    if (labelNode && !row.hasAttribute("data-hcg-nav-original-label")) {
      row.setAttribute("data-hcg-nav-original-label", labelNode.textContent || "");
    }
    if (countNode && !row.hasAttribute("data-hcg-nav-original-count")) {
      row.setAttribute("data-hcg-nav-original-count", countNode.textContent || "");
    }
    if (!row.hasAttribute("data-hcg-nav-original-title")) {
      row.setAttribute("data-hcg-nav-original-title", row.getAttribute("title") || "");
    }
  }

  function restoreNavRow(row) {
    if (!row) return;
    var labelNode = navTextNode(row, false);
    var countNode = navTextNode(row, true);
    var originalLabel = row.getAttribute("data-hcg-nav-original-label");
    var originalCount = row.getAttribute("data-hcg-nav-original-count");
    var originalTitle = row.getAttribute("data-hcg-nav-original-title");
    if (labelNode && originalLabel !== null && labelNode.textContent !== originalLabel) {
      labelNode.textContent = originalLabel;
    }
    if (countNode && originalCount !== null && countNode.textContent !== originalCount) {
      countNode.textContent = originalCount;
    }
    if (originalTitle !== null) {
      if (originalTitle) row.setAttribute("title", originalTitle);
      else row.removeAttribute("title");
    }
    row.removeAttribute("data-hcg-nav-group");
    row.removeAttribute("data-hcg-nav-group-name");
    row.removeAttribute("data-hcg-nav-active");
    row.removeAttribute("data-hcg-nav-original-label");
    row.removeAttribute("data-hcg-nav-original-count");
    row.removeAttribute("data-hcg-nav-original-title");
    restoreNavIcon(row);
    row.classList.remove("hcg-nav-group");
  }

  function syncNavGroups(nav, grid) {
    var pageOwner = grid ? grid.getAttribute("data-card-center-owner") : null;
    var liveGroupIds = Object.create(null);
    state.groups.forEach(function (group) {
      if (group.members.length >= 2) liveGroupIds[group.id] = true;
    });
    var canMapRows = !!(grid && isOverview(grid));
    Array.prototype.forEach.call(
      nav.querySelectorAll('[data-hcg-nav-active="true"]'),
      function (row) {
        row.removeAttribute("data-hcg-nav-active");
      },
    );
    Array.prototype.forEach.call(
      nav.querySelectorAll("[data-card-center-owner-group]"),
      function (groupNode) {
        var owner = groupNode.getAttribute("data-card-center-owner-group");
        var rows = Array.prototype.slice.call(
          groupNode.querySelectorAll("[data-card-center-owner-subrows] > button"),
        );
        if (rows.length) {
          var mapping =
            canMapRows && owner === pageOwner ? navSourceRows(groupNode, grid) : null;
          var groups = state.groups.filter(function (group) {
            return group.owner === owner && group.members.length >= 2;
          });
          groups.forEach(function (group) {
            var memberRows = [];
            if (mapping) {
              group.members.forEach(function (member) {
                var row = mapping.get(member.key);
                if (row && memberRows.indexOf(row) < 0) memberRows.push(row);
              });
            }
            if (
              memberRows.length < 2 &&
              !canMapRows &&
              group.members.every(function (member) {
                return member.kind === "stack";
              })
            ) {
              var used = Object.create(null);
              group.members.forEach(function (member) {
                for (var index = 0; index < rows.length; index += 1) {
                  if (used[index]) continue;
                  var row = rows[index];
                  var originalLabel = row.getAttribute("data-hcg-nav-original-label");
                  var label =
                    originalLabel !== null ? originalLabel : navRowLabel(row);
                  if (label !== member.title) continue;
                  used[index] = true;
                  memberRows.push(row);
                  return;
                }
              });
            }
            if (memberRows.length < 2) return;
            var anchor = memberRows[0];
            var count = group.members.reduce(function (sum, member) {
              return sum + (Number(member.count) || 1);
            }, 0);
            rememberNavRow(anchor);
            var labelNode = navTextNode(anchor, false);
            if (labelNode && labelNode.textContent !== group.name) {
              labelNode.textContent = group.name;
            }
            var countNode = navTextNode(anchor, true);
            if (countNode && countNode.textContent !== String(count)) {
              countNode.textContent = String(count);
            }
            anchor.setAttribute("data-hcg-nav-group", group.id);
            anchor.setAttribute("data-hcg-nav-group-name", group.name);
            if (activeGroupId === group.id) {
              anchor.setAttribute("data-hcg-nav-active", "true");
            } else {
              anchor.removeAttribute("data-hcg-nav-active");
            }
            applyNavGroupIcon(anchor, group);
            anchor.classList.add("hcg-nav-group");
            anchor.title = "打开卡片组「" + group.name + "」";
            memberRows.slice(1).forEach(function (row) {
              row.setAttribute("data-hcg-nav-hidden-by", group.id);
              row.classList.add("hcg-nav-hidden");
            });
          });
        }
        rows.forEach(function (row) {
          var hiddenBy = row.getAttribute("data-hcg-nav-hidden-by");
          if (hiddenBy && liveGroupIds[hiddenBy] !== true) {
            row.removeAttribute("data-hcg-nav-hidden-by");
            row.classList.remove("hcg-nav-hidden");
          }
          var groupId = row.getAttribute("data-hcg-nav-group");
          if (groupId && liveGroupIds[groupId] !== true) restoreNavRow(row);
        });
      },
    );
  }

  function syncNav() {
    var nav = document.querySelector("[data-card-center-manager-nav]");
    if (!nav) return;
    Array.prototype.forEach.call(
      nav.querySelectorAll("[data-card-center-owner-group]"),
      function (groupNode) {
        var owner = groupNode.getAttribute("data-card-center-owner-group");
        var row = groupNode.querySelector(":scope > button");
        var subRows = groupNode.querySelector("[data-card-center-owner-subrows]");
        var stale = row && row.querySelector(".hcg-owner-toggle");
        if (stale) stale.remove();
        if (!row || !subRows) return;
        if (!row.__hcgToggleBound) {
          row.__hcgToggleBound = true;
          row.addEventListener("click", function () {
            state.collapsedOwners[owner] =
              state.collapsedOwners[owner] === true ? false : true;
            persistState();
            syncNav();
          });
        }
        var collapsed = state.collapsedOwners[owner] === true;
        groupNode.setAttribute("data-hcg-collapsed", collapsed ? "true" : "false");
        row.setAttribute("aria-expanded", collapsed ? "false" : "true");
        row.title = collapsed ? "点击展开分类" : "点击收起分类";
        subRows.classList.toggle("hcg-hidden", collapsed);
      },
    );
    syncNavGroups(nav, document.querySelector("[data-card-center-grid]"));
  }

  function syncAll() {
    appendNativeMultiSelect();
    syncNav();
    var grid = document.querySelector("[data-card-center-grid]");
    if (grid) syncOverview(grid);
    else {
      resetSelectionState();
      activeGroupId = null;
      removeGroupViewHeader(grid);
      Array.prototype.forEach.call(document.querySelectorAll(".hcg-header-hint"), function (hint) {
        hint.remove();
      });
    }
    if (!document.querySelector("[data-card-center-manager-nav]") && !grid) {
      activeGroupId = null;
      closeDialog();
      closeMenu();
    }
  }

  function scheduleSync() {
    if (scheduled) return;
    scheduled = true;
    var run = function () {
      scheduled = false;
      try {
        syncAll();
      } catch (error) {
        console.warn("[hana-card-groups] sync failed:", error);
      }
    };
    if (typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(run);
    } else {
      setTimeout(run, 16);
    }
  }

  function mergeSelection(grid, sources) {
    if (!grid || sources.length < 2) return;
    var owner = grid.getAttribute("data-card-center-owner");
    var snapshot = clone(state);
    var groupSource = sources.find(function (source) {
      return source.kind === "group";
    });
    var defaultName =
      (groupSource && groupSource.title) ||
      (sources[0] && sources[0].title) ||
      "卡片组";
    var outcome = MODEL.mergeAll(state, owner, sources, defaultName);
    if (!outcome.changed) {
      showToast("请选择至少两张不同的卡片");
      return;
    }
    if (!persistState()) {
      state = snapshot;
      scheduleSync();
      return;
    }
    clearSelection();
    if (outcome.created && outcome.group) {
      openNameDialog(
        "给卡片组命名",
        outcome.group.name,
        function (name) {
          MODEL.renameGroup(state, outcome.groupId, name);
          persistState();
          scheduleSync();
          showToast("卡片组已创建");
        },
        function () {
          state = snapshot;
          persistState();
          scheduleSync();
        },
      );
      return;
    }
    showToast(
      outcome.group
        ? "已合并到「" + outcome.group.name + "」"
        : "已合并所选卡片",
    );
  }

  function moveSelectionToGroup(grid, sources, targetGroup) {
    if (!grid || !targetGroup || !sources.length) return;
    var owner = grid.getAttribute("data-card-center-owner");
    var snapshot = clone(state);
    var outcome = MODEL.moveSourcesToGroup(state, owner, targetGroup.id, sources);
    if (!outcome.changed) {
      showToast("没有新的卡片需要移动");
      return;
    }
    if (!persistState()) {
      state = snapshot;
      scheduleSync();
      return;
    }
    clearSelection();
    showToast("已移动到「" + (outcome.group ? outcome.group.name : targetGroup.name) + "」");
  }

  function openMoveForSelection(grid, sources) {
    if (!grid || !sources.length) return;
    var owner = grid.getAttribute("data-card-center-owner");
    var selectedGroupIds = Object.create(null);
    sources.forEach(function (source) {
      if (source.kind === "group") selectedGroupIds[source.groupId] = true;
    });
    var targets = state.groups.filter(function (group) {
      return group.owner === owner && selectedGroupIds[group.id] !== true;
    });
    if (!targets.length) {
      showToast("还没有其他卡片组可以移动");
      return;
    }
    openMoveDialog(sources, targets, function (targetGroup) {
      moveSelectionToGroup(grid, sources, targetGroup);
    });
  }

  function dissolveSelection(grid, sources) {
    var groups = sources.filter(function (source) {
      return source.kind === "group";
    });
    if (!groups.length) return;
    var changed = false;
    groups.forEach(function (source) {
      if (MODEL.dissolveGroup(state, source.groupId)) changed = true;
    });
    if (!changed) return;
    persistState();
    activeGroupId = null;
    clearSelection();
    showToast(
      groups.length === 1
        ? "已解散分组"
        : "已解散 " + groups.length + " 个分组",
    );
  }

  function chooseImageFile() {
    return new Promise(function (resolve) {
      var input = document.createElement("input");
      input.type = "file";
      input.accept = "image/png,image/jpeg,image/webp,image/svg+xml,image/*";
      input.style.display = "none";
      document.body.appendChild(input);
      var settled = false;
      function finish(file) {
        if (settled) return;
        settled = true;
        if (input.parentNode) input.parentNode.removeChild(input);
        resolve(file || null);
      }
      input.addEventListener("change", function () {
        finish(input.files && input.files[0]);
      });
      input.addEventListener("cancel", function () {
        finish(null);
      });
      input.click();
    });
  }

  function loadImageFile(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onerror = function () {
        reject(new Error("图片读取失败"));
      };
      reader.onload = function () {
        var image = new Image();
        image.onerror = function () {
          reject(new Error("图片无法解码"));
        };
        image.onload = function () {
          resolve(image);
        };
        image.src = String(reader.result || "");
      };
      reader.readAsDataURL(file);
    });
  }

  function canvasColor() {
    try {
      var value = getComputedStyle(document.documentElement)
        .getPropertyValue("--bg-card")
        .trim();
      return value || "#fbf7ee";
    } catch {
      return "#fbf7ee";
    }
  }

  function coverDataFromImage(image) {
    var width = 480;
    var height = 720;
    var canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    var context = canvas.getContext("2d");
    context.fillStyle = canvasColor();
    context.fillRect(0, 0, width, height);
    var scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
    var drawWidth = image.naturalWidth * scale;
    var drawHeight = image.naturalHeight * scale;
    context.drawImage(
      image,
      (width - drawWidth) / 2,
      (height - drawHeight) / 2,
      drawWidth,
      drawHeight,
    );
    try {
      return canvas.toDataURL("image/webp", 0.84);
    } catch {
      return canvas.toDataURL("image/jpeg", 0.86);
    }
  }

  function iconDataFromImage(image) {
    var size = 128;
    var canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    var context = canvas.getContext("2d");
    var scale = Math.min(size / image.naturalWidth, size / image.naturalHeight);
    var drawWidth = image.naturalWidth * scale;
    var drawHeight = image.naturalHeight * scale;
    context.drawImage(
      image,
      (size - drawWidth) / 2,
      (size - drawHeight) / 2,
      drawWidth,
      drawHeight,
    );
    return canvas.toDataURL("image/png");
  }

  function applyPickedImage(groupId, kind, file) {
    if (!file) return;
    if (!/^image\//i.test(file.type || "")) {
      showToast("请选择图片文件");
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      showToast("图片超过 15 MB");
      return;
    }
    showToast(kind === "icon" ? "正在处理图标…" : "正在处理封面…");
    loadImageFile(file)
      .then(function (image) {
        var snapshot = clone(state);
        var data = kind === "icon" ? iconDataFromImage(image) : coverDataFromImage(image);
        var changed =
          kind === "icon"
            ? MODEL.setGroupIcon(state, groupId, "custom", data)
            : MODEL.setGroupCover(state, groupId, "custom", data);
        if (!changed) return;
        if (!persistState()) {
          state = snapshot;
          scheduleSync();
          return;
        }
        scheduleSync();
        showToast(kind === "icon" ? "图标已更新" : "封面已更新");
      })
      .catch(function (error) {
        showToast(error && error.message ? error.message : "图片处理失败");
      });
  }

  function pickGroupImage(groupId, kind) {
    chooseImageFile().then(function (file) {
      applyPickedImage(groupId, kind, file);
    });
  }

  function onClick(event) {
    var navGroupRow = event.target.closest ? event.target.closest("[data-hcg-nav-group]") : null;
    if (navGroupRow) {
      var navGroupId = navGroupRow.getAttribute("data-hcg-nav-group");
      if (navGroupId && MODEL.groupById(state, navGroupId)) {
        event.preventDefault();
        event.stopPropagation();
        resetSelectionState();
        activeGroupId = navGroupId;
        scheduleSync();
      }
      return;
    }

    var selectionAction = event.target.closest("[data-hcg-selection-action]");
    if (selectionAction) {
      event.preventDefault();
      event.stopPropagation();
      var selectionGrid = closestGrid(selectionAction);
      var selectionSources = selectedSources(selectionGrid);
      var action = selectionAction.getAttribute("data-hcg-selection-action");
      if (action === "merge") mergeSelection(selectionGrid, selectionSources);
      else if (action === "move") openMoveForSelection(selectionGrid, selectionSources);
      else if (action === "dissolve") dissolveSelection(selectionGrid, selectionSources);
      else clearSelection();
      return;
    }

    var back = event.target.closest("[data-hcg-back]");
    if (back) {
      event.preventDefault();
      event.stopPropagation();
      activeGroupId = null;
      scheduleSync();
      return;
    }

    if (selectionMode) {
      var gridForSelection = closestGrid(event.target);
      if (
        gridForSelection &&
        isOverview(gridForSelection) &&
        !event.target.closest("[data-hcg-selection-bar]")
      ) {
        var selectedSource = sourceAt(event.target, gridForSelection);
        if (selectedSource) {
          event.preventDefault();
          event.stopPropagation();
          toggleSelection(selectedSource, gridForSelection);
          return;
        }
      }
    }

    var open = event.target.closest("[data-hcg-group-open]");
    if (open) {
      event.preventDefault();
      event.stopPropagation();
      var groupId = open.getAttribute("data-hcg-group-open");
      if (MODEL.groupById(state, groupId)) {
        resetSelectionState();
        activeGroupId = groupId;
        scheduleSync();
      }
      return;
    }
    var menuAction = event.target.closest("[data-hcg-menu-action]");
    if (menuAction) {
      event.preventDefault();
      event.stopPropagation();
      var sourceForMenu = menuSource;
      var groupIdForMenu =
        sourceForMenu && sourceForMenu.kind === "group" ? sourceForMenu.groupId : null;
      var menuActionName = menuAction.getAttribute("data-hcg-menu-action");
      closeMenu();
      if (menuActionName === "multi") {
        if (sourceForMenu) {
          var menuGrid = closestGrid(sourceForMenu.el);
          startSelection(sourceForMenu, menuGrid);
        }
        return;
      }
      if (menuActionName === "cancel-selection") {
        clearSelection();
        return;
      }
      if (menuActionName === "open-group") {
        if (groupIdForMenu && MODEL.groupById(state, groupIdForMenu)) {
          resetSelectionState();
          activeGroupId = groupIdForMenu;
          scheduleSync();
        }
        return;
      }
      if (menuActionName === "rename") {
        var group = MODEL.groupById(state, groupIdForMenu);
        if (group) {
          openNameDialog(
            "重命名卡片组",
            group.name,
            function (name) {
              MODEL.renameGroup(state, group.id, name);
              persistState();
              scheduleSync();
            },
          );
        }
      } else if (menuActionName === "cover") {
        pickGroupImage(groupIdForMenu, "cover");
      } else if (menuActionName === "icon") {
        pickGroupImage(groupIdForMenu, "icon");
      } else if (menuActionName === "cover-latest") {
        var coverGroup = MODEL.groupById(state, groupIdForMenu);
        if (coverGroup && MODEL.setGroupCover(state, coverGroup.id, "latest")) {
          persistState();
          scheduleSync();
          showToast("已使用最新卡封面");
        }
      } else if (menuActionName === "icon-default") {
        var iconGroup = MODEL.groupById(state, groupIdForMenu);
        if (iconGroup && MODEL.setGroupIcon(state, iconGroup.id, "default")) {
          persistState();
          scheduleSync();
          showToast("已使用默认图标");
        }
      } else if (menuActionName === "dissolve") {
        if (MODEL.dissolveGroup(state, groupIdForMenu)) {
          persistState();
          activeGroupId = null;
          resetSelectionState();
          scheduleSync();
          showToast("已解散分组");
        }
      }
    }
  }

  function onContextMenu(event) {
    var grid = closestGrid(event.target);
    if (!grid || !isOverview(grid)) return;
    var source = sourceAt(event.target, grid);
    if (!source) return;
    if (source.kind === "item") {
      scheduleNativeMenuFallback(source, event.clientX, event.clientY);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    openSourceMenu(source, event.clientX, event.clientY);
  }

  function onStorage(event) {
    if (event.key !== STORAGE_KEY) return;
    state = loadState();
    if (activeGroupId && !MODEL.groupById(state, activeGroupId)) activeGroupId = null;
    scheduleGroupsPush();
    scheduleSync();
  }

  function onGlobalPointerDown(event) {
    if (menu && !event.target.closest(".hcg-menu")) closeMenu();
    if (dialog && dialog.mask && !dialog.mask.contains(event.target)) closeDialog();
    if (selectionMode) {
      var grid = closestGrid(event.target);
      if (
        grid &&
        isOverview(grid) &&
        !event.target.closest("[data-hcg-selection-bar]")
      ) {
        event.stopPropagation();
      }
    }
  }

  function onKeyDown(event) {
    if (event.key !== "Escape") return;
    if (dialog) {
      closeDialog();
      return;
    }
    if (menu) {
      closeMenu();
      return;
    }
    if (selectionMode) {
      event.preventDefault();
      event.stopPropagation();
      clearSelection();
    }
  }

  function init() {
    ensureStyle();
    document.addEventListener("pointerdown", onGlobalPointerDown, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("contextmenu", onContextMenu, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", scheduleSync);
    observer = new MutationObserver(scheduleSync);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-card-center-owner", "data-card-center-open-app", "data-card-center-trash-grid"],
    });
    startGroupsSync();
    scheduleSync();
  }

  window.__HANA_CARD_GROUPS__ = {
    version: VERSION,
    storageKey: STORAGE_KEY,
    getState: function () {
      return clone(state);
    },
    reset: function () {
      state = MODEL.emptyState();
      persistState();
      activeGroupId = null;
      scheduleSync();
    },
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
