import { createCardKit } from "./hana-card.js";

const API_BASE = "/api/apps/hana-card-groups/routes";
const STORAGE_KEY = "hana-card-groups:v1";
const GRID_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true">' +
  '<rect x="3.6" y="3.6" width="7.1" height="7.1" rx="1.6"/>' +
  '<rect x="13.3" y="3.6" width="7.1" height="7.1" rx="1.6"/>' +
  '<rect x="3.6" y="13.3" width="7.1" height="7.1" rx="1.6"/>' +
  '<rect x="13.3" y="13.3" width="7.1" height="7.1" rx="1.6"/>' +
  "</svg>";
const OWNER_LABELS = {
  plugin: "应用",
  mcp: "MCP",
  artifact: "魔术卡",
  web: "网页",
};

const kit = createCardKit({
  route: API_BASE,
  errorText: "无法连接到卡片收纳服务",
});
const $ = (id) => document.getElementById(id);

let status = null;
let groupsReadable = false;
let backendGroups = { version: 0, updatedAt: "", groups: [] };

function surfaceSession() {
  try {
    return new URL(window.location.href).searchParams.get("appSurfaceSession") || "";
  } catch {
    return "";
  }
}

function announceReady() {
  try {
    window.parent?.postMessage({ type: "ready" }, "*");
    window.parent?.postMessage(
      {
        protocol: "hana.plugin.ui",
        version: 1,
        kind: "event",
        type: "hana.ready",
      },
      "*",
    );
  } catch {
    // The page also works when opened directly.
  }
}

async function api(path, init = {}) {
  const session = surfaceSession();
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      credentials: "same-origin",
      ...init,
      headers: {
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...(session ? { "X-Hana-App-Surface-Session": session } : {}),
        ...(init.headers || {}),
      },
    });
  } catch (error) {
    throw new Error(error?.message || "无法连接到卡片收纳服务");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.ok === false) {
    throw new Error(data?.error || data?.message || `请求失败（HTTP ${response.status}）`);
  }
  return data;
}

function appendLog(text) {
  const log = $("log");
  if (!log) return;
  if (log.textContent === "等待操作…") log.textContent = "";
  const stamp = new Date().toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  log.textContent += `[${stamp}] ${text}\n`;
  log.scrollTop = log.scrollHeight;
}

function readGroups() {
  return (Array.isArray(backendGroups.groups) ? backendGroups.groups : []).filter(
    (group) => group && Array.isArray(group.members) && group.members.length >= 2,
  );
}

async function refreshGroups() {
  try {
    const data = await api("/groups");
    backendGroups = {
      version: Number.isFinite(data?.version) ? data.version : 0,
      updatedAt: typeof data?.updatedAt === "string" ? data.updatedAt : "",
      groups: Array.isArray(data?.groups) ? data.groups : [],
    };
    groupsReadable = true;
  } catch {
    groupsReadable = false;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      const state = raw ? JSON.parse(raw) : null;
      backendGroups = {
        version: 0,
        updatedAt: "",
        groups: Array.isArray(state?.groups) ? state.groups : [],
      };
      groupsReadable = true;
    } catch {
      backendGroups = { version: 0, updatedAt: "", groups: [] };
    }
  }
  renderGroups();
}

async function writeGroups(nextGroups) {
  try {
    const data = await api("/groups", {
      method: "PUT",
      body: JSON.stringify({ groups: nextGroups }),
    });
    backendGroups = {
      version: Number.isFinite(data?.version) ? data.version : backendGroups.version + 1,
      updatedAt: typeof data?.updatedAt === "string" ? data.updatedAt : "",
      groups: Array.isArray(data?.groups) ? data.groups : nextGroups,
    };
    groupsReadable = true;
    return true;
  } catch {
    groupsReadable = false;
    return false;
  }
}

function groupCardCount(group) {
  return (group.members || []).reduce(
    (sum, member) => sum + (Number(member.count) || 1),
    0,
  );
}

