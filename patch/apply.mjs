#!/usr/bin/env node
import path from "node:path";
import { parseArgs } from "./args.mjs";
import { applySmartInjection, SCRIPT_VERSION } from "./smart.mjs";

function main() {
  const args = parseArgs();
  if (!args.home || !args.app) {
    throw new Error("usage: apply.mjs --home <hana-home> --app <app-dir> [--source <file>] [--version <v>]");
  }
  const sourceFile = args.source
    ? path.resolve(args.source)
    : path.join(path.resolve(args.app), "ui", "hana-card-groups.ui.js");
  const result = applySmartInjection({
    hanaHome: path.resolve(args.home),
    appDir: path.resolve(args.app),
    sourceFile,
    version: args.version || SCRIPT_VERSION,
  });
  process.stdout.write(`PATCH_RESULT ${JSON.stringify(result)}\n`);
}

try {
  main();
} catch (error) {
  process.stdout.write(
    `PATCH_RESULT ${JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) })}\n`,
  );
  process.exitCode = 1;
}
