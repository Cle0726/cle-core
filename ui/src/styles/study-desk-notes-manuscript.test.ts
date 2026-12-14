import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mountNotesView, NOTE_TYPES, type NotesViewHandle } from "../lib/study-desk-views/notes.ts";

const css = ["study-desk-core.css", "study-desk-views.css"]
  .map((file) => readFileSync(join(import.meta.dirname, file), "utf8"))
  .join("\n");
const word = "pneumonoultramicroscopicsilicovolcanoconiosis";
let view: NotesViewHandle;
let desk: HTMLElement;

afterEach(() => {
  view?.unmount();
  desk?.remove();
});

async function render(count: number) {
  desk = document.createElement("div");
  desk.id = "pinkie-study-desk";
  desk.className = "pk-ink";
  const style = document.createElement("style");
  style.textContent = css;
  const root = document.createElement("section");
  desk.append(style, root);
  document.body.append(desk);

  const sections = NOTE_TYPES.slice(0, count).map((type) => ({
    title: word,
    type,
    points: [{ text: word, sourceIds: [type] }],
  }));
  const replies: Record<string, unknown> = {
    "pinkie.learning.notes.toc": { exams: [] },
    "pinkie.learning.notes.list": { notes: [] },
    "pinkie.learning.notes.section.get": {
      noteCount: count,
      section: count ? { title: word, sourceCount: count, pointCount: count, sections } : null,
    },
  };
  view = mountNotesView(root, {
    desk: {
      local: () => ({ notesRoute: { exam: "demo", subject: "合成科目", mode: "manuscript" } }),
      icon: () => document.createElement("span"),
    },
    motion: { reduced: true },
    request: async <T>(method: string) => {
      if (!Object.hasOwn(replies, method)) {
        throw new Error(`Unexpected notebook action: ${method}`);
      }
      return replies[method] as T;
    },
  });
  await vi.waitFor(() => expect(root.querySelector(".n-paper")).not.toBeNull());
  return root.querySelector<HTMLElement>(".n-paper")!;
}

// jsdom verifies the cascade on the real manuscript DOM, not browser geometry.
describe("study desk manuscript on ruled paper", () => {
  it.each([0, 1, NOTE_TYPES.length])("lets the source row grow with %i types", async (count) => {
    const paper = await render(count);
    const meta = paper.querySelector<HTMLElement>(".n-paper-meta")!;
    const row = getComputedStyle(meta);
    expect(row.flexWrap).toBe("wrap");
    expect(row.height).toBe("auto");
    expect(row.lineHeight).toBe("34px");
    expect(row.gap).toMatch(/^0(?:px)? 10px$/);
    const chips = Array.from(meta.querySelectorAll(".n-chip"));
    expect(chips.map((chip) => chip.textContent)).toEqual(NOTE_TYPES.slice(0, count));
    for (const chip of chips) {
      const { lineHeight, marginTop, marginBottom, whiteSpace } = getComputedStyle(chip);
      expect(whiteSpace).toBe("nowrap");
      // A continuation line containing only badges still occupies one ruled row.
      expect(
        [lineHeight, marginTop, marginBottom].reduce((sum, n) => sum + Number.parseFloat(n), 0),
      ).toBe(34);
    }
  });

  it("allows long words to break in both headings and the point, not by clipping", async () => {
    const paper = await render(NOTE_TYPES.length);
    for (const selector of ["h3", "h4", "li p"]) {
      const line = paper.querySelector<HTMLElement>(selector)!;
      expect(line.firstChild?.textContent).toBe(word);
      const style = getComputedStyle(line);
      expect(style.overflowWrap, selector).toBe("anywhere");
      if (selector === "li p") {
        expect(style.lineHeight).toBe("34px");
      }
      expect(style.overflow, selector).not.toBe("hidden");
      expect(style.whiteSpace, selector).not.toBe("nowrap");
    }
  });
});
