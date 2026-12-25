import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SkillInstallCard } from "../pages/skills/skill-install-card.ts";
import { installedMessage } from "../pages/skills/skill-install-helpers.ts";

const css = readFileSync(resolve(import.meta.dirname, "skill-install.css"), "utf8");
const name = "offlinecommunityskillrepositorypreviewaccessibilityfixture";
const messages = {
  idle: "",
  error: `同一次安装里有两个同名技能：${name}`,
  ok: installedMessage([name]),
};

describe.each(["ltr", "rtl"])("skill install card wrapping (%s)", (dir) => {
  let style: HTMLStyleElement;
  let card: SkillInstallCard;

  beforeEach(() => {
    style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    card = new SkillInstallCard();
    card.dir = dir;
    document.body.append(card);
  });

  afterEach(() => {
    card.remove();
    style.remove();
  });

  async function render(state: keyof typeof messages) {
    const preview = state !== "ok";
    card.snapshot = {
      url: "",
      token: "",
      busy: false,
      installing: false,
      mcp: [],
      mcpWarnings: [],
      canConfirm: preview,
      canCancel: preview,
      checked: {},
      files: preview ? [{ path: "scripts/demo.js", isScript: true }] : [],
      skills: preview ? [{ name }, { name: state === "error" ? name : "demo-skill" }] : [],
      status: { state, text: messages[state] },
    };
    await card.updateComplete;
  }

  it("lets the full skill name wrap beside its checkbox without shrinking the script badge", async () => {
    await render("idle");
    const names = card.querySelectorAll(".pk-skill-install__pick-row .pk-skill-install__pick-name");
    expect(Array.from(names, (node) => node.textContent)).toEqual([name, "demo-skill"]);
    expect(getComputedStyle(names[0]).overflowWrap).toBe("anywhere");
    expect(getComputedStyle(names[0]).whiteSpace).not.toBe("nowrap");
    const badge = card.querySelector(".pk-skill-install__file--script .pk-skill-install__badge")!;
    expect(badge.textContent).toBe("脚本");
    expect(getComputedStyle(badge).flexShrink).toBe("0");
  });

  it.each(["error", "ok"] as const)(
    "wraps the complete %s message in the live region",
    async (state) => {
      await render(state);
      const status = card.querySelector(`[aria-live="polite"][data-state="${state}"]`)!;
      expect(status.textContent?.trim()).toBe(messages[state]);
      expect(getComputedStyle(status).overflowWrap).toBe("anywhere");
      expect(getComputedStyle(status).whiteSpace).not.toBe("nowrap");
    },
  );
});

describe("legacy skills workspace visibility", () => {
  let style: HTMLStyleElement;
  let page: HTMLElement;
  let outside: HTMLElement;
  let frame: HTMLIFrameElement;

  beforeEach(() => {
    // The isolated HTML document keeps this synthetic legacy fixture from
    // upgrading to the SkillsPage registered by the real-page unit test.
    frame = document.createElement("iframe");
    document.body.append(frame);
    const fixtureDocument = frame.contentDocument!;
    style = fixtureDocument.createElement("style");
    style.textContent = css;
    fixtureDocument.head.append(style);
    const contents = `
      <div class="content-header"><p class="page-sub">Header subtitle</p></div>
      <section class="card">
        <div class="row"><p class="card-sub">Registry subtitle</p></div>
        <div class="registry"><input name="clawhub-search"></div>
        <div class="other-row"><input name="repository"></div>
      </section>
      <section class="pk-skill-install">GitHub installer</section>`;
    page = fixtureDocument.createElement("openclaw-skills-page");
    page.innerHTML = contents;
    outside = fixtureDocument.createElement("div");
    outside.innerHTML = contents;
    fixtureDocument.body.append(page, outside);
  });

  afterEach(() => {
    page.remove();
    outside.remove();
    style.remove();
    frame.remove();
  });

  it.each(["chat", "metre"])("hides only the legacy skills chrome in %s mode", (mode) => {
    frame.contentDocument!.documentElement.setAttribute("data-laolao-mode", mode);
    const display = (host: HTMLElement, selector: string) =>
      frame.contentWindow!.getComputedStyle(host.querySelector(selector)!).display;
    expect(display(page, ".card-sub")).toBe("none");
    expect(display(page, ".registry")).toBe("none");
    expect(display(page, ".page-sub") === "none").toBe(mode === "metre");
    expect(display(page, ".other-row")).not.toBe("none");
    expect(display(page, ".pk-skill-install")).not.toBe("none");
    for (const selector of [".card-sub", ".registry", ".page-sub", ".pk-skill-install"]) {
      expect(display(outside, selector)).not.toBe("none");
    }
  });
});
