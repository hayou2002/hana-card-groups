#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "./args.mjs";

function main() {
  const args = parseArgs();
  if (!args.home || !args.source) {
    throw new Error("usage: install-skill.mjs --home <hana-home> --source <SKILL.md> [--target <SKILL.md>]");
  }
  const home = path.resolve(args.home);
  const source = path.resolve(args.source);
  const target = args.target
    ? path.resolve(args.target)
    : path.join(home, "skills", "hana-card-group-art", "SKILL.md");
  const next = fs.readFileSync(source, "utf8");
  const previous = fs.existsSync(target) ? fs.readFileSync(target, "utf8") : null;
  if (previous !== next) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, next, "utf8");
  }
  process.stdout.write(
    `SKILL_RESULT ${JSON.stringify({
      ok: true,
      installed: true,
      changed: previous !== next,
      target,
    })}\n`,
  );
}

try {
  main();
} catch (error) {
  process.stdout.write(
    `SKILL_RESULT ${JSON.stringify({
      ok: false,
      installed: false,
      error: error instanceof Error ? error.message : String(error),
    })}\n`,
  );
  process.exitCode = 1;
}
