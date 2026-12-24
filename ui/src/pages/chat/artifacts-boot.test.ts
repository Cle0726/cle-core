import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installArtifacts } from "./artifacts-boot.ts";

type RequestFn = (method: string, params?: unknown) => Promise<unknown>;
type ArtifactsHandle = NonNullable<ReturnType<typeof installArtifacts>>;

const ARTIFACTS = [
  {
    id: "art-1",
    kind: "html",
    type: "html",
    title: "Demo HTML",
    name: "Demo HTML",
    mime: "text/html",
    createdAt: 1_765_000_000_000,
    updatedAt: 1_765_000_000_000,
  },
  {
    id: "art-2",
    kind: "doc",
    type: "doc",
    title: "Demo Doc",
    name: "Demo Doc",
    mime: "text/markdown",
    createdAt: 1_765_000_100_000,
    updatedAt: 1_765_000_100_000,
  },
];

const PUBLIC_METHODS = [
  "open",
  "close",
  "openViewer",
  "openProjectSettings",
  "openShortcuts",
  "shortcutGroups",
  "refreshCards",
] as const;

const handles = new Set<ArtifactsHandle>();

function globals(): Record<string, unknown> {
  return window as unknown as Record<string, unknown>;
}

function createRequest() {
  return vi.fn<RequestFn>(async (method: string) => {
    if (method === "pinkie.artifacts.list") {
      return { artifacts: ARTIFACTS, items: ARTIFACTS, total: ARTIFACTS.length };
    }
    if (method === "pinkie.project.settings.get") {
      return {
        projectId: "demo-proj",
        name: "Demo Project",
        settings: { projectId: "demo-proj", name: "Demo Project" },
      };
    }
    return {};
  });
}

function install(request = createRequest()) {
  const handle = installArtifacts({
    win: window,
    doc: document,
    request,
    pollIntervalMs: 60_000,
  });
  if (!handle) {
    throw new Error("installArtifacts returned null");
  }
  handles.add(handle);
  return { handle, request };
}

function disposeHandle(handle: ArtifactsHandle): void {
  handles.delete(handle);
  handle.dispose();
}

function calledMethods(request: ReturnType<typeof createRequest>): string[] {
  return request.mock.calls.map((call) => call[0]);
}

function groupLabel(group: unknown): string | null {
  if (typeof group !== "object" || group === null) {
    return null;
  }
  const record = group as Record<string, unknown>;
  for (const key of ["title", "label", "name"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") {
      return value;
    }
  }
  return null;
}

afterEach(() => {
  for (const handle of handles) {
    handle.dispose();
  }
  handles.clear();
  document.body.innerHTML = "";
  delete (window as unknown as Record<string, unknown>).PinkieArtifacts;
  vi.restoreAllMocks();
});

