/* @vitest-environment jsdom */

// N10 desk-kit: native primitives (migrated from the legacy injection). No window.__* globals.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDeskKit, parseRef, STATE_STAR } from "./desk-kit.ts";

const noMotion = () => ({ matches: false }) as MediaQueryList;
const reducedMotion = () => ({ matches: true }) as MediaQueryList;

afterEach(() => {
  document.body.innerHTML = "";
  document.getElementById("pk-sprite")?.remove();
  for (const node of document.head.querySelectorAll("style")) {
    node.remove();
  }
});

describe("createDeskKit", () => {
  it("parses refs", () => {
    expect(parseRef("point:abc:1")).toEqual({ kind: "point", id: "abc:1" });
    expect(parseRef("nope")).toBeNull();
    expect(parseRef(undefined)).toBeNull();
  });

  it("injects the star sprite once and maps states", () => {
    const kit = createDeskKit({ document, matchMedia: noMotion });
    const a = kit.star("mastered", { label: "独立掌握" });
    kit.star("learned");
    expect(document.querySelectorAll("#pk-sprite")).toHaveLength(1);
    expect(a.dataset.s).toBe(STATE_STAR.mastered);
    expect(a.getAttribute("role")).toBe("img");
    expect(kit.star("none").getAttribute("aria-hidden")).toBe("true");
  });

  it("builds star rows from lists and counts", () => {
    const kit = createDeskKit({ document, matchMedia: noMotion });
    expect(kit.stars(["full", "half"]).querySelectorAll(".pk-star")).toHaveLength(2);
    const row = kit.stars({ gold: 1, full: 1, half: 1, total: 5 }, { label: "进度" });
    expect(row.querySelectorAll(".pk-star")).toHaveLength(5);
    expect(row.getAttribute("aria-label")).toBe("进度");
  });

  it("honours reduced motion for animateIn", () => {
    const on = createDeskKit({ document, matchMedia: noMotion });
    const off = createDeskKit({ document, matchMedia: reducedMotion });
    expect(on.stamp("好", { animateIn: true }).classList.contains("pk-anim")).toBe(true);
    expect(off.stamp("好", { animateIn: true }).classList.contains("pk-anim")).toBe(false);
    expect(off.reduced).toBe(true);
  });

  it("renders note, button and segmented controls", () => {
    const kit = createDeskKit({ document, matchMedia: noMotion });
    expect(kit.note("加油").querySelector("small")?.textContent).toBe("碧琪写在页边");
    expect(kit.note("加油", { by: "" }).querySelector("small")).toBeNull();
    const click = vi.fn();
    kit.button("go", click).click();
    expect(click).toHaveBeenCalledTimes(1);
    const onChange = vi.fn();
    const seg = kit.segmented(
      [
        ["a", "A"],
        ["b", "B"],
      ],
      "a",
      onChange,
    );
    const [ba, bb] = Array.from(seg.querySelectorAll("button"));
    bb.click();
    expect(onChange).toHaveBeenCalledWith("b");
    expect(ba.getAttribute("aria-pressed")).toBe("false");
    expect(bb.getAttribute("aria-pressed")).toBe("true");
  });

  it("renders ref chip/card with kind labels", () => {
    const kit = createDeskKit({ document, matchMedia: noMotion });
    const open = vi.fn();
    const chip = kit.refChip({ kind: "wrong", title: "T", state: "weak" }, { onOpen: open });
    expect(chip.tagName).toBe("BUTTON");
    expect(chip.querySelector(".pk-kind")?.textContent).toBe("错题");
    chip.click();
    expect(open).toHaveBeenCalledTimes(1);
    expect(kit.refChip({ title: "x" }).tagName).toBe("SPAN");
    const card = kit.refCard({ kind: "point", title: "C", subtitle: "S" }, { onOpen: open });
    expect(card.querySelector("small")?.textContent).toBe("考点 · S");
    expect(card.querySelector(".pk-link")?.textContent).toBe("翻到这页 →");
  });

  it("receipt undo succeeds and removes the button", async () => {
    const kit = createDeskKit({ document, matchMedia: noMotion });
    const onUndo = vi.fn().mockResolvedValue(undefined);
    const node = kit.receipt("已保存", { onUndo });
    node.querySelector<HTMLButtonElement>(".pk-link")?.click();
    await vi.waitFor(() => expect(node.dataset.undone).toBe(""));
    expect(node.querySelector(".pk-link")).toBeNull();
  });

  it("receipt undo failure re-enables the button with the error title", async () => {
    const kit = createDeskKit({ document, matchMedia: noMotion });
    const node = kit.receipt("x", { onUndo: () => Promise.reject(new Error("boom")) });
    const undo = node.querySelector<HTMLButtonElement>(".pk-link")!;
    undo.click();
    await vi.waitFor(() => expect(undo.title).toBe("boom"));
    expect(undo.disabled).toBe(false);
  });

  it("publishes no window globals", () => {
    const before = Object.keys(window).filter((k) => k.startsWith("__"));
    createDeskKit({ document, matchMedia: noMotion }).star("lit");
    expect(Object.keys(window).filter((k) => k.startsWith("__"))).toEqual(before);
    expect((window as unknown as Record<string, unknown>)["__pinkieDeskKit"]).toBeUndefined();
  });
});
