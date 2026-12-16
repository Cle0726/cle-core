// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { mountVocabView } from "./vocab.ts";

async function setup() {
  const root = document.body.appendChild(document.createElement("div"));
  const view = mountVocabView(root, {
    desk: { icon: () => document.createElement("span"), local: () => ({}) },
    request: vi.fn().mockResolvedValue({ words: [] }),
    go: vi.fn(),
  });
  await vi.waitFor(() => expect(root.querySelector(".v-exam.is-add")).not.toBeNull());
  root.querySelector<HTMLButtonElement>(".v-exam.is-add")!.click();
  const file = root.querySelector<HTMLInputElement>(".v-import input[type=file]")!;
  const text = root.querySelector<HTMLTextAreaElement>(".v-import textarea")!;
  const select = (name: string, read: Promise<string>) => {
    const files = [{ name, size: 10, text: () => read }];
    Object.defineProperty(file, "files", { configurable: true, value: files });
    file.dispatchEvent(new Event("change"));
  };
  return { root, view, text, select };
}

afterEach(() => document.body.replaceChildren());

it.each(["selection", "edit"])("keeps the newer %s when a file arrives late", async (action) => {
  const { view, text, select } = await setup();
  let finish!: (value: string) => void;
  const pending = new Promise<string>((resolve) => {
    finish = resolve;
  });
  select("old.txt", pending);
  if (action === "selection") {
    select("new.txt", Promise.resolve("new"));
  } else {
    text.value = "new";
    text.dispatchEvent(new Event("input"));
  }
  finish("old");
  await pending;
  view.unmount();
  expect(text.value).toBe("new");
});

it("preserves manual content and allows a retry after a failed read", async () => {
  const { root, view, text, select } = await setup();
  text.value = "manual";
  select("list.txt", Promise.reject(new Error("read failed")));
  await Promise.resolve();
  expect(text.value).toBe("manual");
  expect(root.querySelector(".v-toast")?.textContent).toContain("重新选择");
  select("list.txt", Promise.resolve("retry"));
  await Promise.resolve();
  expect(text.value).toBe("retry");
  view.unmount();
});
