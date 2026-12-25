/* @vitest-environment jsdom */
// Control UI tests cover the native side-by-side composer controls (K6-8d).
import { render } from "lit";
import { assert, describe, expect, it, onTestFinished, vi } from "vitest";
import { SIDE_BY_SIDE_COPY, SIDE_BY_SIDE_MESSAGES } from "../side-by-side-helpers.ts";
import { renderSideBySideComposerControls } from "./side-by-side-composer-controls.ts";

function mount(tpl: ReturnType<typeof renderSideBySideComposerControls>): HTMLDivElement {
  const host = document.createElement("div");
  render(tpl, host);
  return host;
}

describe("renderSideBySideComposerControls", () => {
  it("renders the off toggle with no pick row", () => {
    const onToggle = vi.fn();
    const host = mount(
      renderSideBySideComposerControls({
        toggleState: { on: false, why: "", disabled: false },
        pickRow: null,
        onToggle,
        onPickChange: vi.fn(),
      }),
    );
    const toggle = host.querySelector<HTMLButtonElement>(".pinkie-sbs-toggle");
    expect(toggle).not.toBeNull();
    expect(toggle?.classList.contains("is-on")).toBe(false);
    expect(toggle?.getAttribute("aria-pressed")).toBe("false");
    expect(host.querySelector(".pinkie-sbs-models")).toBeNull();
    toggle?.click();
    expect(onToggle).toHaveBeenCalledOnce();
  });

  it("keeps the disabled toggle named without rendering explanatory tooltips", () => {
    const host = mount(
      renderSideBySideComposerControls({
        toggleState: {
          on: false,
          why: SIDE_BY_SIDE_COPY.noSession,
          disabled: true,
        },
        pickRow: null,
        onToggle: vi.fn(),
        onPickChange: vi.fn(),
      }),
    );
    const toggle = host.querySelector<HTMLButtonElement>(".pinkie-sbs-toggle");
    expect(toggle?.disabled).toBe(true);
    expect(toggle?.getAttribute("aria-label")).toBe(SIDE_BY_SIDE_COPY.title);
    expect(toggle?.textContent?.trim()).toBe(SIDE_BY_SIDE_COPY.title);
    expect(toggle?.hasAttribute("title")).toBe(false);
    expect(toggle?.hasAttribute("data-pinkie-tooltip")).toBe(false);
  });

  it.each([SIDE_BY_SIDE_MESSAGES.BUSY, SIDE_BY_SIDE_MESSAGES.WAIT])(
    "shows the legacy comparison busy reason without changing the button name: %s",
    (why) => {
      const host = mount(
        renderSideBySideComposerControls({
          toggleState: { on: false, why, disabled: true },
          pickRow: null,
          onToggle: vi.fn(),
          onPickChange: vi.fn(),
        }),
      );
      const toggle = host.querySelector<HTMLButtonElement>(".pinkie-sbs-toggle")!;
      expect(toggle.disabled).toBe(true);
      expect(toggle.getAttribute("aria-label")).toBe(SIDE_BY_SIDE_COPY.title);
      expect(toggle.title).toBe(why);
      expect(toggle.dataset.pinkieTooltip).toBe(why);
    },
  );

  it("renders the armed pick row with both selects and the invalid hint", () => {
    const onPickChange = vi.fn();
    const host = mount(
      renderSideBySideComposerControls({
        toggleState: { on: true, why: "", disabled: false },
        pickRow: {
          pick: ["p/a", "p/a"],
          options: [
            { value: "p/a", label: "模型甲" },
            { value: "p/b", label: "模型乙" },
          ],
        },
        onToggle: vi.fn(),
        onPickChange,
      }),
    );
    expect(host.querySelector(".pinkie-sbs-toggle")?.classList.contains("is-on")).toBe(true);
    const row = host.querySelector(".pinkie-sbs-models");
    expect(row?.classList.contains("is-invalid")).toBe(true);
    const selects = host.querySelectorAll<HTMLSelectElement>(".pinkie-sbs-pick__select");
    expect(selects).toHaveLength(2);
    expect(selects[0]?.value).toBe("p/a");
    expect(selects[1]?.value).toBe("p/a");
    expect(host.querySelector(".pinkie-sbs-models__hint")?.textContent).toBe(
      SIDE_BY_SIDE_MESSAGES.PICK_TWO,
    );
    selects[1]!.value = "p/b";
    selects[1]!.dispatchEvent(new Event("change", { bubbles: true }));
    expect(onPickChange).toHaveBeenCalledWith(1, "p/b");
  });

  it("keeps a picked model not present in the catalog as a synthetic option", () => {
    const host = mount(
      renderSideBySideComposerControls({
        toggleState: { on: true, why: "", disabled: false },
        pickRow: {
          pick: ["p/gone", ""],
          options: [{ value: "p/a", label: "模型甲" }],
          modelNames: new Map([["p/gone", "模型已下架"]]),
        },
        onToggle: vi.fn(),
        onPickChange: vi.fn(),
      }),
    );
    const leftSelect = host.querySelectorAll<HTMLSelectElement>(".pinkie-sbs-pick__select")[0];
    expect(leftSelect?.value).toBe("p/gone");
    const options = [...(leftSelect?.options ?? [])].map((option) => option.textContent?.trim());
    expect(options).toContain("模型已下架");
  });
});

