import { afterEach, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { createLinkPreview, LINK_VIEWER_ID } from "./link-viewer-preview.ts";

afterEach(() => {
  for (const id of ["synthetic-trigger", "synthetic-outside", LINK_VIEWER_ID]) {
    document.getElementById(id)?.remove();
  }
});

it("outside Escape closes the preview, propagates and keeps outside focus", async () => {
  const trigger = document.createElement("button");
  trigger.id = "synthetic-trigger";
  const outside = document.createElement("button");
  outside.id = "synthetic-outside";
  document.body.append(trigger, outside);
  const preview = createLinkPreview();
  const parent = vi.fn();
  document.addEventListener("keydown", parent);
  try {
    preview.open("about:blank", trigger);
    outside.focus();
    await userEvent.keyboard("{Escape}");
    expect(document.activeElement).toBe(outside);
    expect(parent).toHaveBeenCalledOnce();
    expect(parent.mock.calls[0]?.[0].defaultPrevented).toBe(false);
    await expect.poll(() => document.getElementById(LINK_VIEWER_ID)).toBeNull();
  } finally {
    document.removeEventListener("keydown", parent);
    preview.close();
  }
});
