import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { installLegacyCssFlags } from "./legacy-css-flags.ts";

const flags = () => document.documentElement.getAttribute("data-legacy-css");
let stop: () => void = () => {};

function link(name: string): HTMLLinkElement {
  const el = document.createElement("link");
  el.rel = "stylesheet";
  el.setAttribute("href", `./laolao-${name}.css?v=1`);
  document.head.append(el);
  return el;
}

afterEach(() => {
  stop();
  document.head.replaceChildren();
  document.documentElement.removeAttribute("data-legacy-css");
});

describe("legacy css flags", () => {
  it("follows the old stylesheets as they are linked, parked and removed", async () => {
    const shell = link("classic-shell");
    stop = installLegacyCssFlags();
    expect(flags()).toBe("classic-shell");
    const stream = link("tool-stream");
    await Promise.resolve();
    expect(flags()).toBe("classic-shell tool-stream");
    stream.setAttribute("data-pinkie-parked", "");
    await Promise.resolve();
    expect(flags()).toBe("classic-shell");
    shell.remove();
    await Promise.resolve();
    expect(flags()).toBeNull();
  });

  it("no stylesheet asks for these links with :has() again", () => {
    const root = path.resolve(import.meta.dirname, "../../styles");
    const slow = readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".css"))
      .filter((file) =>
        /:has\([^)]*laolao-(?:classic-shell|cle-stage|metre-contrast|tool-stream)\.css"/.test(
          readFileSync(path.join(root, file), "utf8"),
        ),
      )
      .map((file) => file.replaceAll("\\", "/"));
    // Two rules check the exact installed address, not just the name.
    expect(slow).toEqual(["skin-ui-subtraction.css"]);
  });
});
