import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

it.each(["metre-queue", "metre-keymap"])(
  "%s stays within the shared event and observer budget",
  (name) => {
    const read = (suffix: string) =>
      readFileSync(join(import.meta.dirname, "..", name, name + suffix + ".ts"), "utf8");
    const code = (read("") + read("-boot")).replace(/\/\*[\s\S]*?\*\//g, "");
    expect(code).not.toMatch(/setInterval|MutationObserver|window\.__\w+\s*=/);
    if (name === "metre-keymap") {
      expect(code).not.toMatch(/setTimeout|domWatch|window\.__|!important/);
      expect(read("").split("\n").length).toBeLessThanOrEqual(1500);
    } else {
      expect(code).toMatch(/animationName\s*===\s*["']pk-mq-born["']/);
    }
  },
);
