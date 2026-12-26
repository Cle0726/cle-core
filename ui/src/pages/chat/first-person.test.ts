import { describe, expect, it } from "vitest";
import { createFirstPersonStream } from "../../../../src/shared/pinkie-first-person.js";
import { renderFirstPerson } from "./first-person.ts";

describe("K6-15c first-person renderer (verbatim rule port)", () => {
  it("replaces the standalone 我 with 碧琪", () => {
    expect(renderFirstPerson("我来帮你")).toBe("碧琪来帮你");
    expect(renderFirstPerson("我看了一下。我觉得可以")).toBe("碧琪看了一下。碧琪觉得可以");
    expect(renderFirstPerson("我来帮你")).toBe("碧琪来帮你");
  });

  it("is idempotent", () => {
    const once = renderFirstPerson("我看了一下，我觉得可以");
    expect(renderFirstPerson(once)).toBe(once);
  });

  it("keeps set phrases", () => {
    expect(renderFirstPerson("自我、忘我、无我、唯我独尊")).toBe("自我、忘我、无我、唯我独尊");
    expect(renderFirstPerson("我们一起去")).toBe("我们一起去");
    expect(renderFirstPerson("我国和我国庆")).toBe("我国和碧琪国庆");
  });

  it("keeps fixed system names and the self-introduction", () => {
    expect(renderFirstPerson("文件在我的电脑里")).toBe("文件在我的电脑里");
    expect(renderFirstPerson("我是碧琪。我来帮你")).toBe("我是碧琪。碧琪来帮你");
    expect(renderFirstPerson("我叫碧琪。我来帮你")).toBe("我叫碧琪。碧琪来帮你");
  });

  it("keeps text written for the user", () => {
    expect(renderFirstPerson("大家好，我叫小王")).toBe("大家好，我叫小王");
    expect(renderFirstPerson("我是一名设计师")).toBe("我是一名设计师");
  });

  it("keeps code, links, quotes, paths and file names", () => {
    expect(renderFirstPerson("代码如下：`我用我` 和 ```我用我```")).toBe(
      "代码如下：`我用我` 和 ```我用我```",
    );
    // Link *text* is rewritten (only the URL is protected).
    expect(renderFirstPerson("看这里 [我的链接](https://我的例子.com/我)")).toBe(
      "看这里 [碧琪的链接](https://我的例子.com/我)",
    );
    expect(renderFirstPerson("「我说的话」和“我写的”")).toBe("「我说的话」和“我写的”");
    expect(renderFirstPerson("打开 /Users/我/我的简历.docx")).toBe("打开 /Users/我/我的简历.docx");
    expect(renderFirstPerson("C:\\我的文档\\我.txt")).toBe("C:\\我的文档\\我.txt");
  });

  it("keeps quote lines and text between rules", () => {
    expect(renderFirstPerson("> 我说的话\n我来帮你")).toBe("> 我说的话\n碧琪来帮你");
    expect(renderFirstPerson("---\n我来帮你\n---")).toBe("---\n我来帮你\n---");
  });

  it("drops a redundant subject after a name was already said in the clause", () => {
    expect(renderFirstPerson("我看了一下，我觉得可以")).toBe("碧琪看了一下，觉得可以");
  });

  it("leaves non-strings and strings without 我 untouched", () => {
    expect(renderFirstPerson(undefined)).toBe(undefined);
    expect(renderFirstPerson(42)).toBe(42);
    expect(renderFirstPerson("hello world")).toBe("hello world");
  });
});

describe("first-person rules around other people's words", () => {
  it("replaces 我 when two characters only happen to look like a set phrase", () => {
    expect(renderFirstPerson("剧本我帮你改好啦")).toBe("剧本碧琪帮你改好啦");
    expect(renderFirstPerson("除非我记错了")).toBe("除非碧琪记错了");
    expect(renderFirstPerson("这是来自我的祝福")).toBe("这是来自碧琪的祝福");
    expect(renderFirstPerson("我执行一下这个脚本")).toBe("碧琪执行一下这个脚本");
    expect(renderFirstPerson("我叫你起床啦")).toBe("碧琪叫你起床啦");
    expect(renderFirstPerson("24/7我都在")).toBe("24/7碧琪都在");
    expect(renderFirstPerson("我看了README.md")).toBe("碧琪看了README.md");
  });

  it("keeps drafts, translations, scripts and titles written for the user", () => {
    for (const text of [
      "帮你写好了：\n亲爱的老师：\n我想请一天假。\n\n此致\n敬礼",
      "你可以回他：我明天到。",
      "翻译过来就是：我爱你。",
      "小明：我饿了。",
      "给你推荐《我怀念的》",
      "他发来“我想请假。\n我病了。”",
    ]) {
      expect(renderFirstPerson(text)).toBe(text);
    }
  });

  it("keeps every line of a fenced code block, closed or still streaming", () => {
    expect(renderFirstPerson("看代码：\n```py\nprint(我)\n# 我是注释\n```\n我跑过了")).toBe(
      "看代码：\n```py\nprint(我)\n# 我是注释\n```\n碧琪跑过了",
    );
    expect(renderFirstPerson("~~~\n我\n~~~")).toBe("~~~\n我\n~~~");
    expect(renderFirstPerson("```\n第一行\n我是第二行")).toBe("```\n第一行\n我是第二行");
  });

  it("does not drop 我 when someone else spoke in between", () => {
    expect(renderFirstPerson("我问了老板，老板回复，我下周出差")).toBe(
      "碧琪问了老板，老板回复，碧琪下周出差",
    );
  });
});

describe("first-person streaming", () => {
  it("only ever appends to what it already showed", () => {
    const full = "我帮你看看。我们走「我不去」。交给我！";
    const feed = createFirstPersonStream();
    let previous = "";
    for (let end = 1; end <= full.length; end += 1) {
      const shown = feed(full.slice(0, end));
      expect(shown.startsWith(previous)).toBe(true);
      previous = shown;
    }
    expect(previous).toBe("碧琪帮你看看。我们走「我不去」。交给碧琪！");
  });
});
