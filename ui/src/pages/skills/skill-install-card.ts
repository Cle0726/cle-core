/**
 * K6-15 native "从 GitHub 安装" skill card Lit component.
 *
 * Declarative rendering of the injected card, driven by a SkillInstallController.
 * No DOM observers, no window globals, no auto-clicking, no explanation copy.
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";
import { property } from "lit/decorators.js";
import {
  createSkillInstallController,
  type SkillInstallControllerApi,
  type SkillInstallSnapshot,
} from "./skill-install-controller.ts";
import { isScriptFile, mcpChoiceKey, skillChoices } from "./skill-install-helpers.ts";
import { requestSkillInstall } from "./skill-install-request.ts";

export class SkillInstallCard extends LitElement {
  @property({ attribute: false }) controller: SkillInstallControllerApi | null = null;
  @property({ attribute: false }) snapshot: SkillInstallSnapshot | null = null;

  // Compatibility entry for external hosts. The real skills route renders
  // this element declaratively and owns its controller instead.
  static mount(target?: HTMLElement | null) {
    if (
      !target ||
      target.matches("openclaw-skills-page") ||
      target.querySelector("pk-skill-install-card, .pk-skill-install")
    ) {
      return;
    }
    const body = target.querySelector(".settings-workspace__body");
    const card = new SkillInstallCard();
    card.addController({
      hostConnected: () => {
        card.controller = createSkillInstallController({
          request: requestSkillInstall,
          onChange: (snapshot) => {
            card.snapshot = snapshot;
          },
        });
        card.snapshot = card.controller.getSnapshot();
      },
      hostDisconnected: () => {
        card.controller?.dispose();
        card.controller = null;
      },
    });
    (body ?? target).insertBefore(card, body?.querySelector(":scope > section.card") ?? null);
    // Match the synchronous legacy mount result when the host is connected.
    if (card.isConnected) {
      card.performUpdate();
    }
    const section = card.querySelector<HTMLElement>(".pk-skill-install");
    if (section) {
      return { section, reset: () => void card.controller?.cancel() };
    }
  }

  override createRenderRoot() {
    return this;
  }

  private hasLegacyOwner(): boolean {
    const page = this.closest("openclaw-skills-page");
    if (!page) {
      return false;
    }
    // The Product injection mounts directly in the settings workspace body
    // (or the page itself on old shells). It may win the race against Lit's
    // first render. Do not steal a live preview or mistake native/isolated
    // cards for that page-level owner.
    return Array.from(page.querySelectorAll(".pk-skill-install")).some(
      (element) =>
        !element.closest("pk-skill-install-card") &&
        (element.parentElement === page ||
          element.parentElement?.classList.contains("settings-workspace__body")),
    );
  }

  private renderBody(): TemplateResult | typeof nothing {
    const snapshot = this.snapshot;
    if (!snapshot || this.hasLegacyOwner()) {
      return nothing;
    }
    const controller = this.controller;
    const picks = [
      ...skillChoices(snapshot.skills).map(({ key, label }) => ({
        key,
        label,
        checked: snapshot.checked[key] !== false,
      })),
      ...snapshot.mcp.map(({ name }) => ({
        key: mcpChoiceKey(name),
        label: `MCP · ${name}`,
        checked: snapshot.checked[mcpChoiceKey(name)] === true,
      })),
    ];
    return html`
      <section class="pk-skill-install" aria-label="从 GitHub 安装">
        <header class="pk-skill-install__head">
          <span class="pk-skill-install__icon" aria-hidden="true">⤓</span>
          <h3 class="pk-skill-install__title">从 GitHub 安装</h3>
        </header>
        <label class="pk-skill-install__row">
          <span class="pk-skill-install__label">仓库地址</span>
          <input
            class="pk-skill-install__url"
            type="text"
            placeholder="https://github.com/&lt;所有者&gt;/&lt;仓库&gt;"
            autocomplete="off"
            spellcheck="false"
            .value=${snapshot.url}
            ?readonly=${snapshot.installing}
            @input=${(event: Event) => controller?.setUrl((event.target as HTMLInputElement).value)}
          />
        </label>
        <div class="pk-skill-install__actions">
          <button
            class="pk-skill-install__preview"
            type="button"
            ?disabled=${snapshot.busy}
            @click=${() => void controller?.preview()}
          >
            预览
          </button>
          <button
            class="pk-skill-install__confirm"
            type="button"
            ?hidden=${!snapshot.canConfirm}
            ?disabled=${snapshot.busy || !picks.some(({ checked }) => checked)}
            @click=${() => void controller?.confirm()}
          >
            安装
          </button>
          <button
            class="pk-skill-install__cancel"
            type="button"
            ?hidden=${!snapshot.canCancel}
            ?disabled=${snapshot.busy}
            @click=${(event: MouseEvent) => {
              void controller?.cancel();
              // Move focus before Lit hides Cancel, not when cleanup finishes.
              if (
                controller &&
                event.detail === 0 &&
                this.ownerDocument.activeElement === event.currentTarget
              ) {
                this.querySelector<HTMLInputElement>(".pk-skill-install__url")?.focus();
              }
            }}
          >
            取消
          </button>
        </div>
        <p class="pk-skill-install__status" aria-live="polite" data-state=${snapshot.status.state}>
          ${snapshot.status.text}
        </p>
        <ul class="pk-skill-install__files">
          ${snapshot.files.map(
            (file) => html`
              <li
                class="pk-skill-install__file ${isScriptFile(file)
                  ? "pk-skill-install__file--script"
                  : ""}"
              >
                <span class="pk-skill-install__path">${file.path}</span>
                ${isScriptFile(file)
                  ? html`<span class="pk-skill-install__badge" aria-hidden="true">脚本</span>`
                  : nothing}
              </li>
            `,
          )}
        </ul>
        <div class="pk-skill-install__picks">
          ${picks.map(
            ({ key, label, checked }) => html`
              <label class="pk-skill-install__pick-row">
                <input
                  class="pk-skill-install__pick"
                  type="checkbox"
                  .value=${key}
                  .checked=${checked}
                  ?disabled=${snapshot.busy}
                  @change=${(event: Event) =>
                    controller?.setChecked(key, (event.target as HTMLInputElement).checked)}
                />
                <span class="pk-skill-install__pick-name">${label}</span>
              </label>
            `,
          )}
        </div>
        ${snapshot.mcpWarnings.length
          ? html`<ul class="pk-skill-install__files" aria-label="MCP 预览警告">
              ${snapshot.mcpWarnings.map(
                (warning) => html`<li class="pk-skill-install__file">${warning}</li>`,
              )}
            </ul>`
          : nothing}
      </section>
    `;
  }

  override render() {
    return this.renderBody();
  }
}

if (!customElements.get("pk-skill-install-card")) {
  customElements.define("pk-skill-install-card", SkillInstallCard);
}
