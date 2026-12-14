// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { mountNotesView } from "./notes.ts";

it.each([false, true])("keeps manuscript previews in their section (navigate: %s)", async (move) => {
  const root = document.body.appendChild(document.createElement("div"));
  let finish!: (result: unknown) => void;
  const pending = new Promise((resolve) => {
    finish = resolve;
  });
  const request = vi.fn(async (method: string) => {
    if (method.endsWith("notes.toc")) {
      const subjects = ["数学", "物理"].map((name) => ({ name, count: 1 }));
      return { exams: [{ id: "x", name: "考试", subjects }] };
    }
    if (method.endsWith("notes.section.build")) {
      return pending;
    }
    return { notes: [], noteCount: 1 };
  });
  const view = mountNotesView(root, {
    desk: {
      icon: () => document.createElement("i"),
      local: () => ({ notesRoute: { exam: "x", subject: "数学" } }),
    },
    request: request as unknown as Parameters<typeof mountNotesView>[1]["request"],
  });
  try {
    const title = () => root.querySelector(".n-paper h3")?.textContent;
    await vi.waitFor(() => expect(title()).toBe("数学"));
    const button = (text: string) =>
      [...root.querySelectorAll("button")].find((b) => b.textContent?.startsWith(text))!;
    button("整理这一节").click();
    await Promise.resolve();
    expect(request.mock.calls.some(([m]) => m.endsWith("notes.section.build"))).toBe(true);
    if (move) {
      button("物理").click();
      await vi.waitFor(() => expect(title()).toBe("物理"));
    }
    finish({ id: "plan", notebook: { title: "数学整理稿", sections: [] } });
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(title()).toBe(move ? "物理" : "数学整理稿");
    expect(Boolean(root.querySelector(".n-preview-bar"))).toBe(!move);
  } finally {
    view.unmount();
    root.remove();
  }
});