function groupIconNode(group) {
  const holder = document.createElement("span");
  holder.className = "group-icon";
  const icon = group?.icon;
  if (
    icon &&
    icon.mode === "custom" &&
    typeof icon.data === "string" &&
    /^data:image\//i.test(icon.data)
  ) {
    const image = document.createElement("img");
    image.src = icon.data;
    image.alt = "";
    holder.appendChild(image);
  } else {
    holder.innerHTML = GRID_SVG;
  }
  return holder;
}

function renderGroups() {
  const groups = readGroups();
  const list = $("groupList");
  const empty = $("groupsEmpty");
  const badge = $("groupCountBadge");
  const clear = $("clearGroupsBtn");
  const hint = $("groupsHint");
  list.replaceChildren();

  if (!groupsReadable) {
    badge.textContent = "读取不可用";
    badge.classList.remove("ok");
    badge.classList.add("warn");
    hint.hidden = false;
    hint.textContent = "管理卡片读不到卡片中心的分组数据；分组仍可在卡片中心右键操作。";
    empty.hidden = true;
    clear.disabled = true;
  } else {
    badge.textContent = `${groups.length} 个`;
    badge.classList.remove("warn");
    badge.classList.toggle("ok", groups.length > 0);
    hint.hidden = true;
    hint.textContent = "";
    empty.hidden = groups.length > 0;
    clear.disabled = groups.length === 0;
  }

  const sorted = [...groups].sort((left, right) => {
    return (
      String(left.owner || "").localeCompare(String(right.owner || "")) ||
      String(left.name || "").localeCompare(String(right.name || ""), "zh-CN")
    );
  });
  for (const group of sorted) {
    const row = document.createElement("li");
    row.className = "group-row";
    const copy = document.createElement("span");
    copy.className = "group-copy";
    const name = document.createElement("span");
    name.className = "group-name";
    name.textContent = group.name || "未命名卡片组";
    const meta = document.createElement("span");
    meta.className = "group-meta";
    meta.textContent = `${OWNER_LABELS[group.owner] || group.owner || "卡片"} · ${groupCardCount(group)} 张卡`;
    const dissolve = document.createElement("button");
    dissolve.type = "button";
    dissolve.className = "button danger small";
    dissolve.textContent = "解散";
    dissolve.addEventListener("click", async () => {
      const next = readGroups().filter((item) => item.id !== group.id);
      if (!(await writeGroups(next))) {
        kit.notify("未能写入分组数据", "bad");
        appendLog("[groups] 读取或写入分组失败");
        renderGroups();
        return;
      }
      appendLog(`[groups] 已解散「${group.name || "未命名卡片组"}」`);
      kit.notify("已解散分组", "ok");
      renderGroups();
      renderSummary();
    });
    copy.append(name, meta);
    row.append(groupIconNode(group), copy, dissolve);
    list.appendChild(row);
  }
  renderSummary();
}

function renderSummary() {
  if (!status) return;
  const patch = status.patch || {};
  const installed = patch.installed === true && patch.scriptExists === true;
  const groups = readGroups();
  const groupText = groupsReadable ? `${groups.length} 个卡片组` : "分组读取不可用";
  $("summary").textContent = installed
    ? `增强已就绪 · ${groupText}`
    : `增强未安装 · ${groupText}`;
  $("statusDot").setAttribute("data-tone", installed ? "ok" : "bad");
}

