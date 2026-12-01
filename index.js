import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { defineApp } from "./sdk/app-contract/server-client.js";
import { SCRIPT_VERSION } from "./patch/smart.mjs";

export const name = "hana-card-groups";

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const APPLY_SCRIPT = path.join(APP_DIR, "patch", "apply.mjs");
const RESTORE_SCRIPT = path.join(APP_DIR, "patch", "restore.mjs");
const STATUS_SCRIPT = path.join(APP_DIR, "patch", "status.mjs");
const INSTALL_SKILL_SCRIPT = path.join(APP_DIR, "patch", "install-skill.mjs");
const SOURCE_SCRIPT = path.join(APP_DIR, "ui", "hana-card-groups.ui.js");

function parseResult(output, prefix) {
  const lines = String(output || "").trim().split(/\r?\n/).reverse();
  for (const line of lines) {
    if (!line.startsWith(prefix + " ")) continue;
    try {
      return JSON.parse(line.slice(prefix.length + 1));
    } catch {
      return null;
    }
  }
  return null;
}

const parsePatchResult = (output) => parseResult(output, "PATCH_RESULT");
const parsePatchStatus = (output) => parseResult(output, "PATCH_STATUS");
const parseSkillResult = (output) => parseResult(output, "SKILL_RESULT");

function sandboxArgs(hanaHome) {
  const permissionMode = process.execArgv.some(
    (arg) => arg === "--permission" || arg.startsWith("--experimental-permission"),
  );
  if (!permissionMode) return [];
  return [
    "--allow-fs-read=" + hanaHome,
    "--allow-fs-read=" + os.tmpdir(),
    "--allow-fs-write=" + hanaHome,
    "--allow-fs-write=" + os.tmpdir(),
  ];
}

async function findNode(sdk) {
  const fromEnv = String(process.env.HANA_NODE_RUNTIME || "").trim();
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  try {
    const found = await sdk.process?.resolveExecutable?.({
      candidates: ["node", "node.exe"],
    });
    if (found?.path) return found.path;
  } catch {
    // Fall through to the runtime that started the App host.
  }
  return process.execPath || null;
}

async function runNode(sdk, hanaHome, script, args) {
  const exe = await findNode(sdk);
  if (!exe) return { ok: false, output: "没有找到可用的 Node 运行时" };
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(exe, [...sandboxArgs(hanaHome), script, ...args], {
        cwd: APP_DIR,
        windowsHide: true,
        env: { ...process.env, NODE_OPTIONS: "" },
      });
    } catch (error) {
      resolve({ ok: false, output: String(error?.message || error) });
      return;
    }
    let output = "";
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // The process may already have exited.
      }
      finish({ ok: false, output: `${output}\n操作超时（30 秒）`.trim() });
    }, 30000);
    child.stdout?.on("data", (chunk) => {
      output += String(chunk);
    });
    child.stderr?.on("data", (chunk) => {
      output += String(chunk);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      finish({ ok: false, output: String(error?.message || error) });
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      const parsed = parsePatchResult(output);
      finish({
        ok: code === 0 && parsed?.ok !== false,
        code,
        output: output.trim(),
        result: parsed,
      });
    });
  });
}

