// @vitest-environment jsdom
import assert from "node:assert/strict";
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

it("preserves grouped writing prompts, legacy essays and read-only answers", () => {
  const forms = createExamForms();
  const sampleForm = [
    "Directions: This part is to test your ability to do practical writing. You are required to fill in a Lost and Found Form according to the following information given in Chinese.",
    "",
    "说明：假设你是李明，于2025年12月10日在某酒店大堂丢失一个钱包。根据以下内容填写表格。",
    "内容如下：",
    "入住的房间：502",
    "联系电话号码：12345**3488",
    "1. 黑色钱包，内有两张信用卡",
    "",
    "Words for reference：",
    "钱包 wallet    大堂 lobby",
    "",
    "Lost and Found Form",
    "The type of item(s) you lost: wallet",
    "Room number: (1) ____    Date of loss: 12/10/2025",
    "Contact and shipping information",
    "First name: (2) ____",
    "Enter details about where your item was last seen: ____",
  ].join("\n");

  const blocks = forms.parseWritingPrompt(sampleForm);
  assert.deepEqual(
    Array.from(blocks, (b) => b.type),
    ["directions", "brief", "words", "form"],
  );
  assert.equal(blocks[3].type === "form" && blocks[3].title, "Lost and Found Form");

  const dom = forms.renderWritingPrompt(sampleForm);
  assert.ok(dom.querySelector(".pke-wr-dir"), "应有 Directions 区块");
  assert.ok(dom.querySelector(".pke-wr-brief"), "应有中文说明区块");
  assert.equal(dom.querySelectorAll(".pke-wr-word").length, 2, "参考词汇应拆分成独立词条");
  assert.equal(dom.querySelector(".pke-wr-form__title")?.textContent, "Lost and Found Form");
  assert.equal(dom.querySelectorAll(".pke-wr-subhead").length, 1, "表单内分组标题应单独渲染");
  assert.equal(dom.querySelectorAll(".pke-wr-row.is-two").length, 1, "双栏行应渲染成两列");
  assert.equal(dom.querySelectorAll(".pke-wr-blank").length, 3, "编号空位与开放填写空位应全部渲染");
  assert.ok(dom.querySelector(".pke-wr-field.is-area"), "长句描述题应渲染成上下堆叠的书写区");
  assert.ok(dom.querySelector(".pke-wr-bullet"), "编号要点应渲染成悬挂缩进列表项");
  for (const needle of [
    "李明",
    "502",
    "12345**3488",
    "钱包 wallet",
    "大堂 lobby",
    "Lost and Found Form",
    "(1)",
    "(2)",
    "Contact and shipping information",
  ]) {
    assert.ok(dom.textContent?.includes(needle), `不得丢失文字：${needle}`);
  }

  // 非表格类短文写作（如便条/邀请信）：不误判为英文表格，正常分段与要点展示
  const sampleNote = "说明：给同学写一张便条。\n1. 说明目的；\n2. 约定周五下午三点。";
  assert.deepEqual(
    Array.from(forms.parseWritingPrompt(sampleNote), (b) => b.type),
    ["brief"],
  );

  // 交互式表格填空：为 (1)、(2) 与底部长段生成对应输入框/多行框，支持序列化与无损回显
  const changes: string[] = [];
  const form = forms.createWritingForm(sampleForm, {
    interactive: true,
    onChange: (v) => changes.push(v),
  });
  assert.equal(form.hasForm, true);
  assert.equal(form.slots.length, 3, "(1)、(2) 两个短输入框 + 底部 1 个多行书写框");
  assert.equal(form.slots[0].num, "1");
  assert.equal(form.slots[1].num, "2");
  assert.equal(form.slots[2].multiline, true);
  assert.equal(form.node.querySelectorAll(".pke-wr-inp").length, 2, "表格内应渲染 2 个行内输入框");
  assert.equal(form.node.querySelectorAll(".pke-wr-ta").length, 1, "表格内应渲染 1 个段落书写框");
  (form.slots[0].ctrl as HTMLInputElement | HTMLTextAreaElement).value = "502";
  form.slots[0].ctrl.dispatchEvent(new Event("input"));
  (form.slots[1].ctrl as HTMLInputElement | HTMLTextAreaElement).value = "Ming";
  form.slots[1].ctrl.dispatchEvent(new Event("input"));
  (form.slots[2].ctrl as HTMLInputElement | HTMLTextAreaElement).value =
    "I lost my black wallet in the hotel lobby.";
  form.slots[2].ctrl.dispatchEvent(new Event("input"));
  const saved = form.getValue();
  assert.ok(changes.at(-1) === saved);
  assert.match(saved, /\(1\) Room number: 502/);
  assert.match(saved, /\(2\) First name: Ming/);
  assert.match(saved, /I lost my black wallet in the hotel lobby\./);

  // 无损恢复（重进考场 / 只读整卷回看）
  const restored = forms.createWritingForm(sampleForm, { interactive: true, value: saved });
  assert.equal(restored.getValue(), saved, "重新进入考场应逐空完整恢复");
  const ro = forms.createWritingForm(sampleForm, {
    interactive: true,
    readOnly: true,
    value: saved,
  });
  assert.equal(ro.getValue(), saved, "整卷预览只读模式应逐空回显作答");

  // 兼容旧版单大框手写答案：不丢文字，兜底放入正文书写框
  const legacy = forms.createWritingForm(sampleForm, {
    interactive: true,
    value: "Legacy free-form essay text",
  });
  assert.equal(legacy.slots[2].get(), "Legacy free-form essay text");
});
