import { describe, expect, it, vi } from "vitest";
import type { SkinMode } from "../skin/skin-catalog.ts";
import { createSidebarProjectController, FOLDER_RESULT_KEY } from "./projects.ts";
import { emptySidebarState, type SidebarProjectState } from "./state.ts";

function fixture() {
  let state: SidebarProjectState = emptySidebarState();
  let mode: SkinMode = "chat";
  const postMessage = vi.fn();
  const host: NonNullable<Parameters<typeof createSidebarProjectController>[0]["host"]> = {
    webkit: { messageHandlers: { laolaoProjectFolder: { postMessage } } },
    crypto: { randomUUID: () => "test-id" },
  };
  const request = vi.fn(async (method: string, params?: unknown) => {
    if (method === "pinkie.project.validate") {
      return params;
    }
    if (method === "sessions.list") {
      return { sessions: [{ label: "work · 新会话" }] };
    }
    if (method === "sessions.create") {
      return { key: "agent:main:dashboard:created" };
    }
    return { binding: null };
  });
  const toast = vi.fn();
  const controller = createSidebarProjectController({
    getMode: () => mode,
    getState: () => state,
    saveState: (next) => {
      state = next;
    },
    request,
    toast,
    host,
  });
  return {
    controller,
    host,
    postMessage,
    request,
    toast,
    get state() {
      return state;
    },
    setMode: (next: SkinMode) => {
      mode = next;
    },
  };
}

