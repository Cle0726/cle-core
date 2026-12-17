// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { createExamForms } from "./exam-forms.ts";

describe("K6 study-game-modes exam-forms", () => {
  it("parses term lists, Examples lines, dynamic letter sets, and dual-slot rows", () => {
    const forms = createExamForms({ doc: document });
    const material = [
      "A — Sales Department",
      "B — Human Resources",
      "C — Quality Control",
      "D — Public Relations",
      "E — Customer Service",
      "Examples: (A) 销售部 （B）人力资源部",
    ].join("\n");

    expect(forms.parseTermList(material)).toHaveLength(5);
    expect(forms.parseTermExamples(material)).toEqual([
      { letter: "A", text: "销售部" },
      { letter: "B", text: "人力资源部" },
    ]);
    expect(forms.termLetters(material)).toEqual(["A", "B", "C", "D", "E"]);
    expect(forms.termLetters("A — Only one")).toEqual([..."ABCDEFGHIJ"]);

    const rows = forms.groupTermRows([
      { id: "i1", no: 51 },
      { id: "i2", no: 51 },
      { id: "i3", no: 52 },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.slots).toHaveLength(2);
    expect(rows[1]?.slots).toHaveLength(1);
  });

  it("parses printed writing prompts, binds interactive slots/checkboxes, and round-trips answers", () => {
    const forms = createExamForms({ doc: document });
    const raw = [
      "Directions: Complete the memo below.",
      "说明：请根据中文要点填写英文备忘录。\n1. 收件人：全体员工\n2. 主题：年度体检",
      "MEMO\nTo: (1) ________  From: (2) ________\nUrgent: [ ] Yes  [√] Normal\nMessage:\n________",
      "Words for Reference:\n体检 physical examination",
    ].join("\n\n");

    const blocks = forms.parseWritingPrompt(raw);
    expect(blocks.map((b) => b.type)).toEqual(["directions", "brief", "form", "words"]);

    const onChange = vi.fn();
    const handle = forms.createWritingForm(raw, {
      interactive: true,
      value: "(1) To: All Staff\n(2) From: HR Office\nMessage:\nPlease attend on Friday.\n[✓] Yes",
      onChange,
    });
    expect(handle.hasForm).toBe(true);
    expect(handle.slots.length).toBeGreaterThanOrEqual(3);
    expect(handle.getValue()).toContain("(1) To: All Staff");
    expect(handle.getValue()).toContain("Please attend on Friday.");
    expect(handle.getValue()).toContain("[✓] Yes");

    // Interactive input updates serialized output and invokes onChange
    const firstInput = handle.node.querySelector<HTMLInputElement>(".pke-wr-inp");
    expect(firstInput).not.toBeNull();
    if (firstInput) {
      firstInput.value = "Managers";
      firstInput.dispatchEvent(new Event("input", { bubbles: true }));
    }
    expect(onChange).toHaveBeenCalled();
    expect(handle.getValue()).toContain("Managers");

    // Static rendering produces blank lines instead of inputs
    const staticNode = forms.renderWritingPrompt(raw);
    expect(staticNode.querySelector("input")).toBeNull();
    expect(staticNode.querySelector(".pke-wr-blank__line")).not.toBeNull();
  });
});
