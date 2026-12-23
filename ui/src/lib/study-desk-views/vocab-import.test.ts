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

it("preserves newer vocab drafts and external focus across late add replies", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const added: Array<{ id: string; word: string; meaning: string; status: string }> = [];
  const pending: Array<{
    text: string;
    resolve: (result: { added: typeof added; duplicates: string[] }) => void;
  }> = [];
  const request = vi.fn((method: string, params?: Record<string, unknown>) => {
    if (method === "pinkie.learning.vocab.list") {
      return Promise.resolve({ words: [...added] });
    }
    if (method === "pinkie.learning.vocab.add") {
      return new Promise((resolve) => {
        pending.push({ text: String(params?.text ?? ""), resolve });
      });
    }
    return Promise.resolve({});
  });
  const finish = () => {
    const next = pending.shift()!;
    const word = {
      id: String(added.length),
      word: next.text,
      meaning: "合成释义",
      status: "ready",
    };
    added.push(word);
    next.resolve({ added: [word], duplicates: [] });
  };
  const view = mountVocabView(root, {
    desk: { icon: () => document.createElement("span"), local: () => ({}) },
    request: request as unknown as Parameters<typeof mountVocabView>[1]["request"],
    go: vi.fn(),
  });
  const externalButton = document.body.appendChild(document.createElement("button"));
  externalButton.type = "button";
  externalButton.textContent = "关闭";
  try {
    await vi.waitFor(() => expect(root.querySelector(".v-add textarea")).not.toBeNull());
    const draft = root.querySelector<HTMLTextAreaElement>(".v-add textarea")!;
    const addBtn = root.querySelector<HTMLButtonElement>(".v-add-button")!;

    draft.value = "    ambulance    ";
    draft.dispatchEvent(new Event("input"));
    addBtn.focus();
    addBtn.click();
    await vi.waitFor(() => expect(pending[0]?.text).toBe("ambulance"));
    expect(addBtn.disabled).toBe(true);

    // User types a new draft and moves focus elsewhere before the first add finishes.
    draft.value = "look forward to 期待";
    draft.dispatchEvent(new Event("input"));
    externalButton.focus();
    expect(document.activeElement).toBe(externalButton);

    finish();
    await vi.waitFor(() => expect(addBtn.disabled).toBe(false));
    expect(draft.value).toBe("look forward to 期待");
    expect(document.activeElement).toBe(externalButton);
    expect(root.textContent).toContain("ambulance");

    // Submitting without further edits clears the draft and restores focus when body became active.
    const dropFocusToBody = () => {
      externalButton.focus();
      externalButton.blur();
    };
    addBtn.focus();
    addBtn.click();
    await vi.waitFor(() => expect(pending[0]?.text).toBe("look forward to 期待"));
    // Mimic browsers resetting activeElement to body when the focused submit button is disabled.
    dropFocusToBody();
    expect(document.activeElement).toBe(document.body);

    finish();
    await vi.waitFor(() => expect(addBtn.disabled).toBe(false));
    expect(draft.value).toBe("");
    expect(document.activeElement).toBe(draft);

    // Unmounting while a request is in flight does not refocus a detached textarea.
    draft.value = "embassy";
    draft.dispatchEvent(new Event("input"));
    addBtn.focus();
    addBtn.click();
    await vi.waitFor(() => expect(pending[0]?.text).toBe("embassy"));
    dropFocusToBody();
    view.unmount();
    finish();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(document.activeElement).toBe(document.body);
  } finally {
    view.unmount();
    externalButton.remove();
    root.remove();
  }
});
