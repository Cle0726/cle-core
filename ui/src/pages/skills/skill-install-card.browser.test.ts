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