describe("installArtifacts", () => {
  it("returns null and preserves an existing window.PinkieArtifacts", () => {
    const existing = Object.freeze({ marker: "existing" });
    globals()["PinkieArtifacts"] = existing;
    const request = createRequest();

    const result = installArtifacts({
      win: window,
      doc: document,
      request,
      pollIntervalMs: 60_000,
    });

    expect(result).toBeNull();
    expect(globals()["PinkieArtifacts"]).toBe(existing);
    expect(document.querySelector(".pinkie-art-page")).toBeNull();
    expect(request).not.toHaveBeenCalledWith("pinkie.artifacts.list", expect.anything());
  });

  it("exposes a frozen public API on window and removes it on dispose", () => {
    const { handle } = install();
    const exposed = globals()["PinkieArtifacts"];

    expect(exposed).toBe(handle.publicApi);
    expect(Object.isFrozen(handle.publicApi)).toBe(true);
    const api = handle.publicApi as unknown as Record<string, unknown>;
    for (const name of PUBLIC_METHODS) {
      expect(typeof api[name]).toBe("function");
    }
    expect("library" in handle.publicApi).toBe(true);
    expect(handle.publicApi.library).toBeNull();

    disposeHandle(handle);

    expect("PinkieArtifacts" in window).toBe(false);
    expect(globals()["PinkieArtifacts"]).toBeUndefined();
  });

  it("allows a fresh install after dispose", () => {
    const first = install();
    disposeHandle(first.handle);

    const second = install();
    expect(globals()["PinkieArtifacts"]).toBe(second.handle.publicApi);
    expect(second.handle.publicApi).not.toBe(first.handle.publicApi);
  });

  it("open() mounts the library page with artifact cards and close() tears it down", async () => {
    const { handle, request } = install();
    const api = handle.publicApi;

    await api.open();

    await vi.waitFor(() => {
      expect(document.querySelector(".pinkie-art-page")).not.toBeNull();
    });
    await vi.waitFor(() => {
      expect(calledMethods(request)).toContain("pinkie.artifacts.list");
    });
    await vi.waitFor(() => {
      expect(document.querySelectorAll(".pinkie-art-card").length).toBe(ARTIFACTS.length);
    });

    const page = document.querySelector(".pinkie-art-page");
    const text = page?.textContent ?? "";
    expect(text).toContain("Demo HTML");
    expect(text).toContain("Demo Doc");
    expect(api.library).not.toBeNull();

    await api.close();

    await vi.waitFor(() => {
      expect(document.querySelector(".pinkie-art-page")).toBeNull();
    });
    expect(document.querySelectorAll(".pinkie-art-card").length).toBe(0);
    expect(api.library).toBeNull();
  });

  it("dispose() removes an open library page", async () => {
    const { handle } = install();

    await handle.publicApi.open();
    await vi.waitFor(() => {
      expect(document.querySelector(".pinkie-art-page")).not.toBeNull();
    });

    disposeHandle(handle);

    expect(document.querySelector(".pinkie-art-page")).toBeNull();
    expect("PinkieArtifacts" in window).toBe(false);
  });

  it("openShortcuts() renders the shortcut groups and dispose() removes the modal", async () => {
    const { handle } = install();
    const groups: ReadonlyArray<unknown> = handle.publicApi.shortcutGroups();

    expect(Array.isArray(groups)).toBe(true);
    expect(groups.length).toBeGreaterThan(0);

    await handle.publicApi.openShortcuts();

    await vi.waitFor(() => {
      expect(document.querySelector(".pinkie-shortcuts")).not.toBeNull();
    });
    const modalText = document.querySelector(".pinkie-shortcuts")?.textContent ?? "";
    for (const group of groups) {
      const label = groupLabel(group);
      if (label !== null) {
        expect(modalText).toContain(label);
      }
    }
    expect(document.querySelectorAll(".pinkie-shortcuts").length).toBe(1);

    disposeHandle(handle);

    expect(document.querySelector(".pinkie-shortcuts")).toBeNull();
  });

  it("openProjectSettings() fetches settings and renders the settings modal", async () => {
    const { handle, request } = install();

    await handle.publicApi.openProjectSettings("demo-proj");

    await vi.waitFor(() => {
      expect(calledMethods(request)).toContain("pinkie.project.settings.get");
    });
    const settingsCall = request.mock.calls.find(
      (call) => call[0] === "pinkie.project.settings.get",
    );
    expect(JSON.stringify(settingsCall?.[1] ?? null)).toContain("demo-proj");

    await vi.waitFor(() => {
      expect(document.querySelector(".pinkie-project-settings")).not.toBeNull();
    });

    disposeHandle(handle);

    expect(document.querySelector(".pinkie-project-settings")).toBeNull();
  });
});

describe("artifacts stylesheet", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const artifactsCss = readFileSync(resolve(here, "../../styles/chat/artifacts.css"), "utf8");
  const stylesCss = readFileSync(resolve(here, "../../styles/boot/160-chat-artifacts.css"), "utf8");

  it("is imported by the boot stylesheet", () => {
    expect(stylesCss).toMatch(/@import\s+(?:url\()?["']\.\.\/chat\/artifacts\.css["']/);
  });

  it("contains no !important and no :host-context", () => {
    expect(artifactsCss.length).toBeGreaterThan(0);
    expect(artifactsCss.match(/!important/g) ?? []).toHaveLength(0);
    expect(artifactsCss.match(/:host-context/g) ?? []).toHaveLength(0);
  });
});

it("does not load turn cards when there is no owning chat pane or during teardown", async () => {
  const prior = location.href;
  history.replaceState(history.state, "", "/chat?session=agent:main:main");
  try {
    const { handle, request } = install();
    handle.publicApi.refreshCards();
    await new Promise<void>((done) => {
      requestAnimationFrame(() => done());
    });
    expect(calledMethods(request)).not.toContain("pinkie.artifacts.list");
    const pane = document.createElement("openclaw-chat-pane");
    Object.assign(pane, { state: { sessionKey: "agent:main:main", chatMessages: [] } });
    pane.innerHTML =
      '<div class="chat-thread-inner"><div class="chat-group assistant"></div></div>';
    document.body.append(pane);
    window.dispatchEvent(new Event("beforeunload"));
    handle.publicApi.refreshCards();
    await new Promise<void>((done) => {
      requestAnimationFrame(() => done());
    });
    expect(calledMethods(request)).not.toContain("pinkie.artifacts.list");
    const show = new Event("pageshow");
    Object.defineProperty(show, "persisted", { value: true });
    window.dispatchEvent(show);
    handle.publicApi.refreshCards();
    await vi.waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        "pinkie.artifacts.list",
        { sessionKey: "agent:main:main", mode: "all", limit: 200 },
        15_000,
      ),
    );
  } finally {
    history.replaceState(history.state, "", prior);
  }
});