async function loadStatus() {
  kit.setBadge($("patchBadge"), "检查中", "");
  try {
    const data = await api("/status");
    status = data;
    const patch = data.patch || {};
    const installed = patch.installed === true && patch.scriptExists === true;
    const version = patch.injectedVersion || patch.expectedVersion || "";
    kit.setBadge(
      $("patchBadge"),
      installed ? `已安装${version ? ` v${version}` : ""}` : "未安装",
      installed ? "ok" : "bad",
    );
    $("patchHint").textContent = installed
      ? "脚本已注入当前渲染层，卡片中心可以正常使用。"
      : "尚未注入当前渲染层，安装后重开或刷新卡片中心。";
    $("rendererBadge").textContent = "渲染层";
    $("rendererText").textContent = patch.rendererVersion || "未找到";
    $("rendererText").title = patch.rendererVersion || "";
    $("installBtn").textContent = installed ? "修复 / 更新" : "安装增强";
    $("restoreBtn").disabled = !installed;
    if (patch.lastResult) {
      appendLog(
        `[last] ${patch.lastResult.ok === false ? "失败" : "成功"} · ${
          patch.lastResult.at || patch.lastResult.rendererVersion || ""
        }`,
      );
    }
  } catch (error) {
    status = null;
    kit.setBadge($("patchBadge"), "检测失败", "bad");
    $("patchHint").textContent = error.message;
    $("rendererText").textContent = "无法读取";
    $("summary").textContent = "无法连接到卡片收纳服务";
    $("statusDot").setAttribute("data-tone", "bad");
    appendLog(`[status] ${error.message}`);
  }
  renderGroups();
}

async function installPatch() {
  const button = $("installBtn");
  kit.setBusy(button, true, "安装中…");
  appendLog("[install] 正在写入当前渲染层…");
  try {
    const result = await api("/install", { method: "POST", body: "{}" });
    if (!result.ok) throw new Error("安装器返回失败");
    kit.notify("增强已安装，刷新或重开卡片中心即可生效", "ok");
    appendLog("[install] 完成。");
  } catch (error) {
    appendLog(`[install] ${error.message}`);
    kit.notify(error.message, "bad");
  } finally {
    kit.setBusy(button, false);
    await loadStatus();
  }
}

async function restorePatch() {
  const button = $("restoreBtn");
  kit.setBusy(button, true, "还原中…");
  appendLog("[restore] 正在移除注入脚本…");
  try {
    const result = await api("/restore", { method: "POST", body: "{}" });
    if (!result.ok) throw new Error("还原器返回失败");
    kit.notify("已还原 Hana 原样，重开后生效", "ok");
    appendLog("[restore] 完成。");
  } catch (error) {
    appendLog(`[restore] ${error.message}`);
    kit.notify(error.message, "bad");
  } finally {
    kit.setBusy(button, false);
    await loadStatus();
  }
}

async function refreshAll() {
  const button = $("refreshBtn");
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  try {
    await loadStatus();
    await refreshGroups();
  } finally {
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
}

async function clearGroups() {
  if (!groupsReadable) return;
  if (!window.confirm("解散全部自定义卡片组？卡片本身不会被删除。")) return;
  if (!(await writeGroups([]))) {
    appendLog("[groups] 无法写入分组数据");
    kit.notify("未能写入分组数据", "bad");
    renderGroups();
    return;
  }
  appendLog("[groups] 已解散全部卡片组");
  kit.notify("已解散全部卡片组", "ok");
  renderGroups();
}

function bind() {
  $("installBtn").addEventListener("click", installPatch);
  $("restoreBtn").addEventListener("click", restorePatch);
  $("refreshBtn").addEventListener("click", refreshAll);
  $("clearGroupsBtn").addEventListener("click", clearGroups);
  $("clearLogBtn").addEventListener("click", () => {
    $("log").textContent = "等待操作…";
  });
  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEY) renderGroups();
  });
  window.addEventListener("focus", refreshGroups);
  window.setInterval(() => {
    if (document.visibilityState !== "hidden") refreshGroups();
  }, 3000);
}

announceReady();
window.addEventListener("load", announceReady);
window.setTimeout(announceReady, 300);
bind();
renderGroups();
loadStatus();
refreshGroups();

window.__HANA_CARD_GROUPS_CARD__ = {
  refresh: refreshAll,
  getStatus: () => status,
  getGroups: readGroups,
};
