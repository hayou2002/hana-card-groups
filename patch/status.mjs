#!/usr/bin/env node
import path from "node:path";
import { parseArgs } from "./args.mjs";
import { readPatchStatus } from "./smart.mjs";

try {
  const args = parseArgs();
  if (!args.home) throw new Error("usage: status.mjs --home <hana-home>");
  process.stdout.write(
    `PATCH_STATUS ${JSON.stringify(readPatchStatus(path.resolve(args.home)))}\n`,
  );
} catch (error) {
  process.stdout.write(
    `PATCH_STATUS ${JSON.stringify({ installed: false, error: error instanceof Error ? error.message : String(error) })}\n`,
  );
  process.exitCode = 1;
}
