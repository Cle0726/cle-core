#!/usr/bin/env node
// Prints the test files registered in pinkie-patches.json, for the CI patch-tests job.
// A new patch is picked up from the registry; a registered file that is missing is an error.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function listPinkiePatchTests(patches, exists) {
  const files = new Set();
  for (const patch of patches) {
    const named = [patch.test ?? ""]
      .flat()
      .join(";")
      .match(/[\w./-]+\.test\.tsx?/g);
    if (!named) {
      throw new Error(`patch ${patch.name} registers no test file`);
    }
    for (const file of named) {
      if (!exists(file)) {
        throw new Error(`patch ${patch.name} registers a missing test file: ${file}`);
      }
      files.add(file);
    }
  }
  return [...files];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const { patches } = JSON.parse(readFileSync(path.join(root, "pinkie-patches.json"), "utf8"));
  console.log(
    listPinkiePatchTests(patches, (file) => existsSync(path.join(root, file))).join("\n"),
  );
}
