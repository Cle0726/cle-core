// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installMaterialPreview } from "./material-preview-boot.ts";

const here = dirname(fileURLToPath(import.meta.url));

type Installed = NonNullable<ReturnType<typeof installMaterialPreview>>;

const PUBLIC_API_KEYS = [
  "closePreview",
  "decorateDeliveries",
  "decorateRail",
  "openPreview",
  "showActionMenu",
];

const installed: Installed[] = [];

function hostRecord(): Record<string, unknown> {
  return window as unknown as Record<string, unknown>;
}

function readPinkie(): Record<string, unknown> | undefined {
  const pinkie = hostRecord()["Pinkie"];
  if (typeof pinkie !== "object" || pinkie === null) {
    return undefined;
  }
  return pinkie as Record<string, unknown>;
}

function install(): Installed {
  const result = installMaterialPreview({ win: window, doc: document });
  expect(result).not.toBeNull();
  if (result === null) {
    throw new Error("installMaterialPreview returned null");
  }
  installed.push(result);
  return result;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
  await new Promise<void>((done) => {
    setTimeout(done, 0);
  });
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
}

function buildRail(paths: string[]): HTMLElement {
  const rail = document.createElement("div");
  rail.className = "chat-workspace-rail";
  const pathEl = document.createElement("div");
  pathEl.className = "chat-workspace-rail__path";
  pathEl.textContent = "/mock/workspace";
  rail.append(pathEl);
  for (const name of paths) {
    const row = document.createElement("div");
    row.className = "chat-workspace-rail__file";
    row.title = name;
    const main = document.createElement("div");
    main.className = "chat-workspace-rail__file-main";
    const nameEl = document.createElement("span");
    nameEl.className = "chat-workspace-rail__file-name";
    nameEl.textContent = name;
    main.append(nameEl);
    row.append(main);
    rail.append(row);
  }
  document.body.append(rail);
  return rail;
}

beforeEach(() => {
  document.body.innerHTML = "";
  Reflect.deleteProperty(hostRecord(), "Pinkie");
  Reflect.deleteProperty(hostRecord(), "__laolaoMaterialPreviewResult");
});

afterEach(() => {
  while (installed.length > 0) {
    const entry = installed.pop();
    entry?.dispose();
  }
  document.body.innerHTML = "";
  Reflect.deleteProperty(hostRecord(), "Pinkie");
  Reflect.deleteProperty(hostRecord(), "__laolaoMaterialPreviewResult");
});

describe("installMaterialPreview", () => {
  it("returns null and preserves a pre-existing window.Pinkie.materialPreview", () => {
    const existing = Object.freeze({ marker: "pre-existing" });
    hostRecord()["Pinkie"] = { materialPreview: existing };

    const result = installMaterialPreview();

    expect(result).toBeNull();
    expect(readPinkie()?.["materialPreview"]).toBe(existing);
  });

  it("assigns a frozen public API and removes it on dispose", () => {
    const result = install();
    const api = readPinkie()?.["materialPreview"];

    expect(api).toBe(result.publicApi);
    expect(Object.isFrozen(api)).toBe(true);
    expect(Object.keys(result.publicApi).toSorted()).toEqual(PUBLIC_API_KEYS);
    for (const key of PUBLIC_API_KEYS) {
      expect(typeof Reflect.get(result.publicApi, key)).toBe("function");
    }

    result.dispose();
    installed.length = 0;

    expect(readPinkie()?.["materialPreview"]).toBeUndefined();
  });

  it("can be installed again after dispose", () => {
    const first = install();
    first.dispose();
    installed.length = 0;

    const second = install();

    expect(second.publicApi).not.toBe(first.publicApi);
    expect(readPinkie()?.["materialPreview"]).toBe(second.publicApi);
  });

  it("openPreview mounts a sandboxed HTML preview that closePreview and dispose remove", async () => {
    const result = install();

    await Promise.resolve(
      result.publicApi.openPreview(
        null,
        { path: "/mock/spec.html", name: "spec.html", kind: "html" },
        { ok: true, kind: "html", url: "data:text/html;charset=utf-8,<h1>Spec</h1>" },
      ),
    );
    await flush();

    const preview = document.querySelector(".laolao-material-preview");
    expect(preview).not.toBeNull();
    expect(preview?.textContent ?? "").toContain("spec.html");

    const frame = document.querySelector<HTMLIFrameElement>(
      "iframe.laolao-material-preview__document",
    );
    expect(frame).not.toBeNull();
    expect(frame?.getAttribute("sandbox")).toBe("allow-scripts");

    result.publicApi.closePreview();
    await flush();
    expect(document.querySelector(".laolao-material-preview")).toBeNull();

    result.dispose();
    installed.length = 0;
    expect(document.querySelector(".laolao-material-preview")).toBeNull();
    expect(document.querySelector("iframe.laolao-material-preview__document")).toBeNull();
  });

  it("showActionMenu mounts a material menu that dispose tears down", async () => {
    const result = install();
    const anchor = document.createElement("button");
    anchor.type = "button";
    anchor.textContent = "More";
    document.body.append(anchor);

    await Promise.resolve(
      result.publicApi.showActionMenu(
        { path: "/mock/spec.md", name: "spec.md", kind: "text" },
        anchor,
      ),
    );
    await flush();

    expect(document.querySelector(".laolao-material-menu")).not.toBeNull();

    result.dispose();
    installed.length = 0;
    await flush();

    expect(document.querySelector(".laolao-material-menu")).toBeNull();
    expect(anchor.isConnected).toBe(true);
  });

  it("decorateRail decorates workspace rail file rows idempotently", async () => {
    const result = install();
    const rail = buildRail(["spec.md", "spec.html"]);

    await Promise.resolve(result.publicApi.decorateRail(rail));
    await flush();

    const rows = Array.from(rail.querySelectorAll(".chat-workspace-rail__file"));
    expect(rows).toHaveLength(2);
    const firstCount = rail.querySelectorAll(".laolao-material-file__actions").length;
    expect(firstCount).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.querySelectorAll(".laolao-material-file__actions").length).toBeLessThanOrEqual(1);
    }

    await Promise.resolve(result.publicApi.decorateRail(rail));
    await flush();

    expect(rail.querySelectorAll(".laolao-material-file__actions")).toHaveLength(firstCount);
    for (const row of rows) {
      expect(row.querySelectorAll(".laolao-material-file__actions").length).toBeLessThanOrEqual(1);
    }
  });
});

describe("material preview stylesheet", () => {
  const materialCss = readFileSync(resolve(here, "../../styles/chat/material-preview.css"), "utf8");
  const rootCss = readFileSync(resolve(here, "../../styles.css"), "utf8");

  it("is imported from styles.css", () => {
    expect(rootCss).toMatch(
      /@import\s+(?:url\(\s*)?["']\.\/styles\/chat\/material-preview\.css["']/,
    );
  });

  it("contains no !important and no :host-context", () => {
    expect(materialCss.length).toBeGreaterThan(0);
    expect(materialCss.match(/!important/g) ?? []).toHaveLength(0);
    expect(materialCss.match(/:host-context/g) ?? []).toHaveLength(0);
  });
});
