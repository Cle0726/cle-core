// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { mountNotesView } from "./notes.ts";

it("only exports the current notebook after a completed load, including like-named subjects", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const root = document.body.appendChild(document.createElement("div"));
  const downloads: string[] = [];
  const link = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push(this.download);
  });
  const urls = URL.createObjectURL;
  const revoke = URL.revokeObjectURL;
  const blobs: Blob[] = [];
  URL.createObjectURL = (value) => {
    if (value instanceof Blob) {
      blobs.push(value);
    }
    return "blob:test";
  };
  const readDownload = () =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.addEventListener("load", () => resolve(String(reader.result)), { once: true });
      reader.addEventListener("error", () => reject(reader.error), { once: true });
      reader.readAsText(blobs.shift()!);
    });
  URL.revokeObjectURL = () => {};
  let release!: (value: unknown) => void;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  const manuscript = (title: string) => ({
    section: { title, sections: [], markdown: "# " + title },
  });
  let requests = 0;
  const request = async (method: string, params: { exam: string }) => {
    if (method.endsWith("notes.toc")) {
      return {
        exams: ["A", "B"].map((id) => ({ id, name: id, subjects: [{ name: "语法", count: 1 }] })),
      };
    }
    if (method.endsWith("notes.section.get") && params.exam === "B") {
      if (++requests === 1) {
        return pending;
      }
      if (requests === 2) {
        throw new Error("加载失败");
      }
      return manuscript("B");
    }
    if (method.endsWith("notes.section.get")) {
      return manuscript("A");
    }
    return { notes: [{ id: "one", title: params.exam }] };
  };
  const view = mountNotesView(root, {
    desk: {
      icon: () => document.createElement("i"),
      local: () => ({ notesRoute: { exam: "A", subject: "语法" } }),
    },
    request: request as unknown as Parameters<typeof mountNotesView>[1]["request"],
  });
  const click = async (selector: string, i = 0) => {
    root.querySelectorAll<HTMLButtonElement>(selector)[i]!.click();
    await vi.advanceTimersByTimeAsync(0);
  };
  const save = async (i = 0) => {
    await click('[aria-label="笔记本更多"]');
    await click('.n-menu [role="menuitem"]', i);
  };
  try {
    await vi.waitFor(() => expect(root.querySelector(".n-paper h3")?.textContent).toBe("A"));
    await click('[data-mode="cards"]');
    await save();
    expect(downloads.splice(0)).toEqual(["语法-整理稿.md"]);
    expect(await readDownload()).toBe("# A");
    await click(".n-toc-row .n-toc-entry", 1);
    expect(requests).toBe(1);
    await save();
    await save(1);
    expect(downloads).toEqual([]);
    await click('[data-mode="cards"]');
    release(manuscript("B"));
    await save();
    expect(downloads).toEqual([]);
    await save(1);
    expect(downloads.splice(0)).toEqual(["笔记-Anki.csv"]);
    expect(await readDownload()).toContain('\r\n"B",');
    await click('[data-mode="manuscript"]');
    expect(root.querySelector(".n-empty")?.textContent).toContain("加载失败");
    await save();
    await save(1);
    expect(downloads).toEqual([]);
    await click(".n-scroll button");
    await save();
    expect(downloads).toEqual(["语法-整理稿.md"]);
    expect(await readDownload()).toBe("# B");
  } finally {
    view.unmount();
    root.remove();
    await vi.runOnlyPendingTimersAsync();
    vi.useRealTimers();
    link.mockRestore();
    URL.createObjectURL = urls;
    URL.revokeObjectURL = revoke;
  }
});
