/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { MetreTempoChangeEvent } from "./metre-tempo-chip.js";

async function openSlider() {
  const chip = document.createElement("metre-tempo-chip");
  document.body.append(chip);
  await chip.updateComplete;
  const trigger = chip.shadowRoot!.querySelector<HTMLButtonElement>(".trigger")!;
  trigger.focus();
  trigger.click();
  await chip.updateComplete;
  const slider = chip.shadowRoot!.querySelector<HTMLElement>('[role="slider"]')!;
  return { chip, trigger, slider };
}

function keydown(target: HTMLElement, key: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    composed: true,
    cancelable: true,
    ...options,
  });
  target.dispatchEvent(event);
  return event;
}

afterEach(() => document.body.replaceChildren());

describe("Metre tempo activation repeat", () => {
  it.each(["Enter", " "])("keeps a pending tier uncommitted on repeated %j", async (key) => {
    const { chip, trigger, slider } = await openSlider();
    const changed = vi.fn();
    const outside = vi.fn();
    chip.addEventListener(MetreTempoChangeEvent.eventType, changed);
    keydown(slider, "End");
    await chip.updateComplete;
    document.body.addEventListener("keydown", outside, { once: true });
    const repeated = keydown(slider, key, { repeat: true });
    document.body.removeEventListener("keydown", outside);
    await chip.updateComplete;

    expect(repeated.defaultPrevented).toBe(true);
    expect(changed).not.toHaveBeenCalled();
    expect(outside).not.toHaveBeenCalled();
    expect(chip.tier).toBe("off");
    expect(chip.shadowRoot!.activeElement).toBe(slider);
    expect(slider.getAttribute("aria-valuenow")).toBe(slider.getAttribute("aria-valuemax"));

    expect(keydown(slider, key).defaultPrevented).toBe(true);
    await chip.updateComplete;
    expect(changed).toHaveBeenCalledTimes(1);
    expect(chip.tier).toBe("ultra");
    expect(chip.shadowRoot!.activeElement).toBe(trigger);
    expect(keydown(trigger, key, { repeat: true }).defaultPrevented).toBe(true);
  });

  it("continues to leave IME activation to the IME", async () => {
    const { slider } = await openSlider();
    expect(keydown(slider, "Enter", { isComposing: true, repeat: true }).defaultPrevented).toBe(
      false,
    );
  });
});
