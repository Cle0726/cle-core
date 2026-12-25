import { render } from "lit";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import type { ModelCatalogEntry } from "../../../api/types.ts";
import { groupedPresentationModels } from "../../../lib/model-picker/catalog-order.ts";
import type { MessageActionsRuntime } from "../message-actions-runtime.ts";
import { qualified, toModelLikes } from "../model-catalog-presentation.ts";
import { createSideBySideController } from "../side-by-side-controller.ts";
import { renderNativeAssistantActions } from "./message-actions-view.ts";

const catalog: ModelCatalogEntry[] = [
  { provider: "google", id: "gemini-3-pro", name: "Gemini 3 Pro" },
  { provider: "google", id: "gemini-3-flash", name: "Gemini 3 Flash" },
  { provider: "openai", id: "gpt-5.2", name: "GPT-5.2" },
  { provider: "anthropic", id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6" },
];
const labels = ["GPT-5.2", "Gemini 3 Flash", "Gemini 3 Pro", "Claude Sonnet 4.6"];
const roots: HTMLElement[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    root.remove();
  }
  document.querySelector(".pinkie-msg-menu")?.remove();
});

it("displays identical human catalog ordering in the real retry and anchored comparison menus", async () => {
  const host = document.createElement("div");
  roots.push(host);
  document.body.append(host);
  const runtime = { act: vi.fn(async () => undefined), rating: () => null };
  render(
    renderNativeAssistantActions({
      runtime: runtime as unknown as MessageActionsRuntime,
      userId: "entry",
      ownId: "reply",
      markdown: "answer",
      busy: false,
      editable: true,
      models: catalog,
      sessionKey: "agent:main:main",
    }),
    host,
  );
  await page.getByRole("button", { name: "换个模型重新回答" }).click();
  const rows = Array.from(document.querySelectorAll<HTMLButtonElement>(".pinkie-msg-menu__item"));
  expect(rows.map((row) => row.firstChild?.textContent)).toEqual(labels);
  await page.getByRole("menuitem", { name: /^Gemini 3 Flash\s*google$/ }).click();
  expect(runtime.act).toHaveBeenCalledExactlyOnceWith("pinkie.chat.regenerate", {
    entryId: "entry",
    model: "google/gemini-3-flash",
  });

  const key = "agent:main:main";
  const pane = Object.assign(document.createElement("div"), { state: { sessionKey: key } });
  const thread = document.createElement("div");
  thread.className = "chat-thread-inner";
  const anchor = document.createElement("div");
  thread.append(anchor);
  pane.append(thread);
  roots.push(pane);
  document.body.append(pane);
  const request = vi.fn();
  const controller = createSideBySideController({
    isActive: () => true,
    isLegacyActive: () => false,
    getSessionKey: () => key,
    getCurrentModel: () => "google/gemini-3-pro",
    getAvailableModels: () => catalog.map(qualified),
    getHistoryModelOptions: () =>
      groupedPresentationModels(toModelLikes(catalog)).map((model) => ({
        value: qualified(model),
        label: model.name,
      })),
    request,
    storage: null,
    document,
    window,
  });
  try {
    expect(controller.openHistoryPicker({ pane, anchor, key, entryId: "entry" })).toBe(true);
    const chooser = anchor.nextElementSibling!;
    const [left, right] = chooser.querySelectorAll<HTMLSelectElement>("select");
    expect(
      Array.from(left.options)
        .slice(1)
        .map((option) => option.text),
    ).toEqual(labels);
    expect(
      Array.from(right.options)
        .slice(1)
        .map((option) => option.text),
    ).toEqual(labels);
    expect(left.selectedOptions[0].text).toBe("Gemini 3 Pro");
    expect(right.value).toBe("");
    expect(chooser.querySelector<HTMLButtonElement>(".pinkie-sbs__go")!.disabled).toBe(true);
    right.value = "google/gemini-3-pro";
    right.dispatchEvent(new Event("change"));
    expect(chooser.querySelector<HTMLButtonElement>(".pinkie-sbs__go")!.disabled).toBe(true);
    expect(request).not.toHaveBeenCalled();
  } finally {
    controller.dispose();
  }
});
