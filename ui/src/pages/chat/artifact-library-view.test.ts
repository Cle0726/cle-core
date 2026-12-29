import { afterEach, describe, expect, it, vi } from "vitest";
import { installArtifacts } from "./artifacts-boot.ts";

let handle: ReturnType<typeof installArtifacts>;

afterEach(() => {
  handle?.dispose();
});

function openLibrary() {
  handle = installArtifacts({
    request: async (method) =>
      method === "pinkie.artifacts.get"
        ? { ok: true, item: { id: "demo", kind: "doc", title: "Demo" } }
        : { ok: true, items: [] },
  });
  if (!handle) {
    throw new Error("Artifacts already installed");
  }
  const api = handle.publicApi;
  const page = api.open();
  const search = page.querySelector<HTMLInputElement>('input[type="search"]')!;
  search.focus();
  return { api, page, search };
}

function pressEscape(target: HTMLElement, isComposing = false) {
  const event = new KeyboardEvent("keydown", {
    key: "Escape",
    isComposing,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
}

it("does not promise that every edited file will appear in the delivery library", async () => {
  const { page } = openLibrary();
  await vi.waitFor(() => {
    expect(page.querySelector(".pinkie-art-empty")?.textContent).toBe("还没有作品");
  });
  expect(page.querySelector(".pinkie-art-note")).toBeNull();
});

describe("artifact library Escape handling", () => {
  it("lets the search input handle Escape during IME composition", () => {
    const { api, page, search } = openLibrary();
    search.value = "zhong";
    const onKey = vi.fn();
    search.addEventListener("keydown", onKey);

    expect(pressEscape(search, true).defaultPrevented).toBe(false);
    expect(onKey).toHaveBeenCalledOnce();
    expect(api.library?.page).toBe(page);
    expect(document.activeElement).toBe(search);

    expect(pressEscape(search).defaultPrevented).toBe(true);
    expect(api.library).toBeNull();
  });

  it.each(["", "demo"])("closes on ordinary Escape with query %j", (query) => {
    const { api, search } = openLibrary();
    search.value = query;
    expect(pressEscape(search).defaultPrevented).toBe(true);
    expect(api.library).toBeNull();
  });

  it("consumes library Escape before legacy document-capture drawer closure", () => {
    const drawerClose = vi.fn();
    const listener = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        drawerClose();
      }
    };
    document.addEventListener("keydown", listener, true);
    try {
      const { api, search } = openLibrary();
      expect(pressEscape(search).defaultPrevented).toBe(true);
      expect(api.library).toBeNull();
      expect(drawerClose).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("keydown", listener, true);
    }
  });

  it("closes the viewer before the library", async () => {
    const { api, page, search } = openLibrary();
    await api.openViewer("demo");
    expect(document.querySelector(".pinkie-art-viewer")).not.toBeNull();

    pressEscape(search);
    expect(document.querySelector(".pinkie-art-viewer")).toBeNull();
    expect(api.library?.page).toBe(page);
  });
});

it("exposes the native library query to legacy readers after the debounce and keeps it on filter changes", async () => {
  vi.useFakeTimers();
  try {
    const { api, search, page } = openLibrary();
    search.value = "synthetic search";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(181);
    expect(api.library?.state?.query).toBe("synthetic search");
    page.querySelector<HTMLButtonElement>('[data-kind="doc"]')?.click();
    expect(api.library?.state?.query).toBe("synthetic search");
  } finally {
    handle?.dispose();
    handle = undefined;
    vi.useRealTimers();
  }
});