describe("native sidebar projects", () => {
  it("adopts matching folders, unique names, and only acknowledges applied valid placements", async () => {
    const f = fixture();
    const pending = f.controller.chooseFolderProject();
    f.host[FOLDER_RESULT_KEY]?.({ requestId: "test-id", path: "/tmp/work", name: "work" });
    await pending;
    const keys = ["agent:main:dashboard:first", "agent:main:dashboard:second"];
    f.request.mockResolvedValueOnce({
      placements: {
        [keys[0]]: { folder: "/TMP/WORK/", project: "different name" },
        [keys[1]]: { folder: "/tmp/other", project: "work" },
        "agent:learning:dashboard:other": { folder: "/tmp/skip", project: "skip" },
        "agent:main:dashboard:invalid": { folder: "", project: "invalid" },
      },
    });
    expect(await f.controller.adoptPlacements("main")).toEqual(keys);
    expect(f.state.projects).toEqual({ work: [keys[0]], "work（2）": [keys[1]] });
    expect(f.request).toHaveBeenLastCalledWith("pinkie.session.manage.placed", { keys }, 15000);
    f.request.mockResolvedValueOnce({
      placements: { [keys[0]]: { folder: "/tmp/work" }, [keys[1]]: { folder: "/tmp/conflict" } },
    });
    expect(await f.controller.adoptPlacements("main")).toEqual([keys[0]]);
    expect(f.request).toHaveBeenLastCalledWith(
      "pinkie.session.manage.placed",
      { keys: [keys[0]] },
      15000,
    );
    expect(f.state.projects["work（2）"]).toEqual([keys[1]]);
  });

  it("does not apply or acknowledge placements when mode or ownership changes while pending", async () => {
    const f = fixture();
    let resolve!: (value: unknown) => void;
    f.request.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const pending = f.controller.adoptPlacements("main");
    expect(f.controller.adoptPlacements("main")).toBe(pending);
    f.setMode("project");
    resolve({ placements: { "agent:main:dashboard:stale": { folder: "/tmp/stale" } } });
    expect(await pending).toEqual([]);
    expect(f.state.projects).toEqual({});
    expect(f.request).toHaveBeenCalledTimes(1);

    f.request.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const takeover = f.controller.adoptPlacements("project");
    f.host[FOLDER_RESULT_KEY] = vi.fn();
    resolve({ placements: { "agent:project:dashboard:stale": { folder: "/tmp/stale" } } });
    expect(await takeover).toEqual([]);
    expect(f.state.projects).toEqual({});
    expect(f.request).toHaveBeenCalledTimes(2);
  });

  it("matches the Mac callback request ID and validates before saving", async () => {
    const f = fixture();
    const result = f.controller.chooseFolderProject();
    expect(f.postMessage).toHaveBeenCalledWith({
      action: "choose",
      requestId: "test-id",
      path: "",
    });
    f.host[FOLDER_RESULT_KEY]?.({ requestId: "other", path: "/wrong" });
    expect(f.state.projects).toEqual({});
    f.host[FOLDER_RESULT_KEY]?.({ requestId: "test-id", path: "/tmp/work", name: "work" });
    expect(await result).toBe("work");
    expect(f.request).toHaveBeenCalledWith("pinkie.project.validate", { path: "/tmp/work" });
    expect(f.state.projectFolders).toEqual({ work: "/tmp/work" });
    f.controller.revealFolder("work");
    expect(f.postMessage).toHaveBeenLastCalledWith({ action: "reveal", path: "/tmp/work" });
    f.controller.dispose();
    expect(f.host[FOLDER_RESULT_KEY]).toBeUndefined();
  });
  it("does not overwrite legacy callback or remove a later legacy replacement", async () => {
    const f = fixture();
    const legacy = vi.fn();
    f.host[FOLDER_RESULT_KEY] = legacy;
    expect(f.controller.legacyOwnsProjects()).toBe(true);
    expect(await f.controller.chooseFolderProject()).toBeNull();
    expect(f.postMessage).not.toHaveBeenCalled();
    expect(f.controller.createGroup("forbidden")).toBe(false);
    f.controller.dispose();
    expect(f.host[FOLDER_RESULT_KEY]).toBe(legacy);
    const replacement = fixture();
    const pending = replacement.controller.chooseFolderProject();
    replacement.host[FOLDER_RESULT_KEY] = legacy;
    replacement.controller.dispose();
    expect(await pending).toBeNull();
    expect(replacement.host[FOLDER_RESULT_KEY]).toBe(legacy);
  });
  it("does not commit late folder choices after a mode switch or cancellation", async () => {
    const f = fixture();
    const pending = f.controller.chooseFolderProject();
    f.setMode("learning");
    f.host[FOLDER_RESULT_KEY]?.({ requestId: "test-id", path: "/tmp/work" });
    expect(await pending).toBeNull();
    expect(f.request).not.toHaveBeenCalled();
    const cancel = f.controller.chooseFolderProject();
    f.host[FOLDER_RESULT_KEY]?.({ requestId: "test-id", cancelled: true });
    expect(await cancel).toBeNull();
    expect(f.state.projects).toEqual({});
    f.controller.dispose();
  });
  it("creates and renames groups, transfers collapsed state and removes without deleting sessions", () => {
    const f = fixture();
    expect(f.controller.createGroup("group")).toBe(true);
    expect(f.controller.createGroup("group")).toBe(false);
    f.controller.toggleCollapsed("proj:group");
    expect(f.controller.renameGroup("group", "renamed")).toBe(true);
    expect(f.state.collapsed["proj:renamed"]).toBe(true);
    f.controller.removeGroup("renamed");
    expect(f.state.projects).toEqual({});
    expect(f.request).not.toHaveBeenCalled();
  });
  it("binds a session before placing it and refuses changing a fixed folder", async () => {
    const f = fixture();
    const result = f.controller.chooseFolderProject();
    f.host[FOLDER_RESULT_KEY]?.({ requestId: "test-id", path: "/tmp/work", name: "work" });
    await result;
    const key = "agent:main:dashboard:session";
    expect(await f.controller.assignSession(key, "work")).toBe(true);
    expect(f.state.projects.work).toEqual([key]);
    expect(f.request).toHaveBeenCalledWith("pinkie.project.bind", {
      key,
      path: "/tmp/work",
      name: "work",
    });
    f.request.mockResolvedValueOnce({ binding: { root: "/tmp/work" } });
    expect(await f.controller.assignSession(key, null)).toBe(false);
    expect(f.state.projects.work).toEqual([key]);
    expect(await f.controller.chooseFolderProject("work")).toBeNull();
    expect(f.postMessage).toHaveBeenCalledTimes(1);
  });
  it("supports plain groups without creating directory bindings", async () => {
    const f = fixture();
    f.controller.createGroup("plain");
    expect(await f.controller.assignSession("agent:main:dashboard:existing", "plain")).toBe(true);
    expect(await f.controller.createSession("plain", "main")).toBe("agent:main:dashboard:created");
    expect(f.state.projects.plain).toEqual([
      "agent:main:dashboard:existing",
      "agent:main:dashboard:created",
    ]);
    expect(
      f.request.mock.calls.filter(
        ([method, params]) =>
          method === "pinkie.project.bind" && Boolean((params as { path?: string })?.path),
      ),
    ).toEqual([]);
  });

  it("uses the independently mounted browser path dialog when there is no native bridge", async () => {
    const f = fixture();
    delete f.host.webkit;
    const pending = f.controller.chooseFolderProject();
    const modal = document.querySelector<HTMLElement>("[data-k6-sidebar-native]")!;
    expect(modal).not.toBeNull();
    const input = modal.querySelector<HTMLInputElement>("input")!;
    input.value = "/synthetic/browser";
    modal
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(await pending).toBe("browser");
    expect(f.state.projectFolders.browser).toBe("/synthetic/browser");
    expect(document.querySelector("[data-k6-sidebar-native]")).toBeNull();
  });

  it("creates named bound sessions in the correct group with unique labels", async () => {
    const f = fixture();
    const result = f.controller.chooseFolderProject();
    f.host[FOLDER_RESULT_KEY]?.({ requestId: "test-id", path: "/tmp/work", name: "work" });
    await result;
    const key = await f.controller.createSession("work", "main");
    expect(key).toBe("agent:main:dashboard:created");
    expect(f.request).toHaveBeenCalledWith(
      "sessions.create",
      { agentId: "main", key: "agent:main:dashboard:test-id", label: "work · 新会话 2" },
      20000,
    );
    expect(f.state.projects.work).toEqual([key]);
    expect(await f.controller.createSession("work", "learning")).toBeNull();
  });
});
