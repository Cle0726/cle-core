import { describe, expect, it } from "vitest";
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
