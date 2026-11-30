#!/usr/bin/env node
import path from "node:path";
import { parseArgs } from "./args.mjs";
import { restoreSmartInjection } from "./smart.mjs";

function main() {
  const args = parseArgs();
  if (!args.home) throw new Error("usage: restore.mjs --home <hana-home>");
  const result = restoreSmartInjection({ hanaHome: path.resolve(args.home) });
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
