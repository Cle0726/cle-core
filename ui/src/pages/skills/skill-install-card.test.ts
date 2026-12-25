/* @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { SkillInstallCard } from "./skill-install-card.ts";
import {
  createSkillInstallController,
  type SkillInstallRequest,
} from "./skill-install-controller.ts";

afterEach(() => document.body.replaceChildren());

async function previewCard() {
  const card = new SkillInstallCard();
  const request = vi
    .fn<SkillInstallRequest>()
    .mockResolvedValueOnce({
      token: "preview",
      skills: [{ name: "demo" }],
    })
    .mockResolvedValue({ ok: true });
  const controller = createSkillInstallController({
    request,
    onChange: (snapshot) => {
      card.snapshot = snapshot;
    },
  });
  card.controller = controller;
  document.body.append(card);
  controller.setUrl("https://github.com/example/demo");
  await controller.preview();
  await card.updateComplete;
  const cancel = card.querySelector<HTMLButtonElement>(".pk-skill-install__cancel")!;
  const url = card.querySelector<HTMLInputElement>(".pk-skill-install__url")!;
  return { card, cancel, url, request };
}

it("associates each repository label with the address on its own card", async () => {
  const request = vi.fn<SkillInstallRequest>();
  const cards = [new SkillInstallCard(), new SkillInstallCard()];
  for (const card of cards) {
    card.controller = createSkillInstallController({ request });
    card.snapshot = card.controller.getSnapshot();
    document.body.append(card);
    await card.updateComplete;
  }

  for (const card of cards) {
    const input = card.querySelector<HTMLInputElement>(".pk-skill-install__url")!;
    const caption = card.querySelector<HTMLElement>(".pk-skill-install__label")!;
    expect(input.labels).toHaveLength(1);
    expect(input.labels?.[0].textContent?.trim()).toBe("仓库地址");
    const clicked = vi.fn();
    input.addEventListener("click", clicked);
    caption.click();
    expect(clicked).toHaveBeenCalledTimes(1);
  }
  expect(request).not.toHaveBeenCalled();
});

describe("skill preview cancellation", () => {
  it("returns keyboard focus to this card's address before cleanup settles", async () => {
    const other = await previewCard();
    const { card, cancel, url, request } = await previewCard();
    cancel.focus();
    cancel.click();
    expect(document.activeElement).toBe(url);
    expect(request).toHaveBeenLastCalledWith("pinkie.skills.installCancel", { token: "preview" });

    other.url.focus();
    await vi.waitFor(() => expect(card.snapshot?.busy).toBe(false));
    await card.updateComplete;
    expect(cancel.hidden).toBe(true);
    expect(document.activeElement).toBe(other.url);
  });

  it("does not take focus from another card", async () => {
    const { cancel } = await previewCard();
    const other = await previewCard();
    other.url.focus();
    cancel.click();
    expect(document.activeElement).toBe(other.url);
  });

  it("does not focus the address on pointer cancellation", async () => {
    const { cancel, url } = await previewCard();
    cancel.focus();
    cancel.dispatchEvent(new MouseEvent("click", { detail: 1 }));
    expect(document.activeElement).not.toBe(url);
  });
});

it("renders duplicate directory labels and explicitly selected MCP without exposing configuration", async () => {
  const card = document.createElement("pk-skill-install-card") as SkillInstallCard;
  const request = vi.fn<SkillInstallRequest>().mockResolvedValue({
    token: "fixture",
    skills: [
      { name: "demo", dir: "." },
      { name: "demo", dir: "sub" },
    ],
    mcp: [{ name: "connector", config: { command: "fixture-hidden-config" } }],
    mcpWarnings: ["忽略了一条无效配置。"],
  });
  const controller = createSkillInstallController({
    request,
    onChange: (snapshot) => {
      card.snapshot = snapshot;
    },
  });
  card.controller = controller;
  document.body.append(card);
  await controller.preview();
  await card.updateComplete;
  expect(card.textContent).toContain("demo · .");
  expect(card.textContent).toContain("demo · sub");
  expect(card.textContent).toContain("MCP · connector");
  expect(card.textContent).not.toContain("fixture-hidden-config");
  expect(card.textContent).toContain("忽略了一条无效配置。");
  const picks = [...card.querySelectorAll<HTMLInputElement>(".pk-skill-install__pick")];
  expect(picks.map((box) => box.checked)).toEqual([true, true, false]);
  picks[0].click();
  expect(controller.getSnapshot().checked['["demo","."]']).toBe(false);
});

describe("native and legacy skill installer ownership", () => {
  function skillsWorkspace() {
    // This synthetic owner fixture must not upgrade to a real routed page
    // when the skills integration test has registered its custom element.
    const page = document.createElementNS("urn:pinkie:skill-fixture", "openclaw-skills-page");
    const body = document.createElement("div");
    body.className = "settings-workspace__body";
    page.append(body);
    document.body.append(page);
    return { page, body };
  }

  function appendCard(host: HTMLElement) {
    const card = new SkillInstallCard();
    const request = vi.fn<SkillInstallRequest>();
    card.controller = createSkillInstallController({ request });
    card.snapshot = card.controller.getSnapshot();
    host.append(card);
    return { card, request };
  }

  it("lets an already mounted legacy card keep the page without a duplicate native installer", async () => {
    const { page, body } = skillsWorkspace();
    // Product mount() may run before Lit's deferred first render.
    const legacy = document.createElement("section");
    legacy.className = "pk-skill-install";
    const input = document.createElement("input");
    input.value = "https://github.com/example/existing-draft";
    legacy.append(input);
    const click = vi.fn();
    input.addEventListener("click", click);
    body.append(legacy);
    const { card, request } = appendCard(body);
    await card.updateComplete;

    expect(page.querySelectorAll(".pk-skill-install")).toHaveLength(1);
    expect(page.querySelector(".pk-skill-install")).toBe(legacy);
    expect(input.value).toBe("https://github.com/example/existing-draft");
    input.click();
    expect(click).toHaveBeenCalledOnce();
    expect(request).not.toHaveBeenCalled();

    // A fresh native render after the legacy owner disappears can take over.
    legacy.remove();
    card.requestUpdate();
    await card.updateComplete;
    expect(card.querySelector(".pk-skill-install")).not.toBeNull();
    expect(page.querySelectorAll(".pk-skill-install")).toHaveLength(1);
  });

  it("does not mistake native cards or isolated injected fixtures for legacy page ownership", async () => {
    const { page, body } = skillsWorkspace();
    const other = document.createElement("div");
    other.innerHTML = '<section class="pk-skill-install"></section>';
    page.append(other);
    const a = appendCard(body);
    await a.card.updateComplete;
    const b = appendCard(body);
    await b.card.updateComplete;
    a.card.requestUpdate();
    await a.card.updateComplete;
    expect(a.card.querySelector(".pk-skill-install")).not.toBeNull();
    expect(b.card.querySelector(".pk-skill-install")).not.toBeNull();
    expect(a.request).not.toHaveBeenCalled();
    expect(b.request).not.toHaveBeenCalled();
  });
});
