import { afterEach, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { SkillInstallCard } from "./skill-install-card.ts";
import {
  createSkillInstallController,
  type SkillInstallRequest,
} from "./skill-install-controller.ts";
import css from "../../styles/skill-install.css?inline";

let fixture: HTMLElement | undefined;
let style: HTMLStyleElement | undefined;

afterEach(() => {
  fixture?.remove();
  style?.remove();
  document.documentElement.removeAttribute("data-laolao-mode");
});

it.each(["chat", "metre"])(
  "keeps the native installer and installed filter reachable in %s",
  async (mode) => {
    document.documentElement.setAttribute("data-laolao-mode", mode);
    style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    fixture = document.createElement("openclaw-skills-page");
    fixture.innerHTML = `
    <section class="content-header"><p class="page-sub">Skills subtitle</p></section>
    <div class="settings-workspace__body">
      <section class="card">
        <div class="row"><div class="card-sub">Installed skills subtitle</div></div>
        <div class="filter"><input name="skills-filter"></div>
        <div class="registry"><input name="clawhub-search"></div>
      </section>
    </div>`;
    document.body.append(fixture);
    const card = new SkillInstallCard();
    const request = vi.fn<SkillInstallRequest>();
    card.controller = createSkillInstallController({ request });
    card.snapshot = card.controller.getSnapshot();
    fixture.querySelector(".settings-workspace__body")!.prepend(card);
    await card.updateComplete;

    const field = card.querySelector<HTMLInputElement>(".pk-skill-install__url")!;
    const preview = card.querySelector<HTMLButtonElement>(".pk-skill-install__preview")!;
    const filter = fixture.querySelector<HTMLInputElement>('input[name="skills-filter"]')!;
    const registry = fixture.querySelector<HTMLElement>(".registry")!;
    expect(getComputedStyle(registry).display).toBe("none");
    expect(getComputedStyle(fixture.querySelector(".card-sub")!).display).toBe("none");
    expect(getComputedStyle(fixture.querySelector(".page-sub")!).display === "none").toBe(
      mode === "metre",
    );
    expect(field.getBoundingClientRect().width).toBeGreaterThan(0);
    expect(filter.getBoundingClientRect().width).toBeGreaterThan(0);
    field.focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(preview);
    await userEvent.tab();
    expect(document.activeElement).toBe(filter);
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(preview);
    expect(request).not.toHaveBeenCalled();
  },
);

it.each(["day", "legacy-night", "native-night"])(
  "uses the exact Product installer palette in %s",
  (theme) => {
    const root = document.documentElement;
    const previousMode = root.getAttribute("data-theme-mode");
    const previousNight = root.getAttribute("data-pinkie-night");
    const previousTheme = root.getAttribute("data-theme");
    try {
      root.removeAttribute("data-pinkie-night");
      root.removeAttribute("data-theme");
      root.setAttribute("data-theme-mode", theme === "native-night" ? "dark" : "light");
      if (theme === "legacy-night") {
        root.setAttribute("data-pinkie-night", "");
      }
      style = document.createElement("style");
      style.textContent = css;
      document.head.append(style);
      fixture = document.createElement("section");
      fixture.className = "pk-skill-install";
      fixture.innerHTML = `
      <input class="pk-skill-install__url">
      <button class="pk-skill-install__preview">Preview</button>
      <button class="pk-skill-install__confirm">Confirm</button>
      <button class="pk-skill-install__cancel">Cancel</button>
      <span class="pk-skill-install__status" data-state="busy">Busy</span>
      <span class="pk-skill-install__status" data-state="ok">OK</span>
      <span class="pk-skill-install__status" data-state="error">Error</span>
      <span class="pk-skill-install__file--script">Script<span class="pk-skill-install__badge">Badge</span></span>
      <input type="checkbox" class="pk-skill-install__pick">`;
      document.body.append(fixture);
      const computed = (selector: string) => getComputedStyle(fixture!.querySelector(selector)!);
      const dark = theme !== "day";
      expect(getComputedStyle(fixture).backgroundColor).toBe(
        dark ? "rgb(42, 32, 39)" : "rgba(255, 251, 253, 0.97)",
      );
      expect(getComputedStyle(fixture).color).toBe(dark ? "rgb(246, 229, 238)" : "rgb(99, 54, 76)");
      expect(computed(".pk-skill-install__url").backgroundColor).toBe(
        dark ? "rgb(51, 38, 46)" : "rgba(255, 255, 255, 0.96)",
      );
      expect(computed(".pk-skill-install__preview").backgroundImage).toBe(
        dark
          ? "linear-gradient(135deg, rgb(58, 39, 48), rgb(47, 35, 42))"
          : "linear-gradient(135deg, rgb(255, 236, 244), rgb(255, 248, 251))",
      );
      expect(computed(".pk-skill-install__confirm").color).toBe(
        dark ? "rgb(240, 182, 208)" : "rgb(168, 60, 112)",
      );
      expect(computed(".pk-skill-install__cancel").color).toBe(
        dark ? "rgb(209, 179, 194)" : "rgb(136, 107, 124)",
      );
      expect(computed('[data-state="busy"]').color).toBe(
        dark ? "rgb(209, 179, 194)" : "rgb(136, 107, 124)",
      );
      expect(computed('[data-state="ok"]').color).toBe(
        dark ? "rgb(143, 208, 174)" : "rgb(84, 132, 110)",
      );
      expect(computed('[data-state="error"]').color).toBe(
        dark ? "rgb(255, 177, 132)" : "rgb(177, 61, 99)",
      );
      expect(computed(".pk-skill-install__file--script").color).toBe(
        dark ? "rgb(255, 210, 171)" : "rgb(138, 68, 22)",
      );
      expect(computed(".pk-skill-install__badge").backgroundColor).toBe(
        dark ? "rgba(255, 190, 130, 0.18)" : "rgba(178, 84, 22, 0.16)",
      );
      expect(computed(".pk-skill-install__pick").accentColor).toBe("rgb(217, 81, 141)");
    } finally {
      const restore = (key: string, value: string | null) =>
        value === null ? root.removeAttribute(key) : root.setAttribute(key, value);
      restore("data-theme-mode", previousMode);
      restore("data-pinkie-night", previousNight);
      restore("data-theme", previousTheme);
    }
  },
);
