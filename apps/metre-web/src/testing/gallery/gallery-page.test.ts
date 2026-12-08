/* @vitest-environment jsdom */
// Covers `?only=<data-gallery-section value>` (gallery-page.ts's `only`
// property, fed from gallery-fixtures.ts's `parseGalleryQuery`): every
// section must stay mounted (the capture harness reuses one page load for
// every section) but only the named one may be visible, since
// metre-approval-modal/metre-command-palette/metre-lock-gate are each
// fixed-position full-viewport overlays that stack on top of each other and
// of the rest of the page when all eleven sections render unisolated -- see
// that file's `GalleryQuerySuccess.only` doc for the full rationale.
import { afterEach, describe, expect, it } from "vitest";
import "./gallery-page.js";
import type { MetreGalleryPage } from "./gallery-page.js";

describe("MetreGalleryPage: only= section isolation", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("with only unset, every section is present and none is hidden", async () => {
    const page = document.createElement("metre-gallery-page") as MetreGalleryPage;
    document.body.appendChild(page);
    await page.updateComplete;

    const sections = page.querySelectorAll("[data-gallery-section]");
    expect(sections.length).toBeGreaterThan(1);
    for (const section of sections) {
      expect(section.hasAttribute("hidden")).toBe(false);
    }
  });

  it("with only set to one section name, every other section is hidden but still mounted", async () => {
    const page = document.createElement("metre-gallery-page") as MetreGalleryPage;
    page.only = "metre-lock-gate";
    document.body.appendChild(page);
    await page.updateComplete;

    const sections = page.querySelectorAll("[data-gallery-section]");
    expect(sections.length).toBeGreaterThan(1);

    const target = page.querySelector('[data-gallery-section="metre-lock-gate"]');
    expect(target).not.toBeNull();
    expect(target!.hasAttribute("hidden")).toBe(false);
    // The component inside the targeted section is still really rendered,
    // not merely present as an empty wrapper.
    expect(target!.querySelector("metre-lock-gate")).not.toBeNull();

    for (const section of sections) {
      if (section === target) {
        continue;
      }
      // Still mounted (not removed) -- `hidden`, not conditionally omitted,
      // is what keeps this a single reusable page load/fixture build.
      expect(section.hasAttribute("hidden")).toBe(true);
    }
  });

  it("an only= value matching no known section hides every section (fails safe, not open)", async () => {
    const page = document.createElement("metre-gallery-page") as MetreGalleryPage;
    page.only = "not-a-real-section";
    document.body.appendChild(page);
    await page.updateComplete;

    const sections = page.querySelectorAll("[data-gallery-section]");
    expect(sections.length).toBeGreaterThan(1);
    for (const section of sections) {
      expect(section.hasAttribute("hidden")).toBe(true);
    }
  });
});
