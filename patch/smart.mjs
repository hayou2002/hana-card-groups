import fs from "node:fs";
import path from "node:path";
import {
  applyInjection,
  findChatRenderers,
  hasMarker,
  removeInjection,
} from "../vendor/hana-patch/index.mjs";

export const SCRIPT_NAME = "hana-card-groups-ui.js";
export const MARKER = "data-hana-card-groups-ui";
export const SCRIPT_VERSION = "0.0.1.5";
const ENTRY_PREFIXES = ["main"];

export function readInjectedVersion(html) {
  const match = String(html || "").match(/<script\b[^>]*\bdata-hana-card-groups-ui\b[^>]*>/i);
  if (!match) return null;
  return match[0].match(/\?v=([0-9A-Za-z._-]+)/i)?.[1] || SCRIPT_VERSION;
}

export function readPatchStatus(hanaHome) {
  const renderers = findChatRenderers(hanaHome, { entryPrefixes: ENTRY_PREFIXES });
  let active = renderers[0] || null;
  try {
    const target = JSON.parse(
      fs.readFileSync(path.join(hanaHome, "artifacts", "desktop-target.json"), "utf8"),
    );
    const activeDir = target?.current?.renderer?.versionDir;
    if (typeof activeDir === "string") {
      const preferred = renderers.find((renderer) => renderer.dir === activeDir);
      if (preferred) active = preferred;
    }
  } catch {
    // The target record is advisory; the newest renderer remains the fallback.
  }
  if (!active) {
    return {
      installed: false,
      renderer: null,
      rendererVersion: null,
      script: null,
      scriptExists: false,
      injectedVersion: null,
      expectedVersion: SCRIPT_VERSION,
    };
  }
  let injectedVersion = null;
  let installed = false;
  for (const page of active.pages) {
    const html = fs.readFileSync(page, "utf8");
    if (!hasMarker(html, MARKER)) continue;
    installed = true;
    injectedVersion = readInjectedVersion(html) || injectedVersion;
  }
  const scriptFile = path.join(active.dir, SCRIPT_NAME);
  return {
    installed,
    renderer: active.dir,
    rendererVersion: path.basename(active.dir),
    script: scriptFile,
    scriptExists: fs.existsSync(scriptFile),
    injectedVersion,
    expectedVersion: SCRIPT_VERSION,
  };
}

export function applySmartInjection({ hanaHome, appDir, sourceFile, version = SCRIPT_VERSION }) {
  const result = applyInjection({
    hanaHome,
    appDir,
    sourceFile,
    scriptName: SCRIPT_NAME,
    marker: MARKER,
    version,
    entryPrefixes: ENTRY_PREFIXES,
  });
  return {
    ok: true,
    installed: true,
    changed: result.changed,
    renderers: result.renderers,
    report: result.report,
    version,
  };
}

export function restoreSmartInjection({ hanaHome }) {
  const result = removeInjection({
    hanaHome,
    scriptName: SCRIPT_NAME,
    marker: MARKER,
    entryPrefixes: ENTRY_PREFIXES,
  });
  return {
    ok: true,
    installed: false,
    changed: result.changed,
    renderers: result.renderers,
  };
}