describe("visible pick hint", () => {
  function setup() {
    const host = document.createElement("div");
    document.body.append(host);
    onTestFinished(() => host.remove());
    const onToggle = vi.fn();
    const onPickChange = vi.fn();
    function draw(pick: readonly [string, string] | null) {
      const part = render(
        renderSideBySideComposerControls({
          toggleState: { on: true, why: "", disabled: false },
          pickRow: pick
            ? {
                pick,
                options: [
                  { value: "p/a", label: "模型甲" },
                  { value: "p/b", label: "模型乙" },
                ],
              }
            : null,
          onToggle,
          onPickChange,
        }),
        host,
      );
      expect(onToggle).not.toHaveBeenCalled();
      expect(onPickChange).not.toHaveBeenCalled();
      return part;
    }
    draw(["p/a", "p/b"]);
    const [left, right] = host.querySelectorAll("select");
    const hint = host.querySelector<HTMLElement>(".pinkie-sbs-models__hint");
    assert.isDefined(left);
    assert.isDefined(right);
    assert.isNotNull(hint);
    return { host, draw, left, right, hint };
  }

  it("describes both identical picks with their own visible hint, not a second row's", () => {
    const a = setup();
    const b = setup();
    a.draw(["p/a", "p/a"]);
    b.draw(["p/b", "p/b"]);
    expect(a.hint.id).not.toBe(b.hint.id);
    for (const { host, hint, left, right } of [a, b]) {
      expect(hint.textContent).toBe(SIDE_BY_SIDE_MESSAGES.PICK_TWO);
      expect(document.getElementById(hint.id)).toBe(hint);
      expect(left.getAttribute("aria-describedby")).toBe(hint.id);
      expect(right.getAttribute("aria-describedby")).toBe(hint.id);
      expect(left.getAttribute("aria-label")).toBe(SIDE_BY_SIDE_COPY.leftModel);
      expect(right.getAttribute("aria-label")).toBe(SIDE_BY_SIDE_COPY.rightModel);
      expect(host.querySelector("[title],[data-pinkie-tooltip],[aria-description]")).toBeNull();
      expect(host.querySelector("button")?.hasAttribute("aria-describedby")).toBe(false);
    }
  });

  it("keeps focus and only describes the missing right pick, then clears a valid pair", () => {
    const { draw, left, right, hint } = setup();
    right.focus();
    draw(["p/a", "p/a"]);
    const id = hint.id;
    expect(id).not.toBe("");
    draw(["p/a", ""]);
    expect(document.activeElement).toBe(right);
    expect(hint.textContent).toBe(SIDE_BY_SIDE_COPY.pickMissing);
    expect(left.hasAttribute("aria-describedby")).toBe(false);
    expect(right.getAttribute("aria-describedby")).toBe(id);
    expect(right.value).toBe("");
    draw(["p/a", "p/b"]);
    expect(hint.textContent).toBe("");
    expect(right.value).toBe("p/b");
    expect(document.activeElement).toBe(right);
    expect(left.hasAttribute("aria-describedby")).toBe(false);
    expect(right.hasAttribute("aria-describedby")).toBe(false);
  });

  it("preserves unrelated descriptions during redraw and detaches only the hint when hidden", () => {
    const { host, draw, left, right, hint } = setup();
    left.setAttribute("aria-describedby", "extra-left");
    right.setAttribute("aria-describedby", "extra-right extra-end");
    draw(["p/a", "p/a"]);
    const id = hint.id;
    expect(id).not.toBe("");
    draw(["p/a", "p/a"]);
    expect(left.getAttribute("aria-describedby")).toBe(`extra-left ${id}`);
    expect(right.getAttribute("aria-describedby")).toBe(`extra-right extra-end ${id}`);
    draw(["p/a", ""]);
    expect(left.getAttribute("aria-describedby")).toBe("extra-left");
    expect(right.getAttribute("aria-describedby")).toBe(`extra-right extra-end ${id}`);
    draw(null);
    expect(host.querySelector("select, .pinkie-sbs-models__hint")).toBeNull();
    expect(right.getAttribute("aria-describedby")).toBe("extra-right extra-end");
    expect(document.getElementById(id)).toBeNull();
  });

  it("restores the same relationship after disconnect without duplicating the hint", () => {
    const { draw, left, right, hint } = setup();
    const part = draw(["p/a", "p/a"]);
    const id = hint.id;
    expect(id).not.toBe("");
    right.setAttribute("aria-describedby", `earlier ${id} later`);
    part.setConnected(false);
    expect(left.hasAttribute("aria-describedby")).toBe(false);
    expect(right.getAttribute("aria-describedby")).toBe("earlier later");
    part.setConnected(true);
    expect(hint.id).toBe(id);
    expect(left.getAttribute("aria-describedby")).toBe(id);
    expect(right.getAttribute("aria-describedby")).toBe(`earlier later ${id}`);
    const observer = new MutationObserver(() => {});
    observer.observe(hint, { attributes: true });
    observer.observe(right, { attributes: true });
    draw(["p/a", "p/a"]);
    expect(observer.takeRecords()).toHaveLength(0);
    observer.disconnect();
  });
});