export default defineApp(async (sdk) => {
    const hanaHome = path.resolve(sdk.dataDir, "..", "..");
    const appData = path.join(hanaHome, "app-data", "hana-card-groups");
    const stateFile = path.join(appData, "patch-state.json");
    const groupsFile = path.join(appData, "groups.json");
    const skillSource = path.join(
      APP_DIR,
      "assets",
      "skill",
      "hana-card-group-art",
      "SKILL.md",
    );
    const skillTarget = path.join(hanaHome, "skills", "hana-card-group-art", "SKILL.md");
    try {
      fs.mkdirSync(appData, { recursive: true });
    } catch {
      // The route response surfaces a real filesystem failure.
    }

    const status = async () => {
      let state = null;
      try {
        state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
      } catch {
        state = null;
      }
      const run = await runNode(sdk, hanaHome, STATUS_SCRIPT, ["--home", hanaHome]);
      const patch = parsePatchStatus(run.output) || {
        installed: false,
        error: run.output || "status unavailable",
      };
      return {
        ok: true,
        appVersion: SCRIPT_VERSION,
        patch: { ...patch, lastResult: state },
      };
    };

    const writeState = (value) => {
      try {
        fs.writeFileSync(
          stateFile,
          `${JSON.stringify({ ...value, at: new Date().toISOString() }, null, 2)}\n`,
          "utf8",
        );
      } catch {
        // The patch itself still succeeded; the last-result record is advisory.
      }
    };

    const readGroups = () => {
      try {
        const parsed = JSON.parse(fs.readFileSync(groupsFile, "utf8"));
        return {
          version: Number.isFinite(parsed?.version) ? parsed.version : 0,
          updatedAt: typeof parsed?.updatedAt === "string" ? parsed.updatedAt : "",
          groups: Array.isArray(parsed?.groups) ? parsed.groups : [],
        };
      } catch {
        return { version: 0, updatedAt: "", groups: [] };
      }
    };

    const writeGroups = (groups) => {
      const current = readGroups();
      const next = {
        version: current.version + 1,
        updatedAt: new Date().toISOString(),
        groups,
      };
      const temporary = `${groupsFile}.tmp-${process.pid}`;
      fs.writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, "utf8");
      fs.renameSync(temporary, groupsFile);
      return next;
    };

    const installSkill = async () => {
      const run = await runNode(sdk, hanaHome, INSTALL_SKILL_SCRIPT, [
        "--home",
        hanaHome,
        "--source",
        skillSource,
        "--target",
        skillTarget,
      ]);
      return (
        parseSkillResult(run.output) || {
          ok: false,
          installed: false,
          error: run.output || "skill install unavailable",
        }
      );
    };

    installSkill().catch(() => {});

    const validGroups = (value) => {
      if (!Array.isArray(value)) return null;
      return value.filter(
        (group) =>
          group &&
          typeof group === "object" &&
          typeof group.id === "string" &&
          group.id.trim() &&
          typeof group.owner === "string" &&
          Array.isArray(group.members),
      );
    };

    await sdk.routes.register((app) => {
      app.get("/status", async (c) => c.json(await status()));
      app.get("/groups", async (c) => c.json({ ok: true, ...readGroups() }));
      app.put("/groups", async (c) => {
        const body = await c.req.json().catch(() => ({}));
        const groups = validGroups(body?.groups);
        if (!groups) {
          return c.json({ ok: false, error: "groups must be an array" }, 400);
        }
        try {
          return c.json({ ok: true, ...writeGroups(groups) });
        } catch (error) {
          return c.json(
            { ok: false, error: error instanceof Error ? error.message : String(error) },
            500,
          );
        }
      });

      app.post("/install", async (c) => {
        const run = await runNode(sdk, hanaHome, APPLY_SCRIPT, [
          "--home",
          hanaHome,
          "--app",
          APP_DIR,
          "--source",
          SOURCE_SCRIPT,
          "--version",
          SCRIPT_VERSION,
        ]);
        writeState(run.result || { ok: run.ok, output: run.output });
        let skill = null;
        try {
          skill = await installSkill();
        } catch (error) {
          skill = {
            ok: false,
            installed: false,
            error: error instanceof Error ? error.message : String(error),
          };
        }
        const current = await status();
        return c.json(
          {
            ok: run.ok,
            output: run.output,
            patch: current.patch,
            skill,
          },
          run.ok ? 200 : 500,
        );
      });

      app.post("/restore", async (c) => {
        const run = await runNode(sdk, hanaHome, RESTORE_SCRIPT, [
          "--home",
          hanaHome,
        ]);
        writeState(run.result || { ok: run.ok, output: run.output });
        const current = await status();
        return c.json(
          {
            ok: run.ok,
            output: run.output,
            patch: current.patch,
          },
          run.ok ? 200 : 500,
        );
      });
    });

    await sdk.logger.info("hana-card-groups manager card loaded");
});
