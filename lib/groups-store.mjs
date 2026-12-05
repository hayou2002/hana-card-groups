import fs from "node:fs";
import path from "node:path";

function normalizeSnapshot(parsed) {
  return {
    version: Number.isFinite(parsed?.version) ? parsed.version : 0,
    updatedAt: typeof parsed?.updatedAt === "string" ? parsed.updatedAt : "",
    groups: Array.isArray(parsed?.groups) ? parsed.groups : [],
  };
}

export function createGroupsStore(file) {
  const read = () => {
    try {
      return normalizeSnapshot(JSON.parse(fs.readFileSync(file, "utf8")));
    } catch {
      return { version: 0, updatedAt: "", groups: [] };
    }
  };

  const write = (groups, options = {}) => {
    if (!Array.isArray(groups)) {
      const invalid = new Error("groups must be an array");
      invalid.status = 400;
      throw invalid;
    }
    const current = read();
    const baseVersion = Number.isFinite(options.baseVersion) ? options.baseVersion : null;
    if (baseVersion !== null && current.version !== baseVersion) {
      const conflict = new Error("version conflict");
      conflict.status = 409;
      conflict.current = current;
      throw conflict;
    }
    if (!groups.length && current.groups.length && options.allowEmpty !== true) {
      return { ...current, skipped: true, reason: "refuse-empty-overwrite" };
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);
    } catch {
      // Backups are best-effort and must never block the write.
    }
    const next = {
      version: current.version + 1,
      updatedAt: new Date().toISOString(),
      groups,
    };
    const temporary = `${file}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    fs.renameSync(temporary, file);
    return next;
  };

  return { file, read, write };
}
